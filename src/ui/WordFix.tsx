// Long-press (or right-click) a word on the page to hear it on its own and teach Listen how to say it.
// Saved fixes go into your pronunciations, so they apply everywhere that word appears.

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { kokoro } from '../engine/engines.ts'
import { speakProse } from '../lib/normalize.ts'
import type { Settings } from '../lib/store.ts'
import { Close, Pause, Play } from './icons.tsx'

export type WordTarget = { word: string; sentence: number; rect: DOMRect }

/** "Mensah," → "Mensah"; "(NASA)" → "NASA" */
export const bareWord = (w: string) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
/** The key a fix is saved under: acronyms keep their capitals, other words match in any case. */
const keyOf = (w: string) => (/^\p{Lu}{2,}$/u.test(w) ? w : w.toLowerCase())

export function WordFix(p: {
  target: WordTarget
  voice: string
  rate: number
  dict: Settings['dict']
  onSave: (dict: Settings['dict']) => void
  onPlayFrom: (i: number) => void
  onClose: () => void
}) {
  const word = bareWord(p.target.word)
  const key = keyOf(word)
  const existing = p.dict.find(e => e.from.trim().toLowerCase() === key.toLowerCase())
  const now = existing?.to ?? speakProse(word).replace(/[.]$/, '')
  const [said, setSaid] = useState(now)
  const [state, setState] = useState<'' | 'making' | 'playing'>('')
  const [err, setErr] = useState('')
  const box = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const audio = useRef<HTMLAudioElement | null>(null)
  const [pos, setPos] = useState<{ left: number; top: number; above: boolean }>({ left: 0, top: 0, above: false })

  // sit just under the word (or above it near the bottom of the screen), inside the window
  useLayoutEffect(() => {
    const r = p.target.rect
    const w = Math.min(340, innerWidth - 24)
    const h = box.current?.offsetHeight ?? 220
    const above = r.bottom + h + 16 > innerHeight - 110 && r.top - h - 16 > 60
    setPos({ left: Math.max(12, Math.min(innerWidth - w - 12, r.left + r.width / 2 - w / 2)), top: above ? r.top - h - 10 : r.bottom + 10, above })
  }, [p.target])

  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') p.onClose() }
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) p.onClose() }
    const scroll = () => p.onClose()
    addEventListener('keydown', esc)
    // wait a moment so the long-press that opened us doesn't also close us
    const t = setTimeout(() => { addEventListener('pointerdown', away); addEventListener('scroll', scroll, { passive: true }) }, 350)
    return () => { clearTimeout(t); removeEventListener('keydown', esc); removeEventListener('pointerdown', away); removeEventListener('scroll', scroll); audio.current?.pause() }
  }, [])

  const hear = async () => {
    if (state === 'playing') { audio.current?.pause(); setState(''); return }
    const text = said.trim() || word
    setErr('')
    setState('making')
    try {
      const c = await kokoro.clip(speakProse(text), p.voice, -3)
      const a = (audio.current ??= new Audio())
      a.src = URL.createObjectURL(c.mp3)
      a.playbackRate = p.rate
      ;(a as any).preservesPitch = true
      a.onended = () => setState('')
      await a.play()
      setState('playing')
    } catch (e) {
      setState('')
      setErr('The voice isn’t answering right now. Your fix can still be saved.')
    }
  }

  const save = () => {
    const to = said.trim()
    const rest = p.dict.filter(e => e.from.trim().toLowerCase() !== key.toLowerCase())
    p.onSave(to && to !== speakProse(word).replace(/[.]$/, '') ? [{ from: key, to }, ...rest] : rest)
    p.onClose()
  }
  const remove = () => { p.onSave(p.dict.filter(e => e !== existing)); p.onClose() }

  return (
    <div ref={box} className={'wordfix' + (pos.above ? ' above' : '')} role="dialog" aria-label={`How to say ${word}`}
      style={{ left: pos.left, top: pos.top, width: Math.min(340, innerWidth - 24) }}>
      <div className="wf-head">
        <b>{word}</b>
        <button className="ib" style={{ width: 30, height: 30 }} onClick={p.onClose} aria-label="Close"><Close width={16} height={16} /></button>
      </div>
      <label className="wf-label" htmlFor="wf-said">Say it as</label>
      <div className="wf-row">
        <input id="wf-said" ref={input} value={said} onChange={e => setSaid(e.target.value)} autoComplete="off" spellCheck={false}
          onKeyDown={e => { if (e.key === 'Enter') save() }} />
        <button className={'pv' + (state === 'playing' ? ' on' : '')} onClick={hear} aria-label={state === 'playing' ? 'Stop' : 'Hear it'}>
          {state === 'making' ? <span className="spin" /> : state === 'playing' ? <Pause width={16} height={16} /> : <Play width={16} height={16} />}
        </button>
      </div>
      <p className="wf-hint">{err || 'Write it the way it sounds, like “Men-sah” or “Kwah-meh”, then tap ▶ to check.'}</p>
      <div className="wf-acts">
        <button className="btn ghost small" onClick={() => { p.onPlayFrom(p.target.sentence); p.onClose() }}>Read from here</button>
        <span className="sp" />
        {existing && <button className="btn ghost small" onClick={remove}>Undo fix</button>}
        <button className="btn solid small" onClick={save}>Save</button>
      </div>
    </div>
  )
}
