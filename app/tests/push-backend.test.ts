import { createDecipheriv, createECDH, createPublicKey, hkdfSync, verify } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { evaluateWatchRule, syncWatchRules } from '../../api/_lib/pushEvaluator.ts'
import { createLocalFilePushStore, createMemoryPushStore, createUpstashRedisStore } from '../../api/_lib/pushStore.ts'
import { decodeBase64Url, encodeBase64Url, validatePushEndpoint, validatePushSubscription } from '../../api/_lib/pushValidation.ts'
import {
  buildVapidAuthorizationHeader,
  encryptWebPushPayload,
  generateVapidKeys,
  sendWebPushNotification,
} from '../../api/_lib/webPush.ts'
import { handlePushConfigRequest } from '../../api/push/config.ts'
import { handlePushCronRequest } from '../../api/push/cron.ts'
import { handlePushSubscriptionRequest } from '../../api/push/subscription.ts'
import { createPushMiddleware } from '../vitePushMiddleware.ts'

const ACT_MINT = 'GJAFwWjJ3vnTsrQVabjBVK2TYB1YtRCQXRDfDgUnpump'
const KLED_MINT = '1zJX5gRnjLgmTpq5sVwkq69mNDQkCemqoasyjaPW6jm'
const BROWSER_TOKEN_A = 'browser_token_alpha_0123456789abcdef0123456789'
const BROWSER_TOKEN_B = 'browser_token_bravo_0123456789abcdef0123456789'
const CRON_SECRET = 'cron_secret_test_0123456789abcdef'

function makeBrowserSubscription(endpoint = 'https://fcm.googleapis.com/fcm/send/sub-1') {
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

function decryptRfc8291(encrypted: Buffer, ua: ReturnType<typeof createECDH>, authSecret: Buffer): string {
  const salt = encrypted.subarray(0, 16)
  const idlen = encrypted.readUInt8(20)
  const asPublic = encrypted.subarray(21, 21 + idlen)
  const ciphertextWithTag = encrypted.subarray(21 + idlen)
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
  // Strip trailing 0x02 delimiter (and any zero padding after it)
  const delimIndex = plainPadded.lastIndexOf(0x02)
  return plainPadded.subarray(0, delimIndex).toString('utf8')
}

describe('Web Push crypto, validation, storage, cron, and API security', () => {
  it('generates valid P-256 VAPID keys, signs verifiable ES256 JWTs, and round-trips RFC 8291 aes128gcm payloads', () => {
    const vapid = { ...generateVapidKeys(), subject: 'mailto:alerts@sounding.app' }
    const authHeader = buildVapidAuthorizationHeader({
      endpointOrigin: 'https://fcm.googleapis.com',
      vapid,
      nowMs: Date.parse('2026-12-09T12:00:00.000Z'),
    })
    const match = /^vapid t=([^,]+), k=(.+)$/.exec(authHeader)
    expect(match).not.toBeNull()
    const jwt = match![1]!
    const [h, p, s] = jwt.split('.')
    const claims = JSON.parse(decodeBase64Url(p!)!.toString('utf8')) as { aud: string; sub: string; exp: number }
    expect(claims.aud).toBe('https://fcm.googleapis.com')
    expect(claims.sub).toBe('mailto:alerts@sounding.app')

    const pubBytes = decodeBase64Url(vapid.publicKey)!
    const pubKey = createPublicKey({
      key: {
        kty: 'EC',
        crv: 'P-256',
        x: encodeBase64Url(pubBytes.subarray(1, 33)),
        y: encodeBase64Url(pubBytes.subarray(33, 65)),
      },
      format: 'jwk',
    })
    const verified = verify('sha256', Buffer.from(`${h}.${p}`, 'ascii'), { key: pubKey, dsaEncoding: 'ieee-p1363' }, decodeBase64Url(s!)!)
    expect(verified).toBe(true)

    const { ua, auth, subscription } = makeBrowserSubscription()
    const payload = JSON.stringify({ mint: ACT_MINT, symbol: 'ACT', movedPct: 6.5 })
    const encrypted = encryptWebPushPayload({
      payload,
      p256dh: subscription.keys.p256dh,
      auth: subscription.keys.auth,
    })
    expect(decryptRfc8291(encrypted, ua, auth)).toBe(payload)
  })

  it('validates HTTPS browser push hosts strictly and blocks arbitrary hosts, IPs, ports, and redirects', async () => {
    expect(validatePushEndpoint('https://fcm.googleapis.com/fcm/send/abc').ok).toBe(true)
    expect(validatePushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/abc').ok).toBe(true)
    expect(validatePushEndpoint('https://web.push.apple.com/QHS6').ok).toBe(true)
    expect(validatePushEndpoint('https://wns2-bn2p.notify.windows.com/w/?token=1').ok).toBe(true)

    expect(validatePushEndpoint('http://fcm.googleapis.com/fcm/send/abc').ok).toBe(false)
    expect(validatePushEndpoint('https://evil.example.com/webhook').ok).toBe(false)
    expect(validatePushEndpoint('https://127.0.0.1/push').ok).toBe(false)
    expect(validatePushEndpoint('https://169.254.169.254/latest/meta-data').ok).toBe(false)
    expect(validatePushEndpoint('https://fcm.googleapis.com:8443/fcm/send/abc').ok).toBe(false)
    expect(validatePushEndpoint('https://user:pass@fcm.googleapis.com/fcm/send/abc').ok).toBe(false)

    const { subscription } = makeBrowserSubscription()
    expect(validatePushSubscription(subscription).ok).toBe(true)
    expect(
      validatePushSubscription({ ...subscription, keys: { ...subscription.keys, auth: 'short' } }).ok,
    ).toBe(false)

    const vapid = { ...generateVapidKeys(), subject: 'mailto:alerts@sounding.app' }
    const redirectFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(null, { status: 302, headers: { location: 'https://evil.example/steal' } }),
    )
    const sendRes = await sendWebPushNotification({
      subscription,
      payload: '{"test":true}',
      vapid,
      fetchImpl: redirectFetch,
    })
    expect(sendRes.ok).toBe(false)
    expect(sendRes.error).toContain('redirect')
    expect(redirectFetch.mock.calls[0]?.[1]?.redirect).toBe('manual')
  })

  it('evaluates fresh timestamped observations, dedupes in threshold until back in range, and resets on baseline reset', () => {
    const baseRule = syncWatchRules([], [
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
    ])[0]!

    // Repeated baseline timestamp must NOT notify
    const repeatedBase = evaluateWatchRule(
      baseRule,
      { priceUsd: 1.1, updatedAt: '2026-12-09T09:59:00.000Z' },
      '2026-12-09T10:05:00.000Z',
    )
    expect(repeatedBase.shouldNotify).toBe(false)
    expect(repeatedBase.skipReason).toBe('not_newer_than_baseline')

    // Stale (>2h) observation must NOT notify
    const staleObs = evaluateWatchRule(
      baseRule,
      { priceUsd: 1.1, updatedAt: '2026-12-09T10:00:00.000Z' },
      '2026-12-09T13:00:00.000Z',
    )
    expect(staleObs.shouldNotify).toBe(false)
    expect(staleObs.skipReason).toBe('stale_observation')

    // Missing timestamp must NOT notify
    const missingTs = evaluateWatchRule(
      baseRule,
      { priceUsd: 1.1, updatedAt: null },
      '2026-12-09T10:05:00.000Z',
    )
    expect(missingTs.shouldNotify).toBe(false)

    // Fresh crossing (+6%) notifies once
    const firstCross = evaluateWatchRule(
      baseRule,
      { priceUsd: 1.06, updatedAt: '2026-12-09T10:04:00.000Z' },
      '2026-12-09T10:05:00.000Z',
    )
    expect(firstCross.shouldNotify).toBe(true)
    expect(firstCross.nextRule.inThresholdCrossed).toBe(true)

    // Repeated timestamp after crossing must NOT notify
    const repeatedAfter = evaluateWatchRule(
      firstCross.nextRule,
      { priceUsd: 1.08, updatedAt: '2026-12-09T10:04:00.000Z' },
      '2026-12-09T10:10:00.000Z',
    )
    expect(repeatedAfter.shouldNotify).toBe(false)

    // Fresh observation still outside threshold (+8%) is deduped
    const stillCrossed = evaluateWatchRule(
      firstCross.nextRule,
      { priceUsd: 1.08, updatedAt: '2026-12-09T10:09:00.000Z' },
      '2026-12-09T10:10:00.000Z',
    )
    expect(stillCrossed.shouldNotify).toBe(false)
    expect(stillCrossed.skipReason).toBe('deduped_in_threshold')

    // Back in range (+2%) re-arms without notifying
    const backInRange = evaluateWatchRule(
      stillCrossed.nextRule,
      { priceUsd: 1.02, updatedAt: '2026-12-09T10:14:00.000Z' },
      '2026-12-09T10:15:00.000Z',
    )
    expect(backInRange.shouldNotify).toBe(false)
    expect(backInRange.nextRule.inThresholdCrossed).toBe(false)

    // Re-entering threshold (-6%) notifies again once
    const reEntered = evaluateWatchRule(
      backInRange.nextRule,
      { priceUsd: 0.94, updatedAt: '2026-12-09T10:19:00.000Z' },
      '2026-12-09T10:20:00.000Z',
    )
    expect(reEntered.shouldNotify).toBe(true)
    expect(reEntered.nextRule.inThresholdCrossed).toBe(true)

    // Baseline reset clears latch
    const afterReset = syncWatchRules([reEntered.nextRule], [
      {
        mint: ACT_MINT,
        coinId: 'act-i-the-ai-prophecy',
        symbol: 'ACT',
        name: 'Act I',
        thresholdPct: 5,
        baseline: {
          priceUsd: 0.94,
          observedAt: '2026-12-09T10:25:00.000Z',
          upstreamUpdatedAt: '2026-12-09T10:19:00.000Z',
        },
        latest: null,
      },
    ])[0]!
    expect(afterReset.inThresholdCrossed).toBe(false)
  })

  it('enforces auth tokens, config non-leakage, watch sync, cron bounding, and expired subscription cleanup', async () => {
    const vapid = generateVapidKeys()
    const store = createMemoryPushStore()
    const env = {
      VAPID_PUBLIC_KEY: vapid.publicKey,
      VAPID_PRIVATE_KEY: vapid.privateKey,
      VAPID_SUBJECT: 'mailto:alerts@sounding.app',
      CRON_SECRET,
      COINGECKO_API_KEY: 'cg_super_secret_key',
    }

    // Unconfigured config returns available: false honestly
    const unconfRes = await handlePushConfigRequest(new Request('http://localhost/api/push/config'), { env: {} })
    expect(unconfRes.status).toBe(200)
    expect(await unconfRes.json()).toMatchObject({ available: false, vapidPublicKey: null })

    // Configured config exposes only public key
    const confRes = await handlePushConfigRequest(new Request('http://localhost/api/push/config'), { env, store })
    const confText = await confRes.text()
    expect(confText).toContain(vapid.publicKey)
    expect(confText).not.toContain(vapid.privateKey)
    expect(confText).not.toContain(CRON_SECRET)

    const { subscription, ua, auth } = makeBrowserSubscription('https://fcm.googleapis.com/fcm/send/sub-auth-test')
    const watch = {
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
    }

    // Subscribe with browser token A
    const subRes = await handlePushSubscriptionRequest(
      new Request('http://localhost/api/push/subscription', {
        method: 'POST',
        headers: { authorization: `Bearer ${BROWSER_TOKEN_A}`, 'content-type': 'application/json' },
        body: JSON.stringify({ subscription, watches: [watch] }),
      }),
      { env, store },
    )
    expect(subRes.status).toBe(200)

    // Browser token B cannot read, sync, or delete A's subscription
    const hijackPut = await handlePushSubscriptionRequest(
      new Request('http://localhost/api/push/subscription', {
        method: 'PUT',
        headers: { authorization: `Bearer ${BROWSER_TOKEN_B}`, 'content-type': 'application/json' },
        body: JSON.stringify({ endpoint: subscription.endpoint, watches: [] }),
      }),
      { env, store },
    )
    expect(hijackPut.status).toBe(403)

    // Unauthorized cron rejected
    const badCron = await handlePushCronRequest(new Request('http://localhost/api/push/cron', { method: 'POST' }), {
      env,
      store,
    })
    expect(badCron.status).toBe(401)

    // Cron tick queries CoinGecko once and pushes encrypted payload
    let attempts = 0
    let deliveredBody: string | undefined
    const mockFetch = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.includes('pro-api.coingecko.com/api/v3/simple/price')) {
        return new Response(
          JSON.stringify({
            'act-i-the-ai-prophecy': { usd: 1.12, last_updated_at: Math.floor(Date.parse('2026-12-09T10:04:00.000Z') / 1000) },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      if (url === subscription.endpoint) {
        if (++attempts === 1) return new Response(null, { status: 503 })
        deliveredBody = JSON.parse(decryptRfc8291(Buffer.from(init?.body as Uint8Array), ua, auth)).body
        return new Response(null, { status: 201 })
      }
      return new Response('unexpected', { status: 500 })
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
        now: () => new Date('2026-12-09T10:05:00.000Z'),
      },
    )
    expect(cronRes.status).toBe(200)
    const cronJson = (await cronRes.json()) as { notificationsSent: number; rulesEvaluated: number }
    expect(cronJson.notificationsSent).toBe(0)
    expect(cronJson.rulesEvaluated).toBe(1)
    expect(JSON.stringify(cronJson)).not.toContain(subscription.endpoint)
    expect(JSON.stringify(cronJson)).not.toContain(vapid.privateKey)
    expect(JSON.stringify(cronJson)).not.toContain('cg_super_secret_key')

    // Immediate second cron tick hits cooldown (429)
    const cooldownRes = await handlePushCronRequest(
      new Request('http://localhost/api/push/cron', {
        method: 'POST',
        headers: { authorization: `Bearer ${CRON_SECRET}` },
      }),
      { env, store, fetchImpl: mockFetch, now: () => new Date('2026-12-09T10:05:10.000Z') },
    )
    expect(cooldownRes.status).toBe(429)

    const repeatCron = await handlePushCronRequest(
      new Request('http://localhost/api/push/cron', {
        method: 'POST', headers: { authorization: `Bearer ${CRON_SECRET}` },
      }),
      { env, store, fetchImpl: mockFetch, now: () => new Date('2026-12-09T10:06:05.000Z'), skipCronLock: true },
    )
    expect(repeatCron.status).toBe(200)
    expect(await repeatCron.json()).toMatchObject({ notificationsSent: 1, rulesEvaluated: 1 })
    expect(deliveredBody).toBe('ACT moved +12.0% to $1.12 (vs. $1 baseline set Dec 9 UTC).')
    const dedupedCron = await handlePushCronRequest(new Request('http://localhost/api/push/cron', {
      method: 'POST', headers: { authorization: `Bearer ${CRON_SECRET}` },
    }), { env, store, fetchImpl: mockFetch, now: () => new Date('2026-12-09T10:07:05.000Z'), skipCronLock: true })
    expect(await dedupedCron.json()).toMatchObject({ notificationsSent: 0 })
    expect(attempts).toBe(2)

    // Browser A syncs delete + new watch, then push service returns 410 -> auto-pruned
    const syncDel = await handlePushSubscriptionRequest(
      new Request('http://localhost/api/push/subscription', {
        method: 'PUT',
        headers: { authorization: `Bearer ${BROWSER_TOKEN_A}`, 'content-type': 'application/json' },
        body: JSON.stringify({ endpoint: subscription.endpoint, watches: [{ ...watch, mint: KLED_MINT, coinId: 'kled-ai', symbol: 'KLED' }] }),
      }),
      { env, store },
    )
    expect(syncDel.status).toBe(200)

    const goneFetch = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('simple/price')) {
        return new Response(
          JSON.stringify({
            'kled-ai': { usd: 1.25, last_updated_at: Math.floor(Date.parse('2026-12-09T10:09:00.000Z') / 1000) },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      return new Response(null, { status: 410 })
    })
    const goneCron = await handlePushCronRequest(
      new Request('http://localhost/api/push/cron', {
        method: 'POST',
        headers: { authorization: `Bearer ${CRON_SECRET}` },
      }),
      {
        env,
        store,
        fetchImpl: goneFetch,
        now: () => new Date('2026-12-09T10:10:00.000Z'),
        skipCronLock: true,
      },
    )
    const goneJson = (await goneCron.json()) as { expiredRemoved: number }
    expect(goneJson.expiredRemoved).toBe(1)
    expect(await store.listSubscriptionIds(10)).toHaveLength(0)
  })

  it('persists via Upstash Redis REST pipeline and local file store, and works through Vite middleware', async () => {
    // Upstash REST pipeline contract check
    const redisMemory = new Map<string, string>()
    const redisSets = new Map<string, Set<string>>()
    const upstashFetch = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      expect(String(input)).toBe('https://example.upstash.io/pipeline')
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer upstash_secret')
      const cmds = JSON.parse(String(init?.body)) as unknown[][]
      const results = cmds.map((cmd) => {
        const op = String(cmd[0])
        if (op === 'EXISTS') return { result: redisMemory.has(String(cmd[1])) ? 1 : 0 }
        if (op === 'SCARD') return { result: redisSets.get(String(cmd[1]))?.size ?? 0 }
        if (op === 'SET') {
          redisMemory.set(String(cmd[1]), String(cmd[2]))
          return { result: 'OK' }
        }
        if (op === 'GET') return { result: redisMemory.get(String(cmd[1])) ?? null }
        if (op === 'SADD') {
          const s = redisSets.get(String(cmd[1])) ?? new Set<string>()
          s.add(String(cmd[2]))
          redisSets.set(String(cmd[1]), s)
          return { result: 1 }
        }
        if (op === 'SSCAN') {
          return { result: ['0', Array.from(redisSets.get(String(cmd[1])) ?? [])] }
        }
        if (op === 'DEL') {
          redisMemory.delete(String(cmd[1]))
          return { result: 1 }
        }
        if (op === 'SREM') {
          redisSets.get(String(cmd[1]))?.delete(String(cmd[2]))
          return { result: 1 }
        }
        return { result: null }
      })
      return new Response(JSON.stringify(results), { status: 200, headers: { 'content-type': 'application/json' } })
    })
    const upstashStore = createUpstashRedisStore({
      url: 'https://example.upstash.io',
      token: 'upstash_secret',
      fetchImpl: upstashFetch,
    })
    const { subscription } = makeBrowserSubscription('https://updates.push.services.mozilla.com/wpush/v2/sub-u')
    await upstashStore.putSubscription({
      subId: 'sub_u',
      tokenHash: 'th',
      keysAuthHash: 'ah',
      subscription,
      rules: [],
      createdAt: '2026-12-09T10:00:00.000Z',
      updatedAt: '2026-12-09T10:00:00.000Z',
    })
    expect(await upstashStore.listSubscriptionIds(10)).toEqual(['sub_u'])
    expect((await upstashStore.getSubscription('sub_u'))?.subscription.endpoint).toBe(subscription.endpoint)
    await upstashStore.deleteSubscription('sub_u')
    expect(await upstashStore.getSubscription('sub_u')).toBeNull()

    // Local file store + Vite middleware over real Node HTTP server
    const dir = mkdtempSync(join(tmpdir(), 'sounding-push-'))
    const storePath = join(dir, 'push-store.json')
    const vapid = generateVapidKeys()
    const middleware = createPushMiddleware({
      env: { VAPID_PUBLIC_KEY: vapid.publicKey, VAPID_PRIVATE_KEY: vapid.privateKey, CRON_SECRET },
      localStorePath: storePath,
    })
    const server = http.createServer((req, res) => {
      middleware(req, res, () => {
        res.statusCode = 404
        res.end('miss')
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const addr = server.address() as { port: number }
    try {
      const cfg = await fetch(`http://127.0.0.1:${addr.port}/api/push/config`)
      expect(cfg.status).toBe(200)
      expect(await cfg.json()).toMatchObject({ available: true, vapidPublicKey: vapid.publicKey, storageMode: 'local-file' })

      const postRes = await fetch(`http://127.0.0.1:${addr.port}/api/push/subscription`, {
        method: 'POST',
        headers: { authorization: `Bearer ${BROWSER_TOKEN_A}`, 'content-type': 'application/json' },
        body: JSON.stringify({ subscription, watches: [] }),
      })
      expect(postRes.status).toBe(200)

      // Verify durability from disk with a fresh store instance
      const freshStore = createLocalFilePushStore(storePath)
      expect(await freshStore.listSubscriptionIds(10)).toHaveLength(1)
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
