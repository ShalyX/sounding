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
