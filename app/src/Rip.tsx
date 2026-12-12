import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { OpenWatchLanding } from './OpenWatchLanding'
import { Watchboard } from './Watchboard'
import { EvidenceBody } from './SoundingReading'
import { parseRoute, type AppRoute } from './watchboardModel'
import './rip.css'
import './interaction.css'

function readWindowRoute(): AppRoute {
  if (typeof window === 'undefined') {
    return { view: 'landing', selectedMint: null }
  }
  return parseRoute(window.location.hash)
}

export function Rip() {
  const [route, setRoute] = useState<AppRoute>(() => readWindowRoute())
  const landingHeading = useRef<HTMLHeadingElement>(null)
  const watchboardHeading = useRef<HTMLHeadingElement>(null)
  const previousView = useRef<AppRoute['view'] | null>(null)

  useLayoutEffect(() => {
    const previous = previousView.current
    previousView.current = route.view
    if (previous === route.view) return
    if (route.view === 'watchboard' && !document.getElementById('selected-reading-title')) watchboardHeading.current?.focus()
    else if (route.view === 'landing' && previous) landingHeading.current?.focus()
  }, [route.view])

  useEffect(() => {
    function handleHashChange() {
      const next = readWindowRoute()
      setRoute(next)
    }
    window.addEventListener('hashchange', handleHashChange)
    return () => window.removeEventListener('hashchange', handleHashChange)
  }, [])

  function activateLanding() {
    setRoute({ view: 'landing', selectedMint: null })
    if (typeof window !== 'undefined' && window.location.hash !== '#/' && window.location.hash !== '') {
      window.location.hash = '#/'
    }
    requestAnimationFrame(() => landingHeading.current?.focus())
  }

  function activateWatchboard() {
    setRoute({ view: 'watchboard', selectedMint: null })
    if (typeof window !== 'undefined' && window.location.hash !== '#/watch') {
      window.location.hash = '#/watch'
    }
    requestAnimationFrame(() => watchboardHeading.current?.focus())
  }

  function handleSelectMintHash(mint: string | null) {
    setRoute({ view: 'watchboard', selectedMint: mint })
    if (typeof window !== 'undefined') {
      const target = mint ? `#/watch/${encodeURIComponent(mint)}` : '#/watch'
      if (window.location.hash !== target) {
        window.location.hash = target
      }
    }
  }

  return <div className="shell">
    <a className="ow-skip" href={route.view === 'landing' ? '#overview-content' : route.view === 'ticket' ? '#shared-ticket-heading' : '#watchboard-title'} onClick={e => {
      e.preventDefault()
      const target = route.view === 'landing' ? landingHeading.current : watchboardHeading.current
      const detail = route.view === 'watchboard' && window.matchMedia('(max-width:730px)').matches && document.querySelector<HTMLElement>('#selected-reading-title, #ow-evidence-heading')
      if (detail) detail.focus()
      else if (target?.getClientRects().length) target.focus()
      else document.querySelector<HTMLElement>(route.view === 'ticket' ? '#shared-ticket-heading' : '#selected-reading-title, #ow-evidence-heading')?.focus()
    }}>Skip to content</a>
    <header className="top">
      <a className="brand" href="#/" onClick={(e) => { e.preventDefault(); activateLanding() }}>SOUNDING</a>
      <div className="top-right">
        <nav className="top-nav" aria-label="Primary">
          <a
            href="#/"
            className={`nav-link${route.view === 'landing' ? ' is-active' : ''}`}
            aria-current={route.view === 'landing' ? 'page' : undefined}
            onClick={(e) => { e.preventDefault(); activateLanding() }}
          >
            Overview
          </a>
          <a
            href="#/watch"
            className={`nav-link${route.view === 'watchboard' ? ' is-active' : ''}`}
            aria-current={route.view === 'watchboard' ? 'page' : undefined}
            onClick={(e) => { e.preventDefault(); activateWatchboard() }}
          >
            Watchboard
          </a>
        </nav>

        <div id="ow-notification-slot" />
      </div>
    </header>
    <main hidden={route.view !== 'landing'}>
      <OpenWatchLanding headingRef={landingHeading} goToWatchboard={activateWatchboard} />
    </main>
    <div className="wb-wrap" hidden={route.view !== 'watchboard'}>
      {route.view === 'watchboard' && route.invalidTicket && <p className="ow-error" role="alert">This ticket link is invalid. Ask for a new link or add the token by mint address.</p>}
      <Watchboard
        active={route.view === 'watchboard'}
        selectedMintFromHash={route.view === 'watchboard' ? route.selectedMint : null}
        headingRef={watchboardHeading}
        onSelectMintHash={handleSelectMintHash}
      />
    </div>
    {route.view === 'ticket' && <main className="wb-wrap">
      <a className="ow-text" href="#/watch">← Watchboard</a>
      <EvidenceBody key={route.selectedMint} mint={route.selectedMint} symbol="Token" id="shared-ticket" />
    </main>}
    {route.view === 'landing' && <footer>Sounding · Solana market watch</footer>}
  </div>
}
