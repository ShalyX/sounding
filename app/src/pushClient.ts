import type {
  HolderConcentrationDirection,
  NonPriceWatchRule,
  PoolReserveDirection,
} from './nonPriceWatchRules'
import { isValidSolanaMint, type WatchEntry } from './watchboardModel'

export const PUSH_TOKEN_STORAGE_KEY = 'sounding.push.token.v1'
export const PUSH_OPTIN_STORAGE_KEY = 'sounding.push.enabled.v1'
export const CARRIED_ALERT_STORAGE_KEY = 'sounding.tapped-alert.v1'
export const MAX_SYNCED_WATCHES = 20
const BROWSER_TOKEN_RE = /^[A-Za-z0-9_-]{32,128}$/
const RULE_ID_RE = /^[A-Za-z0-9:_-]{1,128}$/

export type PushStatusKind =
  | 'checking'
  | 'unsupported'
  | 'unavailable'
  | 'denied'
  | 'off'
  | 'enabling'
  | 'disabling'
  | 'enabled'
  | 'error'

export interface PushStateSnapshot {
  kind: PushStatusKind
  vapidPublicKey: string | null
  maxWatches: number
  message: string
  syncedCount: number
}

export interface SerializedPushWatch {
  mint: string
  coinId: string | null
  symbol: string
  name: string
  thresholdPct: number
  baseline: {
    priceUsd: number
    observedAt: string
    upstreamUpdatedAt: string | null
  } | null
  latest: {
    priceUsd: number
    observedAt: string
    upstreamUpdatedAt: string | null
  } | null
}

export interface SerializedPoolReservePushRule {
  ruleId: string
  metric: 'pool_reserve'
  mint: string
  coinId: string | null
  symbol: string
  name: string
  poolAddress: string
  poolName: string | null
  direction: PoolReserveDirection
  thresholdPct: number
  baseline: {
    reserveUsd: number
    observedAt: string
    upstreamUpdatedAt: string | null
  } | null
  latest: null
}

export interface SerializedHolderConcentrationPushRule {
  ruleId: string
  metric: 'holder_concentration'
  mint: string
  coinId: string | null
  symbol: string
  name: string
  direction: HolderConcentrationDirection
  thresholdPct: number
  baseline: {
    top10SharePct: number
    observedAt: string
    upstreamUpdatedAt: string | null
  } | null
  latest: null
}

export interface SerializedVolumeSpikePushRule {
  ruleId: string
  metric: 'volume_spike'
  mint: string
  coinId: string | null
  symbol: string
  name: string
  thresholdMultiplier: number
  baseline: null
  latest: null
}

export type SerializedPushRule =
  | SerializedPushWatch
  | SerializedPoolReservePushRule
  | SerializedHolderConcentrationPushRule
  | SerializedVolumeSpikePushRule

export interface CarriedMeasurement {
  value: number
  unit: 'usd' | 'pct' | 'x'
  observedAt: string
  upstreamUpdatedAt: string | null
  label?: string
  windowStartAt?: string | null
  windowEndAt?: string | null
}

export interface CarriedStructuralAlert {
  ruleId: string | null
  metric: 'pool_reserve' | 'holder_concentration' | 'volume_spike'
  mint: string
  symbol: string
  name: string | null
  poolAddress: string | null
  poolName: string | null
  direction: PoolReserveDirection | HolderConcentrationDirection | null
  thresholdPct: number | null
  thresholdMultiplier: number | null
  movedPct: number | null
  spikeRatio: number | null
  before: CarriedMeasurement | null
  after: CarriedMeasurement | null
  time: string | null
  observedAt: string | null
  title: string | null
  body: string | null
}

export interface PushConfigResponse {
  available: boolean
  vapidPublicKey: string | null
  maxWatches: number
  reason?: string
}

export interface PushEnvAdapter {
  fetchImpl?: typeof fetch
  storage?: Storage | null
  isSecureContext?: boolean
  serviceWorker?: ServiceWorkerContainer
  hasPushManager?: boolean
  notification?: {
    permission: NotificationPermission
    requestPermission: () => Promise<NotificationPermission>
  }
}

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

export function urlBase64ToUint8Array(base64Url: string): Uint8Array<ArrayBuffer> {
  const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/')
  const pad = base64.length % 4 === 0 ? '' : '='.repeat(4 - (base64.length % 4))
  const raw = atob(base64 + pad)
  const buffer = new ArrayBuffer(raw.length)
  const output = new Uint8Array(buffer)
  for (let i = 0; i < raw.length; i += 1) {
    output[i] = raw.charCodeAt(i)
  }
  return output
}

export function getOrCreateBrowserToken(storage: Storage | null | undefined): string {
  if (storage) {
    try {
      const existing = storage.getItem(PUSH_TOKEN_STORAGE_KEY)
      if (existing && BROWSER_TOKEN_RE.test(existing)) {
        return existing
      }
    } catch {
      // Ignore storage access errors
    }
  }
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  const generated = encodeBase64Url(bytes)
  if (storage) {
    try {
      storage.setItem(PUSH_TOKEN_STORAGE_KEY, generated)
    } catch {
      // Ignore quota errors
    }
  }
  return generated
}

function getStoredOptIn(storage: Storage | null | undefined): boolean {
  if (!storage) return false
  try {
    return storage.getItem(PUSH_OPTIN_STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

function setStoredOptIn(storage: Storage | null | undefined, enabled: boolean): void {
  if (!storage) return
  try {
    if (enabled) storage.setItem(PUSH_OPTIN_STORAGE_KEY, '1')
    else storage.removeItem(PUSH_OPTIN_STORAGE_KEY)
  } catch {
    // Ignore storage errors
  }
}

export function serializeWatchesForPush(
  watches: readonly WatchEntry[],
  nonPriceRules: readonly NonPriceWatchRule[] = [],
): SerializedPushRule[] {
  const priceRules: SerializedPushWatch[] = watches.map((w) => ({
    mint: w.mint,
    coinId: w.coinId,
    symbol: w.symbol,
    name: w.name,
    thresholdPct: w.thresholdPct,
    baseline: w.baseline
      ? {
          priceUsd: w.baseline.priceUsd,
          observedAt: w.baseline.observedAt,
          upstreamUpdatedAt: w.baseline.upstreamUpdatedAt,
        }
      : null,
    latest: w.latest
      ? {
          priceUsd: w.latest.priceUsd,
          observedAt: w.latest.observedAt,
          upstreamUpdatedAt: w.latest.upstreamUpdatedAt,
        }
      : null,
  }))

  const structuralRules: SerializedPushRule[] = nonPriceRules.map((rule) => {
    if (rule.metric === 'pool_reserve') {
      const validBaseline =
        rule.baseline && Number.isFinite(rule.baseline.reserveUsd) && rule.baseline.reserveUsd > 0
          ? {
              reserveUsd: rule.baseline.reserveUsd,
              observedAt: rule.baseline.observedAt,
              upstreamUpdatedAt: rule.baseline.upstreamUpdatedAt,
            }
          : null
      return {
        ruleId: rule.ruleId,
        metric: 'pool_reserve',
        mint: rule.mint,
        coinId: rule.coinId,
        symbol: rule.symbol,
        name: rule.name,
        poolAddress: rule.poolAddress,
        poolName: rule.poolName,
        direction: rule.direction,
        thresholdPct: rule.thresholdPct,
        baseline: validBaseline,
        latest: null,
      }
    }
    if (rule.metric === 'holder_concentration') {
      return {
        ruleId: rule.ruleId,
        metric: 'holder_concentration',
        mint: rule.mint,
        coinId: rule.coinId,
        symbol: rule.symbol,
        name: rule.name,
        direction: rule.direction,
        thresholdPct: rule.thresholdPct,
        baseline: rule.baseline
          ? {
              top10SharePct: rule.baseline.top10SharePct,
              observedAt: rule.baseline.observedAt,
              upstreamUpdatedAt: rule.baseline.upstreamUpdatedAt,
            }
          : null,
        latest: null,
      }
    }
    return {
      ruleId: rule.ruleId,
      metric: 'volume_spike',
      mint: rule.mint,
      coinId: rule.coinId,
      symbol: rule.symbol,
      name: rule.name,
      thresholdMultiplier: rule.thresholdMultiplier,
      baseline: null,
      latest: null,
    }
  })

  return [...priceRules, ...structuralRules]
}

export function fingerprintPushWatches(
  watches: readonly WatchEntry[],
  nonPriceRules: readonly NonPriceWatchRule[] = [],
): string {
  return JSON.stringify(serializeWatchesForPush(watches, nonPriceRules))
}

function resolveAdapter(adapter: PushEnvAdapter = {}) {
  const hasWindow = typeof window !== 'undefined'
  const hasNav = typeof navigator !== 'undefined'
  const rawFetch = adapter.fetchImpl ?? globalThis.fetch
  const fetchImpl: typeof fetch = (input, init) => rawFetch(input, init)
  return {
    fetchImpl,
    storage: adapter.storage !== undefined ? adapter.storage : hasWindow ? window.localStorage : null,
    isSecureContext: adapter.isSecureContext !== undefined ? adapter.isSecureContext : hasWindow ? window.isSecureContext : false,
    serviceWorker: adapter.serviceWorker ?? (hasNav && 'serviceWorker' in navigator ? navigator.serviceWorker : undefined),
    hasPushManager: adapter.hasPushManager !== undefined ? adapter.hasPushManager : hasWindow && 'PushManager' in window,
    notification:
      adapter.notification ??
      (hasWindow && 'Notification' in window
        ? {
            permission: Notification.permission,
            requestPermission: () => Notification.requestPermission(),
          }
        : undefined),
  }
}

async function findPushRegistration(
  sw: ServiceWorkerContainer,
  waitIfOptedIn: boolean,
): Promise<ServiceWorkerRegistration | undefined> {
  const direct = await sw.getRegistration('/')
  if (direct) return direct
  if (typeof sw.getRegistrations === 'function') {
    const all = await sw.getRegistrations()
    const match = all.find((reg) => reg.scope.endsWith('/')) ?? all[0]
    if (match) return match
  }
  if (waitIfOptedIn && sw.ready) {
    return await Promise.race([
      sw.ready,
      new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 1500)),
    ])
  }
  return undefined
}

export function isWebPushSupported(adapter: PushEnvAdapter = {}): boolean {
  const env = resolveAdapter(adapter)
  return Boolean(env.isSecureContext && env.serviceWorker && env.hasPushManager && env.notification)
}

export async function fetchPushConfig(fetchImpl: typeof fetch = globalThis.fetch): Promise<PushConfigResponse> {
  try {
    const response = await fetchImpl('/api/push/config', {
      method: 'GET',
      headers: { accept: 'application/json' },
    })
    const contentType = response.headers.get('content-type')?.toLowerCase() ?? ''
    if (!contentType.includes('application/json')) {
      return {
        available: false,
        vapidPublicKey: null,
        maxWatches: MAX_SYNCED_WATCHES,
        reason: 'Push alerts endpoint is not reachable in this environment.',
      }
    }
    const body = (await response.json()) as Partial<PushConfigResponse>
    if (!response.ok || !body.available || !body.vapidPublicKey) {
      return {
        available: false,
        vapidPublicKey: null,
        maxWatches: typeof body.maxWatches === 'number' ? body.maxWatches : MAX_SYNCED_WATCHES,
        reason: body.reason ?? 'Background push alerts are not configured on this server.',
      }
    }
    return {
      available: true,
      vapidPublicKey: body.vapidPublicKey,
      maxWatches: typeof body.maxWatches === 'number' ? body.maxWatches : MAX_SYNCED_WATCHES,
    }
  } catch {
    return {
      available: false,
      vapidPublicKey: null,
      maxWatches: MAX_SYNCED_WATCHES,
      reason: 'Could not reach the push alert service.',
    }
  }
}

export async function inspectPushState(
  watches: readonly WatchEntry[],
  adapter: PushEnvAdapter = {},
  nonPriceRules: readonly NonPriceWatchRule[] = [],
): Promise<PushStateSnapshot> {
  const env = resolveAdapter(adapter)
  const totalRuleCount = watches.length + nonPriceRules.length
  if (!isWebPushSupported(adapter)) {
    return {
      kind: 'unsupported',
      vapidPublicKey: null,
      maxWatches: MAX_SYNCED_WATCHES,
      message: 'This browser or insecure context does not support Web Push.',
      syncedCount: 0,
    }
  }

  if (env.notification!.permission === 'denied') {
    return {
      kind: 'denied',
      vapidPublicKey: null,
      maxWatches: MAX_SYNCED_WATCHES,
      message: 'Notifications are blocked in browser settings. Allow notifications for this site to enable alerts.',
      syncedCount: 0,
    }
  }

  const config = await fetchPushConfig(env.fetchImpl)
  if (!config.available || !config.vapidPublicKey) {
    return {
      kind: 'unavailable',
      vapidPublicKey: null,
      maxWatches: config.maxWatches,
      message: config.reason ?? 'Background push alerts are not configured on this server.',
      syncedCount: 0,
    }
  }

  if (env.notification!.permission !== 'granted') {
    return {
      kind: 'off',
      vapidPublicKey: config.vapidPublicKey,
      maxWatches: config.maxWatches,
      message: 'Get browser alerts when a watched token crosses its threshold, even with this tab closed.',
      syncedCount: 0,
    }
  }

  const registration = await findPushRegistration(env.serviceWorker!, getStoredOptIn(env.storage))
  const subscription = registration ? await registration.pushManager.getSubscription() : null
  if (!subscription) {
    return {
      kind: 'off',
      vapidPublicKey: config.vapidPublicKey,
      maxWatches: config.maxWatches,
      message: 'Get browser alerts when a watched token crosses its threshold, even with this tab closed.',
      syncedCount: 0,
    }
  }

  const token = getOrCreateBrowserToken(env.storage)
  try {
    const statusRes = await env.fetchImpl('/api/push/subscription', {
      method: 'GET',
      headers: {
        authorization: `Bearer ${token}`,
        'x-sounding-push-endpoint': subscription.endpoint,
      },
    })
    if (statusRes.ok) {
      const body = (await statusRes.json()) as { watchCount?: number }
      setStoredOptIn(env.storage, true)
      return {
        kind: 'enabled',
        vapidPublicKey: config.vapidPublicKey,
        maxWatches: config.maxWatches,
        message:
          totalRuleCount > config.maxWatches
            ? `Background sync paused: ${totalRuleCount} rules exceed the ${config.maxWatches}-rule limit.`
            : `Background alerts on for ${watches.length} watched ${watches.length === 1 ? 'token' : 'tokens'}.`,
        syncedCount: typeof body.watchCount === 'number' ? body.watchCount : totalRuleCount,
      }
    }
    if (statusRes.status === 404 && getStoredOptIn(env.storage)) {
      if (totalRuleCount > config.maxWatches) {
        return {
          kind: 'error',
          vapidPublicKey: config.vapidPublicKey,
          maxWatches: config.maxWatches,
          message: `Cannot sync ${totalRuleCount} rules: limit is ${config.maxWatches} rules per browser.`,
          syncedCount: 0,
        }
      }
      const synced = await postSubscription(subscription, watches, token, env.fetchImpl, nonPriceRules, config.maxWatches)
      if (synced.ok) {
        return {
          kind: 'enabled',
          vapidPublicKey: config.vapidPublicKey,
          maxWatches: config.maxWatches,
          message: `Background alerts on for ${watches.length} watched ${watches.length === 1 ? 'token' : 'tokens'}.`,
          syncedCount: synced.syncedCount,
        }
      }
    }
  } catch {
    // Fall through to off/unavailable gracefully
  }

  return {
    kind: 'off',
    vapidPublicKey: config.vapidPublicKey,
    maxWatches: config.maxWatches,
    message: 'Get browser alerts when a watched token crosses its threshold, even with this tab closed.',
    syncedCount: 0,
  }
}

async function postSubscription(
  subscription: PushSubscription,
  watches: readonly WatchEntry[],
  token: string,
  fetchImpl: typeof fetch,
  nonPriceRules: readonly NonPriceWatchRule[] = [],
  maxWatches: number = MAX_SYNCED_WATCHES,
): Promise<{ ok: true; syncedCount: number } | { ok: false; error: string }> {
  const serialized = serializeWatchesForPush(watches, nonPriceRules)
  if (serialized.length > maxWatches) {
    return {
      ok: false,
      error: `Cannot sync ${serialized.length} rules: limit is ${maxWatches} rules per browser.`,
    }
  }
  const response = await fetchImpl('/api/push/subscription', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      subscription: subscription.toJSON(),
      watches: serialized,
    }),
  })
  const data = (await response.json().catch(() => ({}))) as { syncedCount?: number; error?: string }
  if (!response.ok) {
    return { ok: false, error: data.error ?? `Push registration failed (HTTP ${response.status}).` }
  }
  return { ok: true, syncedCount: typeof data.syncedCount === 'number' ? data.syncedCount : serialized.length }
}

export async function enablePushAlerts(
  watches: readonly WatchEntry[],
  vapidPublicKey: string,
  maxWatches: number,
  adapter: PushEnvAdapter = {},
  nonPriceRules: readonly NonPriceWatchRule[] = [],
): Promise<PushStateSnapshot> {
  const env = resolveAdapter(adapter)
  if (!isWebPushSupported(adapter)) {
    return {
      kind: 'unsupported',
      vapidPublicKey: null,
      maxWatches,
      message: 'This browser does not support Web Push.',
      syncedCount: 0,
    }
  }

  const totalRuleCount = watches.length + nonPriceRules.length
  if (totalRuleCount > maxWatches) {
    return {
      kind: 'error',
      vapidPublicKey,
      maxWatches,
      message: `Cannot enable background alerts: ${totalRuleCount} rules exceed the ${maxWatches}-rule limit. Remove ${totalRuleCount - maxWatches} rule(s) first.`,
      syncedCount: 0,
    }
  }

  const permission = await env.notification!.requestPermission()
  if (permission === 'denied') {
    setStoredOptIn(env.storage, false)
    return {
      kind: 'denied',
      vapidPublicKey: null,
      maxWatches,
      message: 'Notifications are blocked in browser settings. Allow notifications for this site to enable alerts.',
      syncedCount: 0,
    }
  }
  if (permission !== 'granted') {
    return {
      kind: 'off',
      vapidPublicKey,
      maxWatches,
      message: 'Notification permission was not granted.',
      syncedCount: 0,
    }
  }

  try {
    const registration = await env.serviceWorker!.register('/sw.js', { scope: '/' })
    await env.serviceWorker!.ready
    let subscription = await registration.pushManager.getSubscription()
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
      })
    }
    const token = getOrCreateBrowserToken(env.storage)
    const saved = await postSubscription(subscription, watches, token, env.fetchImpl, nonPriceRules, maxWatches)
    if (!saved.ok) {
      return {
        kind: 'error',
        vapidPublicKey,
        maxWatches,
        message: saved.error,
        syncedCount: 0,
      }
    }
    setStoredOptIn(env.storage, true)
    return {
      kind: 'enabled',
      vapidPublicKey,
      maxWatches,
      message: `Background alerts on for ${watches.length} watched ${watches.length === 1 ? 'token' : 'tokens'}.`,
      syncedCount: saved.syncedCount,
    }
  } catch (error: unknown) {
    const reason = error instanceof Error && error.message ? error.message : 'Could not enable browser push alerts.'
    return {
      kind: 'error',
      vapidPublicKey,
      maxWatches,
      message: reason,
      syncedCount: 0,
    }
  }
}

export async function disablePushAlerts(
  vapidPublicKey: string | null,
  maxWatches: number,
  adapter: PushEnvAdapter = {},
): Promise<PushStateSnapshot> {
  const env = resolveAdapter(adapter)
  const token = getOrCreateBrowserToken(env.storage)
  setStoredOptIn(env.storage, false)
  try {
    const registration = await env.serviceWorker?.getRegistration('/')
    const subscription = registration ? await registration.pushManager.getSubscription() : null
    if (subscription) {
      await env.fetchImpl('/api/push/subscription', {
        method: 'DELETE',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ endpoint: subscription.endpoint }),
      }).catch(() => undefined)
      await subscription.unsubscribe().catch(() => false)
    }
  } catch {
    // Ensure UI still transitions cleanly to off
  }
  return {
    kind: 'off',
    vapidPublicKey,
    maxWatches,
    message: 'Background alerts are off. Turn on to receive alerts when this tab is closed.',
    syncedCount: 0,
  }
}

export async function syncPushWatches(
  watches: readonly WatchEntry[],
  adapter: PushEnvAdapter = {},
  nonPriceRules: readonly NonPriceWatchRule[] = [],
  maxWatches: number = MAX_SYNCED_WATCHES,
): Promise<{ ok: boolean; syncedCount: number; overLimit?: boolean; error?: string }> {
  const serialized = serializeWatchesForPush(watches, nonPriceRules)
  if (serialized.length > maxWatches) {
    return {
      ok: false,
      syncedCount: 0,
      overLimit: true,
      error: `Cannot sync ${serialized.length} rules: limit is ${maxWatches} rules per browser.`,
    }
  }
  const env = resolveAdapter(adapter)
  if (!isWebPushSupported(adapter) || env.notification?.permission !== 'granted') {
    return { ok: false, syncedCount: 0 }
  }
  const registration = await findPushRegistration(env.serviceWorker!, getStoredOptIn(env.storage))
  const subscription = registration ? await registration.pushManager.getSubscription() : null
  if (!subscription) {
    return { ok: false, syncedCount: 0 }
  }
  const token = getOrCreateBrowserToken(env.storage)
  const response = await env.fetchImpl('/api/push/subscription', {
    method: 'PUT',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      endpoint: subscription.endpoint,
      watches: serialized,
    }),
  })
  if (response.status === 404) {
    const reRegistered = await postSubscription(subscription, watches, token, env.fetchImpl, nonPriceRules, maxWatches)
    return { ok: reRegistered.ok, syncedCount: reRegistered.ok ? reRegistered.syncedCount : 0 }
  }
  if (!response.ok) {
    return { ok: false, syncedCount: 0 }
  }
  const body = (await response.json().catch(() => ({}))) as { syncedCount?: number }
  return { ok: true, syncedCount: typeof body.syncedCount === 'number' ? body.syncedCount : serialized.length }
}

function normalizeIso(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null
}

function parseMeasurement(raw: unknown): CarriedMeasurement | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const obj = raw as Record<string, unknown>
  if (typeof obj.value !== 'number' || !Number.isFinite(obj.value)) return null
  const unit = obj.unit === 'usd' || obj.unit === 'pct' || obj.unit === 'x' ? obj.unit : null
  const observedAt = normalizeIso(obj.observedAt)
  if (!unit || !observedAt) return null
  const upstreamUpdatedAt = obj.upstreamUpdatedAt === null || obj.upstreamUpdatedAt === undefined ? null : normalizeIso(obj.upstreamUpdatedAt)
  if (obj.upstreamUpdatedAt !== null && obj.upstreamUpdatedAt !== undefined && !upstreamUpdatedAt) return null
  const out: CarriedMeasurement = { value: obj.value, unit, observedAt, upstreamUpdatedAt }
  if (typeof obj.label === 'string' && obj.label.trim()) out.label = obj.label.trim().slice(0, 80)
  const windowStartAt = normalizeIso(obj.windowStartAt)
  const windowEndAt = normalizeIso(obj.windowEndAt)
  if (windowStartAt) out.windowStartAt = windowStartAt
  if (windowEndAt) out.windowEndAt = windowEndAt
  return out
}

export function parseCarriedStructuralAlert(raw: unknown): CarriedStructuralAlert | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const obj = raw as Record<string, unknown>
  const metric =
    obj.metric === 'pool_reserve' || obj.metric === 'holder_concentration' || obj.metric === 'volume_spike'
      ? obj.metric
      : null
  const mint = typeof obj.mint === 'string' ? obj.mint.trim() : ''
  if (!metric || !isValidSolanaMint(mint)) return null
  const ruleId = typeof obj.ruleId === 'string' && RULE_ID_RE.test(obj.ruleId.trim()) ? obj.ruleId.trim() : null
  const symbol = typeof obj.symbol === 'string' && obj.symbol.trim() ? obj.symbol.trim().slice(0, 24) : 'Sounding'
  const name = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim().slice(0, 80) : null
  const rawPool = typeof obj.poolAddress === 'string' ? obj.poolAddress.trim() : ''
  const poolAddress = isValidSolanaMint(rawPool) ? rawPool : null
  const poolName = typeof obj.poolName === 'string' && obj.poolName.trim() ? obj.poolName.trim().slice(0, 80) : null
  const direction =
    obj.direction === 'both' ||
    obj.direction === 'drop' ||
    obj.direction === 'rise' ||
    obj.direction === 'above' ||
    obj.direction === 'below'
      ? obj.direction
      : null
  const finiteOrNull = (val: unknown) => (typeof val === 'number' && Number.isFinite(val) ? val : null)

  return {
    ruleId,
    metric,
    mint,
    symbol,
    name,
    poolAddress,
    poolName,
    direction,
    thresholdPct: finiteOrNull(obj.thresholdPct),
    thresholdMultiplier: finiteOrNull(obj.thresholdMultiplier),
    movedPct: finiteOrNull(obj.movedPct),
    spikeRatio: finiteOrNull(obj.spikeRatio),
    before: parseMeasurement(obj.before),
    after: parseMeasurement(obj.after),
    time: normalizeIso(obj.time),
    observedAt: normalizeIso(obj.observedAt),
    title: typeof obj.title === 'string' && obj.title.trim() ? obj.title.trim().slice(0, 120) : null,
    body: typeof obj.body === 'string' && obj.body.trim() ? obj.body.trim().slice(0, 240) : null,
  }
}

export function loadStoredCarriedAlert(storage: Storage | null | undefined): CarriedStructuralAlert | null {
  if (!storage) return null
  try {
    const raw = storage.getItem(CARRIED_ALERT_STORAGE_KEY)
    if (!raw) return null
    return parseCarriedStructuralAlert(JSON.parse(raw))
  } catch {
    return null
  }
}

export function saveStoredCarriedAlert(
  storage: Storage | null | undefined,
  alert: CarriedStructuralAlert | null,
): void {
  if (!storage) return
  try {
    if (alert) storage.setItem(CARRIED_ALERT_STORAGE_KEY, JSON.stringify(alert))
    else storage.removeItem(CARRIED_ALERT_STORAGE_KEY)
  } catch {
    // Ignore storage errors
  }
}

export function consumeCarriedStructuralAlertFromUrl(
  loc: { pathname: string; search: string; hash: string } | undefined = typeof window !== 'undefined'
    ? window.location
    : undefined,
  historyObj: { replaceState: (data: unknown, unused: string, url?: string | URL | null) => void } | undefined = typeof window !== 'undefined'
    ? window.history
    : undefined,
): CarriedStructuralAlert | null {
  if (!loc || !loc.search) return null
  const params = new URLSearchParams(loc.search)
  const raw = params.get('push_alert')
  if (!raw) return null
  params.delete('push_alert')
  const nextSearch = params.toString()
  const cleanUrl = `${loc.pathname || '/'}${nextSearch ? `?${nextSearch}` : ''}${loc.hash || ''}`
  try {
    historyObj?.replaceState(null, '', cleanUrl)
  } catch {
    // Ignore history replaceState errors
  }
  try {
    return parseCarriedStructuralAlert(JSON.parse(raw))
  } catch {
    return null
  }
}

export function installServiceWorkerMintNavigation(
  onStructuralAlert?: (alert: CarriedStructuralAlert) => void,
): () => void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return () => {}
  }
  const onMessage = (event: MessageEvent) => {
    const data = event.data as { type?: string; mint?: string; alert?: unknown } | null
    if (data?.type !== 'sounding:open-mint') return
    const mint = typeof data.mint === 'string' ? data.mint.trim() : ''
    const targetHash = isValidSolanaMint(mint) ? `#/watch/${encodeURIComponent(mint)}` : '#/watch'
    if (window.location.hash !== targetHash) {
      window.location.hash = targetHash
    }
    const parsedAlert = parseCarriedStructuralAlert(data.alert)
    if (parsedAlert) {
      saveStoredCarriedAlert(window.sessionStorage, parsedAlert)
      onStructuralAlert?.(parsedAlert)
    }
  }
  navigator.serviceWorker.addEventListener('message', onMessage)
  return () => navigator.serviceWorker.removeEventListener('message', onMessage)
}
