/* Sounding Web Push Service Worker */
const SOLANA_MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/

self.addEventListener('install', () => {
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})

self.addEventListener('push', (event) => {
  event.waitUntil(
    (async () => {
      let payload = null
      if (event.data) {
        try {
          payload = event.data.json()
        } catch {
          try {
            payload = { body: event.data.text() }
          } catch {
            payload = null
          }
        }
      }

      const rawMint = payload && typeof payload.mint === 'string' ? payload.mint.trim() : ''
      const validMint = SOLANA_MINT_RE.test(rawMint) ? rawMint : null
      const symbol =
        payload && typeof payload.symbol === 'string' && payload.symbol.trim()
          ? payload.symbol.trim().slice(0, 24)
          : 'Sounding'
      const title =
        payload && typeof payload.title === 'string' && payload.title.trim()
          ? payload.title.trim().slice(0, 120)
          : `${symbol} price alert`
      const body =
        payload && typeof payload.body === 'string' && payload.body.trim()
          ? payload.body.trim().slice(0, 240)
          : 'A watched Solana token crossed your threshold.'
      const targetHash = validMint ? `#/watch/${encodeURIComponent(validMint)}` : '#/watch'

      await self.registration.showNotification(title, {
        body,
        icon: '/rip.svg',
        badge: '/rip.svg',
        tag: validMint ? `sounding-watch-${validMint}` : 'sounding-watch-alert',
        renotify: true,
        data: {
          mint: validMint,
          targetHash,
        },
      })
    })(),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const data = event.notification.data && typeof event.notification.data === 'object' ? event.notification.data : {}
  const rawMint = typeof data.mint === 'string' ? data.mint.trim() : ''
  const validMint = SOLANA_MINT_RE.test(rawMint) ? rawMint : null
  const targetHash = validMint ? `#/watch/${encodeURIComponent(validMint)}` : '#/watch'
  const targetUrl = new URL(`/${targetHash}`, self.location.origin).toString()

  event.waitUntil(
    (async () => {
      const windowClients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      })
      const matching = windowClients.find((client) => client.url.startsWith(self.location.origin))
      if (matching) {
        await matching.focus()
        matching.postMessage({
          type: 'sounding:open-mint',
          mint: validMint,
          targetHash,
        })
        if ('navigate' in matching) {
          try {
            await matching.navigate(targetUrl)
          } catch {
            // Fallback handled by postMessage hash navigation in the open window.
          }
        }
        return
      }
      if (self.clients.openWindow) {
        await self.clients.openWindow(targetUrl)
      }
    })(),
  )
})
