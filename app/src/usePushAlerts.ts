import { useCallback, useEffect, useRef, useState } from 'react'
import {
  disablePushAlerts,
  enablePushAlerts,
  fingerprintPushWatches,
  inspectPushState,
  installServiceWorkerMintNavigation,
  MAX_SYNCED_WATCHES,
  syncPushWatches,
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

function formatEnabledMessage(watchCount: number, maxWatches: number): string {
  if (watchCount === 0) {
    return 'Background alerts on. Add a watch to monitor it while this tab is closed.'
  }
  if (watchCount > maxWatches) {
    return `Background alerts on for the first ${maxWatches} of ${watchCount} watches.`
  }
  return `Background alerts on for ${watchCount} watched ${watchCount === 1 ? 'token' : 'tokens'}.`
}

export function usePushAlerts(watches: readonly WatchEntry[]) {
  const [state, setState] = useState<PushStateSnapshot>(INITIAL_STATE)
  const watchesRef = useRef(watches)
  const lastSyncedRef = useRef<string | null>(null)

  useEffect(() => {
    watchesRef.current = watches
  }, [watches])

  useEffect(() => {
    let cancelled = false
    const uninstallNav = installServiceWorkerMintNavigation()
    void inspectPushState(watchesRef.current).then((next) => {
      if (cancelled) return
      if (next.kind === 'enabled') {
        lastSyncedRef.current = fingerprintPushWatches(watchesRef.current)
        setState({
          ...next,
          message: formatEnabledMessage(watchesRef.current.length, next.maxWatches),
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
    const fingerprint = fingerprintPushWatches(watches)
    if (lastSyncedRef.current === fingerprint) return
    const timer = window.setTimeout(() => {
      void syncPushWatches(watches).then((res) => {
        if (res.ok) {
          lastSyncedRef.current = fingerprint
          setState((prev) =>
            prev.kind === 'enabled'
              ? {
                  ...prev,
                  syncedCount: res.syncedCount,
                  message: formatEnabledMessage(watches.length, prev.maxWatches),
                }
              : prev,
          )
        }
      })
    }, 350)
    return () => window.clearTimeout(timer)
  }, [state.kind, watches])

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
      const next = await enablePushAlerts(watchesRef.current, vapidPublicKey, maxWatches)
      if (next.kind === 'enabled') {
        lastSyncedRef.current = fingerprintPushWatches(watchesRef.current)
        setState({
          ...next,
          message: formatEnabledMessage(watchesRef.current.length, next.maxWatches),
        })
      } else {
        setState(next)
      }
    }
  }, [state.kind, state.maxWatches, state.vapidPublicKey])

  return { state, toggle }
}
