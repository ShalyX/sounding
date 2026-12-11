import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { CoingeckoProxyError, coingeckoClient } from './coingecko'
import {
  loadNonPriceRules,
  removeNonPriceRule,
  removeNonPriceRulesForMint,
  saveNonPriceRules,
  upsertNonPriceRule,
  type NonPriceWatchRule,
} from './nonPriceWatchRules'
import { MAX_SYNCED_WATCHES } from './pushClient'
import { StructuralAlertNotice, StructuralWatchSettings } from './StructuralWatchRules'
import { useCarriedStructuralAlert } from './usePushAlerts'
import { WatchboardView } from './WatchboardView'
import {
  DEFAULT_THRESHOLD_PCT,
  SAMPLE_PRESETS,
  applyPriceReading,
  applyRefreshFailure,
  createPendingSampleWatch,
  createWatchFromResolution,
  isValidSolanaMint,
  loadWatches,
  resetBaseline,
  saveWatches,
  setThresholdPct,
  type WatchEntry,
} from './watchboardModel'

export type AddMintStatus =
  | { kind: 'idle' }
  | { kind: 'loading'; mint: string }
  | { kind: 'info'; message: string }
  | { kind: 'error'; message: string; retryable: boolean }

export type RefreshBatchState =
  | { kind: 'idle'; lastCheckedAt: string | null }
  | { kind: 'loading'; lastCheckedAt: string | null }
  | { kind: 'error'; message: string; lastCheckedAt: string | null }

export interface WatchboardViewProps {
  watches: WatchEntry[]
  selectedMint: string | null
  mintInput: string
  addStatus: AddMintStatus
  refreshState: RefreshBatchState
  headingRef?: RefObject<HTMLHeadingElement | null>
  deepLinkMissingMint?: string | null
  onMintInputChange: (value: string) => void
  onAddMint: () => void
  onLoadSamples: () => void
  onRefreshAll: () => void
  onSelectMint: (mint: string | null) => void
  onRemoveMint: (mint: string) => void
  onThresholdChange: (mint: string, thresholdPct: number) => void
  onResetBaseline: (mint: string) => void
  renderWatchAlertSettings?: (watch: WatchEntry) => ReactNode
}

function getErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof CoingeckoProxyError) return error.userMessage
  if (error instanceof Error && error.message) return error.message
  return fallback
}

interface WatchboardProps {
  active: boolean
  selectedMintFromHash: string | null
  headingRef?: RefObject<HTMLHeadingElement | null>
  onSelectMintHash: (mint: string | null) => void
}

export function Watchboard({
  active,
  selectedMintFromHash,
  headingRef,
  onSelectMintHash,
}: WatchboardProps) {
  const [watches, setWatches] = useState<WatchEntry[]>(() =>
    typeof window !== 'undefined' ? loadWatches(window.localStorage) : [],
  )
  const [nonPriceRules, setNonPriceRules] = useState<NonPriceWatchRule[]>(() =>
    typeof window !== 'undefined' ? loadNonPriceRules(window.localStorage) : [],
  )
  const { alert: carriedAlert, dismissAlert } = useCarriedStructuralAlert(selectedMintFromHash)
  const watchesRef = useRef<WatchEntry[]>(watches)
  const refreshingRef = useRef(false)
  const lastRefreshAttempt = useRef(0)
  const retryAfter = useRef(0)
  const [mintInput, setMintInput] = useState('')
  const [addStatus, setAddStatus] = useState<AddMintStatus>({ kind: 'idle' })
  const [refreshState, setRefreshState] = useState<RefreshBatchState>(() => {
    const initial = typeof window !== 'undefined' ? loadWatches(window.localStorage) : []
    const latestChecked = initial
      .map((w) => w.lastCheckedAt)
      .filter((t): t is string => Boolean(t))
      .sort()
      .at(-1) ?? null
    return { kind: 'idle', lastCheckedAt: latestChecked }
  })

  useEffect(() => {
    watchesRef.current = watches
    if (typeof window !== 'undefined') {
      saveWatches(window.localStorage, watches)
    }
  }, [watches])

  useEffect(() => {
    if (typeof window !== 'undefined') {
      saveNonPriceRules(window.localStorage, nonPriceRules)
    }
  }, [nonPriceRules])

  const refreshEntries = useCallback(async (targetEntries: WatchEntry[]) => {
    if (targetEntries.length === 0 || refreshingRef.current) return
    refreshingRef.current = true
    lastRefreshAttempt.current = Date.now()
    const targetMintSet = new Set(targetEntries.map((w) => w.mint))
    const checkedAt = new Date().toISOString()
    setRefreshState((prev) => ({ kind: 'loading', lastCheckedAt: prev.lastCheckedAt }))
    setWatches((prev) =>
      prev.map((w) => (targetMintSet.has(w.mint) ? { ...w, status: 'loading' } : w)),
    )
    try {
      const coinIds = Array.from(
        new Set(targetEntries.map((w) => w.coinId).filter((id): id is string => Boolean(id))),
      )
      const mints = targetEntries.filter((w) => !w.coinId).map((w) => w.mint)
      const batches = (ids: string[]) => Array.from({ length: Math.ceil(ids.length / 20) }, (_, n) => ids.slice(n * 20, (n + 1) * 20))
      const results = await Promise.all([
        ...batches(coinIds).map(ids => coingeckoClient.fetchCoinPrices(ids)),
        ...batches(mints).map(ids => coingeckoClient.fetchSolanaPrices(ids)),
      ])
      const dataSource = results.find(result => result.dataSource !== 'unknown')?.dataSource ?? 'unknown'
      const quotes = Object.assign({}, ...results.map(result => result.quotes)) as (typeof results)[number]['quotes']

      setWatches((prev) =>
        prev.map((w) => {
          if (!targetMintSet.has(w.mint)) return w
          const quote = quotes[w.coinId ?? w.mint] ?? null
          return applyPriceReading(w, quote, dataSource, checkedAt)
        }),
      )
      setRefreshState({ kind: 'idle', lastCheckedAt: checkedAt })
      retryAfter.current = 0
    } catch (error: unknown) {
      const message = getErrorMessage(error, 'Failed to refresh CoinGecko prices.')
      setWatches((prev) =>
        prev.map((w) => (targetMintSet.has(w.mint) ? applyRefreshFailure(w, message, checkedAt) : w)),
      )
      setRefreshState({ kind: 'error', message, lastCheckedAt: checkedAt })
      retryAfter.current = Date.now() + 120_000
    } finally {
      refreshingRef.current = false
    }
  }, [])

  useEffect(() => {
    const checkIfDue = () => {
      const now = Date.now()
      if (document.visibilityState !== 'visible' || !navigator.onLine || now < retryAfter.current || now - lastRefreshAttempt.current < 60_000) return
      void refreshEntries(watchesRef.current)
    }
    if (!active) return
    const timer = window.setInterval(checkIfDue, 15_000)
    document.addEventListener('visibilitychange', checkIfDue)
    window.addEventListener('online', checkIfDue)
    checkIfDue()
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', checkIfDue)
      window.removeEventListener('online', checkIfDue)
    }
  }, [active, refreshEntries])

  async function handleAddMint() {
    const candidate = mintInput.trim()
    if (!isValidSolanaMint(candidate)) {
      setAddStatus({
        kind: 'error',
        message: 'Enter a valid 32–44 character Solana mint address (base58).',
        retryable: false,
      })
      return
    }
    const existing = watchesRef.current.find((w) => w.mint === candidate)
    if (existing) {
      onSelectMintHash(existing.mint)
      setAddStatus({
        kind: 'info',
        message: `${existing.symbol} is already on your watchboard.`,
      })
      return
    }

    setAddStatus({ kind: 'loading', mint: candidate })
    const checkedAt = new Date().toISOString()
    try {
      const resolved = await coingeckoClient.resolveSolanaMint(candidate)
      const entry = createWatchFromResolution(resolved, checkedAt, {
        thresholdPct: DEFAULT_THRESHOLD_PCT,
      })
      setWatches((prev) => {
        if (prev.some((w) => w.mint === entry.mint)) return prev
        return [entry, ...prev]
      })
      setMintInput('')
      setAddStatus({
        kind: 'info',
        message: `Added ${entry.symbol} (${entry.name}) from ${entry.latest?.sourceLabel ?? 'CoinGecko'}.`,
      })
      setRefreshState((prev) => ({
        kind: prev.kind === 'error' ? 'idle' : prev.kind,
        lastCheckedAt: checkedAt,
      }))
      onSelectMintHash(entry.mint)
    } catch (error: unknown) {
      const message = getErrorMessage(
        error,
        'Could not resolve this Solana mint on CoinGecko.',
      )
      setAddStatus({
        kind: 'error',
        message,
        retryable: !(error instanceof CoingeckoProxyError && error.status === 404),
      })
    }
  }

  async function handleLoadSamples() {
    const missing = SAMPLE_PRESETS.filter(
      (preset) => !watchesRef.current.some((w) => w.mint === preset.mint),
    )
    if (missing.length === 0) return
    const newEntries = missing.map((preset) => createPendingSampleWatch(preset))
    setWatches((prev) => [...prev, ...newEntries])
    if (!selectedMintFromHash && newEntries[0]) {
      onSelectMintHash(newEntries[0].mint)
    }
    await refreshEntries(newEntries)
  }

  function handleRefreshAll() {
    void refreshEntries(watchesRef.current)
  }

  function handleRemoveMint(mint: string) {
    setWatches((prev) => {
      const remaining = prev.filter((w) => w.mint !== mint)
      if (selectedMintFromHash === mint) {
        onSelectMintHash(remaining[0]?.mint ?? null)
      }
      return remaining
    })
    setNonPriceRules((prev) => removeNonPriceRulesForMint(prev, mint))
  }

  function handleThresholdChange(mint: string, nextThreshold: number) {
    setWatches((prev) =>
      prev.map((w) => (w.mint === mint ? setThresholdPct(w, nextThreshold) : w)),
    )
  }

  function handleResetBaseline(mint: string) {
    const at = new Date().toISOString()
    setWatches((prev) => prev.map((w) => (w.mint === mint ? resetBaseline(w, at) : w)))
  }

  const deepLinkMissingMint =
    selectedMintFromHash && !watches.some((w) => w.mint === selectedMintFromHash)
      ? selectedMintFromHash
      : null

  const totalRuleCount = watches.length + nonPriceRules.length

  return (
    <>
      {carriedAlert && (
        <StructuralAlertNotice alert={carriedAlert} onDismiss={dismissAlert} />
      )}
      <WatchboardView
        watches={watches}
        selectedMint={selectedMintFromHash}
        mintInput={mintInput}
        addStatus={addStatus}
        refreshState={refreshState}
        headingRef={headingRef}
        deepLinkMissingMint={deepLinkMissingMint}
        onMintInputChange={(value) => {
          setMintInput(value)
          if (addStatus.kind !== 'idle') setAddStatus({ kind: 'idle' })
        }}
        onAddMint={() => void handleAddMint()}
        onLoadSamples={() => void handleLoadSamples()}
        onRefreshAll={handleRefreshAll}
        onSelectMint={(mint) => onSelectMintHash(mint)}
        onRemoveMint={handleRemoveMint}
        onThresholdChange={handleThresholdChange}
        onResetBaseline={handleResetBaseline}
        renderWatchAlertSettings={(watch) => (
          <StructuralWatchSettings
            key={watch.mint}
            watch={watch}
            rules={nonPriceRules.filter((r) => r.mint === watch.mint)}
            totalRuleCount={totalRuleCount}
            maxRules={MAX_SYNCED_WATCHES}
            onSaveRule={(rule) => setNonPriceRules((prev) => upsertNonPriceRule(prev, rule))}
            onRemoveRule={(ruleId) => setNonPriceRules((prev) => removeNonPriceRule(prev, ruleId))}
          />
        )}
      />
    </>
  )
}
