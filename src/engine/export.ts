// Builds one MP3 of the whole document with the natural voice, reusing any audio already made.
import type { Sentence } from '../lib/structure.ts'
import { kokoro } from './engines.ts'
import { EXPORT_PRIO } from './player.ts'

export type ExportProgress = { done: number; total: number; seconds: number }

export async function exportMp3(sentences: Sentence[], voice: string, onProgress: (p: ExportProgress) => void, signal: AbortSignal): Promise<Blob> {
  await kokoro.load()
  const parts: Blob[] = []
  let seconds = 0
  const lead = await kokoro.silence(400)
  parts.push(lead.mp3)
  // ask well ahead so the server gets full batches; playback still jumps the queue (lower prio)
  const WINDOW = 30
  const pending = new Map<number, ReturnType<typeof kokoro.clip>>()
  const want = (k: number) => { if (k < sentences.length && !pending.has(k)) pending.set(k, kokoro.clip(sentences[k].spoken, voice, EXPORT_PRIO + k)) }
  for (let k = 0; k < WINDOW; k++) want(k)
  for (let k = 0; k < sentences.length; k++) {
    if (signal.aborted) throw new DOMException('Stopped', 'AbortError')
    want(k + WINDOW)
    const clip = await pending.get(k)!
    pending.delete(k)
    parts.push(clip.mp3)
    seconds += clip.duration
    const ms = Math.round(sentences[k].pause / 20) * 20
    if (ms > 0) { const sil = await kokoro.silence(ms); parts.push(sil.mp3); seconds += ms / 1000 }
    onProgress({ done: k + 1, total: sentences.length, seconds })
  }
  return new Blob(parts, { type: 'audio/mpeg' })
}

export function download(blob: Blob, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name.replace(/[\/:*?"<>|]+/g, ' ').trim().slice(0, 80) + '.mp3'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000)
}
