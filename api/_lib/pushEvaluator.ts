import type {
  CoinGeckoPriceObservation,
  HolderConcentrationDirection,
  HolderConcentrationMetricObservation,
  IncomingHolderConcentrationWatchRule,
  IncomingPoolReserveWatchRule,
  IncomingPriceWatchRule,
  IncomingVolumeSpikeWatchRule,
  IncomingWatchRule,
  NonPriceMetricObservation,
  PoolReserveDirection,
  PoolReserveMetricObservation,
  PushPayloadMeasurement,
  RuleEvaluationResult,
  StoredHolderConcentrationWatchRule,
  StoredPoolReserveWatchRule,
  StoredPriceWatchRule,
  StoredVolumeSpikeWatchRule,
  StoredWatchRule,
  VolumeSpikeMetricObservation,
  WatchHolderConcentrationSnapshot,
  WatchMetric,
  WatchPoolReserveSnapshot,
  WatchPriceSnapshot,
} from './pushTypes.js'

export type {
  CoinGeckoPriceObservation,
  RuleEvaluationResult,
  StoredHolderConcentrationWatchRule,
  StoredPoolReserveWatchRule,
  StoredPriceWatchRule,
  StoredVolumeSpikeWatchRule,
  StoredWatchRule,
} from './pushTypes.js'

export const DEFAULT_MAX_UPSTREAM_AGE_MS = 2 * 60 * 60 * 1000 // 2 hours
export const DEFAULT_MAX_DAILY_CANDLE_AGE_MS = 36 * 60 * 60 * 1000 // 36 hours
const MAX_FUTURE_CLOCK_SKEW_MS = 5 * 60 * 1000
const DAY_MS = 86_400_000

export function getRuleMetric(rule: StoredWatchRule | IncomingWatchRule): WatchMetric {
  return rule.metric ?? 'price_pct'
}

export function getRuleKey(rule: StoredWatchRule | IncomingWatchRule): string {
  if (rule.ruleId) return rule.ruleId
  const metric = getRuleMetric(rule)
  if (metric === 'pool_reserve') {
    const poolRule = rule as StoredPoolReserveWatchRule | IncomingPoolReserveWatchRule
    return `${poolRule.mint}:pool_reserve:${poolRule.poolAddress}`
  }
  if (metric === 'holder_concentration') {
    const holderRule = rule as StoredHolderConcentrationWatchRule | IncomingHolderConcentrationWatchRule
    return `${holderRule.mint}:holder_concentration:${holderRule.direction ?? 'above'}`
  }
  if (metric === 'volume_spike') {
    return `${rule.mint}:volume_spike`
  }
  return `${rule.mint}:price_pct`
}

function samePriceSnapshot(a: WatchPriceSnapshot | null, b: WatchPriceSnapshot | null): boolean {
  if (a === null && b === null) return true
  if (a === null || b === null) return false
  return (
    a.priceUsd === b.priceUsd &&
    a.observedAt === b.observedAt &&
    a.upstreamUpdatedAt === b.upstreamUpdatedAt
  )
}

function samePoolSnapshot(a: WatchPoolReserveSnapshot | null, b: WatchPoolReserveSnapshot | null): boolean {
  if (a === null && b === null) return true
  if (a === null || b === null) return false
  return (
    a.reserveUsd === b.reserveUsd &&
    a.observedAt === b.observedAt &&
    a.upstreamUpdatedAt === b.upstreamUpdatedAt
  )
}

function sameHolderSnapshot(
  a: WatchHolderConcentrationSnapshot | null,
  b: WatchHolderConcentrationSnapshot | null,
): boolean {
  if (a === null && b === null) return true
  if (a === null || b === null) return false
  return (
    a.top10SharePct === b.top10SharePct &&
    a.observedAt === b.observedAt &&
    a.upstreamUpdatedAt === b.upstreamUpdatedAt
  )
}

function pickNewerTimestamped<T extends { observedAt: string; upstreamUpdatedAt: string | null }>(
  a: T | null,
  b: T | null,
): T | null {
  if (!a) return b
  if (!b) return a
  const aUp = a.upstreamUpdatedAt ? Date.parse(a.upstreamUpdatedAt) : NaN
  const bUp = b.upstreamUpdatedAt ? Date.parse(b.upstreamUpdatedAt) : NaN
  if (Number.isFinite(aUp) && Number.isFinite(bUp)) {
    if (bUp > aUp) return b
    if (aUp > bUp) return a
  } else if (Number.isFinite(bUp) && !Number.isFinite(aUp)) {
    return b
  } else if (Number.isFinite(aUp) && !Number.isFinite(bUp)) {
    return a
  }
  const aObs = Date.parse(a.observedAt)
  const bObs = Date.parse(b.observedAt)
  return Number.isFinite(bObs) && (!Number.isFinite(aObs) || bObs >= aObs) ? b : a
}

export function computePctChange(baselineValue: number, latestValue: number): number | null {
  if (!Number.isFinite(baselineValue) || !Number.isFinite(latestValue) || baselineValue <= 0) {
    return null
  }
  return ((latestValue - baselineValue) / baselineValue) * 100
}

function isPoolReserveCrossed(movedPct: number, thresholdPct: number, direction: PoolReserveDirection): boolean {
  if (direction === 'drop') return movedPct <= -thresholdPct
  if (direction === 'rise') return movedPct >= thresholdPct
  return Math.abs(movedPct) >= thresholdPct
}

function isHolderConcentrationCrossed(
  sharePct: number,
  thresholdPct: number,
  direction: HolderConcentrationDirection,
): boolean {
  return direction === 'below' ? sharePct <= thresholdPct : sharePct >= thresholdPct
}

function syncPriceRule(
  existing: StoredPriceWatchRule | undefined,
  incoming: IncomingPriceWatchRule,
  ruleId: string,
): StoredPriceWatchRule {
  if (!existing || !samePriceSnapshot(existing.baseline, incoming.baseline)) {
    return {
      ruleId,
      metric: 'price_pct',
      mint: incoming.mint,
      coinId: incoming.coinId,
      symbol: incoming.symbol,
      name: incoming.name,
      thresholdPct: incoming.thresholdPct,
      baseline: incoming.baseline,
      lastObservation: incoming.latest,
      inThresholdCrossed: false,
      lastNotifiedAt: null,
      lastCheckedAt: incoming.latest?.observedAt ?? null,
      lastError: null,
    }
  }

  const lastObservation = pickNewerTimestamped(existing.lastObservation, incoming.latest)
  let inThresholdCrossed = existing.inThresholdCrossed
  if (incoming.thresholdPct !== existing.thresholdPct && incoming.baseline && lastObservation) {
    const pct = computePctChange(incoming.baseline.priceUsd, lastObservation.priceUsd)
    if (pct !== null && Math.abs(pct) < incoming.thresholdPct) {
      inThresholdCrossed = false
    }
  }

  return {
    ruleId,
    metric: 'price_pct',
    mint: incoming.mint,
    coinId: incoming.coinId,
    symbol: incoming.symbol,
    name: incoming.name,
    thresholdPct: incoming.thresholdPct,
    baseline: incoming.baseline,
    lastObservation,
    inThresholdCrossed,
    lastNotifiedAt: existing.lastNotifiedAt,
    lastCheckedAt: existing.lastCheckedAt,
    lastError: existing.lastError,
  }
}

function syncPoolReserveRule(
  existing: StoredPoolReserveWatchRule | undefined,
  incoming: IncomingPoolReserveWatchRule,
  ruleId: string,
): StoredPoolReserveWatchRule {
  const direction: PoolReserveDirection = incoming.direction ?? 'both'
  const incomingLatest = incoming.latest ?? null
  const poolName = incoming.poolName ?? existing?.poolName ?? null

  if (!existing) {
    return {
      ruleId,
      metric: 'pool_reserve',
      mint: incoming.mint,
      coinId: incoming.coinId ?? null,
      symbol: incoming.symbol,
      name: incoming.name,
      poolAddress: incoming.poolAddress,
      poolName,
      direction,
      thresholdPct: incoming.thresholdPct,
      baseline: incoming.baseline,
      baselineSource: incoming.baseline ? 'client' : null,
      lastObservation: incomingLatest,
      inThresholdCrossed: false,
      lastNotifiedAt: null,
      lastCheckedAt: incomingLatest?.observedAt ?? null,
      lastError: null,
    }
  }

  const sameTarget = existing.poolAddress === incoming.poolAddress && existing.direction === direction
  const keepServerBaseline =
    sameTarget && incoming.baseline === null && existing.baselineSource === 'server' && existing.baseline !== null

  const baselineChanged =
    !sameTarget ||
    (!keepServerBaseline &&
      (existing.baselineSource === 'server' || !samePoolSnapshot(existing.baseline, incoming.baseline)))

  if (baselineChanged) {
    return {
      ruleId,
      metric: 'pool_reserve',
      mint: incoming.mint,
      coinId: incoming.coinId ?? null,
      symbol: incoming.symbol,
      name: incoming.name,
      poolAddress: incoming.poolAddress,
      poolName,
      direction,
      thresholdPct: incoming.thresholdPct,
      baseline: incoming.baseline,
      baselineSource: incoming.baseline ? 'client' : null,
      lastObservation: incomingLatest,
      inThresholdCrossed: false,
      lastNotifiedAt: null,
      lastCheckedAt: incomingLatest?.observedAt ?? null,
      lastError: null,
    }
  }

  const effectiveBaseline = keepServerBaseline ? existing.baseline : incoming.baseline
  const lastObservation = pickNewerTimestamped(existing.lastObservation, incomingLatest)
  let inThresholdCrossed = existing.inThresholdCrossed
  if (incoming.thresholdPct !== existing.thresholdPct && effectiveBaseline && lastObservation) {
    const pct = computePctChange(effectiveBaseline.reserveUsd, lastObservation.reserveUsd)
    if (pct !== null && !isPoolReserveCrossed(pct, incoming.thresholdPct, direction)) {
      inThresholdCrossed = false
    }
  }

  return {
    ruleId,
    metric: 'pool_reserve',
    mint: incoming.mint,
    coinId: incoming.coinId ?? null,
    symbol: incoming.symbol,
    name: incoming.name,
    poolAddress: incoming.poolAddress,
    poolName,
    direction,
    thresholdPct: incoming.thresholdPct,
    baseline: effectiveBaseline,
    baselineSource: keepServerBaseline ? 'server' : effectiveBaseline ? 'client' : null,
    lastObservation,
    inThresholdCrossed,
    lastNotifiedAt: existing.lastNotifiedAt,
    lastCheckedAt: existing.lastCheckedAt,
    lastError: existing.lastError,
  }
}

function syncHolderConcentrationRule(
  existing: StoredHolderConcentrationWatchRule | undefined,
  incoming: IncomingHolderConcentrationWatchRule,
  ruleId: string,
): StoredHolderConcentrationWatchRule {
  const direction: HolderConcentrationDirection = incoming.direction ?? 'above'
  const incomingLatest = incoming.latest ?? null

  if (!existing) {
    return {
      ruleId,
      metric: 'holder_concentration',
      mint: incoming.mint,
      coinId: incoming.coinId ?? null,
      symbol: incoming.symbol,
      name: incoming.name,
      direction,
      thresholdPct: incoming.thresholdPct,
      baseline: incoming.baseline,
      baselineSource: incoming.baseline ? 'client' : null,
      lastObservation: incomingLatest,
      inThresholdCrossed: false,
      lastNotifiedAt: null,
      lastCheckedAt: incomingLatest?.observedAt ?? null,
      lastError: null,
    }
  }

  if (existing.filteredBaseline) {
    const latest = existing.lastObservation ?? existing.filteredBaseline
    return {
      ...existing, coinId: incoming.coinId ?? null, symbol: incoming.symbol, name: incoming.name,
      direction, thresholdPct: incoming.thresholdPct,
      inThresholdCrossed: isHolderConcentrationCrossed(latest.top10SharePct, incoming.thresholdPct, direction),
    }
  }

  const sameTarget = existing.direction === direction
  const keepServerBaseline =
    sameTarget && incoming.baseline === null && existing.baselineSource === 'server' && existing.baseline !== null

  const baselineChanged =
    !sameTarget ||
    (!keepServerBaseline &&
      (existing.baselineSource === 'server' || !sameHolderSnapshot(existing.baseline, incoming.baseline)))

  if (baselineChanged) {
    return {
      ruleId,
      metric: 'holder_concentration',
      mint: incoming.mint,
      coinId: incoming.coinId ?? null,
      symbol: incoming.symbol,
      name: incoming.name,
      direction,
      thresholdPct: incoming.thresholdPct,
      baseline: incoming.baseline,
      baselineSource: incoming.baseline ? 'client' : null,
      lastObservation: incomingLatest,
      inThresholdCrossed: false,
      lastNotifiedAt: null,
      lastCheckedAt: incomingLatest?.observedAt ?? null,
      lastError: null,
    }
  }

  const effectiveBaseline = keepServerBaseline ? existing.baseline : incoming.baseline
  const lastObservation = pickNewerTimestamped(existing.lastObservation, incomingLatest)
  let inThresholdCrossed = existing.inThresholdCrossed
  if (incoming.thresholdPct !== existing.thresholdPct && lastObservation) {
    if (!isHolderConcentrationCrossed(lastObservation.top10SharePct, incoming.thresholdPct, direction)) {
      inThresholdCrossed = false
    }
  }

  return {
    ruleId,
    metric: 'holder_concentration',
    mint: incoming.mint,
    coinId: incoming.coinId ?? null,
    symbol: incoming.symbol,
    name: incoming.name,
    direction,
    thresholdPct: incoming.thresholdPct,
    baseline: effectiveBaseline,
    baselineSource: keepServerBaseline ? 'server' : effectiveBaseline ? 'client' : null,
    lastObservation,
    inThresholdCrossed,
    lastNotifiedAt: existing.lastNotifiedAt,
    lastCheckedAt: existing.lastCheckedAt,
    lastError: existing.lastError,
  }
}

function syncVolumeSpikeRule(
  existing: StoredVolumeSpikeWatchRule | undefined,
  incoming: IncomingVolumeSpikeWatchRule,
  ruleId: string,
): StoredVolumeSpikeWatchRule {
  if (!existing) {
    return {
      ruleId,
      metric: 'volume_spike',
      mint: incoming.mint,
      coinId: incoming.coinId ?? null,
      symbol: incoming.symbol,
      name: incoming.name,
      thresholdMultiplier: incoming.thresholdMultiplier,
      baseline: incoming.baseline ?? null,
      lastObservation: incoming.latest ?? null,
      inThresholdCrossed: false,
      lastNotifiedAt: null,
      lastCheckedAt: incoming.latest?.observedAt ?? null,
      lastError: null,
    }
  }

  let inThresholdCrossed = existing.inThresholdCrossed
  if (
    incoming.thresholdMultiplier !== existing.thresholdMultiplier &&
    existing.baseline &&
    existing.lastObservation &&
    existing.baseline.avg7dVolumeUsd > 0
  ) {
    const ratio = existing.lastObservation.volumeUsd / existing.baseline.avg7dVolumeUsd
    if (ratio < incoming.thresholdMultiplier) {
      inThresholdCrossed = false
    }
  }

  return {
    ruleId,
    metric: 'volume_spike',
    mint: incoming.mint,
    coinId: incoming.coinId ?? null,
    symbol: incoming.symbol,
    name: incoming.name,
    thresholdMultiplier: incoming.thresholdMultiplier,
    baseline: existing.baseline ?? incoming.baseline ?? null,
    lastObservation: existing.lastObservation ?? incoming.latest ?? null,
    inThresholdCrossed,
    lastNotifiedAt: existing.lastNotifiedAt,
    lastCheckedAt: existing.lastCheckedAt,
    lastError: existing.lastError,
  }
}

export function syncWatchRules(
  existingRules: readonly StoredWatchRule[],
  incomingRules: readonly IncomingWatchRule[],
): StoredWatchRule[] {
  const existingByKey = new Map<string, StoredWatchRule>()
  for (const rule of existingRules) {
    existingByKey.set(getRuleKey(rule), rule)
  }

  return incomingRules.map((incoming) => {
    const ruleId = getRuleKey(incoming)
    const metric = getRuleMetric(incoming)
    const existing = existingByKey.get(ruleId)

    if (metric === 'pool_reserve') {
      return syncPoolReserveRule(
        existing && getRuleMetric(existing) === 'pool_reserve'
          ? (existing as StoredPoolReserveWatchRule)
          : undefined,
        incoming as IncomingPoolReserveWatchRule,
        ruleId,
      )
    }
    if (metric === 'holder_concentration') {
      return syncHolderConcentrationRule(
        existing && getRuleMetric(existing) === 'holder_concentration'
          ? (existing as StoredHolderConcentrationWatchRule)
          : undefined,
        incoming as IncomingHolderConcentrationWatchRule,
        ruleId,
      )
    }
    if (metric === 'volume_spike') {
      return syncVolumeSpikeRule(
        existing && getRuleMetric(existing) === 'volume_spike'
          ? (existing as StoredVolumeSpikeWatchRule)
          : undefined,
        incoming as IncomingVolumeSpikeWatchRule,
        ruleId,
      )
    }
    return syncPriceRule(
      existing && getRuleMetric(existing) === 'price_pct' ? (existing as StoredPriceWatchRule) : undefined,
      incoming as IncomingPriceWatchRule,
      ruleId,
    )
  })
}

export function evaluateWatchRule(
  rule: StoredWatchRule,
  quote: CoinGeckoPriceObservation | null,
  checkedAtIso: string,
  options: { maxUpstreamAgeMs?: number } = {},
): RuleEvaluationResult {
  if (getRuleMetric(rule) !== 'price_pct') {
    return {
      nextRule: { ...rule, lastCheckedAt: checkedAtIso },
      shouldNotify: false,
      movedPct: null,
      skipReason: 'metric_mismatch',
    }
  }
  const priceRule = rule as StoredPriceWatchRule
  const maxUpstreamAgeMs = options.maxUpstreamAgeMs ?? DEFAULT_MAX_UPSTREAM_AGE_MS
  if (!priceRule.baseline || !Number.isFinite(priceRule.baseline.priceUsd) || priceRule.baseline.priceUsd <= 0) {
    return {
      nextRule: { ...priceRule, lastCheckedAt: checkedAtIso },
      shouldNotify: false,
      movedPct: null,
      skipReason: 'missing_baseline',
    }
  }
  if (!quote || quote.priceUsd === null || !Number.isFinite(quote.priceUsd) || quote.priceUsd <= 0) {
    return {
      nextRule: {
        ...priceRule,
        lastCheckedAt: checkedAtIso,
        lastError: 'Price missing from latest CoinGecko response.',
      },
      shouldNotify: false,
      movedPct: null,
      skipReason: 'missing_price',
    }
  }
  if (!quote.updatedAt) {
    return {
      nextRule: {
        ...priceRule,
        lastCheckedAt: checkedAtIso,
        lastError: 'CoinGecko observation missing upstream timestamp.',
      },
      shouldNotify: false,
      movedPct: null,
      skipReason: 'missing_timestamp',
    }
  }

  const upstreamMs = Date.parse(quote.updatedAt)
  const checkedMs = Date.parse(checkedAtIso)
  if (!Number.isFinite(upstreamMs) || !Number.isFinite(checkedMs)) {
    return {
      nextRule: { ...priceRule, lastCheckedAt: checkedAtIso, lastError: 'Invalid timestamp.' },
      shouldNotify: false,
      movedPct: null,
      skipReason: 'invalid_timestamp',
    }
  }
  if (checkedMs - upstreamMs > maxUpstreamAgeMs || upstreamMs - checkedMs > MAX_FUTURE_CLOCK_SKEW_MS) {
    return {
      nextRule: {
        ...priceRule,
        lastCheckedAt: checkedAtIso,
        lastError: 'CoinGecko observation is stale.',
      },
      shouldNotify: false,
      movedPct: null,
      skipReason: 'stale_observation',
    }
  }

  if (priceRule.baseline.upstreamUpdatedAt) {
    const baselineUpstreamMs = Date.parse(priceRule.baseline.upstreamUpdatedAt)
    if (Number.isFinite(baselineUpstreamMs) && upstreamMs <= baselineUpstreamMs) {
      return {
        nextRule: { ...priceRule, lastCheckedAt: checkedAtIso, lastError: null },
        shouldNotify: false,
        movedPct: null,
        skipReason: 'not_newer_than_baseline',
      }
    }
  }

  if (priceRule.lastObservation?.upstreamUpdatedAt) {
    const prevUpstreamMs = Date.parse(priceRule.lastObservation.upstreamUpdatedAt)
    if (Number.isFinite(prevUpstreamMs) && upstreamMs <= prevUpstreamMs) {
      return {
        nextRule: { ...priceRule, lastCheckedAt: checkedAtIso, lastError: null },
        shouldNotify: false,
        movedPct: null,
        skipReason: 'repeated_observation',
      }
    }
  }

  const movedPct = computePctChange(priceRule.baseline.priceUsd, quote.priceUsd)
  if (movedPct === null) {
    return {
      nextRule: { ...priceRule, lastCheckedAt: checkedAtIso },
      shouldNotify: false,
      movedPct: null,
      skipReason: 'invalid_baseline',
    }
  }

  const crossed = Math.abs(movedPct) >= priceRule.thresholdPct
  const normalizedUpstreamIso = new Date(upstreamMs).toISOString()
  const nextObservation: WatchPriceSnapshot = {
    priceUsd: quote.priceUsd,
    observedAt: checkedAtIso,
    upstreamUpdatedAt: normalizedUpstreamIso,
  }

  const before: PushPayloadMeasurement = {
    value: priceRule.baseline.priceUsd,
    unit: 'usd',
    observedAt: priceRule.baseline.observedAt,
    upstreamUpdatedAt: priceRule.baseline.upstreamUpdatedAt,
  }
  const after: PushPayloadMeasurement = {
    value: quote.priceUsd,
    unit: 'usd',
    observedAt: checkedAtIso,
    upstreamUpdatedAt: normalizedUpstreamIso,
  }

  if (crossed) {
    const shouldNotify = !priceRule.inThresholdCrossed
    return {
      nextRule: {
        ...priceRule,
        lastObservation: nextObservation,
        inThresholdCrossed: true,
        lastNotifiedAt: shouldNotify ? checkedAtIso : priceRule.lastNotifiedAt,
        lastCheckedAt: checkedAtIso,
        lastError: null,
      },
      shouldNotify,
      movedPct,
      before,
      after,
      time: normalizedUpstreamIso,
      skipReason: shouldNotify ? undefined : 'deduped_in_threshold',
    }
  }

  return {
    nextRule: {
      ...priceRule,
      lastObservation: nextObservation,
      inThresholdCrossed: false,
      lastCheckedAt: checkedAtIso,
      lastError: null,
    },
    shouldNotify: false,
    movedPct,
    before,
    after,
    time: normalizedUpstreamIso,
  }
}

function evaluatePoolReserveRule(
  rule: StoredPoolReserveWatchRule,
  observation: PoolReserveMetricObservation | null,
  checkedAtIso: string,
  maxUpstreamAgeMs: number,
): RuleEvaluationResult {
  const checkedMs = Date.parse(checkedAtIso)
  if (!Number.isFinite(checkedMs)) {
    return {
      nextRule: { ...rule, lastCheckedAt: checkedAtIso, lastError: 'Invalid check timestamp.' },
      shouldNotify: false,
      movedPct: null,
      skipReason: 'invalid_timestamp',
    }
  }
  if (!observation || observation.status === 'error') {
    return {
      nextRule: {
        ...rule,
        lastCheckedAt: checkedAtIso,
        lastError: observation?.error ?? 'Pool reserve data unavailable.',
      },
      shouldNotify: false,
      movedPct: null,
      skipReason: 'fetch_error',
    }
  }

  const pool = observation.poolsByAddress[rule.poolAddress]
  if (!pool) {
    return {
      nextRule: {
        ...rule,
        lastCheckedAt: checkedAtIso,
        lastError: 'Tracked pool address not present in latest CoinGecko pools response.',
      },
      shouldNotify: false,
      movedPct: null,
      skipReason: 'pool_not_found',
    }
  }
  if (pool.reserveUsd === null || !Number.isFinite(pool.reserveUsd) || pool.reserveUsd < 0) {
    return {
      nextRule: {
        ...rule,
        lastCheckedAt: checkedAtIso,
        lastError: 'Tracked pool reserve_in_usd missing from CoinGecko response.',
      },
      shouldNotify: false,
      movedPct: null,
      skipReason: 'missing_metric_value',
    }
  }

  let normalizedUpstreamIso: string | null = null
  if (pool.updatedAt !== null) {
    const upstreamMs = Date.parse(pool.updatedAt)
    if (!Number.isFinite(upstreamMs)) {
      return {
        nextRule: { ...rule, lastCheckedAt: checkedAtIso, lastError: 'Invalid pool timestamp.' },
        shouldNotify: false,
        movedPct: null,
        skipReason: 'invalid_timestamp',
      }
    }
    if (checkedMs - upstreamMs > maxUpstreamAgeMs || upstreamMs - checkedMs > MAX_FUTURE_CLOCK_SKEW_MS) {
      return {
        nextRule: { ...rule, lastCheckedAt: checkedAtIso, lastError: 'CoinGecko pool observation is stale.' },
        shouldNotify: false,
        movedPct: null,
        skipReason: 'stale_observation',
      }
    }
    if (rule.baseline?.upstreamUpdatedAt) {
      const baseUpMs = Date.parse(rule.baseline.upstreamUpdatedAt)
      if (Number.isFinite(baseUpMs) && upstreamMs <= baseUpMs) {
        return {
          nextRule: { ...rule, lastCheckedAt: checkedAtIso, lastError: null },
          shouldNotify: false,
          movedPct: null,
          skipReason: 'not_newer_than_baseline',
        }
      }
    }
    if (rule.lastObservation?.upstreamUpdatedAt) {
      const prevUpMs = Date.parse(rule.lastObservation.upstreamUpdatedAt)
      if (Number.isFinite(prevUpMs) && upstreamMs <= prevUpMs) {
        return {
          nextRule: { ...rule, lastCheckedAt: checkedAtIso, lastError: null },
          shouldNotify: false,
          movedPct: null,
          skipReason: 'repeated_observation',
        }
      }
    }
    normalizedUpstreamIso = new Date(upstreamMs).toISOString()
  } else {
    if (rule.baseline) {
      const baseObsMs = Date.parse(rule.baseline.observedAt)
      if (Number.isFinite(baseObsMs) && checkedMs <= baseObsMs) {
        return {
          nextRule: { ...rule, lastCheckedAt: checkedAtIso, lastError: null },
          shouldNotify: false,
          movedPct: null,
          skipReason: 'not_newer_than_baseline',
        }
      }
    }
    if (rule.lastObservation) {
      const prevObsMs = Date.parse(rule.lastObservation.observedAt)
      if (
        (Number.isFinite(prevObsMs) && checkedMs <= prevObsMs) ||
        (rule.lastObservation.upstreamUpdatedAt === null && rule.lastObservation.reserveUsd === pool.reserveUsd)
      ) {
        return {
          nextRule: { ...rule, lastCheckedAt: checkedAtIso, lastError: null },
          shouldNotify: false,
          movedPct: null,
          skipReason: 'repeated_observation',
        }
      }
    }
  }

  const nextObservation: WatchPoolReserveSnapshot = {
    reserveUsd: pool.reserveUsd,
    observedAt: checkedAtIso,
    upstreamUpdatedAt: normalizedUpstreamIso,
  }
  const nextPoolName = pool.name ?? rule.poolName

  if (!rule.baseline) {
    if (pool.reserveUsd <= 0) {
      return {
        nextRule: { ...rule, poolName: nextPoolName, lastCheckedAt: checkedAtIso, lastError: 'Pool reserve is zero; baseline not initialized.' },
        shouldNotify: false,
        movedPct: null,
        skipReason: 'invalid_baseline',
      }
    }
    return {
      nextRule: {
        ...rule,
        poolName: nextPoolName,
        baseline: nextObservation,
        baselineSource: 'server' as const,
        lastObservation: nextObservation,
        inThresholdCrossed: false,
        lastCheckedAt: checkedAtIso,
        lastError: null,
      },
      shouldNotify: false,
      movedPct: 0,
      skipReason: 'baseline_initialized',
    }
  }

  const movedPct = computePctChange(rule.baseline.reserveUsd, pool.reserveUsd)
  if (movedPct === null) {
    return {
      nextRule: { ...rule, poolName: nextPoolName, lastCheckedAt: checkedAtIso },
      shouldNotify: false,
      movedPct: null,
      skipReason: 'invalid_baseline',
    }
  }

  const crossed = isPoolReserveCrossed(movedPct, rule.thresholdPct, rule.direction)
  const eventTime = normalizedUpstreamIso ?? checkedAtIso
  const before: PushPayloadMeasurement = {
    value: rule.baseline.reserveUsd,
    unit: 'usd',
    observedAt: rule.baseline.observedAt,
    upstreamUpdatedAt: rule.baseline.upstreamUpdatedAt,
  }
  const after: PushPayloadMeasurement = {
    value: pool.reserveUsd,
    unit: 'usd',
    observedAt: checkedAtIso,
    upstreamUpdatedAt: normalizedUpstreamIso,
  }

  if (crossed) {
    const shouldNotify = !rule.inThresholdCrossed
    return {
      nextRule: {
        ...rule,
        poolName: nextPoolName,
        lastObservation: nextObservation,
        inThresholdCrossed: true,
        lastNotifiedAt: shouldNotify ? checkedAtIso : rule.lastNotifiedAt,
        lastCheckedAt: checkedAtIso,
        lastError: null,
      },
      shouldNotify,
      movedPct,
      before,
      after,
      time: eventTime,
      skipReason: shouldNotify ? undefined : 'deduped_in_threshold',
    }
  }

  return {
    nextRule: {
      ...rule,
      poolName: nextPoolName,
      lastObservation: nextObservation,
      inThresholdCrossed: false,
      lastCheckedAt: checkedAtIso,
      lastError: null,
    },
    shouldNotify: false,
    movedPct,
    before,
    after,
    time: eventTime,
  }
}

function evaluateHolderConcentrationRule(
  rule: StoredHolderConcentrationWatchRule,
  observation: HolderConcentrationMetricObservation | null,
  checkedAtIso: string,
  maxUpstreamAgeMs: number,
): RuleEvaluationResult {
  const checkedMs = Date.parse(checkedAtIso)
  if (!Number.isFinite(checkedMs)) {
    return {
      nextRule: { ...rule, lastCheckedAt: checkedAtIso, lastError: 'Invalid check timestamp.' },
      shouldNotify: false,
      movedPct: null,
      skipReason: 'invalid_timestamp',
    }
  }
  if (!observation || observation.status === 'error') {
    return {
      nextRule: {
        ...rule,
        lastCheckedAt: checkedAtIso,
        lastError: observation?.error ?? 'Top holder concentration unavailable.',
      },
      shouldNotify: false,
      movedPct: null,
      skipReason: 'fetch_error',
    }
  }
  if (observation.status === 'empty' || observation.top10SharePct === null || !Number.isFinite(observation.top10SharePct)) {
    return {
      nextRule: {
        ...rule,
        lastCheckedAt: checkedAtIso,
        lastError: 'Top-10 holder concentration unavailable from CoinGecko response.',
      },
      shouldNotify: false,
      movedPct: null,
      skipReason: 'missing_metric_value',
    }
  }
  if (!observation.updatedAt) {
    return {
      nextRule: {
        ...rule,
        lastCheckedAt: checkedAtIso,
        lastError: 'CoinGecko top_holders observation missing upstream timestamp.',
      },
      shouldNotify: false,
      movedPct: null,
      skipReason: 'missing_timestamp',
    }
  }

  const upstreamMs = Date.parse(observation.updatedAt)
  if (!Number.isFinite(upstreamMs)) {
    return {
      nextRule: { ...rule, lastCheckedAt: checkedAtIso, lastError: 'Invalid holder observation timestamp.' },
      shouldNotify: false,
      movedPct: null,
      skipReason: 'invalid_timestamp',
    }
  }
  if (checkedMs - upstreamMs > maxUpstreamAgeMs || upstreamMs - checkedMs > MAX_FUTURE_CLOCK_SKEW_MS) {
    return {
      nextRule: {
        ...rule,
        lastCheckedAt: checkedAtIso,
        lastError: 'CoinGecko holder observation is stale.',
      },
      shouldNotify: false,
      movedPct: null,
      skipReason: 'stale_observation',
    }
  }

  if (observation.metricVersion === 'non_pool_top10_v1') {
    if (observation.count < 10) {
      return { nextRule: { ...rule, lastCheckedAt: checkedAtIso, lastError: 'Filtered holder coverage is partial.' }, shouldNotify: false, movedPct: null, skipReason: 'partial_holder_coverage' }
    }
    if (!rule.filteredBaseline) {
      const snapshot = { top10SharePct: observation.top10SharePct, observedAt: checkedAtIso, upstreamUpdatedAt: new Date(upstreamMs).toISOString() }
      return {
        nextRule: {
          ...rule, baseline: snapshot, filteredBaseline: snapshot, lastObservation: snapshot, baselineSource: 'server' as const,
          baselineHistory: { at: checkedAtIso, note: 'Rebaselined to non-pool top-10 metric' },
          inThresholdCrossed: isHolderConcentrationCrossed(snapshot.top10SharePct, rule.thresholdPct, rule.direction),
          lastCheckedAt: checkedAtIso, lastError: null,
        },
        shouldNotify: false, movedPct: null, skipReason: 'holder_metric_rebaselined',
      }
    }
  }

  if (rule.baseline?.upstreamUpdatedAt) {
    const baseUpMs = Date.parse(rule.baseline.upstreamUpdatedAt)
    if (Number.isFinite(baseUpMs) && upstreamMs <= baseUpMs) {
      return {
        nextRule: { ...rule, lastCheckedAt: checkedAtIso, lastError: null },
        shouldNotify: false,
        movedPct: null,
        skipReason: 'not_newer_than_baseline',
      }
    }
  }
  if (rule.lastObservation?.upstreamUpdatedAt) {
    const prevUpMs = Date.parse(rule.lastObservation.upstreamUpdatedAt)
    if (Number.isFinite(prevUpMs) && upstreamMs <= prevUpMs) {
      return {
        nextRule: { ...rule, lastCheckedAt: checkedAtIso, lastError: null },
        shouldNotify: false,
        movedPct: null,
        skipReason: 'repeated_observation',
      }
    }
  }

  const normalizedUpstreamIso = new Date(upstreamMs).toISOString()
  const nextObservation: WatchHolderConcentrationSnapshot = {
    top10SharePct: observation.top10SharePct,
    observedAt: checkedAtIso,
    upstreamUpdatedAt: normalizedUpstreamIso,
  }
  const currentlyCrossed = isHolderConcentrationCrossed(
    observation.top10SharePct,
    rule.thresholdPct,
    rule.direction,
  )

  const priorSnapshot = rule.lastObservation ?? rule.baseline
  if (!priorSnapshot) {
    return {
      nextRule: {
        ...rule,
        baseline: nextObservation,
        baselineSource: 'server' as const,
        lastObservation: nextObservation,
        inThresholdCrossed: currentlyCrossed,
        lastCheckedAt: checkedAtIso,
        lastError: null,
      },
      shouldNotify: false,
      movedPct: null,
      skipReason: 'baseline_initialized',
    }
  }

  const before: PushPayloadMeasurement = {
    value: priorSnapshot.top10SharePct,
    unit: 'pct',
    observedAt: priorSnapshot.observedAt,
    upstreamUpdatedAt: priorSnapshot.upstreamUpdatedAt,
  }
  const after: PushPayloadMeasurement = {
    value: observation.top10SharePct,
    unit: 'pct',
    observedAt: checkedAtIso,
    upstreamUpdatedAt: normalizedUpstreamIso,
  }
  const deltaPctPoints = observation.top10SharePct - priorSnapshot.top10SharePct

  if (currentlyCrossed) {
    const wasAlreadyCrossed =
      rule.inThresholdCrossed ||
      isHolderConcentrationCrossed(priorSnapshot.top10SharePct, rule.thresholdPct, rule.direction)
    const shouldNotify = !wasAlreadyCrossed
    return {
      nextRule: {
        ...rule,
        lastObservation: nextObservation,
        inThresholdCrossed: true,
        lastNotifiedAt: shouldNotify ? checkedAtIso : rule.lastNotifiedAt,
        lastCheckedAt: checkedAtIso,
        lastError: null,
      },
      shouldNotify,
      movedPct: deltaPctPoints,
      before,
      after,
      time: normalizedUpstreamIso,
      skipReason: shouldNotify ? undefined : 'deduped_in_threshold',
    }
  }

  return {
    nextRule: {
      ...rule,
      lastObservation: nextObservation,
      inThresholdCrossed: false,
      lastCheckedAt: checkedAtIso,
      lastError: null,
    },
    shouldNotify: false,
    movedPct: deltaPctPoints,
    before,
    after,
    time: normalizedUpstreamIso,
  }
}

function evaluateVolumeSpikeRule(
  rule: StoredVolumeSpikeWatchRule,
  observation: VolumeSpikeMetricObservation | null,
  checkedAtIso: string,
  maxDailyCandleAgeMs: number,
): RuleEvaluationResult {
  const checkedMs = Date.parse(checkedAtIso)
  if (!Number.isFinite(checkedMs)) {
    return {
      nextRule: { ...rule, lastCheckedAt: checkedAtIso, lastError: 'Invalid check timestamp.' },
      shouldNotify: false,
      movedPct: null,
      skipReason: 'invalid_timestamp',
    }
  }
  if (!observation || observation.status === 'error') {
    return {
      nextRule: {
        ...rule,
        lastCheckedAt: checkedAtIso,
        lastError: observation?.error ?? 'Daily OHLCV volume data unavailable.',
      },
      shouldNotify: false,
      movedPct: null,
      skipReason: 'fetch_error',
    }
  }
  if (observation.status === 'empty') {
    return {
      nextRule: {
        ...rule,
        lastCheckedAt: checkedAtIso,
        lastError: 'No daily OHLCV candles returned for this token.',
      },
      shouldNotify: false,
      movedPct: null,
      skipReason: 'insufficient_history',
    }
  }

  const dedupedByTs = new Map<number, { timestampSec: number; timestampIso: string; volumeUsd: number }>()
  for (const c of observation.candles) {
    if (!Number.isFinite(c.timestampSec) || c.timestampSec <= 0 || !Number.isFinite(c.volumeUsd) || c.volumeUsd < 0) {
      continue
    }
    const endMs = c.timestampSec * 1000 + DAY_MS
    if (endMs <= checkedMs) {
      dedupedByTs.set(c.timestampSec, c)
    }
  }
  const completed = Array.from(dedupedByTs.values()).sort((a, b) => a.timestampSec - b.timestampSec)
  if (completed.length < 8) {
    return {
      nextRule: {
        ...rule,
        lastCheckedAt: checkedAtIso,
        lastError: 'Fewer than 8 completed daily candles available to compute 7-day baseline.',
      },
      shouldNotify: false,
      movedPct: null,
      skipReason: 'insufficient_history',
    }
  }

  const target = completed[completed.length - 1]!
  const preceding7 = completed.slice(completed.length - 8, completed.length - 1)
  const targetEndMs = target.timestampSec * 1000 + DAY_MS
  const targetEndIso = new Date(targetEndMs).toISOString()

  if (checkedMs - targetEndMs > maxDailyCandleAgeMs || targetEndMs - checkedMs > MAX_FUTURE_CLOCK_SKEW_MS) {
    return {
      nextRule: {
        ...rule,
        lastCheckedAt: checkedAtIso,
        lastError: 'Latest completed daily candle is stale.',
      },
      shouldNotify: false,
      movedPct: null,
      skipReason: 'stale_observation',
    }
  }

  if (rule.lastObservation?.candleEndAt) {
    const prevEndMs = Date.parse(rule.lastObservation.candleEndAt)
    if (Number.isFinite(prevEndMs) && targetEndMs <= prevEndMs) {
      return {
        nextRule: { ...rule, lastCheckedAt: checkedAtIso, lastError: null },
        shouldNotify: false,
        movedPct: null,
        skipReason: 'repeated_observation',
      }
    }
  }

  const totalPreceding = preceding7.reduce((sum, c) => sum + c.volumeUsd, 0)
  const avg7dVolumeUsd = totalPreceding / 7
  if (!Number.isFinite(avg7dVolumeUsd) || avg7dVolumeUsd <= 0) {
    return {
      nextRule: {
        ...rule,
        lastCheckedAt: checkedAtIso,
        lastError: 'Preceding 7 completed daily candles have zero total volume.',
      },
      shouldNotify: false,
      movedPct: null,
      skipReason: 'invalid_baseline',
    }
  }

  const spikeRatio = target.volumeUsd / avg7dVolumeUsd
  const movedPct = ((target.volumeUsd - avg7dVolumeUsd) / avg7dVolumeUsd) * 100
  const precedingWindowStartIso = new Date(preceding7[0]!.timestampSec * 1000).toISOString()
  const precedingWindowEndIso = new Date(preceding7[6]!.timestampSec * 1000 + DAY_MS).toISOString()
  const targetStartIso = new Date(target.timestampSec * 1000).toISOString()

  const nextBaseline = {
    avg7dVolumeUsd,
    windowStartAt: precedingWindowStartIso,
    windowEndAt: precedingWindowEndIso,
    observedAt: checkedAtIso,
  }
  const nextObservation = {
    volumeUsd: target.volumeUsd,
    candleStartAt: targetStartIso,
    candleEndAt: targetEndIso,
    observedAt: checkedAtIso,
  }

  const before: PushPayloadMeasurement = {
    value: avg7dVolumeUsd,
    unit: 'usd',
    observedAt: checkedAtIso,
    upstreamUpdatedAt: precedingWindowEndIso,
    label: '7d completed daily avg',
    windowStartAt: precedingWindowStartIso,
    windowEndAt: precedingWindowEndIso,
  }
  const after: PushPayloadMeasurement = {
    value: target.volumeUsd,
    unit: 'usd',
    observedAt: checkedAtIso,
    upstreamUpdatedAt: targetEndIso,
    label: 'Latest completed daily candle',
    windowStartAt: targetStartIso,
    windowEndAt: targetEndIso,
  }

  const crossed = spikeRatio >= rule.thresholdMultiplier
  if (crossed) {
    const shouldNotify = !rule.inThresholdCrossed
    return {
      nextRule: {
        ...rule,
        baseline: nextBaseline,
        lastObservation: nextObservation,
        inThresholdCrossed: true,
        lastNotifiedAt: shouldNotify ? checkedAtIso : rule.lastNotifiedAt,
        lastCheckedAt: checkedAtIso,
        lastError: null,
      },
      shouldNotify,
      movedPct,
      spikeRatio,
      before,
      after,
      time: targetEndIso,
      skipReason: shouldNotify ? undefined : 'deduped_in_threshold',
    }
  }

  return {
    nextRule: {
      ...rule,
      baseline: nextBaseline,
      lastObservation: nextObservation,
      inThresholdCrossed: false,
      lastCheckedAt: checkedAtIso,
      lastError: null,
    },
    shouldNotify: false,
    movedPct,
    spikeRatio,
    before,
    after,
    time: targetEndIso,
  }
}

export function evaluateNonPriceWatchRule(
  rule: StoredWatchRule,
  observation: NonPriceMetricObservation | null,
  checkedAtIso: string,
  options: { maxUpstreamAgeMs?: number; maxDailyCandleAgeMs?: number } = {},
): RuleEvaluationResult {
  const metric = getRuleMetric(rule)
  const maxUpstreamAgeMs = options.maxUpstreamAgeMs ?? DEFAULT_MAX_UPSTREAM_AGE_MS
  const maxDailyCandleAgeMs = options.maxDailyCandleAgeMs ?? DEFAULT_MAX_DAILY_CANDLE_AGE_MS

  if (metric === 'pool_reserve') {
    return evaluatePoolReserveRule(
      rule as StoredPoolReserveWatchRule,
      observation as PoolReserveMetricObservation | null,
      checkedAtIso,
      maxUpstreamAgeMs,
    )
  }
  if (metric === 'holder_concentration') {
    return evaluateHolderConcentrationRule(
      rule as StoredHolderConcentrationWatchRule,
      observation as HolderConcentrationMetricObservation | null,
      checkedAtIso,
      maxUpstreamAgeMs,
    )
  }
  if (metric === 'volume_spike') {
    return evaluateVolumeSpikeRule(
      rule as StoredVolumeSpikeWatchRule,
      observation as VolumeSpikeMetricObservation | null,
      checkedAtIso,
      maxDailyCandleAgeMs,
    )
  }
  return {
    nextRule: { ...rule, lastCheckedAt: checkedAtIso },
    shouldNotify: false,
    movedPct: null,
    skipReason: 'metric_mismatch',
  }
}
