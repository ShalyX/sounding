import {
  CANONICAL_SOLANA_USDC_MINT,
  DEFAULT_MAX_QUOTE_AGE_MS,
  evaluateDecisionPolicy,
  type DecisionPolicyResult,
  type DecisionReason,
  type HolderConcentrationEvidence,
  type PoolLiquidityEvidence,
  type SellQuoteEvidence,
  type TokenSecurityEvidence,
} from '../../api/_lib/decisionPolicy.ts'
import {
  toSellQuoteEvidence,
  type JupiterSellQuoteError,
  type JupiterSellQuoteSuccess,
} from '../../api/jupiter.ts'
import type {
  DecisionEvidence,
  EvidenceLegResult,
  SecurityFlag,
  TokenInfoEvidence,
} from './decisionEvidence'
import type { HolderEvidence, PoolEvidence } from './evidence'

const MAX_U64 = 18_446_744_073_709_551_615n
const DECIMAL_INPUT_RE = /^\d+(?:\.\d+)?$/

export const DEFAULT_SLIPPAGE_BPS = 100
export const QUOTE_DROP_RE_REVIEW_BPS = 100n
export const IMPACT_WORSEN_RE_REVIEW_PCT_POINTS = 1

export type HoneypotRisk = 'positive_risk' | 'not_flagged' | 'unknown'
export type HolderCoverage = 'verified' | 'partial' | 'empty' | 'unavailable'

export interface PoolSummary {
  poolCount: number
  knownReserveCount: number
  missingReserveCount: number
  totalKnownReserveUsd: number | null
  largestKnownReserveUsd: number | null
  oldestPoolAgeHours: number | null
}

export interface HolderSummary {
  coverage: HolderCoverage
  count: number
  sharePct: number | null
  updatedAt: string | null
}

export interface SoundingDecisionResult extends DecisionPolicyResult {
  honeypotRisk: HoneypotRisk
  poolSummary: PoolSummary
  holderSummary: HolderSummary
}

export type DecimalConversionResult =
  | { ok: true; atomic: string }
  | { ok: false; error: string }

export function decimalAmountToAtomic(rawInput: string, decimals: number | null): DecimalConversionResult {
  if (decimals === null || !Number.isInteger(decimals) || decimals < 0 || decimals > 18) {
    return { ok: false, error: 'Token decimals are unavailable; retry Token check before quoting.' }
  }
  const trimmed = rawInput.trim()
  if (!trimmed) {
    return { ok: false, error: 'Enter an exit size to check a quote.' }
  }
  if (!DECIMAL_INPUT_RE.test(trimmed)) {
    return { ok: false, error: 'Enter a positive numeric token amount.' }
  }
  const [wholePart, fracPart = ''] = trimmed.split('.')
  if (decimals === 0 && fracPart.length > 0 && /[1-9]/.test(fracPart)) {
    return { ok: false, error: 'This token has 0 decimals; enter a whole token amount.' }
  }
  if (fracPart.length > decimals) {
    return {
      ok: false,
      error: decimals === 0
        ? 'This token has 0 decimals; enter a whole token amount.'
        : `Enter at most ${decimals} decimal places for this token.`,
    }
  }
  const scale = 10n ** BigInt(decimals)
  const paddedFrac = decimals === 0 ? '0' : fracPart.padEnd(decimals, '0')
  const atomic = BigInt(wholePart || '0') * scale + BigInt(paddedFrac || '0')
  if (atomic <= 0n) {
    return { ok: false, error: 'Exit size must be greater than zero.' }
  }
  if (atomic > MAX_U64) {
    return { ok: false, error: 'Exit size exceeds maximum Solana token amount.' }
  }
  return { ok: true, atomic: atomic.toString() }
}

export function formatAtomicAmount(atomic: string, decimals: number): string {
  if (!/^[0-9]+$/.test(atomic) || !Number.isInteger(decimals) || decimals < 0) return atomic
  if (decimals === 0) return BigInt(atomic).toString()
  const value = BigInt(atomic)
  const divisor = 10n ** BigInt(decimals)
  const whole = value / divisor
  const frac = (value % divisor).toString().padStart(decimals, '0').replace(/0+$/, '')
  return frac ? `${whole.toString()}.${frac}` : whole.toString()
}

function mapSecurityFlag(value: SecurityFlag | null | undefined): 'enabled' | 'disabled' | 'unknown' {
  if (value === true) return 'enabled'
  if (value === false) return 'disabled'
  return 'unknown'
}

function computeOldestPoolAgeHours(pools: PoolEvidence[], nowMs: number): number | null {
  if (!Number.isFinite(nowMs)) return null
  let oldestHours: number | null = null
  for (const pool of pools) {
    if (!pool.createdAt) continue
    const createdMs = Date.parse(pool.createdAt)
    if (!Number.isFinite(createdMs) || createdMs > nowMs) continue
    const ageHours = (nowMs - createdMs) / 3_600_000
    if (oldestHours === null || ageHours > oldestHours) {
      oldestHours = ageHours
    }
  }
  return oldestHours
}

export function summarizePools(
  poolsLeg: EvidenceLegResult<PoolEvidence[]>,
  nowMs: number,
): { poolSummary: PoolSummary; liquidity: PoolLiquidityEvidence } {
  if (poolsLeg.status === 'empty' || (poolsLeg.status === 'ready' && poolsLeg.data.length === 0)) {
    return {
      poolSummary: {
        poolCount: 0,
        knownReserveCount: 0,
        missingReserveCount: 0,
        totalKnownReserveUsd: null,
        largestKnownReserveUsd: null,
        oldestPoolAgeHours: null,
      },
      liquidity: { status: 'empty' },
    }
  }

  if (poolsLeg.status !== 'ready') {
    return {
      poolSummary: {
        poolCount: 0,
        knownReserveCount: 0,
        missingReserveCount: 0,
        totalKnownReserveUsd: null,
        largestKnownReserveUsd: null,
        oldestPoolAgeHours: null,
      },
      liquidity: { status: 'unavailable' },
    }
  }

  const rows = poolsLeg.data.slice(0, 3)
  const knownReserves = rows
    .map((p) => p.reserve)
    .filter((r): r is number => typeof r === 'number' && Number.isFinite(r) && r >= 0)
  const missingReserveCount = rows.length - knownReserves.length
  const totalKnownReserveUsd = knownReserves.length > 0 ? knownReserves.reduce((sum, r) => sum + r, 0) : null
  const largestKnownReserveUsd = knownReserves.length > 0 ? Math.max(...knownReserves) : null
  const oldestPoolAgeHours = computeOldestPoolAgeHours(rows, nowMs)

  const liquidity: PoolLiquidityEvidence =
    knownReserves.length > 0
      ? {
          status: 'available',
          totalTopPoolsReserveUsd: totalKnownReserveUsd,
          largestPoolReserveUsd: largestKnownReserveUsd,
        }
      : { status: 'unavailable' }

  return {
    poolSummary: {
      poolCount: rows.length,
      knownReserveCount: knownReserves.length,
      missingReserveCount,
      totalKnownReserveUsd,
      largestKnownReserveUsd,
      oldestPoolAgeHours,
    },
    liquidity,
  }
}

export function summarizeHolders(
  holdersLeg: EvidenceLegResult<HolderEvidence>,
): { holderSummary: HolderSummary; holders: HolderConcentrationEvidence } {
  if (holdersLeg.status === 'ready' && holdersLeg.data.rankedPayload !== undefined && !holdersLeg.data.filtered) {
    return { holderSummary: { coverage: 'unavailable', count: 0, sharePct: null, updatedAt: null }, holders: { status: 'unavailable' } }
  }
  if (holdersLeg.status === 'empty' || (holdersLeg.status === 'ready' && holdersLeg.data.count === 0)) {
    return {
      holderSummary: {
        coverage: 'empty',
        count: 0,
        sharePct: null,
        updatedAt: holdersLeg.data?.updatedAt ?? null,
      },
      holders: { status: 'empty' },
    }
  }

  if (holdersLeg.status !== 'ready' || !holdersLeg.data) {
    return {
      holderSummary: {
        coverage: 'unavailable',
        count: 0,
        sharePct: null,
        updatedAt: null,
      },
      holders: { status: 'unavailable' },
    }
  }

  const { count, share, updatedAt } = holdersLeg.data
  if (count < 10 || share === null || !Number.isFinite(share)) {
    return {
      holderSummary: {
        coverage: 'partial',
        count,
        sharePct: share,
        updatedAt,
      },
      holders: { status: 'unavailable' },
    }
  }

  return {
    holderSummary: {
      coverage: 'verified',
      count,
      sharePct: share,
      updatedAt,
    },
    holders: {
      status: 'available',
      top10SharePct: share,
    },
  }
}

export function mapSecurityEvidence(
  tokenInfo: TokenInfoEvidence | null,
  poolAgeHours: number | null = null,
): TokenSecurityEvidence {
  return {
    mintAuthority: mapSecurityFlag(tokenInfo?.mintAuthority),
    freezeAuthority: mapSecurityFlag(tokenInfo?.freezeAuthority),
    transferFeeOrHookRisk: 'unknown',
    honeypot: mapSecurityFlag(tokenInfo?.isHoneypot),
    poolAgeHours,
  }
}

export function evaluateSoundingDecision(params: {
  evidence: DecisionEvidence
  stage?: 'token' | 'execution'
  requestedAmountAtomic?: string | null
  quote: SellQuoteEvidence | null
  now?: Date | string
  maxQuoteAgeMs?: number
}): SoundingDecisionResult {
  const nowMs =
    params.now instanceof Date
      ? params.now.getTime()
      : params.now
        ? Date.parse(params.now)
        : Date.now()

  const { poolSummary, liquidity } = summarizePools(params.evidence.legs.pools, nowMs)
  const { holderSummary, holders } = summarizeHolders(params.evidence.legs.topHolders)
  const security = mapSecurityEvidence(
    params.evidence.legs.tokenInfo.data,
    poolSummary.oldestPoolAgeHours,
  )

  const policy = evaluateDecisionPolicy({
    stage: params.stage,
    inputMint: params.evidence.mint,
    requestedAmountAtomic: params.requestedAmountAtomic ?? '',
    now: params.now,
    maxQuoteAgeMs: params.maxQuoteAgeMs ?? DEFAULT_MAX_QUOTE_AGE_MS,
    quote: params.quote,
    liquidity,
    holders,
    security,
  })

  let reasons: DecisionReason[] = [...policy.reasons]

  if (holderSummary.coverage === 'partial') {
    reasons = reasons.filter((r) => r.code !== 'holder_concentration_unknown')
    reasons.push({
      code: 'holder_concentration_partial',
      severity: 'caution',
      message: `Top holder coverage is partial (${holderSummary.count} of 10 eligible accounts); not verified for Deep coverage.`,
      action: 'Inspect top holder distribution manually before trading larger size.',
    })
  }

  if (poolSummary.missingReserveCount > 0 && poolSummary.knownReserveCount > 0) {
    reasons.push({
      code: 'partial_pool_reserves',
      severity: 'caution',
      message: `${poolSummary.missingReserveCount} of ${poolSummary.poolCount} returned pools did not report USD reserves; total known reserves omit unpriced pools.`,
      action: 'Verify missing pool reserves before sizing up.',
    })
  }

  reasons.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === 'refuse' ? -1 : 1
    return a.code.localeCompare(b.code)
  })

  const honeypotRisk: HoneypotRisk =
    policy.riskAssessment.honeypot === 'positive_risk'
      ? 'positive_risk'
      : policy.riskAssessment.honeypot === 'not_detected'
        ? 'not_flagged'
        : 'unknown'

  return {
    ...policy,
    verdict: policy.verdict === 'deep' && reasons.some((reason) => reason.severity === 'caution') ? 'thin' : policy.verdict,
    reasons,
    honeypotRisk,
    poolSummary,
    holderSummary,
  }
}

export type JupiterClientResult =
  | { kind: 'quoted'; quote: JupiterSellQuoteSuccess }
  | { kind: 'no_route'; message: string; errorPayload: JupiterSellQuoteError }
  | { kind: 'rate_limited'; retryAfterSec?: number; message: string; errorPayload: JupiterSellQuoteError | null }
  | { kind: 'unavailable'; message: string; errorPayload: JupiterSellQuoteError | null }
  | { kind: 'error'; message: string }

export async function fetchJupiterSellQuote(params: {
  inputMint: string
  amountAtomic: string
  slippageBps?: number
  signal?: AbortSignal
  fetchImpl?: typeof fetch
}): Promise<JupiterClientResult> {
  const fetchImpl = params.fetchImpl ?? fetch
  const query = new URLSearchParams({
    inputMint: params.inputMint.trim(),
    outputMint: CANONICAL_SOLANA_USDC_MINT,
    amount: params.amountAtomic,
    slippageBps: String(params.slippageBps ?? DEFAULT_SLIPPAGE_BPS),
  })

  try {
    const response = await fetchImpl(`/api/jupiter?${query.toString()}`, {
      method: 'GET',
      headers: { accept: 'application/json' },
      signal: params.signal,
    })
    const text = await response.text()
    let json: Record<string, unknown> | null = null
    if (text.trim()) {
      try {
        const parsed: unknown = JSON.parse(text)
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          json = parsed as Record<string, unknown>
        }
      } catch {
        json = null
      }
    }

    if (response.ok && json && json.ok === true) {
      return { kind: 'quoted', quote: json as unknown as JupiterSellQuoteSuccess }
    }

    const errPayload = json && json.ok === false ? (json as unknown as JupiterSellQuoteError) : null
    if (response.status === 503 || response.status === 429 || errPayload?.code === 'rate_limited') {
      const retryHeader = response.headers.get('retry-after')
      const headerSec = retryHeader && Number.isFinite(Number(retryHeader)) ? Math.ceil(Number(retryHeader)) : undefined
      const retryAfterSec = errPayload?.retryAfterSec ?? headerSec
      const waitText = typeof retryAfterSec === 'number' && retryAfterSec > 0 ? `${retryAfterSec} seconds` : 'a short moment'
      return {
        kind: 'rate_limited',
        retryAfterSec,
        message: `Jupiter rate limit reached (keyless 0.5 RPS). Wait ${waitText} and try again.`,
        errorPayload: errPayload,
      }
    }

    if ((response.status === 422 || errPayload?.status === 'no_route') && errPayload) {
      return {
        kind: 'no_route',
        message: errPayload.error || 'Jupiter found no executable route to canonical USDC for this sell size.',
        errorPayload: errPayload,
      }
    }

    return {
      kind: 'unavailable',
      message: errPayload?.error || `Jupiter quote request failed (${response.status}).`,
      errorPayload: errPayload,
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err
    return {
      kind: 'error',
      message: err instanceof Error ? err.message : 'Unable to reach Jupiter quote proxy.',
    }
  }
}

export interface QuoteComparisonResult {
  materiallyWorse: boolean
  reasons: string[]
}

export function compareSellQuotes(
  previous: JupiterSellQuoteSuccess,
  next: JupiterSellQuoteSuccess,
): QuoteComparisonResult {
  const reasons: string[] = []
  const prevOut = BigInt(previous.output.amountAtomic)
  const nextOut = BigInt(next.output.amountAtomic)
  const prevMinOut = BigInt(previous.output.minimumAmountAtomic)
  const nextMinOut = BigInt(next.output.minimumAmountAtomic)

  if (prevOut > 0n && nextOut < prevOut && (prevOut - nextOut) * 10_000n >= prevOut * QUOTE_DROP_RE_REVIEW_BPS) {
    const dropPct = Number(((prevOut - nextOut) * 10_000n) / prevOut) / 100
    reasons.push(`Expected USDC output dropped by ${dropPct.toFixed(2)}%.`)
  }
  if (prevMinOut > 0n && nextMinOut < prevMinOut && (prevMinOut - nextMinOut) * 10_000n >= prevMinOut * QUOTE_DROP_RE_REVIEW_BPS) {
    const dropPct = Number(((prevMinOut - nextMinOut) * 10_000n) / prevMinOut) / 100
    reasons.push(`Minimum USDC output dropped by ${dropPct.toFixed(2)}%.`)
  }
  const prevAdverse = previous.priceImpact.adverseImpactPct
  const nextAdverse = next.priceImpact.adverseImpactPct
  if (
    typeof prevAdverse === 'number' &&
    Number.isFinite(prevAdverse) &&
    typeof nextAdverse === 'number' &&
    Number.isFinite(nextAdverse) &&
    nextAdverse - prevAdverse >= IMPACT_WORSEN_RE_REVIEW_PCT_POINTS
  ) {
    reasons.push(`Adverse price impact worsened from ${prevAdverse.toFixed(2)}% to ${nextAdverse.toFixed(2)}%.`)
  }

  return {
    materiallyWorse: reasons.length > 0,
    reasons,
  }
}

export interface RecheckedDecisionComparison {
  allowNavigation: boolean
  status: 'proceed' | 'blocked_refuse' | 'requires_re_review'
  externalUrl: string | null
  message: string
  reasons: string[]
}

export function compareRecheckedDecision(
  previous: { quote: JupiterSellQuoteSuccess; decision: SoundingDecisionResult },
  next: { quote: JupiterSellQuoteSuccess; decision: SoundingDecisionResult },
): RecheckedDecisionComparison {
  if (
    next.quote.inputMint !== previous.quote.inputMint ||
    next.quote.requestedAmountAtomic !== previous.quote.requestedAmountAtomic ||
    next.quote.outputMint !== CANONICAL_SOLANA_USDC_MINT
  ) {
    return {
      allowNavigation: false,
      status: 'blocked_refuse',
      externalUrl: null,
      message: 'Rechecked quote pair or requested sell amount did not match.',
      reasons: ['Rechecked quote pair or requested sell amount did not match.'],
    }
  }

  if (
    next.decision.verdict === 'refuse' ||
    !next.decision.handoff.authorized ||
    !next.decision.handoff.externalUrl
  ) {
    const msg =
      next.decision.reasons.find((r) => r.severity === 'refuse')?.message ??
      next.decision.handoff.blockingReasons[0] ??
      'Fresh quote check resulted in Refuse; Jupiter link removed.'
    return {
      allowNavigation: false,
      status: 'blocked_refuse',
      externalUrl: null,
      message: msg,
      reasons: [msg],
    }
  }

  const comparison = compareSellQuotes(previous.quote, next.quote)
  const reasons = [...comparison.reasons]
  if (previous.decision.verdict === 'deep' && next.decision.verdict === 'thin') {
    reasons.push('Decision verdict downgraded from Deep to Thin on recheck.')
  }

  if (reasons.length > 0) {
    const msg = reasons.join(' ')
    return {
      allowNavigation: false,
      status: 'requires_re_review',
      externalUrl: next.decision.handoff.externalUrl,
      message: msg,
      reasons,
    }
  }

  const freshEvidence = toSellQuoteEvidence(next.quote)
  if (freshEvidence.status !== 'quoted') {
    return {
      allowNavigation: false,
      status: 'blocked_refuse',
      externalUrl: null,
      message: 'Fresh quote check did not return a quoted route.',
      reasons: ['Fresh quote check did not return a quoted route.'],
    }
  }

  return {
    allowNavigation: true,
    status: 'proceed',
    externalUrl: next.decision.handoff.externalUrl,
    message: 'Quote verified.',
    reasons: [],
  }
}
