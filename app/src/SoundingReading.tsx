import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import {
  CANONICAL_SOLANA_USDC_MINT,
  type DecisionReason,
  type RiskFlagState,
} from '../../api/_lib/decisionPolicy.ts'
import { toSellQuoteEvidence, type JupiterSellQuoteSuccess } from '../../api/jupiter.ts'
import { type CoingeckoDataSource } from './coingecko'
import {
  createDecisionEvidenceReader,
  mergeDecisionEvidenceLeg,
  type DecisionEvidence,
  type DecisionLegKey,
  type EvidenceLegResult,
  type Ohlcv7dEvidence,
} from './decisionEvidence'
import {
  compareRecheckedDecision,
  decimalAmountToAtomic,
  evaluateSoundingDecision,
  fetchJupiterSellQuote,
  formatAtomicAmount,
  type SoundingDecisionResult,
} from './soundingDecision'
import { formatDataSourceLabel } from './watchboardModel'
import './sounding-reading.css'

const usdWhole = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
const usdPrecise = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumSignificantDigits: 6 })
const utcClock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'UTC' })
const utcDay = new Intl.DateTimeFormat('en-GB', { month: 'short', day: 'numeric', timeZone: 'UTC' })

const evidenceReader = createDecisionEvidenceReader()

export type RecheckStatus = 'idle' | 'checking' | 'requires_re_review' | 'blocked' | 'proceed'

export interface RecheckState {
  status: RecheckStatus
  message: string | null
  externalUrl: string | null
}

export interface SoundingDecisionViewProps {
  mint: string
  symbol: string
  evidence: DecisionEvidence | null
  loading: boolean
  retryingLegs: Partial<Record<DecisionLegKey, boolean>>
  amountInput: string
  inputError: string | null
  quote: JupiterSellQuoteSuccess | null
  quoteMatchesInput: boolean
  quoteLoading: boolean
  quoteError: string | null
  rateLimitMessage: string | null
  decision: SoundingDecisionResult | null
  recheckState: RecheckState
  id?: string
  headingRef?: RefObject<HTMLHeadingElement | null>
  close?: () => void
  onAmountChange: (value: string) => void
  onFetchQuote: () => void
  onRetryLeg: (leg: DecisionLegKey) => void
  onRefreshAll: () => void
  onCheckAndOpen: () => void
  onResetRecheck: () => void
}

function formatUsdCompact(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'Not reported'
  if (value > 0 && value < 1) return '<$1'
  return usdWhole.format(value)
}

function formatPrice(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'Not reported'
  return usdPrecise.format(value)
}

function formatUtcTime(iso: string | null | undefined): string {
  if (!iso) return 'Not reported'
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return 'Not reported'
  return `${utcClock.format(ms)} UTC`
}

function legFailureMessage(leg: EvidenceLegResult<unknown>, fallback: string): string {
  if (leg.status === 'ready' || leg.status === 'empty') return ''
  return leg.message ?? leg.error ?? fallback
}

function verdictTitle(verdict: SoundingDecisionResult['verdict']): string {
  if (verdict === 'deep') return 'Deep'
  if (verdict === 'thin') return 'Thin'
  return 'Refuse'
}

function riskFlagLabel(state: RiskFlagState, positiveLabel: string, clearLabel: string): string {
  if (state === 'positive_risk') return positiveLabel
  if (state === 'not_detected') return clearLabel
  return 'Unknown'
}

function formatPoolAge(hours: number | null): string {
  if (hours === null || !Number.isFinite(hours)) return 'Unknown'
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))}m`
  if (hours < 48) return `${hours.toFixed(1)}h`
  const days = Math.floor(hours / 24)
  return `${days}d`
}

function buildSparklinePoints(ohlcv: Ohlcv7dEvidence): string {
  const candles = ohlcv.candles
  if (candles.length < 2) return ''
  const closes = candles.map((c) => c.close)
  const min = Math.min(...closes)
  const max = Math.max(...closes)
  const span = max - min
  const width = 240
  const height = 44
  const pad = 4
  return candles
    .map((c, idx) => {
      const x = (idx / (candles.length - 1)) * (width - pad * 2) + pad
      const y = span > 0 ? height - pad - ((c.close - min) / span) * (height - pad * 2) : height / 2
      return `${x.toFixed(1)},${y.toFixed(1)}`
    })
    .join(' ')
}

function LegRetryBox({
  legKey,
  label,
  leg,
  retrying,
  onRetry,
}: {
  legKey: DecisionLegKey
  label: string
  leg: EvidenceLegResult<unknown>
  retrying: boolean
  onRetry: (leg: DecisionLegKey) => void
}) {
  const msg = legFailureMessage(leg, `Could not load ${label.toLowerCase()} from CoinGecko.`)
  return (
    <div className="sr-leg-error" role="status">
      <p>{msg}</p>
      <button
        type="button"
        className="ow-secondary sr-retry-btn"
        disabled={retrying}
        onClick={() => onRetry(legKey)}
      >
        {retrying ? `Retrying ${label.toLowerCase()}…` : `Retry ${label.toLowerCase()}`}
      </button>
    </div>
  )
}

function LegSkeleton({ label }: { label: string }) {
  return (
    <div className="ow-skeletons">
      <span className="ow-sr">Loading {label} from CoinGecko…</span>
      <span className="ow-skeleton" aria-hidden="true" />
      <span className="ow-skeleton" aria-hidden="true" />
    </div>
  )
}

export function SoundingDecisionView({
  mint,
  symbol,
  evidence,
  loading,
  retryingLegs,
  amountInput,
  inputError,
  quote,
  quoteMatchesInput,
  quoteLoading,
  quoteError,
  rateLimitMessage,
  decision,
  recheckState,
  id = 'ow-evidence',
  headingRef,
  close,
  onAmountChange,
  onFetchQuote,
  onRetryLeg,
  onRefreshAll,
  onCheckAndOpen,
  onResetRecheck,
}: SoundingDecisionViewProps) {
  const amountInputId = useId()
  const displaySymbol = evidence?.identity.symbol ?? symbol
  const displayName = evidence?.identity.name ?? null
  const decimals = evidence?.identity.decimals ?? null

  const marketLeg = evidence?.legs.market
  const ohlcvLeg = evidence?.legs.ohlcv7d
  const poolsLeg = evidence?.legs.pools
  const holdersLeg = evidence?.legs.topHolders
  const tokenInfoLeg = evidence?.legs.tokenInfo

  const hasQuote = Boolean(quote && quoteMatchesInput)
  const structuralRefuse = Boolean(
    decision &&
      (decision.honeypotRisk === 'positive_risk' ||
        decision.riskAssessment.mintAuthority === 'positive_risk' ||
        decision.riskAssessment.freezeAuthority === 'positive_risk' ||
        decision.riskAssessment.transferFeeOrHookRisk === 'positive_risk' ||
        decision.riskAssessment.liquidityState === 'empty' ||
        decision.riskAssessment.holderConcentrationState === 'empty' ||
        decision.reasons.some((r) => r.severity === 'refuse' && r.code === 'extreme_holder_concentration') ||
        decision.reasons.some((r) => r.severity === 'refuse' && r.code === 'negligible_pool_liquidity') ||
        decision.reasons.some((r) => r.severity === 'refuse' && r.code === 'quote_no_route')),
  )
  const quoteEvaluated = Boolean(hasQuote || quoteError || structuralRefuse)
  const isRefused = Boolean(decision && quoteEvaluated && (decision.verdict === 'refuse' || !decision.handoff.authorized))
  const isAuthorized = Boolean(
    decision &&
      hasQuote &&
      decision.verdict !== 'refuse' &&
      decision.handoff.authorized &&
      decision.handoff.externalUrl &&
      recheckState.status !== 'blocked',
  )

  const visibleReasons: DecisionReason[] = decision
    ? quoteEvaluated
      ? decision.reasons
      : decision.reasons.filter((r) => r.code !== 'invalid_amount' && r.code !== 'quote_missing')
    : []

  const refuseReasons = visibleReasons.filter((r) => r.severity === 'refuse')
  const cautionReasons = visibleReasons.filter((r) => r.severity === 'caution')
  const primaryReason = refuseReasons[0] ?? cautionReasons[0] ?? null

  const isQuoteStale = Boolean(
    hasQuote && decision?.reasons.some((r) => r.code === 'quote_stale'),
  )

  const sourceEntries: Array<{ label: string; source: CoingeckoDataSource | null; checkedAt: string }> = evidence
    ? [
        { label: 'Token info', source: evidence.legs.tokenInfo.dataSource, checkedAt: evidence.legs.tokenInfo.checkedAt },
        { label: 'Market contract', source: evidence.legs.market.dataSource, checkedAt: evidence.legs.market.checkedAt },
        { label: '7d OHLCV', source: evidence.legs.ohlcv7d.dataSource, checkedAt: evidence.legs.ohlcv7d.checkedAt },
        { label: 'Pools', source: evidence.legs.pools.dataSource, checkedAt: evidence.legs.pools.checkedAt },
        { label: 'Top holders', source: evidence.legs.topHolders.dataSource, checkedAt: evidence.legs.topHolders.checkedAt },
      ]
    : []

  return (
    <section id={id} className="sr-reading" aria-labelledby={`${id}-heading`}>
      <div className="sr-head-row">
        <div>
          <p className="kicker">{displaySymbol} · Solana</p>
          <h3 id={`${id}-heading`} tabIndex={-1} ref={headingRef}>
            {displayName ? `${displaySymbol} — ${displayName}` : `${displaySymbol} sounding`}
          </h3>
          <p className="sr-mint-meta">
            <span>Mint <code>{mint}</code></span>
            {marketLeg?.status === 'ready' && marketLeg.data.priceUsd !== null && (
              <span className="sr-spot-price">Spot {formatPrice(marketLeg.data.priceUsd)}</span>
            )}
          </p>
        </div>
        <button
          type="button"
          className="ow-secondary"
          disabled={loading}
          onClick={onRefreshAll}
        >
          {loading ? 'Refreshing…' : 'Refresh evidence'}
        </button>
      </div>

      <section className="sr-section sr-history" aria-labelledby={`${id}-history`} aria-busy={Boolean(loading || retryingLegs.ohlcv7d)}>
        <div className="sr-section-head">
          <h4 id={`${id}-history`}>Seven-day price history</h4>
          {ohlcvLeg?.status === 'ready' && ohlcvLeg.data.periodStartIso && ohlcvLeg.data.periodEndIso && (
            <span className="sr-submeta">
              {utcDay.format(Date.parse(ohlcvLeg.data.periodStartIso))} – {utcDay.format(Date.parse(ohlcvLeg.data.periodEndIso))}
            </span>
          )}
        </div>
        {(loading && !evidence) || retryingLegs.ohlcv7d ? (
          <LegSkeleton label="seven-day price history" />
        ) : !ohlcvLeg ? null : ohlcvLeg.status === 'ready' ? (
          <div className="sr-ohlcv-grid">
            {ohlcvLeg.data.candles.length >= 2 && (
              <svg className="sr-sparkline" viewBox="0 0 240 44" role="img" aria-label={`${displaySymbol} 7-day daily close trend`}>
                <polyline
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  points={buildSparklinePoints(ohlcvLeg.data)}
                />
              </svg>
            )}
            <dl className="sr-kpi-row">
              <div>
                <dt>7d change</dt>
                <dd>
                  {ohlcvLeg.data.periodReturnPct !== null
                    ? `${ohlcvLeg.data.periodReturnPct >= 0 ? '+' : ''}${ohlcvLeg.data.periodReturnPct.toFixed(2)}%`
                    : 'Not reported'}
                </dd>
              </div>
              <div>
                <dt>7d range</dt>
                <dd>
                  {ohlcvLeg.data.lowUsd !== null && ohlcvLeg.data.highUsd !== null
                    ? `${formatPrice(ohlcvLeg.data.lowUsd)} – ${formatPrice(ohlcvLeg.data.highUsd)}`
                    : 'Not reported'}
                </dd>
              </div>
              <div>
                <dt>7d volume</dt>
                <dd>{formatUsdCompact(ohlcvLeg.data.totalVolumeUsd)}</dd>
              </div>
            </dl>
          </div>
        ) : ohlcvLeg.status === 'empty' ? (
          <p className="sr-empty-note">No 7-day price candles were returned for this mint.</p>
        ) : (
          <LegRetryBox legKey="ohlcv7d" label="7d history" leg={ohlcvLeg} retrying={Boolean(retryingLegs.ohlcv7d)} onRetry={onRetryLeg} />
        )}
      </section>

      <section className="sr-section sr-depth-compare" aria-labelledby={`${id}-compare`} aria-busy={Boolean(loading || retryingLegs.market || retryingLegs.pools)}>
        <h4 id={`${id}-compare`}>Valuation vs. reported pool reserves</h4>
        <div className="sr-compare-grid">
          <div className="sr-compare-card">
            <span className="sr-label">Market cap</span>
            {retryingLegs.market || (loading && !evidence) ? (
              <span className="ow-skeleton" aria-hidden="true" />
            ) : marketLeg && marketLeg.status !== 'ready' && marketLeg.status !== 'empty' ? (
              <LegRetryBox legKey="market" label="Market" leg={marketLeg} retrying={Boolean(retryingLegs.market)} onRetry={onRetryLeg} />
            ) : (
              <>
                <strong className="sr-metric">
                  {formatUsdCompact(marketLeg?.data?.marketCapUsd ?? evidence?.identity.marketCapUsd)}
                </strong>
                {evidence?.identity.fdvUsd !== null && evidence?.identity.fdvUsd !== undefined && (
                  <span className="sr-submeta">FDV: {formatUsdCompact(evidence.identity.fdvUsd)}</span>
                )}
              </>
            )}
          </div>
          <div className="sr-compare-card">
            <span className="sr-label">Reported pool reserves</span>
            {retryingLegs.pools || (loading && !evidence) ? (
              <span className="ow-skeleton" aria-hidden="true" />
            ) : poolsLeg && poolsLeg.status !== 'ready' && poolsLeg.status !== 'empty' ? (
              <span className="sr-metric">Unavailable</span>
            ) : (
              <>
                <strong className="sr-metric">
                  {decision ? formatUsdCompact(decision.poolSummary.totalKnownReserveUsd) : 'Not reported'}
                </strong>
                {decision && decision.poolSummary.missingReserveCount > 0 && (
                  <span className="sr-submeta">
                    {decision.poolSummary.missingReserveCount === 1
                      ? '1 pool missing reserve'
                      : `${decision.poolSummary.missingReserveCount} pools missing reserves`}
                  </span>
                )}
              </>
            )}
            <p className="sr-note">Reserves are not executable trade depth.</p>
          </div>
        </div>
      </section>

      <div className="sr-evidence">
        <section className="sr-leg" aria-busy={Boolean(loading || retryingLegs.pools)}>
          <h4>Pools</h4>
          {(loading && !evidence) || retryingLegs.pools ? (
            <LegSkeleton label="pools" />
          ) : !poolsLeg ? null : poolsLeg.status === 'ready' && poolsLeg.data.length > 0 ? (
            <>
              <ol className="sr-pools">
                {poolsLeg.data.map((pool, i) => (
                  <li key={`${pool.address ?? 'pool'}-${i}`}>
                    <span>
                      {pool.address ? (
                        <>
                          <a
                            href={`https://www.geckoterminal.com/solana/pools/${pool.address}`}
                            target="_blank"
                            rel="noreferrer"
                          >
                            {pool.name} ↗
                          </a>
                          <small className="sr-address">
                            {pool.address.slice(0, 5)}…{pool.address.slice(-5)}
                          </small>
                        </>
                      ) : (
                        pool.name
                      )}
                    </span>
                    <strong>{formatUsdCompact(pool.reserve)}</strong>
                  </li>
                ))}
              </ol>
              {decision && decision.poolSummary.missingReserveCount > 0 && (
                <p className="sr-note">
                  {decision.poolSummary.missingReserveCount === 1
                    ? '1 pool missing reserve — omitted from sum.'
                    : `${decision.poolSummary.missingReserveCount} pools missing reserves — omitted from sum.`}
                </p>
              )}
              <p className="sr-note">Reserves are not executable trade depth.</p>
            </>
          ) : poolsLeg.status === 'empty' || (poolsLeg.status === 'ready' && poolsLeg.data.length === 0) ? (
            <p>No pools were returned for this mint.</p>
          ) : (
            <LegRetryBox legKey="pools" label="Pools" leg={poolsLeg} retrying={Boolean(retryingLegs.pools)} onRetry={onRetryLeg} />
          )}
        </section>

        <section className="sr-leg" aria-busy={Boolean(loading || retryingLegs.topHolders)}>
          <h4>Holders</h4>
          {(loading && !evidence) || retryingLegs.topHolders ? (
            <LegSkeleton label="holders" />
          ) : !holdersLeg ? null : holdersLeg.status === 'ready' && holdersLeg.data.count > 0 ? (
            <>
              <p className="sr-share">
                {holdersLeg.data.share === null ? 'Share not available' : `${holdersLeg.data.share.toFixed(2)}%`}
              </p>
              <p className="sr-coverage-badge">
                {decision?.holderSummary.coverage === 'verified'
                  ? 'Verified top-10'
                  : `Partial coverage (${holdersLeg.data.count} of 10)`}
              </p>
              <p>Reported for {holdersLeg.data.count} of 10 requested top holders.</p>
              <p className="sr-note">Addresses aren’t necessarily distinct owners.</p>
            </>
          ) : holdersLeg.status === 'empty' || (holdersLeg.status === 'ready' && holdersLeg.data.count === 0) ? (
            <p>No holder records were returned for this mint.</p>
          ) : (
            <LegRetryBox legKey="topHolders" label="Holders" leg={holdersLeg} retrying={Boolean(retryingLegs.topHolders)} onRetry={onRetryLeg} />
          )}
        </section>
      </div>

      <section className="sr-section sr-checks" aria-labelledby={`${id}-checks`} aria-busy={Boolean(loading || retryingLegs.tokenInfo)}>
        <h4 id={`${id}-checks`}>Token checks</h4>
        {(loading && !evidence) || retryingLegs.tokenInfo ? (
          <LegSkeleton label="token checks" />
        ) : !tokenInfoLeg ? null : tokenInfoLeg.status !== 'ready' && tokenInfoLeg.status !== 'empty' ? (
          <LegRetryBox legKey="tokenInfo" label="Token checks" leg={tokenInfoLeg} retrying={Boolean(retryingLegs.tokenInfo)} onRetry={onRetryLeg} />
        ) : (
          <dl className="sr-checks-grid">
            <div>
              <dt>Mint authority</dt>
              <dd data-risk={decision?.riskAssessment.mintAuthority ?? 'unknown'}>
                {decision
                  ? riskFlagLabel(decision.riskAssessment.mintAuthority, 'Enabled (supply can be minted)', 'Disabled')
                  : 'Unknown'}
              </dd>
            </div>
            <div>
              <dt>Freeze authority</dt>
              <dd data-risk={decision?.riskAssessment.freezeAuthority ?? 'unknown'}>
                {decision
                  ? riskFlagLabel(decision.riskAssessment.freezeAuthority, 'Enabled (accounts can be frozen)', 'Disabled')
                  : 'Unknown'}
              </dd>
            </div>
            <div>
              <dt>Honeypot check</dt>
              <dd data-risk={decision?.riskAssessment.honeypot ?? 'unknown'}>
                {decision
                  ? riskFlagLabel(decision.riskAssessment.honeypot, 'Flagged by provider', 'Not flagged')
                  : 'Unknown'}
              </dd>
            </div>
            <div>
              <dt>Token extensions</dt>
              <dd data-risk={decision?.riskAssessment.transferFeeOrHookRisk ?? 'unknown'}>
                {decision
                  ? riskFlagLabel(decision.riskAssessment.transferFeeOrHookRisk, 'Transfer fee or hook detected', 'Unknown (not reported)')
                  : 'Unknown (not reported)'}
              </dd>
            </div>
            <div>
              <dt>Oldest returned pool</dt>
              <dd>{decision ? formatPoolAge(decision.poolSummary.oldestPoolAgeHours) : 'Unknown'}</dd>
            </div>
          </dl>
        )}
      </section>

      <section className="sr-section sr-trade-review" aria-labelledby={`${id}-trade-review`}>
        <h4 id={`${id}-trade-review`}>Trade review (sell to USDC)</h4>
        <form
          className="sr-quote-form"
          onSubmit={(e) => {
            e.preventDefault()
            if (!quoteLoading) onFetchQuote()
          }}
        >
          <label htmlFor={amountInputId}>Sell amount ({displaySymbol})</label>
          <div className="sr-quote-input-row">
            <input
              id={amountInputId}
              type="text"
              inputMode="decimal"
              autoComplete="off"
              spellCheck={false}
              value={amountInput}
              placeholder={decimals !== null ? `Amount in ${displaySymbol}` : 'Token decimals required'}
              onChange={(e) => onAmountChange(e.target.value)}
            />
            <button
              type="submit"
              className="ow-cta"
              disabled={quoteLoading || recheckState.status === 'checking'}
            >
              {quoteLoading ? 'Getting quote…' : 'Get exit quote'}
            </button>
          </div>
          {inputError && (
            <p className="ow-error" role="alert">
              {inputError}
            </p>
          )}
          {quoteLoading && (
            <p className="sr-status-note" role="status">
              Requesting live quote from Jupiter for {amountInput} {displaySymbol}…
            </p>
          )}
          {rateLimitMessage && (
            <p className="ow-error" role="status">
              {rateLimitMessage}
            </p>
          )}
          {quoteError && quoteError !== rateLimitMessage && (
            <p className="ow-error" role="alert">
              {quoteError}
            </p>
          )}
        </form>

        {hasQuote && quote && (
          <div className="sr-quote-split">
            <div className="sr-split-cell">
              <span>You spend</span>
              <strong>
                {amountInput.trim()} {displaySymbol}
              </strong>
            </div>
            <div className="sr-split-cell">
              <span>Estimated receive</span>
              <strong>
                {formatAtomicAmount(quote.output.amountAtomic, quote.output.decimals)} USDC
              </strong>
            </div>
            <dl className="sr-quote-meta">
              <div>
                <dt>Minimum received</dt>
                <dd>{formatAtomicAmount(quote.output.minimumAmountAtomic, quote.output.decimals)} USDC</dd>
              </div>
              <div>
                <dt>Price impact</dt>
                <dd>
                  {quote.priceImpact.valuePct !== null
                    ? `${quote.priceImpact.valuePct.toFixed(2)}%`
                    : 'Unavailable'}
                </dd>
              </div>
              <div>
                <dt>Quote freshness</dt>
                <dd data-stale={isQuoteStale}>
                  {isQuoteStale ? 'Stale — refresh quote' : `Checked ${formatUtcTime(quote.fetchedAt)}`}
                </dd>
              </div>
            </dl>
          </div>
        )}

        {!quoteMatchesInput && quote && (
          <p className="sr-stale-banner" role="status">
            Sell amount changed. Fetch a fresh quote before proceeding.
          </p>
        )}

        {decision && quoteEvaluated && (
          <div className="sr-decision-band" data-verdict={decision.verdict}>
            <div className="sr-verdict-row">
              <span className="sr-verdict-badge" data-verdict={decision.verdict}>
                {verdictTitle(decision.verdict)}
              </span>
              <p className="sr-verdict-summary">
                {isRefused
                  ? 'Jupiter handoff blocked'
                  : decision.verdict === 'deep'
                    ? 'Conservative depth and security checks passed for this quote.'
                    : primaryReason?.message ?? 'Proceed cautiously — verify trade terms on Jupiter.'}
              </p>
            </div>

            {visibleReasons.length > 0 && (
              <ul className="sr-reasons">
                {visibleReasons.map((reason) => (
                  <li key={reason.code} data-severity={reason.severity}>
                    <strong>{reason.severity === 'refuse' ? 'Blocked:' : 'Caution:'}</strong> {reason.message}
                  </li>
                ))}
              </ul>
            )}

            {recheckState.status === 'requires_re_review' && isAuthorized && recheckState.externalUrl && (
              <div className="sr-rereview-box" role="alert">
                <p className="sr-rereview-title">Quote changed on recheck</p>
                {recheckState.message && <p>{recheckState.message}</p>}
                <div className="sr-rereview-actions">
                  <a
                    className="ow-cta"
                    href={recheckState.externalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Confirm &amp; open Jupiter ↗
                  </a>
                  <button type="button" className="ow-secondary" onClick={onResetRecheck}>
                    Dismiss
                  </button>
                </div>
              </div>
            )}

            {recheckState.status === 'blocked' && recheckState.message && (
              <div className="ow-error" role="alert">
                <p>
                  <strong>Jupiter handoff blocked:</strong> {recheckState.message}
                </p>
              </div>
            )}

            {recheckState.status === 'proceed' && isAuthorized && recheckState.externalUrl && (
              <p className="sr-status-note" role="status">
                {recheckState.message ?? 'Fresh quote verified.'}{' '}
                <a href={recheckState.externalUrl} target="_blank" rel="noopener noreferrer">
                  Open Jupiter ↗
                </a>
              </p>
            )}

            {!isRefused && isAuthorized && recheckState.status !== 'requires_re_review' && (
              <div className="sr-handoff-actions">
                <button
                  type="button"
                  className="ow-cta"
                  disabled={recheckState.status === 'checking' || quoteLoading}
                  onClick={onCheckAndOpen}
                >
                  {recheckState.status === 'checking' ? 'Rechecking quote…' : 'Check & open Jupiter'}
                </button>
              </div>
            )}
          </div>
        )}

        <p className="sr-advisory">
          Sounding is a decision aid computed from public data; a clean reading is not a guarantee. Sounding never accesses keys or moves funds, and the Jupiter link opens the token pair only without locking sell size or execution price.
        </p>
      </section>

      {evidence && (
        <details className="sr-source">
          <summary>Sources and timestamps</summary>
          {evidence.identity.sourceUrl && (
            <p className="sr-time">
              CoinGecko page:{' '}
              <a href={evidence.identity.sourceUrl} target="_blank" rel="noreferrer">
                {displaySymbol} overview ↗
              </a>
            </p>
          )}
          <ul className="sr-source-list">
            {sourceEntries.map((entry) => (
              <li key={entry.label}>
                <span>{entry.label}:</span>{' '}
                <span>{formatDataSourceLabel(entry.source ?? 'unknown')}</span>{' '}
                <span>({formatUtcTime(entry.checkedAt)})</span>
              </li>
            ))}
          </ul>
        </details>
      )}

      {close && (
        <button className="ow-secondary sr-back-btn" type="button" onClick={close}>
          Back to price change
        </button>
      )}
    </section>
  )
}

export function EvidenceBody({
  mint,
  symbol,
  close,
  id,
}: {
  mint: string
  symbol: string
  close: () => void
  id: string
}) {
  const [evidence, setEvidence] = useState<DecisionEvidence | null>(null)
  const [loading, setLoading] = useState(true)
  const [retryingLegs, setRetryingLegs] = useState<Partial<Record<DecisionLegKey, boolean>>>({})
  const [amountInput, setAmountInput] = useState('')
  const [inputError, setInputError] = useState<string | null>(null)
  const [quote, setQuote] = useState<JupiterSellQuoteSuccess | null>(null)
  const [noRouteAtomic, setNoRouteAtomic] = useState<{ atomic: string; fetchedAt: string } | null>(null)
  const [quoteLoading, setQuoteLoading] = useState(false)
  const [quoteError, setQuoteError] = useState<string | null>(null)
  const [rateLimitMessage, setRateLimitMessage] = useState<string | null>(null)
  const [recheckState, setRecheckState] = useState<RecheckState>({
    status: 'idle',
    message: null,
    externalUrl: null,
  })
  const [nowTick, setNowTick] = useState(() => Date.now())

  const heading = useRef<HTMLHeadingElement>(null)
  const quoteAbortRef = useRef<AbortController | null>(null)

  useLayoutEffect(() => {
    heading.current?.focus()
  }, [])

  const loadAll = useCallback((signal?: AbortSignal) => {
    return evidenceReader
      .readDecisionEvidence(mint, signal)
      .then((result) => {
        if (!signal?.aborted) {
          setEvidence(result)
          setLoading(false)
        }
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return
        if (!signal?.aborted) setLoading(false)
      })
  }, [mint])

  useEffect(() => {
    const controller = new AbortController()
    void loadAll(controller.signal)
    return () => {
      controller.abort()
      quoteAbortRef.current?.abort()
    }
  }, [loadAll])

  useEffect(() => {
    if (!quote) return
    const timer = window.setInterval(() => setNowTick(Date.now()), 15_000)
    return () => window.clearInterval(timer)
  }, [quote])

  const decimals = evidence?.identity.decimals ?? null
  const parsedAmount = amountInput.trim() ? decimalAmountToAtomic(amountInput, decimals) : null
  const requestedAtomic = parsedAmount?.ok ? parsedAmount.atomic : null
  const quoteMatchesInput = Boolean(
    quote && requestedAtomic && quote.inputMint === mint && quote.requestedAmountAtomic === requestedAtomic,
  )

  const policyQuote = quoteMatchesInput && quote
    ? toSellQuoteEvidence(quote)
    : noRouteAtomic && requestedAtomic === noRouteAtomic.atomic
      ? {
          status: 'no_route' as const,
          inputMint: mint,
          outputMint: CANONICAL_SOLANA_USDC_MINT,
          requestedAmountAtomic: noRouteAtomic.atomic,
          fetchedAt: noRouteAtomic.fetchedAt,
        }
      : null

  const decision = evidence
    ? evaluateSoundingDecision({
        evidence,
        requestedAmountAtomic: requestedAtomic ?? '',
        quote: policyQuote,
        now: new Date(nowTick),
      })
    : null

  function handleAmountChange(nextValue: string) {
    setAmountInput(nextValue)
    setNoRouteAtomic(null)
    setQuoteError(null)
    setRateLimitMessage(null)
    setRecheckState({ status: 'idle', message: null, externalUrl: null })
    if (!nextValue.trim()) {
      setInputError(null)
      return
    }
    const check = decimalAmountToAtomic(nextValue, decimals)
    setInputError(check.ok ? null : check.error)
  }

  async function handleFetchQuote() {
    if (quoteLoading) return
    const check = decimalAmountToAtomic(amountInput, decimals)
    if (!check.ok) {
      setInputError(check.error)
      return
    }
    setInputError(null)
    setQuoteError(null)
    setRateLimitMessage(null)
    setNoRouteAtomic(null)
    setRecheckState({ status: 'idle', message: null, externalUrl: null })
    setQuoteLoading(true)

    quoteAbortRef.current?.abort()
    const controller = new AbortController()
    quoteAbortRef.current = controller

    try {
      const res = await fetchJupiterSellQuote({
        inputMint: mint,
        amountAtomic: check.atomic,
        signal: controller.signal,
      })
      if (controller.signal.aborted) return
      setNowTick(Date.now())
      if (res.kind === 'quoted') {
        setQuote(res.quote)
      } else if (res.kind === 'no_route') {
        setQuote(null)
        setNoRouteAtomic({ atomic: check.atomic, fetchedAt: res.errorPayload.fetchedAt })
        setQuoteError(res.message)
      } else if (res.kind === 'rate_limited') {
        setRateLimitMessage(res.message)
        setQuoteError(res.message)
      } else {
        setQuoteError(res.message)
      }
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') return
      setQuoteError('Could not retrieve Jupiter sell quote.')
    } finally {
      if (!controller.signal.aborted) setQuoteLoading(false)
    }
  }

  async function handleRetryLeg(leg: DecisionLegKey) {
    setRetryingLegs((prev) => ({ ...prev, [leg]: true }))
    setRecheckState({ status: 'idle', message: null, externalUrl: null })
    try {
      const result = await evidenceReader.readDecisionLeg(mint, leg)
      setEvidence((prev) => (prev ? mergeDecisionEvidenceLeg(prev, leg, result) : prev))
    } finally {
      setRetryingLegs((prev) => ({ ...prev, [leg]: false }))
    }
  }

  async function handleCheckAndOpen() {
    if (!evidence || !quote || !decision || !quoteMatchesInput || recheckState.status === 'checking' || quoteLoading) {
      return
    }
    setRecheckState({ status: 'checking', message: 'Rechecking live Jupiter quote…', externalUrl: null })
    quoteAbortRef.current?.abort()
    const controller = new AbortController()
    quoteAbortRef.current = controller

    try {
      const res = await fetchJupiterSellQuote({
        inputMint: mint,
        amountAtomic: quote.requestedAmountAtomic,
        signal: controller.signal,
      })
      if (controller.signal.aborted) return
      const now = new Date()
      setNowTick(now.getTime())

      if (res.kind !== 'quoted') {
        if (res.kind === 'no_route') {
          setQuote(null)
          setNoRouteAtomic({ atomic: quote.requestedAmountAtomic, fetchedAt: res.errorPayload.fetchedAt })
        }
        if (res.kind === 'rate_limited') setRateLimitMessage(res.message)
        setRecheckState({
          status: 'blocked',
          message: res.message,
          externalUrl: null,
        })
        return
      }

      const freshDecision = evaluateSoundingDecision({
        evidence,
        requestedAmountAtomic: res.quote.requestedAmountAtomic,
        quote: toSellQuoteEvidence(res.quote),
        now,
      })
      const cmp = compareRecheckedDecision({ quote, decision }, { quote: res.quote, decision: freshDecision })
      setQuote(res.quote)

      if (cmp.status === 'blocked_refuse' || !cmp.externalUrl) {
        setRecheckState({ status: 'blocked', message: cmp.message, externalUrl: null })
        return
      }
      if (cmp.status === 'requires_re_review') {
        setRecheckState({
          status: 'requires_re_review',
          message: cmp.message,
          externalUrl: cmp.externalUrl,
        })
        return
      }

      setRecheckState({
        status: 'proceed',
        message: 'Fresh quote verified.',
        externalUrl: cmp.externalUrl,
      })
      window.open(cmp.externalUrl, '_blank', 'noopener,noreferrer')
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') return
      setRecheckState({
        status: 'blocked',
        message: 'Quote recheck failed before handoff; try again.',
        externalUrl: null,
      })
    }
  }

  return (
    <SoundingDecisionView
      mint={mint}
      symbol={symbol}
      evidence={evidence}
      loading={loading}
      retryingLegs={retryingLegs}
      amountInput={amountInput}
      inputError={inputError}
      quote={quote}
      quoteMatchesInput={quoteMatchesInput}
      quoteLoading={quoteLoading}
      quoteError={quoteError}
      rateLimitMessage={rateLimitMessage}
      decision={decision}
      recheckState={recheckState}
      id={id}
      headingRef={heading}
      close={close}
      onAmountChange={handleAmountChange}
      onFetchQuote={() => void handleFetchQuote()}
      onRetryLeg={(leg) => void handleRetryLeg(leg)}
      onRefreshAll={() => {
        setLoading(true)
        setRecheckState({ status: 'idle', message: null, externalUrl: null })
        void loadAll()
      }}
      onCheckAndOpen={() => void handleCheckAndOpen()}
      onResetRecheck={() => setRecheckState({ status: 'idle', message: null, externalUrl: null })}
    />
  )
}

export function SoundingReading({ mint, symbol }: { mint: string; symbol: string }) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const id = useId()
  return (
    <div className="sr-wrap">
      <button
        ref={trigger}
        className="wb-btn wb-btn-primary"
        type="button"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => {
          if (open) document.getElementById(`${id}-heading`)?.focus()
          else setOpen(true)
        }}
      >
        Sounding decision <span aria-hidden="true">↘</span>
      </button>
      {open ? (
        <EvidenceBody
          mint={mint}
          symbol={symbol}
          id={id}
          close={() => {
            setOpen(false)
            trigger.current?.focus()
          }}
        />
      ) : null}
    </div>
  )
}
