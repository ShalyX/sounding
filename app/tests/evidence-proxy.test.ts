import { expect, it, vi } from 'vitest'
import { handleCoingeckoRequest } from '../../api/coingecko/[...path]'

const mint = '1zJX5gRnjLgmTpq5sVwkq69mNDQkCemqoasyjaPW6jm'
const path = `/api/coingecko/onchain/networks/solana/tokens/${mint}`

  it('constrains both evidence routes and canonicalizes holders', async () => {
    const fetchUpstream = vi.fn(async (_url: Parameters<typeof fetch>[0]) => new Response('{}', { headers: { 'content-type': 'application/json' } }))
    const options = { fetchImpl: fetchUpstream, env: { COINGECKO_API_KEY: 'test-key' } }
    const get = (suffix: string) => handleCoingeckoRequest(new Request('https://example.test' + path + suffix), options)
    expect((await get('/pools')).status).toBe(200)
    expect((await get('/top_holders')).status).toBe(200)
    expect(fetchUpstream.mock.calls[1]?.[0]).toContain('/top_holders?holders=40')
    expect((await get('/pools?page=2')).status).toBe(400)
    expect((await get('/top_holders?holders=40')).status).toBe(200)
    expect((await get('/top_holders?holders=41')).status).toBe(400)
    expect(fetchUpstream).toHaveBeenCalledTimes(3)
  })
