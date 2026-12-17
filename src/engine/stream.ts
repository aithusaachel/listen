// Plays a document as ONE continuous audio stream (Media Source Extensions), adding each sentence to the end
// of the stream as soon as it's ready. Nothing is ever swapped, so the phone sees a single long track that
// never stops, which is what lets Android keep reading with the screen off or while you're in another app.
// Where streaming isn't supported (older iPhones), App falls back to Player in player.ts.

import type { Sentence } from '../lib/structure.ts'
import { kokoro } from './engines.ts'
import { EXPORT_PRIO, estimateTimes, sentenceAt, showPosition, wordTimes, type PlayerState } from './player.ts'

// iPhones (iOS 17.1 and later) have ManagedMediaSource instead of MediaSource; it works the same way for us.
const MSClass = (): typeof MediaSource | undefined => (globalThis as any).MediaSource ?? (globalThis as any).ManagedMediaSource
const managed = () => !(globalThis as any).MediaSource && !!(globalThis as any).ManagedMediaSource
export const canStream = () => { const M = MSClass(); return !!M && M.isTypeSupported('audio/mpeg') }

/** sentences added to the stream ahead of the one playing */
const KEEP = 12
/** sentences being made on the voice server ahead of the one playing */
const PREP = 30

type Seg = { i: number; start: number; speech: number; end: number; timed: number[] | null; n: number; dur: number }

export class StreamPlayer extends EventTarget {
  sentences: Sentence[] = []
  st: PlayerState = { i: 0, word: -1, playing: false, waiting: false, rate: 1 }
  voice = 'af_heart'
  title = 'Listen'
  private el = new Audio()
  private ms: MediaSource | null = null
  private sb: SourceBuffer | null = null
  private url = ''
  private session = 0
  private segs: Seg[] = []
  private nextIn = 0
  private feeding = false
  private raf = 0
  private swapAt = 0
  private finished = false
  private est = { starts: [] as number[], total: 0 }

  constructor() {
    super()
    // ManagedMediaSource only plays when AirPlay is off for the element (or given another source)
    if (managed()) (this.el as any).disableRemotePlayback = true
    this.el.preload = 'auto'
    this.el.setAttribute('playsinline', '')
    ;(this.el as any).preservesPitch = true
    ;(this.el as any).webkitPreservesPitch = true
    this.el.addEventListener('timeupdate', () => this.track())
    this.el.addEventListener('waiting', () => { if (this.st.playing) this.set({ waiting: true }) })
    this.el.addEventListener('playing', () => {
      this.set({ waiting: false })
      if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing'
      this.loop()
    })
    this.el.addEventListener('ended', () => {
      if (!this.st.playing) return
      this.finished = true
      this.set({ playing: false, waiting: false, word: -1 })
      if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused'
      this.emit('finished')
    })
    // the phone paused us (a call, headphones unplugged, another app's audio): show it as paused
    this.el.addEventListener('pause', () => {
      if (!this.st.playing || this.el.ended || performance.now() - this.swapAt < 600) return
      cancelAnimationFrame(this.raf)
      this.set({ playing: false, waiting: false })
      this.emit('position', this.st.i)
      if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused'
    })
    this.el.addEventListener('error', () => { if (this.st.playing && this.ms) this.emit('error', 'Playback stopped unexpectedly.') })
    this.setupMediaSession()
  }

  private emit(type: string, detail?: unknown) { this.dispatchEvent(new CustomEvent(type, { detail })) }
  private set(p: Partial<PlayerState>) { this.st = { ...this.st, ...p }; this.emit('state') }

  get current() { return this.sentences[this.st.i] }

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

  toggle() { this.st.playing ? this.pause() : this.play() }

  /** With no argument: carry on from where you paused. With a sentence: start there. */
  play(from?: number) {
    const n = this.sentences.length
    if (!n) return
    if (from !== undefined && from >= n) from = 0
    // after the last sentence, play starts again from the top
    if (from === undefined && this.finished) from = 0
    this.finished = false
    const at = from ?? this.st.i
    const g = this.segAt(at)
    this.set({ playing: true })
    if (this.ms && g && this.has(g.start) && !this.el.ended) {
      if (from !== undefined) { this.el.currentTime = g.start + 0.001; this.set({ i: at, word: 0 }) }
      this.el.play().catch(e => this.playFailed(e))
      return
    }
    this.open(at)
  }

  pause() {
    cancelAnimationFrame(this.raf)
    this.set({ playing: false, waiting: false })
    this.el.pause()
    this.emit('position', this.st.i)
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused'
  }

  stop() { this.pause(); this.teardown(); this.set({ word: -1 }) }

  seek(i: number) {
    i = Math.max(0, Math.min(this.sentences.length - 1, i))
    const g = this.segAt(i)
    if (this.ms && g && this.has(g.start)) {
      this.el.currentTime = g.start + 0.001
      this.set({ i, word: 0 })
      this.emit('position', i)
      this.updateMeta()
      this.feed()
      return
    }
    if (this.st.playing) { this.open(i); return }
    this.teardown()
    this.set({ i, word: -1 })
    this.emit('position', i)
  }
  next() { this.seek(this.st.i + 1) }
  prev() {
    // like a music player: back to the start of this sentence first, then to the one before
    const g = this.segAt(this.st.i)
    if (this.st.playing && g && this.el.currentTime - g.start > 1.2) this.seek(this.st.i)
    else this.seek(this.st.i - 1)
  }

  setRate(r: number) {
    this.set({ rate: r })
    this.el.playbackRate = r
    this.el.defaultPlaybackRate = r
  }

  setVoice(id: string) {
    if (id === this.voice && !this.ms) { this.voice = id; return }
    this.voice = id
    if (!this.ms) return
    const was = this.st.playing
    this.teardown()
    if (was) this.open(this.st.i)
  }

  /** Seconds left at the current speed, roughly. */
  remaining(): number {
    let chars = 0, pauses = 0
    for (let k = this.st.i; k < this.sentences.length; k++) { chars += this.sentences[k].text.length; pauses += this.sentences[k].pause }
    return (chars / 13.5 + pauses / 1000) / this.st.rate
  }

  /* ---------------- the stream ---------------- */

  private open(from: number) {
    this.teardown()
    const s = this.session
    this.nextIn = from
    this.set({ i: from, word: 0, playing: true, waiting: true })
    this.emit('position', from)
    this.updateMeta()
    kokoro.cancel(p => p < 0 || p >= EXPORT_PRIO)
    kokoro.clip(this.sentences[from].spoken, this.voice, 0).catch(() => {})
    this.prefetch(from)
    const ms = new (MSClass()!)()
    this.ms = ms
    this.url = URL.createObjectURL(ms)
    ms.addEventListener('sourceopen', () => {
      if (s !== this.session) return
      const sb = ms.addSourceBuffer('audio/mpeg')
      sb.mode = 'sequence' // each sentence goes straight after the last, with no gaps
      this.sb = sb
      this.feed()
    }, { once: true })
    this.swapAt = performance.now()
    this.el.src = this.url
    this.el.playbackRate = this.st.rate
    // called inside your tap, so the phone lets us play; it starts as soon as the first sentence arrives
    this.el.play().catch(e => { if (s === this.session) this.playFailed(e) })
  }

  private teardown() {
    this.session++
    this.feeding = false
    this.segs = []
    cancelAnimationFrame(this.raf)
    if (this.ms) {
      this.swapAt = performance.now()
      this.el.removeAttribute('src')
      this.el.load()
      URL.revokeObjectURL(this.url)
      this.ms = null
      this.sb = null
    }
  }

  private async feed() {
    if (this.feeding || !this.sb) return
    this.feeding = true
    const s = this.session
    try {
      while (s === this.session && this.sb && this.nextIn < this.sentences.length && this.nextIn - this.st.i < KEEP) {
        const i = this.nextIn
        const sen = this.sentences[i]
        const [clip, sil] = await Promise.all([
          kokoro.clip(sen.spoken, this.voice, Math.max(0, i - this.st.i)),
          sen.pause > 30 ? kokoro.silence(Math.round(sen.pause)) : null,
        ])
        if (s !== this.session) return
        await this.dropOld(s)
        const start = this.end()
        await this.append(await clip.mp3.arrayBuffer(), s)
        const speech = this.end()
        // the pause after the sentence is part of the stream, so it needs no timer (phones freeze timers when the screen is off)
        if (sil) await this.append(await sil.mp3.arrayBuffer(), s)
        if (s !== this.session) return
        this.segs.push({ i, start, speech, end: this.end(), timed: wordTimes(clip, sen.words.length), n: sen.words.length, dur: clip.duration })
        this.nextIn = i + 1
      }
      if (s === this.session && this.ms?.readyState === 'open' && this.nextIn >= this.sentences.length && !this.sb?.updating) this.ms.endOfStream()
    } catch (e) {
      if (s !== this.session) return
      const m = String((e as Error)?.message ?? e)
      if (m === 'cancelled') return
      this.emit('engine-failed', m)
    } finally {
      if (s === this.session) this.feeding = false
    }
  }

  private append(buf: ArrayBuffer, s: number) {
    return new Promise<void>((res, rej) => {
      const sb = this.sb
      if (!sb || s !== this.session) return res()
      const off = () => { sb.removeEventListener('updateend', ok); sb.removeEventListener('error', bad); sb.removeEventListener('abort', ok) }
      const ok = () => { off(); res() }
      const bad = () => { off(); rej(new Error('the audio stream broke')) }
      sb.addEventListener('updateend', ok); sb.addEventListener('error', bad); sb.addEventListener('abort', ok)
      try { sb.appendBuffer(buf) } catch (e) { off(); s === this.session ? rej(e) : res() }
    })
  }

  /** Forget audio more than a minute behind you, so a long listen never fills the phone's memory. */
  private async dropOld(s: number) {
    const sb = this.sb
    if (!sb || !sb.buffered.length) return
    const cut = this.el.currentTime - 60
    if (cut - sb.buffered.start(0) < 30) return
    await new Promise<void>(res => {
      const ok = () => { sb.removeEventListener('updateend', ok); res() }
      sb.addEventListener('updateend', ok)
      try { sb.remove(0, cut) } catch { ok() }
    })
    if (s === this.session) this.segs = this.segs.filter(g => g.end > cut)
  }

  private end() { const b = this.sb?.buffered; return b && b.length ? b.end(b.length - 1) : 0 }
  private has(t: number) {
    const b = this.sb?.buffered
    if (!b) return false
    for (let k = 0; k < b.length; k++) if (t >= b.start(k) - 0.05 && t < b.end(k)) return true
    return false
  }
  private segAt(i: number) { return this.segs.find(g => g.i === i) }

  private playFailed(e: unknown) {
    if ((e as DOMException)?.name === 'AbortError') return
    this.pause()
  }

  private prefetch(i: number) {
    for (let k = 1; k <= PREP && i + k < this.sentences.length; k++) kokoro.clip(this.sentences[i + k].spoken, this.voice, k).catch(() => {})
  }

  /* ---------------- where are we ---------------- */

  private loop() {
    cancelAnimationFrame(this.raf)
    const f = () => { if (!this.st.playing) return; this.track(); this.raf = requestAnimationFrame(f) }
    this.raf = requestAnimationFrame(f)
  }

  private track() {
    if (!this.segs.length) return
    const t = this.el.currentTime
    const last = this.segs[this.segs.length - 1]
    const g = this.segs.find(x => t >= x.start - 0.02 && t < x.end) ?? (t >= last.end ? last : null)
    if (!g) return
    if (g.i !== this.st.i) {
      this.set({ i: g.i, word: 0 })
      this.emit('position', g.i)
      this.updateMeta()
      this.prefetch(g.i)
    }
    this.feed()
    let w: number
    if (t >= g.speech) w = g.n
    else {
      const tt = t - g.start
      if (g.timed) { w = g.timed.findIndex(e => e > tt); if (w < 0) w = g.n - 1 }
      else {
        const p = Math.max(0, Math.min(1, (tt - 0.03) / Math.max(0.1, g.dur - 0.06)))
        w = this.sentences[g.i].ends.findIndex(e => e > p + 0.001)
        if (w < 0) w = g.n - 1
      }
    }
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
}
