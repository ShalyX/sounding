import http from 'node:http'
import { describe, expect, it, vi } from 'vitest'
import { CANONICAL_SOLANA_USDC_MINT } from '../../api/_lib/decisionPolicy.ts'
import { createJupiterMiddleware } from '../viteJupiterMiddleware.ts'

const ACT_MINT = 'GJAFwWjJ3vnTsrQVabjBVK2TYB1YtRCQXRDfDgUnpump'
const FIXED_NOW = new Date('2026-12-09T19:00:00.000Z')

describe('vite jupiter middleware', () => {
  it('adapts Node HTTP GET /api/jupiter requests, preserves headers/status, rejects POST 405, and passes other paths through', async () => {
    const fetchSpy = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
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
          routePlan: [{ percent: 100, bps: 10000, swapInfo: { label: 'Raydium' } }],
          transaction: null,
          router: 'metis',
          requestId: 'req-1',
          inUsdValue: 1.166,
          outUsdValue: 1.1609,
          totalTime: 49,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    )
    const middleware = createJupiterMiddleware({ fetchImpl: fetchSpy, env: {}, now: () => FIXED_NOW })
    const server = http.createServer((req, res) => {
      middleware(req, res, () => {
        res.statusCode = 404
        res.end('not handled')
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const addr = server.address() as { port: number }
    try {
      const okRes = await fetch(
        `http://127.0.0.1:${addr.port}/api/jupiter?inputMint=${ACT_MINT}&amount=100000000`,
      )
      expect(okRes.status).toBe(200)
      expect(okRes.headers.get('cache-control')).toBe('no-store')
      const okBody = (await okRes.json()) as { ok: boolean; status: string; output: { amountAtomic: string } }
      expect(okBody.ok).toBe(true)
      expect(okBody.status).toBe('quoted')
      expect(okBody.output.amountAtomic).toBe('1161136')

      const postRes = await fetch(
        `http://127.0.0.1:${addr.port}/api/jupiter?inputMint=${ACT_MINT}&amount=100000000`,
        { method: 'POST' },
      )
      expect(postRes.status).toBe(405)
      expect(postRes.headers.get('allow')).toBe('GET')

      const passRes = await fetch(`http://127.0.0.1:${addr.port}/api/jupiter-other`)
      expect(passRes.status).toBe(404)
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })
})
