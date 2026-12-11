import { createDecipheriv, createECDH, hkdfSync } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { runPushCronTick } from '../../api/_lib/pushCron.ts'
import {
  evaluateNonPriceWatchRule,
  syncWatchRules,
  type StoredWatchRule,
} from '../../api/_lib/pushEvaluator.ts'
import {
  parseDailyOhlcvMetricSnapshot,
  parseHoldersMetricSnapshot,
  parsePoolsMetricSnapshot,
} from '../../api/_lib/pushMetricSource.ts'
import { createMemoryPushStore } from '../../api/_lib/pushStore.ts'
import {
  encodeBase64Url,
  validateWatchRules,
} from '../../api/_lib/pushValidation.ts'
import { generateVapidKeys } from '../../api/_lib/webPush.ts'
import { handlePushCronRequest } from '../../api/push/cron.ts'
import { handlePushSubscriptionRequest } from '../../api/push/subscription.ts'

const ACT_MINT = 'GJAFwWjJ3vnTsrQVabjBVK2TYB1YtRCQXRDfDgUnpump'
const KLED_MINT = '1zJX5gRnjLgmTpq5sVwkq69mNDQkCemqoasyjaPW6jm'
const POOL_A = '58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2'
const POOL_B = '7qbRF6YsyGuLUVs6Y1q64bdVrfe4ZcUUz1JRdoVNUJnm'
const OTHER_POOL = '3nMFwZXwY1s1M5s8vYAHqd4wGs4iSxXE4LRoUMMYqEgF'
const HOLDER_1 = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
const HOLDER_2 = 'H6ARHf6YXhGYeQfUzQNGk6rDNnLBQKrenN712K4AQJEG'
const BROWSER_TOKEN_A = 'browser_token_alpha_0123456789abcdef0123456789'
const BROWSER_TOKEN_B = 'browser_token_bravo_0123456789abcdef0123456789'
const CRON_SECRET = 'cron_secret_test_0123456789abcdef'

function makeBrowserSubscription(endpoint = 'https://fcm.googleapis.com/fcm/send/sub-rules-1') {
  const ua = createECDH('prime256v1')
  ua.generateKeys()
  const uaPublic = ua.getPublicKey(undefined, 'uncompressed')
  const auth = Buffer.from('0123456789abcdef', 'utf8')
  return {
    ua,
    auth,
    subscription: {
      endpoint,
      expirationTime: null,
      keys: {
        p256dh: encodeBase64Url(uaPublic),
        auth: encodeBase64Url(auth),
      },
    },
  }
}

function decryptRfc8291(encrypted: Uint8Array, ua: ReturnType<typeof createECDH>, authSecret: Buffer): string {
  const buf = Buffer.from(encrypted)
  const salt = buf.subarray(0, 16)
  const idlen = buf.readUInt8(20)
  const asPublic = buf.subarray(21, 21 + idlen)
  const ciphertextWithTag = buf.subarray(21 + idlen)
  const uaPublic = ua.getPublicKey(undefined, 'uncompressed')
  const ecdhSecret = ua.computeSecret(asPublic)
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0', 'ascii'), uaPublic, asPublic])
  const ikm = Buffer.from(hkdfSync('sha256', ecdhSecret, authSecret, keyInfo, 32))
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0', 'ascii'), 16))
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0', 'ascii'), 12))
  const tag = ciphertextWithTag.subarray(ciphertextWithTag.length - 16)
  const ciphertext = ciphertextWithTag.subarray(0, ciphertextWithTag.length - 16)
  const decipher = createDecipheriv('aes-128-gcm', cek, nonce)
  decipher.setAuthTag(tag)
  const plainPadded = Buffer.concat([decipher.update(ciphertext), decipher.final()])
  const delimIndex = plainPadded.lastIndexOf(0x02)
  return plainPadded.subarray(0, delimIndex).toString('utf8')
}

function makeDailyCandles(latestCompletedDayIso: string, volumes: number[]): Array<[number, number, number, number, number, number]> {
  const latestMs = Date.parse(latestCompletedDayIso)
  const startMs = latestMs - (volumes.length - 1) * 86_400_000
  return volumes.map((vol, idx) => {
    const tsSec = Math.floor((startMs + idx * 86_400_000) / 1000)
    return [tsSec, 1.0, 1.1, 0.9, 1.05, vol]
  })
}

describe('Non-price watch rules validation, parsing, evaluation, and bounded cron delivery', () => {
  it('validates legacy price rules alongside multiple non-price rules on the same mint', () => {
    const result = validateWatchRules([
      {
        mint: ACT_MINT,
        coinId: 'act-i-the-ai-prophecy',
        symbol: 'ACT',
        name: 'Act I',
        thresholdPct: 5,
        baseline: {
          priceUsd: 1.0,
          observedAt: '2026-12-09T10:00:00.000Z',
          upstreamUpdatedAt: '2026-12-09T09:59:00.000Z',
        },
        latest: null,
      },
      {
        metric: 'pool_reserve',
        mint: ACT_MINT,
        symbol: 'ACT',
        name: 'Act I',
        poolAddress: POOL_A,
        poolName: 'ACT / SOL',
        direction: 'drop',
        thresholdPct: 25,
        baseline: {
          reserveUsd: 120000,
          observedAt: '2026-12-09T10:00:00.000Z',
          upstreamUpdatedAt: null,
        },
      },
      {
        metric: 'pool_reserve',
        mint: ACT_MINT,
        symbol: 'ACT',
        name: 'Act I',
        poolAddress: POOL_B,
        thresholdPct: 15,
        baseline: null,
      },
      {
        metric: 'holder_concentration',
        mint: ACT_MINT,
        symbol: 'ACT',
        name: 'Act I',
        direction: 'above',
        thresholdPct: 60,
        baseline: {
          top10SharePct: 52.5,
          observedAt: '2026-12-09T10:00:00.000Z',
          upstreamUpdatedAt: '2026-12-09T09:55:00.000Z',
        },
      },
      {
        metric: 'volume_spike',
        mint: ACT_MINT,
        symbol: 'ACT',
        name: 'Act I',
        thresholdMultiplier: 3,
      },
    ])

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.rules).toHaveLength(5)
    expect(result.rules.map((r) => r.metric)).toEqual([
      'price_pct',
      'pool_reserve',
      'pool_reserve',
      'holder_concentration',
      'volume_spike',
    ])

    expect(validateWatchRules([{ metric: 'unknown_metric', mint: ACT_MINT, symbol: 'ACT', name: 'Act I', thresholdPct: 5 }]).ok).toBe(false)
    expect(validateWatchRules([{ metric: 'pool_reserve', mint: ACT_MINT, symbol: 'ACT', name: 'Act I', poolAddress: 'bad-pool', thresholdPct: 10, baseline: null }]).ok).toBe(false)
    expect(validateWatchRules([{ metric: 'holder_concentration', mint: ACT_MINT, symbol: 'ACT', name: 'Act I', thresholdPct: 105, baseline: null }]).ok).toBe(false)
    expect(validateWatchRules([{ metric: 'volume_spike', mint: ACT_MINT, symbol: 'ACT', name: 'Act I', thresholdMultiplier: 0.8 }]).ok).toBe(false)
    expect(
      validateWatchRules([
        {
          metric: 'pool_reserve',
          mint: ACT_MINT,
          symbol: 'ACT',
          name: 'Act I',
          poolAddress: POOL_A,
          thresholdPct: 10,
          baseline: { reserveUsd: 0, observedAt: '2026-12-09T10:00:00.000Z', upstreamUpdatedAt: null },
        },
      ]).ok,
    ).toBe(false)
  })

  it('parses pool, holder, and daily OHLCV responses without faking missing values as zero', () => {
    const pools = parsePoolsMetricSnapshot({
      data: [
        { attributes: { address: OTHER_POOL, name: 'Pool 1', reserve_in_usd: '50000' } },
        { attributes: { address: POOL_B, name: 'Pool 2', reserve_in_usd: null } },
        { attributes: { address: POOL_A, name: 'Pool 3', reserve_in_usd: '0' } },
        { attributes: { address: KLED_MINT, name: 'Pool 4', reserve_in_usd: '88000.5' } },
      ],
    })
    expect(pools.status).toBe('ok')
    if (pools.status === 'ok') {
      expect(pools.poolsByAddress[POOL_B]?.reserveUsd).toBeNull()
      expect(pools.poolsByAddress[POOL_A]?.reserveUsd).toBe(0)
      expect(pools.poolsByAddress[KLED_MINT]?.reserveUsd).toBe(88000.5)
    }

    const missingHolderShare = parseHoldersMetricSnapshot({
      data: {
        attributes: {
          last_updated_at: '2026-12-09T10:00:00.000Z',
          holders: [
            { rank: 1, address: HOLDER_1, percentage: '25.5' },
            { rank: 2, address: HOLDER_2, percentage: null },
          ],
        },
      },
    })
    expect(missingHolderShare.status).toBe('ok')
    if (missingHolderShare.status === 'ok') {
      expect(missingHolderShare.top10SharePct).toBeNull()
    }

    const emptyHolders = parseHoldersMetricSnapshot({
      data: { attributes: { last_updated_at: '2026-12-09T10:00:00.000Z', holders: [] } },
    })
    expect(emptyHolders.status).toBe('empty')

    const ohlcv = parseDailyOhlcvMetricSnapshot({
      data: {
        attributes: {
          ohlcv_list: [
            [1796774400, 1, 2, 0.5, 1.5, 4500],
            [1796688000, 1, 2, 0.5, 1.2, 0],
          ],
        },
      },
    })
    expect(ohlcv.status).toBe('ok')
    if (ohlcv.status === 'ok') {
      expect(ohlcv.candles.map((c) => c.volumeUsd)).toEqual([0, 4500])
    }
  })

  it('evaluates pool_reserve with exact pool identity, drop/both direction, dedupe, and no fake zero', () => {
    const validated = validateWatchRules([
      {
        metric: 'pool_reserve',
        mint: ACT_MINT,
        symbol: 'ACT',
        name: 'Act I',
        poolAddress: POOL_A,
        poolName: 'ACT / SOL',
        direction: 'drop',
        thresholdPct: 20,
        baseline: {
          reserveUsd: 100_000,
          observedAt: '2026-12-09T10:00:00.000Z',
          upstreamUpdatedAt: null,
        },
      },
    ])
    expect(validated.ok).toBe(true)
    if (!validated.ok) return
    const rule = syncWatchRules([], validated.rules)[0]!

    // Wrong pool in response must NOT trigger or substitute
    const wrongPool = evaluateNonPriceWatchRule(
      rule,
      {
        status: 'ok',
        poolsByAddress: {
          [OTHER_POOL]: { address: OTHER_POOL, name: 'Other', reserveUsd: 10_000, updatedAt: null },
        },
      },
      '2026-12-09T10:05:00.000Z',
    )
    expect(wrongPool.shouldNotify).toBe(false)
    expect(wrongPool.skipReason).toBe('pool_not_found')

    // Null reserve must NOT fake zero
    const nullReserve = evaluateNonPriceWatchRule(
      wrongPool.nextRule,
      {
        status: 'ok',
        poolsByAddress: {
          [POOL_A]: { address: POOL_A, name: 'ACT / SOL', reserveUsd: null, updatedAt: null },
        },
      },
      '2026-12-09T10:06:00.000Z',
    )
    expect(nullReserve.shouldNotify).toBe(false)
    expect(nullReserve.skipReason).toBe('missing_metric_value')

    // Reserve rise (+30%) does NOT trigger a 'drop' rule
    const riseIgnored = evaluateNonPriceWatchRule(
      nullReserve.nextRule,
      {
        status: 'ok',
        poolsByAddress: {
          [POOL_A]: { address: POOL_A, name: 'ACT / SOL', reserveUsd: 130_000, updatedAt: null },
        },
      },
      '2026-12-09T10:07:00.000Z',
    )
    expect(riseIgnored.shouldNotify).toBe(false)

    // Drop (-25%) notifies once
    const dropped = evaluateNonPriceWatchRule(
      riseIgnored.nextRule,
      {
        status: 'ok',
        poolsByAddress: {
          [POOL_A]: { address: POOL_A, name: 'ACT / SOL', reserveUsd: 75_000, updatedAt: null },
        },
      },
      '2026-12-09T10:10:00.000Z',
    )
    expect(dropped.shouldNotify).toBe(true)
    expect(dropped.movedPct).toBeCloseTo(-25)
    expect(dropped.before?.value).toBe(100_000)
    expect(dropped.after?.value).toBe(75_000)

    // Identical repeated reading without upstream timestamp dedupes
    const repeatedNoTs = evaluateNonPriceWatchRule(
      dropped.nextRule,
      {
        status: 'ok',
        poolsByAddress: {
          [POOL_A]: { address: POOL_A, name: 'ACT / SOL', reserveUsd: 75_000, updatedAt: null },
        },
      },
      '2026-12-09T10:15:00.000Z',
    )
    expect(repeatedNoTs.shouldNotify).toBe(false)
    expect(repeatedNoTs.skipReason).toBe('repeated_observation')

    // Recovery back above threshold (-10%) re-arms, then second drop (-22%) notifies again
    const recovered = evaluateNonPriceWatchRule(
      repeatedNoTs.nextRule,
      {
        status: 'ok',
        poolsByAddress: {
          [POOL_A]: { address: POOL_A, name: 'ACT / SOL', reserveUsd: 90_000, updatedAt: null },
        },
      },
      '2026-12-09T10:20:00.000Z',
    )
    expect(recovered.shouldNotify).toBe(false)
    expect(recovered.nextRule.inThresholdCrossed).toBe(false)

    const secondDrop = evaluateNonPriceWatchRule(
      recovered.nextRule,
      {
        status: 'ok',
        poolsByAddress: {
          [POOL_A]: { address: POOL_A, name: 'ACT / SOL', reserveUsd: 78_000, updatedAt: null },
        },
      },
      '2026-12-09T10:25:00.000Z',
    )
    expect(secondDrop.shouldNotify).toBe(true)

    // Server-initialized baseline when baseline: null is preserved across client re-sync
    const nullBaseValidated = validateWatchRules([
      {
        metric: 'pool_reserve',
        mint: ACT_MINT,
        symbol: 'ACT',
        name: 'Act I',
        poolAddress: POOL_B,
        direction: 'both',
        thresholdPct: 20,
        baseline: null,
      },
    ])
    expect(nullBaseValidated.ok).toBe(true)
    if (!nullBaseValidated.ok) return
    const unseeded = syncWatchRules([], nullBaseValidated.rules)[0]!
    const seeded = evaluateNonPriceWatchRule(
      unseeded,
      {
        status: 'ok',
        poolsByAddress: {
          [POOL_B]: { address: POOL_B, name: 'ACT / USDC', reserveUsd: 50_000, updatedAt: '2026-12-09T10:00:00.000Z' },
        },
      },
      '2026-12-09T10:05:00.000Z',
    )
    expect(seeded.shouldNotify).toBe(false)
    expect(seeded.skipReason).toBe('baseline_initialized')
    const resynced = syncWatchRules([seeded.nextRule], nullBaseValidated.rules)[0]!
    const postSyncDrop = evaluateNonPriceWatchRule(
      resynced,
      {
        status: 'ok',
        poolsByAddress: {
          [POOL_B]: { address: POOL_B, name: 'ACT / USDC', reserveUsd: 35_000, updatedAt: '2026-12-09T10:10:00.000Z' },
        },
      },
      '2026-12-09T10:15:00.000Z',
    )
    expect(postSyncDrop.shouldNotify).toBe(true)
    expect(postSyncDrop.before?.value).toBe(50_000)
    expect(postSyncDrop.after?.value).toBe(35_000)
  })

  it('silently rebaselines a legacy holder rule before evaluating filtered crossings', () => {
    const validated = validateWatchRules([{ metric: 'holder_concentration', mint: ACT_MINT, symbol: 'ACT', name: 'Act I', direction: 'above', thresholdPct: 60,
      baseline: { top10SharePct: 54, observedAt: '2026-12-09T10:00:00Z', upstreamUpdatedAt: '2026-12-09T09:55:00Z' } }])
    if (!validated.ok) throw new Error('Invalid test rule')
    const rule = syncWatchRules([], validated.rules)[0]!
    const poll = (current: typeof rule, top10SharePct: number, minute: string, count = 10) => evaluateNonPriceWatchRule(current,
      { status: 'ok', metricVersion: 'non_pool_top10_v1', count, top10SharePct, updatedAt: `2026-12-09T10:${minute}:00Z` }, `2026-12-09T10:${minute}:01Z`)
    const partial = poll(rule, 63, '04', 7)
    expect(partial.nextRule).not.toHaveProperty('filteredBaseline')
    const migration = poll(rule, 63, '05')
    expect(migration.shouldNotify).toBe(false)
    expect(migration.nextRule).toMatchObject({ filteredBaseline: { top10SharePct: 63 }, baselineHistory: { note: 'Rebaselined to non-pool top-10 metric' } })
    const resynced = syncWatchRules([migration.nextRule], validated.rules)[0]!
    expect(resynced).toHaveProperty('filteredBaseline')
    expect(poll(resynced, 64, '06').shouldNotify).toBe(false)
    const reset = poll(resynced, 55, '07')
    expect(poll(reset.nextRule, 64, '08').shouldNotify).toBe(true)
  })

  it('evaluates holder_concentration crossing with stale/repeat dedupe and re-arming', () => {
    const validated = validateWatchRules([
      {
        metric: 'holder_concentration',
        mint: ACT_MINT,
        symbol: 'ACT',
        name: 'Act I',
        direction: 'above',
        thresholdPct: 60,
        baseline: {
          top10SharePct: 54.0,
          observedAt: '2026-12-09T10:00:00.000Z',
          upstreamUpdatedAt: '2026-12-09T09:55:00.000Z',
        },
      },
    ])
    expect(validated.ok).toBe(true)
    if (!validated.ok) return
    const rule = syncWatchRules([], validated.rules)[0]!

    // Stale (>2h) must NOT notify
    const stale = evaluateNonPriceWatchRule(
      rule,
      { status: 'ok', top10SharePct: 63.5, count: 10, updatedAt: '2026-12-09T10:00:00.000Z' },
      '2026-12-09T13:00:00.000Z',
    )
    expect(stale.shouldNotify).toBe(false)
    expect(stale.skipReason).toBe('stale_observation')

    // Fresh crossing above 60% notifies with exact before/after/time
    const crossed = evaluateNonPriceWatchRule(
      rule,
      { status: 'ok', top10SharePct: 62.5, count: 10, updatedAt: '2026-12-09T10:04:00.000Z' },
      '2026-12-09T10:05:00.000Z',
    )
    expect(crossed.shouldNotify).toBe(true)
    expect(crossed.before?.value).toBe(54.0)
    expect(crossed.after?.value).toBe(62.5)
    expect(crossed.time).toBe('2026-12-09T10:04:00.000Z')

    // Repeated timestamp dedupes
    const repeated = evaluateNonPriceWatchRule(
      crossed.nextRule,
      { status: 'ok', top10SharePct: 65.0, count: 10, updatedAt: '2026-12-09T10:04:00.000Z' },
      '2026-12-09T10:10:00.000Z',
    )
    expect(repeated.shouldNotify).toBe(false)
    expect(repeated.skipReason).toBe('repeated_observation')

    // Newer observation still >= 60% dedupes
    const stillAbove = evaluateNonPriceWatchRule(
      crossed.nextRule,
      { status: 'ok', top10SharePct: 64.0, count: 10, updatedAt: '2026-12-09T10:09:00.000Z' },
      '2026-12-09T10:10:00.000Z',
    )
    expect(stillAbove.shouldNotify).toBe(false)
    expect(stillAbove.skipReason).toBe('deduped_in_threshold')

    // Drops below 60% -> re-arms without notifying
    const below = evaluateNonPriceWatchRule(
      stillAbove.nextRule,
      { status: 'ok', top10SharePct: 57.5, count: 10, updatedAt: '2026-12-09T10:14:00.000Z' },
      '2026-12-09T10:15:00.000Z',
    )
    expect(below.shouldNotify).toBe(false)
    expect(below.nextRule.inThresholdCrossed).toBe(false)

    // Crosses back >= 60% -> notifies with before=57.5, after=60.5
    const recrossed = evaluateNonPriceWatchRule(
      below.nextRule,
      { status: 'ok', top10SharePct: 60.5, count: 10, updatedAt: '2026-12-09T10:19:00.000Z' },
      '2026-12-09T10:20:00.000Z',
    )
    expect(recrossed.shouldNotify).toBe(true)
    expect(recrossed.before?.value).toBe(57.5)
    expect(recrossed.after?.value).toBe(60.5)

    // Baseline already beyond threshold does NOT false-fire, and 'below' direction works symmetrically
    const belowValidated = validateWatchRules([
      {
        metric: 'holder_concentration',
        mint: ACT_MINT,
        symbol: 'ACT',
        name: 'Act I',
        direction: 'below',
        thresholdPct: 35,
        baseline: {
          top10SharePct: 32.0,
          observedAt: '2026-12-09T10:00:00.000Z',
          upstreamUpdatedAt: '2026-12-09T09:55:00.000Z',
        },
      },
    ])
    expect(belowValidated.ok).toBe(true)
    if (!belowValidated.ok) return
    const belowRule = syncWatchRules([], belowValidated.rules)[0]!
    const stillBelow = evaluateNonPriceWatchRule(
      belowRule,
      { status: 'ok', top10SharePct: 31.0, count: 10, updatedAt: '2026-12-09T10:04:00.000Z' },
      '2026-12-09T10:05:00.000Z',
    )
    expect(stillBelow.shouldNotify).toBe(false)
    expect(stillBelow.skipReason).toBe('deduped_in_threshold')
    const roseAbove = evaluateNonPriceWatchRule(
      stillBelow.nextRule,
      { status: 'ok', top10SharePct: 38.0, count: 10, updatedAt: '2026-12-09T10:09:00.000Z' },
      '2026-12-09T10:10:00.000Z',
    )
    expect(roseAbove.shouldNotify).toBe(false)
    const crossedBelow = evaluateNonPriceWatchRule(
      roseAbove.nextRule,
      { status: 'ok', top10SharePct: 34.0, count: 10, updatedAt: '2026-12-09T10:14:00.000Z' },
      '2026-12-09T10:15:00.000Z',
    )
    expect(crossedBelow.shouldNotify).toBe(true)
    expect(crossedBelow.before?.value).toBe(38.0)
    expect(crossedBelow.after?.value).toBe(34.0)
  })

  it('evaluates volume_spike strictly against preceding seven completed daily candles', () => {
    const validated = validateWatchRules([
      {
        metric: 'volume_spike',
        mint: ACT_MINT,
        symbol: 'ACT',
        name: 'Act I',
        thresholdMultiplier: 3,
      },
    ])
    expect(validated.ok).toBe(true)
    if (!validated.ok) return
    const rule = syncWatchRules([], validated.rules)[0]!

    // Checked at 2026-12-09T12:00:00Z: Dec 9 candle is incomplete; Dec 8 is latest completed.
    // Only 7 completed candles (Dec 2..Dec 8) + 1 incomplete (Dec 9) -> insufficient_history
    const insufficient = evaluateNonPriceWatchRule(
      rule,
      {
        status: 'ok',
        candles: makeDailyCandles('2026-12-09T00:00:00.000Z', [1000, 1000, 1000, 1000, 1000, 1000, 1000, 9999]).map(
          ([timestampSec, , , , , volumeUsd]) => ({
            timestampSec,
            timestampIso: new Date(timestampSec * 1000).toISOString(),
            volumeUsd,
          }),
        ),
      },
      '2026-12-09T12:00:00.000Z',
    )
    expect(insufficient.shouldNotify).toBe(false)
    expect(insufficient.skipReason).toBe('insufficient_history')

    // 8 completed candles (Dec 1..Dec 7 avg = 1000, Dec 8 = 3500) + incomplete Dec 9 (ignored) -> 3.5x spike!
    const spikeCandles = makeDailyCandles('2026-12-09T00:00:00.000Z', [
      1000, 1000, 1000, 1000, 1000, 1000, 1000, 3500, 50,
    ]).map(([timestampSec, , , , , volumeUsd]) => ({
      timestampSec,
      timestampIso: new Date(timestampSec * 1000).toISOString(),
      volumeUsd,
    }))
    const spiked = evaluateNonPriceWatchRule(rule, { status: 'ok', candles: spikeCandles }, '2026-12-09T12:00:00.000Z')
    expect(spiked.shouldNotify).toBe(true)
    expect(spiked.before?.value).toBe(1000)
    expect(spiked.before?.windowStartAt).toBe('2026-12-01T00:00:00.000Z')
    expect(spiked.before?.windowEndAt).toBe('2026-12-08T00:00:00.000Z')
    expect(spiked.after?.value).toBe(3500)
    expect(spiked.after?.windowStartAt).toBe('2026-12-08T00:00:00.000Z')
    expect(spiked.after?.windowEndAt).toBe('2026-12-09T00:00:00.000Z')
    expect(spiked.time).toBe('2026-12-09T00:00:00.000Z')

    // Repeated poll same day dedupes
    const sameDay = evaluateNonPriceWatchRule(spiked.nextRule, { status: 'ok', candles: spikeCandles }, '2026-12-09T12:05:00.000Z')
    expect(sameDay.shouldNotify).toBe(false)
    expect(sameDay.skipReason).toBe('repeated_observation')

    // Next day (Dec 10) Dec 9 low-volume completed candle (50 vs 7d avg) re-arms rule
    const rearmed = evaluateNonPriceWatchRule(sameDay.nextRule, { status: 'ok', candles: spikeCandles }, '2026-12-10T12:00:00.000Z')
    expect(rearmed.shouldNotify).toBe(false)
    expect(rearmed.nextRule.inThresholdCrossed).toBe(false)

    // Stale daily candle (>36h after Dec 9 candle close 2026-12-10T00:00:00Z) must NOT notify
    const staleDaily = evaluateNonPriceWatchRule(rule, { status: 'ok', candles: spikeCandles }, '2026-12-11T13:00:00.000Z')
    expect(staleDaily.shouldNotify).toBe(false)
    expect(staleDaily.skipReason).toBe('stale_observation')

    // Zero 7-day baseline must NOT divide by zero or fake spike
    const zeroAvgCandles = makeDailyCandles('2026-12-08T00:00:00.000Z', [0, 0, 0, 0, 0, 0, 0, 500]).map(
      ([timestampSec, , , , , volumeUsd]) => ({
        timestampSec,
        timestampIso: new Date(timestampSec * 1000).toISOString(),
        volumeUsd,
      }),
    )
    const zeroBase = evaluateNonPriceWatchRule(rule, { status: 'ok', candles: zeroAvgCandles }, '2026-12-09T12:00:00.000Z')
    expect(zeroBase.shouldNotify).toBe(false)
    expect(zeroBase.skipReason).toBe('invalid_baseline')
  })

  it('aggregates personalized reads by mint+metric, preserves legacy stored subscriptions, and encrypts metric payloads', async () => {
    const vapid = generateVapidKeys()
    const store = createMemoryPushStore()
    const env = {
      VAPID_PUBLIC_KEY: vapid.publicKey,
      VAPID_PRIVATE_KEY: vapid.privateKey,
      VAPID_SUBJECT: 'mailto:alerts@sounding.app',
      CRON_SECRET,
      COINGECKO_API_KEY: 'cg_test_key',
    }

    const subA = makeBrowserSubscription('https://fcm.googleapis.com/fcm/send/sub-a')
    const subB = makeBrowserSubscription('https://updates.push.services.mozilla.com/wpush/v2/sub-b')

    // Seed Sub A directly in store as a LEGACY subscription (no metric or ruleId fields)
    const legacyRule = {
      mint: KLED_MINT,
      coinId: 'kled-ai',
      symbol: 'KLED',
      name: 'Kled AI',
      thresholdPct: 5,
      baseline: {
        priceUsd: 1.0,
        observedAt: '2026-12-09T10:00:00.000Z',
        upstreamUpdatedAt: '2026-12-09T09:59:00.000Z',
      },
      lastObservation: null,
      inThresholdCrossed: false,
      lastNotifiedAt: null,
      lastCheckedAt: null,
      lastError: null,
    } as unknown as StoredWatchRule

    await store.putSubscription({
      subId: 'legacy_sub_a',
      tokenHash: 'legacy_th_a',
      keysAuthHash: 'legacy_ah_a',
      subscription: subA.subscription,
      rules: [legacyRule],
      createdAt: '2026-12-09T10:00:00.000Z',
      updatedAt: '2026-12-09T10:00:00.000Z',
    })

    // Subscribe Sub B via HTTP API with pool_reserve, holder_concentration, and volume_spike on ACT (two subscriptions could share ACT too)
    const resB = await handlePushSubscriptionRequest(
      new Request('http://localhost/api/push/subscription', {
        method: 'POST',
        headers: { authorization: `Bearer ${BROWSER_TOKEN_B}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          subscription: subB.subscription,
          watches: [
            {
              metric: 'pool_reserve',
              mint: ACT_MINT,
              symbol: 'ACT',
              name: 'Act I',
              poolAddress: POOL_A,
              poolName: 'ACT / SOL',
              direction: 'drop',
              thresholdPct: 20,
              baseline: {
                reserveUsd: 100_000,
                observedAt: '2026-12-09T11:50:00.000Z',
                upstreamUpdatedAt: '2026-12-09T11:50:00.000Z',
              },
            },
            {
              metric: 'pool_reserve',
              mint: ACT_MINT,
              symbol: 'ACT',
              name: 'Act I',
              poolAddress: POOL_B,
              poolName: 'ACT / USDC',
              direction: 'both',
              thresholdPct: 20,
              baseline: {
                reserveUsd: 50_000,
                observedAt: '2026-12-09T11:50:00.000Z',
                upstreamUpdatedAt: '2026-12-09T11:50:00.000Z',
              },
            },
            {
              metric: 'holder_concentration',
              mint: ACT_MINT,
              symbol: 'ACT',
              name: 'Act I',
              direction: 'above',
              thresholdPct: 60,
              baseline: {
                top10SharePct: 50,
                observedAt: '2026-12-09T11:50:00.000Z',
                upstreamUpdatedAt: '2026-12-09T11:50:00.000Z',
              },
            },
            {
              metric: 'volume_spike',
              mint: ACT_MINT,
              symbol: 'ACT',
              name: 'Act I',
              thresholdMultiplier: 3,
            },
          ],
        }),
      }),
      { env, store },
    )
    expect(resB.status).toBe(200)

    const cgUrls: string[] = []
    const decryptedPayloads: Array<{ endpoint: string; body: Record<string, unknown> }> = []
    const mockFetch = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.includes('coingecko.com')) {
        cgUrls.push(url)
        if (url.includes('/simple/price')) {
          return new Response(
            JSON.stringify({
              'kled-ai': { usd: 1.12, last_updated_at: Math.floor(Date.parse('2026-12-09T11:58:00.000Z') / 1000) },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          )
        }
        if (url.includes(`/tokens/${ACT_MINT}/pools`)) {
          return new Response(
            JSON.stringify({
              data: [
                {
                  attributes: {
                    address: POOL_A,
                    name: 'ACT / SOL',
                    reserve_in_usd: '70000',
                    updated_at: '2026-12-09T11:59:00.000Z',
                  },
                },
                {
                  attributes: {
                    address: POOL_B,
                    name: 'ACT / USDC',
                    reserve_in_usd: '51000',
                    updated_at: '2026-12-09T11:59:00.000Z',
                  },
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          )
        }
        if (url.includes(`/tokens/${ACT_MINT}/top_holders`)) {
          return new Response(
            JSON.stringify({
              data: {
                attributes: {
                  last_updated_at: '2026-12-09T11:57:00.000Z',
                  holders: [
                    { rank: 1, address: HOLDER_1, percentage: '40' },
                    { rank: 2, address: POOL_A, percentage: '25' },
                    { rank: 3, address: HOLDER_2, percentage: '17' },
                    ...Array.from({ length: 8 }, (_, i) => ({ rank: i + 4, address: 'A'.repeat(31) + 'BCDEFGHJ'[i], percentage: '1' })),
                  ],
                },
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          )
        }
        if (url.includes(`/tokens/${ACT_MINT}/ohlcv/day`)) {
          return new Response(
            JSON.stringify({
              data: {
                attributes: {
                  ohlcv_list: makeDailyCandles('2026-12-09T00:00:00.000Z', [
                    1000, 1000, 1000, 1000, 1000, 1000, 1000, 4200, 200,
                  ]),
                },
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          )
        }
        return new Response('unexpected cg', { status: 500 })
      }

      const rawBody = init?.body as Uint8Array
      if (url === subA.subscription.endpoint) {
        decryptedPayloads.push({
          endpoint: url,
          body: JSON.parse(decryptRfc8291(rawBody, subA.ua, subA.auth)) as Record<string, unknown>,
        })
        return new Response(null, { status: 201 })
      }
      if (url === subB.subscription.endpoint) {
        decryptedPayloads.push({
          endpoint: url,
          body: JSON.parse(decryptRfc8291(rawBody, subB.ua, subB.auth)) as Record<string, unknown>,
        })
        return new Response(null, { status: 201 })
      }
      return new Response('unexpected push', { status: 500 })
    })

    const cronRes = await handlePushCronRequest(
      new Request('http://localhost/api/push/cron', {
        method: 'POST',
        headers: { authorization: `Bearer ${CRON_SECRET}` },
      }),
      {
        env,
        store,
        fetchImpl: mockFetch,
        now: () => new Date('2026-12-09T12:00:00.000Z'),
      },
    )
    expect(cronRes.status).toBe(200)
    const cronReport = (await cronRes.json()) as { notificationsSent: number; rulesEvaluated: number }
    expect(cronReport.rulesEvaluated).toBe(5)
    expect(cronReport.notificationsSent).toBe(3) // First filtered holder poll migrates silently.

    // Aggregated by mint+metric: POOL_A + POOL_B shared ONE /pools call; KLED did not trigger pools/holders/ohlcv
    expect(cgUrls).toHaveLength(4)
    expect(cgUrls.filter((u) => u.includes('/top_holders?holders=40'))).toHaveLength(1)
    expect(cgUrls.filter((u) => u.includes(`/tokens/${ACT_MINT}/pools`))).toHaveLength(1)
    expect(cgUrls.filter((u) => u.includes(`/tokens/${KLED_MINT}/`))).toHaveLength(0)

    const metricsSent = decryptedPayloads.map((p) => p.body.metric)
    expect(metricsSent).toEqual(['price_pct', 'pool_reserve', 'volume_spike'])

    const poolMsg = decryptedPayloads.find((p) => p.body.metric === 'pool_reserve')!.body
    expect(poolMsg.before).toMatchObject({ value: 100_000, unit: 'usd' })
    expect(poolMsg.after).toMatchObject({ value: 70_000, unit: 'usd' })
    expect(poolMsg.time).toBe('2026-12-09T11:59:00.000Z')

    const stored = await Promise.all((await store.listSubscriptionIds(10)).map(id => store.getSubscription(id)))
    const holderRule = stored.flatMap(record => record?.rules ?? []).find(rule => rule.metric === 'holder_concentration')
    expect(holderRule).toMatchObject({ filteredBaseline: { top10SharePct: 65 }, baselineHistory: { note: 'Rebaselined to non-pool top-10 metric' } })

    const volMsg = decryptedPayloads.find((p) => p.body.metric === 'volume_spike')!.body
    expect(volMsg.before).toMatchObject({ value: 1000, unit: 'usd' })
    expect(volMsg.after).toMatchObject({ value: 4200, unit: 'usd' })
    expect(volMsg.time).toBe('2026-12-09T00:00:00.000Z')
  })

  it('bounds unique mint+metric reads per tick without corrupting unread rules', async () => {
    const vapid = { ...generateVapidKeys(), subject: 'mailto:alerts@sounding.app' }
    const store = createMemoryPushStore()
    const sub = makeBrowserSubscription('https://fcm.googleapis.com/fcm/send/sub-bounded')
    const env = {
      VAPID_PUBLIC_KEY: vapid.publicKey,
      VAPID_PRIVATE_KEY: vapid.privateKey,
      VAPID_SUBJECT: 'mailto:alerts@sounding.app',
      CRON_SECRET,
      COINGECKO_API_KEY: 'cg_test_key',
    }

    await handlePushSubscriptionRequest(
      new Request('http://localhost/api/push/subscription', {
        method: 'POST',
        headers: { authorization: `Bearer ${BROWSER_TOKEN_A}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          subscription: sub.subscription,
          watches: [
            {
              metric: 'pool_reserve',
              mint: ACT_MINT,
              symbol: 'ACT',
              name: 'Act I',
              poolAddress: POOL_A,
              thresholdPct: 20,
              baseline: { reserveUsd: 100_000, observedAt: '2026-12-09T11:50:00.000Z', upstreamUpdatedAt: null },
            },
            {
              metric: 'holder_concentration',
              mint: KLED_MINT,
              symbol: 'KLED',
              name: 'Kled AI',
              thresholdPct: 60,
              baseline: { top10SharePct: 50, observedAt: '2026-12-09T11:50:00.000Z', upstreamUpdatedAt: null },
            },
          ],
        }),
      }),
      { env, store },
    )

    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/pools')) {
        return new Response(
          JSON.stringify({ data: [{ attributes: { address: POOL_A, name: 'ACT / SOL', reserve_in_usd: '95000' } }] }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      return new Response('should not be called past budget', { status: 500 })
    })

    const report = await runPushCronTick({
      store,
      vapid,
      env,
      fetchImpl: fetchMock,
      now: () => new Date('2026-12-09T12:00:00.000Z'),
      maxMetricReadsPerTick: 1,
      skipLock: true,
    })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(report.stoppedEarlyReason).toBe('metric_read_budget')
    expect(report.rulesEvaluated).toBe(1)
    expect(report.errors).toBe(0)
  })
})
