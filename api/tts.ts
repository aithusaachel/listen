// POST /api/tts  { texts: string[], voice: string }
// Sends a batch of sentences to the private Hugging Face voice server and returns MP3s with word timings.
// The Hugging Face token lives only here, in the HF_TOKEN environment variable.

const env: Record<string, string | undefined> = (globalThis as any).process?.env ?? {}
const SPACE = env.VOICE_SPACE_URL || 'https://achelz-listen-voice.hf.space'
const MAX_TEXTS = 12
const MAX_CHARS = 2400

export async function POST(req: Request): Promise<Response> {
  const token = env.HF_TOKEN
  if (!token) return json({ error: 'not-configured' }, 503)

  let texts: unknown, voice: unknown
  try { ({ texts, voice } = await req.json()) } catch { return json({ error: 'bad-request', detail: 'Send JSON.' }, 400) }
  if (!Array.isArray(texts) || !texts.length || texts.length > MAX_TEXTS || !texts.every(t => typeof t === 'string' && t.trim()))
    return json({ error: 'bad-request', detail: `Send 1 to ${MAX_TEXTS} sentences.` }, 400)
  if ((texts as string[]).reduce((n, t) => n + t.length, 0) > MAX_CHARS) return json({ error: 'bad-request', detail: 'Too much text in one batch.' }, 400)
  if (typeof voice !== 'string' || !/^[ab][fm]_[a-z]+$/.test(voice)) return json({ error: 'bad-request', detail: 'Unknown voice.' }, 400)

  const auth = { Authorization: `Bearer ${token}` }
  let start: Response
  try {
    start = await fetch(`${SPACE}/gradio_api/call/render`, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ data: [JSON.stringify(texts), voice, 1, 'auto'] }),
    })
  } catch {
    return json({ error: 'waking' }, 503)
  }
  // a sleeping or restarting Space answers with an HTML page or a 5xx while it boots
  const kind = start.headers.get('content-type') || ''
  if (start.status >= 500 || start.status === 404 || !kind.includes('json')) return json({ error: 'waking' }, 503)
  if (!start.ok) return json({ error: 'space', detail: `Voice server refused the request (${start.status}).` }, 502)
  const { event_id } = (await start.json()) as { event_id?: string }
  if (!event_id) return json({ error: 'space', detail: 'Voice server gave no job id.' }, 502)

  const result = await fetch(`${SPACE}/gradio_api/call/render/${event_id}`, { headers: auth })
  const stream = await result.text()
  const done = /event: complete\s*\r?\ndata: (.*)/.exec(stream)
  if (!done) {
    const err = /event: error\s*\r?\ndata: (.*)/.exec(stream)
    return json({ error: 'render', detail: (err?.[1] && err[1] !== 'null' ? err[1] : 'The voice server could not read this.').slice(0, 300) }, 502)
  }
  const [out] = JSON.parse(done[1]) as [{ device: string; clips: unknown[] }]
  return json(out, 200)
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
}
