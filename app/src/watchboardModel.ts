import type { CoingeckoDataSource, ResolvedSolanaMint, SolanaTokenPriceQuote } from './coingecko'

export type AppRoute =
  | { view: 'landing'; selectedMint: null }
  | { view: 'watchboard'; selectedMint: string | null; invalidTicket?: true }
  | { view: 'ticket'; selectedMint: string }

export type WatchEntryStatus = 'loading' | 'quiet' | 'moved' | 'stale' | 'unavailable'

export interface PriceSnapshot {
  priceUsd: number
  observedAt: string
  sourceLabel: string
  upstreamUpdatedAt: string | null
}

export interface WatchEntry {
  mint: string
  coinId: string | null
  symbol: string
  name: string
  sourceUrl: string | null
  isSample: boolean
  sampleNote: string | null
  thresholdPct: number
  baseline: PriceSnapshot | null
  latest: PriceSnapshot | null
  observationCount: number
  lastCheckedAt: string | null
  lastError: string | null
  status: WatchEntryStatus
  movedPct: number | null
  dismissedAt: string | null
}

export interface SamplePreset {
  mint: string
  coinId: string
  symbol: string
  name: string
  sampleNote: string
  sourceUrl: string
}

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export const WATCHBOARD_STORAGE_KEY = 'sounding.watchboard.v1'
export const DEFAULT_THRESHOLD_PCT = 5
const SOLANA_MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/

export const SAMPLE_PRESETS: readonly SamplePreset[] = [
  {
    mint: 'GJAFwWjJ3vnTsrQVabjBVK2TYB1YtRCQXRDfDgUnpump',
    coinId: 'act-i-the-ai-prophecy',
    symbol: 'ACT',
    name: 'Act I The AI Prophecy',
    sampleNote: 'Sample preset · narrative move vs heavy turnover (price only in this slice).',
    sourceUrl: 'https://www.coingecko.com/en/coins/act-i-the-ai-prophecy',
  },
  {
    mint: '7Zhxshgt7Ft6pHFYMrHE1epWdWre7sJ1Af1GhEUnitas',
    coinId: 'unitas',
    symbol: 'UP',
    name: 'Unitas',
    sampleNote: 'Sample preset · large FDV vs lighter daily volume (price only in this slice).',
    sourceUrl: 'https://www.coingecko.com/en/coins/unitas',
  },
  {
    mint: '1zJX5gRnjLgmTpq5sVwkq69mNDQkCemqoasyjaPW6jm',
    coinId: 'kled-ai',
    symbol: 'KLED',
    name: 'Kled AI',
    sampleNote: 'Sample preset · smaller AI token on lighter turnover (price only in this slice).',
    sourceUrl: 'https://www.coingecko.com/en/coins/kled-ai',
  },
]

function decodeMint(value: string) {
  try { return decodeURIComponent(value).trim() } catch { return '' }
}

export function parseRoute(hash: string): AppRoute {
  const raw = hash.trim()
  const ticket = /^#\/watch\/([^/]+)\/ticket$/.exec(raw)
  if (ticket) return isValidSolanaMint(ticket[1])
    ? { view: 'ticket', selectedMint: ticket[1] }
    : { view: 'watchboard', selectedMint: null, invalidTicket: true }
  if (raw === '#/watch' || raw === '#watch') {
    return { view: 'watchboard', selectedMint: null }
  }
  if (raw.startsWith('#/watch/')) {
    const mint = decodeMint(raw.slice('#/watch/'.length))
    return { view: 'watchboard', selectedMint: mint || null }
  }
  if (raw.startsWith('#watch/')) {
    const mint = decodeMint(raw.slice('#watch/'.length))
    return { view: 'watchboard', selectedMint: mint || null }
  }
  return { view: 'landing', selectedMint: null }
}

export function isValidSolanaMint(value: string): boolean {
  return SOLANA_MINT_RE.test(value.trim())
}

export function formatDataSourceLabel(source: CoingeckoDataSource): string {
  switch (source) {
    case 'pro':
      return 'CoinGecko Pro API'
    case 'demo':
      return 'CoinGecko Demo API'
    case 'public':
      return 'CoinGecko public API'
    default:
      return 'CoinGecko API'
  }
}

export function hasNoNewSourceUpdate(watch: WatchEntry): boolean {
  const oldSource = Date.parse(watch.baseline?.upstreamUpdatedAt ?? '')
  const newSource = Date.parse(watch.latest?.upstreamUpdatedAt ?? '')
  return watch.observationCount >= 2 && Number.isFinite(oldSource) && Number.isFinite(newSource) && newSource <= oldSource
}

export function computePctChange(baselineUsd: number, latestUsd: number): number | null {
  if (!Number.isFinite(baselineUsd) || !Number.isFinite(latestUsd) || baselineUsd <= 0) {
    return null
  }
  return ((latestUsd - baselineUsd) / baselineUsd) * 100
}

function clampThreshold(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return DEFAULT_THRESHOLD_PCT
  return Math.min(500, Math.max(0.01, Math.round(value * 100) / 100))
}

export function createWatchFromResolution(
  resolved: ResolvedSolanaMint,
  checkedAt: string,
  opts: { isSample?: boolean; sampleNote?: string | null; thresholdPct?: number } = {},
): WatchEntry {
  const thresholdPct = clampThreshold(opts.thresholdPct ?? DEFAULT_THRESHOLD_PCT)
  const sourceLabel = formatDataSourceLabel(resolved.dataSource)
  const snapshot: PriceSnapshot | null =
    resolved.priceUsd !== null
      ? {
          priceUsd: resolved.priceUsd,
          observedAt: checkedAt,
          sourceLabel,
          upstreamUpdatedAt: resolved.updatedAt,
        }
      : null

  return {
    mint: resolved.mint,
    coinId: resolved.coinId,
    symbol: resolved.symbol,
    name: resolved.name,
    sourceUrl: resolved.sourceUrl,
    isSample: opts.isSample ?? false,
    sampleNote: opts.sampleNote ?? null,
    thresholdPct,
    baseline: snapshot,
    latest: snapshot,
    observationCount: snapshot ? 1 : 0,
    lastCheckedAt: checkedAt,
    lastError: snapshot ? null : 'USD price not available on CoinGecko for this mint.',
    status: snapshot ? 'quiet' : 'unavailable',
    movedPct: null,
    dismissedAt: null,
  }
}

export function createPendingSampleWatch(
  preset: SamplePreset,
  thresholdPct: number = DEFAULT_THRESHOLD_PCT,
): WatchEntry {
  return {
    mint: preset.mint,
    coinId: preset.coinId,
    symbol: preset.symbol,
    name: preset.name,
    sourceUrl: preset.sourceUrl,
    isSample: true,
    sampleNote: preset.sampleNote,
    thresholdPct: clampThreshold(thresholdPct),
    baseline: null,
    latest: null,
    observationCount: 0,
    lastCheckedAt: null,
    lastError: null,
    status: 'loading',
    movedPct: null,
    dismissedAt: null,
  }
}

export function applyPriceReading(
  entry: WatchEntry,
  quote: SolanaTokenPriceQuote | null,
  dataSource: CoingeckoDataSource,
  checkedAt: string,
): WatchEntry {
  if (!quote || quote.priceUsd === null) {
    if (entry.latest !== null) {
      return {
        ...entry,
        status: 'stale',
        lastCheckedAt: checkedAt,
        lastError: 'Price missing from latest CoinGecko response.',
      }
    }
    return {
      ...entry,
      status: 'unavailable',
      lastCheckedAt: checkedAt,
      lastError: 'USD price not available on CoinGecko.',
    }
  }

  const snapshot: PriceSnapshot = {
    priceUsd: quote.priceUsd,
    observedAt: checkedAt,
    sourceLabel: formatDataSourceLabel(dataSource),
    upstreamUpdatedAt: quote.updatedAt,
  }

  if (entry.baseline === null || entry.observationCount === 0) {
    return {
      ...entry,
      baseline: snapshot,
      latest: snapshot,
      observationCount: 1,
      lastCheckedAt: checkedAt,
      lastError: null,
      status: 'quiet',
      movedPct: null,
    }
  }

  const movedPct = computePctChange(entry.baseline.priceUsd, snapshot.priceUsd)
  const crossed = movedPct !== null && Math.abs(movedPct) >= entry.thresholdPct

  return {
    ...entry,
    latest: snapshot,
    observationCount: entry.observationCount + 1,
    lastCheckedAt: checkedAt,
    lastError: null,
    status: crossed ? 'moved' : 'quiet',
    movedPct,
    dismissedAt: crossed ? null : entry.dismissedAt,
  }
}

export function applyRefreshFailure(entry: WatchEntry, errorMessage: string, checkedAt: string): WatchEntry {
  if (entry.latest !== null) {
    return {
      ...entry,
      status: 'stale',
      lastCheckedAt: checkedAt,
      lastError: errorMessage,
    }
  }
  return {
    ...entry,
    status: 'unavailable',
    lastCheckedAt: checkedAt,
    lastError: errorMessage,
  }
}

export function resetBaseline(entry: WatchEntry, at: string): WatchEntry {
  if (entry.latest === null) return entry
  return {
    ...entry,
    baseline: { ...entry.latest, observedAt: at },
    observationCount: 1,
    status: 'quiet',
    movedPct: null,
    dismissedAt: at,
  }
}

export function setThresholdPct(entry: WatchEntry, nextThreshold: number): WatchEntry {
  const thresholdPct = clampThreshold(nextThreshold)
  if (
    entry.observationCount < 2 ||
    entry.baseline === null ||
    entry.latest === null ||
    entry.status === 'stale' ||
    entry.status === 'unavailable' ||
    entry.status === 'loading'
  ) {
    return { ...entry, thresholdPct }
  }
  const movedPct = computePctChange(entry.baseline.priceUsd, entry.latest.priceUsd)
  const crossed = movedPct !== null && Math.abs(movedPct) >= thresholdPct
  return {
    ...entry,
    thresholdPct,
    movedPct,
    status: crossed ? 'moved' : 'quiet',
  }
}

function isSnapshot(value: unknown): value is PriceSnapshot {
  if (!value || typeof value !== 'object') return false
  const obj = value as Record<string, unknown>
  return (
    typeof obj.priceUsd === 'number' &&
    Number.isFinite(obj.priceUsd) &&
    typeof obj.observedAt === 'string' &&
    typeof obj.sourceLabel === 'string' &&
    (obj.upstreamUpdatedAt === null || typeof obj.upstreamUpdatedAt === 'string')
  )
}

function isWatchEntry(value: unknown): value is WatchEntry {
  if (!value || typeof value !== 'object') return false
  const obj = value as Record<string, unknown>
  if (
    typeof obj.mint !== 'string' ||
    !isValidSolanaMint(obj.mint) ||
    typeof obj.symbol !== 'string' ||
    typeof obj.name !== 'string' ||
    typeof obj.thresholdPct !== 'number' ||
    !Number.isFinite(obj.thresholdPct) ||
    typeof obj.observationCount !== 'number'
  ) {
    return false
  }
  if (obj.baseline !== null && !isSnapshot(obj.baseline)) return false
  if (obj.latest !== null && !isSnapshot(obj.latest)) return false
  return true
}

export function loadWatches(storage: StorageLike | null | undefined): WatchEntry[] {
  if (!storage) return []
  try {
    const raw = storage.getItem(WATCHBOARD_STORAGE_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(isWatchEntry).map((entry) =>
      entry.status === 'loading'
        ? { ...entry, status: entry.latest ? 'stale' : 'unavailable' }
        : entry,
    )
  } catch {
    return []
  }
}

export function saveWatches(storage: StorageLike | null | undefined, watches: WatchEntry[]): void {
  if (!storage) return
  try {
    storage.setItem(WATCHBOARD_STORAGE_KEY, JSON.stringify(watches))
  } catch {
    // Ignore storage quota errors cleanly
  }
}
