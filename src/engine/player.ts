// Plays a document sentence by sentence and reports which word is being said.

import type { Sentence } from '../lib/structure.ts'
import { kokoro } from './engines.ts'
import type { Clip } from '../lib/store.ts'

export type PlayerState = {
  i: number
  word: number
  playing: boolean
  /** waiting for the next sentence's audio */
  waiting: boolean
  rate: number
}

// Sentences made ahead of the one playing. Generous, so a phone with its screen off (where the page gets
// little time to fetch) still has a few minutes of speech in hand.
const AHEAD = 30
export const EXPORT_PRIO = 1000

export class Player extends EventTarget {
  sentences: Sentence[] = []
  st: PlayerState = { i: 0, word: -1, playing: false, waiting: false, rate: 1 }
  voice = 'af_heart'
  title = 'Listen'
  private el = new Audio()
  private url = ''
  private token = 0
  private raf = 0
  private gap = 0
  /** true while we're swapping one sentence's audio for the next, so the 'pause' that causes isn't taken as the phone pausing us */
  private switching = false
  /** true while a looping silence holds the phone's audio session open as the next sentence loads */
  private holding = false
  private est = { starts: [] as number[], total: 0 }

  constructor() {
    super()
    this.el.preload = 'auto'
    this.el.setAttribute('playsinline', '')
    ;(this.el as any).preservesPitch = true
    ;(this.el as any).webkitPreservesPitch = true
    this.el.addEventListener('ended', () => this.ended())
    this.el.addEventListener('error', () => { if (this.st.playing && this.el.src && !this.holding) this.emit('error', 'This sentence could not be played.') })
    // the phone paused us (a call, headphones unplugged, another app's audio): show it as paused
    this.el.addEventListener('pause', () => {
      if (this.switching || this.el.ended || !this.st.playing) return
      this.token++
      cancelAnimationFrame(this.raf)
      this.set({ playing: false, waiting: false })
      this.emit('position', this.st.i)
      if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused'
    })
    this.setupMediaSession()
  }

  private emit(type: string, detail?: unknown) { this.dispatchEvent(new CustomEvent(type, { detail })) }
  private set(p: Partial<PlayerState>) { this.st = { ...this.st, ...p }; this.emit('state') }

  load(sentences: Sentence[], at = 0, title = 'Listen') {
    this.stop()
    this.sentences = sentences
    this.est = estimateTimes(sentences)
    this.title = title
    this.set({ i: Math.min(Math.max(0, at), Math.max(0, sentences.length - 1)), word: -1 })
    this.updateMeta()
    // get the opening sentences ready while you're still looking at the page, so play starts at once
    if (sentences.length) { kokoro.clip(sentences[this.st.i].spoken, this.voice, 0).catch(() => {}); this.prefetch(this.st.i) }
  }

  get current() { return this.sentences[this.st.i] }

  toggle() { this.st.playing ? this.pause() : this.play() }

  play(from = this.st.i) {
    if (!this.sentences.length) return
    if (from >= this.sentences.length) from = 0
    // unlock audio on phones within the tap
    if (!this.el.src) { this.el.src = SILENT; this.el.play().catch(() => {}) }
    this.set({ playing: true })
    this.start(from)
  }

  pause() {
    this.token++
    clearTimeout(this.gap)
    cancelAnimationFrame(this.raf)
    this.holding = false
    this.el.loop = false
    this.el.pause()
    this.set({ playing: false, waiting: false })
    this.emit('position', this.st.i)
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused'
  }

  stop() { this.pause(); this.el.removeAttribute('src'); this.set({ word: -1 }) }

  seek(i: number) {
    i = Math.max(0, Math.min(this.sentences.length - 1, i))
    if (this.st.playing) this.start(i)
    else { this.set({ i, word: -1 }); this.emit('position', i) }
  }
  next() { this.seek(this.st.i + 1) }
  prev() {
    // like a music player: back to the start of this sentence first, then to the one before
    if (this.st.playing && this.el.currentTime > 1.2) this.seek(this.st.i)
    else this.seek(this.st.i - 1)
  }

  setRate(r: number) {
    this.set({ rate: r })
    this.el.playbackRate = r
  }

  setVoice(id: string) {
    this.voice = id
    if (this.st.playing) this.start(this.st.i)
  }

  /* ---------------- core loop ---------------- */

  private async start(i: number) {
    const t = ++this.token
    clearTimeout(this.gap)
    cancelAnimationFrame(this.raf)
    // stop what's playing now (a jump mid-sentence), without that counting as the phone pausing us
    this.switching = true
    this.holding = false
    this.el.loop = false
    if (!this.el.paused) this.el.pause()
    if (i >= this.sentences.length) {
      this.switching = false
      this.set({ playing: false, word: -1 })
      if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused'
      this.emit('finished')
      return
    }
    this.set({ i, word: 0 })
    this.emit('position', i)
    this.updateMeta()
    const s = this.sentences[i]

    // drop prefetches we've jumped away from, ask for this sentence first
    kokoro.cancel(p => p < 0 || p >= EXPORT_PRIO)
    let ready = false
    const clipP = kokoro.clip(s.spoken, this.voice, 0)
    // the pause after the sentence is part of its audio, not a timer: phones freeze timers when the screen
    // is off, but they keep playing audio, so this is what lets reading carry on in your pocket
    const silP = s.pause > 30 ? kokoro.silence(Math.round(s.pause)) : null
    this.prefetch(i)
    const waitTimer = setTimeout(() => {
      if (ready || t !== this.token) return
      this.set({ waiting: true })
      this.hold()
    }, 120)
    let clip, sil
    try { [clip, sil] = await Promise.all([clipP, silP]) }
    catch (e) {
      clearTimeout(waitTimer)
      if (t !== this.token) return
      this.switching = false
      if (String((e as Error).message) === 'cancelled') return
      this.release()
      this.emit('engine-failed', String((e as Error).message))
      return
    }
    ready = true
    clearTimeout(waitTimer)
    if (t !== this.token) return
    this.set({ waiting: false })
    const prev = this.url
    this.url = URL.createObjectURL(sil ? new Blob([clip.mp3, sil.mp3], { type: 'audio/mpeg' }) : clip.mp3)
    this.switching = true
    this.holding = false
    this.el.loop = false
    this.el.src = this.url
    this.el.playbackRate = this.st.rate
    try { await this.el.play() } catch { this.switching = false; if (t === this.token) this.pause(); return }
    this.switching = false
    if (prev) URL.revokeObjectURL(prev)
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing'
    const timed = wordTimes(clip, s.words.length)
    const dur = clip.duration
    const tick = () => {
      if (t !== this.token) return
      const tt = this.el.currentTime
      if (timed) {
        let w = timed.findIndex(end => end > tt)
        if (w < 0) w = s.words.length - 1
        if (w !== this.st.word) this.set({ word: w })
      } else this.word(s, Math.max(0, Math.min(1, (tt - 0.03) / Math.max(0.1, dur - 0.06))))
      this.raf = requestAnimationFrame(tick)
    }
    this.raf = requestAnimationFrame(tick)
  }

  private prefetch(i: number) {
    for (let k = 1; k <= AHEAD && i + k < this.sentences.length; k++) kokoro.clip(this.sentences[i + k].spoken, this.voice, k).catch(() => {})
  }

  private ended() {
    if (!this.st.playing || this.holding) return
    cancelAnimationFrame(this.raf)
    const s = this.sentences[this.st.i]
    this.set({ word: s.words.length })
    // straight on: the pause is already in the audio we just finished
    this.start(this.st.i + 1)
  }

  /** Loop a little silence so the phone keeps our audio session (and lock-screen controls) while the next
   * sentence is still being made. Without it, a phone with the screen off may not let us start again. */
  private async hold() {
    if (this.holding) return
    const t = this.token
    const sil = await kokoro.silence(1000)
    if (t !== this.token || !this.st.playing) return
    this.holding = true
    this.switching = true
    const prev = this.url
    this.url = URL.createObjectURL(sil.mp3)
    this.el.loop = true
    this.el.src = this.url
    try { await this.el.play() } catch { /* we'll try again when the sentence is ready */ }
    this.switching = false
    if (prev) URL.revokeObjectURL(prev)
  }
  private release() {
    if (!this.holding) return
    this.holding = false
    this.switching = true
    this.el.loop = false
    this.el.pause()
    this.switching = false
  }

  private word(s: Sentence, p: number) {
    let w = s.ends.findIndex(e => e > p + 0.001)
    if (w < 0) w = s.words.length - 1
    if (w !== this.st.word) this.set({ word: w })
  }

  /* ---------------- lock screen and headphone buttons ---------------- */
  private setupMediaSession() {
    if (!('mediaSession' in navigator)) return
    const ms = navigator.mediaSession
    const on = (a: MediaSessionAction, f: (d: MediaSessionActionDetails) => void) => { try { ms.setActionHandler(a, f) } catch { /* not supported here */ } }
    on('play', () => this.play())
    on('pause', () => this.pause())
    on('stop', () => this.pause())
    on('nexttrack', () => this.next())
    on('previoustrack', () => this.prev())
    // the lock screen's ±10 s buttons move a sentence, which is what you actually want when listening
    on('seekforward', () => this.next())
    on('seekbackward', () => this.seek(this.st.i - 1))
    on('seekto', d => { if (d.seekTime != null) this.seek(sentenceAt(this.est.starts, d.seekTime)) })
  }
  private metaKey = ''
  private updateMeta() {
    if (!('mediaSession' in navigator) || !this.sentences.length) return
    showPosition(this.est, this.st.i, this.st.rate)
    const n = this.sentences.length
    const part = `${Math.min(n, this.st.i + 1)} of ${n}`
    if (this.metaKey === this.title + part) return
    this.metaKey = this.title + part
    navigator.mediaSession.metadata = new MediaMetadata({
      title: this.title,
      artist: 'Listen · sentence ' + part,
      artwork: [192, 512].map(s => ({ src: `/icons/icon-${s}.png`, sizes: `${s}x${s}`, type: 'image/png' })),
    })
  }

  /** Seconds left at the current speed, roughly. */
  remaining(): number {
    let chars = 0, pauses = 0
    for (let k = this.st.i; k < this.sentences.length; k++) { chars += this.sentences[k].text.length; pauses += this.sentences[k].pause }
    return (chars / 13.5 + pauses / 1000) / this.st.rate
  }
}

/** Rough start time (seconds at 1×) of every sentence, and the total, for the lock screen's progress bar. */
export function estimateTimes(sentences: Sentence[]): { starts: number[]; total: number } {
  const starts: number[] = []
  let t = 0
  for (const s of sentences) { starts.push(t); t += s.text.length / 13.5 + s.pause / 1000 }
  return { starts, total: t }
}

/** Which sentence a lock-screen scrub to `sec` lands on. */
export function sentenceAt(starts: number[], sec: number): number {
  let lo = 0, hi = starts.length - 1
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= sec) lo = mid; else hi = mid - 1 }
  return lo
}

/** Show progress on the lock screen and notification, in estimated seconds. */
export function showPosition(est: { starts: number[]; total: number }, i: number, rate: number) {
  if (!('mediaSession' in navigator) || !navigator.mediaSession.setPositionState || !est.total) return
  try { navigator.mediaSession.setPositionState({ duration: est.total, position: Math.min(est.total, est.starts[i] ?? 0), playbackRate: rate }) } catch { /* not supported */ }
}

/** End time of each displayed word, from the voice server's own timings. When the spoken words line up
 * one-to-one with the words on the page (ordinary prose) this is exact; otherwise they're spread in proportion. */
export function wordTimes(clip: Clip, n: number): number[] | null {
  const spoken = (clip.words || []).filter(w => /[\p{L}\p{N}]/u.test(w[0]))
  if (!spoken.length || !n) return null
  const ends: number[] = []
  for (let k = 0; k < n; k++) {
    const j = spoken.length === n ? k : Math.min(spoken.length - 1, Math.floor(((k + 1) * spoken.length) / n) - 1)
    ends.push(spoken[Math.max(0, j)][2])
  }
  ends[n - 1] = Infinity
  return ends
}

// 0.05 s of silence, used to unlock audio inside a tap on phones.
const SILENT = 'data:audio/mpeg;base64,SUQzBAAAAAAAI1RTU0UAAAAPAAADTGF2ZjU4LjI5LjEwMAAAAAAAAAAAAAAA//tQxAADB8AhSmxhIIEVCSiJrDCQBTcu3UrAIwUdkRgQbFAZC1CQEwTJ9mjRvBA4UOLD8nKVOWfh+UlK3z/177OXrfOdKl7pyn3Xf//WreyTRUoAWgBgkOAGbZHBgG1OF6zM82DWbZaUmMBptgQhGjsyYqc9ae9XFz280948NMBWInljyzsNRFLPWdnZGWrddDsjK1unuSrVN9jJsK8KuQtQCtMBjCEtImISdNKJOopIpBFpNSMbIHCSRpRR5iakjTiyzLhchUUBwCgyKiweBv/7UsQbg8isVNoMPMjAAAA0gAAABEVFGmgqK////9bP/6XCykxBTUUzLjEwMKqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq'
