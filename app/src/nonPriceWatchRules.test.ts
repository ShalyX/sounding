import { describe, expect, it } from 'vitest'
import {
  NON_PRICE_RULES_STORAGE_KEY,
  loadNonPriceRules,
  parseHolderBaselineOption,
  parseTrackedPoolOptions,
  removeNonPriceRule,
  removeNonPriceRulesForMint,
  saveNonPriceRules,
  upsertNonPriceRule,
  type NonPriceWatchRule,
} from './nonPriceWatchRules'
import { createWatchFromResolution, loadWatches, saveWatches } from './watchboardModel'

const ACT_MINT = 'GJAFwWjJ3vnTsrQVabjBVK2TYB1YtRCQXRDfDgUnpump'
const KLED_MINT = '1zJX5gRnjLgmTpq5sVwkq69mNDQkCemqoasyjaPW6jm'
const POOL_A = '58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2'
const POOL_B = '7qbRF6YsyGuLUVs6Y1q64bdVrfe4ZcUUz1JRdoVNUJnm'

function makeStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => Array.from(map.keys())[index] ?? null,
    removeItem: (key: string) => {
      map.delete(key)
    },
    setItem: (key: string, value: string) => {
      map.set(key, value)
    },
  }
}

describe('nonPriceWatchRules model, storage reload, and CoinGecko parsers', () => {
  it('persists and reloads pool_reserve, holder_concentration, and volume_spike rules while preserving local price-only watches', () => {
    const storage = makeStorage()

    const priceWatch = createWatchFromResolution(
      {
        mint: ACT_MINT,
        coinId: 'act-i-the-ai-prophecy',
        symbol: 'ACT',
        name: 'Act I',
        priceUsd: 0.02,
        change24hPct: 1.2,
        updatedAt: '2026-12-09T10:00:00.000Z',
        dataSource: 'public',
        sourceUrl: 'https://www.coingecko.com/en/coins/act-i-the-ai-prophecy',
      },
      '2026-12-09T10:01:00.000Z',
    )
    saveWatches(storage, [priceWatch])

    const rules: NonPriceWatchRule[] = [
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
        thresholdPct: 25,
        baseline: {
          reserveUsd: 120_000,
          observedAt: '2026-12-09T10:01:00.000Z',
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
          top10SharePct: 52.5,
          observedAt: '2026-12-09T10:01:00.000Z',
          upstreamUpdatedAt: '2026-12-09T10:00:00.000Z',
        },
      },
      {
        ruleId: `${ACT_MINT}:volume_spike`,
        metric: 'volume_spike',
        mint: ACT_MINT,
        coinId: 'act-i-the-ai-prophecy',
        symbol: 'ACT',
        name: 'Act I',
        thresholdMultiplier: 3.5,
      },
    ]

    saveNonPriceRules(storage, rules)
    expect(loadWatches(storage)).toEqual([priceWatch])
    expect(loadNonPriceRules(storage)).toEqual(rules)

    // Corrupt storage falls back safely without destroying watches
    storage.setItem(NON_PRICE_RULES_STORAGE_KEY, '{bad-json')
    expect(loadNonPriceRules(storage)).toEqual([])
    expect(loadWatches(storage)).toEqual([priceWatch])
  })

  it('upserts, removes by ruleId, and cleans up rules when a mint watch is removed', () => {
    const r1: NonPriceWatchRule = {
      ruleId: `${ACT_MINT}:pool_reserve:${POOL_A}`,
      metric: 'pool_reserve',
      mint: ACT_MINT,
      coinId: 'act-i-the-ai-prophecy',
      symbol: 'ACT',
      name: 'Act I',
      poolAddress: POOL_A,
      poolName: 'ACT / SOL',
      direction: 'both',
      thresholdPct: 15,
      baseline: null,
    }
    const r2: NonPriceWatchRule = {
      ruleId: `${KLED_MINT}:volume_spike`,
      metric: 'volume_spike',
      mint: KLED_MINT,
      coinId: 'kled-ai',
      symbol: 'KLED',
      name: 'Kled AI',
      thresholdMultiplier: 4,
    }

    let list = upsertNonPriceRule([], r1)
    list = upsertNonPriceRule(list, r2)
    list = upsertNonPriceRule(list, { ...r1, thresholdPct: 30 })
    expect(list).toHaveLength(2)
    expect(list[0]).toMatchObject({ thresholdPct: 30 })

    expect(removeNonPriceRulesForMint(list, ACT_MINT)).toEqual([r2])
    expect(removeNonPriceRule(list, r2.ruleId)).toHaveLength(1)
  })

  it('parses exact CoinGecko pools and top-10 holder baseline without faking missing values as zero', () => {
    const pools = parseTrackedPoolOptions({
      data: [
        { attributes: { address: POOL_A, name: 'ACT / SOL', reserve_in_usd: '84200.5', updated_at: '2026-12-09T10:00:00Z' } },
        { attributes: { address: POOL_B, name: 'ACT / USDC', reserve_in_usd: null } },
        { attributes: { address: 'not-a-valid-pool', name: 'Bad Pool', reserve_in_usd: '500' } },
      ],
    })
    expect(pools).toEqual([
      {
        address: POOL_A,
        name: 'ACT / SOL',
        reserveUsd: 84200.5,
        updatedAt: '2026-12-09T10:00:00.000Z',
      },
      {
        address: POOL_B,
        name: 'ACT / USDC',
        reserveUsd: null,
        updatedAt: null,
      },
    ])

    const incompleteHolders = parseHolderBaselineOption({
      data: {
        attributes: {
          last_updated_at: '2026-12-09T10:00:00Z',
          holders: [
            { address: ACT_MINT, percentage: '25.5' },
            { address: KLED_MINT, percentage: null },
          ],
        },
      },
    })
    expect(incompleteHolders.top10SharePct).toBeNull()
    expect(incompleteHolders.count).toBe(2)
  })
})
