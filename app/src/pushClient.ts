import { isValidSolanaMint, type WatchEntry } from './watchboardModel'

export const PUSH_TOKEN_STORAGE_KEY = 'sounding.push.token.v1'
export const PUSH_OPTIN_STORAGE_KEY = 'sounding.push.enabled.v1'
export const MAX_SYNCED_WATCHES = 20
const BROWSER_TOKEN_RE = /^[A-Za-z0-9_-]{32,128}$/

export type PushStatusKind =
  | 'checking'
  | 'unsupported'
  | 'unavailable'
  | 'denied'
  | 'off'
  | 'enabling'
  | 'disabling'
  | 'enabled'
  | 'error'

export interface PushStateSnapshot {
  kind: PushStatusKind
  vapidPublicKey: string | null
  maxWatches: number
  message: string
  syncedCount: number
}

export interface SerializedPushWatch {
  mint: string
  coinId: string | null
  symbol: string
  name: string
  thresholdPct: number
  baseline: {
    priceUsd: number
    observedAt: string
    upstreamUpdatedAt: string | null
  } | null
  latest: {
    priceUsd: number
    observedAt: string
    upstreamUpdatedAt: string | null
  } | null
}

export interface PushConfigResponse {
  available: boolean
  vapidPublicKey: string | null
  maxWatches: number
  reason?: string
}

export interface PushEnvAdapter {
  fetchImpl?: typeof fetch
  storage?: Storage | null
  isSecureContext?: boolean
  serviceWorker?: ServiceWorkerContainer
  hasPushManager?: boolean
  notification?: {
    permission: NotificationPermission
    requestPermission: () => Promise<NotificationPermission>
  }
}

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) {
    binary += String.fromCharCode(byte)
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

export function urlBase64ToUint8Array(base64Url: string): Uint8Array<ArrayBuffer> {
  const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/')
  const pad = base64.length % 4 === 0 ? '' : '='.repeat(4 - (base64.length % 4))
  const raw = atob(base64 + pad)
  const buffer = new ArrayBuffer(raw.length)
  const output = new Uint8Array(buffer)
  for (let i = 0; i < raw.length; i += 1) {
    output[i] = raw.charCodeAt(i)
  }
  return output
}

export function getOrCreateBrowserToken(storage: Storage | null | undefined): string {
  if (storage) {
    try {
      const existing = storage.getItem(PUSH_TOKEN_STORAGE_KEY)
      if (existing && BROWSER_TOKEN_RE.test(existing)) {
        return existing
      }
    } catch {
      // Ignore storage access errors
    }
  }
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  const generated = encodeBase64Url(bytes)
  if (storage) {
    try {
      storage.setItem(PUSH_TOKEN_STORAGE_KEY, generated)
    } catch {
      // Ignore quota errors
    }
  }
  return generated
}

function getStoredOptIn(storage: Storage | null | undefined): boolean {
  if (!storage) return false
  try {
    return storage.getItem(PUSH_OPTIN_STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

function setStoredOptIn(storage: Storage | null | undefined, enabled: boolean): void {
  if (!storage) return
  try {
    if (enabled) storage.setItem(PUSH_OPTIN_STORAGE_KEY, '1')
    else storage.removeItem(PUSH_OPTIN_STORAGE_KEY)
  } catch {
    // Ignore storage errors
  }
}

export function serializeWatchesForPush(watches: readonly WatchEntry[]): SerializedPushWatch[] {
  return watches.slice(0, MAX_SYNCED_WATCHES).map((w) => ({
    mint: w.mint,
    coinId: w.coinId,
    symbol: w.symbol,
    name: w.name,
    thresholdPct: w.thresholdPct,
    baseline: w.baseline
      ? {
          priceUsd: w.baseline.priceUsd,
          observedAt: w.baseline.observedAt,
          upstreamUpdatedAt: w.baseline.upstreamUpdatedAt,
        }
      : null,
    latest: w.latest
      ? {
          priceUsd: w.latest.priceUsd,
          observedAt: w.latest.observedAt,
          upstreamUpdatedAt: w.latest.upstreamUpdatedAt,
        }
      : null,
  }))
}

export function fingerprintPushWatches(watches: readonly WatchEntry[]): string {
  return JSON.stringify(serializeWatchesForPush(watches))
}

function resolveAdapter(adapter: PushEnvAdapter = {}) {
  const hasWindow = typeof window !== 'undefined'
  const hasNav = typeof navigator !== 'undefined'
  const rawFetch = adapter.fetchImpl ?? globalThis.fetch
  const fetchImpl: typeof fetch = (input, init) => rawFetch(input, init)
  return {
    fetchImpl,
    storage: adapter.storage !== undefined ? adapter.storage : hasWindow ? window.localStorage : null,
    isSecureContext: adapter.isSecureContext !== undefined ? adapter.isSecureContext : hasWindow ? window.isSecureContext : false,
    serviceWorker: adapter.serviceWorker ?? (hasNav && 'serviceWorker' in navigator ? navigator.serviceWorker : undefined),
    hasPushManager: adapter.hasPushManager !== undefined ? adapter.hasPushManager : hasWindow && 'PushManager' in window,
    notification:
      adapter.notification ??
      (hasWindow && 'Notification' in window
        ? {
            permission: Notification.permission,
            requestPermission: () => Notification.requestPermission(),
          }
        : undefined),
  }
}

async function findPushRegistration(
  sw: ServiceWorkerContainer,
  waitIfOptedIn: boolean,
): Promise<ServiceWorkerRegistration | undefined> {
  const direct = await sw.getRegistration('/')
  if (direct) return direct
  if (typeof sw.getRegistrations === 'function') {
    const all = await sw.getRegistrations()
    const match = all.find((reg) => reg.scope.endsWith('/')) ?? all[0]
    if (match) return match
  }
  if (waitIfOptedIn && sw.ready) {
    return await Promise.race([
      sw.ready,
      new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 1500)),
    ])
  }
  return undefined
}

export function isWebPushSupported(adapter: PushEnvAdapter = {}): boolean {
  const env = resolveAdapter(adapter)
  return Boolean(env.isSecureContext && env.serviceWorker && env.hasPushManager && env.notification)
}

export async function fetchPushConfig(fetchImpl: typeof fetch = globalThis.fetch): Promise<PushConfigResponse> {
  try {
    const response = await fetchImpl('/api/push/config', {
      method: 'GET',
      headers: { accept: 'application/json' },
    })
    const contentType = response.headers.get('content-type')?.toLowerCase() ?? ''
    if (!contentType.includes('application/json')) {
      return {
        available: false,
        vapidPublicKey: null,
        maxWatches: MAX_SYNCED_WATCHES,
        reason: 'Push alerts endpoint is not reachable in this environment.',
      }
    }
    const body = (await response.json()) as Partial<PushConfigResponse>
    if (!response.ok || !body.available || !body.vapidPublicKey) {
      return {
        available: false,
        vapidPublicKey: null,
        maxWatches: typeof body.maxWatches === 'number' ? body.maxWatches : MAX_SYNCED_WATCHES,
        reason: body.reason ?? 'Background push alerts are not configured on this server.',
      }
    }
    return {
      available: true,
      vapidPublicKey: body.vapidPublicKey,
      maxWatches: typeof body.maxWatches === 'number' ? body.maxWatches : MAX_SYNCED_WATCHES,
    }
  } catch {
    return {
      available: false,
      vapidPublicKey: null,
      maxWatches: MAX_SYNCED_WATCHES,
      reason: 'Could not reach the push alert service.',
    }
  }
}

export async function inspectPushState(
  watches: readonly WatchEntry[],
  adapter: PushEnvAdapter = {},
): Promise<PushStateSnapshot> {
  const env = resolveAdapter(adapter)
  if (!isWebPushSupported(adapter)) {
    return {
      kind: 'unsupported',
      vapidPublicKey: null,
      maxWatches: MAX_SYNCED_WATCHES,
      message: 'This browser or insecure context does not support Web Push.',
      syncedCount: 0,
    }
  }

  if (env.notification!.permission === 'denied') {
    return {
      kind: 'denied',
      vapidPublicKey: null,
      maxWatches: MAX_SYNCED_WATCHES,
      message: 'Notifications are blocked in browser settings. Allow notifications for this site to enable alerts.',
      syncedCount: 0,
    }
  }

  const config = await fetchPushConfig(env.fetchImpl)
  if (!config.available || !config.vapidPublicKey) {
    return {
      kind: 'unavailable',
      vapidPublicKey: null,
      maxWatches: config.maxWatches,
      message: config.reason ?? 'Background push alerts are not configured on this server.',
      syncedCount: 0,
    }
  }

  if (env.notification!.permission !== 'granted') {
    return {
      kind: 'off',
      vapidPublicKey: config.vapidPublicKey,
      maxWatches: config.maxWatches,
      message: 'Get browser alerts when a watched token crosses its threshold, even with this tab closed.',
      syncedCount: 0,
    }
  }

  const registration = await findPushRegistration(env.serviceWorker!, getStoredOptIn(env.storage))
  const subscription = registration ? await registration.pushManager.getSubscription() : null
  if (!subscription) {
    return {
      kind: 'off',
      vapidPublicKey: config.vapidPublicKey,
      maxWatches: config.maxWatches,
      message: 'Get browser alerts when a watched token crosses its threshold, even with this tab closed.',
      syncedCount: 0,
    }
  }

  const token = getOrCreateBrowserToken(env.storage)
  try {
    const statusRes = await env.fetchImpl('/api/push/subscription', {
      method: 'GET',
      headers: {
        authorization: `Bearer ${token}`,
        'x-sounding-push-endpoint': subscription.endpoint,
      },
    })
    if (statusRes.ok) {
      const body = (await statusRes.json()) as { watchCount?: number }
      setStoredOptIn(env.storage, true)
      return {
        kind: 'enabled',
        vapidPublicKey: config.vapidPublicKey,
        maxWatches: config.maxWatches,
        message: `Background alerts on for ${watches.length} watched ${watches.length === 1 ? 'token' : 'tokens'}.`,
        syncedCount: typeof body.watchCount === 'number' ? body.watchCount : watches.length,
      }
    }
    if (statusRes.status === 404 && getStoredOptIn(env.storage)) {
      const synced = await postSubscription(subscription, watches, token, env.fetchImpl)
      if (synced.ok) {
        return {
          kind: 'enabled',
          vapidPublicKey: config.vapidPublicKey,
          maxWatches: config.maxWatches,
          message: `Background alerts on for ${watches.length} watched ${watches.length === 1 ? 'token' : 'tokens'}.`,
          syncedCount: synced.syncedCount,
        }
      }
    }
  } catch {
    // Fall through to off/unavailable gracefully
  }

  return {
    kind: 'off',
    vapidPublicKey: config.vapidPublicKey,
    maxWatches: config.maxWatches,
    message: 'Get browser alerts when a watched token crosses its threshold, even with this tab closed.',
    syncedCount: 0,
  }
}

async function postSubscription(
  subscription: PushSubscription,
  watches: readonly WatchEntry[],
  token: string,
  fetchImpl: typeof fetch,
): Promise<{ ok: true; syncedCount: number } | { ok: false; error: string }> {
  const response = await fetchImpl('/api/push/subscription', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      subscription: subscription.toJSON(),
      watches: serializeWatchesForPush(watches),
    }),
  })
  const data = (await response.json().catch(() => ({}))) as { syncedCount?: number; error?: string }
  if (!response.ok) {
    return { ok: false, error: data.error ?? `Push registration failed (HTTP ${response.status}).` }
  }
  return { ok: true, syncedCount: typeof data.syncedCount === 'number' ? data.syncedCount : watches.length }
}

export async function enablePushAlerts(
  watches: readonly WatchEntry[],
  vapidPublicKey: string,
  maxWatches: number,
  adapter: PushEnvAdapter = {},
): Promise<PushStateSnapshot> {
  const env = resolveAdapter(adapter)
  if (!isWebPushSupported(adapter)) {
    return {
      kind: 'unsupported',
      vapidPublicKey: null,
      maxWatches,
      message: 'This browser does not support Web Push.',
      syncedCount: 0,
    }
  }

  const permission = await env.notification!.requestPermission()
  if (permission === 'denied') {
    setStoredOptIn(env.storage, false)
    return {
      kind: 'denied',
      vapidPublicKey: null,
      maxWatches,
      message: 'Notifications are blocked in browser settings. Allow notifications for this site to enable alerts.',
      syncedCount: 0,
    }
  }
  if (permission !== 'granted') {
    return {
      kind: 'off',
      vapidPublicKey,
      maxWatches,
      message: 'Notification permission was not granted.',
      syncedCount: 0,
    }
  }

  try {
    const registration = await env.serviceWorker!.register('/sw.js', { scope: '/' })
    await env.serviceWorker!.ready
    let subscription = await registration.pushManager.getSubscription()
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
      })
    }
    const token = getOrCreateBrowserToken(env.storage)
    const saved = await postSubscription(subscription, watches, token, env.fetchImpl)
    if (!saved.ok) {
      return {
        kind: 'error',
        vapidPublicKey,
        maxWatches,
        message: saved.error,
        syncedCount: 0,
      }
    }
    setStoredOptIn(env.storage, true)
    return {
      kind: 'enabled',
      vapidPublicKey,
      maxWatches,
      message: `Background alerts on for ${watches.length} watched ${watches.length === 1 ? 'token' : 'tokens'}.`,
      syncedCount: saved.syncedCount,
    }
  } catch (error: unknown) {
    const reason = error instanceof Error && error.message ? error.message : 'Could not enable browser push alerts.'
    return {
      kind: 'error',
      vapidPublicKey,
      maxWatches,
      message: reason,
      syncedCount: 0,
    }
  }
}

export async function disablePushAlerts(
  vapidPublicKey: string | null,
  maxWatches: number,
  adapter: PushEnvAdapter = {},
): Promise<PushStateSnapshot> {
  const env = resolveAdapter(adapter)
  const token = getOrCreateBrowserToken(env.storage)
  setStoredOptIn(env.storage, false)
  try {
    const registration = await env.serviceWorker?.getRegistration('/')
    const subscription = registration ? await registration.pushManager.getSubscription() : null
    if (subscription) {
      await env.fetchImpl('/api/push/subscription', {
        method: 'DELETE',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ endpoint: subscription.endpoint }),
      }).catch(() => undefined)
      await subscription.unsubscribe().catch(() => false)
    }
  } catch {
    // Ensure UI still transitions cleanly to off
  }
  return {
    kind: 'off',
    vapidPublicKey,
    maxWatches,
    message: 'Background alerts are off. Turn on to receive alerts when this tab is closed.',
    syncedCount: 0,
  }
}

export async function syncPushWatches(
  watches: readonly WatchEntry[],
  adapter: PushEnvAdapter = {},
): Promise<{ ok: boolean; syncedCount: number }> {
  const env = resolveAdapter(adapter)
  if (!isWebPushSupported(adapter) || env.notification?.permission !== 'granted') {
    return { ok: false, syncedCount: 0 }
  }
  const registration = await findPushRegistration(env.serviceWorker!, getStoredOptIn(env.storage))
  const subscription = registration ? await registration.pushManager.getSubscription() : null
  if (!subscription) {
    return { ok: false, syncedCount: 0 }
  }
  const token = getOrCreateBrowserToken(env.storage)
  const response = await env.fetchImpl('/api/push/subscription', {
    method: 'PUT',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      endpoint: subscription.endpoint,
      watches: serializeWatchesForPush(watches),
    }),
  })
  if (response.status === 404) {
    const reRegistered = await postSubscription(subscription, watches, token, env.fetchImpl)
    return { ok: reRegistered.ok, syncedCount: reRegistered.ok ? reRegistered.syncedCount : 0 }
  }
  if (!response.ok) {
    return { ok: false, syncedCount: 0 }
  }
  const body = (await response.json().catch(() => ({}))) as { syncedCount?: number }
  return { ok: true, syncedCount: typeof body.syncedCount === 'number' ? body.syncedCount : watches.length }
}

export function installServiceWorkerMintNavigation(): () => void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return () => {}
  }
  const onMessage = (event: MessageEvent) => {
    const data = event.data as { type?: string; mint?: string } | null
    if (data?.type !== 'sounding:open-mint') return
    const mint = typeof data.mint === 'string' ? data.mint.trim() : ''
    const targetHash = isValidSolanaMint(mint) ? `#/watch/${encodeURIComponent(mint)}` : '#/watch'
    if (window.location.hash !== targetHash) {
      window.location.hash = targetHash
    }
  }
  navigator.serviceWorker.addEventListener('message', onMessage)
  return () => navigator.serviceWorker.removeEventListener('message', onMessage)
}
