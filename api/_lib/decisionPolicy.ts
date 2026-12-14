export const CANONICAL_SOLANA_USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
export const JUPITER_WEB_SWAP_ORIGIN = 'https://jup.ag/swap'
export const SOLANA_MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
export const ATOMIC_AMOUNT_RE = /^[1-9][0-9]{0,19}$/
export const MAX_SPL_U64_ATOMIC = 18_446_744_073_709_551_615n
export const DEFAULT_MAX_QUOTE_AGE_MS = 60_000
export const MAX_FUTURE_CLOCK_SKEW_MS = 5_000
export const USDC_ATOMIC_PER_UNIT = 1_000_000

export const DEFAULT_DECISION_POLICY_FLOORS = {
  minOutUsdcFloor: 0.01,
  deepMaxAdverseImpactPct: 1,
  refuseAdverseImpactPct: 10,
  deepMinTotalPoolsUsd: 100_000,
  deepMinLargestPoolUsd: 50_000,
  refuseMinTotalPoolsUsd: 10_000,
  refuseMinLargestPoolUsd: 5_000,
  deepMaxSizeToLargestPoolRatio: 0.01,
  refuseMaxSizeToLargestPoolRatio: 0.1,
  deepMaxTop10SharePct: 50,
  refuseTop10SharePct: 80,
  deepMinPoolAgeHours: 24,
} as const

export type DecisionVerdict = 'deep' | 'thin' | 'refuse'
export type ReasonSeverity = 'refuse' | 'caution'
export type RiskFlagState = 'positive_risk' | 'unknown' | 'not_detected'

export interface DecisionReason {
  code: string
  severity: ReasonSeverity
  message: string
  action: string
}

export interface SellQuoteEvidence {
  status: 'quoted' | 'no_route' | 'unavailable'
  inputMint?: string | null
  outputMint?: string | null
  requestedAmountAtomic?: string | null
  outAmountAtomic?: string | null
  minimumOutAmountAtomic?: string | null
  outUsdc?: number | null
  minimumOutUsdc?: number | null
  priceImpactPctPoints?: number | null
  inUsdValue?: number | null
  slippageBps?: number | null
  fetchedAt?: string | null
}

export interface PoolLiquidityEvidence {
  status: 'available' | 'unavailable' | 'empty'
  totalTopPoolsReserveUsd?: number | null
  largestPoolReserveUsd?: number | null
}

export interface HolderConcentrationEvidence {
  status: 'available' | 'unavailable' | 'empty'
  top10SharePct?: number | null
}

export interface TokenSecurityEvidence {
  mintAuthority: 'enabled' | 'disabled' | 'unknown'
  freezeAuthority: 'enabled' | 'disabled' | 'unknown'
  transferFeeOrHookRisk?: 'present' | 'not_detected' | 'unknown'
  honeypot?: 'enabled' | 'disabled' | 'unknown'
  poolAgeHours?: number | null
}

export interface DecisionPolicyInput {
  stage?: 'token' | 'execution'
  inputMint: string
  requestedAmountAtomic: string
  now?: Date | string
  maxQuoteAgeMs?: number
  minOutUsdcFloor?: number
  quote: SellQuoteEvidence | null | undefined
  liquidity?: PoolLiquidityEvidence | null
  holders?: HolderConcentrationEvidence | null
  security?: TokenSecurityEvidence | null
}

export interface JupiterHandoffAuthorization {
  authorized: boolean
  externalUrl: string | null
  executionModel: 'user_signed_on_jupiter' | 'refused'
  amountBoundInUrl: false
  inputMint: string | null
  outputMint: typeof CANONICAL_SOLANA_USDC_MINT
  quotedInputAmountAtomic: string | null
  quotedOutputAmountAtomic: string | null
  quotedMinimumOutputAmountAtomic: string | null
  quoteFetchedAt: string | null
  note: string
  blockingReasons: string[]
}

export interface DecisionPolicyResult {
  executionReasons: DecisionReason[]
  verdict: DecisionVerdict
  reasons: DecisionReason[]
  advisoryNotice: string
  riskAssessment: {
    mintAuthority: RiskFlagState
    freezeAuthority: RiskFlagState
    transferFeeOrHookRisk: RiskFlagState
    honeypot: RiskFlagState
    liquidityState: 'known' | 'empty' | 'unknown'
    holderConcentrationState: 'known' | 'empty' | 'unknown'
    poolAgeState: 'known' | 'unknown'
    hasPositiveRisk: boolean
    hasUnknownRisk: boolean
  }
  handoff: JupiterHandoffAuthorization
}

export function isValidSolanaMint(value: unknown): value is string {
  return typeof value === 'string' && SOLANA_MINT_RE.test(value.trim())
}

export function isValidAtomicAmount(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const trimmed = value.trim()
  if (!ATOMIC_AMOUNT_RE.test(trimmed)) return false
  try {
    const n = BigInt(trimmed)
    return n > 0n && n <= MAX_SPL_U64_ATOMIC
  } catch {
    return false
  }
}

function buildJupiterPairExternalUrl(inputMint: string): string {
  const url = new URL(JUPITER_WEB_SWAP_ORIGIN)
  // Jupiter's swap page reads the pair from sell/buy; the old path falls back to its default pair.
  url.searchParams.set('sell', inputMint)
  url.searchParams.set('buy', CANONICAL_SOLANA_USDC_MINT)
  return url.toString()
}

function normalizeNonNegativeNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

function evaluateQuoteFreshness(
  fetchedAt: string | null | undefined,
  nowMs: number,
  maxQuoteAgeMs: number,
): { fresh: boolean; normalizedIso: string | null } {
  if (typeof fetchedAt !== 'string' || !fetchedAt.trim()) {
    return { fresh: false, normalizedIso: null }
  }
  const fetchedMs = Date.parse(fetchedAt)
  if (!Number.isFinite(fetchedMs) || !Number.isFinite(nowMs)) {
    return { fresh: false, normalizedIso: null }
  }
  if (!Number.isFinite(maxQuoteAgeMs) || maxQuoteAgeMs <= 0) {
    return { fresh: false, normalizedIso: new Date(fetchedMs).toISOString() }
  }
  const ageMs = nowMs - fetchedMs
  const fresh = ageMs <= maxQuoteAgeMs && fetchedMs - nowMs <= MAX_FUTURE_CLOCK_SKEW_MS
  return { fresh, normalizedIso: new Date(fetchedMs).toISOString() }
}

export function authorizeJupiterHandoff(params: {
  verdict: DecisionVerdict
  inputMint: string
  requestedAmountAtomic: string
  quote: SellQuoteEvidence | null | undefined
  nowMs: number
  maxQuoteAgeMs: number
  minOutUsdcFloor: number
  reasons: readonly DecisionReason[]
}): JupiterHandoffAuthorization {
  const mint = typeof params.inputMint === 'string' ? params.inputMint.trim() : ''
  const amount = typeof params.requestedAmountAtomic === 'string' ? params.requestedAmountAtomic.trim() : ''
  const validMint = isValidSolanaMint(mint) && mint !== CANONICAL_SOLANA_USDC_MINT
  const validAmount = isValidAtomicAmount(amount)
  const validMinOutFloor = Number.isFinite(params.minOutUsdcFloor) && params.minOutUsdcFloor > 0
  const q = params.quote
  const freshness = evaluateQuoteFreshness(q?.fetchedAt, params.nowMs, params.maxQuoteAgeMs)

  const impact = q?.priceImpactPctPoints
  const impactValid =
    typeof impact === 'number' &&
    Number.isFinite(impact) &&
    !(q?.inUsdValue === 0 && impact <= -99) &&
    (impact < 0 ? Math.abs(impact) : 0) < DEFAULT_DECISION_POLICY_FLOORS.refuseAdverseImpactPct

  const outUsdcConsistent =
    q?.outUsdc === null ||
    q?.outUsdc === undefined ||
    (typeof q.outUsdc === 'number' &&
      Number.isFinite(q.outUsdc) &&
      typeof q.minimumOutUsdc === 'number' &&
      Number.isFinite(q.minimumOutUsdc) &&
      q.outUsdc >= q.minimumOutUsdc)

  const quoteValid =
    Boolean(q) &&
    validMinOutFloor &&
    q!.status === 'quoted' &&
    q!.inputMint === mint &&
    q!.outputMint === CANONICAL_SOLANA_USDC_MINT &&
    q!.requestedAmountAtomic === amount &&
    isValidAtomicAmount(q!.outAmountAtomic) &&
    isValidAtomicAmount(q!.minimumOutAmountAtomic) &&
    BigInt(q!.minimumOutAmountAtomic!) <= BigInt(q!.outAmountAtomic!) &&
    typeof q!.minimumOutUsdc === 'number' &&
    Number.isFinite(q!.minimumOutUsdc) &&
    q!.minimumOutUsdc >= params.minOutUsdcFloor &&
    Number(q!.minimumOutAmountAtomic!) / USDC_ATOMIC_PER_UNIT >= params.minOutUsdcFloor &&
    outUsdcConsistent &&
    impactValid &&
    freshness.fresh

  const hasRefuseReason = params.reasons.some((r) => r.severity === 'refuse')
  const canAuthorize =
    (params.verdict === 'deep' || params.verdict === 'thin') &&
    !hasRefuseReason &&
    validMint &&
    validAmount &&
    quoteValid

  if (!canAuthorize) {
    const refuseMessages = params.reasons.filter((r) => r.severity === 'refuse').map((r) => r.message)
    return {
      authorized: false,
      externalUrl: null,
      executionModel: 'refused',
      amountBoundInUrl: false,
      inputMint: validMint ? mint : null,
      outputMint: CANONICAL_SOLANA_USDC_MINT,
      quotedInputAmountAtomic: validAmount ? amount : null,
      quotedOutputAmountAtomic: null,
      quotedMinimumOutputAmountAtomic: null,
      quoteFetchedAt: freshness.normalizedIso,
      note: 'External Jupiter handoff is blocked because conservative execution floors or quote integrity checks failed.',
      blockingReasons:
        refuseMessages.length > 0
          ? refuseMessages
          : ['External Jupiter handoff blocked by fail-closed policy or quote integrity checks.'],
    }
  }

  return {
    authorized: true,
    externalUrl: buildJupiterPairExternalUrl(mint),
    executionModel: 'user_signed_on_jupiter',
    amountBoundInUrl: false,
    inputMint: mint,
    outputMint: CANONICAL_SOLANA_USDC_MINT,
    quotedInputAmountAtomic: amount,
    quotedOutputAmountAtomic: q!.outAmountAtomic!,
    quotedMinimumOutputAmountAtomic: q!.minimumOutAmountAtomic!,
    quoteFetchedAt: freshness.normalizedIso,
    note: 'Opens Jupiter with the validated input token and canonical USDC pair. This URL does not lock or bind sell amount or slippage; review and sign the trade directly on Jupiter.',
    blockingReasons: [],
  }
}

function mapAuthorityRisk(flag: 'enabled' | 'disabled' | 'unknown' | undefined): RiskFlagState {
  if (flag === 'enabled') return 'positive_risk'
  if (flag === 'disabled') return 'not_detected'
  return 'unknown'
}

function mapTransferHookRisk(flag: 'present' | 'not_detected' | 'unknown' | undefined): RiskFlagState {
  if (flag === 'present') return 'positive_risk'
  if (flag === 'not_detected') return 'not_detected'
  return 'unknown'
}

export function evaluateDecisionPolicy(input: DecisionPolicyInput): DecisionPolicyResult {
  const reasons: DecisionReason[] = []
  const executionReasons: DecisionReason[] = []
  const execution = input.stage !== 'token'
  const nowMs =
    input.now instanceof Date ? input.now.getTime() : input.now ? Date.parse(input.now) : Date.now()
  const maxQuoteAgeMs =
    typeof input.maxQuoteAgeMs === 'number' && Number.isFinite(input.maxQuoteAgeMs) && input.maxQuoteAgeMs > 0
      ? input.maxQuoteAgeMs
      : DEFAULT_MAX_QUOTE_AGE_MS
  const minOutUsdcFloor =
    typeof input.minOutUsdcFloor === 'number' && Number.isFinite(input.minOutUsdcFloor) && input.minOutUsdcFloor > 0
      ? input.minOutUsdcFloor
      : DEFAULT_DECISION_POLICY_FLOORS.minOutUsdcFloor

  const mint = typeof input.inputMint === 'string' ? input.inputMint.trim() : ''
  const amount = typeof input.requestedAmountAtomic === 'string' ? input.requestedAmountAtomic.trim() : ''

  if (!isValidSolanaMint(mint) || mint === CANONICAL_SOLANA_USDC_MINT) {
    reasons.push({
      code: 'invalid_mint',
      severity: 'refuse',
      message: 'Input mint is missing, invalid, or identical to canonical Solana USDC.',
      action: 'Provide a valid non-USDC Solana SPL mint address before requesting a sell quote.',
    })
  }
  const q = execution ? input.quote : null
  if (execution) {
    if (!isValidAtomicAmount(amount)) {
      executionReasons.push({
        code: 'invalid_amount',
        severity: 'refuse',
        message: 'Requested sell amount must be a positive SPL integer in smallest token units.',
        action: 'Enter a valid positive integer sell size in atomic token units.',
      })
    }

    if (!q) {
      executionReasons.push({
        code: 'quote_missing',
        severity: 'refuse',
        message: 'No Jupiter sell quote was provided.',
        action: 'Fetch a fresh quote-only Swap v2 order before attempting handoff.',
      })
    } else if (q.status === 'no_route') {
      executionReasons.push({
        code: 'quote_no_route',
        severity: 'refuse',
        message: 'Jupiter returned no executable route to canonical USDC for this sell size.',
        action: 'Do not proceed to swap; reduce size or verify active pool routing.',
      })
    } else if (q.status === 'unavailable') {
      executionReasons.push({
        code: 'quote_unavailable',
        severity: 'refuse',
        message: 'Jupiter quote service is currently unavailable.',
        action: 'Retry quote retrieval once Jupiter Swap v2 responds.',
      })
    } else if (q.status !== 'quoted') {
      executionReasons.push({
        code: 'quote_unavailable',
        severity: 'refuse',
        message: 'Jupiter quote did not return a quoted status.',
        action: 'Refresh quote retrieval before attempting handoff.',
      })
    } else {
      if (q.inputMint !== mint || q.outputMint !== CANONICAL_SOLANA_USDC_MINT) {
        executionReasons.push({
          code: 'quote_mint_mismatch',
          severity: 'refuse',
          message: 'Quote token pair does not match the validated input mint and canonical USDC.',
          action: 'Discard this quote and request a fresh quote for the exact pair.',
        })
      }
      if (q.requestedAmountAtomic !== amount) {
        executionReasons.push({
          code: 'quote_size_mismatch',
          severity: 'refuse',
          message: 'Quoted input amount does not match the exact requested sell size.',
          action: 'Re-fetch a fresh quote tied to the exact requested atomic amount.',
        })
      }
      const freshness = evaluateQuoteFreshness(q.fetchedAt, nowMs, maxQuoteAgeMs)
      if (!freshness.fresh) {
        executionReasons.push({
          code: 'quote_stale',
          severity: 'refuse',
          message: 'Jupiter sell quote is stale or carries an invalid timestamp.',
          action: 'Refresh the Jupiter sell quote before authorizing handoff.',
        })
      }

      const outValid = isValidAtomicAmount(q.outAmountAtomic)
      const minOutValid = isValidAtomicAmount(q.minimumOutAmountAtomic)
      const hasOutUsdc = q.outUsdc !== null && q.outUsdc !== undefined
      const outUsdcInconsistent =
        hasOutUsdc &&
        (typeof q.outUsdc !== 'number' ||
          !Number.isFinite(q.outUsdc) ||
          (typeof q.minimumOutUsdc === 'number' && Number.isFinite(q.minimumOutUsdc) && q.outUsdc < q.minimumOutUsdc))
      if (!outValid || !minOutValid) {
        executionReasons.push({
          code: 'quote_zero_or_invalid_output',
          severity: 'refuse',
          message: 'Quote output or minimum output is zero or invalid.',
          action: 'Do not proceed with a zero-output quote; try a valid sell size.',
        })
      } else if (BigInt(q.minimumOutAmountAtomic!) > BigInt(q.outAmountAtomic!) || outUsdcInconsistent) {
        executionReasons.push({
          code: 'quote_inconsistent_minimum_output',
          severity: 'refuse',
          message: 'Quoted minimum output exceeds expected output.',
          action: 'Discard inconsistent quote data and re-query Jupiter.',
        })
      } else if (
        typeof q.minimumOutUsdc !== 'number' ||
        !Number.isFinite(q.minimumOutUsdc) ||
        q.minimumOutUsdc < minOutUsdcFloor ||
        Number(q.minimumOutAmountAtomic!) / USDC_ATOMIC_PER_UNIT < minOutUsdcFloor
      ) {
        executionReasons.push({
          code: 'quote_below_output_floor',
          severity: 'refuse',
          message: `Quoted minimum output is below the conservative $${minOutUsdcFloor.toFixed(2)} USDC floor.`,
          action: 'Increase sell size above dust levels or refuse execution.',
        })
      }

      const impact = q.priceImpactPctPoints
      if (typeof impact !== 'number' || !Number.isFinite(impact)) {
        executionReasons.push({
          code: 'quote_price_impact_unavailable',
          severity: 'refuse',
          message: 'Quote price impact is missing or non-numeric.',
          action: 'Refuse blind execution until price impact is reported.',
        })
      } else if (q.inUsdValue === 0 && impact <= -99) {
        executionReasons.push({
          code: 'quote_unpriced_or_total_loss',
          severity: 'refuse',
          message: 'Upstream reported zero input USD valuation and -100% price impact.',
          action: 'Refuse handoff; verify pool pricing and token valuation before trading.',
        })
      } else {
        const adverseImpactPct = impact < 0 ? Math.abs(impact) : 0
        if (adverseImpactPct >= DEFAULT_DECISION_POLICY_FLOORS.refuseAdverseImpactPct) {
          executionReasons.push({
            code: 'severe_price_impact',
            severity: 'refuse',
            message: `Quoted adverse price impact (${adverseImpactPct.toFixed(2)}%) meets or exceeds the ${DEFAULT_DECISION_POLICY_FLOORS.refuseAdverseImpactPct}% refusal cap.`,
            action: 'Split the sell into smaller tranches or refrain from selling into thin depth.',
          })
        } else if (adverseImpactPct > DEFAULT_DECISION_POLICY_FLOORS.deepMaxAdverseImpactPct) {
          executionReasons.push({
            code: 'elevated_price_impact',
            severity: 'caution',
            message: `Quoted adverse price impact is ${adverseImpactPct.toFixed(2)}% (above the ${DEFAULT_DECISION_POLICY_FLOORS.deepMaxAdverseImpactPct}% Deep threshold).`,
            action: 'Consider reducing sell size or verifying slippage tolerance before signing on Jupiter.',
          })
        }
      }
    }
  }

  const mintAuthority = mapAuthorityRisk(input.security?.mintAuthority)
  const freezeAuthority = mapAuthorityRisk(input.security?.freezeAuthority)
  const transferFeeOrHookRisk = mapTransferHookRisk(input.security?.transferFeeOrHookRisk)
  const honeypot = mapAuthorityRisk(input.security?.honeypot)

  if (mintAuthority === 'positive_risk') {
    reasons.push({
      code: 'mint_authority_active',
      severity: 'refuse',
      message: 'Mint authority is active; supply can be dilated without notice.',
      action: 'Refuse execution while mint authority remains enabled.',
    })
  } else if (mintAuthority === 'unknown') {
    reasons.push({
      code: 'mint_authority_unknown',
      severity: 'caution',
      message: 'Mint authority status is unknown (not verified disabled).',
      action: 'Verify token mint authority on-chain before committing larger size.',
    })
  }

  if (freezeAuthority === 'positive_risk') {
    reasons.push({
      code: 'freeze_authority_active',
      severity: 'refuse',
      message: 'Freeze authority is active; token accounts can be frozen.',
      action: 'Refuse execution while freeze authority remains enabled.',
    })
  } else if (freezeAuthority === 'unknown') {
    reasons.push({
      code: 'freeze_authority_unknown',
      severity: 'caution',
      message: 'Freeze authority status is unknown (not verified disabled).',
      action: 'Verify token freeze authority on-chain before signing.',
    })
  }

  if (transferFeeOrHookRisk === 'positive_risk') {
    reasons.push({
      code: 'transfer_fee_or_hook_risk',
      severity: 'refuse',
      message: 'Token-2022 transfer fee or custom transfer hook risk was detected.',
      action: 'Refuse automated handoff; inspect token extensions manually.',
    })
  } else if (transferFeeOrHookRisk === 'unknown') {
    reasons.push({
      code: 'transfer_fee_or_hook_unknown',
      severity: 'caution',
      message: 'Token-2022 extension risk is unknown.',
      action: 'Confirm whether transfer fees or hooks apply before signing on Jupiter.',
    })
  }

  if (honeypot === 'positive_risk') {
    reasons.push({
      code: 'honeypot_flagged',
      severity: 'refuse',
      message: 'Provider security telemetry flagged this token as a honeypot (provider-reported, not independently proven).',
      action: 'Refuse Jupiter handoff when a provider honeypot flag is reported.',
    })
  } else if (honeypot === 'unknown') {
    reasons.push({
      code: 'honeypot_status_unknown',
      severity: 'caution',
      message: 'Honeypot status is unknown (provider telemetry did not confirm clear and no independent sell simulation was run).',
      action: 'Treat unverified honeypot status cautiously; confirm sellability independently before committing larger size.',
    })
  }

  const poolAgeHours = normalizeNonNegativeNumber(input.security?.poolAgeHours)
  const poolAgeState: 'known' | 'unknown' = poolAgeHours !== null ? 'known' : 'unknown'
  if (poolAgeState === 'unknown') {
    reasons.push({
      code: 'pool_age_unknown',
      severity: 'caution',
      message: 'Oldest reported pool age is unknown.',
      action: 'Verify pool creation age before trading larger size.',
    })
  } else if (poolAgeHours! < DEFAULT_DECISION_POLICY_FLOORS.deepMinPoolAgeHours) {
    reasons.push({
      code: 'new_pool_age',
      severity: 'caution',
      message: `Oldest reported pool age (${poolAgeHours!.toFixed(1)}h) is under the ${DEFAULT_DECISION_POLICY_FLOORS.deepMinPoolAgeHours}h Deep threshold.`,
      action: 'Treat early-stage pools with extra caution and small test size.',
    })
  }

  let liquidityState: 'known' | 'empty' | 'unknown' = 'unknown'
  if (!input.liquidity || input.liquidity.status === 'unavailable') {
    liquidityState = 'unknown'
    reasons.push({
      code: 'pool_liquidity_unknown',
      severity: 'caution',
      message: 'Pool reserve depth is unavailable. A quote cannot establish overall liquidity.',
      action: 'Check live pool reserves before trading larger amounts.',
    })
  } else if (input.liquidity.status === 'empty') {
    liquidityState = 'empty'
    reasons.push({
      code: 'no_pool_liquidity',
      severity: 'refuse',
      message: 'No active Solana DEX pool reserves were reported for this mint.',
      action: 'Do not proceed without verifiable pool liquidity.',
    })
  } else {
    const totalReserve = normalizeNonNegativeNumber(input.liquidity.totalTopPoolsReserveUsd)
    const largestReserve = normalizeNonNegativeNumber(input.liquidity.largestPoolReserveUsd)
    if (totalReserve === null || largestReserve === null || largestReserve > totalReserve) {
      liquidityState = 'unknown'
      reasons.push({
        code: 'pool_liquidity_unknown',
        severity: 'caution',
        message:
          totalReserve !== null && largestReserve !== null && largestReserve > totalReserve
            ? 'Reported largest pool reserve exceeds total top-pool reserves.'
            : 'Pool reserve figures are incomplete.',
        action: 'Verify reported pool reserves before sizing up.',
      })
    } else {
      liquidityState = 'known'
      if (
        totalReserve < DEFAULT_DECISION_POLICY_FLOORS.refuseMinTotalPoolsUsd ||
        largestReserve < DEFAULT_DECISION_POLICY_FLOORS.refuseMinLargestPoolUsd
      ) {
        reasons.push({
          code: 'negligible_pool_liquidity',
          severity: 'refuse',
          message: `Pool reserves ($${Math.round(largestReserve).toLocaleString('en-US')} largest / $${Math.round(totalReserve).toLocaleString('en-US')} top pools) fall below the conservative minimum liquidity floor.`,
          action: 'Refuse handoff in negligible liquidity.',
        })
      } else {
        const quoteUsd =
          q && typeof q.inUsdValue === 'number' && Number.isFinite(q.inUsdValue) && q.inUsdValue > 0
            ? q.inUsdValue
            : q && typeof q.outUsdc === 'number' && Number.isFinite(q.outUsdc) && q.outUsdc > 0
              ? q.outUsdc
              : q && typeof q.minimumOutUsdc === 'number' && Number.isFinite(q.minimumOutUsdc) && q.minimumOutUsdc > 0
                ? q.minimumOutUsdc
                : q && isValidAtomicAmount(q.outAmountAtomic)
                  ? Number(q.outAmountAtomic) / USDC_ATOMIC_PER_UNIT
                  : null
        const sizeRatio = quoteUsd !== null && largestReserve > 0 ? quoteUsd / largestReserve : null
        if (sizeRatio !== null && sizeRatio > DEFAULT_DECISION_POLICY_FLOORS.refuseMaxSizeToLargestPoolRatio) {
          executionReasons.push({
            code: 'size_exceeds_pool_absorption_cap',
            severity: 'refuse',
            message: `Requested sell exceeds ${(DEFAULT_DECISION_POLICY_FLOORS.refuseMaxSizeToLargestPoolRatio * 100).toFixed(0)}% of the largest pool reserve.`,
            action: 'Reduce sell size to stay within conservative pool absorption bounds.',
          })
        } else if (sizeRatio !== null && sizeRatio > DEFAULT_DECISION_POLICY_FLOORS.deepMaxSizeToLargestPoolRatio) {
          executionReasons.push({
            code: 'size_above_deep_reserve_ratio',
            severity: 'caution',
            message: `The requested sell is above ${(DEFAULT_DECISION_POLICY_FLOORS.deepMaxSizeToLargestPoolRatio * 100).toFixed(0)}% of the largest reported pool reserve.`,
            action: 'Review the quote and minimum output at this size.',
          })
        }
        if (
          totalReserve < DEFAULT_DECISION_POLICY_FLOORS.deepMinTotalPoolsUsd ||
          largestReserve < DEFAULT_DECISION_POLICY_FLOORS.deepMinLargestPoolUsd
        ) {
          reasons.push({
            code: 'thin_pool_liquidity',
            severity: 'caution',
            message: `Pool reserves ($${Math.round(largestReserve).toLocaleString('en-US')} largest / $${Math.round(totalReserve).toLocaleString('en-US')} top pools) are below the Deep depth threshold.`,
            action: 'Limit trade size and verify minimum USDC output before signing on Jupiter.',
          })
        }
      }
    }
  }

  let holderConcentrationState: 'known' | 'empty' | 'unknown' = 'unknown'
  if (!input.holders || input.holders.status === 'unavailable') {
    holderConcentrationState = 'unknown'
    reasons.push({
      code: 'holder_concentration_unknown',
      severity: 'caution',
      message: 'Top-10 non-pool concentration is unavailable.',
      action: 'Inspect top holder distribution before committing meaningful size.',
    })
  } else if (input.holders.status === 'empty') {
    holderConcentrationState = 'empty'
    reasons.push({
      code: 'holder_data_empty',
      severity: 'caution',
      message: 'No eligible holder accounts were returned.',
      action: 'Inspect holder distribution before committing meaningful size.',
    })
  } else {
    const top10 = normalizeNonNegativeNumber(input.holders.top10SharePct)
    if (top10 === null || top10 > 100) {
      holderConcentrationState = 'unknown'
      reasons.push({
        code: 'holder_concentration_unknown',
        severity: 'caution',
        message: 'Top-10 account share could not be verified.',
        action: 'Inspect top holder distribution manually.',
      })
    } else {
      holderConcentrationState = 'known'
      if (top10 >= DEFAULT_DECISION_POLICY_FLOORS.refuseTop10SharePct) {
        reasons.push({
          code: 'extreme_holder_concentration',
          severity: 'refuse',
          message: `Sounding conservative policy: ≥${DEFAULT_DECISION_POLICY_FLOORS.refuseTop10SharePct}% top-10 non-pool concentration blocks handoff (${top10}% of supply reported).`,
          action: 'Refuse handoff due to extreme supply concentration.',
        })
      } else if (top10 >= DEFAULT_DECISION_POLICY_FLOORS.deepMaxTop10SharePct) {
        reasons.push({
          code: 'elevated_holder_concentration',
          severity: 'caution',
          message: `Elevated top-10 non-pool concentration (${top10}% of supply).`,
          action: 'Keep sell size conservative and watch for large-holder exits.',
        })
      }
    }
  }

  const hasPositiveRisk =
    mintAuthority === 'positive_risk' ||
    freezeAuthority === 'positive_risk' ||
    transferFeeOrHookRisk === 'positive_risk' ||
    honeypot === 'positive_risk'

  const hasUnknownRisk =
    mintAuthority === 'unknown' ||
    freezeAuthority === 'unknown' ||
    transferFeeOrHookRisk === 'unknown' ||
    honeypot === 'unknown' ||
    liquidityState === 'unknown' ||
    holderConcentrationState === 'unknown' ||
    poolAgeState === 'unknown'

  reasons.push(...executionReasons)
  const hasRefuse = reasons.some((r) => r.severity === 'refuse')
  const hasCaution = reasons.some((r) => r.severity === 'caution')

  const verdict: DecisionVerdict = hasRefuse ? 'refuse' : hasCaution || hasUnknownRisk ? 'thin' : 'deep'

  const orderedReasons = [...reasons].sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === 'refuse' ? -1 : 1
    return a.code.localeCompare(b.code)
  })

  const handoff = authorizeJupiterHandoff({
    verdict,
    inputMint: mint,
    requestedAmountAtomic: amount,
    quote: q,
    nowMs,
    maxQuoteAgeMs,
    minOutUsdcFloor,
    reasons: orderedReasons,
  })

  return {
    verdict,
    reasons: orderedReasons,
    executionReasons: orderedReasons.filter((reason) => executionReasons.includes(reason)),
    advisoryNotice: 'Sounding is a decision aid computed from public data. A clean reading is not a guarantee.',
    riskAssessment: {
      mintAuthority,
      freezeAuthority,
      transferFeeOrHookRisk,
      honeypot,
      liquidityState,
      holderConcentrationState,
      poolAgeState,
      hasPositiveRisk,
      hasUnknownRisk,
    },
    handoff,
  }
}
