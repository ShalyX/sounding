import { describe, expect, it } from 'vitest'
import {
  SAMPLE_PRESETS,
  applyPriceReading,
  applyRefreshFailure,
  createPendingSampleWatch,
  createWatchFromResolution,
  isValidSolanaMint,
  loadWatches,
  parseRoute,
  resetBaseline,
  saveWatches,
  setThresholdPct,
} from './watchboardModel'

const ACT_MINT = 'GJAFwWjJ3vnTsrQVabjBVK2TYB1YtRCQXRDfDgUnpump'

describe('watchboardModel', () => {
  it('parses landing and watchboard hash routes including deep-link mint selection', () => {
    expect(parseRoute('')).toEqual({ view: 'landing', selectedMint: null })
    expect(parseRoute('#/')).toEqual({ view: 'landing', selectedMint: null })
    expect(parseRoute('#/watch')).toEqual({ view: 'watchboard', selectedMint: null })
    expect(parseRoute(`#/watch/${ACT_MINT}/ticket`)).toEqual({ view: 'ticket', selectedMint: ACT_MINT })
    expect(parseRoute('#/watch/not-a-mint/ticket')).toEqual({ view: 'watchboard', selectedMint: null, invalidTicket: true })
    expect(parseRoute('#/watch/%')).toEqual({ view: 'watchboard', selectedMint: null })
    expect(parseRoute(`#/watch/${ACT_MINT}`)).toEqual({
      view: 'watchboard',
      selectedMint: ACT_MINT,
    })
  })

  it('validates Solana base58 mint addresses and exposes explicit opt-in presets', () => {
    expect(isValidSolanaMint(ACT_MINT)).toBe(true)
    expect(isValidSolanaMint('not-a-mint')).toBe(false)
    expect(SAMPLE_PRESETS.map((p) => p.symbol)).toEqual(['ACT', 'UP', 'KLED'])
  })

  it('records one observation as quiet and only computes price-change alerts from two valid observations', () => {
    const first = createWatchFromResolution(
      {
        mint: ACT_MINT,
        coinId: 'act-i-the-ai-prophecy',
        symbol: 'ACT',
        name: 'Act I The AI Prophecy',
        priceUsd: 0.01,
        change24hPct: 2,
        updatedAt: '2026-12-09T01:00:00.000Z',
        dataSource: 'public',
        sourceUrl: 'https://www.coingecko.com/en/coins/act-i-the-ai-prophecy',
      },
      '2026-12-09T01:01:00.000Z',
    )
    expect(first.status).toBe('quiet')
    expect(first.observationCount).toBe(1)
    expect(first.movedPct).toBeNull()

    // Second observation within 5% threshold stays quiet
    const secondQuiet = applyPriceReading(
      first,
      { priceUsd: 0.0102, change24hPct: 2.1, updatedAt: '2026-12-09T01:02:00.000Z' },
      'public',
      '2026-12-09T01:02:00.000Z',
    )
    expect(secondQuiet.status).toBe('quiet')
    expect(secondQuiet.observationCount).toBe(2)
    expect(secondQuiet.movedPct).toBeCloseTo(2, 4)

    // Third observation crossing 5% threshold moves to moved
    const moved = applyPriceReading(
      secondQuiet,
      { priceUsd: 0.0108, change24hPct: 8, updatedAt: '2026-12-09T01:03:00.000Z' },
      'public',
      '2026-12-09T01:03:00.000Z',
    )
    expect(moved.status).toBe('moved')
    expect(moved.movedPct).toBeCloseTo(8, 4)

    // Resetting baseline returns to quiet with 1 observation
    const reset = resetBaseline(moved, '2026-12-09T01:04:00.000Z')
    expect(reset.status).toBe('quiet')
    expect(reset.observationCount).toBe(1)
    expect(reset.baseline?.priceUsd).toBe(0.0108)
    expect(reset.movedPct).toBeNull()
  })

  it('marks prior valid watches as stale on failure and pending watches as unavailable without mock values', () => {
    const pending = createPendingSampleWatch(SAMPLE_PRESETS[0]!)
    expect(pending.status).toBe('loading')
    expect(pending.latest).toBeNull()

    const failedInitial = applyRefreshFailure(pending, 'Coingecko API rate limit reached.', '2026-12-09T01:01:00.000Z')
    expect(failedInitial.status).toBe('unavailable')
    expect(failedInitial.latest).toBeNull()

    const withPrice = applyPriceReading(
      failedInitial,
      { priceUsd: 0.012, change24hPct: 1, updatedAt: '2026-12-09T01:02:00.000Z' },
      'public',
      '2026-12-09T01:02:00.000Z',
    )
    const stale = applyRefreshFailure(withPrice, 'Proxy unreachable.', '2026-12-09T01:03:00.000Z')
    expect(stale.status).toBe('stale')
    expect(stale.latest?.priceUsd).toBe(0.012)
    expect(stale.lastError).toBe('Proxy unreachable.')
  })

  it('re-evaluates moved vs quiet when threshold changes on 2+ observations and persists cleanly to storage', () => {
    const base = createWatchFromResolution(
      {
        mint: ACT_MINT,
        coinId: 'act-i-the-ai-prophecy',
        symbol: 'ACT',
        name: 'Act I The AI Prophecy',
        priceUsd: 0.01,
        change24hPct: null,
        updatedAt: null,
        dataSource: 'public',
        sourceUrl: 'https://www.coingecko.com/en/coins/act-i-the-ai-prophecy',
      },
      '2026-12-09T01:00:00.000Z',
    )
    const second = applyPriceReading(
      base,
      { priceUsd: 0.0102, change24hPct: null, updatedAt: null },
      'public',
      '2026-12-09T01:01:00.000Z',
    )
    const tightened = setThresholdPct(second, 1)
    expect(tightened.status).toBe('moved')

    const store = new Map<string, string>()
    const fakeStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v)
      },
    }
    saveWatches(fakeStorage, [tightened])
    expect(loadWatches(fakeStorage)).toEqual([tightened])

    store.set('sounding.watchboard.v1', '{broken-json')
    expect(loadWatches(fakeStorage)).toEqual([])
  })
})
