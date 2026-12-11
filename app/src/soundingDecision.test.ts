import { describe, expect, it, vi } from 'vitest'
import { CANONICAL_SOLANA_USDC_MINT } from '../../api/_lib/decisionPolicy.ts'
import type { JupiterSellQuoteSuccess } from '../../api/jupiter.ts'
import type { DecisionEvidence } from './decisionEvidence'
import {
  compareRecheckedDecision,
  decimalAmountToAtomic,
  evaluateSoundingDecision,
  fetchJupiterSellQuote,
  formatAtomicAmount,
} from './soundingDecision'

const ACT_MINT = 'GJAFwWjJ3vnTsrQVabjBVK2TYB1YtRCQXRDfDgUnpump'
const NOW_ISO = '2026-12-09T19:00:00.000Z'
const FRESH_ISO = '2026-12-09T18:59:45.000Z'

function makeEvidence(overrides: Partial<DecisionEvidence['legs']> = {}, decimals: number | null = 6): DecisionEvidence {
  return {
    mint: ACT_MINT,
    checkedAt: NOW_ISO,
    identity: {
      mint: ACT_MINT,
      coinId: 'act-i-the-ai-prophecy',
      symbol: 'ACT',
      name: 'Act I The AI Prophecy',
      decimals,
      imageUrl: null,
      sourceUrl: 'https://www.coingecko.com/en/coins/act-i-the-ai-prophecy',
      marketCapUsd: 11_000_000,
      fdvUsd: 11_000_000,
    },
    legs: {
      tokenInfo: {
        status: 'ready',
        dataSource: 'pro',
        endpoint: '/info',
        checkedAt: NOW_ISO,
        data: {
          address: ACT_MINT,
          name: 'Act I The AI Prophecy',
          symbol: 'ACT',
          decimals,
          imageUrl: null,
          coingeckoCoinId: 'act-i-the-ai-prophecy',
          gtScore: 84,
          gtScoreDetails: null,
          gtVerified: true,
          mintAuthority: false,
          freezeAuthority: false,
          isHoneypot: false,
          isNsfw: false,
          developerAddress: null,
          developerHoldingPct: null,
          holdersCount: 1000,
          holdersDistribution: null,
        },
      },
      market: {
        status: 'ready',
        dataSource: 'pro',
        endpoint: '/contract',
        checkedAt: NOW_ISO,
        data: {
          mint: ACT_MINT,
          coinId: 'act-i-the-ai-prophecy',
          symbol: 'ACT',
          name: 'Act I The AI Prophecy',
          sourceUrl: 'https://www.coingecko.com/en/coins/act-i-the-ai-prophecy',
          decimals,
          priceUsd: 0.012,
          marketCapUsd: 11_000_000,
          fdvUsd: 11_000_000,
          circulatingSupply: 900_000_000,
          totalSupply: 950_000_000,
          volume24hUsd: 1_000_000,
          priceChange24hPct: 4,
          priceChange7dPct: 12,
          updatedAt: NOW_ISO,
        },
      },
      ohlcv7d: {
        status: 'ready',
        dataSource: 'pro',
        endpoint: '/ohlcv/day',
        checkedAt: NOW_ISO,
        data: {
          candles: [],
          candleCount: 0,
          periodStartIso: null,
          periodEndIso: null,
          periodReturnPct: null,
          highUsd: null,
          lowUsd: null,
          totalVolumeUsd: null,
          latestCloseUsd: null,
          base: null,
          quote: null,
        },
      },
      pools: {
        status: 'ready',
        dataSource: 'pro',
        endpoint: '/pools',
        checkedAt: NOW_ISO,
        data: [
          { address: 'Pool1111111111111111111111111111111111111111', name: 'ACT / SOL', reserve: 180_000, createdAt: '2024-10-19T11:36:39Z' },
          { address: 'Pool2222222222222222222222222222222222222222', name: 'ACT / USDC', reserve: 70_000, createdAt: '2024-11-01T00:00:00Z' },
        ],
      },
      topHolders: {
        status: 'ready',
        dataSource: 'pro',
        endpoint: '/top_holders',
        checkedAt: NOW_ISO,
        data: { count: 10, share: 22.5, updatedAt: NOW_ISO },
      },
      ...overrides,
    },
  }
}

function makeQuote(overrides: Partial<JupiterSellQuoteSuccess> = {}): JupiterSellQuoteSuccess {
  return {
    ok: true,
    status: 'quoted',
    inputMint: ACT_MINT,
    outputMint: CANONICAL_SOLANA_USDC_MINT,
    swapMode: 'ExactIn',
    requestedAmountAtomic: '100000000',
    output: {
      amountAtomic: '12500000',
      amountUsdc: 12.5,
      minimumAmountAtomic: '12375000',
      minimumAmountUsdc: 12.375,
      decimals: 6,
      unit: 'USDC',
      atomicUnit: 'micro-USDC',
    },
    slippageBps: 100,
    priceImpact: {
      valuePct: -0.45,
      adverseImpactPct: 0.45,
      unit: 'percent_points',
      rawPriceImpactPctRatio: '-0.0045',
      inUsdValue: 12.56,
      outUsdValue: 12.5,
    },
    router: 'metis',
    swapType: 'aggregator',
    feeBps: 10,
    feeMint: CANONICAL_SOLANA_USDC_MINT,
    routeSteps: 1,
    quoteOnly: true,
    execution: { signingSupported: false, executeSupported: false, transactionReturned: false },
    source: { provider: 'jupiter', endpoint: 'https://api.jup.ag/swap/v2/order', authMode: 'keyless', requestId: 'req-1' },
    fetchedAt: FRESH_ISO,
    upstreamTotalTimeMs: 45,
    ...overrides,
  }
}

describe('bigint-safe decimal conversion', () => {
  it('converts decimal inputs using exact token decimals without float drift and rejects missing decimals', () => {
    expect(decimalAmountToAtomic('100', 6)).toEqual({ ok: true, atomic: '100000000' })
    expect(decimalAmountToAtomic('0.123456789', 9)).toEqual({ ok: true, atomic: '123456789' })
    expect(decimalAmountToAtomic('1000000.000001', 9)).toEqual({ ok: true, atomic: '1000000000001000' })
    expect(decimalAmountToAtomic('5', 0)).toEqual({ ok: true, atomic: '5' })

    expect(decimalAmountToAtomic('1.5', 0).ok).toBe(false)
    expect(decimalAmountToAtomic('1.1234567', 6).ok).toBe(false)
    expect(decimalAmountToAtomic('100', null).ok).toBe(false)
    expect(decimalAmountToAtomic('0', 6).ok).toBe(false)
    expect(decimalAmountToAtomic('-5', 6).ok).toBe(false)
    expect(decimalAmountToAtomic('18446744073709551616', 0).ok).toBe(false)

    expect(formatAtomicAmount('12375000', 6)).toBe('12.375')
    expect(formatAtomicAmount('1000000', 6)).toBe('1')
    expect(formatAtomicAmount('5', 6)).toBe('0.000005')
  })
})

describe('evidence mapping and honeypot coordination', () => {
  it('refuses when CoinGecko flags a documented honeypot and preserves transfer fee/hook unknown independently', () => {
    const ev = makeEvidence()
    ev.legs.tokenInfo.data!.isHoneypot = true

    const decision = evaluateSoundingDecision({
      evidence: ev,
      requestedAmountAtomic: '100000000',
      quote: {
        status: 'quoted',
        inputMint: ACT_MINT,
        outputMint: CANONICAL_SOLANA_USDC_MINT,
        requestedAmountAtomic: '100000000',
        outAmountAtomic: '12500000',
        minimumOutAmountAtomic: '12375000',
        outUsdc: 12.5,
        minimumOutUsdc: 12.375,
        priceImpactPctPoints: -0.45,
        inUsdValue: 12.56,
        fetchedAt: FRESH_ISO,
      },
      now: NOW_ISO,
    })

    expect(decision.verdict).toBe('refuse')
    expect(decision.handoff.authorized).toBe(false)
    expect(decision.handoff.externalUrl).toBeNull()
    expect(decision.honeypotRisk).toBe('positive_risk')
    expect(decision.riskAssessment.transferFeeOrHookRisk).toBe('unknown')
    expect(decision.reasons.some((r) => r.severity === 'refuse' && /honeypot/i.test(r.message))).toBe(true)
  })

  it('never treats unknown honeypot as clean and keeps Thin when authorities are disabled', () => {
    const ev = makeEvidence()
    ev.legs.tokenInfo.data!.isHoneypot = 'unknown'

    const decision = evaluateSoundingDecision({
      evidence: ev,
      requestedAmountAtomic: '100000000',
      quote: {
        status: 'quoted',
        inputMint: ACT_MINT,
        outputMint: CANONICAL_SOLANA_USDC_MINT,
        requestedAmountAtomic: '100000000',
        outAmountAtomic: '12500000',
        minimumOutAmountAtomic: '12375000',
        outUsdc: 12.5,
        minimumOutUsdc: 12.375,
        priceImpactPctPoints: -0.45,
        inUsdValue: 12.56,
        fetchedAt: FRESH_ISO,
      },
      now: NOW_ISO,
    })

    expect(decision.verdict).toBe('thin')
    expect(decision.honeypotRisk).toBe('unknown')
    expect(decision.riskAssessment.hasUnknownRisk).toBe(true)
    expect(decision.riskAssessment.transferFeeOrHookRisk).toBe('unknown')
    expect(decision.reasons.some((r) => /honeypot/i.test(r.message) && r.severity === 'caution')).toBe(true)
  })

  it('never sums missing pool reserves as zero and refuses to treat <10 holder records as verified top-10 Deep coverage', () => {
    const ev = makeEvidence({
      pools: {
        status: 'ready',
        dataSource: 'pro',
        endpoint: '/pools',
        checkedAt: NOW_ISO,
        data: [
          { address: 'Pool1111111111111111111111111111111111111111', name: 'Pool A', reserve: null, createdAt: null },
          { address: 'Pool2222222222222222222222222222222222222222', name: 'Pool B', reserve: null, createdAt: null },
        ],
      },
      topHolders: {
        status: 'ready',
        dataSource: 'pro',
        endpoint: '/top_holders',
        checkedAt: NOW_ISO,
        data: { count: 4, share: 90, updatedAt: NOW_ISO },
      },
    })

    const decision = evaluateSoundingDecision({
      evidence: ev,
      requestedAmountAtomic: '100000000',
      quote: {
        status: 'quoted',
        inputMint: ACT_MINT,
        outputMint: CANONICAL_SOLANA_USDC_MINT,
        requestedAmountAtomic: '100000000',
        outAmountAtomic: '12500000',
        minimumOutAmountAtomic: '12375000',
        outUsdc: 12.5,
        minimumOutUsdc: 12.375,
        priceImpactPctPoints: -0.45,
        inUsdValue: 12.56,
        fetchedAt: FRESH_ISO,
      },
      now: NOW_ISO,
    })

    expect(decision.poolSummary.totalKnownReserveUsd).toBeNull()
    expect(decision.riskAssessment.liquidityState).toBe('unknown')
    expect(decision.verdict).toBe('thin')
    expect(decision.holderSummary.coverage).toBe('partial')
    expect(decision.riskAssessment.holderConcentrationState).toBe('unknown')
    expect(decision.reasons.some((r) => r.code === 'extreme_holder_concentration')).toBe(false)
    expect(decision.reasons.some((r) => /4 of 10/i.test(r.message))).toBe(true)
  })
})

describe('Jupiter client and recheck guard', () => {
  it('handles 503 rate_limited politely without throwing', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: false,
          status: 'unavailable',
          code: 'rate_limited',
          error: 'Rate limit reached',
          retryAfterSec: 2,
          inputMint: ACT_MINT,
          outputMint: CANONICAL_SOLANA_USDC_MINT,
          requestedAmountAtomic: '100000000',
          quoteOnly: true,
          execution: { signingSupported: false, executeSupported: false, transactionReturned: false },
          source: { provider: 'jupiter', endpoint: 'https://api.jup.ag/swap/v2/order', authMode: 'keyless', requestId: null },
          fetchedAt: NOW_ISO,
        }),
        { status: 503, headers: { 'content-type': 'application/json', 'retry-after': '2' } },
      ),
    )

    const res = await fetchJupiterSellQuote({
      inputMint: ACT_MINT,
      amountAtomic: '100000000',
      fetchImpl: fetchMock,
    })
    expect(res.kind).toBe('rate_limited')
    if (res.kind === 'rate_limited') {
      expect(res.retryAfterSec).toBe(2)
      expect(res.message).toMatch(/2 seconds|2s/i)
    }
  })

  it('blocks navigation when rechecked quote becomes Refuse or materially worse', () => {
    const ev = makeEvidence()
    const prevQuote = makeQuote()
    const prevDecision = evaluateSoundingDecision({
      evidence: ev,
      requestedAmountAtomic: '100000000',
      quote: {
        status: 'quoted',
        inputMint: ACT_MINT,
        outputMint: CANONICAL_SOLANA_USDC_MINT,
        requestedAmountAtomic: '100000000',
        outAmountAtomic: prevQuote.output.amountAtomic,
        minimumOutAmountAtomic: prevQuote.output.minimumAmountAtomic,
        outUsdc: prevQuote.output.amountUsdc,
        minimumOutUsdc: prevQuote.output.minimumAmountUsdc,
        priceImpactPctPoints: prevQuote.priceImpact.valuePct,
        inUsdValue: prevQuote.priceImpact.inUsdValue,
        fetchedAt: FRESH_ISO,
      },
      now: NOW_ISO,
    })

    const worseQuote = makeQuote({
      output: {
        amountAtomic: '11000000',
        amountUsdc: 11.0,
        minimumAmountAtomic: '10890000',
        minimumAmountUsdc: 10.89,
        decimals: 6,
        unit: 'USDC',
        atomicUnit: 'micro-USDC',
      },
    })
    const worseDecision = evaluateSoundingDecision({
      evidence: ev,
      requestedAmountAtomic: '100000000',
      quote: {
        status: 'quoted',
        inputMint: ACT_MINT,
        outputMint: CANONICAL_SOLANA_USDC_MINT,
        requestedAmountAtomic: '100000000',
        outAmountAtomic: worseQuote.output.amountAtomic,
        minimumOutAmountAtomic: worseQuote.output.minimumAmountAtomic,
        outUsdc: worseQuote.output.amountUsdc,
        minimumOutUsdc: worseQuote.output.minimumAmountUsdc,
        priceImpactPctPoints: worseQuote.priceImpact.valuePct,
        inUsdValue: worseQuote.priceImpact.inUsdValue,
        fetchedAt: NOW_ISO,
      },
      now: NOW_ISO,
    })

    const worsenedCheck = compareRecheckedDecision(
      { quote: prevQuote, decision: prevDecision },
      { quote: worseQuote, decision: worseDecision },
    )
    expect(worsenedCheck.allowNavigation).toBe(false)

    const refusedQuote = makeQuote({
      priceImpact: {
        valuePct: -12.5,
        adverseImpactPct: 12.5,
        unit: 'percent_points',
        rawPriceImpactPctRatio: '-0.125',
        inUsdValue: 12.56,
        outUsdValue: 10.99,
      },
    })
    const refusedDecision = evaluateSoundingDecision({
      evidence: ev,
      requestedAmountAtomic: '100000000',
      quote: {
        status: 'quoted',
        inputMint: ACT_MINT,
        outputMint: CANONICAL_SOLANA_USDC_MINT,
        requestedAmountAtomic: '100000000',
        outAmountAtomic: refusedQuote.output.amountAtomic,
        minimumOutAmountAtomic: refusedQuote.output.minimumAmountAtomic,
        outUsdc: refusedQuote.output.amountUsdc,
        minimumOutUsdc: refusedQuote.output.minimumAmountUsdc,
        priceImpactPctPoints: refusedQuote.priceImpact.valuePct,
        inUsdValue: refusedQuote.priceImpact.inUsdValue,
        fetchedAt: NOW_ISO,
      },
      now: NOW_ISO,
    })

    const refusedCheck = compareRecheckedDecision(
      { quote: prevQuote, decision: prevDecision },
      { quote: refusedQuote, decision: refusedDecision },
    )
    expect(refusedCheck.allowNavigation).toBe(false)

    const sameQuoteCheck = compareRecheckedDecision(
      { quote: prevQuote, decision: prevDecision },
      { quote: prevQuote, decision: prevDecision },
    )
    expect(sameQuoteCheck.allowNavigation).toBe(true)
  })
})
