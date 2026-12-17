import { useEffect, useRef, useState } from 'react'
import type { PlayerState } from '../engine/player.ts'
import type { LoadState } from '../engine/engines.ts'
import { Back, Fwd, Pause, Play } from './icons.tsx'

const PRESETS = [0.75, 1, 1.25, 1.5, 2, 2.5, 3]
export const fmtRate = (r: number) => (Number.isInteger(r) ? r.toFixed(0) : String(+r.toFixed(2))) + '×'
const fmtTime = (s: number) => {
  if (s < 60) return 'under a minute'
  const m = Math.round(s / 60)
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`
}

export function PlayerBar(p: {
  st: PlayerState
  total: number
  left: number
  label: string
  load: LoadState
  onToggle: () => void
  onPrev: () => void
  onNext: () => void
  onSeek: (i: number) => void
  onRate: (r: number) => void
  onVoice: () => void
  voiceName: string
}) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    addEventListener('pointerdown', close)
    return () => removeEventListener('pointerdown', close)
  }, [open])
  const frac = p.total > 1 ? p.st.i / (p.total - 1) : 0
  const waking = p.load.s === 'waking'
  return (
    <div className="player" ref={box} role="region" aria-label="Player">
      <div className="track" role="slider" aria-label="Position" aria-valuemin={1} aria-valuemax={p.total} aria-valuenow={p.st.i + 1}
        tabIndex={0} onKeyDown={e => { if (e.key === 'ArrowRight') p.onNext(); if (e.key === 'ArrowLeft') p.onPrev() }}
        onClick={e => { const r = e.currentTarget.getBoundingClientRect(); p.onSeek(Math.round(((e.clientX - r.left) / r.width) * (p.total - 1))) }}>
        <i style={{ width: frac * 100 + '%' }} />
      </div>
      {waking && (
        <div className="status">
          <span>Waking the voice up. It naps when it hasn't been used for a while, so this takes a minute or so.</span>
          <span className="bar"><i className="indeterminate" /></span>
        </div>
      )}
      <div className="row">
        <div className="where">
          <b>{p.label}</b>
          <span>{p.st.waiting && p.st.playing ? 'Preparing the next sentence…' : `${p.st.i + 1} of ${p.total} · ${fmtTime(p.left)} left`}</span>
        </div>
        <div className="left">
          <button className="chip" onClick={p.onVoice} aria-label="Voice settings">{p.voiceName}</button>
        </div>
        <button className="pb" onClick={p.onPrev} aria-label="Previous sentence" title="Previous sentence (←)"><Back /></button>
        <button className="pb big" onClick={p.onToggle} aria-label={p.st.playing ? 'Pause' : 'Play'} title="Play or pause (space)">{p.st.playing ? <Pause /> : <Play />}</button>
        <button className="pb" onClick={p.onNext} aria-label="Next sentence" title="Next sentence (→)"><Fwd /></button>
        <div className="right">
          <button className="chip hide-sm" onClick={p.onVoice} aria-label="Voice settings">{p.voiceName}</button>
          <button className="chip" aria-expanded={open} aria-label={'Speed ' + fmtRate(p.st.rate)} onClick={() => setOpen(!open)}>{fmtRate(p.st.rate)}</button>
        </div>
      </div>
      {open && (
        <div className="speeds">
          <div className="v">{fmtRate(p.st.rate)}</div>
          <input type="range" min={0.75} max={3} step={0.05} value={p.st.rate} aria-label="Speed" onChange={e => p.onRate(+e.target.value)} />
          <div className="presets">{PRESETS.map(r => <button key={r} className={Math.abs(r - p.st.rate) < 0.01 ? 'on' : ''} onClick={() => p.onRate(r)}>{fmtRate(r)}</button>)}</div>
        </div>
      )}
    </div>
  )
}
