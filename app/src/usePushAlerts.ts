import { useCallback, useEffect, useRef, useState } from 'react'
import {
  loadNonPriceRules,
  subscribeNonPriceRules,
  type NonPriceWatchRule,
} from './nonPriceWatchRules'
import {
  consumeCarriedStructuralAlertFromUrl,
  disablePushAlerts,
  enablePushAlerts,
  fingerprintPushWatches,
  inspectPushState,
  installServiceWorkerMintNavigation,
  loadStoredCarriedAlert,
  MAX_SYNCED_WATCHES,
  saveStoredCarriedAlert,
  syncPushWatches,
  type CarriedStructuralAlert,
  type PushStateSnapshot,
} from './pushClient'
import type { WatchEntry } from './watchboardModel'

const INITIAL_STATE: PushStateSnapshot = {
  kind: 'checking',
  vapidPublicKey: null,
  maxWatches: MAX_SYNCED_WATCHES,
  message: 'Checking background push alert availability…',
  syncedCount: 0,
}

function formatEnabledMessage(
  priceWatchCount: number,
  nonPriceRuleCount: number,
  maxWatches: number,
): string {
  const totalRuleCount = priceWatchCount + nonPriceRuleCount
  if (totalRuleCount === 0) {
    return 'Background alerts on. Add a watch to monitor it while this tab is closed.'
  }
  if (totalRuleCount > maxWatches) {
    const excess = totalRuleCount - maxWatches
    return `Background sync paused: ${totalRuleCount} rules exceed the ${maxWatches}-rule limit. Remove ${excess} ${excess === 1 ? 'rule' : 'rules'} to sync updates.`
  }
  if (nonPriceRuleCount === 0) {
    return `Background alerts on for ${priceWatchCount} watched ${priceWatchCount === 1 ? 'token' : 'tokens'}.`
  }
  return `Background alerts on for ${totalRuleCount} ${totalRuleCount === 1 ? 'rule' : 'rules'} (${priceWatchCount} price, ${nonPriceRuleCount} structural).`
}

export function usePushAlerts(
  watches: readonly WatchEntry[],
  explicitNonPriceRules?: readonly NonPriceWatchRule[],
) {
  const [state, setState] = useState<PushStateSnapshot>(INITIAL_STATE)
  const [storedRules, setStoredRules] = useState<NonPriceWatchRule[]>(() =>
    typeof window !== 'undefined' && explicitNonPriceRules === undefined
      ? loadNonPriceRules(window.localStorage)
      : [],
  )
  const nonPriceRules = explicitNonPriceRules ?? storedRules
  const watchesRef = useRef(watches)
  const rulesRef = useRef(nonPriceRules)
  const lastSyncedRef = useRef<string | null>(null)

  useEffect(() => {
    watchesRef.current = watches
  }, [watches])

  useEffect(() => {
    rulesRef.current = nonPriceRules
  }, [nonPriceRules])

  useEffect(() => {
    if (explicitNonPriceRules !== undefined || typeof window === 'undefined') return
    const syncFromStorage = () => setStoredRules(loadNonPriceRules(window.localStorage))
    const unsub = subscribeNonPriceRules(syncFromStorage)
    const onStorage = (e: StorageEvent) => {
      if (e.key === null || e.key === 'sounding.watch-rules.v1') syncFromStorage()
    }
    window.addEventListener('storage', onStorage)
    return () => {
      unsub()
      window.removeEventListener('storage', onStorage)
    }
  }, [explicitNonPriceRules])

  useEffect(() => {
    let cancelled = false
    const uninstallNav = installServiceWorkerMintNavigation()
    void inspectPushState(watchesRef.current, {}, rulesRef.current).then((next) => {
      if (cancelled) return
      if (next.kind === 'enabled') {
        const currentWatches = watchesRef.current
        const currentRules = rulesRef.current
        if (currentWatches.length + currentRules.length <= next.maxWatches) {
          lastSyncedRef.current = fingerprintPushWatches(currentWatches, currentRules)
        }
        setState({
          ...next,
          message: formatEnabledMessage(currentWatches.length, currentRules.length, next.maxWatches),
        })
      } else {
        setState(next)
      }
    })
    return () => {
      cancelled = true
      uninstallNav()
    }
  }, [])

  useEffect(() => {
    if (state.kind !== 'enabled') return
    const totalCount = watches.length + nonPriceRules.length
    if (totalCount > state.maxWatches) return
    const fingerprint = fingerprintPushWatches(watches, nonPriceRules)
    if (lastSyncedRef.current === fingerprint) return
    const timer = window.setTimeout(() => {
      void syncPushWatches(watches, {}, nonPriceRules, state.maxWatches).then((res) => {
        if (res.ok) {
          lastSyncedRef.current = fingerprint
          setState((prev) =>
            prev.kind === 'enabled'
              ? {
                  ...prev,
                  syncedCount: res.syncedCount,
                  message: formatEnabledMessage(watches.length, nonPriceRules.length, prev.maxWatches),
                }
              : prev,
          )
        }
      })
    }, 350)
    return () => window.clearTimeout(timer)
  }, [nonPriceRules, state.kind, state.maxWatches, watches])

  const toggle = useCallback(async () => {
    if (state.kind === 'enabled') {
      setState((prev) => ({
        ...prev,
        kind: 'disabling',
        message: 'Turning off background alerts…',
      }))
      const next = await disablePushAlerts(state.vapidPublicKey, state.maxWatches)
      lastSyncedRef.current = null
      setState(next)
      return
    }
    if ((state.kind === 'off' || state.kind === 'error') && state.vapidPublicKey) {
      const vapidPublicKey = state.vapidPublicKey
      const maxWatches = state.maxWatches
      setState((prev) => ({
        ...prev,
        kind: 'enabling',
        message: 'Requesting notification permission…',
      }))
      const next = await enablePushAlerts(watchesRef.current, vapidPublicKey, maxWatches, {}, rulesRef.current)
      if (next.kind === 'enabled') {
        lastSyncedRef.current = fingerprintPushWatches(watchesRef.current, rulesRef.current)
        setState({
          ...next,
          message: formatEnabledMessage(watchesRef.current.length, rulesRef.current.length, next.maxWatches),
        })
      } else {
        setState(next)
      }
    }
  }, [state.kind, state.maxWatches, state.vapidPublicKey])

  const displayState: PushStateSnapshot =
    state.kind === 'enabled' && watches.length + nonPriceRules.length > state.maxWatches
      ? {
          ...state,
          message: formatEnabledMessage(watches.length, nonPriceRules.length, state.maxWatches),
        }
      : state

  return { state: displayState, toggle }
}

export function useCarriedStructuralAlert(selectedMint: string | null) {
  const [alert, setAlert] = useState<CarriedStructuralAlert | null>(() => {
    if (typeof window === 'undefined') return null
    const fromUrl = consumeCarriedStructuralAlertFromUrl()
    if (fromUrl) {
      saveStoredCarriedAlert(window.sessionStorage, fromUrl)
      return fromUrl
    }
    return loadStoredCarriedAlert(window.sessionStorage)
  })

  useEffect(() => {
    return installServiceWorkerMintNavigation((nextAlert) => {
      setAlert(nextAlert)
    })
  }, [])

  const dismissAlert = useCallback(() => {
    setAlert(null)
    if (typeof window !== 'undefined') {
      saveStoredCarriedAlert(window.sessionStorage, null)
    }
  }, [])

  const matchingAlert = alert && selectedMint && alert.mint === selectedMint ? alert : null
  return { alert: matchingAlert, dismissAlert }
}
