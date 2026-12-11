import {
  evaluateNonPriceWatchRule,
  evaluateWatchRule,
  getRuleKey,
  getRuleMetric,
  type CoinGeckoPriceObservation,
  type StoredWatchRule,
} from './pushEvaluator.js'
import {
  buildCoinGeckoConfig,
  buildMintMetricCacheKey,
  fetchAggregatedMetricObservations,
  MAX_METRIC_READS_PER_TICK,
  type MintMetricKey,
  type NonPriceWatchMetric,
} from './pushMetricSource.js'
import type { PushStore, StoredSubscriptionRecord } from './pushStore.js'
import type {
  NonPriceMetricObservation,
  RuleEvaluationResult,
  StoredHolderConcentrationWatchRule,
  StoredPoolReserveWatchRule,
  StoredPriceWatchRule,
  StoredVolumeSpikeWatchRule,
} from './pushTypes.js'
import { COINGECKO_ID_RE, SOLANA_MINT_RE, type EndpointValidationOptions } from './pushValidation.js'
import { sendWebPushNotification, type VapidConfig } from './webPush.js'

export const MAX_SUBSCRIPTIONS_PER_TICK = 100
export const MAX_COINGECKO_BATCHES_PER_TICK = 10
export { MAX_METRIC_READS_PER_TICK }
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
  maxDailyCandleAgeMs?: number
  maxMetricReadsPerTick?: number
  skipLock?: boolean
}

export interface CronTickReport {
  ok: boolean
  skippedDueToLock?: boolean
  checkedAt: string
  subscriptionsScanned: number
  tokensQueried: number
  metricReadsUsed?: number
  rulesEvaluated: number
  notificationsSent: number
  expiredRemoved: number
  errors: number
  stoppedEarlyReason?: string
}

function formatUsd(value: number): string {
  if (!Number.isFinite(value)) return '$0'
  if (value >= 1) return `$${value.toLocaleString('en-US', { maximumFractionDigits: 4 })}`
  return value.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumSignificantDigits: 4 })
}

const baselineDay = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })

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

function buildPushPayload(
  rule: StoredWatchRule,
  evaluation: RuleEvaluationResult,
  checkedAt: string,
): string | null {
  const metric = getRuleMetric(rule)
  const ruleId = getRuleKey(rule)
  const before = evaluation.before ?? null
  const after = evaluation.after ?? null
  const time = evaluation.time ?? checkedAt
  if (!before || !after) return null

  if (metric === 'price_pct') {
    const priceRule = rule as StoredPriceWatchRule
    const movedPct = evaluation.movedPct ?? 0
    const sign = movedPct >= 0 ? '+' : ''
    const baselineAt = Date.parse(before.observedAt)
    const baselineDate = Number.isFinite(baselineAt) ? ` set ${baselineDay.format(baselineAt)} UTC` : ''
    return JSON.stringify({
      type: 'price-threshold',
      ruleId,
      metric: 'price_pct',
      mint: rule.mint,
      symbol: rule.symbol,
      name: rule.name,
      movedPct,
      priceUsd: after.value,
      baselinePriceUsd: before.value,
      thresholdPct: priceRule.thresholdPct,
      before,
      after,
      time,
      observedAt: checkedAt,
      title: `${rule.symbol} moved ${sign}${movedPct.toFixed(2)}%`,
      body: `${rule.symbol} moved ${sign}${movedPct.toFixed(1)}% to ${formatUsd(after.value)} (vs. ${formatUsd(before.value)} baseline${baselineDate}).`,
      url: `/#/watch/${encodeURIComponent(rule.mint)}`,
    })
  }

  if (metric === 'pool_reserve') {
    const poolRule = evaluation.nextRule as StoredPoolReserveWatchRule
    const movedPct = evaluation.movedPct ?? 0
    const sign = movedPct >= 0 ? '+' : ''
    const poolLabel = poolRule.poolName ?? `${poolRule.poolAddress.slice(0, 4)}…${poolRule.poolAddress.slice(-4)}`
    const dirLabel =
      poolRule.direction === 'drop'
        ? `-${poolRule.thresholdPct}%`
        : poolRule.direction === 'rise'
          ? `+${poolRule.thresholdPct}%`
          : `±${poolRule.thresholdPct}%`
    return JSON.stringify({
      type: 'watch-rule',
      ruleId,
      metric: 'pool_reserve',
      mint: rule.mint,
      symbol: rule.symbol,
      name: rule.name,
      poolAddress: poolRule.poolAddress,
      poolName: poolRule.poolName,
      direction: poolRule.direction,
      thresholdPct: poolRule.thresholdPct,
      movedPct,
      before,
      after,
      time,
      observedAt: checkedAt,
      title: `${rule.symbol} pool reserve ${sign}${movedPct.toFixed(2)}%`,
      body: `Pool ${poolLabel} moved ${sign}${movedPct.toFixed(2)}% (${formatUsd(after.value)} vs ${formatUsd(before.value)}, ${dirLabel} rule).`,
      url: `/#/watch/${encodeURIComponent(rule.mint)}`,
    })
  }

  if (metric === 'holder_concentration') {
    const holderRule = rule as StoredHolderConcentrationWatchRule
    const dirLabel = holderRule.direction === 'below' ? 'below' : 'above'
    return JSON.stringify({
      type: 'watch-rule',
      ruleId,
      metric: 'holder_concentration',
      mint: rule.mint,
      symbol: rule.symbol,
      name: rule.name,
      direction: holderRule.direction,
      thresholdPct: holderRule.thresholdPct,
      before,
      after,
      time,
      observedAt: checkedAt,
      title: `${rule.symbol} top-10 holders ${dirLabel} ${holderRule.thresholdPct}%`,
      body: `Top-10 holder share crossed ${holderRule.thresholdPct}% (${after.value.toFixed(2)}% from ${before.value.toFixed(2)}%).`,
      url: `/#/watch/${encodeURIComponent(rule.mint)}`,
    })
  }

  const volRule = rule as StoredVolumeSpikeWatchRule
  const spikeRatio = evaluation.spikeRatio ?? (before.value > 0 ? after.value / before.value : 0)
  return JSON.stringify({
    type: 'watch-rule',
    ruleId,
    metric: 'volume_spike',
    mint: rule.mint,
    symbol: rule.symbol,
    name: rule.name,
    thresholdMultiplier: volRule.thresholdMultiplier,
    spikeRatio,
    before,
    after,
    time,
    observedAt: checkedAt,
    title: `${rule.symbol} volume ${spikeRatio.toFixed(2)}x 7d avg`,
    body: `Completed 24h volume ${formatUsd(after.value)} vs ${formatUsd(before.value)} 7d avg (>= ${volRule.thresholdMultiplier}x rule).`,
    url: `/#/watch/${encodeURIComponent(rule.mint)}`,
  })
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
        metricReadsUsed: 0,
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
  const metricRequests = new Map<string, MintMetricKey>()

  for (const rec of records) {
    for (const rule of rec.rules) {
      const metric = getRuleMetric(rule)
      if (metric === 'price_pct') {
        if (!rule.baseline) continue
        if (rule.coinId) coinIds.add(rule.coinId)
        else mints.add(rule.mint)
      } else {
        const nonPriceMetric = metric as NonPriceWatchMetric
        const cacheKey = buildMintMetricCacheKey(rule.mint, nonPriceMetric)
        if (!metricRequests.has(cacheKey)) {
          metricRequests.set(cacheKey, { mint: rule.mint, metric: nonPriceMetric })
        }
      }
    }
  }

  const tokensQueried = coinIds.size + mints.size + metricRequests.size
  if (tokensQueried === 0) {
    return {
      ok: true,
      checkedAt,
      subscriptionsScanned: records.length,
      tokensQueried: 0,
      metricReadsUsed: 0,
      rulesEvaluated: 0,
      notificationsSent: 0,
      expiredRemoved: 0,
      errors: 0,
    }
  }

  let quotes: Record<string, CoinGeckoPriceObservation> = {}
  let cgErrors = 0
  if (coinIds.size + mints.size > 0) {
    const quoteRes = await fetchCoinGeckoQuotes(
      { coinIds: Array.from(coinIds), mints: Array.from(mints) },
      { env: options.env, fetchImpl: options.fetchImpl },
    )
    quotes = quoteRes.quotes
    cgErrors += quoteRes.errors
  }

  let nonPriceObservations: Record<string, NonPriceMetricObservation> = {}
  let metricReadsUsed = 0
  let metricTruncatedReason: string | undefined
  if (metricRequests.size > 0) {
    const metricRes = await fetchAggregatedMetricObservations(Array.from(metricRequests.values()), {
      env: options.env,
      fetchImpl: options.fetchImpl,
      maxReads: options.maxMetricReadsPerTick,
      wallDeadlineMs: wallStartMs + MAX_TICK_DURATION_MS,
    })
    nonPriceObservations = metricRes.observations
    metricReadsUsed = metricRes.readsUsed
    cgErrors += metricRes.errors
    if (metricRes.truncatedByTime) metricTruncatedReason = 'time_budget'
    else if (metricRes.truncatedByBudget) metricTruncatedReason = 'metric_read_budget'
  }

  let rulesEvaluated = 0
  let notificationsSent = 0
  let expiredRemoved = 0
  let errors = cgErrors
  let stoppedEarlyReason: string | undefined = metricTruncatedReason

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
      if (notificationsSent >= MAX_PUSHES_PER_TICK) {
        stoppedEarlyReason = 'push_budget'
        nextRules.push(rule)
        continue
      }
      const metric = getRuleMetric(rule)
      let evaluation: RuleEvaluationResult
      if (metric === 'price_pct') {
        const quoteKey = rule.coinId ?? rule.mint
        const quote = quotes[quoteKey] ?? null
        evaluation = evaluateWatchRule(rule, quote, checkedAt, {
          maxUpstreamAgeMs: options.maxUpstreamAgeMs,
        })
      } else {
        const cacheKey = buildMintMetricCacheKey(rule.mint, metric as NonPriceWatchMetric)
        if (!Object.prototype.hasOwnProperty.call(nonPriceObservations, cacheKey)) {
          nextRules.push(rule)
          continue
        }
        const observation = nonPriceObservations[cacheKey] ?? null
        evaluation = evaluateNonPriceWatchRule(rule, observation, checkedAt, {
          maxUpstreamAgeMs: options.maxUpstreamAgeMs,
          maxDailyCandleAgeMs: options.maxDailyCandleAgeMs,
        })
      }
      rulesEvaluated += 1

      let finalRule = evaluation.nextRule
      if (evaluation.shouldNotify && !subscriptionExpired && notificationsSent < MAX_PUSHES_PER_TICK) {
        const payload = buildPushPayload(rule, evaluation, checkedAt)
        if (payload) {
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
            // Don't consume the crossing or its upstream timestamp before successful delivery.
            finalRule = {
              ...rule,
              lastCheckedAt: checkedAt,
              lastError: pushResult.error ?? 'Push delivery failed.',
            } as StoredWatchRule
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
    metricReadsUsed,
    rulesEvaluated,
    notificationsSent,
    expiredRemoved,
    errors,
    stoppedEarlyReason,
  }
}
