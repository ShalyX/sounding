/* Sounding Web Push Service Worker */
const SOLANA_MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
const RULE_ID_RE = /^[A-Za-z0-9:_-]{1,128}$/
const NON_PRICE_METRICS = new Set(['pool_reserve', 'holder_concentration', 'volume_spike'])
const VALID_UNITS = new Set(['usd', 'pct', 'x'])
const VALID_DIRECTIONS = new Set(['both', 'drop', 'rise', 'above', 'below'])

function sanitizeIso(value) {
  if (typeof value !== 'string' || !value.trim()) return null
  const ms = Date.parse(value)
  if (!Number.isFinite(ms)) return null
  return new Date(ms).toISOString()
}

function sanitizeFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function sanitizeMeasurement(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const value = sanitizeFiniteNumber(raw.value)
  const unit = typeof raw.unit === 'string' && VALID_UNITS.has(raw.unit) ? raw.unit : null
  const observedAt = sanitizeIso(raw.observedAt)
  if (value === null || !unit || !observedAt) return null
  const upstreamUpdatedAt = sanitizeIso(raw.upstreamUpdatedAt)
  const out = { value, unit, observedAt, upstreamUpdatedAt }
  if (typeof raw.label === 'string' && raw.label.trim()) {
    out.label = raw.label.trim().slice(0, 80)
  }
  const windowStartAt = sanitizeIso(raw.windowStartAt)
  const windowEndAt = sanitizeIso(raw.windowEndAt)
  if (windowStartAt) out.windowStartAt = windowStartAt
  if (windowEndAt) out.windowEndAt = windowEndAt
  return out
}

function buildCarriedAlert(raw, validMint) {
  if (!raw || typeof raw !== 'object' || !validMint) return null
  if (typeof raw.metric !== 'string' || !NON_PRICE_METRICS.has(raw.metric)) return null
  const ruleId = typeof raw.ruleId === 'string' && RULE_ID_RE.test(raw.ruleId.trim()) ? raw.ruleId.trim() : null
  const symbol = typeof raw.symbol === 'string' && raw.symbol.trim() ? raw.symbol.trim().slice(0, 24) : 'Sounding'
  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 80) : null
  const rawPool = typeof raw.poolAddress === 'string' ? raw.poolAddress.trim() : ''
  const poolAddress = SOLANA_MINT_RE.test(rawPool) ? rawPool : null
  const poolName = typeof raw.poolName === 'string' && raw.poolName.trim() ? raw.poolName.trim().slice(0, 80) : null
  const direction = typeof raw.direction === 'string' && VALID_DIRECTIONS.has(raw.direction) ? raw.direction : null
  const thresholdPct = sanitizeFiniteNumber(raw.thresholdPct)
  const thresholdMultiplier = sanitizeFiniteNumber(raw.thresholdMultiplier)
  const movedPct = sanitizeFiniteNumber(raw.movedPct)
  const spikeRatio = sanitizeFiniteNumber(raw.spikeRatio)
  const before = sanitizeMeasurement(raw.before)
  const after = sanitizeMeasurement(raw.after)
  const time = sanitizeIso(raw.time)
  const observedAt = sanitizeIso(raw.observedAt)
  const title = typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim().slice(0, 120) : null
  const body = typeof raw.body === 'string' && raw.body.trim() ? raw.body.trim().slice(0, 240) : null

  return {
    ruleId,
    metric: raw.metric,
    mint: validMint,
    symbol,
    name,
    poolAddress,
    poolName,
    direction,
    thresholdPct,
    thresholdMultiplier,
    movedPct,
    spikeRatio,
    before,
    after,
    time,
    observedAt,
    title,
    body,
  }
}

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
      const rawRuleId = payload && typeof payload.ruleId === 'string' ? payload.ruleId.trim() : ''
      const validRuleId = RULE_ID_RE.test(rawRuleId) ? rawRuleId : null
      const alert = buildCarriedAlert(payload, validMint)
      const data = alert
        ? { mint: validMint, targetHash, alert }
        : { mint: validMint, targetHash }
      const tag = validRuleId
        ? `sounding-watch-${validRuleId}`
        : validMint
          ? `sounding-watch-${validMint}`
          : 'sounding-watch-alert'

      await self.registration.showNotification(title, {
        body,
        icon: '/rip.svg',
        badge: '/rip.svg',
        tag,
        renotify: true,
        data,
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
  const alert = buildCarriedAlert(data.alert, validMint)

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
          ...(alert ? { alert } : {}),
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
        if (alert) {
          const openUrl = new URL(`/${targetHash}`, self.location.origin)
          openUrl.searchParams.set('push_alert', JSON.stringify(alert))
          await self.clients.openWindow(openUrl.toString())
        } else {
          await self.clients.openWindow(targetUrl)
        }
      }
    })(),
  )
})
