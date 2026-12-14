import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CANONICAL_SOLANA_USDC_MINT } from '../../api/_lib/decisionPolicy.ts'
import type { JupiterSellQuoteSuccess } from '../../api/jupiter.ts'
import type { DecisionEvidence } from './decisionEvidence'
import { evaluateSoundingDecision } from './soundingDecision'
import { SoundingDecisionView, SoundingReading } from './SoundingReading'

const ACT_MINT = 'GJAFwWjJ3vnTsrQVabjBVK2TYB1YtRCQXRDfDgUnpump'
const NOW_ISO = '2026-12-09T19:00:00.000Z'
const FRESH_ISO = '2026-12-09T18:59:45.000Z'

function makeEvidence(overrides: Partial<DecisionEvidence['legs']> = {}): DecisionEvidence {
  return {
    mint: ACT_MINT,
    checkedAt: NOW_ISO,
    identity: {
      mint: ACT_MINT,
      coinId: 'act-i-the-ai-prophecy',
      symbol: 'ACT',
      name: 'Act I The AI Prophecy',
      decimals: 6,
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
          decimals: 6,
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
          holdersCount: 29000,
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
          decimals: 6,
          priceUsd: 0.012,
          marketCapUsd: 11_000_000,
          fdvUsd: 11_000_000,
          circulatingSupply: 900_000_000,
          totalSupply: 950_000_000,
          volume24hUsd: 1_200_000,
          priceChange24hPct: 4.5,
          priceChange7dPct: -3.2,
          updatedAt: NOW_ISO,
        },
      },
      ohlcv7d: {
        status: 'ready',
        dataSource: 'pro',
        endpoint: '/ohlcv/day',
        checkedAt: NOW_ISO,
        data: {
          candles: [
            { timestampSec: 1796688000, timestampIso: '2026-12-03T00:00:00.000Z', open: 0.01, high: 0.015, low: 0.009, close: 0.012, volumeUsd: 500_000 },
          ],
          candleCount: 1,
          periodStartIso: '2026-12-03T00:00:00.000Z',
          periodEndIso: '2026-12-09T00:00:00.000Z',
          periodReturnPct: 20,
          highUsd: 0.015,
          lowUsd: 0.009,
          totalVolumeUsd: 500_000,
          latestCloseUsd: 0.012,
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
          { address: 'Pool2222222222222222222222222222222222222222', name: 'ACT / USDC', reserve: null, createdAt: null },
        ],
      },
      topHolders: {
        status: 'ready',
        dataSource: 'pro',
        endpoint: '/top_holders',
        checkedAt: NOW_ISO,
        data: { count: 10, share: 36.1, updatedAt: NOW_ISO },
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
    requestedAmountAtomic: '1000000000',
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
    upstreamTotalTimeMs: 42,
    ...overrides,
  }
}

describe('SoundingReading and SoundingDecisionView', () => {
  it('withholds the verdict when no screening evidence is usable', () => {
    const evidence = makeEvidence()
    for (const leg of Object.values(evidence.legs)) Object.assign(leg, { status: 'unavailable', data: null, error: 'Offline' })
    const html = renderToStaticMarkup(<SoundingDecisionView
      mint={ACT_MINT} symbol="ACT" evidence={evidence} loading={false} retryingLegs={{}}
      amountInput="" inputError={null} quote={null} quoteMatchesInput={false} quoteLoading={false}
      quoteError={null} rateLimitMessage={null} decision={null}
      recheckState={{ status: 'idle', message: null, externalUrl: null }}
      onAmountChange={() => {}} onFetchQuote={() => {}} onRetryLeg={() => {}}
      onRefreshAll={() => {}} onCheckAndOpen={() => {}} onResetRecheck={() => {}}
    />)
    expect(html).toContain('Token evidence unavailable')
    expect(html).not.toContain('sr-verdict-badge')
    expect(html).not.toContain('quote is verified')
    expect(html).not.toContain('Get exit quote')
  })

  it.each([false, true])('separates token screening from an unrequested quote (flagged=%s)', (flagged) => {
    const evidence = makeEvidence()
    evidence.legs.tokenInfo.data!.isHoneypot = flagged
    const html = renderToStaticMarkup(<SoundingDecisionView
      mint={ACT_MINT} symbol="ACT" evidence={evidence} loading={false} retryingLegs={{}}
      amountInput="" inputError={null} quote={null} quoteMatchesInput={false} quoteLoading={false}
      quoteError={null} rateLimitMessage={null} decision={null}
      recheckState={{ status: 'idle', message: null, externalUrl: null }}
      onAmountChange={() => {}} onFetchQuote={() => {}} onRetryLeg={() => {}}
      onRefreshAll={() => {}} onCheckAndOpen={() => {}} onResetRecheck={() => {}}
    />)
    expect(html).toContain('Buying')
    expect(html).toContain('Selling')
    expect(html).toContain('Token Sounding')
    expect(html).toMatch(flagged ? /<\/h3><p class="sr-verdict-stamp"[^>]*>.*?Refuse.*?Honeypot flagged/ : /<\/h3><p class="sr-verdict-stamp"[^>]*>.*?Thin/)
    expect(html).toContain(flagged ? 'Refuse' : 'Thin')
    expect(html).toContain('<details class="sr-cautions"><summary>How is this determined?</summary>')
    expect(html).toContain('https://github.com/ShalyX/sounding#how-sounding-classifies-tokens')
    if (flagged) expect(html).toContain('Jupiter handoff blocked')
    expect(html).not.toContain('aria-pressed="true"')
    expect(html).not.toContain('No Jupiter sell quote was provided')
    expect(html).not.toContain('positive SPL integer')
    expect(html).not.toContain('Sell amount')
  })

  it('renders the renamed Sounding decision toggle button without debug jargon', () => {
    const html = renderToStaticMarkup(<SoundingReading mint={ACT_MINT} symbol="ACT" />)
    expect(html).toContain('Sounding decision')
    expect(html).not.toContain('Read pool &amp; holder evidence')
    expect(html).not.toContain('SAFE')
  })

  it.each([1, 2, 7])('labels %i daily candles and the quote action honestly', (count) => {
    const evidence = makeEvidence()
    const history = evidence.legs.ohlcv7d.data!
    history.candles = Array.from({ length: count }, (_, i) => ({ ...history.candles[0], timestampSec: history.candles[0].timestampSec + i * 86400 }))
    const expired = count === 2
    const quote = makeQuote()
    const decision = evaluateSoundingDecision({
      evidence,
      requestedAmountAtomic: '1000000000',
      quote: {
        status: 'quoted',
        inputMint: ACT_MINT,
        outputMint: CANONICAL_SOLANA_USDC_MINT,
        requestedAmountAtomic: '1000000000',
        outAmountAtomic: quote.output.amountAtomic,
        minimumOutAmountAtomic: quote.output.minimumAmountAtomic,
        outUsdc: quote.output.amountUsdc,
        minimumOutUsdc: quote.output.minimumAmountUsdc,
        priceImpactPctPoints: quote.priceImpact.valuePct,
        inUsdValue: quote.priceImpact.inUsdValue,
        fetchedAt: FRESH_ISO,
      },
      now: expired ? '2026-12-09T19:00:46.000Z' : NOW_ISO,
    })

    const html = renderToStaticMarkup(
      <SoundingDecisionView
        mint={ACT_MINT}
        symbol="ACT"
        evidence={evidence}
        loading={false}
        retryingLegs={{}}
        amountInput="1000"
        inputError={null}
        quote={quote}
        quoteMatchesInput={true}
        quoteLoading={false}
        quoteError={null}
        rateLimitMessage={null}
        decision={decision}
        recheckState={{ status: 'idle', message: null, externalUrl: null }}
        onAmountChange={() => {}}
        onFetchQuote={() => {}}
        onRetryLeg={() => {}}
        onRefreshAll={() => {}}
        onCheckAndOpen={() => {}}
        onResetRecheck={() => {}}
      />,
    )

    expect(html).toContain('Thin')
    expect(html).toContain(expired ? '>Refresh quote<' : '>Get exit quote<')
    expect(html.includes('Check &amp; open Jupiter')).toBe(!expired)
    expect(html).toContain(count < 7 ? `${count}d available price history` : 'Seven-day price history')
    expect(html).toContain(`<dt>${count}d volume</dt>`)
    expect(html.includes('Partial history')).toBe(count < 7)
    expect(html.includes('class="sr-sparkline"')).toBe(count >= 2)
    expect(html.includes('7d change')).toBe(count === 7)
    expect(html).toContain('aria-label="Copy ticket link"')
    expect(html).toContain('href="https://coingecko.com/en/api"')
    expect(html).toContain('Data provided by CoinGecko')
    expect(html).toContain('12.5 USDC')
    expect(html).toContain('12.375 USDC')
    expect(html).toContain('1 pool missing reserve')
    expect(html).toContain('10 eligible accounts')
    expect(html).toContain('Sounding never accesses keys or moves funds')
    expect(html).not.toContain('dataSource')
    expect(html).not.toContain('/onchain/networks')
  })

  it('renders NO Jupiter external link on Refuse (e.g. honeypot flagged) and lists blocking reasons', () => {
    const evidence = makeEvidence()
    evidence.legs.tokenInfo.data!.isHoneypot = true
    const quote = makeQuote()
    const decision = evaluateSoundingDecision({
      evidence,
      requestedAmountAtomic: '1000000000',
      quote: {
        status: 'quoted',
        inputMint: ACT_MINT,
        outputMint: CANONICAL_SOLANA_USDC_MINT,
        requestedAmountAtomic: '1000000000',
        outAmountAtomic: quote.output.amountAtomic,
        minimumOutAmountAtomic: quote.output.minimumAmountAtomic,
        outUsdc: quote.output.amountUsdc,
        minimumOutUsdc: quote.output.minimumAmountUsdc,
        priceImpactPctPoints: quote.priceImpact.valuePct,
        inUsdValue: quote.priceImpact.inUsdValue,
        fetchedAt: FRESH_ISO,
      },
      now: NOW_ISO,
    })

    const html = renderToStaticMarkup(
      <SoundingDecisionView
        mint={ACT_MINT}
        symbol="ACT"
        evidence={evidence}
        loading={false}
        retryingLegs={{}}
        amountInput="1000"
        inputError={null}
        quote={quote}
        quoteMatchesInput={true}
        quoteLoading={false}
        quoteError={null}
        rateLimitMessage={null}
        decision={decision}
        recheckState={{ status: 'idle', message: null, externalUrl: null }}
        onAmountChange={() => {}}
        onFetchQuote={() => {}}
        onRetryLeg={() => {}}
        onRefreshAll={() => {}}
        onCheckAndOpen={() => {}}
        onResetRecheck={() => {}}
      />,
    )

    expect(html).toContain('Refuse')
    expect(html).toContain('Jupiter handoff blocked')
    expect(html).toContain('honeypot')
    expect(html).not.toContain('https://jup.ag/swap')
    expect(html).not.toContain('Check &amp; open Jupiter')
    expect(html).not.toContain('Confirm &amp; open Jupiter')
  })

  it('renders re-review state with Confirm & open Jupiter link that never binds amount or slippage', () => {
    const evidence = makeEvidence()
    const quote = makeQuote()
    const decision = evaluateSoundingDecision({
      evidence,
      requestedAmountAtomic: '1000000000',
      quote: {
        status: 'quoted',
        inputMint: ACT_MINT,
        outputMint: CANONICAL_SOLANA_USDC_MINT,
        requestedAmountAtomic: '1000000000',
        outAmountAtomic: quote.output.amountAtomic,
        minimumOutAmountAtomic: quote.output.minimumAmountAtomic,
        outUsdc: quote.output.amountUsdc,
        minimumOutUsdc: quote.output.minimumAmountUsdc,
        priceImpactPctPoints: quote.priceImpact.valuePct,
        inUsdValue: quote.priceImpact.inUsdValue,
        fetchedAt: FRESH_ISO,
      },
      now: NOW_ISO,
    })

    const html = renderToStaticMarkup(
      <SoundingDecisionView
        mint={ACT_MINT}
        symbol="ACT"
        evidence={evidence}
        loading={false}
        retryingLegs={{}}
        amountInput="1000"
        inputError={null}
        quote={quote}
        quoteMatchesInput={true}
        quoteLoading={false}
        quoteError={null}
        rateLimitMessage={null}
        decision={decision}
        recheckState={{
          status: 'requires_re_review',
          message: 'Expected USDC output dropped by 12.00%.',
          externalUrl: `https://jup.ag/swap?sell=${ACT_MINT}&buy=${CANONICAL_SOLANA_USDC_MINT}`,
        }}
        onAmountChange={() => {}}
        onFetchQuote={() => {}}
        onRetryLeg={() => {}}
        onRefreshAll={() => {}}
        onCheckAndOpen={() => {}}
        onResetRecheck={() => {}}
      />,
    )

    expect(html).toContain('Quote changed on recheck')
    expect(html).toContain('Expected USDC output dropped by 12.00%.')
    expect(html).toContain('Confirm &amp; open Jupiter')
    expect(html).toContain(`https://jup.ag/swap?sell=${ACT_MINT}&amp;buy=${CANONICAL_SOLANA_USDC_MINT}`)
    expect(html).not.toContain('amount=')
    expect(html).not.toContain('slippage')
  })

  it('preserves loaded evidence and renders per-leg Retry when another CoinGecko leg fails', () => {
    const evidence = makeEvidence({
      topHolders: {
        status: 'rate_limited',
        data: null,
        dataSource: null,
        endpoint: '/top_holders',
        checkedAt: NOW_ISO,
        error: 'Rate limited by CoinGecko.',
        httpStatus: 429,
        retryAfterSec: 10,
      },
    })
    const decision = evaluateSoundingDecision({
      evidence,
      quote: null,
      now: NOW_ISO,
    })

    const html = renderToStaticMarkup(
      <SoundingDecisionView
        mint={ACT_MINT}
        symbol="ACT"
        evidence={evidence}
        loading={false}
        retryingLegs={{}}
        amountInput=""
        inputError={null}
        quote={null}
        quoteMatchesInput={false}
        quoteLoading={false}
        quoteError={null}
        rateLimitMessage={null}
        decision={decision}
        recheckState={{ status: 'idle', message: null, externalUrl: null }}
        onAmountChange={() => {}}
        onFetchQuote={() => {}}
        onRetryLeg={() => {}}
        onRefreshAll={() => {}}
        onCheckAndOpen={() => {}}
        onResetRecheck={() => {}}
      />,
    )

    expect(html).toContain('ACT / SOL')
    expect(html).toContain('Rate limited by CoinGecko.')
    expect(html).toContain('Retry')
  })
})
