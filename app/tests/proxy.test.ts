import http from 'node:http'
import { describe, expect, it, vi } from 'vitest'
import { handleCoingeckoRequest } from '../../api/coingecko/[...path].ts'
import { createCoingeckoMiddleware } from '../viteCoingeckoMiddleware.ts'

describe('coingecko constrained proxy handler', () => {
  it('rejects endpoints outside the watchboard allowlist without calling upstream', async () => {
    const fetchSpy = vi.fn<typeof fetch>()
    const response = await handleCoingeckoRequest(
      new Request('http://localhost/api/coingecko/coins/markets?vs_currency=usd'),
      { fetchImpl: fetchSpy, env: { COINGECKO_API_KEY: 'secret-pro-key' } },
    )

    expect(response.status).toBe(403)
    expect(fetchSpy).not.toHaveBeenCalled()
    const body = (await response.json()) as { code?: string; error?: string }
    expect(body.code).toBe('endpoint_not_allowed')
    expect(JSON.stringify(body)).not.toContain('secret-pro-key')
  })

  it('routes Pro keys to pro-api.coingecko.com and never leaks secrets', async () => {
    const fetchSpy = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ gecko_says: '(V3) To the Moon!' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )
    const response = await handleCoingeckoRequest(new Request('http://localhost/api/coingecko/ping'), {
      fetchImpl: fetchSpy,
      env: { COINGECKO_API_KEY: 'secret-pro-key' },
    })

    expect(response.status).toBe(200)
    expect(response.headers.get('x-sounding-data-source')).toBe('pro')
    const [upstreamUrl, init] = fetchSpy.mock.calls[0]!
    expect(String(upstreamUrl)).toBe('https://pro-api.coingecko.com/api/v3/ping')
    const headers = new Headers(init?.headers)
    expect(headers.get('x-cg-pro-api-key')).toBe('secret-pro-key')
  })

  it('uses public api.coingecko.com without key headers when no key or placeholder is set', async () => {
    const fetchSpy = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ gecko_says: '(V3) To the Moon!' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )
    const response = await handleCoingeckoRequest(new Request('http://localhost/api/coingecko/ping'), {
      fetchImpl: fetchSpy,
      env: { COINGECKO_API_KEY: 'your_key_here' },
    })

    expect(response.status).toBe(200)
    expect(response.headers.get('x-sounding-data-source')).toBe('public')
    const [upstreamUrl, init] = fetchSpy.mock.calls[0]!
    expect(String(upstreamUrl)).toBe('https://api.coingecko.com/api/v3/ping')
    const headers = new Headers(init?.headers)
    expect(headers.get('x-cg-pro-api-key')).toBeNull()
    expect(headers.get('x-cg-demo-api-key')).toBeNull()
  })

  it('rejects invalid Solana mints and unallowlisted query parameters with 400', async () => {
    const fetchSpy = vi.fn<typeof fetch>()
    const badMint = await handleCoingeckoRequest(
      new Request('http://localhost/api/coingecko/coins/solana/contract/not-a-mint'),
      { fetchImpl: fetchSpy, env: {} },
    )
    expect(badMint.status).toBe(400)

    const badQuery = await handleCoingeckoRequest(
      new Request(
        'http://localhost/api/coingecko/simple/token_price/solana?contract_addresses=GJAFwWjJ3vnTsrQVabjBVK2TYB1YtRCQXRDfDgUnpump&vs_currencies=eur',
      ),
      { fetchImpl: fetchSpy, env: {} },
    )
    expect(badQuery.status).toBe(400)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('allows constrained simple/token_price/solana with no-store cache-control for live refresh', async () => {
    const mint = 'GJAFwWjJ3vnTsrQVabjBVK2TYB1YtRCQXRDfDgUnpump'
    const fetchSpy = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ [mint]: { usd: 0.012 } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )
    const response = await handleCoingeckoRequest(
      new Request(
        `http://localhost/api/coingecko/simple/token_price/solana?contract_addresses=${mint}&vs_currencies=usd&include_last_updated_at=true`,
      ),
      { fetchImpl: fetchSpy, env: {} },
    )

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
  })

  it('allows constrained simple/price with valid coin ids and no-store cache-control, rejecting bad ids', async () => {
    const fetchSpy = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ 'kled-ai': { usd: 0.013 } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )
    const okRes = await handleCoingeckoRequest(
      new Request(
        'http://localhost/api/coingecko/simple/price?ids=act-i-the-ai-prophecy,unitas,kled-ai&vs_currencies=usd&include_24hr_change=true&include_last_updated_at=true',
      ),
      { fetchImpl: fetchSpy, env: {} },
    )
    expect(okRes.status).toBe(200)
    expect(okRes.headers.get('cache-control')).toBe('no-store')

    const badRes = await handleCoingeckoRequest(
      new Request('http://localhost/api/coingecko/simple/price?ids=../evil&vs_currencies=usd'),
      { fetchImpl: fetchSpy, env: {} },
    )
    expect(badRes.status).toBe(400)
  })

  it('adapts Node HTTP requests in Vite dev/preview middleware for GET and rejects POST with 405', async () => {
    const fetchSpy = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ gecko_says: '(V3) To the Moon!' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )
    const middleware = createCoingeckoMiddleware({ fetchImpl: fetchSpy, env: {} })
    const server = http.createServer((req, res) => {
      middleware(req, res, () => {
        res.statusCode = 404
        res.end('not handled')
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const addr = server.address() as { port: number }
    try {
      const okRes = await fetch(`http://127.0.0.1:${addr.port}/api/coingecko/ping`)
      expect(okRes.status).toBe(200)
      expect(okRes.headers.get('x-sounding-data-source')).toBe('public')
      expect(await okRes.json()).toEqual({ gecko_says: '(V3) To the Moon!' })

      const postRes = await fetch(`http://127.0.0.1:${addr.port}/api/coingecko/ping`, { method: 'POST' })
      expect(postRes.status).toBe(405)

      const passRes = await fetch(`http://127.0.0.1:${addr.port}/other`)
      expect(passRes.status).toBe(404)
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })
})
