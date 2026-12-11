export const FILTERED_HOLDER_METRIC = 'non_pool_top10_v1' as const
const addressPattern = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
const knownBurns = new Set(['1nc1nerator11111111111111111111111111111111', '11111111111111111111111111111111'])
const round = (n: number) => Math.round(n * 10_000) / 10_000
const obj = (x: unknown): Record<string, unknown> => x && typeof x === 'object' && !Array.isArray(x) ? x as Record<string, unknown> : {}

export function getHolderPoolAddresses(payload: unknown): string[] {
  const rows = obj(payload).data
  if (!Array.isArray(rows)) throw new Error('Invalid CoinGecko pools response')
  return rows.flatMap((row) => {
    const address = obj(obj(row).attributes).address
    return typeof address === 'string' && addressPattern.test(address) ? [address] : []
  })
}

export function filterHolderConcentration(payload: unknown, poolAddresses: readonly string[]) {
  const attrs = obj(obj(obj(payload).data).attributes)
  const rows = attrs.holders
  if (!Array.isArray(rows) || rows.length > 40) throw new Error('Invalid CoinGecko holders response')
  const pools = new Set(poolAddresses)
  const seen = new Set<string>()
  const excludedSummary = {pool:{count:0,sharePct:0},burn:{count:0,sharePct:0},cex:{count:0,sharePct:0}}
  const ranked = rows.map((entry, i) => {
    const {address, percentage, label, rank} = obj(entry)
    const pct = typeof percentage === 'number' || (typeof percentage === 'string' && /^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(percentage)) ? Number(percentage) : NaN
    if (typeof address !== 'string' || !addressPattern.test(address) || seen.has(address) || !Number.isFinite(pct) || pct < 0 || pct > 100) throw new Error('Invalid ranked holder record')
    seen.add(address)
    return {address, pct, label:typeof label === 'string' ? label.trim() : '', rank:typeof rank === 'number' && Number.isInteger(rank) && rank > 0 ? rank : i+1}
  }).sort((a,b)=>a.rank-b.rank)
  const sum = (items: typeof ranked) => round(items.reduce((n,row)=>n+row.pct,0))
  const eligible = ranked.filter(({address,label,pct}) => {
    // Exact provider tags, not substrings or guesses about a wallet's owner.
    const category = knownBurns.has(address) || /^(burn|burn address|burn wallet|incinerator)$/i.test(label) ? 'burn'
      : pools.has(address) || /^(lp|amm|amm pool|liquidity pool|pool)$/i.test(label) ? 'pool'
      : /^(cex|cex wallet|exchange|exchange wallet|centralized exchange)$/i.test(label) ? 'cex'
      : null
    if (!category) return true
    excludedSummary[category].count += 1
    excludedSummary[category].sharePct += pct
    return false
  }).slice(0,10)
  for (const category of Object.values(excludedSummary)) category.sharePct = round(category.sharePct)
  const filtered = sum(eligible)
  const raw = sum(ranked.slice(0,10))
  const valid = sum(ranked) <= 100.05 // provider percentages are rounded per row
  const coverage = !valid || !eligible.length ? 'unavailable' : eligible.length === 10 ? 'full' : 'partial'
  const upstream = attrs.last_updated_at ?? attrs.last_updated
  return {
    metric: FILTERED_HOLDER_METRIC,
    coverage, sourceCount: ranked.length, eligibleCount: eligible.length,
    rawTop10Pct: valid && ranked.length && raw <= 100 ? raw : null,
    filteredTop10Pct: valid && eligible.length && filtered <= 100 ? filtered : null,
    unlabeledInTop10Count: eligible.filter(row=>!row.label).length,
    excludedSummary,
    updatedAt: typeof upstream === 'string' && Number.isFinite(Date.parse(upstream)) ? new Date(upstream).toISOString() : null,
  }
}
export type FilteredHolderConcentration = ReturnType<typeof filterHolderConcentration>
