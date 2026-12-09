import {
  evaluateWatchRule,
  type CoinGeckoPriceObservation,
  type StoredWatchRule,
} from './pushEvaluator.js'
import type { PushStore, StoredSubscriptionRecord } from './pushStore.js'
import { COINGECKO_ID_RE, SOLANA_MINT_RE, type EndpointValidationOptions } from './pushValidation.js'
import { sendWebPushNotification, type VapidConfig } from './webPush.js'

const COINGECKO_PUBLIC_API_BASE = 'https://api.coingecko.com/api/v3'
const COINGECKO_PRO_API_BASE = 'https://pro-api.coingecko.com/api/v3'

export const MAX_SUBSCRIPTIONS_PER_TICK = 100
export const MAX_COINGECKO_BATCHES_PER_TICK = 10
export const MAX_PUSHES_PER_TICK = 100
export const MAX_TICK_DURATION_MS = 20_000
export const CRON_COOLDOWN_SECONDS = 55
const COINGECKO_BATCH_SIZE = 20
const COINGECKO_TIMEOUT_MS = 12_000

export interface CronTickOptions {
  store: PushStore
  vapid: VapidConfig
  env?: Record<string, string | undefined>
  fetchImpl?: typeof fetch
  endpointOptions?: EndpointValidationOptions
  now?: () => Date
  maxUpstreamAgeMs?: number
  skipLock?: boolean
}

export interface CronTickReport {
  ok: boolean
  skippedDueToLock?: boolean
  checkedAt: string
  subscriptionsScanned: number
  tokensQueried: number
  rulesEvaluated: number
  notificationsSent: number
  expiredRemoved: number
  errors: number
  stoppedEarlyReason?: string
}

function formatUsd(value: number): string {
  if (!Number.isFinite(value)) return '$0'
  if (value >= 1) return `$${value.toLocaleString('en-US', { maximumFractionDigits: 4 })}`
  return `$${value.toPrecision(4)}`
}

function buildCoinGeckoConfig(env: Record<string, string | undefined>): {
  apiBase: string
  headers: Headers
} {
  const proKey = env.COINGECKO_API_KEY?.trim()
  const demoKey = env.COINGECKO_DEMO_API_KEY?.trim()
  const headers = new Headers({ accept: 'application/json' })
  if (proKey && proKey !== 'your_key_here') {
    headers.set('x-cg-pro-api-key', proKey)
    return { apiBase: COINGECKO_PRO_API_BASE, headers }
  }
  if (demoKey && demoKey !== 'your_key_here') {
    headers.set('x-cg-demo-api-key', demoKey)
    return { apiBase: COINGECKO_PUBLIC_API_BASE, headers }
  }
  return { apiBase: COINGECKO_PUBLIC_API_BASE, headers }
}

function parseQuoteEntry(entry: unknown): CoinGeckoPriceObservation {
  if (!entry || typeof entry !== 'object') {
    return { priceUsd: null, updatedAt: null }
  }
  const obj = entry as Record<string, unknown>
  const priceUsd = typeof obj.usd === 'number' && Number.isFinite(obj.usd) && obj.usd > 0 ? obj.usd : null
  const rawUpdated =
    typeof obj.last_updated_at === 'number' && Number.isFinite(obj.last_updated_at)
      ? obj.last_updated_at
      : null
  const updatedAt = rawUpdated !== null && rawUpdated > 0 ? new Date(rawUpdated * 1000).toISOString() : null
  return { priceUsd, updatedAt }
}

export async function fetchCoinGeckoQuotes(
  keys: { coinIds: string[]; mints: string[] },
  options: { env?: Record<string, string | undefined>; fetchImpl?: typeof fetch } = {},
): Promise<{ quotes: Record<string, CoinGeckoPriceObservation>; batchesUsed: number; errors: number }> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  const env = options.env ?? (typeof process !== 'undefined' ? process.env : {})
  const { apiBase, headers } = buildCoinGeckoConfig(env)

  const cleanIds = Array.from(new Set(keys.coinIds.filter((id) => COINGECKO_ID_RE.test(id))))
  const cleanMints = Array.from(new Set(keys.mints.filter((m) => SOLANA_MINT_RE.test(m))))

  const requests: Array<{ kind: 'id' | 'mint'; items: string[] }> = []
  for (let i = 0; i < cleanIds.length; i += COINGECKO_BATCH_SIZE) {
    requests.push({ kind: 'id', items: cleanIds.slice(i, i + COINGECKO_BATCH_SIZE) })
  }
  for (let i = 0; i < cleanMints.length; i += COINGECKO_BATCH_SIZE) {
    requests.push({ kind: 'mint', items: cleanMints.slice(i, i + COINGECKO_BATCH_SIZE) })
  }

  const bounded = requests.slice(0, MAX_COINGECKO_BATCHES_PER_TICK)
  const quotes: Record<string, CoinGeckoPriceObservation> = {}
  let errors = 0

  for (const batch of bounded) {
    const url =
      batch.kind === 'id'
        ? new URL(
            `${apiBase}/simple/price?ids=${encodeURIComponent(batch.items.join(','))}&vs_currencies=usd&include_last_updated_at=true`,
          )
        : new URL(
            `${apiBase}/simple/token_price/solana?contract_addresses=${encodeURIComponent(batch.items.join(','))}&vs_currencies=usd&include_last_updated_at=true`,
          )
    try {
      const res = await fetchImpl(url.toString(), {
        method: 'GET',
        headers,
        redirect: 'manual',
        signal: AbortSignal.timeout(COINGECKO_TIMEOUT_MS),
      })
      if (!res.ok) {
        errors += 1
        continue
      }
      const data = (await res.json()) as Record<string, unknown>
      if (!data || typeof data !== 'object') {
        errors += 1
        continue
      }
      if (batch.kind === 'id') {
        for (const id of batch.items) {
          quotes[id] = parseQuoteEntry(data[id])
        }
      } else {
        const lowerMap = new Map<string, unknown>()
        for (const [k, v] of Object.entries(data)) {
          lowerMap.set(k.toLowerCase(), v)
        }
        for (const mint of batch.items) {
          quotes[mint] = parseQuoteEntry(data[mint] ?? lowerMap.get(mint.toLowerCase()))
        }
      }
    } catch {
      errors += 1
    }
  }

  return { quotes, batchesUsed: bounded.length, errors }
}

export async function runPushCronTick(options: CronTickOptions): Promise<CronTickReport> {
  const nowFn = options.now ?? (() => new Date())
  const wallStartMs = Date.now()
  const startedAt = nowFn()
  const startedMs = startedAt.getTime()
  const checkedAt = startedAt.toISOString()

  if (!options.skipLock) {
    const acquired = await options.store.acquireCronLock(CRON_COOLDOWN_SECONDS)
    if (!acquired) {
      return {
        ok: false,
        skippedDueToLock: true,
        checkedAt,
        subscriptionsScanned: 0,
        tokensQueried: 0,
        rulesEvaluated: 0,
        notificationsSent: 0,
        expiredRemoved: 0,
        errors: 0,
      }
    }
  }

  const subIds = await options.store.listSubscriptionIds(MAX_SUBSCRIPTIONS_PER_TICK)
  const records: StoredSubscriptionRecord[] = []
  for (const subId of subIds) {
    if (Date.now() - wallStartMs > MAX_TICK_DURATION_MS) break
    const rec = await options.store.getSubscription(subId)
    if (rec && rec.rules.length > 0) {
      records.push(rec)
    }
  }

  const coinIds = new Set<string>()
  const mints = new Set<string>()
  for (const rec of records) {
    for (const rule of rec.rules) {
      if (!rule.baseline) continue
      if (rule.coinId) coinIds.add(rule.coinId)
      else mints.add(rule.mint)
    }
  }

  const tokensQueried = coinIds.size + mints.size
  if (tokensQueried === 0) {
    return {
      ok: true,
      checkedAt,
      subscriptionsScanned: records.length,
      tokensQueried: 0,
      rulesEvaluated: 0,
      notificationsSent: 0,
      expiredRemoved: 0,
      errors: 0,
    }
  }

  const { quotes, errors: cgErrors } = await fetchCoinGeckoQuotes(
    { coinIds: Array.from(coinIds), mints: Array.from(mints) },
    { env: options.env, fetchImpl: options.fetchImpl },
  )

  let rulesEvaluated = 0
  let notificationsSent = 0
  let expiredRemoved = 0
  let errors = cgErrors
  let stoppedEarlyReason: string | undefined

  for (const rec of records) {
    if (Date.now() - wallStartMs > MAX_TICK_DURATION_MS) {
      stoppedEarlyReason = 'time_budget'
      break
    }
    if (notificationsSent >= MAX_PUSHES_PER_TICK) {
      stoppedEarlyReason = 'push_budget'
      break
    }

    let subscriptionExpired = false
    let changed = false
    const nextRules: StoredWatchRule[] = []

    for (const rule of rec.rules) {
      const quoteKey = rule.coinId ?? rule.mint
      const quote = quotes[quoteKey] ?? null
      const evaluation = evaluateWatchRule(rule, quote, checkedAt, {
        maxUpstreamAgeMs: options.maxUpstreamAgeMs,
      })
      rulesEvaluated += 1

      let finalRule = evaluation.nextRule
      if (evaluation.shouldNotify && !subscriptionExpired && notificationsSent < MAX_PUSHES_PER_TICK && quote?.priceUsd && rule.baseline) {
        const movedPct = evaluation.movedPct ?? 0
        const sign = movedPct >= 0 ? '+' : ''
        const payload = JSON.stringify({
          type: 'price-threshold',
          mint: rule.mint,
          symbol: rule.symbol,
          name: rule.name,
          movedPct,
          priceUsd: quote.priceUsd,
          baselinePriceUsd: rule.baseline.priceUsd,
          thresholdPct: rule.thresholdPct,
          observedAt: checkedAt,
          title: `${rule.symbol} moved ${sign}${movedPct.toFixed(2)}%`,
          body: `Crossed ±${rule.thresholdPct}% rule (${formatUsd(quote.priceUsd)} vs ${formatUsd(rule.baseline.priceUsd)} baseline).`,
          url: `/#/watch/${encodeURIComponent(rule.mint)}`,
        })

        const pushResult = await sendWebPushNotification({
          subscription: rec.subscription,
          payload,
          vapid: options.vapid,
          fetchImpl: options.fetchImpl,
          endpointOptions: options.endpointOptions,
          nowMs: startedMs,
        })

        if (pushResult.ok) {
          notificationsSent += 1
        } else if (pushResult.expired) {
          subscriptionExpired = true
          expiredRemoved += 1
        } else {
          errors += 1
          // Preserve prior latch if transient push send failed so a later fresh observation can retry.
          finalRule = {
            ...evaluation.nextRule,
            inThresholdCrossed: rule.inThresholdCrossed,
            lastNotifiedAt: rule.lastNotifiedAt,
            lastError: pushResult.error ?? 'Push delivery failed.',
          }
        }
      }

      if (JSON.stringify(finalRule) !== JSON.stringify(rule)) {
        changed = true
      }
      nextRules.push(finalRule)
    }

    if (subscriptionExpired) {
      await options.store.deleteSubscription(rec.subId)
    } else if (changed) {
      await options.store.putSubscription({
        ...rec,
        rules: nextRules,
        updatedAt: checkedAt,
      })
    }
  }

  return {
    ok: true,
    checkedAt,
    subscriptionsScanned: records.length,
    tokensQueried,
    rulesEvaluated,
    notificationsSent,
    expiredRemoved,
    errors,
    stoppedEarlyReason,
  }
}
