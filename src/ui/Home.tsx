import { useEffect, useRef, useState } from 'react'
import { Words } from './Words.tsx'
import type { Doc } from '../lib/store.ts'
import { ArrowR, Mic, Pen, Shelf, Trash, Upload } from './icons.tsx'

const LINE = 'What should I read to you?'
const ACCEPT = 'audio/*,video/*,.mp3,.m4a,.wav,.ogg,.opus,.flac,.aac,.webm,.mp4,.mov,.pdf,.docx,.pptx,.epub,.odt,.html,.htm,.txt,.md,.markdown,.doc,.ppt,text/plain,text/html,application/pdf,application/epub+zip,image/*'
const KIND: Record<string, string> = { pdf: 'PDF', scan: 'Scan', docx: 'Word', pptx: 'Slides', epub: 'Book', odt: 'Document', web: 'Web page', audio: 'Transcript', text: 'Text', paste: 'Pasted', sample: 'Sample' }

/** The text is just one web address (with or without https://). */
function isLink(t: string): string | null {
  const s = t.trim()
  if (!s || /\s/.test(s) || s.length > 2000) return null
  const withScheme = /^https?:\/\//i.test(s) ? s : /^(www\.)?[\w-]+(\.[\w-]+)+(\/\S*)?$/i.test(s) && /\.[a-z]{2,}(\/|$|\?|#|:)/i.test(s) ? 'https://' + s : ''
  try { const u = new URL(withScheme); return /^https?:$/.test(u.protocol) && u.hostname.includes('.') ? u.href : null } catch { return null }
}

function Hero() {
  return (
    <h1 className="hero">
      <Words label={LINE}>{'What should I'} <span className="tone">read</span> <span className="tone">to</span> <span className="tone">you?</span></Words>
    </h1>
  )
}

const ago = (t: number) => {
  const s = (Date.now() - t) / 1000
  if (s < 60) return 'just now'
  if (s < 3600) return Math.floor(s / 60) + ' min ago'
  if (s < 86400) return Math.floor(s / 3600) + ' h ago'
  const d = Math.floor(s / 86400)
  return d === 1 ? 'yesterday' : d < 7 ? d + ' days ago' : new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}

export function Home(p: {
  docs: Doc[] | null
  busy: { label: string; frac: number } | null
  onText: (t: string) => void
  onLink: (url: string) => void
  onFile: (f: File[]) => void
  onTranscribe: () => void
  onSay: () => void
  onOpen: (id: string) => void
  onRemove: (id: string) => void
  onSample: () => void
}) {
  const [text, setText] = useState('')
  const [drag, setDrag] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const area = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    const el = area.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = Math.min(el.scrollHeight, innerHeight * 0.46) + 'px'
  }, [text])

  const link = isLink(text)
  const go = () => {
    if (!text.trim() || p.busy) return
    if (link) p.onLink(link)
    else p.onText(text)
    setText('')
  }

  return (
    <main className="home"
      onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDrag(true) } }}
      onDragLeave={e => { if (e.currentTarget === e.target) setDrag(false) }}
      onDrop={e => {
        e.preventDefault(); setDrag(false)
        const fs = Array.from(e.dataTransfer.files)
        if (fs.length) return p.onFile(fs)
        // a link dragged in from another tab
        const u = isLink(e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain'))
        if (u) p.onLink(u)
      }}>
      <div className="home-top">
      <div>
        <Hero />
        <p className="lede">Paste anything or a link, or drop in a PDF, Word file, slides, a book or a photo of a page. I'll tidy it up, show you what I'll say, then read it to you one sentence at a time. Or the other way round: speak, or drop in a recording, and I'll write it down.</p>
        <a className="desk-link" href="#/desktop">Speak in any app on your laptop: get Listen for Windows, Mac and Linux →</a>
      </div>
      <div className="stage">
      <section className={'input' + (drag ? ' drag' : '')}>
        <textarea ref={area} value={text} onChange={e => setText(e.target.value)} placeholder="Paste an article, an email, a chapter, your notes, or a link…"
          aria-label="Text to listen to" onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) go() }} />
        {p.busy && <div className="busy-line" role="progressbar" aria-label={p.busy.label}><i style={{ width: Math.round(p.busy.frac * 100) + '%' }} /></div>}
        <div className="row">
          <span className={'hint' + (!p.busy && !text.trim() && !drag ? ' hide-sm' : '')}>{p.busy ? p.busy.label : drag ? 'Drop it here' : link ? 'A link: I\'ll fetch the page and read the article' : text.trim() ? `${text.trim().split(/\s+/).length.toLocaleString()} words` : 'or drag in a file, photo or recording'}</span>
          <input ref={file} type="file" multiple accept={ACCEPT} hidden onChange={e => { const fs = Array.from(e.target.files ?? []); if (fs.length) p.onFile(fs); e.target.value = '' }} />
          <button className="btn ghost" onClick={p.onSay} title="Say it" aria-label="Say it: speak a message and send it"><Mic /> <span className="hide-sm">Say it</span></button>
          <button className="btn ghost" onClick={p.onTranscribe} title="Transcribe" aria-label="Transcribe: speak or upload audio"><Pen /> <span className="hide-sm">Transcribe</span></button>
          <button className="btn ghost" onClick={() => file.current?.click()} title="Open a file" aria-label="Open a file"><Upload /> <span className="lbl">Open a file</span></button>
          <button className="btn solid" disabled={!text.trim() || !!p.busy} onClick={go}>{link ? 'Fetch' : 'Listen'} <ArrowR /></button>
        </div>
      </section>
      <span className="stage-badge" aria-hidden><b>14</b>voices</span>
      </div>
      </div>

      <section className="shelf">
        <h2>Your shelf{p.docs && p.docs.length > 0 && <span className="count">{p.docs.length}</span>}</h2>
        {p.docs === null ? null : p.docs.length === 0 ? (
          <div className="empty">
            <Shelf />
            <p>Nothing here yet. Whatever you listen to stays on this device, and I'll remember where you stopped.</p>
            <p><button className="link" onClick={p.onSample}>Try a short sample</button></p>
          </div>
        ) : (
          <div className="docs">
            {p.docs.map((d, k) => {
              const frac = d.total ? Math.min(1, d.pos / Math.max(1, d.total - 1)) : 0
              return (
                <div key={d.id} className="doc" role="button" tabIndex={0} style={{ animationDelay: k * 40 + 'ms' }}
                  onClick={() => p.onOpen(d.id)} onKeyDown={e => { if (e.key === 'Enter') p.onOpen(d.id) }}>
                  <span className="tt"><span className="t">{d.title}</span>
                  <span className="ex">{d.text.replace(/^#+\s|[#>|`*-]/gm, '').replace(/\s+/g, ' ').slice(0, 160)}</span></span>
                  <div className="prog" aria-label={`${Math.round(frac * 100)}% listened`}><i style={{ width: frac * 100 + '%' }} /></div>
                  <span className="meta">
                    <span>{frac >= 0.995 ? 'Finished' : frac > 0 ? `${Math.round(frac * 100)}% · ${ago(d.opened)}` : `${KIND[d.source] ?? 'Pasted'} · ${ago(d.created)}`}</span>
                    <button className="ib del" aria-label={'Remove ' + d.title}
                      onClick={e => { e.stopPropagation(); p.onRemove(d.id) }}><Trash width={16} height={16} /></button>
                  </span>
                </div>
              )
            })}
          </div>
        )}
      </section>
    </main>
  )
}
