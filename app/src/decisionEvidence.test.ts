import { describe, expect, it, vi } from 'vitest'
import {
  createDecisionEvidenceReader,
  mergeDecisionEvidenceLeg,
  parseMarketContract,
  parseOhlcv7d,
  parseSecurityFlag,
  parseTokenInfo,
} from './decisionEvidence'

const ACT_MINT = 'GJAFwWjJ3vnTsrQVabjBVK2TYB1YtRCQXRDfDgUnpump'
const OTHER_ADDRESS = '7Zhxshgt7Ft6pHFYMrHE1epWdWre7sJ1Af1GhEUnitas'

describe('decisionEvidence parsers', () => {
  it('distinguishes authority and honeypot unknown vs false vs true', () => {
    expect(parseSecurityFlag('no')).toBe(false)
    expect(parseSecurityFlag(false)).toBe(false)
    expect(parseSecurityFlag('false')).toBe(false)

    expect(parseSecurityFlag('yes')).toBe(true)
    expect(parseSecurityFlag(true)).toBe(true)
    expect(parseSecurityFlag('true')).toBe(true)
    expect(parseSecurityFlag(ACT_MINT, { allowAddress: true })).toBe(true)
    expect(parseSecurityFlag(ACT_MINT, { allowAddress: false })).toBe('unknown')

    expect(parseSecurityFlag(null)).toBe('unknown')
    expect(parseSecurityFlag(undefined)).toBe('unknown')
    expect(parseSecurityFlag('')).toBe('unknown')
    expect(parseSecurityFlag('unknown')).toBe('unknown')
  })

  it('parses Solana token info including authorities, honeypot, GT score, and holder distribution', () => {
    const parsed = parseTokenInfo({
      data: {
        id: `solana_${ACT_MINT}`,
        type: 'token',
        attributes: {
          address: ACT_MINT,
          name: 'Act I : The AI Prophecy',
          symbol: 'ACT',
          decimals: 6,
          image_url: 'https://coin-images.coingecko.com/coins/images/50984/large/ai_prophecy.jpg',
          coingecko_coin_id: 'act-i-the-ai-prophecy',
          gt_score: 84.5,
          gt_score_details: { pool: 100, transaction: 64, creation: 100, info: 100, holders: 75 },
          gt_verified: true,
          mint_authority: 'no',
          freeze_authority: null,
          is_honeypot: 'unknown',
          is_nsfw: false,
          developer_address: OTHER_ADDRESS,
          developer_holding_percentage: '1.25',
          holders: {
            count: 40029,
            distribution_percentage: { top_10: '80.2233', '11_20': '7.3485', '21_40': '6.0581', rest: '6.3701' },
            last_updated: '2026-12-09T18:51:19Z',
          },
        },
      },
    })

    expect(parsed).toEqual({
      address: ACT_MINT,
      name: 'Act I : The AI Prophecy',
      symbol: 'ACT',
      decimals: 6,
      imageUrl: 'https://coin-images.coingecko.com/coins/images/50984/large/ai_prophecy.jpg',
      coingeckoCoinId: 'act-i-the-ai-prophecy',
      gtScore: 84.5,
      gtScoreDetails: { pool: 100, transaction: 64, creation: 100, info: 100, holders: 75 },
      gtVerified: true,
      mintAuthority: false,
      freezeAuthority: 'unknown',
      isHoneypot: 'unknown',
      isNsfw: false,
      developerAddress: OTHER_ADDRESS,
      developerHoldingPct: 1.25,
      holdersCount: 40029,
      holdersDistribution: {
        top10Pct: 80.2233,
        next10Pct: 7.3485,
        next20Pct: 6.0581,
        restPct: 6.3701,
        updatedAt: '2026-12-09T18:51:19Z',
      },
    })

    expect(() => parseTokenInfo({})).toThrow()
  })

  it('extracts real market cap from contract market_data and never uses FDV as a surrogate', () => {
    const withRealMcap = parseMarketContract(ACT_MINT, {
      id: 'unitas',
      symbol: 'up',
      name: 'Unitas',
      last_updated: '2026-12-09T18:50:00.000Z',
      detail_platforms: { solana: { decimal_place: 6 } },
      market_data: {
        current_price: { usd: 0.04 },
        market_cap: { usd: 37832040 },
        fully_diluted_valuation: { usd: 131209424 },
        circulating_supply: 288000000,
        total_supply: 1000000000,
        total_volume: { usd: 1743645 },
        price_change_percentage_24h: -9.6,
        price_change_percentage_7d: -48.9,
      },
    })
    expect(withRealMcap.marketCapUsd).toBe(37832040)
    expect(withRealMcap.fdvUsd).toBe(131209424)
    expect(withRealMcap.symbol).toBe('UP')

    const withoutRealMcap = parseMarketContract(ACT_MINT, {
      id: 'no-mcap-token',
      symbol: 'nmt',
      name: 'No Mcap Token',
      market_data: {
        current_price: { usd: 0.5 },
        market_cap: { usd: null },
        fully_diluted_valuation: { usd: 5000000 },
        circulating_supply: 0,
      },
    })
    expect(withoutRealMcap.marketCapUsd).toBeNull()
    expect(withoutRealMcap.fdvUsd).toBe(5000000)

    const zeroUnverifiedMcap = parseMarketContract(ACT_MINT, {
      id: 'zero-mcap-token',
      symbol: 'zmt',
      name: 'Zero Mcap Token',
      market_data: {
        current_price: { usd: 0.5 },
        market_cap: { usd: 0 },
        fully_diluted_valuation: { usd: 5000000 },
        circulating_supply: 0,
      },
    })
    expect(zeroUnverifiedMcap.marketCapUsd).toBeNull()
    expect(zeroUnverifiedMcap.fdvUsd).toBe(5000000)
  })

  it('sorts 7-day OHLCV chronologically and computes period summary without inventing missing candles', () => {
    const parsed = parseOhlcv7d({
      data: {
        attributes: {
          ohlcv_list: [
            [1796774400, 0.011, 0.013, 0.01, 0.012, 200],
            [1796688000, 0.01, 0.012, 0.009, 0.011, 100],
          ],
        },
      },
      meta: {
        base: { address: ACT_MINT, name: 'Act I', symbol: 'ACT', coingecko_coin_id: 'act-i-the-ai-prophecy' },
        quote: { address: 'So11111111111111111111111111111111111111112', name: 'Wrapped SOL', symbol: 'SOL', coingecko_coin_id: 'wrapped-solana' },
      },
    })

    expect(parsed.candleCount).toBe(2)
    expect(parsed.candles.map((c) => c.timestampSec)).toEqual([1796688000, 1796774400])
    expect(parsed.periodReturnPct).toBeCloseTo(20)
    expect(parsed.highUsd).toBe(0.013)
    expect(parsed.lowUsd).toBe(0.009)
    expect(parsed.totalVolumeUsd).toBe(300)
    expect(parsed.latestCloseUsd).toBe(0.012)
    expect(parsed.base?.symbol).toBe('ACT')

    const empty = parseOhlcv7d({ data: { attributes: { ohlcv_list: [] } } })
    expect(empty.candleCount).toBe(0)
    expect(empty.periodReturnPct).toBeNull()
    expect(empty.totalVolumeUsd).toBeNull()

    expect(() => parseOhlcv7d({ data: { attributes: { ohlcv_list: [[1796774400, 1, 2]] } } })).toThrow()
  })
})

describe('readDecisionEvidence independent reads', () => {
  it('reads all five decision evidence legs independently and degrades per leg without inventing data', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = String(input)
      if (url.endsWith('/info')) {
        return new Response(
          JSON.stringify({
            data: {
              attributes: {
                address: ACT_MINT,
                name: 'Unlisted Tail',
                symbol: 'TAIL',
                decimals: 6,
                coingecko_coin_id: null,
                gt_score: 71.5,
                mint_authority: 'no',
                freeze_authority: 'no',
                is_honeypot: 'unknown',
                holders: { count: 120, distribution_percentage: { top_10: '42.1' } },
              },
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json', 'x-sounding-data-source': 'pro' } },
        )
      }
      if (url.includes('/coins/solana/contract/')) {
        return new Response(JSON.stringify({ error: 'not found' }), {
          status: 404,
          headers: { 'content-type': 'application/json', 'x-sounding-data-source': 'pro' },
        })
      }
      if (url.includes('/ohlcv/day')) {
        return new Response(JSON.stringify({ error: 'not found' }), {
          status: 404,
          headers: { 'content-type': 'application/json', 'x-sounding-data-source': 'pro' },
        })
      }
      if (url.endsWith('/pools')) {
        return new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json', 'x-sounding-data-source': 'pro' },
        })
      }
      if (url.includes('/top_holders')) {
        return new Response(JSON.stringify({ error: 'Unauthorized' }), {
          status: 401,
          headers: { 'content-type': 'application/json', 'x-sounding-data-source': 'public' },
        })
      }
      throw new Error(`Unexpected URL: ${url}`)
    })

    const reader = createDecisionEvidenceReader({ baseUrl: '/api/coingecko', fetchImpl: fetchMock })
    const result = await reader.readDecisionEvidence(ACT_MINT)

    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/top_holders?holders=40'))).toBe(true)
    expect(result.mint).toBe(ACT_MINT)
    expect(result.identity).toEqual({
      mint: ACT_MINT,
      coinId: null,
      symbol: 'TAIL',
      name: 'Unlisted Tail',
      decimals: 6,
      imageUrl: null,
      sourceUrl: null,
      marketCapUsd: null,
      fdvUsd: null,
    })
    expect(result.legs.tokenInfo.status).toBe('ready')
    expect(result.legs.tokenInfo.data?.mintAuthority).toBe(false)
    expect(result.legs.tokenInfo.data?.isHoneypot).toBe('unknown')
    expect(result.legs.market.status).toBe('not_found')
    expect(result.legs.market.data).toBeNull()
    expect(result.legs.ohlcv7d.status).toBe('not_found')
    expect(result.legs.ohlcv7d.data).toBeNull()
    expect(result.legs.pools.status).toBe('empty')
    expect(result.legs.pools.data).toEqual([])
    expect(result.legs.topHolders.status).toBe('not_available')
    expect(result.legs.topHolders.data).toBeNull()
  })

  it('rejects invalid Solana mint addresses before issuing network requests', async () => {
    const fetchMock = vi.fn<typeof fetch>()
    const reader = createDecisionEvidenceReader({ baseUrl: '/api/coingecko', fetchImpl: fetchMock })
    await expect(reader.readDecisionEvidence('not-a-mint')).rejects.toThrow(/invalid solana mint/i)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects with AbortError when the caller signal aborts', async () => {
    const controller = new AbortController()
    controller.abort()
    const fetchMock = vi.fn<typeof fetch>()
    const reader = createDecisionEvidenceReader({ baseUrl: '/api/coingecko', fetchImpl: fetchMock })
    await expect(reader.readDecisionEvidence(ACT_MINT, controller.signal)).rejects.toThrow()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('retries an individual failed leg without refetching the other legs and preserves existing evidence', async () => {
    let holdersCalls = 0
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = String(input)
      if (url.endsWith('/info')) {
        return new Response(JSON.stringify({ data: { attributes: { address: ACT_MINT, name: 'Act I', symbol: 'ACT', decimals: 6 } } }), {
          status: 200,
          headers: { 'content-type': 'application/json', 'x-sounding-data-source': 'pro' },
        })
      }
      if (url.includes('/coins/solana/contract/')) {
        return new Response(JSON.stringify({ id: 'act-i', symbol: 'act', name: 'Act I', market_data: { market_cap: { usd: 11_000_000 } } }), {
          status: 200,
          headers: { 'content-type': 'application/json', 'x-sounding-data-source': 'pro' },
        })
      }
      if (url.includes('/ohlcv/day')) {
        return new Response(JSON.stringify({ data: { attributes: { ohlcv_list: [[1796688000, 0.01, 0.012, 0.009, 0.011, 100]] } } }), {
          status: 200,
          headers: { 'content-type': 'application/json', 'x-sounding-data-source': 'pro' },
        })
      }
      if (url.endsWith('/pools')) {
        return new Response(JSON.stringify({ data: [{ attributes: { address: ACT_MINT, name: 'ACT / SOL', reserve_in_usd: '120000' } }] }), {
          status: 200,
          headers: { 'content-type': 'application/json', 'x-sounding-data-source': 'pro' },
        })
      }
      if (url.includes('/top_holders')) {
        holdersCalls += 1
        if (holdersCalls === 1) {
          return new Response(JSON.stringify({ error: 'rate limit' }), {
            status: 429,
            headers: { 'content-type': 'application/json' },
          })
        }
        return new Response(JSON.stringify({ data: { attributes: { holders: [{ address: ACT_MINT, percentage: '40' }, { address: OTHER_ADDRESS, percentage: '25.5' }], last_updated_at: '2026-12-09T18:55:00Z' } } }), {
          status: 200,
          headers: { 'content-type': 'application/json', 'x-sounding-data-source': 'pro' },
        })
      }
      throw new Error(`Unexpected URL: ${url}`)
    })

    const reader = createDecisionEvidenceReader({ baseUrl: '/api/coingecko', fetchImpl: fetchMock })
    const initial = await reader.readDecisionEvidence(ACT_MINT)
    expect(initial.legs.pools.status).toBe('ready')
    expect(initial.legs.topHolders.status).toBe('rate_limited')
    expect(fetchMock).toHaveBeenCalledTimes(5)

    const retriedHolders = await reader.readDecisionLeg(ACT_MINT, 'topHolders')
    expect(fetchMock).toHaveBeenCalledTimes(6)
    expect(retriedHolders.status).toBe('ready')
    const updated = mergeDecisionEvidenceLeg(initial, 'topHolders', retriedHolders)
    expect(updated.legs.pools).toBe(initial.legs.pools)
    expect(updated.legs.topHolders.data?.share).toBeCloseTo(25.5)
    expect(updated.legs.topHolders.data?.filtered).toMatchObject({ coverage: 'partial', eligibleCount: 1, rawTop10Pct: 65.5, excludedSummary: { pool: { count: 1, sharePct: 40 } } })
  })
})
