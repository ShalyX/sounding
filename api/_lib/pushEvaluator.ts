import type { IncomingWatchRule, WatchPriceSnapshot } from './pushValidation.ts'

export const DEFAULT_MAX_UPSTREAM_AGE_MS = 2 * 60 * 60 * 1000 // 2 hours

export interface StoredWatchRule {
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

export interface CoinGeckoPriceObservation {
  priceUsd: number | null
  updatedAt: string | null
}

export interface RuleEvaluationResult {
  nextRule: StoredWatchRule
  shouldNotify: boolean
  movedPct: number | null
  skipReason?: string
}

function sameSnapshot(a: WatchPriceSnapshot | null, b: WatchPriceSnapshot | null): boolean {
  if (a === null && b === null) return true
  if (a === null || b === null) return false
  return (
    a.priceUsd === b.priceUsd &&
    a.observedAt === b.observedAt &&
    a.upstreamUpdatedAt === b.upstreamUpdatedAt
  )
}

function pickNewerObservation(
  a: WatchPriceSnapshot | null,
  b: WatchPriceSnapshot | null,
): WatchPriceSnapshot | null {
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

export function computePctChange(baselineUsd: number, latestUsd: number): number | null {
  if (!Number.isFinite(baselineUsd) || !Number.isFinite(latestUsd) || baselineUsd <= 0) {
    return null
  }
  return ((latestUsd - baselineUsd) / baselineUsd) * 100
}

export function syncWatchRules(
  existingRules: readonly StoredWatchRule[],
  incomingRules: readonly IncomingWatchRule[],
): StoredWatchRule[] {
  const existingByMint = new Map<string, StoredWatchRule>()
  for (const rule of existingRules) {
    existingByMint.set(rule.mint, rule)
  }

  return incomingRules.map((incoming) => {
    const existing = existingByMint.get(incoming.mint)
    if (!existing || !sameSnapshot(existing.baseline, incoming.baseline)) {
      return {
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

    const lastObservation = pickNewerObservation(existing.lastObservation, incoming.latest)
    let inThresholdCrossed = existing.inThresholdCrossed
    if (incoming.thresholdPct !== existing.thresholdPct && incoming.baseline && lastObservation) {
      const pct = computePctChange(incoming.baseline.priceUsd, lastObservation.priceUsd)
      if (pct !== null && Math.abs(pct) < incoming.thresholdPct) {
        inThresholdCrossed = false
      }
    }

    return {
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
  })
}

export function evaluateWatchRule(
  rule: StoredWatchRule,
  quote: CoinGeckoPriceObservation | null,
  checkedAtIso: string,
  options: { maxUpstreamAgeMs?: number } = {},
): RuleEvaluationResult {
  const maxUpstreamAgeMs = options.maxUpstreamAgeMs ?? DEFAULT_MAX_UPSTREAM_AGE_MS
  if (!rule.baseline || !Number.isFinite(rule.baseline.priceUsd) || rule.baseline.priceUsd <= 0) {
    return {
      nextRule: { ...rule, lastCheckedAt: checkedAtIso },
      shouldNotify: false,
      movedPct: null,
      skipReason: 'missing_baseline',
    }
  }
  if (!quote || quote.priceUsd === null || !Number.isFinite(quote.priceUsd) || quote.priceUsd <= 0) {
    return {
      nextRule: {
        ...rule,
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
        ...rule,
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
      nextRule: { ...rule, lastCheckedAt: checkedAtIso, lastError: 'Invalid timestamp.' },
      shouldNotify: false,
      movedPct: null,
      skipReason: 'invalid_timestamp',
    }
  }
  if (checkedMs - upstreamMs > maxUpstreamAgeMs || upstreamMs - checkedMs > 5 * 60 * 1000) {
    return {
      nextRule: {
        ...rule,
        lastCheckedAt: checkedAtIso,
        lastError: 'CoinGecko observation is stale.',
      },
      shouldNotify: false,
      movedPct: null,
      skipReason: 'stale_observation',
    }
  }

  if (rule.baseline.upstreamUpdatedAt) {
    const baselineUpstreamMs = Date.parse(rule.baseline.upstreamUpdatedAt)
    if (Number.isFinite(baselineUpstreamMs) && upstreamMs <= baselineUpstreamMs) {
      return {
        nextRule: { ...rule, lastCheckedAt: checkedAtIso, lastError: null },
        shouldNotify: false,
        movedPct: null,
        skipReason: 'not_newer_than_baseline',
      }
    }
  }

  if (rule.lastObservation?.upstreamUpdatedAt) {
    const prevUpstreamMs = Date.parse(rule.lastObservation.upstreamUpdatedAt)
    if (Number.isFinite(prevUpstreamMs) && upstreamMs <= prevUpstreamMs) {
      return {
        nextRule: { ...rule, lastCheckedAt: checkedAtIso, lastError: null },
        shouldNotify: false,
        movedPct: null,
        skipReason: 'repeated_observation',
      }
    }
  }

  const movedPct = computePctChange(rule.baseline.priceUsd, quote.priceUsd)
  if (movedPct === null) {
    return {
      nextRule: { ...rule, lastCheckedAt: checkedAtIso },
      shouldNotify: false,
      movedPct: null,
      skipReason: 'invalid_baseline',
    }
  }

  const crossed = Math.abs(movedPct) >= rule.thresholdPct
  const normalizedUpstreamIso = new Date(upstreamMs).toISOString()
  const nextObservation: WatchPriceSnapshot = {
    priceUsd: quote.priceUsd,
    observedAt: checkedAtIso,
    upstreamUpdatedAt: normalizedUpstreamIso,
  }

  if (crossed) {
    const shouldNotify = !rule.inThresholdCrossed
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
      movedPct,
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
    movedPct,
  }
}
