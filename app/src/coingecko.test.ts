import { describe, expect, it, vi } from 'vitest'
import { CoingeckoProxyError, createCoingeckoClient } from './coingecko'

describe('coingecko client error paths', () => {
  it('throws a typed proxy_unreachable error without falling back to mock data when the proxy fails', async () => {
    const failingFetch = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch'))
    const client = createCoingeckoClient({
      baseUrl: '/api/coingecko',
      fetchImpl: failingFetch,
    })

    await expect(client.ping()).rejects.toMatchObject({
      name: 'CoingeckoProxyError',
      kind: 'proxy_unreachable',
      endpoint: '/api/coingecko/ping',
    })

    try {
      await client.fetchSolanaToken('So11111111111111111111111111111111111111112')
      expect.unreachable('Expected proxy error to be thrown')
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(CoingeckoProxyError)
      const proxyError = error as CoingeckoProxyError
      expect(proxyError.kind).toBe('proxy_unreachable')
      expect(proxyError.userMessage).toMatch(/unreachable|not available/i)
    }
  })

  it('treats HTML dev-server fallbacks as proxy_unreachable rather than invalid data', async () => {
    const htmlFallbackFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response('<!doctype html><html><body>SPA</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      }),
    )
    const client = createCoingeckoClient({
      baseUrl: '/api/coingecko',
      fetchImpl: htmlFallbackFetch,
    })

    await expect(client.searchTokens('solana')).rejects.toMatchObject({
      kind: 'proxy_unreachable',
    })
  })

  it('surfaces tier-gated 401/403 responses as not_available', async () => {
    const unauthorizedFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      }),
    )
    const client = createCoingeckoClient({
      baseUrl: '/api/coingecko',
      fetchImpl: unauthorizedFetch,
    })

    await expect(client.fetchSolanaOnchainInfo('SomeMint111')).rejects.toMatchObject({
      kind: 'not_available',
      status: 401,
    })
  })

  it('resolves a Solana mint contract lookup into typed token metadata and real USD price or null', async () => {
    const mint = 'GJAFwWjJ3vnTsrQVabjBVK2TYB1YtRCQXRDfDgUnpump'
    const okFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: 'act-i-the-ai-prophecy',
          symbol: 'act',
          name: 'Act I The AI Prophecy',
          last_updated: '2026-12-09T01:00:00.000Z',
          market_data: {
            current_price: { usd: 0.0117 },
            price_change_percentage_24h: 4.5,
          },
        }),
        {
          status: 200,
          headers: {
            'content-type': 'application/json',
            'x-sounding-data-source': 'public',
          },
        },
      ),
    )
    const client = createCoingeckoClient({ baseUrl: '/api/coingecko', fetchImpl: okFetch })
    const resolved = await client.resolveSolanaMint(mint)

    expect(resolved).toEqual({
      mint,
      coinId: 'act-i-the-ai-prophecy',
      symbol: 'ACT',
      name: 'Act I The AI Prophecy',
      priceUsd: 0.0117,
      change24hPct: 4.5,
      updatedAt: '2026-12-09T01:00:00.000Z',
      dataSource: 'public',
      sourceUrl: 'https://www.coingecko.com/en/coins/act-i-the-ai-prophecy',
    })
  })

  it('fetches batch Solana prices via simple/token_price/solana and leaves missing mints as null', async () => {
    const mintA = 'GJAFwWjJ3vnTsrQVabjBVK2TYB1YtRCQXRDfDgUnpump'
    const mintB = '1zJX5gRnjLgmTpq5sVwkq69mNDQkCemqoasyjaPW6jm'
    const batchFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          [mintA]: {
            usd: 0.012,
            usd_24h_change: 5.2,
            last_updated_at: 1733706000,
          },
        }),
        {
          status: 200,
          headers: {
            'content-type': 'application/json',
            'x-sounding-data-source': 'public',
          },
        },
      ),
    )
    const client = createCoingeckoClient({ baseUrl: '/api/coingecko', fetchImpl: batchFetch })
    const result = await client.fetchSolanaPrices([mintA, mintB])

    expect(result.dataSource).toBe('public')
    expect(result.quotes[mintA]).toEqual({
      priceUsd: 0.012,
      change24hPct: 5.2,
      updatedAt: '2024-12-09T01:00:00.000Z',
    })
    expect(result.quotes[mintB]).toEqual({
      priceUsd: null,
      change24hPct: null,
      updatedAt: null,
    })
  })

  it('fetches batch USD quotes by CoinGecko coin IDs via simple/price', async () => {
    const batchFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          'act-i-the-ai-prophecy': {
            usd: 0.0117,
            usd_24h_change: 16.8,
            last_updated_at: 1733706000,
          },
        }),
        {
          status: 200,
          headers: {
            'content-type': 'application/json',
            'x-sounding-data-source': 'public',
          },
        },
      ),
    )
    const client = createCoingeckoClient({ baseUrl: '/api/coingecko', fetchImpl: batchFetch })
    const result = await client.fetchCoinPrices(['act-i-the-ai-prophecy', 'kled-ai'])

    expect(result.dataSource).toBe('public')
    expect(result.quotes['act-i-the-ai-prophecy']).toEqual({
      priceUsd: 0.0117,
      change24hPct: 16.8,
      updatedAt: '2024-12-09T01:00:00.000Z',
    })
    expect(result.quotes['kled-ai']).toEqual({
      priceUsd: null,
      change24hPct: null,
      updatedAt: null,
    })
  })

  it('reports 404 mint lookup clearly as not_available with a not-found message', async () => {
    const notFoundFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ error: 'coin not found' }), {
        status: 404,
        headers: { 'content-type': 'application/json' },
      }),
    )
    const client = createCoingeckoClient({ baseUrl: '/api/coingecko', fetchImpl: notFoundFetch })
    await expect(
      client.resolveSolanaMint('11111111111111111111111111111111'),
    ).rejects.toMatchObject({
      kind: 'not_available',
      status: 404,
      userMessage: 'CoinGecko doesn’t have this mint indexed yet. Try again shortly.',
    })
  })
})
