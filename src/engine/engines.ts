// The voice. Kokoro runs on the owner's free Hugging Face server (graphics card, falling back to its
// processor); the app reaches it through /api/tts so the access token never reaches the browser.
// Sentences are sent in batches, and every clip is cached on this device so nothing is made twice.

import { audio as audioCache, hash, type Clip } from '../lib/store.ts'

export type Voice = { id: string; name: string; note: string; accent: 'US' | 'UK' | ''; best?: boolean }

export type LoadState =
  | { s: 'idle' }
  | { s: 'waking'; since: number }
  | { s: 'ready'; device: 'gpu' | 'cpu' | '' }
  | { s: 'failed'; reason: string }

export const KOKORO_VOICES: Voice[] = [
  { id: 'af_heart', name: 'Heart', note: 'Warm, clear · the most natural', accent: 'US', best: true },
  { id: 'af_bella', name: 'Bella', note: 'Bright and lively', accent: 'US', best: true },
  { id: 'bf_emma', name: 'Emma', note: 'Calm, British', accent: 'UK', best: true },
  { id: 'af_nicole', name: 'Nicole', note: 'Soft, close-up', accent: 'US' },
  { id: 'af_aoede', name: 'Aoede', note: 'Gentle', accent: 'US' },
  { id: 'af_kore', name: 'Kore', note: 'Crisp', accent: 'US' },
  { id: 'af_sarah', name: 'Sarah', note: 'Plain and even', accent: 'US' },
  { id: 'bf_isabella', name: 'Isabella', note: 'Light, British', accent: 'UK' },
  { id: 'bf_alice', name: 'Alice', note: 'Bright, British', accent: 'UK' },
  { id: 'am_michael', name: 'Michael', note: 'Steady, low', accent: 'US', best: true },
  { id: 'am_fenrir', name: 'Fenrir', note: 'Deep, measured', accent: 'US' },
  { id: 'am_puck', name: 'Puck', note: 'Light, quick', accent: 'US' },
  { id: 'bm_george', name: 'George', note: 'Classic, British', accent: 'UK' },
  { id: 'bm_fable', name: 'Fable', note: 'Storyteller, British', accent: 'UK' },
]

type Job = { key: string; text: string; voice: string; prio: number; res: (c: Clip) => void; rej: (e: Error) => void }

const BATCH_SENTENCES = 10
const BATCH_CHARS = 1800
const IN_FLIGHT = 2
const WAKE_LIMIT = 4 * 60_000

class VoiceServer extends EventTarget {
  state: LoadState = { s: 'idle' }
  private mem = new Map<string, Promise<Clip>>()
  private queue: Job[] = []
  private flying = 0
  private retry = 0

  private set(s: LoadState) { this.state = s; this.dispatchEvent(new Event('state')) }

  /** Nothing to download any more; kept so callers can still await readiness. */
  load(): Promise<void> { return Promise.resolve() }

  /** Audio for one sentence: from memory, from this device's cache, or freshly made. Lower prio runs first. */
  clip(text: string, voice: string, prio = 0): Promise<Clip> {
    const key = 'k1|' + voice + '|' + hash(text)
    const hit = this.mem.get(key)
    if (hit) { this.bump(key, prio); return hit }
    const p = (async () => {
      const stored = await audioCache.get(key)
      if (stored) return stored
      const c = await new Promise<Clip>((res, rej) => { this.queue.push({ key, text, voice, prio, res, rej }); this.pump() })
      audioCache.put(key, c)
      return c
    })()
    p.catch(() => { if (this.mem.get(key) === p) this.mem.delete(key) })
    this.mem.set(key, p)
    if (this.mem.size > 600) this.mem.delete(this.mem.keys().next().value!)
    return p
  }

  /** A stretch of silence as MP3, made here (no server needed). */
  silence(ms: number): Promise<Clip> {
    const key = 'sil|' + ms
    let p = this.mem.get(key)
    if (!p) {
      p = encodeSilence(ms).then(b => ({ mp3: new Blob([b as BlobPart], { type: 'audio/mpeg' }), duration: ms / 1000 }))
      this.mem.set(key, p)
    }
    return p
  }

  private bump(key: string, prio: number) { const j = this.queue.find(q => q.key === key); if (j && prio < j.prio) j.prio = prio }

  /** Drop queued work that's no longer needed (after jumping elsewhere). */
  cancel(keep: (prio: number) => boolean) {
    const drop = this.queue.filter(j => !keep(j.prio))
    this.queue = this.queue.filter(j => keep(j.prio))
    for (const j of drop) { this.mem.delete(j.key); j.rej(new Error('cancelled')) }
  }

  private pump() {
    while (this.flying < IN_FLIGHT && this.queue.length && !this.retry) {
      this.queue.sort((a, b) => a.prio - b.prio)
      const voice = this.queue[0].voice
      const batch: Job[] = []
      let chars = 0
      for (const j of this.queue) {
        if (j.voice !== voice) continue
        if (batch.length && (batch.length >= BATCH_SENTENCES || chars + j.text.length > BATCH_CHARS)) break
        batch.push(j); chars += j.text.length
      }
      this.queue = this.queue.filter(j => !batch.includes(j))
      this.send(batch, voice)
    }
  }

  private async send(batch: Job[], voice: string) {
    this.flying++
    try {
      const r = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ texts: batch.map(j => j.text), voice }),
      })
      const body = await r.json().catch(() => ({ error: 'bad-reply' }))
      if (r.status === 503 && body.error === 'waking') return this.wake(batch)
      if (!r.ok || !Array.isArray(body.clips) || body.clips.length !== batch.length) throw new Error(explain(body))
      batch.forEach((j, n) => {
        const c = body.clips[n]
        j.res({ mp3: new Blob([b64(c.mp3) as BlobPart], { type: 'audio/mpeg' }), duration: c.duration, words: c.words })
      })
      if (this.state.s !== 'ready' || this.state.device !== body.device) this.set({ s: 'ready', device: body.device })
    } catch (e) {
      const msg = String((e as Error)?.message || e)
      const reason = /Failed to fetch|NetworkError|network/i.test(msg) ? "you're offline, or the connection dropped." : msg
      this.set({ s: 'failed', reason })
      for (const j of batch) j.rej(new Error(reason))
    } finally {
      this.flying--
      this.pump()
    }
  }

  /** The free server sleeps when it hasn't been used for a while; it takes a minute or two to wake. */
  private wake(batch: Job[]) {
    const since = this.state.s === 'waking' ? this.state.since : Date.now()
    if (Date.now() - since > WAKE_LIMIT) {
      this.set({ s: 'failed', reason: "the voice server didn't wake up. Try again in a minute." })
      for (const j of batch) j.rej(new Error('waking timed out'))
      return
    }
    this.set({ s: 'waking', since })
    this.queue.push(...batch)
    clearTimeout(this.retry)
    this.retry = window.setTimeout(() => { this.retry = 0; this.pump() }, 5000)
  }
}

function explain(body: any): string {
  if (body?.error === 'not-configured') return "the voice server isn't connected yet (HF_TOKEN is missing)."
  if (body?.detail) return String(body.detail).slice(0, 160)
  return 'the voice server sent back something unexpected.'
}

function b64(s: string): Uint8Array {
  const bin = atob(s)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

async function encodeSilence(ms: number): Promise<Uint8Array> {
  const { Mp3Encoder } = await import('@breezystack/lamejs')
  const RATE = 24000
  const enc = new Mp3Encoder(1, RATE, 64)
  const pcm = new Int16Array(Math.round((RATE * ms) / 1000))
  const parts: Uint8Array[] = []
  for (let i = 0; i < pcm.length; i += 1152 * 8) { const b = enc.encodeBuffer(pcm.subarray(i, i + 1152 * 8)); if (b.length) parts.push(new Uint8Array(b)) }
  const end = enc.flush(); if (end.length) parts.push(new Uint8Array(end))
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0; for (const p of parts) { out.set(p, o); o += p.length }
  return out
}

export const kokoro = new VoiceServer()
if (/^(127.0.0.1|localhost)$/.test(location.hostname)) (window as any).__kokoro = kokoro
