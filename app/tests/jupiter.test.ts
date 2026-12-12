import { describe, expect, it, vi } from 'vitest'
import {
  handleJupiterRequest,
  JUPITER_SWAP_V2_ORDER_URL,
  toSellQuoteEvidence,
  type JupiterSellQuoteError,
  type JupiterSellQuoteSuccess,
} from '../../api/jupiter.ts'
import {
  CANONICAL_SOLANA_USDC_MINT,
  evaluateDecisionPolicy,
} from '../../api/_lib/decisionPolicy.ts'

const ACT_MINT = 'GJAFwWjJ3vnTsrQVabjBVK2TYB1YtRCQXRDfDgUnpump'
const FIXED_NOW = new Date('2026-12-09T19:00:00.000Z')

function makeSampleOrderResponse(overrides: Record<string, unknown> = {}) {
  return {
    swapType: 'aggregator',
    inputMint: ACT_MINT,
    outputMint: CANONICAL_SOLANA_USDC_MINT,
    inAmount: '100000000',
    outAmount: '1161136',
    otherAmountThreshold: '1155330',
    swapMode: 'ExactIn',
    slippageBps: 50,
    priceImpact: -0.45,
    priceImpactPct: '-0.0045',
    routePlan: [
      {
        percent: 100,
        bps: 10000,
        usdValue: 1.1609,
        swapInfo: {
          ammKey: 'B4PHSkL6CeZbxVqm1aUPQuVpc5ERFcaZj7u9dhtphmVX',
          label: 'Raydium',
          inputMint: ACT_MINT,
          outputMint: CANONICAL_SOLANA_USDC_MINT,
          inAmount: '100000000',
          outAmount: '1161136',
        },
      },
    ],
    feeMint: CANONICAL_SOLANA_USDC_MINT,
    feeBps: 10,
    transaction: null,
    taker: null,
    router: 'metis',
    requestId: '01a25c26-f973-72ee-9b70-eed14656d0f5',
    inUsdValue: 1.166,
    outUsdValue: 1.1609,
    totalTime: 49,
    ...overrides,
  }
}

describe('api/jupiter validation and method guards', () => {
  it('rejects non-GET methods with 405 and Allow: GET without calling upstream', async () => {
    const fetchSpy = vi.fn<typeof fetch>()
    const res = await handleJupiterRequest(
      new Request(`http://localhost/api/jupiter?inputMint=${ACT_MINT}&amount=1000000`, {
        method: 'POST',
      }),
      { fetchImpl: fetchSpy, now: () => FIXED_NOW },
    )
    expect(res.status).toBe(405)
    expect(res.headers.get('allow')).toBe('GET')
    expect(fetchSpy).not.toHaveBeenCalled()
    const body = (await res.json()) as { ok: boolean; code: string }
    expect(body.ok).toBe(false)
    expect(body.code).toBe('method_not_allowed')
  })

  it('rejects invalid inputMint, canonical USDC inputMint, invalid amount, invalid slippageBps, and forbidden execution params', async () => {
    const fetchSpy = vi.fn<typeof fetch>()
    const urls = [
      'http://localhost/api/jupiter?inputMint=bad-mint&amount=1000000',
      `http://localhost/api/jupiter?inputMint=${CANONICAL_SOLANA_USDC_MINT}&amount=1000000`,
      `http://localhost/api/jupiter?inputMint=${ACT_MINT}&amount=0`,
      `http://localhost/api/jupiter?inputMint=${ACT_MINT}&amount=1.5`,
      `http://localhost/api/jupiter?inputMint=${ACT_MINT}&amount=0100`,
      `http://localhost/api/jupiter?inputMint=${ACT_MINT}&amount=18446744073709551616`,
      `http://localhost/api/jupiter?inputMint=${ACT_MINT}&amount=1000000&slippageBps=10001`,
      `http://localhost/api/jupiter?inputMint=${ACT_MINT}&amount=1000000&taker=GkwFnmMDvn3HGMpJpWBg8tgJxr3NxNvg3AXxvXVPbRGJ`,
      `http://localhost/api/jupiter?inputMint=${ACT_MINT}&amount=1000000&outputMint=So11111111111111111111111111111111111111112`,
    ]

    for (const url of urls) {
      const res = await handleJupiterRequest(new Request(url), {
        fetchImpl: fetchSpy,
        now: () => FIXED_NOW,
      })
      expect(res.status).toBe(400)
      const body = (await res.json()) as { ok: boolean; status: string }
      expect(body.ok).toBe(false)
      expect(body.status).toBe('invalid_request')
    }
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(typeof toSellQuoteEvidence).toBe('function')
  })
})

describe('api/jupiter Swap v2 quote-only upstream integration', () => {
  it('queries fixed-origin Swap v2 /order without taker in keyless mode when JUPITER_API_KEY is absent or placeholder', async () => {
    const fetchSpy = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify(makeSampleOrderResponse()), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )
    const res = await handleJupiterRequest(
      new Request(`http://localhost/api/jupiter?inputMint=${ACT_MINT}&amount=100000000&slippageBps=50`),
      { fetchImpl: fetchSpy, env: { JUPITER_API_KEY: 'your_key_here' }, now: () => FIXED_NOW },
    )

    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const [upstreamUrl, init] = fetchSpy.mock.calls[0]!
    const parsedUrl = new URL(String(upstreamUrl))
    expect(`${parsedUrl.origin}${parsedUrl.pathname}`).toBe(JUPITER_SWAP_V2_ORDER_URL)
    expect(parsedUrl.searchParams.get('inputMint')).toBe(ACT_MINT)
    expect(parsedUrl.searchParams.get('outputMint')).toBe(CANONICAL_SOLANA_USDC_MINT)
    expect(parsedUrl.searchParams.get('amount')).toBe('100000000')
    expect(parsedUrl.searchParams.get('swapMode')).toBe('ExactIn')
    expect(parsedUrl.searchParams.get('slippageBps')).toBe('50')
    expect(parsedUrl.searchParams.has('taker')).toBe(false)
    expect(init?.redirect).toBe('error')
    const headers = new Headers(init?.headers)
    expect(headers.get('x-api-key')).toBeNull()

    const body = (await res.json()) as JupiterSellQuoteSuccess
    expect(body.ok).toBe(true)
    expect(body.status).toBe('quoted')
    expect(body.output).toEqual({
      amountAtomic: '1161136',
      amountUsdc: 1.161136,
      minimumAmountAtomic: '1155330',
      minimumAmountUsdc: 1.15533,
      decimals: 6,
      unit: 'USDC',
      atomicUnit: 'micro-USDC',
    })
    expect(body.priceImpact).toEqual({
      valuePct: -0.45,
      adverseImpactPct: 0.45,
      unit: 'percent_points',
      rawPriceImpactPctRatio: '-0.0045',
      inUsdValue: 1.166,
      outUsdValue: 1.1609,
    })
    expect(body.quoteOnly).toBe(true)
    expect(body.execution).toEqual({
      signingSupported: false,
      executeSupported: false,
      transactionReturned: false,
    })
    expect(body.source).toEqual({
      provider: 'jupiter',
      endpoint: JUPITER_SWAP_V2_ORDER_URL,
      authMode: 'keyless',
      requestId: '01a25c26-f973-72ee-9b70-eed14656d0f5',
    })
    expect(body.fetchedAt).toBe(FIXED_NOW.toISOString())
  })

  it('attaches x-api-key when JUPITER_API_KEY is configured and never leaks secrets on failure', async () => {
    const secret = 'jup-secret-token-xyz'
    const fetchSpy = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify(makeSampleOrderResponse()), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      )
      .mockRejectedValueOnce(new Error(`failed with ${secret}`))

    const okRes = await handleJupiterRequest(
      new Request(`http://localhost/api/jupiter?inputMint=${ACT_MINT}&amount=100000000`),
      { fetchImpl: fetchSpy, env: { JUPITER_API_KEY: secret }, now: () => FIXED_NOW },
    )
    expect(okRes.status).toBe(200)
    const okBody = (await okRes.json()) as JupiterSellQuoteSuccess
    expect(okBody.source.authMode).toBe('api_key')
    expect(new Headers(fetchSpy.mock.calls[0]?.[1]?.headers).get('x-api-key')).toBe(secret)
    expect(JSON.stringify(okBody)).not.toContain(secret)

    const errRes = await handleJupiterRequest(
      new Request(`http://localhost/api/jupiter?inputMint=${ACT_MINT}&amount=100000000`),
      { fetchImpl: fetchSpy, env: { JUPITER_API_KEY: secret }, now: () => FIXED_NOW },
    )
    expect(errRes.status).toBe(503)
    const errBody = (await errRes.json()) as JupiterSellQuoteError
    expect(errBody.status).toBe('unavailable')
    expect(JSON.stringify(errBody)).not.toContain(secret)
  })

  it('returns explicit 422 no_route on upstream no-route or empty routePlan', async () => {
    const fetchSpy = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'Could not find any route' }), {
          status: 400,
          headers: { 'content-type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(makeSampleOrderResponse({ routePlan: [], outAmount: '0' })), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      )

    const res1 = await handleJupiterRequest(
      new Request(`http://localhost/api/jupiter?inputMint=${ACT_MINT}&amount=100000000`),
      { fetchImpl: fetchSpy, now: () => FIXED_NOW },
    )
    expect(res1.status).toBe(422)
    const body1 = (await res1.json()) as JupiterSellQuoteError
    expect(body1.ok).toBe(false)
    expect(body1.status).toBe('no_route')

    const res2 = await handleJupiterRequest(
      new Request(`http://localhost/api/jupiter?inputMint=${ACT_MINT}&amount=100000000`),
      { fetchImpl: fetchSpy, now: () => FIXED_NOW },
    )
    expect(res2.status).toBe(422)
    const body2 = (await res2.json()) as JupiterSellQuoteError
    expect(body2.status).toBe('no_route')
  })

  it('fails closed on unexpected transaction payload, mismatched inAmount, 429 rate-limit, and oversized body', async () => {
    const fetchSpy = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify(makeSampleOrderResponse({ transaction: 'AQAAAA==' })), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(makeSampleOrderResponse({ inAmount: '999' })), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'Rate limit exceeded' }), {
          status: 429,
          headers: { 'content-type': 'application/json', 'retry-after': '5' },
        }),
      )
      .mockResolvedValueOnce(
        new Response('x'.repeat(2048), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      )

    const txRes = await handleJupiterRequest(
      new Request(`http://localhost/api/jupiter?inputMint=${ACT_MINT}&amount=100000000`),
      { fetchImpl: fetchSpy, now: () => FIXED_NOW },
    )
    expect(txRes.status).toBe(503)
    expect(((await txRes.json()) as JupiterSellQuoteError).code).toBe('transaction_not_allowed')

    const mismatchRes = await handleJupiterRequest(
      new Request(`http://localhost/api/jupiter?inputMint=${ACT_MINT}&amount=100000000`),
      { fetchImpl: fetchSpy, now: () => FIXED_NOW },
    )
    expect(mismatchRes.status).toBe(503)
    expect(((await mismatchRes.json()) as JupiterSellQuoteError).code).toBe('invalid_upstream_response')

    const rlRes = await handleJupiterRequest(
      new Request(`http://localhost/api/jupiter?inputMint=${ACT_MINT}&amount=100000000`),
      { fetchImpl: fetchSpy, now: () => FIXED_NOW },
    )
    expect(rlRes.status).toBe(503)
    expect(rlRes.headers.get('retry-after')).toBe('5')
    const rlBody = (await rlRes.json()) as JupiterSellQuoteError
    expect(rlBody.status).toBe('unavailable')
    expect(rlBody.code).toBe('rate_limited')
    expect(rlBody.retryAfterSec).toBe(5)

    const bigRes = await handleJupiterRequest(
      new Request(`http://localhost/api/jupiter?inputMint=${ACT_MINT}&amount=100000000`),
      { fetchImpl: fetchSpy, now: () => FIXED_NOW, maxBodyBytes: 512 },
    )
    expect(bigRes.status).toBe(503)
    expect(((await bigRes.json()) as JupiterSellQuoteError).code).toBe('response_too_large')
  })

  it('feeds parsed Jupiter quote into evaluateDecisionPolicy end-to-end', async () => {
    const fetchSpy = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify(makeSampleOrderResponse()), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )
    const res = await handleJupiterRequest(
      new Request(`http://localhost/api/jupiter?inputMint=${ACT_MINT}&amount=100000000&slippageBps=50`),
      { fetchImpl: fetchSpy, now: () => FIXED_NOW },
    )
    const quoteJson = (await res.json()) as JupiterSellQuoteSuccess
    const decision = evaluateDecisionPolicy({
      inputMint: ACT_MINT,
      requestedAmountAtomic: '100000000',
      now: FIXED_NOW,
      quote: toSellQuoteEvidence(quoteJson),
      liquidity: { status: 'available', totalTopPoolsReserveUsd: 250_000, largestPoolReserveUsd: 180_000 },
      holders: { status: 'available', top10SharePct: 24 },
      security: { mintAuthority: 'disabled', freezeAuthority: 'disabled', honeypot: 'disabled', transferFeeOrHookRisk: 'not_detected', poolAgeHours: 720 },
    })
    expect(decision.verdict).toBe('deep')
    expect(decision.handoff.authorized).toBe(true)
    expect(decision.handoff.externalUrl).toBe(`https://jup.ag/swap?sell=${ACT_MINT}&buy=${CANONICAL_SOLANA_USDC_MINT}`)
    expect(decision.handoff.quotedMinimumOutputAmountAtomic).toBe('1155330')
  })
})
it('quotes a USDC entry only with explicit buy intent', async () => {
  const fetchImpl = vi.fn(async () => Response.json(makeSampleOrderResponse({
    inputMint: CANONICAL_SOLANA_USDC_MINT, outputMint: ACT_MINT,
  })))
  const res = await handleJupiterRequest(new Request(`https://local/api/jupiter?side=buy&inputMint=${CANONICAL_SOLANA_USDC_MINT}&outputMint=${ACT_MINT}&amount=100000000`), { fetchImpl })
  expect(res.status).toBe(200)
  const data = await res.json()
  expect(data.output).toEqual({ amountAtomic: '1161136', minimumAmountAtomic: '1155330' })
  expect(data.outputMint).toBe(ACT_MINT)
  expect(data).not.toHaveProperty('transaction')
})
