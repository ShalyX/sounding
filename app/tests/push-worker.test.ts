import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { expect, it, vi } from 'vitest'

it('the shipping worker displays the push and opens its exact mint with no existing tabs', async () => {
  const mint = '1zJX5gRnjLgmTpq5sVwkq69mNDQkCemqoasyjaPW6jm'
  const listeners = new Map<string, (event: unknown) => void>()
  const showNotification = vi.fn(async () => {})
  const openWindow = vi.fn(async () => {})
  runInNewContext(readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8'), {
    URL,
    self: {
      location: { origin: 'https://sounding.example' },
      addEventListener: (event: string, cb: (event: unknown) => void) => listeners.set(event, cb),
      registration: { showNotification },
      clients: { matchAll: async () => [], openWindow },
    },
  })
  let work: Promise<unknown> | undefined
  const waitUntil = (promise: Promise<unknown>) => { work = promise }
  listeners.get('push')?.({ waitUntil, data: { json: () => ({ mint, title: 'KLED moved +8.20%' }) } })
  await work
  expect(showNotification).toHaveBeenCalledOnce()
  const [, options] = showNotification.mock.calls[0] as unknown as [string, {data: {mint: string; targetHash: string}}]
  expect(options.data.targetHash).toBe(`#/watch/${mint}`)
  listeners.get('notificationclick')?.({ waitUntil, notification: { close: vi.fn(), data: options.data } })
  await work
  expect(openWindow).toHaveBeenCalledExactlyOnceWith(`https://sounding.example/#/watch/${mint}`)
})

it('carries forward structural alert measurements across push, warm postMessage, and cold openWindow without colliding tags', async () => {
  const mint = 'GJAFwWjJ3vnTsrQVabjBVK2TYB1YtRCQXRDfDgUnpump'
  const poolAddress = '58oQChx4yWmvKdwLLZzBi4ChoCc2fqCUWBkwMihLYQo2'
  const listeners = new Map<string, (event: unknown) => void>()
  const showNotification = vi.fn(async () => {})
  const openWindow = vi.fn(async () => {})
  const focus = vi.fn(async () => {})
  const postMessage = vi.fn()
  const navigate = vi.fn(async () => {})
  let windowClients: unknown[] = []

  runInNewContext(readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8'), {
    URL,
    self: {
      location: { origin: 'https://sounding.example' },
      addEventListener: (event: string, cb: (event: unknown) => void) => listeners.set(event, cb),
      registration: { showNotification },
      clients: { matchAll: async () => windowClients, openWindow },
    },
  })

  let work: Promise<unknown> | undefined
  const waitUntil = (promise: Promise<unknown>) => { work = promise }
  const payload = {
    type: 'watch-rule',
    ruleId: `${mint}:pool_reserve:${poolAddress}`,
    metric: 'pool_reserve',
    mint,
    symbol: 'ACT',
    name: 'Act I',
    poolAddress,
    poolName: 'ACT / SOL',
    direction: 'drop',
    thresholdPct: 20,
    movedPct: -25,
    before: { value: 100000, unit: 'usd', observedAt: '2026-12-09T10:00:00.000Z', upstreamUpdatedAt: null },
    after: { value: 75000, unit: 'usd', observedAt: '2026-12-09T12:00:00.000Z', upstreamUpdatedAt: '2026-12-09T11:59:00.000Z' },
    time: '2026-12-09T11:59:00.000Z',
    observedAt: '2026-12-09T12:00:00.000Z',
    title: 'ACT pool reserve -25.00%',
    body: 'Pool ACT / SOL moved -25.00% ($75,000 vs $100,000, -20% rule).',
  }

  listeners.get('push')?.({ waitUntil, data: { json: () => payload } })
  await work
  expect(showNotification).toHaveBeenCalledOnce()
  const [, options] = showNotification.mock.calls[0] as unknown as [string, { tag: string; data: { mint: string; targetHash: string; alert?: Record<string, unknown> } }]
  expect(options.tag).toBe(`sounding-watch-${payload.ruleId}`)
  expect(options.data.targetHash).toBe(`#/watch/${mint}`)
  expect(options.data.alert).toMatchObject({
    ruleId: payload.ruleId,
    metric: 'pool_reserve',
    poolAddress,
    before: { value: 100000, unit: 'usd' },
    after: { value: 75000, unit: 'usd' },
    time: '2026-12-09T11:59:00.000Z',
  })

  // Warm client tap-through posts structural alert over postMessage and navigates hash-only
  windowClients = [{ url: 'https://sounding.example/#/watch', focus, postMessage, navigate }]
  listeners.get('notificationclick')?.({ waitUntil, notification: { close: vi.fn(), data: options.data } })
  await work
  expect(focus).toHaveBeenCalledOnce()
  expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({
    type: 'sounding:open-mint',
    mint,
    targetHash: `#/watch/${mint}`,
    alert: expect.objectContaining({ metric: 'pool_reserve', poolAddress, before: expect.objectContaining({ value: 100000 }) }),
  }))
  expect(navigate).toHaveBeenCalledWith(`https://sounding.example/#/watch/${mint}`)

  // Cold tap-through carries structural alert in search param while keeping #/watch/<mint> hash
  windowClients = []
  listeners.get('notificationclick')?.({ waitUntil, notification: { close: vi.fn(), data: options.data } })
  await work
  expect(openWindow).toHaveBeenCalledOnce()
  const [opened] = (openWindow.mock.calls as ReadonlyArray<readonly unknown[]>)[0] ?? []
  if (typeof opened !== 'string') throw new Error('Expected the service worker to open a URL')
  const openedUrl = new URL(opened)
  expect(openedUrl.hash).toBe(`#/watch/${mint}`)
  const carried = JSON.parse(openedUrl.searchParams.get('push_alert') ?? 'null')
  expect(carried).toMatchObject({
    metric: 'pool_reserve',
    mint,
    before: { value: 100000, unit: 'usd' },
    after: { value: 75000, unit: 'usd' },
  })
})
