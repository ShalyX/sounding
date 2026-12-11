import { describe, expect, it } from 'vitest'
import {
  CANONICAL_SOLANA_USDC_MINT,
  evaluateDecisionPolicy,
  type DecisionPolicyInput,
} from '../../api/_lib/decisionPolicy.ts'

const ACT_MINT = 'GJAFwWjJ3vnTsrQVabjBVK2TYB1YtRCQXRDfDgUnpump'
const NOW = new Date('2026-12-09T19:00:00.000Z')
const FRESH_AT = '2026-12-09T18:59:45.000Z'

function baseInput(overrides: Partial<DecisionPolicyInput> = {}): DecisionPolicyInput {
  return {
    inputMint: ACT_MINT,
    requestedAmountAtomic: '100000000',
    now: NOW,
    quote: {
      status: 'quoted',
      inputMint: ACT_MINT,
      outputMint: CANONICAL_SOLANA_USDC_MINT,
      requestedAmountAtomic: '100000000',
      outAmountAtomic: '12500000',
      minimumOutAmountAtomic: '12375000',
      outUsdc: 12.5,
      minimumOutUsdc: 12.375,
      priceImpactPctPoints: -0.45,
      inUsdValue: 12.56,
      slippageBps: 100,
      fetchedAt: FRESH_AT,
    },
    liquidity: {
      status: 'available',
      totalTopPoolsReserveUsd: 250_000,
      largestPoolReserveUsd: 180_000,
    },
    holders: {
      status: 'available',
      top10SharePct: 22.4,
    },
    security: {
      mintAuthority: 'disabled',
      freezeAuthority: 'disabled',
      transferFeeOrHookRisk: 'not_detected',
      honeypot: 'disabled',
      poolAgeHours: 720,
    },
    ...overrides,
  }
}

describe('decisionPolicy fail-closed quote & identity validation', () => {
  it('refuses with no external URL when quote is missing, no_route, stale, or mismatched to requested size', () => {
    const noRoute = evaluateDecisionPolicy(
      baseInput({
        quote: {
          status: 'no_route',
          inputMint: ACT_MINT,
          outputMint: CANONICAL_SOLANA_USDC_MINT,
          requestedAmountAtomic: '100000000',
          fetchedAt: FRESH_AT,
        },
      }),
    )
    expect(noRoute.verdict).toBe('refuse')
    expect(noRoute.handoff.authorized).toBe(false)
    expect(noRoute.handoff.externalUrl).toBeNull()
    expect(noRoute.reasons.some((r) => r.code === 'quote_no_route')).toBe(true)

    const stale = evaluateDecisionPolicy(
      baseInput({
        quote: {
          ...baseInput().quote!,
          fetchedAt: '2026-12-09T18:55:00.000Z',
        },
      }),
    )
    expect(stale.verdict).toBe('refuse')
    expect(stale.handoff.authorized).toBe(false)
    expect(stale.handoff.externalUrl).toBeNull()
    expect(stale.reasons.some((r) => r.code === 'quote_stale')).toBe(true)

    const sizeMismatch = evaluateDecisionPolicy(
      baseInput({
        requestedAmountAtomic: '200000000',
      }),
    )
    expect(sizeMismatch.verdict).toBe('refuse')
    expect(sizeMismatch.handoff.authorized).toBe(false)
    expect(sizeMismatch.handoff.externalUrl).toBeNull()
    expect(sizeMismatch.reasons.some((r) => r.code === 'quote_size_mismatch')).toBe(true)
  })

  it('rejects invalid inputMint, USDC inputMint, invalid amount, sub-floor output, and quote mint mismatch', () => {
    const badMint = evaluateDecisionPolicy(baseInput({ inputMint: 'not-a-mint' }))
    expect(badMint.verdict).toBe('refuse')
    expect(badMint.handoff.externalUrl).toBeNull()

    const sameMint = evaluateDecisionPolicy(baseInput({ inputMint: CANONICAL_SOLANA_USDC_MINT }))
    expect(sameMint.verdict).toBe('refuse')
    expect(sameMint.handoff.externalUrl).toBeNull()

    const badAmount = evaluateDecisionPolicy(baseInput({ requestedAmountAtomic: '0.5' }))
    expect(badAmount.verdict).toBe('refuse')
    expect(badAmount.handoff.externalUrl).toBeNull()

    const subFloor = evaluateDecisionPolicy(
      baseInput({
        quote: {
          ...baseInput().quote!,
          outAmountAtomic: '5000',
          minimumOutAmountAtomic: '4900',
          outUsdc: 0.005,
          minimumOutUsdc: 0.0049,
        },
      }),
    )
    expect(subFloor.verdict).toBe('refuse')
    expect(subFloor.handoff.authorized).toBe(false)
    expect(subFloor.reasons.some((r) => r.code === 'quote_below_output_floor')).toBe(true)

    const mintMismatch = evaluateDecisionPolicy(
      baseInput({
        quote: {
          ...baseInput().quote!,
          outputMint: 'So11111111111111111111111111111111111111112',
        },
      }),
    )
    expect(mintMismatch.verdict).toBe('refuse')
    expect(mintMismatch.handoff.authorized).toBe(false)
    expect(mintMismatch.reasons.some((r) => r.code === 'quote_mint_mismatch')).toBe(true)
  })
})

describe('decisionPolicy deterministic Deep / Thin / Refuse verdicts and risk separation', () => {
  it('returns Deep with authorized user-signed Jupiter pair URL when all conservative floors pass and never labels safe', () => {
    const result = evaluateDecisionPolicy(baseInput())
    expect(result.verdict).toBe('deep')
    expect(result.riskAssessment.hasPositiveRisk).toBe(false)
    expect(result.riskAssessment.hasUnknownRisk).toBe(false)
    expect(result.riskAssessment.mintAuthority).toBe('not_detected')
    expect(result.riskAssessment.freezeAuthority).toBe('not_detected')
    expect(result.riskAssessment.honeypot).toBe('not_detected')
    expect(result.handoff.authorized).toBe(true)
    expect(result.handoff.executionModel).toBe('user_signed_on_jupiter')
    expect(result.handoff.amountBoundInUrl).toBe(false)
    expect(result.handoff.externalUrl).toBe(
      `https://jup.ag/swap?sell=${ACT_MINT}&buy=${CANONICAL_SOLANA_USDC_MINT}`,
    )
    expect(result.handoff.quotedInputAmountAtomic).toBe('100000000')
    expect(result.handoff.note.toLowerCase()).toContain('does not')
    expect(JSON.stringify(result)).not.toMatch(/\bsafe\b/i)
    expect(result).toEqual(evaluateDecisionPolicy(baseInput()))
  })

  it('returns Thin when risk is unknown (never positive) or depth/impact is moderate, keeping unknown distinct from positive risk', () => {
    const unknownSecurity = evaluateDecisionPolicy(
      baseInput({
        security: {
          mintAuthority: 'unknown',
          freezeAuthority: 'disabled',
          transferFeeOrHookRisk: 'unknown',
          poolAgeHours: null,
        },
      }),
    )
    expect(unknownSecurity.verdict).toBe('thin')
    expect(unknownSecurity.riskAssessment.hasPositiveRisk).toBe(false)
    expect(unknownSecurity.riskAssessment.hasUnknownRisk).toBe(true)
    expect(unknownSecurity.riskAssessment.mintAuthority).toBe('unknown')
    expect(unknownSecurity.riskAssessment.freezeAuthority).toBe('not_detected')
    expect(unknownSecurity.handoff.authorized).toBe(true)
    expect(unknownSecurity.handoff.externalUrl).toBe(
      `https://jup.ag/swap?sell=${ACT_MINT}&buy=${CANONICAL_SOLANA_USDC_MINT}`,
    )
    expect(unknownSecurity.reasons.some((r) => r.code === 'mint_authority_unknown')).toBe(true)
    expect(JSON.stringify(unknownSecurity)).not.toMatch(/\bsafe\b/i)

    const moderateThin = evaluateDecisionPolicy(
      baseInput({
        quote: { ...baseInput().quote!, priceImpactPctPoints: -4.2 },
        liquidity: { status: 'available', totalTopPoolsReserveUsd: 30_000, largestPoolReserveUsd: 20_000 },
        holders: { status: 'available', top10SharePct: 50 },
      }),
    )
    expect(moderateThin.verdict).toBe('thin')
    expect(moderateThin.handoff.authorized).toBe(true)
    expect(moderateThin.reasons.some((r) => r.code === 'elevated_price_impact')).toBe(true)
    expect(moderateThin.reasons.some((r) => r.code === 'thin_pool_liquidity')).toBe(true)
    expect(moderateThin.reasons.some((r) => r.code === 'elevated_holder_concentration')).toBe(true)
  })

  it.each([[49.99, 'deep'], [50, 'thin'], [79.99, 'thin'], [80, 'refuse']] as const)('assigns the filtered holder policy at %s%%', (pct, verdict) => {
    const result = evaluateDecisionPolicy(baseInput({ holders: { status: 'available', top10SharePct: pct } }))
    expect(result.verdict).toBe(verdict)
    expect(result.handoff.authorized).toBe(verdict !== 'refuse')
  })

  it.each(['empty', 'unavailable'] as const)('warns without blocking when holder coverage is %s', status => {
    const result = evaluateDecisionPolicy(baseInput({ holders: { status } }))
    expect(result.verdict).toBe('thin')
    expect(result.handoff.authorized).toBe(true)
  })

  it('returns Refuse and blocks Jupiter URL on positive security risk, extreme concentration, negligible liquidity, or severe price impact', () => {
    const activeMintAuth = evaluateDecisionPolicy(
      baseInput({
        security: { mintAuthority: 'enabled', freezeAuthority: 'disabled', poolAgeHours: 720 },
      }),
    )
    expect(activeMintAuth.verdict).toBe('refuse')
    expect(activeMintAuth.riskAssessment.hasPositiveRisk).toBe(true)
    expect(activeMintAuth.riskAssessment.mintAuthority).toBe('positive_risk')
    expect(activeMintAuth.handoff.authorized).toBe(false)
    expect(activeMintAuth.handoff.externalUrl).toBeNull()
    expect(activeMintAuth.reasons.some((r) => r.code === 'mint_authority_active')).toBe(true)

    const activeFreezeAuth = evaluateDecisionPolicy(
      baseInput({
        security: { mintAuthority: 'disabled', freezeAuthority: 'enabled', poolAgeHours: 720 },
      }),
    )
    expect(activeFreezeAuth.verdict).toBe('refuse')
    expect(activeFreezeAuth.riskAssessment.hasPositiveRisk).toBe(true)
    expect(activeFreezeAuth.handoff.externalUrl).toBeNull()

    const extremeConcentration = evaluateDecisionPolicy(
      baseInput({
        holders: { status: 'available', top10SharePct: 80 },
      }),
    )
    expect(extremeConcentration.verdict).toBe('refuse')
    expect(extremeConcentration.handoff.externalUrl).toBeNull()
    expect(extremeConcentration.reasons.some((r) => r.code === 'extreme_holder_concentration')).toBe(true)

    const negligibleLiquidity = evaluateDecisionPolicy(
      baseInput({
        liquidity: { status: 'available', totalTopPoolsReserveUsd: 4_200, largestPoolReserveUsd: 4_200 },
      }),
    )
    expect(negligibleLiquidity.verdict).toBe('refuse')
    expect(negligibleLiquidity.handoff.externalUrl).toBeNull()
    expect(negligibleLiquidity.reasons.some((r) => r.code === 'negligible_pool_liquidity')).toBe(true)

    const severeImpact = evaluateDecisionPolicy(
      baseInput({
        quote: { ...baseInput().quote!, priceImpactPctPoints: -14.5 },
      }),
    )
    expect(severeImpact.verdict).toBe('refuse')
    expect(severeImpact.handoff.externalUrl).toBeNull()
    expect(severeImpact.reasons.some((r) => r.code === 'severe_price_impact')).toBe(true)

    const unpricedInputImpact = evaluateDecisionPolicy(
      baseInput({
        quote: { ...baseInput().quote!, inUsdValue: 0, priceImpactPctPoints: -100 },
      }),
    )
    expect(unpricedInputImpact.verdict).toBe('refuse')
    expect(unpricedInputImpact.handoff.externalUrl).toBeNull()
  })

  it('enforces authorizeJupiterHandoff fail-closed gate directly and handles empty pools, transfer hook risk, and absorption cap', async () => {
    const { authorizeJupiterHandoff } = await import('../../api/_lib/decisionPolicy.ts')
    const refusedHandoff = authorizeJupiterHandoff({
      verdict: 'refuse',
      inputMint: ACT_MINT,
      requestedAmountAtomic: '100000000',
      quote: baseInput().quote,
      nowMs: NOW.getTime(),
      maxQuoteAgeMs: 60_000,
      minOutUsdcFloor: 0.01,
      reasons: [],
    })
    expect(refusedHandoff.authorized).toBe(false)
    expect(refusedHandoff.externalUrl).toBeNull()
    expect(refusedHandoff.executionModel).toBe('refused')

    const emptyPools = evaluateDecisionPolicy(
      baseInput({
        liquidity: { status: 'empty' },
      }),
    )
    expect(emptyPools.verdict).toBe('refuse')
    expect(emptyPools.riskAssessment.liquidityState).toBe('empty')
    expect(emptyPools.handoff.externalUrl).toBeNull()

    const hookRisk = evaluateDecisionPolicy(
      baseInput({
        security: {
          mintAuthority: 'disabled',
          freezeAuthority: 'disabled',
          transferFeeOrHookRisk: 'present',
          poolAgeHours: 720,
        },
      }),
    )
    expect(hookRisk.verdict).toBe('refuse')
    expect(hookRisk.riskAssessment.hasPositiveRisk).toBe(true)
    expect(hookRisk.handoff.externalUrl).toBeNull()

    const oversizedTrade = evaluateDecisionPolicy(
      baseInput({
        quote: { ...baseInput().quote!, inUsdValue: 10_000, outUsdc: 9_950, minimumOutUsdc: 9_900 },
        liquidity: { status: 'available', totalTopPoolsReserveUsd: 120_000, largestPoolReserveUsd: 80_000 },
      }),
    )
    expect(oversizedTrade.verdict).toBe('refuse')
    expect(oversizedTrade.reasons.some((r) => r.code === 'size_exceeds_pool_absorption_cap')).toBe(true)
    expect(oversizedTrade.handoff.externalUrl).toBeNull()
  })
})

describe('decisionPolicy honeypot security evidence and guard enforcement', () => {
  it('hard refuses when provider reports honeypot enabled, framing it as provider-reported rather than independently proven', () => {
    const result = evaluateDecisionPolicy(
      baseInput({
        security: {
          mintAuthority: 'disabled',
          freezeAuthority: 'disabled',
          transferFeeOrHookRisk: 'not_detected',
          honeypot: 'enabled',
          poolAgeHours: 720,
        },
      }),
    )

    expect(result.verdict).toBe('refuse')
    expect(result.riskAssessment.honeypot).toBe('positive_risk')
    expect(result.riskAssessment.hasPositiveRisk).toBe(true)
    expect(result.riskAssessment.hasUnknownRisk).toBe(false)
    expect(result.handoff.authorized).toBe(false)
    expect(result.handoff.executionModel).toBe('refused')
    expect(result.handoff.externalUrl).toBeNull()
    const reason = result.reasons.find((r) => r.code === 'honeypot_flagged')
    expect(reason).toBeDefined()
    expect(reason?.severity).toBe('refuse')
    expect(reason?.message.toLowerCase()).toContain('provider')
    expect(reason?.message.toLowerCase()).toContain('not independently proven')
    expect(result.handoff.blockingReasons).toContain(reason?.message)
    expect(JSON.stringify(result)).not.toMatch(/\bsafe\b/i)
  })

  it('keeps honeypot unknown and omitted distinct from clear and positive risk, allowing Thin only when quote and known risk floors permit', () => {
    const explicitUnknown = evaluateDecisionPolicy(
      baseInput({
        security: {
          mintAuthority: 'disabled',
          freezeAuthority: 'disabled',
          transferFeeOrHookRisk: 'not_detected',
          honeypot: 'unknown',
          poolAgeHours: 720,
        },
      }),
    )
    expect(explicitUnknown.verdict).toBe('thin')
    expect(explicitUnknown.riskAssessment.honeypot).toBe('unknown')
    expect(explicitUnknown.riskAssessment.hasPositiveRisk).toBe(false)
    expect(explicitUnknown.riskAssessment.hasUnknownRisk).toBe(true)
    expect(explicitUnknown.handoff.authorized).toBe(true)
    expect(explicitUnknown.reasons.some((r) => r.code === 'honeypot_status_unknown' && r.severity === 'caution')).toBe(true)
    expect(JSON.stringify(explicitUnknown)).not.toMatch(/\bsafe\b/i)

    const omittedHoneypot = evaluateDecisionPolicy(
      baseInput({
        security: {
          mintAuthority: 'disabled',
          freezeAuthority: 'disabled',
          transferFeeOrHookRisk: 'not_detected',
          poolAgeHours: 720,
        },
      }),
    )
    expect(omittedHoneypot.verdict).toBe('thin')
    expect(omittedHoneypot.riskAssessment.honeypot).toBe('unknown')
    expect(omittedHoneypot.riskAssessment.hasPositiveRisk).toBe(false)
    expect(omittedHoneypot.riskAssessment.hasUnknownRisk).toBe(true)
    expect(omittedHoneypot.handoff.authorized).toBe(true)
    expect(omittedHoneypot.reasons.some((r) => r.code === 'honeypot_status_unknown' && r.severity === 'caution')).toBe(true)

    const unknownHoneypotWithRefuseFloor = evaluateDecisionPolicy(
      baseInput({
        security: {
          mintAuthority: 'enabled',
          freezeAuthority: 'disabled',
          transferFeeOrHookRisk: 'not_detected',
          honeypot: 'unknown',
          poolAgeHours: 720,
        },
      }),
    )
    expect(unknownHoneypotWithRefuseFloor.verdict).toBe('refuse')
    expect(unknownHoneypotWithRefuseFloor.riskAssessment.honeypot).toBe('unknown')
    expect(unknownHoneypotWithRefuseFloor.riskAssessment.hasPositiveRisk).toBe(true)
    expect(unknownHoneypotWithRefuseFloor.handoff.authorized).toBe(false)
    expect(unknownHoneypotWithRefuseFloor.handoff.externalUrl).toBeNull()
  })

  it('enforces fail-closed guards on future-dated/invalid quotes, unexpected status, atomic output floor mismatch, and direct authorizeJupiterHandoff bypasses', async () => {
    const { authorizeJupiterHandoff } = await import('../../api/_lib/decisionPolicy.ts')

    const futureQuote = evaluateDecisionPolicy(
      baseInput({
        quote: {
          ...baseInput().quote!,
          fetchedAt: '2026-12-09T19:00:10.000Z',
        },
      }),
    )
    expect(futureQuote.verdict).toBe('refuse')
    expect(futureQuote.handoff.authorized).toBe(false)
    expect(futureQuote.reasons.some((r) => r.code === 'quote_stale')).toBe(true)

    const whitespaceSizeMismatch = evaluateDecisionPolicy(
      baseInput({
        quote: {
          ...baseInput().quote!,
          requestedAmountAtomic: ' 100000000 ',
        },
      }),
    )
    expect(whitespaceSizeMismatch.verdict).toBe('refuse')
    expect(whitespaceSizeMismatch.handoff.authorized).toBe(false)
    expect(whitespaceSizeMismatch.reasons.some((r) => r.code === 'quote_size_mismatch')).toBe(true)

    const unexpectedStatus = evaluateDecisionPolicy(
      baseInput({
        quote: {
          ...baseInput().quote!,
          status: 'error' as unknown as 'quoted',
        },
      }),
    )
    expect(unexpectedStatus.verdict).toBe('refuse')
    expect(unexpectedStatus.handoff.authorized).toBe(false)
    expect(unexpectedStatus.handoff.externalUrl).toBeNull()
    expect(unexpectedStatus.reasons.some((r) => r.severity === 'refuse')).toBe(true)

    const spoofedAtomicFloor = evaluateDecisionPolicy(
      baseInput({
        quote: {
          ...baseInput().quote!,
          outAmountAtomic: '5000',
          minimumOutAmountAtomic: '4900',
          outUsdc: 12.5,
          minimumOutUsdc: 12.375,
        },
      }),
    )
    expect(spoofedAtomicFloor.verdict).toBe('refuse')
    expect(spoofedAtomicFloor.handoff.authorized).toBe(false)
    expect(spoofedAtomicFloor.reasons.some((r) => r.code === 'quote_below_output_floor')).toBe(true)

    const infiniteMaxAgeDirect = authorizeJupiterHandoff({
      verdict: 'deep',
      inputMint: ACT_MINT,
      requestedAmountAtomic: '100000000',
      quote: { ...baseInput().quote!, fetchedAt: '2026-12-09T18:00:00.000Z' },
      nowMs: NOW.getTime(),
      maxQuoteAgeMs: Number.POSITIVE_INFINITY,
      minOutUsdcFloor: 0.01,
      reasons: [],
    })
    expect(infiniteMaxAgeDirect.authorized).toBe(false)
    expect(infiniteMaxAgeDirect.externalUrl).toBeNull()
    expect(infiniteMaxAgeDirect.blockingReasons.length).toBeGreaterThan(0)

    const severeImpactDirect = authorizeJupiterHandoff({
      verdict: 'thin',
      inputMint: ACT_MINT,
      requestedAmountAtomic: '100000000',
      quote: { ...baseInput().quote!, priceImpactPctPoints: -15 },
      nowMs: NOW.getTime(),
      maxQuoteAgeMs: 60_000,
      minOutUsdcFloor: 0.01,
      reasons: [],
    })
    expect(severeImpactDirect.authorized).toBe(false)
    expect(severeImpactDirect.externalUrl).toBeNull()

    const invertedLiquidity = evaluateDecisionPolicy(
      baseInput({
        liquidity: { status: 'available', totalTopPoolsReserveUsd: 100_000, largestPoolReserveUsd: 180_000 },
      }),
    )
    expect(invertedLiquidity.verdict).toBe('thin')
    expect(invertedLiquidity.riskAssessment.liquidityState).toBe('unknown')
    expect(invertedLiquidity.reasons.some((r) => r.code === 'pool_liquidity_unknown')).toBe(true)
  })
})
