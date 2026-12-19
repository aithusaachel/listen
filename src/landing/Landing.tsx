import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Logo } from '../ui/Logo.tsx'
import { Words } from '../ui/Words.tsx'
import './landing.css'
import { InstallButton } from '../lib/install.tsx'

type DemoLine = { text: string; src: string; duration: number; words: [string, number, number][] }

const OPEN = '#/app'
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches
const jump = (id: string) => (e: React.MouseEvent) => { e.preventDefault(); document.getElementById(id)?.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' }) }

/* ------------------------------------------------------------------ */
/* motion helpers                                                      */

/** Adds .in to anything with [data-in] once it scrolls into view. */
function useReveal() {
  useEffect(() => {
    const els = [...document.querySelectorAll<HTMLElement>('.land [data-in]')]
    if (reduced()) { els.forEach(e => e.classList.add('in')); return }
    const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target) } }), { rootMargin: '0px 0px -12% 0px' })
    els.forEach(e => io.observe(e))
    return () => io.disconnect()
  }, [])
}

/** Gives every [data-scrub] element a --p from 0 (its top enters the bottom of the screen) to 1 (its bottom leaves the top), for scroll-linked turns and drifts. */
function useScrub() {
  useEffect(() => {
    if (reduced()) return
    const els = [...document.querySelectorAll<HTMLElement>('.land [data-scrub]')]
    let raf = 0
    const on = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => els.forEach(el => {
        const r = el.getBoundingClientRect()
        const p = Math.max(0, Math.min(1, (innerHeight - r.top) / (innerHeight + r.height)))
        el.style.setProperty('--p', p.toFixed(4))
      }))
    }
    on(); addEventListener('scroll', on, { passive: true }); addEventListener('resize', on)
    return () => { removeEventListener('scroll', on); removeEventListener('resize', on); cancelAnimationFrame(raf) }
  }, [])
}

/** A heading whose words rise once it scrolls into view. */
const Rise = ({ as: Tag = 'h2', children, className = '', label }: { as?: 'h1' | 'h2'; children: ReactNode; className?: string; label?: string }) =>
  <Tag className={'rise ' + className} data-in><Words label={label}>{children}</Words></Tag>

/** A heading in lines: each line rises on its own, the last can take the lighter tone. */
const Lines = ({ lines, tone = -1, className = '' }: { lines: string[]; tone?: number; className?: string }) => (
  <h2 className={'lines ' + className} data-in aria-label={lines.join(' ')}>
    {lines.map((l, k) => <span key={k} className={'ln' + (k === tone || (tone < 0 && k === lines.length + tone) ? ' tone' : '')} aria-hidden><span style={{ '--i': k } as CSSProperties}>{l}</span></span>)}
  </h2>
)

/* ------------------------------------------------------------------ */
/* drawings: a scribbled pen, the way the margins of a notebook look    */

const Scribble = ({ d, className = '' }: { d: string; className?: string }) =>
  <svg className={'scrib ' + className} viewBox="0 0 120 80" fill="none" aria-hidden><path d={d} /></svg>
const ARROW_DOWN = 'M70 6c-22 6-36 26-34 58m0 0-8-12m8 12 9-11'
const ARROW_RIGHT = 'M6 40c22-22 58-26 96-8m0 0-13-3m13 3-8 10'
const ARROW_CURL = 'M10 60c10-30 50-48 60-24 6 14-12 20-16 8-5-16 20-30 56-22m0 0-10-6m10 6-9 7'
const Circled = ({ children }: { children: ReactNode }) => (
  <span className="circled">{children}<svg viewBox="0 0 120 50" preserveAspectRatio="none" aria-hidden><path d="M60 4C28 3 4 12 5 26s30 21 58 20 53-9 52-22S88 3 52 6" /></svg></span>
)
/* ------------------------------------------------------------------ */
/* the product: Listen's reading card, used like a can on a shelf      */

function ReadingCard({ className = '', style }: { className?: string; style?: CSSProperties }) {
  return (
    <div className={'rcard ' + className} style={style} aria-hidden>
      <div className="rc-top"><b>listen</b><i /><i /><i /></div>
      <p>
        <span className="past">Chapter three opens on page 214. </span>
        <span className="cur"><span className="on">It's </span><span className="on">due </span><span className="now">Friday </span>at nine thirty. </span>
        <span>So rest your eyes for a minute.</span>
      </p>
      <div className="rc-bar"><span className="rc-play" /><span className="rc-track"><i /></span><span className="rc-sp">1.5×</span></div>
    </div>
  )
}

/* ------------------------------------------------------------------ */

/** The real voice, with live word highlighting. */
function Demo() {
  const [lines, setLines] = useState<DemoLine[]>([])
  const [at, setAt] = useState({ line: -1, word: -1 })
  const [playing, setPlaying] = useState(false)
  const el = useRef<HTMLAudioElement | null>(null)
  const raf = useRef(0)
  useEffect(() => { fetch('/samples/demo.json').then(r => r.json()).then(setLines).catch(() => {}) }, [])
  useEffect(() => () => { cancelAnimationFrame(raf.current); el.current?.pause() }, [])
  const words = (l: DemoLine) => l.text.split(/\s+/)
  const playLine = (k: number) => {
    if (k >= lines.length) { setPlaying(false); setAt({ line: lines.length, word: -1 }); return }
    const a = el.current ?? (el.current = new Audio())
    a.src = lines[k].src
    a.onended = () => setTimeout(() => playLine(k + 1), 320)
    a.play().catch(() => setPlaying(false))
    const ws = words(lines[k])
    const spoken = lines[k].words.filter(w => /[\p{L}\p{N}]/u.test(w[0]))
    const tick = () => {
      const t = a.currentTime
      const j = spoken.findIndex(w => w[2] > t)
      const frac = j < 0 ? 1 : j / Math.max(1, spoken.length)
      const w = spoken.length === ws.length ? (j < 0 ? ws.length - 1 : j) : Math.min(ws.length - 1, Math.floor(frac * ws.length))
      setAt({ line: k, word: w })
      if (!a.paused) raf.current = requestAnimationFrame(tick)
    }
    cancelAnimationFrame(raf.current)
    raf.current = requestAnimationFrame(tick)
  }
  const toggle = () => {
    if (playing) { el.current?.pause(); cancelAnimationFrame(raf.current); setPlaying(false); return }
    setPlaying(true)
    playLine(at.line < 0 || at.line >= lines.length ? 0 : at.line)
  }
  return (
    <div className="demo" data-in>
      <p className="demo-text">
        {lines.map((l, k) => (
          <span key={k} className={'ds' + (k === at.line ? ' cur' : k < at.line ? ' past' : '')}>
            {words(l).map((w, j) => <span key={j} className={'dw' + (k < at.line || (k === at.line && j < at.word) ? ' on' : '') + (k === at.line && j === at.word && playing ? ' now' : '')}>{w} </span>)}
          </span>
        ))}
      </p>
      <div className="demo-bar">
        <button className="round" onClick={toggle} aria-label={playing ? 'Pause the sample' : 'Play the sample'} disabled={!lines.length}>
          {playing ? <svg viewBox="0 0 24 24" width="20" height="20"><path d="M8 5v14M16 5v14" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" /></svg>
            : <svg viewBox="0 0 24 24" width="20" height="20"><path d="M8 5.5v13l10.5-6.5z" fill="currentColor" /></svg>}
        </button>
        <span className="demo-lbl">{playing ? 'Reading to you…' : at.line >= lines.length ? 'Again?' : 'Press play'}</span>
        <span className="demo-wave" aria-hidden>{Array.from({ length: 22 }, (_, k) => <i key={k} style={{ animationDelay: `${-k * 0.09}s` }} className={playing ? 'go' : ''} />)}</span>
      </div>
    </div>
  )
}

/** A band of words running along a curve; it drifts on its own and runs with your scrolling. */
function Band() {
  const text = 'READ IT TO ME · READ IT TO ME · '
  const tp = useRef<SVGTextPathElement>(null)
  useEffect(() => {
    if (reduced()) return
    let x = 0, v = 1, last = scrollY, raf = 0, len = 0
    const loop = () => {
      const dy = scrollY - last; last = scrollY
      const want = (dy < 0 ? -1 : 1) * (1 + Math.min(12, Math.abs(dy) * 0.3))
      v += (want - v) * 0.08
      if (!len) len = (tp.current?.getComputedTextLength() ?? 0) / 6
      x -= v * 1.1
      if (len) x = ((x % len) - len) % len
      tp.current?.setAttribute('startOffset', String(x))
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [])
  return (
    <div className="band" role="img" aria-label="Read it to me.">
      <svg viewBox="0 0 1440 360" preserveAspectRatio="none" aria-hidden>
        <path id="arc" d="M-200 340 C 260 30, 1180 30, 1640 340" fill="none" />
        <use href="#arc" className="band-stroke" />
        <text className="band-text" dy="30"><textPath ref={tp} href="#arc" startOffset="0">{text.repeat(6)}</textPath></text>
      </svg>
    </div>
  )
}

const FEATURES = [
  { icon: <span className="hl">Aa</span>, h: 'Every word lit', b: <><Circled>Word by word.</Circled> The sentence being read is marked, and each word fills in as the voice reaches it.</>, note: 'never lose your place', side: 'r' },
  { icon: <>x²</>, h: 'Numbers said right', b: <>“3:15 pm” is <Circled>three fifteen</Circled>, not “three colon one five”. Units, symbols, code and maths too.</>, note: 'try reading x² ≤ r² out loud', side: 'l' },
  { icon: <>PDF</>, h: 'Any file at all', b: <>PDF, Word, slides, <Circled>books</Circled>, a link, or a photo of a page. Columns and footnotes sorted for you.</>, note: 'even scans', side: 'r' },
  { icon: <>¶</>, h: 'Check before it reads', b: <>See exactly what will be said, <Circled>every change</Circled> marked, before a word is spoken.</>, note: '', side: 'l' },
]

const VOICES = [
  { id: 'af_heart', name: 'Heart', note: 'warm & clear', x: '8%', y: '4%', s: 1 },
  { id: 'bf_emma', name: 'Emma', note: 'calm, British', x: '70%', y: '0%', s: .9 },
  { id: 'af_bella', name: 'Bella', note: 'bright', x: '2%', y: '58%', s: .82 },
  { id: 'am_michael', name: 'Michael', note: 'low & steady', x: '76%', y: '54%', s: .95 },
]
function Voices() {
  const [on, setOn] = useState('')
  const a = useRef<HTMLAudioElement | null>(null)
  useEffect(() => () => a.current?.pause(), [])
  const play = (id: string) => {
    const el = a.current ?? (a.current = new Audio())
    if (on === id) { el.pause(); setOn(''); return }
    el.src = `/samples/voice-${id}.mp3`
    el.onended = () => setOn('')
    el.play().then(() => setOn(id)).catch(() => setOn(''))
  }
  return (
    <div className="voices-stage">
      {VOICES.map((v, k) => (
        <button key={v.id} className={'vball' + (on === v.id ? ' on' : '')} style={{ left: v.x, top: v.y, '--s': v.s, '--k': k } as CSSProperties} onClick={() => play(v.id)} data-in aria-label={(on === v.id ? 'Stop ' : 'Hear ') + v.name}>
          <b>{v.name}</b>
          <span>{on === v.id ? <span className="bars">{[0, 1, 2, 3].map(j => <i key={j} style={{ animationDelay: `${-j * .13}s` }} />)}</span> : '▶ play'}</span>
          <em className="vnote">{v.note}</em>
        </button>
      ))}
      <ReadingCard className="voices-card" />
    </div>
  )
}

/* ------------------------------------------------------------------ */

export function Landing() {
  useReveal()
  useScrub()
  const [scrolled, setScrolled] = useState(false)
  useEffect(() => {
    const on = () => setScrolled(scrollY > 12)
    on(); addEventListener('scroll', on, { passive: true })
    return () => removeEventListener('scroll', on)
  }, [])
  useEffect(() => { document.title = 'Listen · Read it to me' }, [])

  return (
    <div className="land">
      <header className={'lnav' + (scrolled ? ' solid' : '')}>
        <a className="logo" href="#" aria-label="Listen" onClick={e => { e.preventDefault(); scrollTo({ top: 0, behavior: 'smooth' }) }}><Logo /></a>
        <nav className="chips">
          <a href="#hear" onClick={jump('hear')}>Hear it</a>
          <a href="#why" onClick={jump('why')}>Why it's better</a>
          <a href="#write" onClick={jump('write')}>Transcribe</a>
          <a href="#voices" onClick={jump('voices')}>Voices</a>
          <a href="#/desktop">For laptops</a>
        </nav>
        <InstallButton className="chip-btn" label="Get the app" />
        <a className="duo" href={OPEN}><span className="round">↗</span><span className="pill">Open Listen</span></a>
      </header>

      {/* ---------- hero: a field of colour, the product in a ring, badges on the ring ---------- */}
      <section className="lhero" data-scrub>
        <div className="hero-ring">
          <i className="ring" />
          <ReadingCard className="hero-card" />
          <span className="badge b1"><b>14</b>voices</span>
          <span className="badge b2"><b>3×</b>top speed</span>
          <span className="badge b3"><b>0</b>accounts</span>
          <p className="pen pen-hero"><span>a real voice,<br />not a robot</span><Scribble d={ARROW_CURL} /></p>
        </div>
        <div className="hero-copy">
          <h1 className="lines big" aria-label="Read it to me.">
            <span className="ln" aria-hidden><span style={{ '--i': 0 } as CSSProperties}>Read it</span></span>
            <span className="ln" aria-hidden><span style={{ '--i': 1 } as CSSProperties}>to me</span></span>
          </h1>
          <p className="hero-sub">Drop in a PDF, Word file, slides, a book, a link or a photo of a page. Listen reads it to you in a voice that sounds human.</p>
          <svg className="squiggle" viewBox="0 0 200 20" fill="none" aria-hidden><path d="M4 12c20-8 34 6 54-2s26-6 40 2 22-8 40-3c10 3 20 1 26-3" /></svg>
          <a className="duo big" href={OPEN}><span className="round">↗</span><span className="pill">Start listening</span></a>
          <p className="hero-fine">Free · no account · your files stay on your device</p>
          <a className="hero-laptop" href="#/desktop">On a laptop? Get the app: hold a key, speak, and it types for you in any app →</a>
        </div>
      </section>

      <Band />

      {/* ---------- the statement ---------- */}
      <section className="statement">
        <Lines lines={['You’ve got a lot to read.', 'You don’t have to read it:', 'Listen.']} />
      </section>

      {/* ---------- tilted cards and the promise ---------- */}
      <section className="promise" id="hear">
        <div className="snaps" data-scrub>
          <div className="snap s1" data-in><div className="doc-thumb pdf"><b>PDF</b><i /><i /><i /><i /><i /><i /></div></div>
          <div className="snap s2" data-in><div className="doc-thumb slides"><b>Slides</b><span className="slide-box" /><i /><i /></div></div>
          <div className="snap s3" data-in><Demo /></div>
        </div>
        <div className="promise-copy">
          <p className="promise-big" data-in>We want reading to stop being a chore: anything you need to get through, read to you clearly, at your speed, on the bus or with the lights off.</p>
          <p className="promise-small" data-in>It tidies the page first, so you hear the text and not the page numbers, headers and footnote markers. It remembers where you stopped. And it’s free.</p>
          <div className="promise-cta" data-in>
            <a className="duo" href={OPEN}><span className="round">↗</span><span className="pill">Open Listen</span></a>
            <span className="facts">PDF · Word · Slides · EPUB · Web · Photos</span>
          </div>
          <p className="pen pen-why" data-in><span>here’s<br />why</span><Scribble d={ARROW_DOWN} /></p>
        </div>
      </section>

      {/* ---------- features: tilted cards along a ribbon, the product turning between them ---------- */}
      <section className="features" id="why" data-scrub>
        <svg className="ribbon" viewBox="0 0 1440 2400" preserveAspectRatio="none" fill="none" aria-hidden>
          <path d="M1500 80C1100 40 1000 420 700 380S180 200 120 560s520 420 820 380 560 120 480 520-600 260-900 300-420 380-180 560" />
        </svg>
        <ReadingCard className="float-card" />
        {FEATURES.map((f, k) => (
          <article key={k} className={'feat ' + f.side} data-in>
            <span className="feat-ico">{f.icon}</span>
            <h3>{f.h}</h3>
            <p>{f.b}</p>
            {f.note && <span className="pen pen-feat">{f.note}</span>}
          </article>
        ))}
      </section>

      {/* ---------- transcribe: the other way round ---------- */}
      <section className="write" id="write">
        <Lines lines={['And the other', 'way round:', 'write it down.']} tone={2} className="center" />
        <div className="write-row">
          <article className="feat write-card" data-in>
            <span className="feat-ico">“ ”</span>
            <h3>Speak or upload</h3>
            <p className="live"><span>So the plan for Thursday:</span> <span>we meet at 3:15,</span> <span className="pend">then review the budget</span><i className="caret" /></p>
            <span className="tag">00:14 · English</span>
          </article>
          <div className="write-copy" data-in>
            <p>A lecture, a meeting, a voice note or a video. Listen writes down every word with times, in more than thirty languages, and can read it back to you.</p>
            <div className="write-acts">
              <a className="duo" href="#/transcribe"><span className="round">↗</span><span className="pill">Try transcribing</span></a>
              <a className="duo light" href="#/desktop"><span className="round">↓</span><span className="pill">Type by voice on your laptop</span></a>
            </div>
          </div>
        </div>
      </section>

      {/* ---------- voices: what's your voice? ---------- */}
      <section className="vsec" id="voices">
        <Lines lines={['A voice, just the', 'way you like it.', 'Which one’s yours?']} tone={2} className="center" />
        <Voices />
        <p className="voices-more" data-in>Fourteen voices, American and British. Change any time.</p>
      </section>

      {/* ---------- end ---------- */}
      <section className="end">
        <Rise className="end-h" label="Got something to read?">{'Got something'} <span className="tone">to</span> <span className="tone">read?</span></Rise>
        <a className="duo big" href={OPEN} data-in><span className="round">↗</span><span className="pill">Open Listen</span></a>
        <InstallButton className="chip-btn end-install" label="Install it on this device" />
        <footer className="lfoot">
          <span className="logo"><Logo /></span>
          <span>Voices by Kokoro, transcripts by Whisper, both open models. Made for reading with your ears.</span>
        </footer>
      </section>
    </div>
  )
}
