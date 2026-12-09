import { useEffect, useId, useRef, useState } from 'react'
import {
  buildHolderConcentrationRuleId,
  buildPoolReserveRuleId,
  buildVolumeSpikeRuleId,
  clampHolderThreshold,
  clampPoolThreshold,
  clampVolumeMultiplier,
  fetchHolderBaselineForMint,
  fetchTrackedPoolsForMint,
  type HolderBaselineOption,
  type HolderConcentrationDirection,
  type NonPriceRuleMetric,
  type NonPriceWatchRule,
  type PoolReserveDirection,
  type TrackedPoolOption,
} from './nonPriceWatchRules'
import type { CarriedMeasurement, CarriedStructuralAlert } from './pushClient'
import type { WatchEntry } from './watchboardModel'
import './structural-rules.css'

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 })
const timeFormat = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'UTC' })

function shortAddress(address: string): string {
  return `${address.slice(0, 4)}…${address.slice(-4)}`
}

function formatUtcTime(iso: string | null | undefined): string {
  const ms = iso ? Date.parse(iso) : NaN
  return Number.isFinite(ms) ? `${timeFormat.format(ms)} UTC` : 'Not reported'
}

function formatPoolDirection(direction: PoolReserveDirection, thresholdPct: number): string {
  if (direction === 'drop') return `Drops ≥${thresholdPct}%`
  if (direction === 'rise') return `Rises ≥${thresholdPct}%`
  return `Moves ±${thresholdPct}%`
}

function formatMeasurementValue(measurement: CarriedMeasurement | null): string {
  if (!measurement) return 'Unavailable'
  if (measurement.unit === 'usd') {
    return measurement.value > 0 && measurement.value < 1
      ? `$${measurement.value.toPrecision(4)}`
      : usd.format(measurement.value)
  }
  if (measurement.unit === 'pct') return `${measurement.value.toFixed(2)}%`
  return `${measurement.value.toFixed(2)}x`
}

function formatMetricKicker(metric: CarriedStructuralAlert['metric']): string {
  switch (metric) {
    case 'pool_reserve':
      return 'Pool reserve alert'
    case 'holder_concentration':
      return 'Holder concentration alert'
    case 'volume_spike':
      return 'Volume spike alert'
  }
}

export interface StructuralWatchSettingsProps {
  watch: WatchEntry
  rules: readonly NonPriceWatchRule[]
  totalRuleCount: number
  maxRules: number
  onSaveRule: (rule: NonPriceWatchRule) => void
  onRemoveRule: (ruleId: string) => void
  loadPoolsForMint?: (mint: string, signal: AbortSignal) => Promise<TrackedPoolOption[]>
  loadHoldersForMint?: (mint: string, signal: AbortSignal) => Promise<HolderBaselineOption>
}

type PoolLoadState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; pools: TrackedPoolOption[]; observedAt: string }

type HolderLoadState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; data: HolderBaselineOption; observedAt: string }

export function StructuralWatchSettings({
  watch,
  rules,
  totalRuleCount,
  maxRules,
  onSaveRule,
  onRemoveRule,
  loadPoolsForMint = fetchTrackedPoolsForMint,
  loadHoldersForMint = fetchHolderBaselineForMint,
}: StructuralWatchSettingsProps) {
  const baseId = useId()
  const [metric, setMetric] = useState<NonPriceRuleMetric>('pool_reserve')
  const [poolState, setPoolState] = useState<PoolLoadState>({ kind: 'idle' })
  const [selectedPoolAddress, setSelectedPoolAddress] = useState('')
  const [poolDirection, setPoolDirection] = useState<PoolReserveDirection>('drop')
  const [poolThresholdInput, setPoolThresholdInput] = useState('20')

  const [holderState, setHolderState] = useState<HolderLoadState>({ kind: 'idle' })
  const [holderDirection, setHolderDirection] = useState<HolderConcentrationDirection>('above')
  const [holderThresholdInput, setHolderThresholdInput] = useState('60')

  const [volumeMultiplierInput, setVolumeMultiplierInput] = useState('3')
  const [formError, setFormError] = useState<string | null>(null)
  const poolAbortRef = useRef<AbortController | null>(null)
  const holderAbortRef = useRef<AbortController | null>(null)
  const activeMintRef = useRef(watch.mint)

  useEffect(() => {
    activeMintRef.current = watch.mint
    return () => {
      poolAbortRef.current?.abort()
      holderAbortRef.current?.abort()
    }
  }, [watch.mint])

  function handleLoadPools() {
    poolAbortRef.current?.abort()
    const controller = new AbortController()
    poolAbortRef.current = controller
    const targetMint = watch.mint
    setFormError(null)
    setPoolState({ kind: 'loading' })
    void loadPoolsForMint(targetMint, controller.signal)
      .then((pools) => {
        if (controller.signal.aborted || activeMintRef.current !== targetMint) return
        const observedAt = new Date().toISOString()
        setPoolState({ kind: 'ready', pools, observedAt })
        setSelectedPoolAddress((prev) =>
          pools.some((p) => p.address === prev) ? prev : (pools[0]?.address ?? ''),
        )
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || activeMintRef.current !== targetMint) return
        const message = err instanceof Error && err.message ? err.message : 'Could not load CoinGecko pools.'
        setPoolState({ kind: 'error', message })
      })
  }

  function handleLoadHolders() {
    holderAbortRef.current?.abort()
    const controller = new AbortController()
    holderAbortRef.current = controller
    const targetMint = watch.mint
    setFormError(null)
    setHolderState({ kind: 'loading' })
    void loadHoldersForMint(targetMint, controller.signal)
      .then((data) => {
        if (controller.signal.aborted || activeMintRef.current !== targetMint) return
        setHolderState({ kind: 'ready', data, observedAt: new Date().toISOString() })
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || activeMintRef.current !== targetMint) return
        const message = err instanceof Error && err.message ? err.message : 'Could not load top-10 holders.'
        setHolderState({ kind: 'error', message })
      })
  }

  const mintRules = rules.filter((r) => r.mint === watch.mint)
  const candidateRuleId =
    metric === 'pool_reserve'
      ? selectedPoolAddress
        ? buildPoolReserveRuleId(watch.mint, selectedPoolAddress)
        : null
      : metric === 'holder_concentration'
        ? buildHolderConcentrationRuleId(watch.mint, holderDirection)
        : buildVolumeSpikeRuleId(watch.mint)
  const updatesExistingRule = candidateRuleId ? rules.some((r) => r.ruleId === candidateRuleId) : false
  const atRuleCap = totalRuleCount >= maxRules && !updatesExistingRule

  function handleSavePoolRule() {
    setFormError(null)
    if (poolState.kind !== 'ready' || !selectedPoolAddress) {
      setFormError('Load and choose a tracked CoinGecko pool first.')
      return
    }
    const pool = poolState.pools.find((p) => p.address === selectedPoolAddress)
    if (!pool) {
      setFormError('Selected pool is not in the loaded CoinGecko list.')
      return
    }
    const parsedPct = Number(poolThresholdInput)
    if (!Number.isFinite(parsedPct) || parsedPct < 0.01 || parsedPct > 500) {
      setFormError('Pool reserve threshold must be between 0.01% and 500%.')
      return
    }
    if (atRuleCap) {
      setFormError(`Rule limit reached (${totalRuleCount} / ${maxRules}). Remove a rule first.`)
      return
    }
    onSaveRule({
      ruleId: buildPoolReserveRuleId(watch.mint, pool.address),
      metric: 'pool_reserve',
      mint: watch.mint,
      coinId: watch.coinId,
      symbol: watch.symbol,
      name: watch.name,
      poolAddress: pool.address,
      poolName: pool.name,
      direction: poolDirection,
      thresholdPct: clampPoolThreshold(parsedPct),
      baseline:
        pool.reserveUsd !== null && pool.reserveUsd > 0
          ? {
              reserveUsd: pool.reserveUsd,
              observedAt: poolState.observedAt,
              upstreamUpdatedAt: pool.updatedAt,
            }
          : null,
    })
  }

  function handleSaveHolderRule() {
    setFormError(null)
    const parsedPct = Number(holderThresholdInput)
    if (!Number.isFinite(parsedPct) || parsedPct < 0.01 || parsedPct > 100) {
      setFormError('Holder concentration threshold must be between 0.01% and 100%.')
      return
    }
    if (atRuleCap) {
      setFormError(`Rule limit reached (${totalRuleCount} / ${maxRules}). Remove a rule first.`)
      return
    }
    const baseline =
      holderState.kind === 'ready' && holderState.data.top10SharePct !== null
        ? {
            top10SharePct: holderState.data.top10SharePct,
            observedAt: holderState.observedAt,
            upstreamUpdatedAt: holderState.data.updatedAt,
          }
        : null
    onSaveRule({
      ruleId: buildHolderConcentrationRuleId(watch.mint, holderDirection),
      metric: 'holder_concentration',
      mint: watch.mint,
      coinId: watch.coinId,
      symbol: watch.symbol,
      name: watch.name,
      direction: holderDirection,
      thresholdPct: clampHolderThreshold(parsedPct),
      baseline,
    })
  }

  function handleSaveVolumeRule() {
    setFormError(null)
    const parsedMult = Number(volumeMultiplierInput)
    if (!Number.isFinite(parsedMult) || parsedMult <= 1 || parsedMult > 1000) {
      setFormError('Volume spike multiplier must be greater than 1x and at most 1000x.')
      return
    }
    if (atRuleCap) {
      setFormError(`Rule limit reached (${totalRuleCount} / ${maxRules}). Remove a rule first.`)
      return
    }
    onSaveRule({
      ruleId: buildVolumeSpikeRuleId(watch.mint),
      metric: 'volume_spike',
      mint: watch.mint,
      coinId: watch.coinId,
      symbol: watch.symbol,
      name: watch.name,
      thresholdMultiplier: clampVolumeMultiplier(parsedMult),
    })
  }

  return (
    <section className="ow-rules-panel" aria-labelledby={`${baseId}-heading`}>
      <div className="ow-rules-head">
        <h3 id={`${baseId}-heading`}>Non-price alert rules</h3>
        <span className="ow-rules-count">
          {totalRuleCount} / {maxRules} rules
        </span>
      </div>

      {totalRuleCount >= maxRules && (
        <p className="ow-rule-note" role="status">
          Rule limit reached ({totalRuleCount} / {maxRules}). Remove a rule before adding another.
        </p>
      )}

      {mintRules.length > 0 && (
        <ul className="ow-rules-list">
          {mintRules.map((rule) => (
            <li key={rule.ruleId} className="ow-rule-item">
              <div className="ow-rule-meta">
                {rule.metric === 'pool_reserve' && (
                  <>
                    <strong>Pool reserve · {rule.poolName ?? shortAddress(rule.poolAddress)}</strong>
                    <span>{formatPoolDirection(rule.direction, rule.thresholdPct)}</span>
                    <small>
                      {rule.baseline
                        ? `Baseline ${usd.format(rule.baseline.reserveUsd)} (${shortAddress(rule.poolAddress)})`
                        : `Server captures baseline on first check (${shortAddress(rule.poolAddress)})`}
                    </small>
                  </>
                )}
                {rule.metric === 'holder_concentration' && (
                  <>
                    <strong>Top-10 holders</strong>
                    <span>{rule.direction === 'above' ? `Above ${rule.thresholdPct}%` : `Below ${rule.thresholdPct}%`}</span>
                    <small>
                      {rule.baseline
                        ? `Baseline ${rule.baseline.top10SharePct.toFixed(2)}%`
                        : 'Server captures baseline on first check'}
                    </small>
                  </>
                )}
                {rule.metric === 'volume_spike' && (
                  <>
                    <strong>Volume spike</strong>
                    <span>{rule.thresholdMultiplier}x vs 7d UTC avg</span>
                    <small>Evaluated on preceding 7 completed UTC daily candles</small>
                  </>
                )}
              </div>
              <button
                type="button"
                className="ow-text"
                onClick={() => onRemoveRule(rule.ruleId)}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="ow-rule-form">
        <div className="ow-rule-field">
          <label htmlFor={`${baseId}-metric`}>Add or update metric rule</label>
          <select
            id={`${baseId}-metric`}
            value={metric}
            onChange={(e) => {
              setMetric(e.target.value as NonPriceRuleMetric)
              setFormError(null)
            }}
          >
            <option value="pool_reserve">Pool reserve (% move)</option>
            <option value="holder_concentration">Holder concentration (top-10 %)</option>
            <option value="volume_spike">Volume spike (x vs 7d UTC avg)</option>
          </select>
        </div>

        {metric === 'pool_reserve' && (
          <>
            <div className="ow-rule-actions">
              <button
                type="button"
                className="ow-secondary"
                disabled={poolState.kind === 'loading'}
                onClick={handleLoadPools}
              >
                {poolState.kind === 'loading'
                  ? 'Loading pools…'
                  : poolState.kind === 'ready'
                    ? 'Refresh CoinGecko pools'
                    : 'Load CoinGecko pools'}
              </button>
            </div>

            {poolState.kind === 'error' && (
              <p className="ow-error" role="alert">
                {poolState.message}{' '}
                <button type="button" className="ow-text" onClick={handleLoadPools}>
                  Retry
                </button>
              </p>
            )}

            {poolState.kind === 'ready' && poolState.pools.length === 0 && (
              <p className="ow-rule-note" role="status">
                No tracked pools found on CoinGecko for this mint.
              </p>
            )}

            {poolState.kind === 'ready' && poolState.pools.length > 0 && (
              <>
                <div className="ow-rule-field">
                  <label htmlFor={`${baseId}-pool`}>Tracked CoinGecko pool</label>
                  <select
                    id={`${baseId}-pool`}
                    value={selectedPoolAddress}
                    onChange={(e) => setSelectedPoolAddress(e.target.value)}
                  >
                    {poolState.pools.map((pool) => (
                      <option key={pool.address} value={pool.address}>
                        {pool.name} ({shortAddress(pool.address)}) —{
                          pool.reserveUsd === null ? ' Reserve not reported' : ` ${usd.format(pool.reserveUsd)}`
                        }
                      </option>
                    ))}
                  </select>
                </div>
                <div className="ow-rule-row">
                  <div className="ow-rule-field">
                    <label htmlFor={`${baseId}-pool-dir`}>Direction</label>
                    <select
                      id={`${baseId}-pool-dir`}
                      value={poolDirection}
                      onChange={(e) => setPoolDirection(e.target.value as PoolReserveDirection)}
                    >
                      <option value="drop">Drops by</option>
                      <option value="rise">Rises by</option>
                      <option value="both">Drops or rises</option>
                    </select>
                  </div>
                  <div className="ow-rule-field">
                    <label htmlFor={`${baseId}-pool-pct`}>Reserve move (%)</label>
                    <input
                      id={`${baseId}-pool-pct`}
                      type="number"
                      min="0.01"
                      max="500"
                      step="0.1"
                      value={poolThresholdInput}
                      onChange={(e) => setPoolThresholdInput(e.target.value)}
                    />
                  </div>
                </div>
                <div className="ow-rule-actions">
                  <button
                    type="button"
                    className="ow-secondary"
                    disabled={atRuleCap}
                    onClick={handleSavePoolRule}
                  >
                    {updatesExistingRule ? 'Update pool rule' : 'Save pool rule'}
                  </button>
                </div>
              </>
            )}
          </>
        )}

        {metric === 'holder_concentration' && (
          <>
            <div className="ow-rule-actions">
              <button
                type="button"
                className="ow-secondary"
                disabled={holderState.kind === 'loading'}
                onClick={handleLoadHolders}
              >
                {holderState.kind === 'loading' ? 'Checking top-10 share…' : 'Check current top-10 share'}
              </button>
            </div>

            {holderState.kind === 'error' && (
              <p className="ow-rule-note" role="status">
                {holderState.message} Server will capture the baseline on its first check without firing immediately.
              </p>
            )}

            {holderState.kind === 'ready' && (
              <p className="ow-rule-note" role="status">
                {holderState.data.top10SharePct !== null
                  ? `Current top-10 share: ${holderState.data.top10SharePct.toFixed(2)}% (captured as baseline).`
                  : 'Top-10 share not available right now — server will capture baseline on first valid check.'}
              </p>
            )}

            <div className="ow-rule-row">
              <div className="ow-rule-field">
                <label htmlFor={`${baseId}-holder-dir`}>Direction</label>
                <select
                  id={`${baseId}-holder-dir`}
                  value={holderDirection}
                  onChange={(e) => setHolderDirection(e.target.value as HolderConcentrationDirection)}
                >
                  <option value="above">Crosses above</option>
                  <option value="below">Drops below</option>
                </select>
              </div>
              <div className="ow-rule-field">
                <label htmlFor={`${baseId}-holder-pct`}>Top-10 share (%)</label>
                <input
                  id={`${baseId}-holder-pct`}
                  type="number"
                  min="0.01"
                  max="100"
                  step="0.1"
                  value={holderThresholdInput}
                  onChange={(e) => setHolderThresholdInput(e.target.value)}
                />
              </div>
            </div>
            <div className="ow-rule-actions">
              <button
                type="button"
                className="ow-secondary"
                disabled={atRuleCap}
                onClick={handleSaveHolderRule}
              >
                {updatesExistingRule ? 'Update holder rule' : 'Save holder rule'}
              </button>
            </div>
          </>
        )}

        {metric === 'volume_spike' && (
          <>
            <p className="ow-rule-note">
              Compares the latest completed UTC day against the preceding seven complete UTC days.
            </p>
            <div className="ow-rule-field">
              <label htmlFor={`${baseId}-vol-mult`}>Multiplier (x)</label>
              <input
                id={`${baseId}-vol-mult`}
                type="number"
                min="1.01"
                max="1000"
                step="0.5"
                value={volumeMultiplierInput}
                onChange={(e) => setVolumeMultiplierInput(e.target.value)}
              />
            </div>
            <div className="ow-rule-actions">
              <button
                type="button"
                className="ow-secondary"
                disabled={atRuleCap}
                onClick={handleSaveVolumeRule}
              >
                {updatesExistingRule ? 'Update volume rule' : 'Save volume rule'}
              </button>
            </div>
          </>
        )}

        {formError && (
          <p className="ow-error" role="alert">
            {formError}
          </p>
        )}
      </div>
    </section>
  )
}

export interface StructuralAlertNoticeProps {
  alert: CarriedStructuralAlert
  onDismiss: () => void
}

export function StructuralAlertNotice({ alert, onDismiss }: StructuralAlertNoticeProps) {
  const headingId = useId()
  const targetLabel =
    alert.metric === 'pool_reserve'
      ? alert.poolName ?? (alert.poolAddress ? shortAddress(alert.poolAddress) : null)
      : null
  const headline =
    alert.title ??
    `${alert.symbol} ${formatMetricKicker(alert.metric).toLowerCase()}`
  const deltaDisplay =
    alert.metric === 'volume_spike' && alert.spikeRatio !== null
      ? `${alert.spikeRatio.toFixed(2)}x`
      : alert.movedPct !== null
        ? `${alert.movedPct >= 0 ? '+' : ''}${alert.movedPct.toFixed(2)}%`
        : null

  return (
    <section className="ow-alert-notice" aria-labelledby={headingId} role="status">
      <div className="ow-alert-notice-head">
        <div>
          <p className="ow-alert-kicker">
            {formatMetricKicker(alert.metric)}
            {targetLabel ? ` · ${targetLabel}` : ''}
          </p>
          <h2 id={headingId}>{headline}</h2>
          {alert.body && <p className="ow-alert-body">{alert.body}</p>}
        </div>
        <button type="button" className="ow-text" onClick={onDismiss}>
          Dismiss
        </button>
      </div>
      <dl className="ow-alert-metrics">
        <div>
          <dt>{alert.before?.label ?? 'Baseline'}</dt>
          <dd>{formatMeasurementValue(alert.before)}</dd>
        </div>
        <div>
          <dt>{alert.after?.label ?? 'Triggered reading'}</dt>
          <dd>{formatMeasurementValue(alert.after)}</dd>
        </div>
        {deltaDisplay && (
          <div>
            <dt>{alert.metric === 'volume_spike' ? 'Ratio' : 'Move'}</dt>
            <dd>{deltaDisplay}</dd>
          </div>
        )}
        <div>
          <dt>Observation time</dt>
          <dd>{formatUtcTime(alert.time ?? alert.observedAt)}</dd>
        </div>
      </dl>
    </section>
  )
}
