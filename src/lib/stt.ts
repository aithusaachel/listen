// Speech to text. Audio becomes 16 kHz mono here in the browser, is cut at natural pauses into pieces of
// 30 seconds or less (the size Whisper reads at once), and the pieces go through /api/stt to Whisper
// large-v3-turbo on the Listen server. Text comes back in order, with times, as each piece is done.

import { flac } from './flac.ts'

export const SR = 16000
export type Segment = { start: number; end: number; text: string }

export class SttError extends Error {
  code: 'no-audio' | 'decode' | 'mic-denied' | 'no-mic' | 'not-configured' | 'server' | 'offline' | 'big'
  constructor(code: SttError['code'], message: string = code) { super(message); this.code = code }
}

// ---------- audio in ----------

/** Any audio or video file the browser can play → 16 kHz mono samples. */
export async function decodeFile(file: Blob): Promise<Float32Array> {
  if (file.size > 400 * 1024 * 1024) throw new SttError('big')
  let buf: ArrayBuffer
  try { buf = await file.arrayBuffer() } catch (e: any) { throw new SttError('decode', e?.message ?? 'read') }
  let ab: AudioBuffer
  try {
    // decoding into a 16 kHz context makes the browser resample for us
    ab = await new OfflineAudioContext(1, 1, SR).decodeAudioData(buf)
  } catch {
    try {
      // older Safari only makes contexts at 22.05 kHz and up
      const Ctx = window.AudioContext || (window as any).webkitAudioContext
      const ctx: AudioContext = new Ctx()
      try { ab = await ctx.decodeAudioData(buf.slice(0)) } finally { ctx.close() }
    } catch (e: any) { throw new SttError('decode', e?.message ?? 'decode') }
  }
  const mono = toMono(ab)
  return ab.sampleRate === SR ? mono : resample(mono, ab.sampleRate, SR)
}

function toMono(ab: AudioBuffer): Float32Array {
  if (ab.numberOfChannels === 1) return ab.getChannelData(0).slice()
  const out = new Float32Array(ab.length)
  const n = ab.numberOfChannels
  for (let c = 0; c < n; c++) {
    const d = ab.getChannelData(c)
    for (let i = 0; i < d.length; i++) out[i] += d[i] / n
  }
  return out
}

/** Downsample by averaging over each output step (a box filter keeps out the worst aliasing), upsample linearly. */
export function resample(x: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return x
  const ratio = from / to
  const n = Math.floor(x.length / ratio)
  const out = new Float32Array(n)
  if (ratio > 1) {
    for (let i = 0; i < n; i++) {
      const a = Math.floor(i * ratio), b = Math.min(x.length, Math.floor((i + 1) * ratio))
      let s = 0
      for (let j = a; j < b; j++) s += x[j]
      out[i] = s / Math.max(1, b - a)
    }
  } else {
    for (let i = 0; i < n; i++) {
      const p = i * ratio, a = Math.floor(p), f = p - a
      out[i] = x[a] * (1 - f) + (x[Math.min(a + 1, x.length - 1)] ?? 0) * f
    }
  }
  return out
}

// ---------- cutting at pauses ----------

const FRAME = SR / 50 // 20 ms

/** Loudness of every 20 ms of audio. */
export function frames(x: Float32Array, from = 0, to = x.length): Float32Array {
  const n = Math.floor((to - from) / FRAME)
  const e = new Float32Array(n)
  for (let f = 0; f < n; f++) {
    let s = 0
    const o = from + f * FRAME
    for (let i = 0; i < FRAME; i++) s += x[o + i] * x[o + i]
    e[f] = Math.sqrt(s / FRAME)
  }
  return e
}

/** The quietest moment (a sample index) between `lo` and `hi`, judged over about a third of a second. */
export function quietest(x: Float32Array, lo: number, hi: number): number {
  const e = frames(x, lo, hi)
  const W = 16
  let best = -1, bestV = Infinity, run = 0
  for (let f = 0; f < e.length; f++) {
    run += e[f]
    if (f >= W) run -= e[f - W]
    // prefer later cuts a little, so pieces stay long and Whisper has context
    const v = f >= W - 1 ? run * (1.15 - 0.15 * (f / e.length)) : Infinity
    if (v <= bestV) { bestV = v; best = f - Math.floor(W / 2) }
  }
  return best < 0 ? hi : lo + Math.max(0, best) * FRAME
}

const MIN_CUT = 18 * SR
const MAX_CUT = 29.5 * SR

/** Where to cut a whole recording: each piece 18–29.5 s, ending in the quietest moment available. */
export function cutPoints(x: Float32Array): number[] {
  const cuts = [0]
  let at = 0
  while (x.length - at > MAX_CUT) {
    at = quietest(x, at + MIN_CUT, at + MAX_CUT)
    cuts.push(at)
  }
  cuts.push(x.length)
  return cuts
}

/** Pieces that are practically silent are skipped (Whisper tends to invent words in silence). */
export function hasSpeech(x: Float32Array): boolean {
  return speechRegions(x).length > 0
}

// ---------- speech only ----------

/**
 * Stretches of speech as [start, end) sample indices. The threshold follows the recording's own
 * background level, so quiet speech in a quiet room still counts; padding keeps word edges intact.
 */
export function speechRegions(x: Float32Array): [number, number][] {
  const e = frames(x)
  if (e.length < 8) return []
  const sorted = Float32Array.from(e).sort()
  const floor = sorted[Math.floor(sorted.length * 0.1)]
  const thr = Math.max(0.0035, Math.min(0.015, floor * 2.5))
  const HANG = 15 // 300 ms kept either side of speech
  const BRIDGE = 50 // pauses under 1 s stay as they are
  const out: [number, number][] = []
  let f = 0
  while (f < e.length) {
    if (e[f] < thr) { f++; continue }
    let g = f
    let loud = 0
    // extend while there's speech within BRIDGE frames
    for (let last = f; g < e.length && g - last <= BRIDGE; g++) if (e[g] >= thr) { last = g; loud++ }
    let end = g
    while (end > f && e[end - 1] < thr) end--
    if (loud >= 6) out.push([Math.max(0, f - HANG) * FRAME, Math.min(x.length, (end + HANG) * FRAME)])
    f = end + 1
  }
  // padded neighbours may overlap
  const merged: [number, number][] = []
  for (const r of out) {
    const m = merged[merged.length - 1]
    if (m && r[0] <= m[1]) m[1] = Math.max(m[1], r[1])
    else merged.push([r[0], r[1]])
  }
  return merged
}

/** [compact sample, original sample, length] for each kept stretch. */
export type TimeMap = [number, number, number][]
const GAP = Math.round(0.4 * SR)

/**
 * The recording with long silences shortened to 0.4 s: less to upload and less of the free allowance
 * used, and Whisper is never fed long silence (where it tends to make things up).
 */
export function compact(x: Float32Array): { audio: Float32Array; map: TimeMap } {
  const regions = speechRegions(x)
  const kept = regions.reduce((n, [a, b]) => n + b - a, 0)
  if (!regions.length) return { audio: new Float32Array(0), map: [] }
  if (kept + GAP * (regions.length - 1) > x.length * 0.93) return { audio: x, map: [[0, 0, x.length]] }
  const audio = new Float32Array(kept + GAP * (regions.length - 1))
  const map: TimeMap = []
  let at = 0
  regions.forEach(([a, b], i) => {
    if (i) at += GAP
    audio.set(x.subarray(a, b), at)
    map.push([at, a, b - a])
    at += b - a
  })
  return { audio, map }
}

/** A time in the compacted audio (seconds) → the same moment in the original. */
export function original(t: number, map: TimeMap): number {
  const s = t * SR
  let lo = 0, hi = map.length - 1
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (map[mid][0] <= s) lo = mid; else hi = mid - 1 }
  const [at, orig, len] = map[lo] ?? [0, 0, 0]
  return (orig + Math.max(0, Math.min(len, s - at))) / SR
}

// ---------- to the server ----------

export function wav(x: Float32Array): Uint8Array {
  const out = new Uint8Array(44 + x.length * 2)
  const v = new DataView(out.buffer)
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) out[o + i] = s.charCodeAt(i) }
  str(0, 'RIFF'); v.setUint32(4, 36 + x.length * 2, true); str(8, 'WAVE'); str(12, 'fmt ')
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, SR, true)
  v.setUint32(28, SR * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, x.length * 2, true)
  for (let i = 0; i < x.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, x[i])) * 0x7fff, true)
  return out
}

type Piece = { n: number; audio: Uint8Array; seconds: number; toOrig: (t: number) => number; notBefore: number; tries: number }
export type Engine = 'fast' | 'slow' | ''
export type Progress = { done: number; total: number; seconds: number; engine: Engine; waking: boolean; waitUntil: number }

const MAX_PER_REQUEST = 6
const MAX_BYTES = 4_000_000 // under Vercel's 4.5 MB request limit
const IN_FLIGHT = 2
const WAKE_LIMIT = 5 * 60_000

/**
 * Sends pieces as they arrive and puts the text back in order.
 * `onText` gets every segment so far each time a piece comes back.
 */
export class Transcriber {
  private queue: Piece[] = []
  private parts: (Segment[] | undefined)[] = []
  private flying = 0
  private n = 0
  private got = 0
  private seconds = 0
  private engine: Engine = ''
  private waking = false
  private waitUntil = 0
  private stopped = false
  private failed: SttError | null = null
  private wakeSince = 0
  private idle: (() => void)[] = []
  private slow = false
  private soon = 0
  private timer = 0

  private language: string
  private votes = new Map<string, number>()
  private words: string
  private onText: (segs: Segment[]) => void
  private onProgress: (p: Progress) => void
  private onError: (e: SttError) => void

  /** `words`: names and terms to expect, which Whisper is shown before each piece. */
  constructor(language: string, words: string, onText: (segs: Segment[]) => void, onProgress: (p: Progress) => void, onError: (e: SttError) => void) {
    this.language = language; this.words = words.trim(); this.onText = onText; this.onProgress = onProgress; this.onError = onError
  }

  /** A piece recorded live, starting `start` seconds in. Its silences are shortened before sending. */
  add(x: Float32Array, start: number) {
    const { audio, map } = compact(x)
    this.addMapped(audio, t => start + original(t, map))
  }

  /** A piece that's already compact; `toOrig` turns its times into times in the whole recording. */
  addMapped(x: Float32Array, toOrig: (t: number) => number) {
    if (this.stopped || this.failed) return
    const n = this.n++
    this.parts[n] = undefined
    if (x.length < SR / 4 || !speechRegions(x).length) { this.parts[n] = []; this.got++; this.report(); this.emit(); this.settle(); return }
    this.queue.push({ n, audio: flac(x), seconds: x.length / SR, toOrig, notBefore: 0, tries: 0 })
    this.report()
    // pieces added together (a whole file) go out together, several to a request
    if (!this.soon) this.soon = setTimeout(() => { this.soon = 0; this.pump() }, 0) as unknown as number
  }

  get total() { return this.n }

  /** Resolves once everything queued so far has come back. */
  finished(): Promise<void> {
    if (this.got >= this.n || this.failed || this.stopped) return Promise.resolve()
    return new Promise(res => this.idle.push(res))
  }

  cancel() { this.stopped = true; this.queue = []; clearTimeout(this.timer); this.settle() }

  segments(): Segment[] { return clean(this.parts.flatMap(p => p ?? [])) }

  private report() {
    this.onProgress({ done: this.got, total: this.n, seconds: this.seconds, engine: this.engine, waking: this.waking, waitUntil: this.waitUntil })
  }

  private emit() { this.onText(this.segments()) }

  private settle() {
    if (this.got >= this.n || this.failed || this.stopped) { const f = this.idle; this.idle = []; f.forEach(r => r()) }
  }

  /** What Whisper is shown before a piece: your word list, then the end of what was said just before. */
  private prompt(n: number): string {
    const before = this.parts[n - 1]
    const tail = before?.length ? before.map(s => s.text).join(' ').split(/\s+/).slice(-30).join(' ') : ''
    const words = this.words ? this.words.slice(0, 300) : ''
    return [words, tail].filter(Boolean).join(' ').slice(-600)
  }

  /**
   * Once two pieces agree on the language, hold the rest of the recording to it: Whisper deciding
   * afresh every 30 s can flip a piece with an accent or a foreign name into the wrong language.
   */
  private heard(): string {
    for (const [code, n] of this.votes) if (n >= 2) return code
    return ''
  }

  private pump() {
    const now = Date.now()
    while (!this.stopped && !this.failed && this.flying < IN_FLIGHT) {
      const ready = this.queue.filter(p => p.notBefore <= now)
      if (!ready.length) break
      // on the slow processor each piece takes about as long as it lasts: one at a time so none times out
      const max = this.slow ? 1 : MAX_PER_REQUEST
      const batch: Piece[] = []
      let bytes = 0
      for (const p of ready) {
        if (batch.length >= max || (batch.length && bytes + p.audio.length > MAX_BYTES)) break
        batch.push(p); bytes += p.audio.length
      }
      this.queue = this.queue.filter(p => !batch.includes(p))
      this.flying++
      this.send(batch).finally(() => { this.flying--; this.pump(); this.settle() })
    }
    // something is waiting for the free allowance to refill
    clearTimeout(this.timer)
    const next = Math.min(...this.queue.map(p => p.notBefore))
    if (this.queue.length && next > now) this.timer = setTimeout(() => this.pump(), next - now + 50) as unknown as number
  }

  private async send(batch: Piece[], tries = 0): Promise<void> {
    const form = new FormData()
    form.append('language', this.language || this.heard())
    form.append('prompts', JSON.stringify(batch.map(p => this.prompt(p.n))))
    batch.forEach(p => form.append('clip', new Blob([p.audio as BlobPart], { type: 'audio/flac' }), `piece-${p.n}.flac`))
    let r: Response
    try {
      r = await fetch('/api/stt', { method: 'POST', body: form })
    } catch {
      if (this.stopped) return
      if (tries < 4) { await sleep(1500 * (tries + 1)); return this.send(batch, tries + 1) }
      return this.fail(new SttError('offline'))
    }
    if (this.stopped) return
    const body = await r.json().catch(() => ({} as any))
    if (r.status === 503 && body.error === 'not-configured') return this.fail(new SttError('not-configured'))
    if (r.status === 503 || r.status === 504 || (r.status === 502 && tries < 2)) {
      // the server is asleep and starting up (a minute or two), or briefly busy
      if (!this.wakeSince) this.wakeSince = Date.now()
      if (Date.now() - this.wakeSince > WAKE_LIMIT) return this.fail(new SttError('server', 'The speech server did not wake up.'))
      this.waking = true; this.report()
      await sleep(r.status === 503 ? 5000 : 2000)
      return this.send(batch, r.status === 502 ? tries + 1 : tries)
    }
    if (!r.ok) return this.fail(new SttError('server', body.detail || body.error || `HTTP ${r.status}`))
    this.wakeSince = 0
    this.waking = false
    this.engine = body.engine === 'cpu' ? 'slow' : 'fast'
    this.slow = body.engine === 'cpu'
    const results = (body.results ?? []) as { segments?: [number, number, string][]; retry?: number; error?: string; language?: string }[]
    let waitUntil = 0
    batch.forEach((p, k) => {
      const res = results[k]
      if (!res || res.retry != null || res.error) {
        // out of free allowance everywhere for now, or one piece failed: try it again a little later
        p.tries++
        if (p.tries > 6) { this.parts[p.n] = []; this.got++; return }
        p.notBefore = Date.now() + Math.max(2, Math.min(600, res?.retry ?? 5 * p.tries)) * 1000
        waitUntil = Math.max(waitUntil, p.notBefore)
        this.queue.push(p)
        return
      }
      if (res.language && (res.segments?.length ?? 0) > 0) this.votes.set(res.language, (this.votes.get(res.language) ?? 0) + 1)
      this.parts[p.n] = (res.segments ?? [])
        .map(([a, b, t]) => ({ start: p.toOrig(a), end: p.toOrig(b), text: t.trim() }))
        .filter(s => s.text)
      this.got++
      this.seconds += p.seconds
    })
    this.queue.sort((a, b) => a.n - b.n)
    this.waitUntil = waitUntil
    this.report()
    this.emit()
  }

  private fail(e: SttError) {
    if (this.failed || this.stopped) return
    this.failed = e
    this.queue = []
    this.onError(e)
    this.settle()
  }
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

/** Drop repeated lines and the loops Whisper sometimes falls into. */
export function clean(segs: Segment[]): Segment[] {
  const out: Segment[] = []
  for (const s of segs) {
    let t = s.text.replace(/\s+/g, ' ').trim()
    // "and then and then and then and then…" → "and then"
    t = t.replace(/\b((?:\S+\s+){0,4}?\S+?)(?:[\s,.]+\1\b){3,}/gi, '$1')
    if (!t) continue
    const prev = out[out.length - 1]
    if (prev && prev.text.toLowerCase() === t.toLowerCase()) { prev.end = s.end; continue }
    out.push({ ...s, text: t })
  }
  return out
}

/** A whole file: long silences shortened, cut at pauses into pieces of 30 s or less, all sent. */
export async function transcribeFile(x: Float32Array, t: Transcriber): Promise<{ kept: number }> {
  const { audio, map } = compact(x)
  const cuts = cutPoints(audio)
  for (let i = 0; i + 1 < cuts.length; i++) {
    const a = cuts[i]
    t.addMapped(audio.subarray(a, cuts[i + 1]), s => original(a / SR + s, map))
    // let the page breathe between pieces of a long file
    if (i % 4 === 3) await sleep(0)
  }
  await t.finished()
  return { kept: audio.length / Math.max(1, x.length) }
}

// ---------- the microphone ----------

const WORKLET = `
class Tap extends AudioWorkletProcessor {
  process(inputs) { const c = inputs[0] && inputs[0][0]; if (c) this.port.postMessage(c.slice(0)); return true }
}
registerProcessor('listen-tap', Tap)
`

/**
 * Records from the microphone. Every so often it cuts off what was said at a pause and hands it on
 * (`onPiece`), so the words appear while you speak. Keeps the whole recording to download.
 */
export class Recorder {
  private ctx: AudioContext | null = null
  private stream: MediaStream | null = null
  private node: AudioNode | null = null
  private raw: Float32Array[] = [] // just recorded, at the microphone's rate
  private rawLen = 0
  private ready = new Float32Array(0) // recorded, at 16 kHz, not yet handed on
  private rate = 48000
  private sent = 0 // samples (at 16 kHz) already handed on
  private all: Int16Array[] = []
  private lock: any = null
  private timer = 0
  paused = false
  level = 0

  private onPiece: (x: Float32Array, start: number) => void
  constructor(onPiece: (x: Float32Array, start: number) => void) { this.onPiece = onPiece }

  /** Seconds recorded so far. */
  get seconds() { return (this.sent + this.ready.length + this.rawLen * SR / this.rate) / SR }

  async start() {
    if (!navigator.mediaDevices?.getUserMedia) throw new SttError('no-mic')
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } })
    } catch (e: any) {
      throw new SttError(e?.name === 'NotAllowedError' || e?.name === 'SecurityError' ? 'mic-denied' : 'no-mic', e?.message)
    }
    const Ctx = window.AudioContext || (window as any).webkitAudioContext
    const ctx: AudioContext = this.ctx = new Ctx()
    if (ctx.state === 'suspended') await ctx.resume().catch(() => {})
    this.rate = ctx.sampleRate
    const src = ctx.createMediaStreamSource(this.stream)
    const take = (c: Float32Array) => {
      if (this.paused) return
      let s = 0
      for (let i = 0; i < c.length; i++) s += c[i] * c[i]
      this.level = Math.max(Math.sqrt(s / c.length), this.level * 0.85)
      this.raw.push(c)
      this.rawLen += c.length
    }
    try {
      const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }))
      await ctx.audioWorklet.addModule(url)
      URL.revokeObjectURL(url)
      const node = new AudioWorkletNode(ctx, 'listen-tap')
      node.port.onmessage = e => take(e.data as Float32Array)
      src.connect(node)
      this.node = node
    } catch {
      // older browsers
      const node = ctx.createScriptProcessor(4096, 1, 1)
      node.onaudioprocess = e => take(e.inputBuffer.getChannelData(0).slice())
      src.connect(node); node.connect(ctx.destination)
      this.node = node
    }
    // keep the screen (and so the recording) on
    try { this.lock = await (navigator as any).wakeLock?.request('screen') } catch {}
    this.timer = window.setInterval(() => this.tick(), 700)
  }

  pause() { this.paused = true; this.level = 0 }
  resume() { this.paused = false }

  /** Hand on what's been said if there's a pause (after 12 s), or at the quietest moment (by 28 s). */
  private tick(final = false) {
    const x = this.flat()
    if (!x.length) return
    const len = x.length
    let cut = 0
    if (final) cut = len
    else if (len >= 28 * SR) cut = quietest(x, 15 * SR, 28 * SR)
    else if (len >= 12 * SR) {
      // a pause of at least half a second near the end
      const e = frames(x, len - SR, len)
      let quiet = 0
      for (let f = e.length - 1; f >= 0 && e[f] < 0.01; f--) quiet++
      if (quiet >= 25) cut = len - Math.floor(quiet / 2) * FRAME
    }
    if (!cut) return
    const piece = x.slice(0, cut)
    this.ready = x.slice(cut)
    this.all.push(int16(piece))
    this.onPiece(piece, this.sent / SR)
    this.sent += piece.length
  }

  /** Everything not yet handed on, at 16 kHz. */
  private flat(): Float32Array {
    if (!this.rawLen) return this.ready
    const raw = new Float32Array(this.rawLen)
    let o = 0
    for (const c of this.raw) { raw.set(c, o); o += c.length }
    this.raw = []; this.rawLen = 0
    const add = resample(raw, this.rate, SR)
    const x = new Float32Array(this.ready.length + add.length)
    x.set(this.ready); x.set(add, this.ready.length)
    this.ready = x
    return x
  }

  /** Stop and hand on the rest. Resolves with the whole recording as a WAV file. */
  async stop(): Promise<Blob> {
    clearInterval(this.timer)
    this.tick(true)
    this.node?.disconnect()
    this.stream?.getTracks().forEach(t => t.stop())
    await this.ctx?.close().catch(() => {})
    try { await this.lock?.release() } catch {}
    this.level = 0
    return wavOf(this.all)
  }
}

function int16(x: Float32Array): Int16Array {
  const o = new Int16Array(x.length)
  for (let i = 0; i < x.length; i++) o[i] = Math.max(-1, Math.min(1, x[i])) * 0x7fff
  return o
}

function wavOf(parts: Int16Array[]): Blob {
  const n = parts.reduce((s, p) => s + p.length, 0)
  const head = wav(new Float32Array(0))
  const v = new DataView(head.buffer)
  v.setUint32(4, 36 + n * 2, true); v.setUint32(40, n * 2, true)
  return new Blob([head as BlobPart, ...parts.map(p => p as unknown as BlobPart)], { type: 'audio/wav' })
}

// ---------- text out ----------

/** Paragraphs: a new one after a pause of 2 s or more, or once one runs long and a sentence ends. */
export function toParagraphs(segs: Segment[]): string {
  const paras: string[] = []
  let cur = ''
  segs.forEach((s, i) => {
    const gap = i ? s.start - segs[i - 1].end : 0
    if (cur && (gap >= 2 || (cur.length > 700 && /[.!?]["')\]]?$/.test(cur)))) { paras.push(cur); cur = '' }
    cur = cur ? cur + ' ' + s.text : s.text
  })
  if (cur) paras.push(cur)
  return paras.join('\n\n')
}

export const clock = (t: number, ms = false, sep = ms ? ',' : '') => {
  const h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, s = Math.floor(t % 60)
  const p = (n: number, w = 2) => String(n).padStart(w, '0')
  if (ms) return `${p(h)}:${p(m)}:${p(s)}${sep}${p(Math.round((t % 1) * 1000) % 1000, 3)}`
  return h ? `${h}:${p(m)}:${p(s)}` : `${m}:${p(s)}`
}

export function toTimed(segs: Segment[]): string {
  return segs.map(s => `[${clock(s.start)}] ${s.text}`).join('\n')
}

export function toSrt(segs: Segment[]): string {
  return segs.map((s, i) => `${i + 1}\n${clock(s.start, true)} --> ${clock(Math.max(s.end, s.start + 0.5), true)}\n${s.text}\n`).join('\n')
}

export function toVtt(segs: Segment[]): string {
  return 'WEBVTT\n\n' + segs.map(s => `${clock(s.start, true, '.')} --> ${clock(Math.max(s.end, s.start + 0.5), true, '.')}\n${s.text}\n`).join('\n')
}

/** Whisper's languages that most people will want, by ISO code. */
export const LANGUAGES: [string, string][] = [
  ['', 'Detect the language'], ['en', 'English'], ['fr', 'French'], ['es', 'Spanish'], ['pt', 'Portuguese'],
  ['de', 'German'], ['it', 'Italian'], ['nl', 'Dutch'], ['ar', 'Arabic'], ['sw', 'Swahili'], ['ha', 'Hausa'],
  ['yo', 'Yoruba'], ['sn', 'Shona'], ['so', 'Somali'], ['ln', 'Lingala'], ['af', 'Afrikaans'], ['am', 'Amharic'],
  ['hi', 'Hindi'], ['ur', 'Urdu'], ['bn', 'Bengali'], ['zh', 'Chinese'], ['ja', 'Japanese'], ['ko', 'Korean'],
  ['ru', 'Russian'], ['uk', 'Ukrainian'], ['pl', 'Polish'], ['tr', 'Turkish'], ['fa', 'Persian'],
  ['id', 'Indonesian'], ['vi', 'Vietnamese'], ['th', 'Thai'], ['el', 'Greek'], ['he', 'Hebrew'],
]
