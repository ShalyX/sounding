import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import {
  CANONICAL_SOLANA_USDC_MINT,
  DEFAULT_DECISION_POLICY_FLOORS,
  DEFAULT_MAX_QUOTE_AGE_MS,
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
import { BuyCheck } from './BuyCheck'
import './sounding-reading.css'

const usdWhole = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
const usdPrecise = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumSignificantDigits: 6 })
const utcClock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'UTC' })
const utcDay = new Intl.DateTimeFormat('en-GB', { month: 'short', day: 'numeric', timeZone: 'UTC' })

const evidenceReader = createDecisionEvidenceReader()

function hasScreeningData({ legs }: DecisionEvidence) {
  // Empty pools are a confirmed absence, unlike an unreachable data source.
  return legs.pools.status === 'empty' || [legs.pools, legs.tokenInfo, legs.topHolders].some(leg => leg.status === 'ready')
}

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
  const [buying, setBuying] = useState<boolean | null>(quote ? false : null)
  const amountInputId = useId()
  const displaySymbol = evidence?.identity.symbol ?? symbol
  const displayName = evidence?.identity.name ?? null
  const decimals = evidence?.identity.decimals ?? null

  const marketLeg = evidence?.legs.market
  const ohlcvLeg = evidence?.legs.ohlcv7d
  const historyDays = ohlcvLeg?.status === 'ready' ? new Set(ohlcvLeg.data.candles.map(c => Math.floor(c.timestampSec / 86400))).size : 0
  const partialHistory = historyDays > 0 && historyDays < 7
  const poolsLeg = evidence?.legs.pools
  const holdersLeg = evidence?.legs.topHolders
  const [shareStatus, setShareStatus] = useState<{ kind: 'copied' | 'failed'; url: string } | null>(null)

  async function copyTicket() {
    const url = new URL(window.location.pathname, window.location.origin)
    url.hash = `/watch/${encodeURIComponent(mint)}/ticket`
    try {
      await navigator.clipboard.writeText(url.href)
      setShareStatus({ kind: 'copied', url: url.href })
    } catch {
      setShareStatus({ kind: 'failed', url: url.href })
    }
  }
  const tokenInfoLeg = evidence?.legs.tokenInfo

  const tokenDecision = evidence && !loading && hasScreeningData(evidence)
    ? evaluateSoundingDecision({ evidence, stage: 'token', quote: null })
    : null
  const tokenRefused = tokenDecision?.verdict === 'refuse'
  const reasonSummary: Array<[string, string]> = [
    ['honeypot_flagged', 'Honeypot flagged by CoinGecko'],
    ['freeze_authority_active', 'Freeze authority enabled'],
    ['mint_authority_active', 'Mint authority enabled'],
    ['transfer_fee_or_hook_risk', 'Transfer fee or hook flagged'],
    ['no_pool_liquidity', 'No reported pools'],
    ['negligible_pool_liquidity', 'Reported reserves below minimum'],
    ['extreme_holder_concentration', `Top-10 non-pool concentration ≥${DEFAULT_DECISION_POLICY_FLOORS.refuseTop10SharePct}%`],
    ['elevated_holder_concentration', 'Elevated top-10 non-pool concentration'],
    ['thin_pool_liquidity', 'Low reported pool reserves'],
    ['new_pool_age', 'Recently created pools'],
    ['holder_concentration_partial', 'Holder coverage is partial'],
    ['holder_concentration_unknown', 'Holder concentration unavailable'],
    ['holder_data_empty', 'No eligible holder accounts returned'],
    ['partial_pool_reserves', 'Some pool reserves not reported'],
    ['pool_liquidity_unknown', 'Pool reserves unavailable'],
    ['honeypot_status_unknown', 'Honeypot check unavailable'],
    ['freeze_authority_unknown', 'Freeze authority unknown'],
    ['mint_authority_unknown', 'Mint authority unknown'],
    ['transfer_fee_or_hook_unknown', 'Token extensions unknown'],
    ['pool_age_unknown', 'Pool age unavailable'],
  ]
  const cautions = tokenDecision?.reasons.filter(reason => reason.severity === 'caution') ?? []
  const verdictReasons = tokenDecision?.reasons.filter(reason => reason.severity === (tokenRefused ? 'refuse' : 'caution')) ?? []
  const stampReason = reasonSummary.find(([code]) => verdictReasons.some(reason => reason.code === code))?.[1]
    ?? verdictReasons[0]?.message ?? 'No token policy warnings'
  const quoteLocked = !tokenDecision || tokenRefused || decimals === null || Object.values(retryingLegs).some(Boolean)
  const hasQuote = !quoteLocked && Boolean(quote && quoteMatchesInput)
  const quoteEvaluated = !quoteLocked && Boolean(hasQuote || quoteError || decision?.executionReasons.some((r) => r.code === 'quote_no_route'))
  const isRefused = quoteEvaluated && Boolean(quoteError || (decision && !decision.handoff.authorized))
  const isAuthorized = Boolean(
    decision &&
      !isRefused &&
      hasQuote &&
      decision.verdict !== 'refuse' &&
      decision.handoff.authorized &&
      decision.handoff.externalUrl &&
      recheckState.status !== 'blocked',
  )

  const visibleReasons: DecisionReason[] = decision?.executionReasons.filter((r) => r.code !== 'quote_missing' && r.code !== 'invalid_amount') ?? []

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
          <h3 aria-level={id === 'shared-ticket' ? 1 : 2} id={`${id}-heading`} tabIndex={-1} ref={headingRef}>
            {displayName ? `${displaySymbol} — ${displayName}` : displaySymbol === 'Token' ? 'Solana token' : `${displaySymbol} sounding`}
          </h3>
          <p className="sr-verdict-stamp" role="status">
            {tokenDecision ? <>
              <span className="sr-verdict-badge" data-verdict={tokenDecision.verdict}>{verdictTitle(tokenDecision.verdict)}</span>
              <span>{stampReason}</span>
            </> : loading ? 'Checking token evidence…' : 'Token evidence unavailable'}
          </p>
          <a className="sr-credit" href="https://coingecko.com/en/api" target="_blank" rel="noreferrer">Data provided by CoinGecko</a>
          {tokenDecision && <details className="sr-cautions">
            <summary>How is this determined?</summary>
            <p>Sounding checks pool reserves, pool age, holder concentration and token restrictions using CoinGecko data.</p>
            <p><strong>Deep:</strong> No warnings found. This does not guarantee safety or a good price.</p>
            <p><strong>Thin:</strong> A check raised a caution or could not be verified.</p>
            <p><strong>Refuse:</strong> A blocking rule overrides other checks. You can keep watching, but both quote options are off.</p>
            <a className="sr-credit" href="https://github.com/ShalyX/sounding#how-sounding-classifies-tokens" target="_blank" rel="noreferrer">See thresholds and sell checks ↗</a>
          </details>}
          <p className="sr-mint-meta">
            <span>Mint <code>{mint}</code></span>
            {marketLeg?.status === 'ready' && marketLeg.data.priceUsd !== null && (
              <span className="sr-spot-price">Spot {formatPrice(marketLeg.data.priceUsd)}</span>
            )}
          </p>
        </div>
        <div className="sr-head-actions">
          <button type="button" className="ow-secondary sr-share-button" aria-label="Copy ticket link" title="Copy ticket link" onClick={copyTicket}>
            <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" /><path d="m8.6 10.5 6.8-4m-6.8 7 6.8 4" />
            </svg>
          </button>
          <button type="button" className="ow-secondary" onClick={onRefreshAll} disabled={loading || Object.values(retryingLegs).some(Boolean)}>
            {loading ? 'Refreshing…' : 'Refresh evidence'}
          </button>
          <span className="sr-share-feedback" role="status">{shareStatus?.kind === 'copied' ? 'Link copied' : shareStatus?.kind === 'failed' ? 'Copy the link below' : ''}</span>
        </div>
      </div>
      {shareStatus?.kind === 'failed' && <input className="sr-share-url" aria-label="Ticket link" readOnly value={shareStatus.url} onFocus={e => e.currentTarget.select()} />}

      <section className="sr-section sr-history" aria-labelledby={`${id}-history`} aria-busy={Boolean(loading || retryingLegs.ohlcv7d)}>
        <div className="sr-section-head">
          <h4 aria-level={id === 'shared-ticket' ? 2 : 3} id={`${id}-history`}>{partialHistory ? `${historyDays}d available price history` : historyDays >= 7 ? 'Seven-day price history' : 'Price history'}</h4>
          {ohlcvLeg?.status === 'ready' && ohlcvLeg.data.periodStartIso && ohlcvLeg.data.periodEndIso && (
            <span className="sr-submeta">
              {utcDay.format(Date.parse(ohlcvLeg.data.periodStartIso))} – {utcDay.format(Date.parse(ohlcvLeg.data.periodEndIso))}
            </span>
          )}
        </div>
        {(loading && !evidence) || retryingLegs.ohlcv7d ? (
          <LegSkeleton label="seven-day price history" />
        ) : !ohlcvLeg ? null : ohlcvLeg.status === 'ready' && historyDays > 0 ? (
          <div className="sr-ohlcv-grid">
            {partialHistory && <p className="sr-note">Partial history — {historyDays} of 7 daily candles available. Today’s candle may be incomplete.</p>}
            {historyDays >= 2 && (
              <svg className="sr-sparkline" viewBox="0 0 240 44" role="img" aria-label={`${displaySymbol} closing prices across ${historyDays} available days`}>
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
                <dt>{historyDays}d change</dt>
                <dd>
                  {ohlcvLeg.data.periodReturnPct !== null
                    ? `${ohlcvLeg.data.periodReturnPct >= 0 ? '+' : ''}${ohlcvLeg.data.periodReturnPct.toFixed(2)}%`
                    : 'Not reported'}
                </dd>
              </div>
              <div>
                <dt>{historyDays}d range</dt>
                <dd>
                  {ohlcvLeg.data.lowUsd !== null && ohlcvLeg.data.highUsd !== null
                    ? `${formatPrice(ohlcvLeg.data.lowUsd)} – ${formatPrice(ohlcvLeg.data.highUsd)}`
                    : 'Not reported'}
                </dd>
              </div>
              <div>
                <dt>{historyDays}d volume</dt>
                <dd>{formatUsdCompact(ohlcvLeg.data.totalVolumeUsd)}</dd>
              </div>
            </dl>
          </div>
        ) : ohlcvLeg.status === 'empty' || ohlcvLeg.status === 'ready' ? (
          <p className="sr-empty-note">No daily price candles were returned for this mint.</p>
        ) : (
          <LegRetryBox legKey="ohlcv7d" label="7d history" leg={ohlcvLeg} retrying={Boolean(retryingLegs.ohlcv7d)} onRetry={onRetryLeg} />
        )}
      </section>

      <section className="sr-section sr-depth-compare" aria-labelledby={`${id}-compare`} aria-busy={Boolean(loading || retryingLegs.market || retryingLegs.pools)}>
        <h4 aria-level={id === 'shared-ticket' ? 2 : 3} id={`${id}-compare`}>Valuation vs. reported pool reserves</h4>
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
                  {tokenDecision ? formatUsdCompact(tokenDecision.poolSummary.totalKnownReserveUsd) : 'Not reported'}
                </strong>
                {tokenDecision && tokenDecision.poolSummary.missingReserveCount > 0 && (
                  <span className="sr-submeta">
                    {tokenDecision.poolSummary.missingReserveCount === 1
                      ? '1 pool missing reserve'
                      : `${tokenDecision.poolSummary.missingReserveCount} pools missing reserves`}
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
          <h4 aria-level={id === 'shared-ticket' ? 2 : 3}>Pools</h4>
          {(loading && !evidence) || retryingLegs.pools ? (
            <LegSkeleton label="pools" />
          ) : !poolsLeg ? null : poolsLeg.status === 'ready' && poolsLeg.data.length > 0 ? (
            <>
              <ol className="sr-pools">
                {poolsLeg.data.slice(0, 3).map((pool, i) => (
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
              {tokenDecision && tokenDecision.poolSummary.missingReserveCount > 0 && (
                <p className="sr-note">
                  {tokenDecision.poolSummary.missingReserveCount === 1
                    ? '1 pool missing reserve — omitted from sum.'
                    : `${tokenDecision.poolSummary.missingReserveCount} pools missing reserves — omitted from sum.`}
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
          <h4 aria-level={id === 'shared-ticket' ? 2 : 3}>Top 10 non-pool accounts</h4>
          {(loading && !evidence) || retryingLegs.topHolders ? (
            <LegSkeleton label="holders" />
          ) : !holdersLeg ? null : holdersLeg.status === 'ready' && holdersLeg.data.rankedPayload !== undefined && !holdersLeg.data.filtered ? (
            <p>Share unavailable until pool addresses can be checked. Retry Pools.</p>
          ) : holdersLeg.status === 'ready' && holdersLeg.data.count > 0 ? (
            <>
              <p className="sr-share">
                {holdersLeg.data.share === null ? 'Share not available' : `${holdersLeg.data.share.toFixed(2)}%`}
              </p>
              <p className="sr-coverage-badge">
                {tokenDecision?.holderSummary.coverage === 'verified'
                  ? '10 eligible accounts'
                  : `Partial coverage (${holdersLeg.data.count} of 10)`}
              </p>
              <p className="sr-note">Share of total supply. Accounts aren’t necessarily distinct owners.</p>
              {holdersLeg.data.filtered && (
                <details className="sr-note">
                  <summary>{holdersLeg.data.filtered.unlabeledInTop10Count} of {holdersLeg.data.count} unlabeled · filter details</summary>
                  <p>Reviewed {holdersLeg.data.filtered.sourceCount} ranked accounts. Exclusions:</p>
                  <ul>
                    {Object.entries(holdersLeg.data.filtered.excludedSummary).map(([kind, { count, sharePct }]) => (
                      <li key={kind}>{kind === 'pool' ? 'AMM pools' : kind === 'burn' ? 'Burn addresses' : 'CEX wallets'}: {count} ({sharePct.toFixed(4)}% of supply)</li>
                    ))}
                  </ul>
                </details>
              )}
            </>
          ) : holdersLeg.status === 'empty' || (holdersLeg.status === 'ready' && holdersLeg.data.count === 0) ? (
            <p>No holder records were returned for this mint.</p>
          ) : (
            <LegRetryBox legKey="topHolders" label="Holders" leg={holdersLeg} retrying={Boolean(retryingLegs.topHolders)} onRetry={onRetryLeg} />
          )}
        </section>
      </div>

      <section className="sr-section sr-checks" aria-labelledby={`${id}-checks`} aria-busy={Boolean(loading || retryingLegs.tokenInfo)}>
        <h4 aria-level={id === 'shared-ticket' ? 2 : 3} id={`${id}-checks`}>Token checks</h4>
        {(loading && !evidence) || retryingLegs.tokenInfo ? (
          <LegSkeleton label="token checks" />
        ) : !tokenInfoLeg ? null : tokenInfoLeg.status !== 'ready' && tokenInfoLeg.status !== 'empty' ? (
          <LegRetryBox legKey="tokenInfo" label="Token checks" leg={tokenInfoLeg} retrying={Boolean(retryingLegs.tokenInfo)} onRetry={onRetryLeg} />
        ) : (
          <dl className="sr-checks-grid">
            <div>
              <dt>Mint authority</dt>
              <dd data-risk={tokenDecision?.riskAssessment.mintAuthority ?? 'unknown'}>
                {tokenDecision
                  ? riskFlagLabel(tokenDecision.riskAssessment.mintAuthority, 'Enabled (supply can be minted)', 'Disabled')
                  : 'Unknown'}
              </dd>
            </div>
            <div>
              <dt>Freeze authority</dt>
              <dd data-risk={tokenDecision?.riskAssessment.freezeAuthority ?? 'unknown'}>
                {tokenDecision
                  ? riskFlagLabel(tokenDecision.riskAssessment.freezeAuthority, 'Enabled (accounts can be frozen)', 'Disabled')
                  : 'Unknown'}
              </dd>
            </div>
            <div>
              <dt>Honeypot check</dt>
              <dd data-risk={tokenDecision?.riskAssessment.honeypot ?? 'unknown'}>
                {tokenDecision
                  ? riskFlagLabel(tokenDecision.riskAssessment.honeypot, 'Flagged by provider', 'Not flagged')
                  : 'Unknown'}
              </dd>
            </div>
            <div>
              <dt>Token extensions</dt>
              <dd data-risk={tokenDecision?.riskAssessment.transferFeeOrHookRisk ?? 'unknown'}>
                {tokenDecision
                  ? riskFlagLabel(tokenDecision.riskAssessment.transferFeeOrHookRisk, 'Transfer fee or hook detected', 'Unknown (not reported)')
                  : 'Unknown (not reported)'}
              </dd>
            </div>
            <div>
              <dt>Oldest returned pool</dt>
              <dd>{tokenDecision ? formatPoolAge(tokenDecision.poolSummary.oldestPoolAgeHours) : 'Unknown'}</dd>
            </div>
          </dl>
        )}
      </section>

      <section className="sr-section" aria-labelledby={`${id}-token-sounding`}>
        <h4 aria-level={id === 'shared-ticket' ? 2 : 3} id={`${id}-token-sounding`}>Token Sounding</h4>
        {!tokenDecision ? <p role="status">{loading ? 'Checking token evidence…' : 'Token evidence unavailable. Refresh evidence to retry.'}</p> : (
          <div className="sr-decision-band" data-verdict={tokenDecision.verdict}>
            <div className="sr-verdict-row">
              {(tokenRefused || !tokenDecision.reasons.length) && <p className="sr-verdict-summary">{tokenRefused ? 'Jupiter handoff blocked by token checks' : 'No token policy warnings detected.'}</p>}
            </div>
            {tokenRefused && <ul className="sr-reasons">
              {verdictReasons.map(reason => <li key={reason.code} data-severity="refuse">{reason.message}</li>)}
            </ul>}
            {cautions.length > 0 && <details className="sr-cautions">
              <summary>{cautions.length === 1 ? '1 caution' : `${cautions.length} cautions`}</summary>
              <ul className="sr-reasons">{cautions.map(reason => <li key={reason.code} data-severity="caution">{reason.message}</li>)}</ul>
            </details>}
          </div>
        )}
      </section>

      <section className="sr-section sr-trade-review" aria-labelledby={`${id}-trade-review`}>
        <div className="sr-intent">
          <h4 aria-level={id === 'shared-ticket' ? 2 : 3} id={`${id}-trade-review`}>What are you considering?</h4>
          <div role="group" aria-label="Trade direction">
            {[true, false].map(buy => <button type="button" key={String(buy)} aria-pressed={buying === buy}
              disabled={quoteLocked}
              onClick={() => {
                if (buy !== buying) { onAmountChange(''); setBuying(buy) }
              }}>{buy ? 'Buying' : 'Selling'}</button>)}
          </div>
        </div>
        {buying === null ? null : buying ? quoteLocked || loading || decimals === null || mint === CANONICAL_SOLANA_USDC_MINT
          ? <p className="sr-status-note" role="status">{tokenRefused ? 'Entry check blocked by the token verdict.' : 'A token reading and token decimals are required for this pair.'}</p>
          : <BuyCheck key={`${mint}:${decimals}`} mint={mint} symbol={displaySymbol} decimals={decimals} />
        : <>
        {!quoteLocked && !quoteEvaluated && !quoteLoading && <p className="sr-status-note" role="status">Not quoted</p>}
        <form
          className="sr-quote-form"
          onSubmit={(e) => {
            e.preventDefault()
            if (!quoteLocked && !quoteLoading) onFetchQuote()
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
              disabled={quoteLocked}
              placeholder={decimals !== null ? `Amount in ${displaySymbol}` : 'Token decimals required'}
              onChange={(e) => onAmountChange(e.target.value)}
            />
            <button
              type="submit"
              className="ow-cta"
              disabled={quoteLocked || quoteLoading || recheckState.status === 'checking'}
            >
              {quoteLoading ? 'Getting quote…' : isQuoteStale ? 'Refresh quote' : 'Get exit quote'}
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

        {!quoteLocked && !quoteMatchesInput && quote && (
          <p className="sr-stale-banner" role="status">
            Sell amount changed. Fetch a fresh quote before proceeding.
          </p>
        )}

        {quoteEvaluated && (
          <div className="sr-decision-band" data-verdict={isRefused ? 'refuse' : decision?.executionReasons.length ? 'thin' : 'deep'}>
            <div className="sr-verdict-row">
              <p className="sr-verdict-summary">{isRefused ? 'This sell can’t continue' : 'Quote check passed for this amount'}</p>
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

        </>}
        {buying === false && <p className="sr-advisory">
          Sounding is a decision aid computed from public data; a clean reading is not a guarantee. Sounding never accesses keys or moves funds, and the Jupiter link opens the token pair only without locking sell size or execution price.
        </p>}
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
  close?: () => void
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
    return () => quoteAbortRef.current?.abort()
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
    const expires = Date.parse(quote.fetchedAt) + DEFAULT_MAX_QUOTE_AGE_MS + 1
    const check = () => setNowTick(Date.now())
    const timer = window.setTimeout(check, Number.isFinite(expires) ? Math.max(0, expires - Date.now()) : 0)
    window.addEventListener('focus', check)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('focus', check)
    }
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

  const tokenDecision = evidence && !loading && hasScreeningData(evidence)
    ? evaluateSoundingDecision({ evidence, stage: 'token', quote: null })
    : null
  const decision = evidence && tokenDecision && tokenDecision.verdict !== 'refuse' && policyQuote
    ? evaluateSoundingDecision({
        evidence,
        requestedAmountAtomic: requestedAtomic ?? '',
        quote: policyQuote,
        now: new Date(nowTick),
      })
    : null

  function cancelReview() {
    quoteAbortRef.current?.abort()
    quoteAbortRef.current = null
    setQuoteLoading(false)
    setQuote(null)
    setNoRouteAtomic(null)
    setQuoteError(null)
    setRateLimitMessage(null)
    setRecheckState({ status: 'idle', message: null, externalUrl: null })
  }

  function handleAmountChange(nextValue: string) {
    cancelReview()
    setAmountInput(nextValue)
    if (!nextValue.trim()) {
      setInputError(null)
      return
    }
    const check = decimalAmountToAtomic(nextValue, decimals)
    setInputError(check.ok ? null : check.error)
  }

  async function handleFetchQuote() {
    if (quoteLoading || !tokenDecision || tokenDecision.verdict === 'refuse') return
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
    setQuote(null)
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
      if (controller.signal.aborted || quoteAbortRef.current !== controller) return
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
      if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) return
      setQuoteError('Could not retrieve Jupiter sell quote.')
    } finally {
      if (!controller.signal.aborted) setQuoteLoading(false)
    }
  }

  async function handleRetryLeg(leg: DecisionLegKey) {
    cancelReview()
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
    if (!evidence || !tokenDecision || tokenDecision.verdict === 'refuse' || !quote || !decision?.handoff.authorized || !quoteMatchesInput || recheckState.status === 'checking' || quoteLoading) {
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
      if (controller.signal.aborted || quoteAbortRef.current !== controller) return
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

      setRecheckState({ status: 'idle', message: null, externalUrl: null })
      window.open(cmp.externalUrl, '_blank', 'noopener,noreferrer')
    } catch (err: unknown) {
      if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) return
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
        cancelReview()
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
