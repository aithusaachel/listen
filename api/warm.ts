// GET /api/warm: called once a day by Vercel's scheduler. Free Hugging Face servers fall asleep after two days
// without visitors, and waking one takes minutes, so a transcription or a reading could fail while it does. This
// knocks on the door every day so the voice server never gets that far.
const env: Record<string, string | undefined> = (globalThis as any).process?.env ?? {}
const SPACE = env.VOICE_SPACE_URL || 'https://achelz-listen-voice.hf.space'

export async function GET(): Promise<Response> {
  const t = Date.now()
  try {
    const r = await fetch(SPACE + '/', { headers: env.HF_TOKEN ? { Authorization: 'Bearer ' + env.HF_TOKEN } : {}, signal: AbortSignal.timeout(50_000) })
    return Response.json({ ok: r.ok, status: r.status, ms: Date.now() - t })
  } catch (e) {
    return Response.json({ ok: false, error: String(e), ms: Date.now() - t })
  }
}
