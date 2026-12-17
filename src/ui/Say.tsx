// "Say it": speak a message, get the text you'd have typed, send it on. Hold the button to talk (or tap to start
// and tap to stop); the words appear as you speak; the result is tidied (fillers and false starts out, spoken
// commands done) and copied; one tap opens WhatsApp with it typed in, or any app through Share. Tones are one tap
// away and the words as said are never lost.

import { useEffect, useRef, useState } from 'react'
import { Recorder, SttError, Transcriber, toParagraphs, type Segment } from '../lib/stt.ts'
import { Copy, Mic, Stop } from './icons.tsx'

type Tone = 'said' | 'tidy' | 'shorter' | 'warmer' | 'formal'
const TONES: [Tone, string][] = [['tidy', 'Tidy'], ['said', 'As I said it'], ['shorter', 'Shorter'], ['warmer', 'Warmer'], ['formal', 'More formal']]
type Recent = { at: number; said: string; text: string }
const RECENT_KEY = 'listen.say.recent'
const TONE_KEY = 'listen.say.tone'

const ERR: Partial<Record<SttError['code'], string>> = {
  'mic-denied': "Listen isn't allowed to use the microphone. Allow it in this site's settings (the icon left of the address), then try again.",
  'no-mic': "I couldn't find a microphone on this device.",
  offline: "You seem to be offline. Check your connection and try again.",
  timeout: 'The speech server stopped answering. Try again.',
  busy: 'All the speech engines are busy for a moment. Try again shortly.',
  asleep: "The speech server didn't wake up. Try again in a minute.",
}

export function Say() {
  const [phase, setPhase] = useState<'idle' | 'starting' | 'rec' | 'writing' | 'done' | 'error'>('idle')
  const [held, setHeld] = useState(false)
  const [segs, setSegs] = useState<Segment[]>([])
  const [secs, setSecs] = useState(0)
  const [level, setLevel] = useState(0)
  const [said, setSaid] = useState('')
  const [tone, setTone] = useState<Tone>(() => (localStorage.getItem(TONE_KEY) as Tone) || 'tidy')
  const [versions, setVersions] = useState<Partial<Record<Tone, string>>>({})
  const [shaping, setShaping] = useState<Tone | null>(null)
  const [text, setText] = useState('')
  const [edited, setEdited] = useState(false)
  const [copied, setCopied] = useState(false)
  const [err, setErr] = useState('')
  const [replyTo, setReplyTo] = useState('')
  const [showReply, setShowReply] = useState(false)
  const [recent, setRecent] = useState<Recent[]>(() => { try { return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]') } catch { return [] } })
  const rec = useRef<Recorder | null>(null)
  const tr = useRef<Transcriber | null>(null)
  const pressedAt = useRef(0)
  const replyRef = useRef('')
  replyRef.current = replyTo

  // opened from the "Say it" shortcut: start listening at once if the microphone is already allowed
  useEffect(() => {
    if (!/\/go$/.test(location.hash)) return
    history.replaceState(null, '', '#/say')
    ;(navigator.permissions?.query({ name: 'microphone' as PermissionName }) ?? Promise.reject())
      .then(p => { if (p.state === 'granted') start() }).catch(() => {})
  }, [])
  useEffect(() => () => { rec.current?.stop(); tr.current?.cancel() }, [])
  useEffect(() => {
    if (phase !== 'rec') return
    const t = setInterval(() => { const r = rec.current; if (r) { setSecs(r.seconds); setLevel(r.level) } }, 100)
    return () => clearInterval(t)
  }, [phase])

  const start = async () => {
    if (phase === 'starting' || phase === 'rec' || phase === 'writing') return
    setErr(''); setSegs([]); setSaid(''); setText(''); setVersions({}); setEdited(false); setCopied(false); setSecs(0)
    setPhase('starting')
    const t = new Transcriber(localStorage.getItem('listen.stt.lang') ?? '', (localStorage.getItem('listen.stt.words') ?? '').replace(/\s*\n\s*/g, ', '),
      setSegs, () => {}, e => { setErr(ERR[e.code] ?? 'Something went wrong writing that down. Try again.') })
    tr.current = t
    const r = new Recorder((x, at) => t.add(x, at))
    try { await r.start() } catch (e: any) {
      setErr(ERR[(e instanceof SttError ? e.code : 'no-mic') as SttError['code']] ?? "I couldn't start the microphone."); setPhase('error'); return
    }
    rec.current = r
    setPhase('rec')
  }

  const stop = async () => {
    const r = rec.current, t = tr.current
    if (!r || !t) return
    rec.current = null
    await r.stop()
    setPhase('writing')
    await t.finished()
    if (tr.current !== t) return
    const words = toParagraphs(t.segments()).trim()
    if (!words) { setErr(err || "I didn't catch anything. Hold the button and speak, then let go."); setPhase('error'); return }
    setSaid(words)
    setVersions({ said: words })
    setPhase('done')
    await shape(tone, words, true)
  }

  /** Get the message in a tone (the words as said need no trip). Copies it when it's the first result. */
  const shape = async (to: Tone, words = said, first = false) => {
    setTone(to); localStorage.setItem(TONE_KEY, to); setErr('')
    const have = to === 'said' ? words : versions[to]
    if (have != null && !first) { show(have, words, false); return }
    if (to === 'said') { show(words, words, first); return }
    setShaping(to)
    let out = words
    try {
      const r = await fetch('/api/tidy', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: words, mode: to, replyTo: replyRef.current }), signal: AbortSignal.timeout(25_000) })
      const b = await r.json().catch(() => ({}))
      if (r.ok && typeof b.text === 'string' && b.text.trim()) out = b.text.trim()
      else if (to !== 'tidy' || r.status !== 503) setErr("Couldn't reshape it just now, so here are your words as you said them.")
    } catch { setErr("Couldn't reach the tidy-up service, so here are your words as you said them.") }
    setShaping(null)
    setVersions(v => ({ ...v, [to]: out }))
    show(out, words, first)
  }

  const show = (out: string, words: string, first: boolean) => {
    setText(out); setEdited(false)
    if (first) {
      copy(out)
      const next = [{ at: Date.now(), said: words, text: out }, ...recent.filter(r => r.text !== out)].slice(0, 15)
      setRecent(next); localStorage.setItem(RECENT_KEY, JSON.stringify(next))
    }
  }

  const copy = async (t = text) => {
    try { await navigator.clipboard.writeText(t); setCopied(true); setTimeout(() => setCopied(false), 2200) } catch { setCopied(false) }
  }
  const share = async () => {
    const n = navigator as Navigator & { share?: (d: { text: string }) => Promise<void> }
    if (n.share) { try { await n.share({ text }) } catch {} } else copy()
  }
  const pasteReply = async () => {
    setShowReply(true)
    try { const t = await navigator.clipboard.readText(); if (t.trim()) setReplyTo(t.trim().slice(0, 3000)) } catch {}
  }

  // hold to talk, or tap to start and tap again to stop
  const down = (e: React.PointerEvent) => {
    e.preventDefault()
    try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId) } catch {}
    pressedAt.current = Date.now()
    if (phase === 'rec') { stop(); pressedAt.current = 0; return }
    setHeld(true); start()
  }
  const up = () => {
    setHeld(false)
    if (pressedAt.current && Date.now() - pressedAt.current > 450) stop()
    pressedAt.current = 0
  }

  const live = toParagraphs(segs)
  const busy = phase === 'starting' || phase === 'writing'
  const label = phase === 'rec' ? (held ? 'Let go to finish' : 'Tap to finish') : phase === 'starting' ? 'Opening the microphone…' : phase === 'writing' ? 'Writing it down…' : 'Hold to talk, or tap'

  return (
    <div className="say">
      {!said && (
        <h1 className="say-h">Say it. <em>I'll</em> <em>write</em> <em>it.</em></h1>
      )}

      <div className={'say-pad' + (phase === 'rec' ? ' on' : '') + (busy ? ' busy' : '') + (said ? ' small' : '')}>
        <button className="say-btn" aria-label={phase === 'rec' ? 'Finish' : 'Start talking'} disabled={busy}
          onPointerDown={down} onPointerUp={up} onPointerCancel={() => { if (held) up() }} onContextMenu={e => e.preventDefault()}
          style={{ '--lv': Math.min(1, level * 10) } as React.CSSProperties}>
          {phase === 'rec' ? <Stop width={34} height={34} /> : <Mic width={36} height={36} />}
        </button>
        <p className="say-lbl" aria-live="polite">{label}{phase === 'rec' ? ` · ${Math.floor(secs / 60)}:${String(Math.floor(secs % 60)).padStart(2, '0')}` : ''}</p>
      </div>

      {(phase === 'rec' || phase === 'writing') && live && <p className="say-live">{live}</p>}
      {err && <p className="say-err" role="alert">{err}</p>}

      {said && (
        <section className="say-out">
          <div className="say-tones" role="tablist" aria-label="How it should read">
            {TONES.map(([k, l]) => (
              <button key={k} role="tab" aria-selected={tone === k} className={'chip' + (tone === k ? ' on' : '')} onClick={() => shape(k)} disabled={!!shaping}>
                {shaping === k ? '…' : l}
              </button>
            ))}
          </div>
          <textarea className={'say-text' + (shaping ? ' dim' : '')} value={text} onChange={e => { setText(e.target.value); setEdited(true) }} rows={Math.min(12, Math.max(3, Math.ceil(text.length / 38)))} aria-label="Your message" />
          <div className="say-send">
            <a className="say-wa" href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener" onClick={() => copy()}>
              <WhatsApp /> WhatsApp
            </a>
            <button className="btn line" onClick={share}>Share…</button>
            <button className="btn line" onClick={() => copy()}><Copy width={17} height={17} /> {copied ? 'Copied' : 'Copy'}</button>
          </div>
          <p className="say-note">{copied && !edited ? 'Copied, ready to paste anywhere. ' : ''}Your words as you said them are under “As I said it”.</p>
        </section>
      )}

      <div className="say-reply">
        {!showReply
          ? <button className="say-link" onClick={pasteReply}>Replying to someone? Paste their message</button>
          : <label>
              <span>Replying to <i>(I'll shape your answer to fit it)</i></span>
              <textarea value={replyTo} onChange={e => setReplyTo(e.target.value)} rows={3} placeholder="Paste the message you're answering" />
              {said && replyTo && <button className="btn small line" onClick={() => { setVersions({ said }); shape(tone === 'said' ? 'tidy' : tone) }}>Fit my reply to it</button>}
            </label>}
      </div>

      {recent.length > 0 && phase !== 'rec' && (
        <section className="say-recent">
          <h2>Recent</h2>
          {recent.slice(0, 6).map(r => (
            <button key={r.at} className="say-item" onClick={() => { setSaid(r.said); setVersions({ said: r.said }); setText(r.text); setPhase('done'); scrollTo({ top: 0, behavior: 'smooth' }) }}>
              <span>{r.text}</span><i>{new Date(r.at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</i>
            </button>
          ))}
        </section>
      )}
    </div>
  )
}

function WhatsApp() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 20l1.2-3.6A8 8 0 1 1 8 19.1z" /><path d="M9 9.2c0 3 2.6 5.8 5.8 5.8l1-1.4-1.8-1-1 .8c-1-.4-2-1.4-2.4-2.4l.8-1-1-1.8z" />
    </svg>
  )
}
