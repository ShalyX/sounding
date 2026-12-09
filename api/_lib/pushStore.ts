import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { StoredWatchRule } from './pushEvaluator.ts'
import type { ValidatedPushSubscription } from './pushValidation.ts'

export const MAX_TOTAL_SUBSCRIPTIONS = 1000
const SUBSCRIPTION_TTL_SECONDS = 90 * 24 * 60 * 60 // 90 days
const UPSTREAM_TIMEOUT_MS = 10_000

export interface StoredSubscriptionRecord {
  subId: string
  tokenHash: string
  keysAuthHash: string
  subscription: ValidatedPushSubscription
  rules: StoredWatchRule[]
  createdAt: string
  updatedAt: string
}

export interface RateLimitResult {
  allowed: boolean
  remaining: number
  retryAfterSec: number
}

export interface PushStore {
  mode: 'upstash-redis' | 'local-file' | 'memory'
  getSubscription(subId: string): Promise<StoredSubscriptionRecord | null>
  putSubscription(record: StoredSubscriptionRecord): Promise<{ ok: true } | { ok: false; code: 'capacity_reached' }>
  deleteSubscription(subId: string): Promise<void>
  listSubscriptionIds(limit: number): Promise<string[]>
  checkRateLimit(key: string, limit: number, windowSeconds: number): Promise<RateLimitResult>
  acquireCronLock(ttlSeconds: number): Promise<boolean>
}

interface UpstashCommandResult {
  result?: unknown
  error?: string
}

export function createUpstashRedisStore(options: {
  url: string
  token: string
  fetchImpl?: typeof fetch
}): PushStore {
  const baseUrl = options.url.replace(/\/+$/, '')
  const token = options.token
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  const subKey = (subId: string) => `sounding:push:sub:${subId}`
  const indexKey = 'sounding:push:subs'
  const cronLockKey = 'sounding:push:cron:lock'

  async function pipeline(commands: unknown[][]): Promise<UpstashCommandResult[]> {
    const response = await fetchImpl(`${baseUrl}/pipeline`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(commands),
      redirect: 'manual',
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    })
    if (!response.ok) {
      throw new Error(`Upstash Redis returned HTTP ${response.status}`)
    }
    const parsed = (await response.json()) as unknown
    if (!Array.isArray(parsed)) {
      throw new Error('Unexpected Upstash pipeline response')
    }
    const results = parsed as UpstashCommandResult[]
    for (const item of results) {
      if (item?.error) {
        throw new Error(`Upstash command failed: ${item.error}`)
      }
    }
    return results
  }

  return {
    mode: 'upstash-redis',
    async getSubscription(subId) {
      const [res] = await pipeline([['GET', subKey(subId)]])
      if (typeof res?.result !== 'string' || !res.result) return null
      try {
        return JSON.parse(res.result) as StoredSubscriptionRecord
      } catch {
        return null
      }
    },
    async putSubscription(record) {
      const [existsRes, countRes] = await pipeline([
        ['EXISTS', subKey(record.subId)],
        ['SCARD', indexKey],
      ])
      const alreadyExists = Number(existsRes?.result ?? 0) > 0
      const totalCount = Number(countRes?.result ?? 0)
      if (!alreadyExists && totalCount >= MAX_TOTAL_SUBSCRIPTIONS) {
        return { ok: false, code: 'capacity_reached' }
      }
      await pipeline([
        ['SET', subKey(record.subId), JSON.stringify(record), 'EX', SUBSCRIPTION_TTL_SECONDS],
        ['SADD', indexKey, record.subId],
      ])
      return { ok: true }
    },
    async deleteSubscription(subId) {
      await pipeline([
        ['DEL', subKey(subId)],
        ['SREM', indexKey, subId],
      ])
    },
    async listSubscriptionIds(limit) {
      const collected: string[] = []
      let cursor = '0'
      do {
        const [scanRes] = await pipeline([['SSCAN', indexKey, cursor, 'COUNT', Math.min(200, limit)]])
        const tuple = scanRes?.result
        if (!Array.isArray(tuple) || tuple.length < 2) break
        cursor = String(tuple[0] ?? '0')
        const members = Array.isArray(tuple[1]) ? tuple[1] : []
        for (const member of members) {
          if (typeof member === 'string' && member) {
            collected.push(member)
            if (collected.length >= limit) return collected
          }
        }
      } while (cursor !== '0' && collected.length < limit)
      return collected
    },
    async checkRateLimit(key, limit, windowSeconds) {
      const rlKey = `sounding:push:rl:${key}`
      const [incrRes, ttlRes] = await pipeline([
        ['INCR', rlKey],
        ['TTL', rlKey],
      ])
      const count = Number(incrRes?.result ?? 1)
      let ttl = Number(ttlRes?.result ?? -1)
      if (ttl < 0) {
        await pipeline([['EXPIRE', rlKey, windowSeconds]])
        ttl = windowSeconds
      }
      return {
        allowed: count <= limit,
        remaining: Math.max(0, limit - count),
        retryAfterSec: Math.max(1, ttl),
      }
    },
    async acquireCronLock(ttlSeconds) {
      const [res] = await pipeline([['SET', cronLockKey, String(Date.now()), 'EX', ttlSeconds, 'NX']])
      return res?.result === 'OK'
    },
  }
}

interface SerializedLocalState {
  subscriptions: Record<string, StoredSubscriptionRecord>
  rateLimits: Record<string, { count: number; expiresAtMs: number }>
  cronLockUntilMs: number
}

export function createMemoryPushStore(nowMs: () => number = () => Date.now()): PushStore {
  const subscriptions = new Map<string, StoredSubscriptionRecord>()
  const rateLimits = new Map<string, { count: number; expiresAtMs: number }>()
  let cronLockUntilMs = 0

  return {
    mode: 'memory',
    async getSubscription(subId) {
      const rec = subscriptions.get(subId)
      return rec ? structuredClone(rec) : null
    },
    async putSubscription(record) {
      if (!subscriptions.has(record.subId) && subscriptions.size >= MAX_TOTAL_SUBSCRIPTIONS) {
        return { ok: false, code: 'capacity_reached' }
      }
      subscriptions.set(record.subId, structuredClone(record))
      return { ok: true }
    },
    async deleteSubscription(subId) {
      subscriptions.delete(subId)
    },
    async listSubscriptionIds(limit) {
      return Array.from(subscriptions.keys()).slice(0, limit)
    },
    async checkRateLimit(key, limit, windowSeconds) {
      const now = nowMs()
      const existing = rateLimits.get(key)
      if (!existing || existing.expiresAtMs <= now) {
        rateLimits.set(key, { count: 1, expiresAtMs: now + windowSeconds * 1000 })
        return { allowed: true, remaining: Math.max(0, limit - 1), retryAfterSec: windowSeconds }
      }
      existing.count += 1
      const retryAfterSec = Math.max(1, Math.ceil((existing.expiresAtMs - now) / 1000))
      return {
        allowed: existing.count <= limit,
        remaining: Math.max(0, limit - existing.count),
        retryAfterSec,
      }
    },
    async acquireCronLock(ttlSeconds) {
      const now = nowMs()
      if (cronLockUntilMs > now) return false
      cronLockUntilMs = now + ttlSeconds * 1000
      return true
    },
  }
}

export function createLocalFilePushStore(
  filePath: string,
  nowMs: () => number = () => Date.now(),
): PushStore {
  let queue: Promise<unknown> = Promise.resolve()

  async function load(): Promise<SerializedLocalState> {
    try {
      const raw = await readFile(filePath, 'utf8')
      const parsed = JSON.parse(raw) as Partial<SerializedLocalState>
      return {
        subscriptions: parsed.subscriptions ?? {},
        rateLimits: parsed.rateLimits ?? {},
        cronLockUntilMs: typeof parsed.cronLockUntilMs === 'number' ? parsed.cronLockUntilMs : 0,
      }
    } catch {
      return { subscriptions: {}, rateLimits: {}, cronLockUntilMs: 0 }
    }
  }

  async function save(state: SerializedLocalState): Promise<void> {
    await mkdir(dirname(filePath), { recursive: true })
    const tmpPath = `${filePath}.${process.pid}.tmp`
    await writeFile(tmpPath, JSON.stringify(state, null, 2), 'utf8')
    await rename(tmpPath, filePath)
  }

  function serialized<T>(fn: () => Promise<T>): Promise<T> {
    const run = queue.then(fn, fn)
    queue = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  return {
    mode: 'local-file',
    getSubscription(subId) {
      return serialized(async () => {
        const state = await load()
        return state.subscriptions[subId] ?? null
      })
    },
    putSubscription(record) {
      return serialized(async () => {
        const state = await load()
        const exists = Boolean(state.subscriptions[record.subId])
        if (!exists && Object.keys(state.subscriptions).length >= MAX_TOTAL_SUBSCRIPTIONS) {
          return { ok: false, code: 'capacity_reached' }
        }
        state.subscriptions[record.subId] = record
        await save(state)
        return { ok: true }
      })
    },
    deleteSubscription(subId) {
      return serialized(async () => {
        const state = await load()
        if (state.subscriptions[subId]) {
          delete state.subscriptions[subId]
          await save(state)
        }
      })
    },
    listSubscriptionIds(limit) {
      return serialized(async () => {
        const state = await load()
        return Object.keys(state.subscriptions).slice(0, limit)
      })
    },
    checkRateLimit(key, limit, windowSeconds) {
      return serialized(async () => {
        const state = await load()
        const now = nowMs()
        const existing = state.rateLimits[key]
        let result: RateLimitResult
        if (!existing || existing.expiresAtMs <= now) {
          state.rateLimits[key] = { count: 1, expiresAtMs: now + windowSeconds * 1000 }
          result = { allowed: true, remaining: Math.max(0, limit - 1), retryAfterSec: windowSeconds }
        } else {
          existing.count += 1
          result = {
            allowed: existing.count <= limit,
            remaining: Math.max(0, limit - existing.count),
            retryAfterSec: Math.max(1, Math.ceil((existing.expiresAtMs - now) / 1000)),
          }
        }
        for (const [k, v] of Object.entries(state.rateLimits)) {
          if (v.expiresAtMs <= now) delete state.rateLimits[k]
        }
        await save(state)
        return result
      })
    },
    acquireCronLock(ttlSeconds) {
      return serialized(async () => {
        const state = await load()
        const now = nowMs()
        if (state.cronLockUntilMs > now) return false
        state.cronLockUntilMs = now + ttlSeconds * 1000
        await save(state)
        return true
      })
    },
  }
}

export function resolvePushStore(
  env: Record<string, string | undefined>,
  options: { localStorePath?: string; fetchImpl?: typeof fetch } = {},
): PushStore | null {
  const upstashUrl = env.UPSTASH_REDIS_REST_URL?.trim() ?? ''
  const upstashToken = env.UPSTASH_REDIS_REST_TOKEN?.trim() ?? ''
  if (
    upstashUrl &&
    upstashToken &&
    upstashUrl !== 'your_upstash_redis_rest_url' &&
    upstashToken !== 'your_upstash_redis_rest_token' &&
    upstashUrl.startsWith('https://')
  ) {
    return createUpstashRedisStore({
      url: upstashUrl,
      token: upstashToken,
      fetchImpl: options.fetchImpl,
    })
  }

  // Never fall back to local filesystem on Vercel serverless (ephemeral storage).
  if (env.VERCEL !== '1' && options.localStorePath) {
    return createLocalFilePushStore(options.localStorePath)
  }

  return null
}
