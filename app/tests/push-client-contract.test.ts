import { describe, expect, it } from 'vitest'
import { validateWatchRules } from '../../api/_lib/pushValidation.ts'
import { serializeWatchesForPush } from '../src/pushClient.ts'
import type { NonPriceWatchRule } from '../src/nonPriceWatchRules.ts'
import type { WatchEntry } from '../src/watchboardModel.ts'

const ACT_MINT = 'GJAFwWjJ3vnTsrQVabjBVK2TYB1YtRCQXRDfDgUnpump'
const POOL_A = '58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2'

describe('client serializer to backend pushValidation contract', () => {
  it('produces valid backend rules for price_pct, pool_reserve, holder_concentration, and volume_spike', () => {
    const priceWatch: WatchEntry = {
      mint: ACT_MINT,
      coinId: 'act-i-the-ai-prophecy',
      symbol: 'ACT',
      name: 'Act I',
      sourceUrl: null,
      isSample: false,
      sampleNote: null,
      thresholdPct: 5,
      baseline: {
        priceUsd: 0.5,
        observedAt: '2026-12-09T10:00:00.000Z',
        sourceLabel: 'CoinGecko public API',
        upstreamUpdatedAt: '2026-12-09T09:59:00.000Z',
      },
      latest: null,
      observationCount: 1,
      lastCheckedAt: '2026-12-09T10:00:00.000Z',
      lastError: null,
      status: 'quiet',
      movedPct: null,
      dismissedAt: null,
    }

    const nonPriceRules: NonPriceWatchRule[] = [
      {
        ruleId: `${ACT_MINT}:pool_reserve:${POOL_A}`,
        metric: 'pool_reserve',
        mint: ACT_MINT,
        coinId: 'act-i-the-ai-prophecy',
        symbol: 'ACT',
        name: 'Act I',
        poolAddress: POOL_A,
        poolName: 'ACT / SOL',
        direction: 'drop',
        thresholdPct: 20,
        baseline: {
          reserveUsd: 100_000,
          observedAt: '2026-12-09T10:00:00.000Z',
          upstreamUpdatedAt: null,
        },
      },
      {
        ruleId: `${ACT_MINT}:holder_concentration:above`,
        metric: 'holder_concentration',
        mint: ACT_MINT,
        coinId: 'act-i-the-ai-prophecy',
        symbol: 'ACT',
        name: 'Act I',
        direction: 'above',
        thresholdPct: 60,
        baseline: {
          top10SharePct: 54.2,
          observedAt: '2026-12-09T10:00:00.000Z',
          upstreamUpdatedAt: '2026-12-09T09:55:00.000Z',
        },
      },
      {
        ruleId: `${ACT_MINT}:volume_spike`,
        metric: 'volume_spike',
        mint: ACT_MINT,
        coinId: 'act-i-the-ai-prophecy',
        symbol: 'ACT',
        name: 'Act I',
        thresholdMultiplier: 3,
      },
    ]

    const serialized = serializeWatchesForPush([priceWatch], nonPriceRules)
    const validated = validateWatchRules(serialized)
    expect(validated.ok).toBe(true)
    if (!validated.ok) return
    expect(validated.rules.map((r) => r.metric)).toEqual([
      'price_pct',
      'pool_reserve',
      'holder_concentration',
      'volume_spike',
    ])
  })
})
