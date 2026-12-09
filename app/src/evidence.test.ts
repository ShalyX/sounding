import { describe, expect, it } from 'vitest'
import { parsePools, parseHolders } from './evidence'

const mint = '1zJX5gRnjLgmTpq5sVwkq69mNDQkCemqoasyjaPW6jm'

describe('mainnet evidence', () => {
  it('retains pool rank, pool_created_at when valid, and distinguishes a missing reserve from zero', () => {
    const rows = [null, '0', '24.5', '50'].map((reserve_in_usd, index) => ({
      attributes: {
        address: mint,
        name: 'Test pair',
        reserve_in_usd,
        pool_created_at: index === 0 ? '2025-05-22T00:42:06Z' : index === 1 ? 'not-a-date' : undefined,
      },
    }))
    const parsed = parsePools({ data: rows })
    expect(parsed.map(p => p.reserve)).toEqual([null, 0, 24.5])
    expect(parsed.map(p => p.createdAt)).toEqual(['2025-05-22T00:42:06Z', null, null])
  })
  it('only sums holder percentages when every returned unique record has a valid share', () => {
    const other = '7Zhxshgt7Ft6pHFYMrHE1epWdWre7sJ1Af1GhEUnitas'
    const parsed = (percent: string | null, address = other) => parseHolders({ data: { attributes: { holders: [{ rank: 1, address: mint, percentage: '20' }, { rank: 2, address, percentage: percent }] } } })
    expect(parsed('7.2').share).toBeCloseTo(27.2)
    expect(parsed(null).share).toBeNull()
    expect(parsed('5', mint).share).toBeNull()
  })
  it('separates empty data from a malformed envelope', () => {
    expect(parsePools({ data: [] })).toEqual([])
    expect(() => parsePools({})).toThrow()
    expect(() => parseHolders({})).toThrow()
  })
})
