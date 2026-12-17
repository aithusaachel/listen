// "Install Listen": Chrome and Edge (Android, Windows, Mac) give us a real install prompt; iPhone and iPad
// don't, so there we show the three taps in Safari instead. Once installed, the button disappears.

import { useEffect, useState } from 'react'

type Prompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }
let deferred: Prompt | null = null
const subs = new Set<() => void>()
const ping = () => subs.forEach(f => f())

addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e as Prompt; ping() })
addEventListener('appinstalled', () => { deferred = null; ping(); installing() })

// On Android, Chrome builds a real app on Google's servers after "Install", and the icon can take a minute or two
// to appear. Nothing on our side can speed that up, so at least say what's happening instead of leaving silence.
function installing() {
  if (!/android/i.test(navigator.userAgent)) return
  const el = document.createElement('div')
  el.className = 'installing'
  el.setAttribute('role', 'status')
  el.innerHTML = '<i class="installing-dot"></i><p><b>Adding Listen to your home screen.</b> Android takes a minute or two to build the app. You can keep using it here meanwhile.</p><button aria-label="Close">×</button>'
  const close = () => { el.classList.add('out'); setTimeout(() => el.remove(), 400) }
  el.querySelector('button')!.addEventListener('click', close)
  document.body.append(el)
  setTimeout(close, 14000)
}

export const standalone = () => matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true
const ios = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

export function useInstall() {
  const [, bump] = useState(0)
  useEffect(() => { const f = () => bump(x => x + 1); subs.add(f); return () => { subs.delete(f) } }, [])
  return {
    installed: standalone(),
    can: !!deferred && !standalone(),
    ios: ios() && !standalone(),
    async prompt() {
      if (!deferred) return
      const d = deferred
      await d.prompt()
      await d.userChoice.catch(() => null)
      deferred = null
      ping()
    },
  }
}

/** A button that installs Listen, or explains how on iPhone. Renders nothing where neither is possible. */
export function InstallButton({ className = '', label = 'Install app' }: { className?: string; label?: string }) {
  const i = useInstall()
  const [sheet, setSheet] = useState(false)
  if (i.installed || (!i.can && !i.ios)) return null
  return (
    <>
      <button className={className} onClick={() => (i.can ? i.prompt() : setSheet(true))}>
        <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 3.5v11M7.5 10l4.5 4.5 4.5-4.5" /><path d="M5 15.5v2.2c0 1.5 1 2.3 2.5 2.3h9c1.5 0 2.5-.8 2.5-2.3v-2.2" />
        </svg>
        {label}
      </button>
      {sheet && (
        <div className="isheet" role="dialog" aria-modal="true" aria-label="Add Listen to your Home Screen" onClick={e => { if (e.target === e.currentTarget) setSheet(false) }}>
          <div className="isheet-card">
            <img src="/icons/icon-192.png" alt="" width="64" height="64" />
            <h3>Put Listen on your Home Screen</h3>
            <p>It opens full screen like any app, and keeps reading with your screen off.</p>
            <ol>
              <li>Open this page in <b>Safari</b>.</li>
              <li>Tap <b>Share</b>
                <svg viewBox="0 0 24 24" width="18" height="18" aria-label="the Share icon" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3v12M8 7l4-4 4 4" /><path d="M6 11H5v9h14v-9h-1" /></svg>
                at the bottom of the screen.</li>
              <li>Choose <b>Add to Home Screen</b>, then <b>Add</b>.</li>
            </ol>
            <button className="isheet-ok" onClick={() => setSheet(false)}>Got it</button>
          </div>
        </div>
      )}
    </>
  )
}
