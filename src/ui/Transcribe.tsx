import { Words } from './Words.tsx'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  LANGUAGES, Recorder, SttError, Transcriber, clock, decodeFile, toParagraphs, toSrt, toTimed, toVtt, transcribeFile,
  type Progress, type Segment,
} from '../lib/stt.ts'
import { ArrowR, Copy, Download, Mic, Pause, Play, Stop, Upload } from './icons.tsx'

type Phase = 'idle' | 'opening' | 'recording' | 'working' | 'done' | 'error'
const AUDIO_ACCEPT = 'audio/*,video/*,.mp3,.m4a,.wav,.ogg,.oga,.opus,.flac,.aac,.amr,.3gp,.webm,.mp4,.mov,.mkv,.wma'
const LANG_KEY = 'listen.stt.lang'
const WORDS_KEY = 'listen.stt.words'
const DRAFT_KEY = 'listen.stt.draft'

type Draft = { title: string; segs: Segment[]; at: number }

const ERR: Record<SttError['code'], string> = {
  'mic-denied': "Listen isn't allowed to use the microphone. Allow it in this site's settings (tap the icon left of the address), then try again.",
  'no-mic': "I couldn't find a microphone on this device.",
  decode: "I couldn't open the sound in this file. MP3, M4A, WAV, OGG, Opus, WebM, FLAC and MP4 videos all work; some phone voice-note formats (like AMR) don't open in every browser.",
  'not-configured': "Speech-to-text isn't switched on for this copy of Listen yet.",
  server: 'The speech server had a problem.',
  offline: "I lost the connection. Check you're online and try again.",
  big: "That file is over 400 MB. Trim it, or save just the sound (an MP3 or M4A is far smaller than a video).",
  'no-audio': "I didn't hear any speech in that.",
}

export function Transcribe(p: {
  file: File | null
  onFileUsed: () => void
  onSave: (title: string, text: string) => Promise<string>
  onUpdate: (id: string, text: string) => void
  onOpen: (id: string) => void
}) {
  const [phase, setPhase] = useState<Phase>('idle')
  const [lang, setLang] = useState(() => { const v = localStorage.getItem(LANG_KEY) ?? ''; return LANGUAGES.some(([c]) => c === v) ? v : '' })
  const [words, setWords] = useState(() => localStorage.getItem(WORDS_KEY) ?? '')
  const [tick, setTick] = useState(0)
  const [segs, setSegs] = useState<Segment[]>([])
  const [prog, setProg] = useState<Progress | null>(null)
  const [err, setErr] = useState<{ code: SttError['code']; detail?: string } | null>(null)
  const [title, setTitle] = useState('')
  const [view, setView] = useState<'text' | 'times'>('text')
  const [text, setText] = useState('')
  const [docId, setDocId] = useState('')
  const [secs, setSecs] = useState(0)
  const [level, setLevel] = useState(0)
  const [paused, setPaused] = useState(false)
  const [media, setMedia] = useState<{ url: string; video: boolean; name: string; recorded: boolean } | null>(null)
  const [now, setNow] = useState(-1)
  const [copied, setCopied] = useState(false)
  const [draft, setDraft] = useState<Draft | null>(() => { try { return JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null') } catch { return null } })
  const rec = useRef<Recorder | null>(null)
  const tr = useRef<Transcriber | null>(null)
  const player = useRef<HTMLMediaElement | null>(null)
  const fileIn = useRef<HTMLInputElement>(null)
  const titleRef = useRef('')
  titleRef.current = title

  useEffect(() => { localStorage.setItem(LANG_KEY, lang) }, [lang])
  useEffect(() => { localStorage.setItem(WORDS_KEY, words) }, [words])
  // a countdown while waiting for the free allowance
  useEffect(() => {
    if (!prog?.waitUntil || prog.waitUntil < Date.now()) return
    const t = setInterval(() => setTick(x => x + 1), 1000)
    return () => clearInterval(t)
  }, [prog?.waitUntil])

  // whatever's been written down is kept on this device until it's saved, in case the page closes
  useEffect(() => {
    if ((phase === 'recording' || phase === 'working') && segs.length)
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ title: titleRef.current, segs, at: Date.now() } satisfies Draft))
  }, [segs, phase])

  // a file handed over from the home screen
  useEffect(() => { if (p.file) { const f = p.file; p.onFileUsed(); fromFile(f) } }, [p.file])

  // don't lose a recording to a stray tap on back or close
  useEffect(() => {
    if (phase !== 'recording' && phase !== 'working') return
    const f = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    addEventListener('beforeunload', f)
    return () => removeEventListener('beforeunload', f)
  }, [phase])

  useEffect(() => () => { rec.current?.stop(); tr.current?.cancel() }, [])
  useEffect(() => () => { if (media) URL.revokeObjectURL(media.url) }, [media])

  // meter and clock while recording
  useEffect(() => {
    if (phase !== 'recording') return
    const t = setInterval(() => { const r = rec.current; if (r) { setSecs(r.seconds); setLevel(r.level) } }, 120)
    return () => clearInterval(t)
  }, [phase])

  const newTranscriber = () => {
    const t = new Transcriber(lang, words.replace(/\s*\n\s*/g, ', '), setSegs, setProg, e => { setErr({ code: e.code, detail: e.code === 'server' ? e.message : undefined }) })
    tr.current = t
    return t
  }

  const reset = () => {
    setSegs([]); setProg(null); setErr(null); setText(''); setDocId(''); setSecs(0); setView('text'); setNow(-1)
    setMedia(null)
  }

  const finish = async (t: Transcriber, name: string) => {
    const all = t.segments()
    if (!all.length) {
      localStorage.removeItem(DRAFT_KEY)
      setErr(prev => prev ?? { code: 'no-audio' })
      setPhase('error')
      return
    }
    const body = toParagraphs(all)
    setText(body)
    setPhase('done')
    const id = await p.onSave(name, body)
    setDocId(id)
    localStorage.removeItem(DRAFT_KEY)
    setDraft(null)
  }

  const fromFile = async (f: File) => {
    reset()
    const name = f.name.replace(/\.[^.]+$/, '') || 'Audio'
    setTitle(name)
    setPhase('opening')
    setMedia({ url: URL.createObjectURL(f), video: f.type.startsWith('video/') || /\.(mp4|mov|mkv|webm)$/i.test(f.name), name: f.name, recorded: false })
    let x: Float32Array
    try { x = await decodeFile(f) }
    catch (e: any) { setErr({ code: e instanceof SttError ? e.code : 'decode' }); setPhase('error'); return }
    setSecs(x.length / 16000)
    setPhase('working')
    const t = newTranscriber()
    await transcribeFile(x, t)
    if (tr.current !== t) return
    await finish(t, name)
  }

  const startRecording = async () => {
    reset()
    const name = 'Recording, ' + new Date().toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
    setTitle(name)
    const t = newTranscriber()
    const r = new Recorder((x, start) => t.add(x, start))
    try { await r.start() }
    catch (e: any) { setErr({ code: e instanceof SttError ? e.code : 'no-mic' }); setPhase('error'); return }
    rec.current = r
    setPaused(false)
    setPhase('recording')
  }

  const stopRecording = async () => {
    const r = rec.current, t = tr.current
    if (!r || !t) return
    rec.current = null
    const blob = await r.stop()
    setPhase('working')
    setMedia({ url: URL.createObjectURL(blob), video: false, name: titleRef.current + '.wav', recorded: true })
    await t.finished()
    if (tr.current !== t) return
    await finish(t, titleRef.current)
  }

  const cancel = () => {
    rec.current?.stop(); rec.current = null
    const t = tr.current; tr.current = null; t?.cancel()
    // keep what's already written down
    const all = t?.segments() ?? []
    if (all.length) { setSegs(all); finish({ segments: () => all } as Transcriber, titleRef.current) }
    else { localStorage.removeItem(DRAFT_KEY); setPhase('idle'); reset() }
  }

  // edits to the finished text go to the saved copy on the shelf
  useEffect(() => {
    if (phase !== 'done' || !docId) return
    const h = setTimeout(() => p.onUpdate(docId, text), 600)
    return () => clearTimeout(h)
  }, [text, docId, phase])

  const live = useMemo(() => toParagraphs(segs), [segs])
  const shown = phase === 'done' ? text : live
  const current = view === 'times' ? toTimed(segs) : shown
  const wordCount = shown.trim() ? shown.trim().split(/\s+/).length : 0

  const copy = async () => {
    try { await navigator.clipboard.writeText(current); setCopied(true); setTimeout(() => setCopied(false), 1600) } catch {}
  }
  const save = (body: string, ext: string, type: string) => {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([body], { type }))
    a.download = (title || 'Transcript').replace(/[\\/:*?"<>|]+/g, ' ').trim() + ext
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 4000)
  }
  const seek = (t: number) => { const m = player.current; if (m) { m.currentTime = t; m.play().catch(() => {}) } }

  const pct = prog && prog.total ? Math.round((prog.done / prog.total) * 100) : 0
  const running = phase === 'recording' || phase === 'working' || phase === 'opening'

  return (
    <main className="stt">
      <h1 className="stt-h">{phase === 'idle' ? <Words label="What should I write down?">{'What should I'} <em>write</em> <em>down?</em></Words> : title || 'Transcript'}</h1>

      {phase === 'idle' && (
        <>
          <p className="lede">Speak, or give me a recording: a lecture, a meeting, a voice note, a video. I'll write down every word, with times, and you can copy it, download it or have it read back.</p>
          {draft && draft.segs.length > 0 && (
            <div className="stt-draft">
              <span>Your transcript from {new Date(draft.at).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })} wasn't finished ({toParagraphs(draft.segs).split(/\s+/).length.toLocaleString()} words).</span>
              <button className="btn small line" onClick={() => { setTitle(draft.title); setSegs(draft.segs); finish({ segments: () => draft.segs } as Transcriber, draft.title || 'Transcript') }}>Keep it</button>
              <button className="btn small ghost" onClick={() => { localStorage.removeItem(DRAFT_KEY); setDraft(null) }}>Discard</button>
            </div>
          )}
          <div className="stt-pick">
            <button className="stt-card" onClick={startRecording}>
              <span className="stt-ico rec"><Mic width={26} height={26} /></span>
              <span className="t">Speak</span>
              <span className="d">Words appear as you talk</span>
            </button>
            <button className="stt-card" onClick={() => fileIn.current?.click()}>
              <span className="stt-ico"><Upload width={26} height={26} /></span>
              <span className="t">Upload audio or video</span>
              <span className="d">MP3, M4A, WAV, voice notes, MP4…</span>
            </button>
            <input ref={fileIn} type="file" accept={AUDIO_ACCEPT} hidden onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) fromFile(f) }} />
          </div>
          <label className="stt-lang">
            <span>Language</span>
            <select value={lang} onChange={e => setLang(e.target.value)}>
              {LANGUAGES.map(([v, n]) => <option key={v} value={v}>{n}</option>)}
            </select>
          </label>
          <label className="stt-words">
            <span>Names and words to expect <i>(optional)</i></span>
            <textarea value={words} onChange={e => setWords(e.target.value)} rows={2} maxLength={300}
              placeholder="e.g. Dr. Asante, KNUST, photosynthesis, Kwame Nkrumah" />
          </label>
          <p className="stt-note">Names, places and course terms you list here get spelled right. Choosing the language helps with accents and short clips. Audio is written down by Whisper large-v3, the most accurate free speech model, and isn't kept after.</p>
        </>
      )}

      {phase === 'error' && err && (
        <div className="stt-err">
          <p>{ERR[err.code]}{err.detail ? ` (${err.detail})` : ''}</p>
          <button className="btn line" onClick={() => { reset(); setPhase('idle') }}>Try again</button>
        </div>
      )}

      {running && (
        <div className="stt-status" aria-live="polite">
          {phase === 'recording' ? (
            <>
              <span className={'stt-dot' + (paused ? ' off' : '')} />
              <span className="clock">{clock(secs)}</span>
              <span className="meter" aria-hidden>{[0, 1, 2, 3, 4, 5, 6].map(k => <i key={k} style={{ transform: `scaleY(${paused ? 0.12 : Math.max(0.12, Math.min(1, level * 9 * (1 - Math.abs(k - 3) * 0.18) + Math.random() * 0.06))})` }} />)}</span>
              <span className="sp" />
              <button className="btn small line" onClick={() => { const r = rec.current; if (!r) return; if (paused) r.resume(); else r.pause(); setPaused(!paused) }}>
                {paused ? <><Play width={16} height={16} /> Resume</> : <><Pause width={16} height={16} /> Pause</>}
              </button>
              <button className="btn small solid" onClick={stopRecording}><Stop width={16} height={16} /> Done</button>
            </>
          ) : (
            <>
              <span className="lbl">
                {phase === 'opening' ? 'Opening the audio…'
                  : prog?.waking ? 'Waking the speech server (up to a minute)…'
                  : prog && prog.waitUntil > Date.now() && tick >= 0 ? `Writing it down… ${pct}% · the free allowance is refilling, carrying on in ${Math.ceil((prog.waitUntil - Date.now()) / 1000)} s`
                  : prog && prog.total ? `Writing it down… ${pct}%${secs ? ` of ${clock(secs)}` : ''}${prog.engine === 'slow' ? ' (slow mode: the fast servers are busy)' : ''}`
                  : 'Writing it down…'}
              </span>
              <span className="sp" />
              <button className="btn small ghost" onClick={cancel}>{segs.length ? 'Stop here' : 'Cancel'}</button>
            </>
          )}
          {phase !== 'recording' && <div className="busy-line"><i style={{ width: (phase === 'opening' ? 4 : Math.max(4, pct)) + '%' }} /></div>}
        </div>
      )}
      {(phase === 'recording' || phase === 'working' || phase === 'done') && err && (
        <p className="stt-warn">{ERR[err.code]}{err.detail ? ` (${err.detail})` : ''} {phase === 'recording' ? "I'm still recording; press Done to keep what I have." : phase === 'done' ? 'What I wrote down before that is below.' : ''}</p>
      )}

      {media && (phase === 'done' || phase === 'working') && (
        media.video
          ? <video ref={el => { player.current = el }} className="stt-media" src={media.url} controls playsInline onTimeUpdate={e => setNow(e.currentTarget.currentTime)} />
          : <audio ref={el => { player.current = el }} className="stt-media" src={media.url} controls onTimeUpdate={e => setNow(e.currentTarget.currentTime)} />
      )}

      {(segs.length > 0 || phase === 'done') && (
        <>
          <div className="stt-bar">
            <div className="tabs" role="group" aria-label="View">
              <button aria-pressed={view === 'text'} onClick={() => setView('text')}>Text</button>
              <button aria-pressed={view === 'times'} onClick={() => setView('times')}>With times</button>
            </div>
            <span className="cnt">{wordCount.toLocaleString()} words</span>
            <span className="sp" />
            <button className="btn small ghost" onClick={copy}><Copy width={16} height={16} /> {copied ? 'Copied' : 'Copy'}</button>
          </div>

          {view === 'text' ? (
            phase === 'done'
              ? <textarea className="stt-text" value={text} onChange={e => setText(e.target.value)} aria-label="Transcript" spellCheck />
              : <div className="stt-text live">{live.split('\n\n').map((t, i) => <p key={i}>{t}</p>)}<span className="stt-more">{phase === 'recording' ? 'listening' : 'writing'}<i>…</i></span></div>
          ) : (
            <ol className="stt-times">
              {segs.map((s, i) => (
                <li key={i} className={now >= s.start && now < s.end ? 'on' : ''}>
                  <button className="tm" onClick={() => seek(s.start)} disabled={!media} aria-label={`Play from ${clock(s.start)}`}>{clock(s.start)}</button>
                  <span>{s.text}</span>
                </li>
              ))}
            </ol>
          )}
          {view === 'times' && phase === 'done' && text !== toParagraphs(segs) && <p className="stt-note">Edits you make in Text aren't shown here.</p>}

          {phase === 'done' && (
            <div className="stt-actions">
              {docId && <button className="btn solid" onClick={() => p.onOpen(docId)}>Read it to me <ArrowR /></button>}
              <button className="btn line" onClick={() => save(text, '.txt', 'text/plain;charset=utf-8')}><Download width={18} height={18} /> Text</button>
              <button className="btn line" onClick={() => save(toSrt(segs), '.srt', 'application/x-subrip;charset=utf-8')}><Download width={18} height={18} /> Subtitles (SRT)</button>
              <button className="btn line" onClick={() => save(toVtt(segs), '.vtt', 'text/vtt;charset=utf-8')}><Download width={18} height={18} /> VTT</button>
              {media?.recorded && <a className="btn line" href={media.url} download={media.name}><Download width={18} height={18} /> Recording</a>}
              <span className="sp" />
              <button className="btn ghost" onClick={() => { reset(); setPhase('idle') }}>New transcript</button>
            </div>
          )}
          {phase === 'done' && docId && <p className="stt-note">Saved to your shelf as “{title}”. Changes you make here are saved too.</p>}
        </>
      )}
    </main>
  )
}
