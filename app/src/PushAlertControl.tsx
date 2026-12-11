import { useEffect, useId, useState } from 'react'
import { createPortal } from 'react-dom'
import { usePushAlerts } from './usePushAlerts'
import type { WatchEntry } from './watchboardModel'
import './notifications.css'

const PUSH_EXPLANATION = 'Sounding checks every 5 minutes and sends browser Web Push even when this tab is closed. No account needed.'

export function PushAlertControl({ watches }: { watches: readonly WatchEntry[] }) {
  const { state, toggle } = usePushAlerts(watches)
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const id = useId()
  useEffect(() => {
    const frame = window.setTimeout(() => setSlot(document.getElementById('ow-notification-slot')), 0)
    return () => window.clearTimeout(frame)
  }, [])
  if (!slot) return null
  const enabled = state.kind === 'enabled'
  const action = enabled ? 'Turn off alerts' : state.kind === 'error' && state.vapidPublicKey ? 'Retry' : state.kind === 'off' ? 'Turn on alerts' : null

  return createPortal(<>
    <button type="button" className="ow-bell" popoverTarget={id} aria-label="Notifications" title="Notifications" data-enabled={enabled}>
      <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" /></svg>
    </button>
    <section id={id} popover="auto" className="ow-notifications" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>Notifications</h2>
      <p role={state.kind === 'error' ? 'alert' : 'status'}>{state.kind === 'off' ? PUSH_EXPLANATION : state.message}</p>
      {enabled && <p>{PUSH_EXPLANATION}</p>}
      {action && <button type="button" className="ow-cta" onClick={() => void toggle()}>{action}</button>}
    </section>
  </>, slot)
}
