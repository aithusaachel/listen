// POST /api/dictate  multipart: clip (FLAC/WAV, 16 kHz mono, 30 s or less; optional), before (text of earlier pieces,
// already transcribed while the person was still talking), words (names and terms to expect), language, mode
// → { text, said, ms } | { retry } | { error }
// One round trip for the desktop app: the last piece of speech is transcribed, joined to what came before, and
// tidied into the text the person would have typed. GET answers at once, so the app can open the connection
// (and wake the function) while the person is still speaking.

import { POST as stt } from './stt.js'
import { POST as tidy } from './tidy.js'

type Mode = 'said' | 'tidy' | 'shorter' | 'warmer' | 'formal'

export async function GET(): Promise<Response> {
  return json({ ok: true }, 200)
}

export async function POST(req: Request): Promise<Response> {
  const t0 = Date.now()
  let form: FormData
  try { form = await req.formData() } catch { return json({ error: 'Send the audio as a form.' }, 400) }
  const before = String(form.get('before') ?? '').trim().slice(0, 20000)
  const words = String(form.get('words') ?? '').replace(/\s+/g, ' ').trim().slice(0, 400)
  const language = String(form.get('language') ?? '').trim().toLowerCase()
  const m = String(form.get('mode') ?? 'tidy') as Mode
  const mode: Mode = ['said', 'tidy', 'shorter', 'warmer', 'formal'].includes(m) ? m : 'tidy'
  const clip = form.get('clip')

  let said = ''
  if (clip && typeof clip !== 'string') {
    const f = new FormData()
    f.append('clip', clip, (clip as File).name || 'clip.ogg')
    f.append('language', language)
    // the word list first, then the last words said, so names and the flow carry over
    const tail = before.split(/\s+/).slice(-30).join(' ')
    f.append('prompts', JSON.stringify([[words, tail].filter(Boolean).join('. ')]))
    const r = await stt(new Request('http://local/api/stt', { method: 'POST', body: f }))
    const out = (await r.json()) as { results?: ({ segments?: [number, number, string][] } | { retry: number } | { error: string })[]; error?: string; detail?: string }
    if (!r.ok || !out.results) return json({ error: out.detail || out.error || 'transcribe' }, r.status || 502)
    const res = out.results[0]
    if (res && 'retry' in res) return json({ retry: res.retry }, 200)
    if (!res || !('segments' in res)) return json({ error: 'transcribe' }, 502)
    said = (res.segments ?? []).map(s => s[2]).join(' ').replace(/\s+/g, ' ').trim()
  }
  const all = [before, said].filter(Boolean).join(' ').trim()
  const t1 = Date.now()
  if (!all) return json({ text: '', said: '', ms: { stt: t1 - t0, tidy: 0 } }, 200)
  if (mode === 'said') return json({ text: tidyFinish(all), said: all, ms: { stt: t1 - t0, tidy: 0 } }, 200)
  // a short phrase with nothing to clean: the words as said are already right, and it saves a whole step
  if (mode === 'tidy' && !needsTidy(all)) return json({ text: tidyFinish(all), said: all, ms: { stt: t1 - t0, tidy: 0 } }, 200)

  const r = await tidy(new Request('http://local/api/tidy', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: all, mode }),
  }))
  const out = (await r.json().catch(() => ({}))) as { text?: string }
  // if the tidy-up is busy, the words as said are still better than nothing
  let text = r.ok && typeof out.text === 'string' ? out.text : tidyFinish(all)
  // Tidy may only clean, never rewrite: if it changed real words, paste what was said instead
  if (mode === 'tidy' && !keepsWords(all, text)) text = tidyFinish(all)
  return json({ text, said: all, ms: { stt: t1 - t0, tidy: Date.now() - t1 } }, 200)
}

const FILLERS = new Set(['um', 'umm', 'uh', 'uhh', 'er', 'erm', 'ah', 'hmm', 'mm', 'like', 'so', 'you', 'know', 'i', 'mean', 'well', 'okay', 'ok', 'yeah', 'right'])
const CUES = /\b(scratch that|delete that|no wait|i mean|actually|new line|new paragraph|full stop|period|comma|question mark|exclamation|um+|uh+|erm?)\b/i

/** Worth sending to the clean-up: long enough to have run-ons, or has fillers or spoken commands in it. */
function needsTidy(t: string): boolean {
  return t.split(/\s+/).length > 12 || CUES.test(t)
}

const norm = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}\s']/gu, ' ').split(/\s+/).filter(Boolean)

/** True if the tidied text kept the speaker's words: nearly every word it has was said, and most of what was said is still there. */
function keepsWords(said: string, tidied: string): boolean {
  const a = norm(said), b = norm(tidied)
  if (!b.length) return a.every(w => FILLERS.has(w))
  const have = new Map<string, number>()
  for (const w of a) have.set(w, (have.get(w) ?? 0) + 1)
  // numbers may be written differently (three fifteen → 3:15), so don't count digits as new words
  const added = b.filter(w => !have.has(w) && !/\d/.test(w)).length
  const kept = new Set(b)
  const lost = a.filter(w => !kept.has(w) && !FILLERS.has(w) && !/^(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|twenty|thirty|forty|fifty|hundred|thousand|o'clock|pm|am|percent)$/.test(w)).length
  return added <= Math.max(1, b.length * 0.08) && lost <= Math.max(2, a.length * 0.25)
}

/** The words as said, with a capital at the start and a full stop at the end. */
function tidyFinish(t: string): string {
  t = t.trim()
  if (!t) return t
  t = t[0].toUpperCase() + t.slice(1)
  return /[.!?…]$/.test(t) ? t : t + '.'
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
}
