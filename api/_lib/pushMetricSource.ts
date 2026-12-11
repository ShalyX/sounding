import type {
  DailyVolumeCandle,
  HolderConcentrationMetricObservation,
  NonPriceMetricObservation,
  PoolReserveEntry,
  PoolReserveMetricObservation,
  VolumeSpikeMetricObservation,
  WatchMetric,
} from './pushTypes.js'
import { SOLANA_MINT_RE } from './pushValidation.js'
import { filterHolderConcentration, getHolderPoolAddresses } from './holderFilter.js'

export const COINGECKO_PUBLIC_API_BASE = 'https://api.coingecko.com/api/v3'
export const COINGECKO_PRO_API_BASE = 'https://pro-api.coingecko.com/api/v3'
export const MAX_METRIC_READS_PER_TICK = 30
export const METRIC_FETCH_CONCURRENCY = 4
export const COINGECKO_TIMEOUT_MS = 12_000
const MAX_UPSTREAM_JSON_BYTES = 2 * 1024 * 1024
const DECIMAL_RE = /^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i

export type NonPriceWatchMetric = Exclude<WatchMetric, 'price_pct'>

export interface MintMetricKey {
  mint: string
  metric: NonPriceWatchMetric
}

export function buildMintMetricCacheKey(mint: string, metric: NonPriceWatchMetric): string {
  return `${mint}:${metric}`
}

export function buildCoinGeckoConfig(env: Record<string, string | undefined>): {
  apiBase: string
  headers: Headers
} {
  const proKey = env.COINGECKO_API_KEY?.trim()
  const demoKey = env.COINGECKO_DEMO_API_KEY?.trim()
  const headers = new Headers({ accept: 'application/json' })
  if (proKey && proKey !== 'your_key_here') {
    headers.set('x-cg-pro-api-key', proKey)
    return { apiBase: COINGECKO_PRO_API_BASE, headers }
  }
  if (demoKey && demoKey !== 'your_key_here') {
    headers.set('x-cg-demo-api-key', demoKey)
    return { apiBase: COINGECKO_PUBLIC_API_BASE, headers }
  }
  return { apiBase: COINGECKO_PUBLIC_API_BASE, headers }
}

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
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

export function parsePoolsMetricSnapshot(payload: unknown): PoolReserveMetricObservation {
  const root = asObject(payload)
  const rows = root?.data
  if (!Array.isArray(rows)) {
    return { status: 'error', error: 'Invalid CoinGecko pools response.' }
  }
  const meta = asObject(root?.meta)
  const metaUpdatedAt = normalizeIsoTimestamp(meta?.updated_at ?? meta?.last_updated_at)
  const poolsByAddress: Record<string, PoolReserveEntry> = {}
  for (const row of rows) {
    const rowObj = asObject(row)
    const attrs = asObject(rowObj?.attributes)
    if (!attrs) continue
    const rawAddress = typeof attrs.address === 'string' ? attrs.address.trim() : ''
    if (!SOLANA_MINT_RE.test(rawAddress)) continue
    const name = typeof attrs.name === 'string' && attrs.name.trim() ? attrs.name.trim().slice(0, 80) : null
    const reserveUsd = parseNonNegativeDecimal(attrs.reserve_in_usd)
    const updatedAt = normalizeIsoTimestamp(attrs.updated_at ?? attrs.last_updated_at) ?? metaUpdatedAt
    poolsByAddress[rawAddress] = {
      address: rawAddress,
      name,
      reserveUsd,
      updatedAt,
    }
  }
  return { status: 'ok', poolsByAddress }
}

export function parseHoldersMetricSnapshot(payload: unknown): HolderConcentrationMetricObservation {
  const root = asObject(payload)
  const data = asObject(root?.data)
  const attrs = asObject(data?.attributes)
  const rows = attrs?.holders
  if (!Array.isArray(rows) || rows.length > 10) {
    return { status: 'error', error: 'Invalid CoinGecko top_holders response.' }
  }
  const updatedAt = normalizeIsoTimestamp(attrs?.last_updated_at ?? attrs?.last_updated)
  if (rows.length === 0) {
    return { status: 'empty', updatedAt }
  }
  const seen = new Set<string>()
  let total = 0
  let valid = true
  for (const entry of rows) {
    const row = asObject(entry)
    const address = typeof row?.address === 'string' ? row.address.trim() : ''
    const pct = parseNonNegativeDecimal(row?.percentage)
    if (!SOLANA_MINT_RE.test(address) || seen.has(address) || pct === null || pct > 100) {
      valid = false
      continue
    }
    seen.add(address)
    total += pct
  }
  const top10SharePct = valid && total <= 100 ? Math.round(total * 10000) / 10000 : null
  return {
    status: 'ok',
    top10SharePct,
    count: rows.length,
    updatedAt,
  }
}

export function parseDailyOhlcvMetricSnapshot(payload: unknown): VolumeSpikeMetricObservation {
  const root = asObject(payload)
  const data = asObject(root?.data)
  const attrs = asObject(data?.attributes)
  const rawList = attrs?.ohlcv_list
  if (!Array.isArray(rawList)) {
    return { status: 'error', error: 'Invalid CoinGecko daily OHLCV response.' }
  }
  if (rawList.length === 0) {
    return { status: 'empty' }
  }
  const byTs = new Map<number, DailyVolumeCandle>()
  for (const entry of rawList) {
    if (!Array.isArray(entry) || entry.length < 6) {
      return { status: 'error', error: 'Invalid CoinGecko OHLCV candle entry.' }
    }
    const tsSec = typeof entry[0] === 'number' && Number.isFinite(entry[0]) ? entry[0] : Number(entry[0])
    const volumeUsd = parseNonNegativeDecimal(entry[5])
    if (!Number.isFinite(tsSec) || tsSec <= 0 || volumeUsd === null) {
      return { status: 'error', error: 'Invalid CoinGecko OHLCV candle values.' }
    }
    const roundedSec = Math.floor(tsSec)
    byTs.set(roundedSec, {
      timestampSec: roundedSec,
      timestampIso: new Date(roundedSec * 1000).toISOString(),
      volumeUsd,
    })
  }
  const candles = Array.from(byTs.values()).sort((a, b) => a.timestampSec - b.timestampSec)
  return { status: 'ok', candles }
}

async function readBoundedJson(res: Response): Promise<unknown> {
  const contentLength = res.headers.get('content-length')
  if (contentLength) {
    const declared = Number(contentLength)
    if (Number.isFinite(declared) && declared > MAX_UPSTREAM_JSON_BYTES) {
      await res.body?.cancel()
      throw new Error('CoinGecko response exceeded maximum size cap.')
    }
  }
  const text = await res.text()
  if (Buffer.byteLength(text, 'utf8') > MAX_UPSTREAM_JSON_BYTES) {
    throw new Error('CoinGecko response exceeded maximum size cap.')
  }
  return JSON.parse(text) as unknown
}

function buildMetricEndpoint(apiBase: string, key: MintMetricKey): string {
  const encodedMint = encodeURIComponent(key.mint)
  switch (key.metric) {
    case 'pool_reserve':
      return `${apiBase}/onchain/networks/solana/tokens/${encodedMint}/pools`
    case 'holder_concentration':
      return `${apiBase}/onchain/networks/solana/tokens/${encodedMint}/top_holders?holders=40`
    case 'volume_spike':
      return `${apiBase}/onchain/networks/solana/tokens/${encodedMint}/ohlcv/day?aggregate=1&limit=10&currency=usd`
  }
}

export async function fetchAggregatedMetricObservations(
  requests: readonly MintMetricKey[],
  options: {
    env?: Record<string, string | undefined>
    fetchImpl?: typeof fetch
    maxReads?: number
    concurrency?: number
    wallDeadlineMs?: number
  } = {},
): Promise<{
  observations: Record<string, NonPriceMetricObservation>
  readsUsed: number
  errors: number
  truncatedByBudget: boolean
  truncatedByTime: boolean
}> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  const env = options.env ?? (typeof process !== 'undefined' ? process.env : {})
  const { apiBase, headers } = buildCoinGeckoConfig(env)
  const maxReads = Math.max(0, Math.min(MAX_METRIC_READS_PER_TICK, options.maxReads ?? MAX_METRIC_READS_PER_TICK))
  const concurrency = Math.max(1, Math.min(8, options.concurrency ?? METRIC_FETCH_CONCURRENCY))

  const deduped = new Map<string, MintMetricKey>()
  for (const req of requests) {
    if (!SOLANA_MINT_RE.test(req.mint)) continue
    const cacheKey = buildMintMetricCacheKey(req.mint, req.metric)
    if (!deduped.has(cacheKey)) {
      deduped.set(cacheKey, req)
    }
  }

  const allUnique = Array.from(deduped.values())
  const poolsUrl = (mint: string) => buildMetricEndpoint(apiBase, { mint, metric: 'pool_reserve' })
  const plannedUrls = new Set<string>()
  const bounded = allUnique.filter(item => {
    const urls = [buildMetricEndpoint(apiBase, item), ...(item.metric === 'holder_concentration' ? [poolsUrl(item.mint)] : [])]
    if (plannedUrls.size + urls.filter(url => !plannedUrls.has(url)).length > maxReads) return false
    urls.forEach(url => plannedUrls.add(url))
    return true
  })
  const truncatedByBudget = allUnique.length > bounded.length
  const observations: Record<string, NonPriceMetricObservation> = {}
  let errors = 0
  let readsUsed = 0
  let truncatedByTime = false
  let cursor = 0
  const reads = new Map<string, Promise<unknown>>()
  function fetchJson(url: string): Promise<unknown> {
    const pending = reads.get(url)
    if (pending) return pending
    readsUsed += 1
    const read = (async () => {
      const res = await fetchImpl(url, { method: 'GET', headers, redirect: 'manual', signal: AbortSignal.timeout(COINGECKO_TIMEOUT_MS) })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return readBoundedJson(res)
    })()
    reads.set(url, read)
    return read
  }

  async function worker(): Promise<void> {
    while (cursor < bounded.length) {
      if (options.wallDeadlineMs !== undefined && Date.now() >= options.wallDeadlineMs) {
        truncatedByTime = true
        return
      }
      const item = bounded[cursor]
      cursor += 1
      if (!item) return
      const cacheKey = buildMintMetricCacheKey(item.mint, item.metric)
      const url = buildMetricEndpoint(apiBase, item)
      try {
        let parsed: NonPriceMetricObservation
        if (item.metric === 'pool_reserve') {
          parsed = parsePoolsMetricSnapshot(await fetchJson(url))
        } else if (item.metric === 'holder_concentration') {
          const [holders, pools] = await Promise.all([fetchJson(url), fetchJson(poolsUrl(item.mint))])
          const filtered = filterHolderConcentration(holders, getHolderPoolAddresses(pools))
          parsed = filtered.coverage === 'unavailable'
            ? { status: 'empty', updatedAt: filtered.updatedAt }
            : { status: 'ok', metricVersion: filtered.metric, count: filtered.eligibleCount, top10SharePct: filtered.filteredTop10Pct, updatedAt: filtered.updatedAt }
        } else {
          parsed = parseDailyOhlcvMetricSnapshot(await fetchJson(url))
        }
        if (parsed.status === 'error') {
          errors += 1
        }
        observations[cacheKey] = parsed
      } catch {
        errors += 1
        observations[cacheKey] = {
          status: 'error',
          error: `CoinGecko ${item.metric} request failed or timed out.`,
        }
      }
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, bounded.length) }, () => worker())
  await Promise.all(workers)

  return {
    observations,
    readsUsed,
    errors,
    truncatedByBudget,
    truncatedByTime,
  }
}
