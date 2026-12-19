import { lazy, Suspense, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import './styles.css'
import './lib/install.tsx'

if (import.meta.env.PROD && 'serviceWorker' in navigator) addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => {}) })

const Landing = lazy(() => import('./landing/Landing.tsx').then(m => ({ default: m.Landing })))

// "#/" (or nothing) is the landing page; "#/app", "#/doc/...", "#/transcribe", "#/say" and "#/desktop" are the app.
const isApp = () => /^#\/(app|doc|transcribe|say|desktop)/.test(location.hash)

function Root() {
  const [app, setApp] = useState(isApp)
  useEffect(() => {
    const f = () => {
      const next = isApp()
      setApp(prev => {
        if (prev !== next) {
          const swap = () => setApp(next)
          scrollTo(0, 0)
          // a soft cross-fade between the two worlds, where the browser supports it
          const d = document as Document & { startViewTransition?: (cb: () => void) => unknown }
          if (d.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) d.startViewTransition(swap)
          else swap()
        }
        return prev
      })
    }
    addEventListener('hashchange', f)
    return () => removeEventListener('hashchange', f)
  }, [])
  useEffect(() => { if (app) document.title = 'Listen' }, [app])
  return app ? <App /> : <Suspense fallback={<div style={{ minHeight: '100svh', background: 'var(--field)' }} />}><Landing /></Suspense>
}

createRoot(document.getElementById('root')!).render(<Root />)

// The opening (index.html): Listen reads its own name while the fonts and the first screen load. The fill is the
// progress, driven by real loading; it holds long enough to be read, the dot speaks, then the wordmark flies into
// its place in the nav. Animations on the page stay paused until then, so the entrance plays as it's revealed.
const boot = document.getElementById('boot')
if (boot) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  const quick = /^#\/(app|doc|transcribe|say|desktop)/.test(location.hash) || reduced
  const cnt = boot.querySelector<HTMLElement>('.cnt'), lbl = boot.querySelector<HTMLElement>('.lbl.l')
  const t0 = performance.now(), least = quick ? 450 : 1500
  const target = () => document.querySelector<HTMLElement>('#root .lnav .logo .wm, #root .top .mark .wm')
  let ready = false, shown = 0
  // the font stylesheet loads without blocking the page: wait for it, then for the wordmark's face itself
  const sheet = document.querySelector<HTMLLinkElement>('link[rel=stylesheet][href*="fonts.googleapis"]')
  const sheetIn = new Promise<void>(r => { if (!sheet || sheet.media === 'all') r(); else { sheet.addEventListener('load', () => r()); sheet.addEventListener('error', () => r()) } })
  const fonts = sheetIn.then(() => document.fonts?.load('800 100px Archivo').catch(() => null)).then(() => document.fonts?.ready).then(() => new Promise(r => setTimeout(r, 60)))
  const screen = new Promise<void>(r => { const f = () => (target() ? r() : setTimeout(f, 50)); f() })
  Promise.race([Promise.all([fonts, screen]), new Promise(r => setTimeout(r, 4000))]).then(() => { ready = true })
  const finish = () => {
    boot.classList.add('done')
    if (lbl) lbl.textContent = 'Ready'
    setTimeout(() => {
      document.documentElement.classList.add('ready')
      const to = target(), bw = boot.querySelector<HTMLElement>('.bw'), ink = boot.querySelector<HTMLElement>('.b-ink')
      if (!to || !bw || !ink || reduced || to.getBoundingClientRect().width === 0) {
        boot.classList.add('gone'); setTimeout(() => boot.remove(), 950); return
      }
      // fly: pin the wordmark where it is, then move and scale it onto the one in the nav
      const a = ink.getBoundingClientRect(), b = to.getBoundingClientRect()
      bw.style.transform = 'none'; bw.style.left = a.left + 'px'; bw.style.top = a.top + 'px'
      to.style.visibility = 'hidden'
      void bw.offsetWidth
      boot.classList.add('fly')
      bw.style.transform = `translate(${b.left - a.left}px, ${b.top - a.top}px) scale(${b.width / a.width})`
      setTimeout(() => { to.style.visibility = ''; boot.remove() }, 1000)
    }, quick ? 250 : 650)
  }
  const tick = () => {
    const t = performance.now() - t0
    // eases towards 88 on its own, and only reaches 100 once everything is in and the minimum time has passed
    const target = ready && t >= least ? 100 : Math.min(88, 88 * (1 - Math.exp(-t / (least * 0.5))))
    shown += (target - shown) * (target === 100 ? 0.12 : 0.08)
    if (target === 100 && shown > 99.5) shown = 100
    boot.style.setProperty('--p', shown.toFixed(2))
    if (cnt) cnt.textContent = String(Math.round(shown))
    if (shown === 100) return finish()
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
} else document.documentElement.classList.add('ready')
