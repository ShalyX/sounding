export type WatchMetric =
  | 'price_pct'
  | 'pool_reserve'
  | 'holder_concentration'
  | 'volume_spike'

export type WatchMetricUnit = 'usd' | 'pct' | 'x'
export type PoolReserveDirection = 'both' | 'drop' | 'rise'
export type HolderConcentrationDirection = 'above' | 'below'
export type BaselineSource = 'client' | 'server' | null

export interface WatchPriceSnapshot {
  priceUsd: number
  observedAt: string
  upstreamUpdatedAt: string | null
}

export interface WatchPoolReserveSnapshot {
  reserveUsd: number
  observedAt: string
  upstreamUpdatedAt: string | null
}

export interface WatchHolderConcentrationSnapshot {
  top10SharePct: number
  observedAt: string
  upstreamUpdatedAt: string | null
}

export interface WatchVolumeBaselineSnapshot {
  avg7dVolumeUsd: number
  windowStartAt: string
  windowEndAt: string
  observedAt: string
}

export interface WatchVolumeLatestSnapshot {
  volumeUsd: number
  candleStartAt: string
  candleEndAt: string
  observedAt: string
}

export interface IncomingPriceWatchRule {
  ruleId?: string
  metric?: 'price_pct'
  mint: string
  coinId: string | null
  symbol: string
  name: string
  thresholdPct: number
  baseline: WatchPriceSnapshot | null
  latest: WatchPriceSnapshot | null
}

export interface IncomingPoolReserveWatchRule {
  ruleId?: string
  metric: 'pool_reserve'
  mint: string
  coinId?: string | null
  symbol: string
  name: string
  poolAddress: string
  poolName?: string | null
  direction?: PoolReserveDirection
  thresholdPct: number
  baseline: WatchPoolReserveSnapshot | null
  latest?: WatchPoolReserveSnapshot | null
}

export interface IncomingHolderConcentrationWatchRule {
  ruleId?: string
  metric: 'holder_concentration'
  mint: string
  coinId?: string | null
  symbol: string
  name: string
  direction?: HolderConcentrationDirection
  thresholdPct: number
  baseline: WatchHolderConcentrationSnapshot | null
  latest?: WatchHolderConcentrationSnapshot | null
}

export interface IncomingVolumeSpikeWatchRule {
  ruleId?: string
  metric: 'volume_spike'
  mint: string
  coinId?: string | null
  symbol: string
  name: string
  thresholdMultiplier: number
  baseline?: WatchVolumeBaselineSnapshot | null
  latest?: WatchVolumeLatestSnapshot | null
}

export type IncomingWatchRule =
  | IncomingPriceWatchRule
  | IncomingPoolReserveWatchRule
  | IncomingHolderConcentrationWatchRule
  | IncomingVolumeSpikeWatchRule

export interface NormalizedPriceWatchRule {
  ruleId: string
  metric: 'price_pct'
  mint: string
  coinId: string | null
  symbol: string
  name: string
  thresholdPct: number
  baseline: WatchPriceSnapshot | null
  latest: WatchPriceSnapshot | null
}

export interface NormalizedPoolReserveWatchRule {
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
  baseline: WatchPoolReserveSnapshot | null
  latest: WatchPoolReserveSnapshot | null
}

export interface NormalizedHolderConcentrationWatchRule {
  ruleId: string
  metric: 'holder_concentration'
  mint: string
  coinId: string | null
  symbol: string
  name: string
  direction: HolderConcentrationDirection
  thresholdPct: number
  baseline: WatchHolderConcentrationSnapshot | null
  latest: WatchHolderConcentrationSnapshot | null
}

export interface NormalizedVolumeSpikeWatchRule {
  ruleId: string
  metric: 'volume_spike'
  mint: string
  coinId: string | null
  symbol: string
  name: string
  thresholdMultiplier: number
  baseline: WatchVolumeBaselineSnapshot | null
  latest: WatchVolumeLatestSnapshot | null
}

export type NormalizedIncomingWatchRule =
  | NormalizedPriceWatchRule
  | NormalizedPoolReserveWatchRule
  | NormalizedHolderConcentrationWatchRule
  | NormalizedVolumeSpikeWatchRule

export interface StoredPriceWatchRule {
  ruleId?: string
  metric?: 'price_pct'
  mint: string
  coinId: string | null
  symbol: string
  name: string
  thresholdPct: number
  baseline: WatchPriceSnapshot | null
  lastObservation: WatchPriceSnapshot | null
  inThresholdCrossed: boolean
  lastNotifiedAt: string | null
  lastCheckedAt: string | null
  lastError: string | null
}

export interface StoredPoolReserveWatchRule {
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
  baseline: WatchPoolReserveSnapshot | null
  baselineSource?: BaselineSource
  lastObservation: WatchPoolReserveSnapshot | null
  inThresholdCrossed: boolean
  lastNotifiedAt: string | null
  lastCheckedAt: string | null
  lastError: string | null
}

export interface StoredHolderConcentrationWatchRule {
  ruleId: string
  metric: 'holder_concentration'
  mint: string
  coinId: string | null
  symbol: string
  name: string
  direction: HolderConcentrationDirection
  thresholdPct: number
  baseline: WatchHolderConcentrationSnapshot | null
  filteredBaseline?: WatchHolderConcentrationSnapshot
  baselineHistory?: { at: string; note: string }
  baselineSource?: BaselineSource
  lastObservation: WatchHolderConcentrationSnapshot | null
  inThresholdCrossed: boolean
  lastNotifiedAt: string | null
  lastCheckedAt: string | null
  lastError: string | null
}

export interface StoredVolumeSpikeWatchRule {
  ruleId: string
  metric: 'volume_spike'
  mint: string
  coinId: string | null
  symbol: string
  name: string
  thresholdMultiplier: number
  baseline: WatchVolumeBaselineSnapshot | null
  lastObservation: WatchVolumeLatestSnapshot | null
  inThresholdCrossed: boolean
  lastNotifiedAt: string | null
  lastCheckedAt: string | null
  lastError: string | null
}

export type StoredWatchRule =
  | StoredPriceWatchRule
  | StoredPoolReserveWatchRule
  | StoredHolderConcentrationWatchRule
  | StoredVolumeSpikeWatchRule

export interface CoinGeckoPriceObservation {
  priceUsd: number | null
  updatedAt: string | null
}

export interface PoolReserveEntry {
  address: string
  name: string | null
  reserveUsd: number | null
  updatedAt: string | null
}

export type PoolReserveMetricObservation =
  | { status: 'ok'; poolsByAddress: Record<string, PoolReserveEntry> }
  | { status: 'error'; error: string }

export type HolderConcentrationMetricObservation =
  | { status: 'ok'; metricVersion?: 'non_pool_top10_v1'; top10SharePct: number | null; count: number; updatedAt: string | null }
  | { status: 'empty'; updatedAt: string | null }
  | { status: 'error'; error: string }

export interface DailyVolumeCandle {
  timestampSec: number
  timestampIso: string
  volumeUsd: number
}

export type VolumeSpikeMetricObservation =
  | { status: 'ok'; candles: DailyVolumeCandle[] }
  | { status: 'empty' }
  | { status: 'error'; error: string }

export type NonPriceMetricObservation =
  | PoolReserveMetricObservation
  | HolderConcentrationMetricObservation
  | VolumeSpikeMetricObservation

export interface PushPayloadMeasurement {
  value: number
  unit: WatchMetricUnit
  observedAt: string
  upstreamUpdatedAt: string | null
  label?: string
  windowStartAt?: string | null
  windowEndAt?: string | null
}

export interface RuleEvaluationResult {
  nextRule: StoredWatchRule
  shouldNotify: boolean
  movedPct: number | null
  spikeRatio?: number | null
  before?: PushPayloadMeasurement | null
  after?: PushPayloadMeasurement | null
  time?: string | null
  skipReason?: string
}
