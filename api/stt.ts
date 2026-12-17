// POST /api/stt  multipart: clip (FLAC or WAV files, 16 kHz mono, 30 s or less each), language (ISO code or ""),
// prompts (JSON list, one per clip: names and terms to expect, then the words just before the clip).
//
// Engines, tried in order; each one only if its key is set, and each clip goes to the first with allowance left:
//   1. Groq's Whisper large-v3 (the full model, very fast; about 8 hours of audio a day free). GROQ_API_KEY
//   2. Deepgram Nova-3 (very fast, takes a whole hour in one go; a large one-time free credit). DEEPGRAM_API_KEY
//   3. Cloudflare Workers AI, Whisper large-v3-turbo (a few hours a day free). CF_ACCOUNT_ID + CF_API_TOKEN
//   4. Whisper on the Listen Hugging Face server, with HF_TOKEN: its graphics card only, when any of the above is
//      set (its processor is slow, and it's the machine that reads aloud).
// An engine that says it's full is skipped for a while, so the next request goes straight to one that isn't.
// A clip no engine can take right now comes back as { retry: seconds } and the app sends it again later.
// Keys live only here.

const env: Record<string, string | undefined> = (globalThis as any).process?.env ?? {}
const SPACE = env.VOICE_SPACE_URL || 'https://achelz-listen-voice.hf.space'
const GROQ_MODEL = env.GROQ_STT_MODEL || 'whisper-large-v3'
const MAX_CLIPS = 6
const MAX_CLIP_BYTES = 1_600_000
const MAX_BYTES = 4_300_000

type Seg = [number, number, string]
type Result = { segments: Seg[]; language?: string } | { retry: number; fallback?: boolean } | { error: string }
type Engine = 'groq' | 'deepgram' | 'cloudflare' | 'gpu' | 'cpu'
/** engines that said they're full, and until when (per server instance) */
const cool: Record<string, number> = {}
let timing: string[] = []
let started = 0

export async function POST(req: Request): Promise<Response> {
  timing = []
  started = Date.now()
  const groqKey = env.GROQ_API_KEY
  const hfToken = env.HF_TOKEN
  if (!groqKey && !hfToken && !env.DEEPGRAM_API_KEY && !(env.CF_ACCOUNT_ID && env.CF_API_TOKEN)) return json({ error: 'not-configured' }, 503)
  const site = req.headers.get('sec-fetch-site')
  if (site && site !== 'same-origin') return json({ error: 'bad-request', detail: 'Only Listen can use this.' }, 403)

  let form: FormData
  const f0 = Date.now()
  try { form = await req.formData(); timing.push(`body;dur=${Date.now() - f0}`) } catch { return json({ error: 'bad-request', detail: 'Send the audio as a form.' }, 400) }
  const clips = form.getAll('clip').filter((c): c is File => typeof c !== 'string')
  // "long": one chunk of a file, up to 7.5 minutes of Opus, for Groq to take whole
  const long = form.get('long') === '1'
  if (!clips.length || clips.length > (long ? 1 : MAX_CLIPS)) return json({ error: 'bad-request', detail: `Send 1 to ${MAX_CLIPS} clips.` }, 400)
  if (clips.some(c => c.size < 100 || c.size > (long ? MAX_BYTES : MAX_CLIP_BYTES)) || clips.reduce((n, c) => n + c.size, 0) > MAX_BYTES)
    return json({ error: 'bad-request', detail: 'Too much audio in one request.' }, 413)
  const bufs = await Promise.all(clips.map(c => c.arrayBuffer()))
  const kinds = bufs.map(b => String.fromCharCode(...new Uint8Array(b, 0, 4)))
  if (!kinds.every(h => h === 'fLaC' || h === 'RIFF' || h === 'OggS'))
    return json({ error: 'bad-request', detail: 'Send FLAC, WAV or Ogg Opus audio.' }, 400)
  const ogg = kinds.map(h => h === 'OggS')
  const lang = String(form.get('language') ?? '').trim().toLowerCase()
  if (lang && !/^[a-z]{2,3}$/.test(lang)) return json({ error: 'bad-request', detail: 'Unknown language.' }, 400)
  let prompts: string[] = []
  try { prompts = JSON.parse(String(form.get('prompts') ?? '[]')) } catch {}
  prompts = clips.map((_, i) => (typeof prompts[i] === 'string' ? prompts[i] : '').replace(/\s+/g, ' ').trim().slice(-600))

  const results: (Result | undefined)[] = clips.map(() => undefined)
  let engine: Engine = 'groq'
  let retryAfter = 0

  // 1-3. the fast cloud engines, in order
  const dgKey = env.DEEPGRAM_API_KEY, cfAcct = env.CF_ACCOUNT_ID, cfToken = env.CF_API_TOKEN
  const type = (i: number) => (ogg[i] ? 'audio/ogg' : clips[i].type || 'audio/flac')
  const engines: { name: Engine; run: (i: number) => Promise<Result> }[] = []
  if (groqKey) engines.push({ name: 'groq', run: i => groq(groqKey, bufs[i], type(i), lang, prompts[i]) })
  if (dgKey) engines.push({ name: 'deepgram', run: i => deepgram(dgKey, bufs[i], type(i), lang) })
  if (cfAcct && cfToken) engines.push({ name: 'cloudflare', run: i => cloudflare(cfAcct, cfToken, bufs[i], lang, prompts[i]) })
  // a test can ask for one engine first (prefer=deepgram); the order is otherwise fixed
  const prefer = String(form.get('prefer') ?? '')
  engines.sort((a, b) => Number(b.name === prefer) - Number(a.name === prefer))
  const cloud = engines.length > 0
  for (const e of engines) {
    const todo = results.map((r, i) => (r ? -1 : i)).filter(i => i >= 0)
    if (!todo.length) break
    const wait = (cool[e.name] ?? 0) - Date.now()
    if (wait > 0) { retryAfter = retryAfter ? Math.min(retryAfter, wait / 1000) : wait / 1000; continue }
    let gotOne = false
    await Promise.all(todo.map(async i => {
      const r = await e.run(i)
      if ('retry' in r) {
        retryAfter = retryAfter ? Math.min(retryAfter, r.retry) : r.retry
        if (r.retry >= 20) cool[e.name] = Date.now() + r.retry * 1000
      } else { results[i] = r; gotOne = true }
    }))
    if (gotOne && engine === 'groq') engine = e.name
  }

  // 2. the Hugging Face server, for whatever Groq couldn't take. It gets FLAC in pieces of 30 s or less: Opus and
  // long chunks go back to the app, which sends them again in that form straight away.
  results.forEach((r, i) => { if (!r && (ogg[i] || long)) results[i] = { retry: long ? retryAfter || 30 : 0, fallback: true } })
  const left = results.map((r, i) => (r ? -1 : i)).filter(i => i >= 0)
  if (left.length && hfToken) {
    // With Groq set up, the backup only ever uses its graphics card. Its processor is slow (an hour of audio takes
    // an hour) and it's the same machine that reads aloud: a long file on it would stop the reading voice. When
    // neither is free, the app waits for Groq's allowance and shows a countdown.
    const mode = cloud ? 'gpu' : 'auto'
    const words = commonPrefix(left.map(i => prompts[i]))
    const out = await hf(hfToken, left.map(i => bufs[i]), lang, words, mode)
    if ('results' in out) {
      engine = out.device
      left.forEach((i, k) => { results[i] = out.results[k] ?? { error: 'missing' } })
    } else if (out.status === 'waking' && !cloud) {
      return json({ error: 'waking' }, 503)
    } else if (out.status === 'failed' && !cloud) {
      return json({ error: 'transcribe', detail: out.detail }, 502)
    }
  }
  const final = results.map(r => r ?? { retry: Math.max(5, Math.min(600, retryAfter || 20)) })
  if (final.every(r => 'retry' in r) && !cloud && !hfToken) return json({ error: 'not-configured' }, 503)
  return json({ engine: results.some(r => r && 'segments' in r) ? engine : 'groq', results: final }, 200)
}

/** One clip through Groq. Waits briefly and tries again if over the per-minute limit. */
async function groq(key: string, audio: ArrayBuffer, type: string, lang: string, prompt: string, tries = 0): Promise<Result> {
  const form = new FormData()
  form.append('file', new Blob([audio], { type }), type.includes('wav') ? 'clip.wav' : type.includes('ogg') ? 'clip.ogg' : 'clip.flac')
  form.append('model', GROQ_MODEL)
  form.append('response_format', 'verbose_json')
  form.append('temperature', '0')
  if (lang) form.append('language', lang)
  if (prompt) form.append('prompt', prompt)
  let r: Response
  const t0 = Date.now()
  try {
    r = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: form })
  } catch {
    return tries < 1 ? groq(key, audio, type, lang, prompt, tries + 1) : { retry: 5 }
  }
  timing.push(`groq${tries};desc="${r.status} ${r.headers.get('x-ratelimit-remaining-requests') ?? ''}";dur=${Date.now() - t0}`)
  if (r.status === 429) {
    const wait = Number(r.headers.get('retry-after')) || 20
    if (wait <= 6 && tries < 2) { await sleep(wait * 1000 + 200); return groq(key, audio, type, lang, prompt, tries + 1) }
    return { retry: wait }
  }
  if (r.status >= 500) return tries < 1 ? (await sleep(800), groq(key, audio, type, lang, prompt, tries + 1)) : { retry: 10 }
  if (!r.ok) return { retry: 30 } // a key or account problem: let the other engine try
  const body = (await r.json()) as { text?: string; language?: string; segments?: { start: number; end: number; text: string; avg_logprob?: number; no_speech_prob?: number; compression_ratio?: number }[] }
  const segs: Seg[] = []
  for (const s of body.segments ?? []) {
    const t = (s.text || '').trim()
    if (!t) continue
    // what Whisper "hears" in noise: very likely no speech and low confidence, or a stuck loop
    if ((s.no_speech_prob ?? 0) > 0.6 && (s.avg_logprob ?? 0) < -0.7) continue
    if ((s.compression_ratio ?? 0) > 2.6) continue
    if (JUNK.has(t.toLowerCase()) && (s.avg_logprob ?? 0) < -0.4) continue
    segs.push([round(s.start), round(Math.max(s.start, s.end)), t])
  }
  const name = (body.language || '').toLowerCase()
  return { segments: segs, language: /^[a-z]{2,3}$/.test(name) ? name : LANG[name] }
}

/** One clip through Deepgram Nova-3. Takes any length; returns sentences with times. */
async function deepgram(key: string, audio: ArrayBuffer, type: string, lang: string): Promise<Result> {
  // punctuation, but not its "smart" formatting, which writes "03:15" and "on the March 12" for what was said
  const q = new URLSearchParams({ model: 'nova-3', smart_format: 'false', numerals: 'false', punctuate: 'true', utterances: 'true', utt_split: '1.1' })
  if (lang) q.set('language', lang)
  else q.set('detect_language', 'true')
  let r: Response
  const t0 = Date.now()
  try {
    r = await fetch('https://api.deepgram.com/v1/listen?' + q, { method: 'POST', headers: { Authorization: `Token ${key}`, 'Content-Type': type }, body: audio, signal: AbortSignal.timeout(150_000) })
  } catch { return { retry: 10 } }
  timing.push(`deepgram;desc="${r.status}";dur=${Date.now() - t0}`)
  if (r.status === 429) return { retry: Number(r.headers.get('retry-after')) || 15 }
  if (r.status === 401 || r.status === 402 || r.status === 403) return { retry: 3600 } // key or credit problem: skip it for an hour
  if (r.status === 400) return { retry: 1 } // e.g. a language it doesn't do: let the next engine try
  if (!r.ok) return { retry: 10 }
  const body = (await r.json()) as any
  const ch = body?.results?.channels?.[0]
  const utts = (body?.results?.utterances ?? []) as { start: number; end: number; transcript: string; confidence?: number }[]
  const segs: Seg[] = utts.map(u => [round(u.start), round(Math.max(u.start, u.end)), (u.transcript || '').trim()] as Seg).filter(s => s[2])
  if (!utts.length && ch?.alternatives?.[0]?.transcript) {
    const w = ch.alternatives[0].words ?? []
    segs.push([round(w[0]?.start ?? 0), round(w.at(-1)?.end ?? 0), ch.alternatives[0].transcript.trim()])
  }
  const name = String(ch?.detected_language || lang || '').toLowerCase().split('-')[0]
  return { segments: segs, language: /^[a-z]{2,3}$/.test(name) ? name : undefined }
}

/** One clip through Cloudflare Workers AI (Whisper large-v3-turbo). */
async function cloudflare(acct: string, token: string, audio: ArrayBuffer, lang: string, prompt: string): Promise<Result> {
  const B = (globalThis as any).Buffer
  const payload: Record<string, unknown> = { audio: B.from(audio).toString('base64'), task: 'transcribe', vad_filter: true }
  if (lang) payload.language = lang
  if (prompt) payload.initial_prompt = prompt
  let r: Response
  const t0 = Date.now()
  try {
    r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${acct}/ai/run/@cf/openai/whisper-large-v3-turbo`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(150_000),
    })
  } catch { return { retry: 10 } }
  timing.push(`cloudflare;desc="${r.status}";dur=${Date.now() - t0}`)
  if (r.status === 429) return { retry: 3600 } // the day's free allowance is used up
  if (r.status === 401 || r.status === 403) return { retry: 3600 }
  if (!r.ok) return { retry: 10 }
  const body = (await r.json()) as any
  const res = body?.result
  if (!res) return { retry: 10 }
  const segs: Seg[] = []
  for (const s of (res.segments ?? []) as { start: number; end: number; text: string; no_speech_prob?: number; avg_logprob?: number; compression_ratio?: number }[]) {
    const t = (s.text || '').trim()
    if (!t) continue
    if ((s.no_speech_prob ?? 0) > 0.6 && (s.avg_logprob ?? 0) < -0.7) continue
    if ((s.compression_ratio ?? 0) > 2.6) continue
    if (JUNK.has(t.toLowerCase()) && (s.avg_logprob ?? 0) < -0.4) continue
    segs.push([round(s.start), round(Math.max(s.start, s.end)), t])
  }
  if (!segs.length && res.text?.trim() && !(res.segments ?? []).length) segs.push([0, 0, res.text.trim()])
  const name = String(res.transcription_info?.language || '').toLowerCase()
  return { segments: segs, language: /^[a-z]{2,3}$/.test(name) ? name : LANG[name] }
}

type HfOut = { device: 'gpu' | 'cpu'; results: Result[] } | { status: 'waking' | 'failed' | 'busy'; detail?: string }

async function hf(token: string, bufs: ArrayBuffer[], lang: string, words: string, mode: 'gpu' | 'auto'): Promise<HfOut> {
  const auth = { Authorization: `Bearer ${token}` }
  const B = (globalThis as any).Buffer
  const clips = bufs.map(b => B.from(b).toString('base64'))
  let start: Response
  try {
    start = await fetch(`${SPACE}/gradio_api/call/transcribe`, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ data: [JSON.stringify(clips), lang, mode, words] }),
    })
  } catch { return { status: 'waking' } }
  const kind = start.headers.get('content-type') || ''
  if (start.status >= 500 || start.status === 404 || !kind.includes('json')) return { status: 'waking' }
  if (!start.ok) return { status: 'failed', detail: `Speech server refused the request (${start.status}).` }
  const { event_id } = (await start.json()) as { event_id?: string }
  if (!event_id) return { status: 'failed', detail: 'Speech server gave no job id.' }
  const stream = await (await fetch(`${SPACE}/gradio_api/call/transcribe/${event_id}`, { headers: auth })).text()
  const done = /event: complete\s*\r?\ndata: (.*)/.exec(stream)
  if (!done) {
    const err = /event: error\s*\r?\ndata: (.*)/.exec(stream)?.[1]
    if (mode === 'gpu' && err && /graphics card/i.test(err)) return { status: 'busy' }
    return { status: 'failed', detail: (err && err !== 'null' ? err : 'The speech server could not read this audio.').slice(0, 300) }
  }
  const [out] = JSON.parse(done[1]) as [{ device: 'gpu' | 'cpu'; results: { segments: Seg[] }[] }]
  return { device: out.device, results: out.results.map(r => ({ segments: r.segments })) }
}

/** The word list is the same at the start of every prompt; only it goes to the second engine. */
function commonPrefix(list: string[]): string {
  if (!list.length) return ''
  let p = list[0]
  for (const s of list) while (!s.startsWith(p)) p = p.slice(0, -1)
  return p.trim().slice(0, 300)
}

const JUNK = new Set([
  'thank you.', 'thank you', 'thanks for watching!', 'thanks for watching.', 'thank you for watching.', 'thank you for watching!',
  'you', 'bye.', 'bye!', '.', 'subtitles by the amara.org community', 'please subscribe.', "i'll see you next time.",
])

// Groq names the language it heard; the app wants the code, to hold the rest of the recording to it
const LANG: Record<string, string> = {
  english: 'en', french: 'fr', spanish: 'es', portuguese: 'pt', german: 'de', italian: 'it', dutch: 'nl', arabic: 'ar', swahili: 'sw',
  hausa: 'ha', yoruba: 'yo', shona: 'sn', somali: 'so', lingala: 'ln', afrikaans: 'af', amharic: 'am', hindi: 'hi', urdu: 'ur',
  bengali: 'bn', chinese: 'zh', japanese: 'ja', korean: 'ko', russian: 'ru', ukrainian: 'uk', polish: 'pl', turkish: 'tr', persian: 'fa',
  indonesian: 'id', vietnamese: 'vi', thai: 'th', greek: 'el', hebrew: 'he', malay: 'ms', tagalog: 'tl', romanian: 'ro', czech: 'cs',
  swedish: 'sv', danish: 'da', norwegian: 'no', finnish: 'fi', hungarian: 'hu', tamil: 'ta', telugu: 'te', marathi: 'mr', punjabi: 'pa',
  gujarati: 'gu', kannada: 'kn', malayalam: 'ml', nepali: 'ne', sinhala: 'si', yiddish: 'yi',
}

const round = (n: number) => Math.round(n * 100) / 100
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Server-Timing': [...timing, `fn;dur=${Date.now() - started}`].join(', ') } })
}
