import type { FilteredHolderConcentration } from '../../api/_lib/holderFilter'
import { coingeckoClient } from './coingecko'
import { isValidSolanaMint } from './watchboardModel'

export interface PoolEvidence { address: string | null; name: string; reserve: number | null; createdAt: string | null }
export interface HolderEvidence { count: number; share: number | null; updatedAt: string | null; rankedPayload?: unknown; filtered?: FilteredHolderConcentration }

function obj(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}
function decimal(value: unknown): number | null {
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value))) return null
  const n = Number(value)
  return Number.isFinite(n) && n >= 0 ? n : null
}

export function parsePools(payload: unknown, limit = 3): PoolEvidence[] {
  const rows = obj(payload).data
  if (!Array.isArray(rows)) throw new Error('Invalid pool response.')
  return rows.slice(0, limit).map((row) => {
    const a = obj(obj(row).attributes)
    if (!Object.keys(a).length) throw new Error('Invalid pool record.')
    const address = typeof a.address === 'string' && isValidSolanaMint(a.address) ? a.address : null
    const rawCreated = typeof a.pool_created_at === 'string' && a.pool_created_at.trim() ? a.pool_created_at.trim() : null
    const createdAt = rawCreated && Number.isFinite(Date.parse(rawCreated)) ? rawCreated : null
    return { name: typeof a.name === 'string' && a.name.trim() ? a.name.trim() : 'Unnamed pool', address, reserve: decimal(a.reserve_in_usd), createdAt }
  })
}

export function parseHolders(payload: unknown): HolderEvidence {
  const attributes = obj(obj(obj(payload).data).attributes)
  const rows = attributes.holders
  if (!Array.isArray(rows) || rows.length > 10) throw new Error('Invalid holder response.')
  const seen = new Set<string>()
  let total = 0, valid = rows.length > 0
  for (const entry of rows) {
    const row = obj(entry)
    const percentage = decimal(row.percentage)
    if (typeof row.address !== 'string' || !isValidSolanaMint(row.address) || seen.has(row.address) || percentage === null || percentage > 100) {
      valid = false
      continue
    }
    seen.add(row.address)
    total += percentage
  }
  const supplied = attributes.last_updated_at
  const updatedAt = typeof supplied === 'string' && Number.isFinite(Date.parse(supplied)) ? supplied : null
  return { count: rows.length, share: valid && total <= 100 ? total : null, updatedAt }
}

function path(mint: string, kind: 'pools' | 'top_holders') {
  return `onchain/networks/solana/tokens/${encodeURIComponent(mint)}/${kind}`
}
export async function loadPools(mint: string, signal: AbortSignal) {
  return parsePools(await coingeckoClient.request<unknown>(path(mint, 'pools'), undefined, signal))
}
export async function loadHolders(mint: string, signal: AbortSignal) {
  return parseHolders(await coingeckoClient.request<unknown>(path(mint, 'top_holders'), { holders: 10 }, signal))
}
