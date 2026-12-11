import { coingeckoClient } from './coingecko'
import { filterHolderConcentration, getHolderPoolAddresses } from '../../api/_lib/holderFilter'
import { isValidSolanaMint } from './watchboardModel'

export const NON_PRICE_RULES_STORAGE_KEY = 'sounding.watch-rules.v1'

export type NonPriceRuleMetric = 'pool_reserve' | 'holder_concentration' | 'volume_spike'
export type PoolReserveDirection = 'both' | 'drop' | 'rise'
export type HolderConcentrationDirection = 'above' | 'below'

export interface PoolReserveSnapshot {
  reserveUsd: number
  observedAt: string
  upstreamUpdatedAt: string | null
}

export interface HolderConcentrationSnapshot {
  top10SharePct: number
  observedAt: string
  upstreamUpdatedAt: string | null
}

export interface LocalPoolReserveRule {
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
  baseline: PoolReserveSnapshot | null
}

export interface LocalHolderConcentrationRule {
  ruleId: string
  metric: 'holder_concentration'
  mint: string
  coinId: string | null
  symbol: string
  name: string
  direction: HolderConcentrationDirection
  thresholdPct: number
  baseline: HolderConcentrationSnapshot | null
}

export interface LocalVolumeSpikeRule {
  ruleId: string
  metric: 'volume_spike'
  mint: string
  coinId: string | null
  symbol: string
  name: string
  thresholdMultiplier: number
  baseline?: null
}

export type NonPriceWatchRule =
  | LocalPoolReserveRule
  | LocalHolderConcentrationRule
  | LocalVolumeSpikeRule

export interface TrackedPoolOption {
  address: string
  name: string
  reserveUsd: number | null
  updatedAt: string | null
}

export interface HolderBaselineOption {
  top10SharePct: number | null
  count: number
  updatedAt: string | null
}

interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

const DECIMAL_RE = /^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i
const COINGECKO_ID_RE = /^[a-z0-9][a-z0-9-]{0,127}$/
const RULE_ID_RE = /^[A-Za-z0-9:_-]{1,128}$/

const listeners = new Set<() => void>()

export function subscribeNonPriceRules(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function notifyListeners(): void {
  for (const listener of listeners) {
    listener()
  }
}

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

function normalizeIsoTimestamp(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    const ms = value > 1e12 ? value : value * 1000
    return new Date(ms).toISOString()
  }
  if (typeof value !== 'string' || !value.trim()) return null
  const ms = Date.parse(value)
  if (!Number.isFinite(ms)) return null
  return new Date(ms).toISOString()
}

function parseNonNegativeDecimal(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= 0 ? value : null
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed || !DECIMAL_RE.test(trimmed)) return null
    const n = Number(trimmed)
    return Number.isFinite(n) && n >= 0 ? n : null
  }
  return null
}

export function clampPoolThreshold(value: number): number {
  return Math.min(500, Math.max(0.01, Math.round(value * 100) / 100))
}

export function clampHolderThreshold(value: number): number {
  return Math.min(100, Math.max(0.01, Math.round(value * 100) / 100))
}

export function clampVolumeMultiplier(value: number): number {
  return Math.min(1000, Math.max(1.01, Math.round(value * 100) / 100))
}

export function buildPoolReserveRuleId(mint: string, poolAddress: string): string {
  return `${mint}:pool_reserve:${poolAddress}`
}

export function buildHolderConcentrationRuleId(mint: string, direction: HolderConcentrationDirection): string {
  return `${mint}:holder_concentration:${direction}`
}

export function buildVolumeSpikeRuleId(mint: string): string {
  return `${mint}:volume_spike`
}

function validatePoolBaseline(raw: unknown): PoolReserveSnapshot | null | 'invalid' {
  if (raw === null || raw === undefined) return null
  const obj = asObject(raw)
  if (!obj) return 'invalid'
  if (typeof obj.reserveUsd !== 'number' || !Number.isFinite(obj.reserveUsd) || obj.reserveUsd <= 0) {
    return 'invalid'
  }
  const observedAt = normalizeIsoTimestamp(obj.observedAt)
  if (!observedAt) return 'invalid'
  const upstreamUpdatedAt =
    obj.upstreamUpdatedAt === null || obj.upstreamUpdatedAt === undefined
      ? null
      : normalizeIsoTimestamp(obj.upstreamUpdatedAt)
  if (obj.upstreamUpdatedAt !== null && obj.upstreamUpdatedAt !== undefined && !upstreamUpdatedAt) {
    return 'invalid'
  }
  return { reserveUsd: obj.reserveUsd, observedAt, upstreamUpdatedAt }
}

function validateHolderBaseline(raw: unknown): HolderConcentrationSnapshot | null | 'invalid' {
  if (raw === null || raw === undefined) return null
  const obj = asObject(raw)
  if (!obj) return 'invalid'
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
  const upstreamUpdatedAt =
    obj.upstreamUpdatedAt === null || obj.upstreamUpdatedAt === undefined
      ? null
      : normalizeIsoTimestamp(obj.upstreamUpdatedAt)
  if (obj.upstreamUpdatedAt !== null && obj.upstreamUpdatedAt !== undefined && !upstreamUpdatedAt) {
    return 'invalid'
  }
  return { top10SharePct: obj.top10SharePct, observedAt, upstreamUpdatedAt }
}

function normalizeNonPriceRule(raw: unknown): NonPriceWatchRule | null {
  const obj = asObject(raw)
  if (!obj) return null
  const mint = typeof obj.mint === 'string' ? obj.mint.trim() : ''
  if (!isValidSolanaMint(mint)) return null
  const rawCoinId = typeof obj.coinId === 'string' && obj.coinId.trim() ? obj.coinId.trim() : null
  const coinId = rawCoinId && COINGECKO_ID_RE.test(rawCoinId) ? rawCoinId : null
  const symbol = typeof obj.symbol === 'string' ? obj.symbol.trim().slice(0, 24) : ''
  const name = typeof obj.name === 'string' ? obj.name.trim().slice(0, 80) : ''
  if (!symbol || !name) return null

  if (obj.metric === 'pool_reserve') {
    const poolAddress = typeof obj.poolAddress === 'string' ? obj.poolAddress.trim() : ''
    if (!isValidSolanaMint(poolAddress)) return null
    const direction = obj.direction === 'drop' || obj.direction === 'rise' || obj.direction === 'both' ? obj.direction : null
    if (!direction) return null
    if (typeof obj.thresholdPct !== 'number' || !Number.isFinite(obj.thresholdPct) || obj.thresholdPct <= 0) return null
    const baseline = validatePoolBaseline(obj.baseline)
    if (baseline === 'invalid') return null
    const fallbackId = buildPoolReserveRuleId(mint, poolAddress)
    const ruleId = typeof obj.ruleId === 'string' && RULE_ID_RE.test(obj.ruleId.trim()) ? obj.ruleId.trim() : fallbackId
    const poolName = typeof obj.poolName === 'string' && obj.poolName.trim() ? obj.poolName.trim().slice(0, 80) : null
    return {
      ruleId,
      metric: 'pool_reserve',
      mint,
      coinId,
      symbol,
      name,
      poolAddress,
      poolName,
      direction,
      thresholdPct: clampPoolThreshold(obj.thresholdPct),
      baseline,
    }
  }

  if (obj.metric === 'holder_concentration') {
    const direction = obj.direction === 'above' || obj.direction === 'below' ? obj.direction : null
    if (!direction) return null
    if (
      typeof obj.thresholdPct !== 'number' ||
      !Number.isFinite(obj.thresholdPct) ||
      obj.thresholdPct <= 0 ||
      obj.thresholdPct > 100
    ) {
      return null
    }
    const baseline = validateHolderBaseline(obj.baseline)
    if (baseline === 'invalid') return null
    const fallbackId = buildHolderConcentrationRuleId(mint, direction)
    const ruleId = typeof obj.ruleId === 'string' && RULE_ID_RE.test(obj.ruleId.trim()) ? obj.ruleId.trim() : fallbackId
    return {
      ruleId,
      metric: 'holder_concentration',
      mint,
      coinId,
      symbol,
      name,
      direction,
      thresholdPct: clampHolderThreshold(obj.thresholdPct),
      baseline,
    }
  }

  if (obj.metric === 'volume_spike') {
    if (
      typeof obj.thresholdMultiplier !== 'number' ||
      !Number.isFinite(obj.thresholdMultiplier) ||
      obj.thresholdMultiplier <= 1 ||
      obj.thresholdMultiplier > 1000
    ) {
      return null
    }
    const fallbackId = buildVolumeSpikeRuleId(mint)
    const ruleId = typeof obj.ruleId === 'string' && RULE_ID_RE.test(obj.ruleId.trim()) ? obj.ruleId.trim() : fallbackId
    return {
      ruleId,
      metric: 'volume_spike',
      mint,
      coinId,
      symbol,
      name,
      thresholdMultiplier: clampVolumeMultiplier(obj.thresholdMultiplier),
    }
  }

  return null
}

export function loadNonPriceRules(storage: StorageLike | null | undefined): NonPriceWatchRule[] {
  if (!storage) return []
  try {
    const raw = storage.getItem(NON_PRICE_RULES_STORAGE_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const seen = new Set<string>()
    const rules: NonPriceWatchRule[] = []
    for (const item of parsed) {
      const rule = normalizeNonPriceRule(item)
      if (!rule || seen.has(rule.ruleId)) continue
      seen.add(rule.ruleId)
      rules.push(rule)
    }
    return rules
  } catch {
    return []
  }
}

export function saveNonPriceRules(
  storage: StorageLike | null | undefined,
  rules: readonly NonPriceWatchRule[],
): void {
  if (storage) {
    try {
      storage.setItem(NON_PRICE_RULES_STORAGE_KEY, JSON.stringify(rules))
    } catch {
      // Ignore storage quota errors cleanly
    }
  }
  notifyListeners()
}

export function upsertNonPriceRule(
  rules: readonly NonPriceWatchRule[],
  nextRule: NonPriceWatchRule,
): NonPriceWatchRule[] {
  const idx = rules.findIndex((r) => r.ruleId === nextRule.ruleId)
  if (idx === -1) return [...rules, nextRule]
  return rules.map((r, i) => (i === idx ? nextRule : r))
}

export function removeNonPriceRule(
  rules: readonly NonPriceWatchRule[],
  ruleId: string,
): NonPriceWatchRule[] {
  return rules.filter((r) => r.ruleId !== ruleId)
}

export function removeNonPriceRulesForMint(
  rules: readonly NonPriceWatchRule[],
  mint: string,
): NonPriceWatchRule[] {
  return rules.filter((r) => r.mint !== mint)
}

export function parseTrackedPoolOptions(payload: unknown): TrackedPoolOption[] {
  const root = asObject(payload)
  const rows = root?.data
  if (!Array.isArray(rows)) {
    throw new Error('Invalid CoinGecko pools response.')
  }
  const meta = asObject(root?.meta)
  const metaUpdatedAt = normalizeIsoTimestamp(meta?.updated_at ?? meta?.last_updated_at)
  const seen = new Set<string>()
  const pools: TrackedPoolOption[] = []

  for (const row of rows) {
    const attrs = asObject(asObject(row)?.attributes)
    if (!attrs) continue
    const address = typeof attrs.address === 'string' ? attrs.address.trim() : ''
    if (!isValidSolanaMint(address) || seen.has(address)) continue
    seen.add(address)
    const name = typeof attrs.name === 'string' && attrs.name.trim() ? attrs.name.trim().slice(0, 80) : address
    const reserveUsd = parseNonNegativeDecimal(attrs.reserve_in_usd)
    const updatedAt = normalizeIsoTimestamp(attrs.updated_at ?? attrs.last_updated_at) ?? metaUpdatedAt
    pools.push({ address, name, reserveUsd, updatedAt })
  }

  return pools
}

export function parseHolderBaselineOption(payload: unknown): HolderBaselineOption {
  const root = asObject(payload)
  const attrs = asObject(asObject(root?.data)?.attributes)
  const rows = attrs?.holders
  if (!Array.isArray(rows) || rows.length > 10) {
    throw new Error('Invalid CoinGecko top_holders response.')
  }
  const updatedAt = normalizeIsoTimestamp(attrs?.last_updated_at ?? attrs?.last_updated)
  if (rows.length === 0) {
    return { top10SharePct: null, count: 0, updatedAt }
  }
  const seen = new Set<string>()
  let total = 0
  let valid = true
  for (const entry of rows) {
    const row = asObject(entry)
    const address = typeof row?.address === 'string' ? row.address.trim() : ''
    const pct = parseNonNegativeDecimal(row?.percentage)
    if (!isValidSolanaMint(address) || seen.has(address) || pct === null || pct > 100) {
      valid = false
      continue
    }
    seen.add(address)
    total += pct
  }
  const top10SharePct = valid && total <= 100 ? Math.round(total * 10000) / 10000 : null
  return { top10SharePct, count: rows.length, updatedAt }
}

export async function fetchTrackedPoolsForMint(
  mint: string,
  signal?: AbortSignal,
): Promise<TrackedPoolOption[]> {
  const payload = await coingeckoClient.request<unknown>(
    `onchain/networks/solana/tokens/${encodeURIComponent(mint)}/pools`,
    undefined,
    signal,
  )
  return parseTrackedPoolOptions(payload)
}

export async function fetchHolderBaselineForMint(
  mint: string,
  signal?: AbortSignal,
): Promise<HolderBaselineOption> {
  const tokenPath = `onchain/networks/solana/tokens/${encodeURIComponent(mint)}`
  const [holders, pools] = await Promise.all([
    coingeckoClient.request<unknown>(`${tokenPath}/top_holders`, { holders: 40 }, signal),
    coingeckoClient.request<unknown>(`${tokenPath}/pools`, undefined, signal),
  ])
  const filtered = filterHolderConcentration(holders, getHolderPoolAddresses(pools))
  return { top10SharePct: filtered.filteredTop10Pct, count: filtered.eligibleCount, updatedAt: filtered.updatedAt }
}
