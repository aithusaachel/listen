// @ts-nocheck
// The server's engine order: Groq, then Deepgram, then Cloudflare; a full engine is skipped on the next request.
let fails = 0
const ok = (c, m) => { if (!c) { fails++; console.log('FAIL', m) } else console.log('ok  ', m) }
process.env.GROQ_API_KEY = 'g'; process.env.DEEPGRAM_API_KEY = 'd'; process.env.CF_ACCOUNT_ID = 'a'; process.env.CF_API_TOKEN = 'c'; process.env.HF_TOKEN = 'h'
const { POST } = await import('../api/stt.ts')
const flac = new Uint8Array(400); flac.set([0x66, 0x4c, 0x61, 0x43])
const ogg = new Uint8Array(400); ogg.set([0x4f, 0x67, 0x67, 0x53])
let calls = []
let state = {}
globalThis.fetch = async (url, init) => {
  const host = new URL(url).host
  calls.push(host)
  if (host === 'api.groq.com') return state.groq === 'full' ? new Response('{}', { status: 429, headers: { 'retry-after': '120' } })
    : Response.json({ language: 'english', segments: [{ start: 0, end: 1, text: 'from groq' }] })
  if (host === 'api.deepgram.com') return state.deepgram === 'broke' ? new Response('{}', { status: 402 })
    : Response.json({ results: { channels: [{ detected_language: 'en' }], utterances: [{ start: 0, end: 1, transcript: 'from deepgram' }] } })
  if (host === 'api.cloudflare.com') return state.cloudflare === 'full' ? new Response('{}', { status: 429 })
    : Response.json({ success: true, result: { text: 'from cloudflare', segments: [{ start: 0, end: 1, text: 'from cloudflare' }], transcription_info: { language: 'en' } } })
  return new Response('nope', { status: 500 })
}
const ask = async (bytes, long = false) => {
  const f = new FormData()
  f.append('clip', new Blob([bytes], { type: bytes === ogg ? 'audio/ogg' : 'audio/flac' }), 'c')
  f.append('language', 'en'); f.append('prompts', '[""]'); if (long) f.append('long', '1')
  calls = []
  const r = await POST(new Request('http://x/api/stt', { method: 'POST', body: f }))
  const b = await r.json()
  return { engine: b.engine, text: b.results?.[0]?.segments?.[0]?.[2], res: b.results?.[0], calls: [...calls] }
}
let r = await ask(ogg)
ok(r.engine === 'groq' && r.text === 'from groq', 'Groq first when it has allowance: ' + JSON.stringify(r))
state.groq = 'full'
r = await ask(ogg)
ok(r.engine === 'deepgram' && r.text === 'from deepgram', 'Groq full: Deepgram takes it in the same request: ' + JSON.stringify(r))
r = await ask(ogg, true)
ok(r.engine === 'deepgram' && !r.calls.includes('api.groq.com'), 'next request skips the full Groq straight away (a long chunk too): ' + JSON.stringify(r))
state.deepgram = 'broke'
r = await ask(ogg)
ok(r.engine === 'cloudflare' && r.text === 'from cloudflare', 'Deepgram out of credit: Cloudflare takes it: ' + JSON.stringify(r))
state.cloudflare = 'full'
r = await ask(ogg)
ok(r.res?.fallback === true && !r.calls.some(h => h.includes('hf.space')), 'all full: an Opus piece goes back to be resent as FLAC, never to the voice server: ' + JSON.stringify(r))
let hfBody = ''
const real = globalThis.fetch
globalThis.fetch = async (url, init) => { if (String(url).includes('hf.space')) hfBody = String(init?.body ?? ''); return real(url, init) }
r = await ask(flac)
ok(hfBody.includes('"gpu"') && r.res?.retry > 0, 'its FLAC copy may use the voice server, but only its graphics card, else wait: ' + JSON.stringify(r))
r = await ask(ogg, true)
ok(r.res?.retry >= 25 && !r.calls.some(h => h.includes('hf.space')), 'a long chunk with everything full is told to wait (so the app splits it), never sent to the voice server: ' + JSON.stringify(r))
console.log(fails ? fails + ' failed' : 'all passed')
process.exit(fails ? 1 : 0)
