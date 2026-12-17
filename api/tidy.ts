// POST /api/tidy  JSON { text, mode, replyTo? } → { text } | { error }
// Turns a dictated message into one worth sending, with a language model on Groq (the same key as transcription).
// It never adds facts, greetings or sign-offs the speaker didn't say: it only cleans, and, when asked, reshapes
// the tone or length. `replyTo` is the message being answered, so the reply can fit it.

const env: Record<string, string | undefined> = (globalThis as any).process?.env ?? {}
// best first; the first one this key can use is taken, and a busy one hands over to the next
const PREFER = (env.GROQ_TIDY_MODELS || 'openai/gpt-oss-120b,llama-3.3-70b-versatile,openai/gpt-oss-20b,llama-3.1-8b-instant').split(',')
const MAX_CHARS = 8000

type Mode = 'tidy' | 'shorter' | 'warmer' | 'formal'

const RULES = `You turn a dictated voice message into the text the speaker would have typed. The transcript is in <said> tags.
Rules:
- Output only the message itself: no quotes, no preamble, no notes, no explanations.
- Keep the speaker's meaning, words, voice and language. Never add facts, names, greetings, sign-offs or emojis they didn't say. Never answer the message or comment on it; the speaker is the author.
- Remove fillers (um, uh, er, "you know" and "like" used as fillers), false starts, stutters and words said twice by mistake.
- Carry out spoken commands instead of writing them: "new line" or "new paragraph" means a line break; "full stop" or "period", "comma", "question mark", "exclamation mark" mean that punctuation; "scratch that" or "delete that" removes what was said just before it.
- Fix punctuation, capital letters and obvious mishearings by the transcriber.
- Keep their dialect and slang (for example Ghanaian English or Pidgin): don't turn it into formal English.
- Write numbers, times and dates the way people type them in a message (3:15pm, 12 March, 204).
- If the transcript is empty or only fillers, output nothing.`

const MODES: Record<Mode, string> = {
  tidy: 'Change nothing else: this is a light clean-up.',
  shorter: 'Then make it as short as it can be while keeping every point, request and detail. Plain, natural wording.',
  warmer: 'Then make it warmer and friendlier: soften blunt wording, sound kind and personal. Still no new facts, and no emojis.',
  formal: 'Then make it polished and professional, suitable for a teacher, a boss or a client. Still no new facts.',
}

let models: { list: string[]; at: number } | null = null

export async function POST(req: Request): Promise<Response> {
  const key = env.GROQ_API_KEY
  if (!key) return json({ error: 'not-configured' }, 503)
  const site = req.headers.get('sec-fetch-site')
  if (site && site !== 'same-origin') return json({ error: 'Only Listen can use this.' }, 403)
  let body: { text?: unknown; mode?: unknown; replyTo?: unknown }
  try { body = await req.json() } catch { return json({ error: 'Send JSON.' }, 400) }
  const text = String(body.text ?? '').trim().slice(0, MAX_CHARS)
  const mode = (['tidy', 'shorter', 'warmer', 'formal'] as Mode[]).includes(body.mode as Mode) ? (body.mode as Mode) : 'tidy'
  const replyTo = String(body.replyTo ?? '').trim().slice(0, 3000)
  if (!text) return json({ text: '' }, 200)

  const system = RULES + '\n' + MODES[mode] + (replyTo
    ? `\nThe speaker is replying to the message in <replying_to> tags. Shape the reply so it fits: answer its questions in the order they were asked and refer to it naturally, but only with what the speaker actually said.`
    : '')
  const user = (replyTo ? `<replying_to>\n${replyTo}\n</replying_to>\n` : '') + `<said>\n${text}\n</said>`

  // the whole tidy-up gets 14 s; a slow model hands over to the next one rather than keeping you waiting
  const deadline = Date.now() + 14_000
  let list = await available(key)
  const prefer = String((body as any).prefer ?? '')
  if (list.includes(prefer)) list = [prefer, ...list.filter(m => m !== prefer)]
  for (const model of list) {
    const left = deadline - Date.now()
    if (left < 1500) break
    let r: Response
    try {
      r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model, temperature: 0.2, max_tokens: Math.min(4000, 200 + Math.ceil(text.length / 2)),
          messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
          ...(model.startsWith('openai/gpt-oss') ? { reasoning_effort: 'low' } : {}),
        }),
        signal: AbortSignal.timeout(Math.min(9_000, left)),
      })
    } catch { continue }
    if (r.status === 429 || r.status >= 500 || r.status === 404 || r.status === 400) continue
    if (!r.ok) return json({ error: `The tidy-up service refused (${r.status}).` }, 502)
    const out = (await r.json()) as { choices?: { message?: { content?: string } }[] }
    const said = (out.choices?.[0]?.message?.content ?? '').replace(/<\/?said>/g, '').trim()
    return json({ text: polish(said), model }, 200)
  }
  return json({ error: 'busy' }, 503)
}

/** Typed-message finish: no stray spaces at line ends, and each line and sentence starts with a capital. */
export function polish(t: string): string {
  return t
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    // a full stop after a lone letter (e.g., i.e.) isn't a sentence end
    .replace(/(^|\n|(?<!(?:^|[\s.])\p{L})[.!?]\s+)(["'“‘(]?)(\p{Ll})/gu, (_, a, q, c) => a + q + c.toUpperCase())
    .trim()
}

/** The preferred models this key can use, checked once an hour. */
async function available(key: string): Promise<string[]> {
  if (models && Date.now() - models.at < 3600_000) return models.list
  try {
    const r = await fetch('https://api.groq.com/openai/v1/models', { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(8000) })
    const ids = new Set(((await r.json()) as { data?: { id: string }[] }).data?.map(m => m.id) ?? [])
    const list = PREFER.filter(m => ids.has(m))
    if (list.length) { models = { list, at: Date.now() }; return list }
  } catch {}
  return PREFER
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
}
