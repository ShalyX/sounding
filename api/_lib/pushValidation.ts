import { createECDH, createHash, timingSafeEqual } from 'node:crypto'
import type {
  HolderConcentrationDirection,
  NormalizedIncomingWatchRule,
  PoolReserveDirection,
  WatchHolderConcentrationSnapshot,
  WatchMetric,
  WatchPoolReserveSnapshot,
  WatchPriceSnapshot,
  WatchVolumeBaselineSnapshot,
  WatchVolumeLatestSnapshot,
} from './pushTypes.js'

export type {
  HolderConcentrationDirection,
  IncomingWatchRule,
  NormalizedIncomingWatchRule,
  PoolReserveDirection,
  WatchHolderConcentrationSnapshot,
  WatchMetric,
  WatchPoolReserveSnapshot,
  WatchPriceSnapshot,
  WatchVolumeBaselineSnapshot,
  WatchVolumeLatestSnapshot,
} from './pushTypes.js'

export const SOLANA_MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
export const COINGECKO_ID_RE = /^[a-z0-9][a-z0-9-]{0,127}$/
export const BROWSER_TOKEN_RE = /^[A-Za-z0-9_-]{32,128}$/
export const RULE_ID_RE = /^[A-Za-z0-9:_-]{1,128}$/
export const MAX_WATCHES_PER_SUBSCRIPTION = 20
export const MAX_PUSH_BODY_BYTES = 32 * 1024
export const MAX_ENDPOINT_LENGTH = 2048

const EXACT_PUSH_HOSTS = new Set([
  'fcm.googleapis.com',
  'android.googleapis.com',
  'updates.push.services.mozilla.com',
  'push.services.mozilla.com',
  'web.push.apple.com',
  'notify.windows.com',
])

const SUFFIX_PUSH_HOST_RE = [
  /^[a-z0-9-]+\.push\.apple\.com$/,
  /^[a-z0-9-]+\.notify\.windows\.com$/,
  /^[a-z0-9-]+\.push\.samsungosp\.com$/,
]

const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/

export interface PushSubscriptionKeys {
  p256dh: string
  auth: string
}

export interface ValidatedPushSubscription {
  endpoint: string
  expirationTime: number | null
  keys: PushSubscriptionKeys
}

export interface EndpointValidationOptions {
  allowTestOrigins?: readonly string[]
}

export function decodeBase64Url(input: string): Buffer | null {
  if (typeof input !== 'string' || !input || !/^[A-Za-z0-9_-]+={0,2}$/.test(input)) {
    return null
  }
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/')
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4))
  try {
    return Buffer.from(normalized + pad, 'base64')
  } catch {
    return null
  }
}

export function encodeBase64Url(buf: Uint8Array): string {
  return Buffer.from(buf)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '')
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex')
}

export function timingSafeEqualSecret(a: string, b: string): boolean {
  const da = createHash('sha256').update(a, 'utf8').digest()
  const db = createHash('sha256').update(b, 'utf8').digest()
  return timingSafeEqual(da, db)
}

export function isKnownPushServiceHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.+$/, '')
  if (!host || host.length > 253) return false
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return false
  if (IPV4_RE.test(host) || host.includes(':')) return false
  if (EXACT_PUSH_HOSTS.has(host)) return true
  return SUFFIX_PUSH_HOST_RE.some((re) => re.test(host))
}

export function validatePushEndpoint(
  rawEndpoint: unknown,
  options: EndpointValidationOptions = {},
): { ok: true; url: URL; normalized: string } | { ok: false; error: string } {
  if (typeof rawEndpoint !== 'string') {
    return { ok: false, error: 'Push endpoint must be a string.' }
  }
  const trimmed = rawEndpoint.trim()
  if (!trimmed || trimmed.length > MAX_ENDPOINT_LENGTH || /[\s\u0000-\u001f]/.test(trimmed)) {
    return { ok: false, error: 'Push endpoint is missing or malformed.' }
  }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return { ok: false, error: 'Push endpoint is not a valid URL.' }
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Push endpoint must not include credentials.' }
  }

  if (options.allowTestOrigins?.includes(parsed.origin)) {
    return { ok: true, url: parsed, normalized: parsed.toString() }
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Push endpoint must use HTTPS.' }
  }
  if (parsed.port !== '') {
    return { ok: false, error: 'Push endpoint must not specify a custom port.' }
  }
  if (!isKnownPushServiceHost(parsed.hostname)) {
    return { ok: false, error: 'Push endpoint host is not an allowed browser push service.' }
  }
  return { ok: true, url: parsed, normalized: parsed.toString() }
}

export function validatePushSubscription(
  raw: unknown,
  options: EndpointValidationOptions = {},
): { ok: true; value: ValidatedPushSubscription } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'Subscription object is required.' }
  }
  const obj = raw as Record<string, unknown>
  const endpointCheck = validatePushEndpoint(obj.endpoint, options)
  if (!endpointCheck.ok) {
    return endpointCheck
  }

  const keys = obj.keys
  if (!keys || typeof keys !== 'object') {
    return { ok: false, error: 'Subscription keys are required.' }
  }
  const keysObj = keys as Record<string, unknown>
  const p256dh = typeof keysObj.p256dh === 'string' ? keysObj.p256dh.trim() : ''
  const auth = typeof keysObj.auth === 'string' ? keysObj.auth.trim() : ''

  const p256dhBytes = decodeBase64Url(p256dh)
  if (!p256dhBytes || p256dhBytes.length !== 65 || p256dhBytes[0] !== 0x04) {
    return { ok: false, error: 'Invalid p256dh subscription key.' }
  }
  try {
    const ecdh = createECDH('prime256v1')
    ecdh.generateKeys()
    ecdh.computeSecret(p256dhBytes)
  } catch {
    return { ok: false, error: 'Invalid P-256 curve point in p256dh key.' }
  }

  const authBytes = decodeBase64Url(auth)
  if (!authBytes || authBytes.length !== 16) {
    return { ok: false, error: 'Invalid auth subscription secret.' }
  }

  const expirationTime =
    typeof obj.expirationTime === 'number' && Number.isFinite(obj.expirationTime)
      ? obj.expirationTime
      : null

  return {
    ok: true,
    value: {
      endpoint: endpointCheck.normalized,
      expirationTime,
      keys: { p256dh, auth },
    },
  }
}

function normalizeIsoTimestamp(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null
  const ms = Date.parse(value)
  if (!Number.isFinite(ms)) return null
  return new Date(ms).toISOString()
}

function validateOptionalUpstreamTimestamp(value: unknown): string | null | 'invalid' {
  if (value === null || value === undefined) return null
  const normalized = normalizeIsoTimestamp(value)
  return normalized ?? 'invalid'
}

function validatePriceSnapshot(raw: unknown): WatchPriceSnapshot | null | 'invalid' {
  if (raw === null || raw === undefined) return null
  if (typeof raw !== 'object' || Array.isArray(raw)) return 'invalid'
  const obj = raw as Record<string, unknown>
  if (typeof obj.priceUsd !== 'number' || !Number.isFinite(obj.priceUsd) || obj.priceUsd <= 0) {
    return 'invalid'
  }
  const observedAt = normalizeIsoTimestamp(obj.observedAt)
  if (!observedAt) return 'invalid'
  const upstreamUpdatedAt = validateOptionalUpstreamTimestamp(obj.upstreamUpdatedAt)
  if (upstreamUpdatedAt === 'invalid') return 'invalid'
  return {
    priceUsd: obj.priceUsd,
    observedAt,
    upstreamUpdatedAt,
  }
}

function validatePoolReserveSnapshot(
  raw: unknown,
  opts: { allowZero: boolean },
): WatchPoolReserveSnapshot | null | 'invalid' {
  if (raw === null || raw === undefined) return null
  if (typeof raw !== 'object' || Array.isArray(raw)) return 'invalid'
  const obj = raw as Record<string, unknown>
  if (typeof obj.reserveUsd !== 'number' || !Number.isFinite(obj.reserveUsd)) {
    return 'invalid'
  }
  if (opts.allowZero ? obj.reserveUsd < 0 : obj.reserveUsd <= 0) {
    return 'invalid'
  }
  const observedAt = normalizeIsoTimestamp(obj.observedAt)
  if (!observedAt) return 'invalid'
  const upstreamUpdatedAt = validateOptionalUpstreamTimestamp(obj.upstreamUpdatedAt)
  if (upstreamUpdatedAt === 'invalid') return 'invalid'
  return {
    reserveUsd: obj.reserveUsd,
    observedAt,
    upstreamUpdatedAt,
  }
}

function validateHolderConcentrationSnapshot(raw: unknown): WatchHolderConcentrationSnapshot | null | 'invalid' {
  if (raw === null || raw === undefined) return null
  if (typeof raw !== 'object' || Array.isArray(raw)) return 'invalid'
  const obj = raw as Record<string, unknown>
  if (
    typeof obj.top10SharePct !== 'number' ||
    !Number.isFinite(obj.top10SharePct) ||
    obj.top10SharePct < 0 ||
    obj.top10SharePct > 100
  ) {
    return 'invalid'
  }
  const observedAt = normalizeIsoTimestamp(obj.observedAt)
  if (!observedAt) return 'invalid'
  const upstreamUpdatedAt = validateOptionalUpstreamTimestamp(obj.upstreamUpdatedAt)
  if (upstreamUpdatedAt === 'invalid') return 'invalid'
  return {
    top10SharePct: obj.top10SharePct,
    observedAt,
    upstreamUpdatedAt,
  }
}

function validateVolumeBaselineSnapshot(raw: unknown): WatchVolumeBaselineSnapshot | null | 'invalid' {
  if (raw === null || raw === undefined) return null
  if (typeof raw !== 'object' || Array.isArray(raw)) return 'invalid'
  const obj = raw as Record<string, unknown>
  if (typeof obj.avg7dVolumeUsd !== 'number' || !Number.isFinite(obj.avg7dVolumeUsd) || obj.avg7dVolumeUsd <= 0) {
    return 'invalid'
  }
  const windowStartAt = normalizeIsoTimestamp(obj.windowStartAt)
  const windowEndAt = normalizeIsoTimestamp(obj.windowEndAt)
  const observedAt = normalizeIsoTimestamp(obj.observedAt)
  if (!windowStartAt || !windowEndAt || !observedAt) return 'invalid'
  return {
    avg7dVolumeUsd: obj.avg7dVolumeUsd,
    windowStartAt,
    windowEndAt,
    observedAt,
  }
}

function validateVolumeLatestSnapshot(raw: unknown): WatchVolumeLatestSnapshot | null | 'invalid' {
  if (raw === null || raw === undefined) return null
  if (typeof raw !== 'object' || Array.isArray(raw)) return 'invalid'
  const obj = raw as Record<string, unknown>
  if (typeof obj.volumeUsd !== 'number' || !Number.isFinite(obj.volumeUsd) || obj.volumeUsd < 0) {
    return 'invalid'
  }
  const candleStartAt = normalizeIsoTimestamp(obj.candleStartAt)
  const candleEndAt = normalizeIsoTimestamp(obj.candleEndAt)
  const observedAt = normalizeIsoTimestamp(obj.observedAt)
  if (!candleStartAt || !candleEndAt || !observedAt) return 'invalid'
  return {
    volumeUsd: obj.volumeUsd,
    candleStartAt,
    candleEndAt,
    observedAt,
  }
}

function clampThreshold(value: number): number {
  return Math.min(500, Math.max(0.01, Math.round(value * 100) / 100))
}

function clampHolderThreshold(value: number): number {
  return Math.min(100, Math.max(0.01, Math.round(value * 100) / 100))
}

function clampMultiplier(value: number): number {
  return Math.min(1000, Math.max(1.01, Math.round(value * 100) / 100))
}

function validateOptionalRuleId(rawRuleId: unknown, fallback: string): string | null {
  if (rawRuleId === undefined || rawRuleId === null) return fallback
  if (typeof rawRuleId !== 'string') return null
  const trimmed = rawRuleId.trim()
  if (!RULE_ID_RE.test(trimmed)) return null
  return trimmed
}

export function validateWatchRules(
  raw: unknown,
): { ok: true; rules: NormalizedIncomingWatchRule[] } | { ok: false; error: string; code: string } {
  if (!Array.isArray(raw)) {
    return { ok: false, error: 'watches must be an array.', code: 'invalid_watches' }
  }
  if (raw.length > MAX_WATCHES_PER_SUBSCRIPTION) {
    return {
      ok: false,
      error: `At most ${MAX_WATCHES_PER_SUBSCRIPTION} watched rules may be synced per browser.`,
      code: 'too_many_watches',
    }
  }

  const seen = new Set<string>()
  const rules: NormalizedIncomingWatchRule[] = []

  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, error: 'Each watch entry must be an object.', code: 'invalid_watch_entry' }
    }
    const obj = item as Record<string, unknown>
    const rawMetric = obj.metric === undefined || obj.metric === null ? 'price_pct' : obj.metric
    if (
      rawMetric !== 'price_pct' &&
      rawMetric !== 'pool_reserve' &&
      rawMetric !== 'holder_concentration' &&
      rawMetric !== 'volume_spike'
    ) {
      return { ok: false, error: 'Unsupported watch rule metric.', code: 'invalid_metric' }
    }
    const metric: WatchMetric = rawMetric

    const mint = typeof obj.mint === 'string' ? obj.mint.trim() : ''
    if (!SOLANA_MINT_RE.test(mint)) {
      return { ok: false, error: 'Invalid Solana mint address in watches.', code: 'invalid_mint' }
    }

    let coinId: string | null = null
    if (typeof obj.coinId === 'string' && obj.coinId.trim()) {
      const trimmedId = obj.coinId.trim()
      if (!COINGECKO_ID_RE.test(trimmedId)) {
        return { ok: false, error: 'Invalid CoinGecko coinId in watches.', code: 'invalid_coin_id' }
      }
      coinId = trimmedId
    }

    const symbol = typeof obj.symbol === 'string' ? obj.symbol.trim().slice(0, 24) : ''
    const name = typeof obj.name === 'string' ? obj.name.trim().slice(0, 80) : ''
    if (!symbol || !name) {
      return { ok: false, error: 'Watch symbol and name are required.', code: 'invalid_watch_entry' }
    }

    if (metric === 'price_pct') {
      const ruleId = validateOptionalRuleId(obj.ruleId, `${mint}:price_pct`)
      if (!ruleId) {
        return { ok: false, error: 'Invalid ruleId in watches.', code: 'invalid_rule_id' }
      }
      if (typeof obj.thresholdPct !== 'number' || !Number.isFinite(obj.thresholdPct) || obj.thresholdPct <= 0) {
        return { ok: false, error: 'Watch thresholdPct must be a positive number.', code: 'invalid_threshold' }
      }
      const baseline = validatePriceSnapshot(obj.baseline)
      const latest = validatePriceSnapshot(obj.latest)
      if (baseline === 'invalid' || latest === 'invalid') {
        return { ok: false, error: 'Invalid price snapshot in watches.', code: 'invalid_snapshot' }
      }
      if (seen.has(ruleId)) continue
      seen.add(ruleId)
      rules.push({
        ruleId,
        metric: 'price_pct',
        mint,
        coinId,
        symbol,
        name,
        thresholdPct: clampThreshold(obj.thresholdPct),
        baseline,
        latest,
      })
      continue
    }

    if (metric === 'pool_reserve') {
      const poolAddress = typeof obj.poolAddress === 'string' ? obj.poolAddress.trim() : ''
      if (!SOLANA_MINT_RE.test(poolAddress)) {
        return {
          ok: false,
          error: 'Valid exact poolAddress is required for pool_reserve watches.',
          code: 'invalid_pool_address',
        }
      }
      const rawDirection = obj.direction === undefined || obj.direction === null ? 'both' : obj.direction
      if (rawDirection !== 'both' && rawDirection !== 'drop' && rawDirection !== 'rise') {
        return {
          ok: false,
          error: 'pool_reserve direction must be both, drop, or rise.',
          code: 'invalid_direction',
        }
      }
      const direction: PoolReserveDirection = rawDirection
      const ruleId = validateOptionalRuleId(obj.ruleId, `${mint}:pool_reserve:${poolAddress}`)
      if (!ruleId) {
        return { ok: false, error: 'Invalid ruleId in watches.', code: 'invalid_rule_id' }
      }
      if (typeof obj.thresholdPct !== 'number' || !Number.isFinite(obj.thresholdPct) || obj.thresholdPct <= 0) {
        return { ok: false, error: 'Watch thresholdPct must be a positive number.', code: 'invalid_threshold' }
      }
      const baseline = validatePoolReserveSnapshot(obj.baseline, { allowZero: false })
      const latest = validatePoolReserveSnapshot(obj.latest, { allowZero: true })
      if (baseline === 'invalid' || latest === 'invalid') {
        return { ok: false, error: 'Invalid pool reserve snapshot in watches.', code: 'invalid_snapshot' }
      }
      const poolName =
        typeof obj.poolName === 'string' && obj.poolName.trim() ? obj.poolName.trim().slice(0, 80) : null
      if (seen.has(ruleId)) continue
      seen.add(ruleId)
      rules.push({
        ruleId,
        metric: 'pool_reserve',
        mint,
        coinId,
        symbol,
        name,
        poolAddress,
        poolName,
        direction,
        thresholdPct: clampThreshold(obj.thresholdPct),
        baseline,
        latest,
      })
      continue
    }

    if (metric === 'holder_concentration') {
      const rawDirection = obj.direction === undefined || obj.direction === null ? 'above' : obj.direction
      if (rawDirection !== 'above' && rawDirection !== 'below') {
        return {
          ok: false,
          error: 'holder_concentration direction must be above or below.',
          code: 'invalid_direction',
        }
      }
      const direction: HolderConcentrationDirection = rawDirection
      const ruleId = validateOptionalRuleId(obj.ruleId, `${mint}:holder_concentration:${direction}`)
      if (!ruleId) {
        return { ok: false, error: 'Invalid ruleId in watches.', code: 'invalid_rule_id' }
      }
      if (
        typeof obj.thresholdPct !== 'number' ||
        !Number.isFinite(obj.thresholdPct) ||
        obj.thresholdPct <= 0 ||
        obj.thresholdPct > 100
      ) {
        return {
          ok: false,
          error: 'holder_concentration thresholdPct must be between 0.01 and 100.',
          code: 'invalid_threshold',
        }
      }
      const baseline = validateHolderConcentrationSnapshot(obj.baseline)
      const latest = validateHolderConcentrationSnapshot(obj.latest)
      if (baseline === 'invalid' || latest === 'invalid') {
        return { ok: false, error: 'Invalid holder concentration snapshot in watches.', code: 'invalid_snapshot' }
      }
      if (seen.has(ruleId)) continue
      seen.add(ruleId)
      rules.push({
        ruleId,
        metric: 'holder_concentration',
        mint,
        coinId,
        symbol,
        name,
        direction,
        thresholdPct: clampHolderThreshold(obj.thresholdPct),
        baseline,
        latest,
      })
      continue
    }

    const ruleId = validateOptionalRuleId(obj.ruleId, `${mint}:volume_spike`)
    if (!ruleId) {
      return { ok: false, error: 'Invalid ruleId in watches.', code: 'invalid_rule_id' }
    }
    if (
      typeof obj.thresholdMultiplier !== 'number' ||
      !Number.isFinite(obj.thresholdMultiplier) ||
      obj.thresholdMultiplier <= 1 ||
      obj.thresholdMultiplier > 1000
    ) {
      return {
        ok: false,
        error: 'volume_spike thresholdMultiplier must be greater than 1 and at most 1000.',
        code: 'invalid_threshold',
      }
    }
    const baseline = validateVolumeBaselineSnapshot(obj.baseline)
    const latest = validateVolumeLatestSnapshot(obj.latest)
    if (baseline === 'invalid' || latest === 'invalid') {
      return { ok: false, error: 'Invalid volume spike snapshot in watches.', code: 'invalid_snapshot' }
    }
    if (seen.has(ruleId)) continue
    seen.add(ruleId)
    rules.push({
      ruleId,
      metric: 'volume_spike',
      mint,
      coinId,
      symbol,
      name,
      thresholdMultiplier: clampMultiplier(obj.thresholdMultiplier),
      baseline,
      latest,
    })
  }

  return { ok: true, rules }
}

export function extractBrowserToken(request: Request): string | null {
  const authHeader = request.headers.get('authorization')
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const candidate = authHeader.slice('Bearer '.length).trim()
    return BROWSER_TOKEN_RE.test(candidate) ? candidate : null
  }
  const customHeader = request.headers.get('x-sounding-push-token')?.trim() ?? ''
  return BROWSER_TOKEN_RE.test(customHeader) ? customHeader : null
}
