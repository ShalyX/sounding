import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { handleCoingeckoRequest } from '../../api/coingecko/[...path]'

const mint = 'GJAFwWjJ3vnTsrQVabjBVK2TYB1YtRCQXRDfDgUnpump'
const unitasMint = '7Zhxshgt7Ft6pHFYMrHE1epWdWre7sJ1Af1GhEUnitas'
const basePath = `/api/coingecko/onchain/networks/solana/tokens/${mint}`

function readEnvLocal(): Record<string, string> {
  const envPath = path.resolve(process.cwd(), '../.env.local')
  const out: Record<string, string> = {}
  if (!fs.existsSync(envPath)) return out
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
    if (match?.[1]) {
      out[match[1]] = (match[2] ?? '').replace(/^['"]|['"]$/g, '')
    }
  }
  return out
}

describe('decision evidence proxy routes', () => {
  it('allows tightly scoped Solana token info with no query parameters', async () => {
    const fetchUpstream = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ data: { attributes: { address: mint } } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )
    const options = { fetchImpl: fetchUpstream, env: { COINGECKO_API_KEY: 'test-analyst-key' } }

    const okRes = await handleCoingeckoRequest(new Request(`https://example.test${basePath}/info`), options)
    expect(okRes.status).toBe(200)
    expect(okRes.headers.get('x-sounding-data-source')).toBe('pro')
    expect(String(fetchUpstream.mock.calls[0]?.[0])).toBe(
      `https://pro-api.coingecko.com/api/v3/onchain/networks/solana/tokens/${mint}/info`,
    )

    const badQuery = await handleCoingeckoRequest(
      new Request(`https://example.test${basePath}/info?include=top_pools`),
      options,
    )
    expect(badQuery.status).toBe(400)
    expect(await badQuery.json()).toMatchObject({ code: 'invalid_query' })
    expect(fetchUpstream).toHaveBeenCalledTimes(1)
  })

  it('allows tightly scoped 7-day daily USD OHLCV and rejects other parameters or timeframes', async () => {
    const fetchUpstream = vi.fn<typeof fetch>().mockImplementation(async () =>
      new Response(JSON.stringify({ data: { attributes: { ohlcv_list: [] } } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )
    const options = { fetchImpl: fetchUpstream, env: { COINGECKO_API_KEY: 'test-analyst-key' } }

    const defaultRes = await handleCoingeckoRequest(
      new Request(`https://example.test${basePath}/ohlcv/day`),
      options,
    )
    expect(defaultRes.status).toBe(200)
    const defaultUpstreamUrl = new URL(String(fetchUpstream.mock.calls[0]?.[0]))
    expect(defaultUpstreamUrl.pathname).toBe(`/api/v3/onchain/networks/solana/tokens/${mint}/ohlcv/day`)
    expect(defaultUpstreamUrl.searchParams.get('aggregate')).toBe('1')
    expect(defaultUpstreamUrl.searchParams.get('limit')).toBe('7')
    expect(defaultUpstreamUrl.searchParams.get('currency')).toBe('usd')

    const explicitRes = await handleCoingeckoRequest(
      new Request(`https://example.test${basePath}/ohlcv/day?aggregate=1&limit=7&currency=usd`),
      options,
    )
    expect(explicitRes.status).toBe(200)
    expect(fetchUpstream).toHaveBeenCalledTimes(2)

    for (const badSuffix of [
      '/ohlcv/day?limit=30',
      '/ohlcv/day?aggregate=4',
      '/ohlcv/day?currency=token',
      '/ohlcv/day?before_timestamp=1796774400',
      '/ohlcv/day?unknown=1',
    ]) {
      const res = await handleCoingeckoRequest(new Request(`https://example.test${basePath}${badSuffix}`), options)
      expect(res.status).toBe(400)
      expect(await res.json()).toMatchObject({ code: 'invalid_query' })
    }

    for (const disallowedTimeframe of ['/ohlcv/hour', '/ohlcv/minute', '/ohlcv/second']) {
      const res = await handleCoingeckoRequest(
        new Request(`https://example.test${basePath}${disallowedTimeframe}`),
        options,
      )
      expect(res.status).toBe(403)
      expect(await res.json()).toMatchObject({ code: 'endpoint_not_allowed' })
    }

    expect(fetchUpstream).toHaveBeenCalledTimes(2)
  })

  it('rejects invalid Solana mints on info and ohlcv/day with 400 without calling upstream', async () => {
    const fetchUpstream = vi.fn<typeof fetch>()
    const options = { fetchImpl: fetchUpstream, env: { COINGECKO_API_KEY: 'test-analyst-key' } }

    for (const suffix of ['info', 'ohlcv/day']) {
      const res = await handleCoingeckoRequest(
        new Request(`https://example.test/api/coingecko/onchain/networks/solana/tokens/not-a-mint/${suffix}`),
        options,
      )
      expect(res.status).toBe(400)
      expect(await res.json()).toMatchObject({ code: 'invalid_mint' })
    }
    expect(fetchUpstream).not.toHaveBeenCalled()
  })
})

describe.runIf(process.env.SOUNDING_LIVE_ANALYST_TEST === '1')('live Analyst verification', () => {
  it('proxies live Analyst token info, 7-day OHLCV, contract market_data, pools, and top holders for ACT and Unitas', async () => {
    const env = readEnvLocal()
    expect(Boolean(env.COINGECKO_API_KEY && env.COINGECKO_API_KEY !== 'your_key_here')).toBe(true)

    const get = (subpath: string) =>
      handleCoingeckoRequest(new Request(`https://sounding.local/api/coingecko/${subpath}`), { env })

    const [actInfoRes, actOhlcvRes, actContractRes, actPoolsRes, actHoldersRes] = await Promise.all([
      get(`onchain/networks/solana/tokens/${mint}/info`),
      get(`onchain/networks/solana/tokens/${mint}/ohlcv/day?aggregate=1&limit=7&currency=usd`),
      get(`coins/solana/contract/${mint}?localization=false&tickers=false&market_data=true&community_data=false&developer_data=false`),
      get(`onchain/networks/solana/tokens/${mint}/pools`),
      get(`onchain/networks/solana/tokens/${mint}/top_holders?holders=10`),
    ])

    for (const res of [actInfoRes, actOhlcvRes, actContractRes, actPoolsRes, actHoldersRes]) {
      expect(res.status).toBe(200)
      expect(res.headers.get('x-sounding-data-source')).toBe('pro')
    }

    const actInfo = (await actInfoRes.json()) as { data?: { attributes?: Record<string, unknown> } }
    expect(actInfo.data?.attributes?.mint_authority).toBe('no')
    expect(actInfo.data?.attributes?.freeze_authority).toBe('no')
    expect(actInfo.data?.attributes?.is_honeypot).toBe('unknown')

    const actOhlcv = (await actOhlcvRes.json()) as { data?: { attributes?: { ohlcv_list?: unknown[] } } }
    expect((actOhlcv.data?.attributes?.ohlcv_list ?? []).length).toBeGreaterThan(0)

    const actContract = (await actContractRes.json()) as {
      symbol?: string
      market_data?: { market_cap?: { usd?: number } }
    }
    expect(actContract.symbol?.toUpperCase()).toBe('ACT')
    expect(actContract.market_data?.market_cap?.usd).toBeGreaterThan(0)

    const [unitasInfoRes, unitasOhlcvRes, unitasContractRes] = await Promise.all([
      get(`onchain/networks/solana/tokens/${unitasMint}/info`),
      get(`onchain/networks/solana/tokens/${unitasMint}/ohlcv/day`),
      get(`coins/solana/contract/${unitasMint}?localization=false&tickers=false&market_data=true&community_data=false&developer_data=false`),
    ])
    expect(unitasInfoRes.status).toBe(200)
    expect(unitasOhlcvRes.status).toBe(404)
    expect(unitasContractRes.status).toBe(200)
    const unitasInfo = (await unitasInfoRes.json()) as { data?: { attributes?: Record<string, unknown> } }
    expect(unitasInfo.data?.attributes?.mint_authority).toBeNull()
    expect(unitasInfo.data?.attributes?.freeze_authority).toBeNull()
    const unitasContract = (await unitasContractRes.json()) as {
      market_data?: { market_cap?: { usd?: number }; fully_diluted_valuation?: { usd?: number } }
    }
    expect(unitasContract.market_data?.fully_diluted_valuation?.usd).toBeGreaterThan(
      unitasContract.market_data?.market_cap?.usd ?? 0,
    )
  }, 30_000)
})
