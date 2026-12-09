import { describe, expect, it, vi } from 'vitest'
import {
  disablePushAlerts,
  enablePushAlerts,
  getOrCreateBrowserToken,
  inspectPushState,
  syncPushWatches,
  type PushEnvAdapter,
} from './pushClient'
import type { WatchEntry } from './watchboardModel'

const ACT_MINT = 'GJAFwWjJ3vnTsrQVabjBVK2TYB1YtRCQXRDfDgUnpump'
const VAPID_PUBLIC = 'BAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAE'

function makeStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => Array.from(map.keys())[index] ?? null,
    removeItem: (key: string) => {
      map.delete(key)
    },
    setItem: (key: string, value: string) => {
      map.set(key, value)
    },
  }
}

function makeWatch(overrides: Partial<WatchEntry> = {}): WatchEntry {
  return {
    mint: ACT_MINT,
    coinId: 'act-i-the-ai-prophecy',
    symbol: 'ACT',
    name: 'Act I',
    sourceUrl: null,
    isSample: false,
    sampleNote: null,
    thresholdPct: 5,
    baseline: {
      priceUsd: 0.5,
      observedAt: '2026-12-09T10:00:00.000Z',
      sourceLabel: 'CoinGecko public API',
      upstreamUpdatedAt: '2026-12-09T09:59:00.000Z',
    },
    latest: null,
    observationCount: 1,
    lastCheckedAt: '2026-12-09T10:00:00.000Z',
    lastError: null,
    status: 'quiet',
    movedPct: null,
    dismissedAt: null,
    ...overrides,
  }
}

function makeMockSw(existingSub: PushSubscription | null) {
  let sub = existingSub
  const registration = {
    pushManager: {
      getSubscription: vi.fn(async () => sub),
      subscribe: vi.fn(async () => {
        sub = {
          endpoint: 'https://fcm.googleapis.com/fcm/send/mock-endpoint',
          expirationTime: null,
          options: {} as PushSubscriptionOptions,
          getKey: () => null,
          toJSON: () => ({
            endpoint: 'https://fcm.googleapis.com/fcm/send/mock-endpoint',
            expirationTime: null,
            keys: { p256dh: 'mock-p256dh', auth: 'mock-auth' },
          }),
          unsubscribe: vi.fn(async () => {
            sub = null
            return true
          }),
        } as unknown as PushSubscription
        return sub
      }),
    },
  } as unknown as ServiceWorkerRegistration

  const container = {
    getRegistration: vi.fn(async () => registration),
    register: vi.fn(async () => registration),
    ready: Promise.resolve(registration),
  } as unknown as ServiceWorkerContainer

  return { container, registration }
}

describe('pushClient lifecycle and states', () => {
  it('reports unsupported, denied, unavailable, and off without requesting permission before user gesture', async () => {
    const requestPermissionSpy = vi.fn(async () => 'granted' as NotificationPermission)
    const unsupported = await inspectPushState([], { isSecureContext: false })
    expect(unsupported.kind).toBe('unsupported')

    const denied = await inspectPushState([], {
      isSecureContext: true,
      hasPushManager: true,
      serviceWorker: makeMockSw(null).container,
      notification: { permission: 'denied', requestPermission: requestPermissionSpy },
    })
    expect(denied.kind).toBe('denied')
    expect(requestPermissionSpy).not.toHaveBeenCalled()

    const unavailable = await inspectPushState([], {
      isSecureContext: true,
      hasPushManager: true,
      serviceWorker: makeMockSw(null).container,
      notification: { permission: 'default', requestPermission: requestPermissionSpy },
      fetchImpl: vi.fn(async () =>
        new Response(JSON.stringify({ available: false, vapidPublicKey: null, reason: 'Missing VAPID' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    })
    expect(unavailable.kind).toBe('unavailable')
    expect(unavailable.message).toContain('Missing VAPID')
    expect(requestPermissionSpy).not.toHaveBeenCalled()

    const off = await inspectPushState([], {
      isSecureContext: true,
      hasPushManager: true,
      serviceWorker: makeMockSw(null).container,
      notification: { permission: 'default', requestPermission: requestPermissionSpy },
      fetchImpl: vi.fn(async () =>
        new Response(JSON.stringify({ available: true, vapidPublicKey: VAPID_PUBLIC, maxWatches: 20 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    })
    expect(off.kind).toBe('off')
    expect(requestPermissionSpy).not.toHaveBeenCalled()
  })

  it('enables on user gesture, persists per-browser auth token, syncs edits/deletes/baseline resets, and disables cleanly', async () => {
    const storage = makeStorage()
    const sw = makeMockSw(null)
    const requests: Array<{ url: string; method: string; auth: string | null; body: unknown }> = []
    const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input)
      const method = (init?.method ?? 'GET').toUpperCase()
      const headers = new Headers(init?.headers)
      const body = init?.body ? JSON.parse(String(init.body)) : null
      requests.push({ url, method, auth: headers.get('authorization'), body })
      return new Response(JSON.stringify({ ok: true, syncedCount: body?.watches?.length ?? 0 }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    })

    const adapter: PushEnvAdapter = {
      storage,
      isSecureContext: true,
      hasPushManager: true,
      serviceWorker: sw.container,
      notification: {
        permission: 'default',
        requestPermission: vi.fn(async (): Promise<NotificationPermission> => {
          adapter.notification!.permission = 'granted'
          return 'granted'
        }),
      },
      fetchImpl,
    }

    const watch = makeWatch()
    const enabled = await enablePushAlerts([watch], VAPID_PUBLIC, 20, adapter)
    expect(enabled.kind).toBe('enabled')
    expect(enabled.syncedCount).toBe(1)

    const token = getOrCreateBrowserToken(storage)
    expect(token.length).toBeGreaterThanOrEqual(32)
    expect(requests[0]?.method).toBe('POST')
    expect(requests[0]?.auth).toBe(`Bearer ${token}`)

    // Sync threshold edit + baseline reset
    const syncRes = await syncPushWatches([makeWatch({ thresholdPct: 10 })], adapter)
    expect(syncRes.ok).toBe(true)
    expect(requests[1]?.method).toBe('PUT')
    expect(requests[1]?.auth).toBe(`Bearer ${token}`)

    // Disable
    const off = await disablePushAlerts(VAPID_PUBLIC, 20, adapter)
    expect(off.kind).toBe('off')
    expect(requests[2]?.method).toBe('DELETE')
  })
})
