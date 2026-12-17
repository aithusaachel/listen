import { useEffect, useRef, useState } from 'react'
import { KOKORO_VOICES, kokoro, type LoadState } from '../engine/engines.ts'
import { audio as audioCache, type Settings as S } from '../lib/store.ts'
import { speakProse } from '../lib/normalize.ts'
import { Close, Pause, Play, Plus, Trash } from './icons.tsx'

const PREVIEW = "Here's how I'll sound reading to you. On Thu 14 Nov, at 3:15 pm, she finally opened the letter — and read it twice."

export function Settings(p: { s: S; load: LoadState; sample?: string; onChange: (s: Partial<S>) => void; onClose: () => void }) {
  const [playing, setPlaying] = useState('')
  const [preparing, setPreparing] = useState('')
  const el = useRef(new Audio())
  useEffect(() => {
    const a = el.current
    const end = () => setPlaying('')
    a.addEventListener('ended', end)
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') p.onClose() }
    addEventListener('keydown', esc)
    return () => { a.removeEventListener('ended', end); a.pause(); removeEventListener('keydown', esc) }
  }, [])

  const stop = () => { el.current.pause(); setPlaying('') }
  const preview = async (id: string) => {
    if (playing === id) return stop()
    stop()
    const text = speakProse(PREVIEW)
    setPreparing(id)
    try {
      const c = await kokoro.clip(text, id, -2)
      setPreparing('')
      el.current.src = URL.createObjectURL(c.mp3)
      el.current.playbackRate = p.s.rate
      ;(el.current as any).preservesPitch = true
      await el.current.play()
      setPlaying(id)
    } catch { setPreparing('') }
  }

  const dict = p.s.dict
  const setDict = (d: S['dict']) => p.onChange({ dict: d })

  return (
    <>
      <div className="scrim" onClick={p.onClose} />
      <aside className="sheet" role="dialog" aria-label="Settings">
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}><button className="ib" onClick={p.onClose} aria-label="Close settings"><Close /></button></div>
        <h2>Voice &amp; reading</h2>

        <h4>Voices</h4>
        <p className="note">
          {p.load.s === 'ready' ? `Ready · running on ${p.load.device === 'gpu' ? 'your voice server’s graphics card' : 'your voice server'}. Tap ▶ to hear a voice.`
            : p.load.s === 'waking' ? 'Waking your voice server up. It naps when idle, so this takes a minute or so.'
            : p.load.s === 'failed' ? `The voice isn't answering: ${p.load.reason}` : 'Tap ▶ to hear a voice, then tap a name to choose it.'}
        </p>
        <div className="voices">
          {KOKORO_VOICES.map(v => (
            <div key={v.id} className={'voice' + (p.s.voice === v.id ? ' sel' : '')}>
              <button className="nm" onClick={() => p.onChange({ voice: v.id })} aria-pressed={p.s.voice === v.id}>
                <b>{v.name}</b>{v.best && <span className="tag">Best</span>}<span className="tag">{v.accent}</span>
                <span>{v.note}</span>
              </button>
              <button className={'pv' + (playing === v.id ? ' on' : '')} onClick={() => preview(v.id)} aria-label={'Hear ' + v.name}>
                {preparing === v.id ? <span className="spin" /> : playing === v.id ? <Pause width={16} height={16} /> : <Play width={16} height={16} />}
              </button>
            </div>
          ))}
        </div>

        <BlindTest sample={p.sample} rate={p.s.rate} current={p.s.voice} onPick={v => p.onChange({ voice: v })} />

        <h4>Look</h4>
        <div className="seg" style={{ gridTemplateColumns: '1fr 1fr 1fr' }}>
          {(['auto', 'light', 'dark'] as const).map(t => (
            <button key={t} aria-pressed={p.s.theme === t} onClick={() => p.onChange({ theme: t })} style={{ padding: '12px' }}>
              <b>{t === 'auto' ? 'Match device' : t === 'light' ? 'Paper' : 'Ink'}</b>
            </button>
          ))}
        </div>
        <div className="range" style={{ marginTop: 14 }}>
          <span style={{ fontSize: 14 }}>A</span>
          <input type="range" min={0.85} max={1.35} step={0.05} value={p.s.textSize} onChange={e => p.onChange({ textSize: +e.target.value })} aria-label="Text size" />
          <span style={{ fontSize: 22, fontFamily: 'var(--display)' }}>A</span>
        </div>

        <h4>Pronunciations</h4>
        <p className="note">When a word comes out wrong, write how it should sound. It applies wherever that word stands on its own.</p>
        <div className="dict">
          {dict.map((e, k) => (
            <div className="r" key={k}>
              <input value={e.from} placeholder="Written" aria-label="Written as" onChange={ev => setDict(dict.map((x, j) => j === k ? { ...x, from: ev.target.value } : x))} />
              <span className="to">→</span>
              <input value={e.to} placeholder="Said as" aria-label="Said as" onChange={ev => setDict(dict.map((x, j) => j === k ? { ...x, to: ev.target.value } : x))} />
              <button className="ib" onClick={() => setDict(dict.filter((_, j) => j !== k))} aria-label="Remove"><Trash width={17} height={17} /></button>
            </div>
          ))}
          <button className="btn line small" style={{ justifySelf: 'start', marginTop: 4 }} onClick={() => setDict([...dict, { from: '', to: '' }])}><Plus width={17} height={17} /> Add a word</button>
        </div>

        <h4>Stored audio</h4>
        <p className="note">Sentences I've already spoken are kept so replaying them is instant and works offline.</p>
        <button className="btn line small" onClick={() => audioCache.clear().then(() => alertLater('Cleared.'))}>Clear stored audio</button>
      </aside>
    </>
  )
}

function alertLater(_m: string) { /* shown by the button state change; no blocking dialogs */ }

/* ---------------- blind test ---------------- */

const CONTENDERS = ['af_heart', 'af_bella', 'bf_emma', 'af_nicole']
const shuffle = <T,>(a: T[]) => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]] } return b }

/** Hear the same sentence in four voices without their names, pick by ear, then see who it was. */
function BlindTest(p: { sample?: string; rate: number; current: string; onPick: (id: string) => void }) {
  const [order, setOrder] = useState<string[] | null>(null)
  const [ready, setReady] = useState<Record<string, string>>({})
  const [playing, setPlaying] = useState(-1)
  const [chosen, setChosen] = useState(-1)
  const [err, setErr] = useState('')
  const el = useRef(new Audio())
  const text = speakProse(p.sample?.trim() || "It was past midnight when she finally heard the gate. Outside, the rain had thinned to a mist, and she smiled.")

  useEffect(() => () => { el.current.pause() }, [])

  const start = async () => {
    const o = shuffle(CONTENDERS)
    setOrder(o); setChosen(-1); setReady({}); setErr('')
    // make all four at once; the server batches by voice, so they arrive close together
    await Promise.all(o.map(async v => {
      try { const c = await kokoro.clip(text, v, -2); setReady(r => ({ ...r, [v]: URL.createObjectURL(c.mp3) })) }
      catch { setErr('The voice server isn’t answering. It may be waking up; try again in a minute.') }
    }))
  }
  const play = async (k: number) => {
    const a = el.current
    if (playing === k) { a.pause(); setPlaying(-1); return }
    const url = order && ready[order[k]]
    if (!url) return
    a.src = url; a.playbackRate = p.rate; (a as any).preservesPitch = true
    a.onended = () => setPlaying(-1)
    await a.play().catch(() => {}); setPlaying(k)
  }
  const name = (id: string) => KOKORO_VOICES.find(v => v.id === id)?.name ?? id

  return (
    <div className="blind">
      <h4>Blind test</h4>
      {!order ? (
        <>
          <p className="note">Not sure which voice suits you? Hear the same {p.sample ? 'sentence from your document' : 'sentence'} in four voices, without their names, and pick the one you’d listen to for an hour.</p>
          <button className="btn line small" onClick={start}>Start the blind test</button>
        </>
      ) : (
        <>
          <p className="note">{chosen < 0 ? 'Play each one, then choose your favourite.' : `You picked ${name(order[chosen])}. It’s now your voice.`}</p>
          <div className="blind-grid">
            {order.map((v, k) => (
              <div key={v} className={'blind-c' + (chosen === k ? ' sel' : '')}>
                <button className={'pv' + (playing === k ? ' on' : '')} onClick={() => play(k)} disabled={!ready[v]} aria-label={'Play voice ' + 'ABCD'[k]}>
                  {!ready[v] ? (err ? <Play width={16} height={16} /> : <span className="spin" />) : playing === k ? <Pause width={16} height={16} /> : <Play width={16} height={16} />}
                </button>
                <b>{chosen >= 0 ? name(v) : 'Voice ' + 'ABCD'[k]}</b>
                {chosen < 0 && <button className="btn ghost small" disabled={!ready[v]} onClick={() => { setChosen(k); p.onPick(v); el.current.pause(); setPlaying(-1) }}>Choose</button>}
              </div>
            ))}
          </div>
          {err && <><p className="note">{err}</p><button className="btn line small" onClick={start}>Try again</button></>}
          {chosen >= 0 && <button className="btn ghost small" onClick={start}>Again, shuffled</button>}
        </>
      )}
    </div>
  )
}
