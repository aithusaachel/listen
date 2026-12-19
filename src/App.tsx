import { flushSync } from 'react-dom'
import { Say } from './ui/Say.tsx'
import { Desktop } from './ui/Desktop.tsx'
import { Logo } from './ui/Logo.tsx'
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { docs as store, loadSettings, saveSettings, uid, type Doc, type Settings as S } from './lib/store.ts'
import { cleanText, parseBlocks, toSentences } from './lib/structure.ts'
import { setDictionary } from './lib/normalize.ts'
import { Player, type PlayerState } from './engine/player.ts'
import { StreamPlayer, canStream } from './engine/stream.ts'
import { KOKORO_VOICES, kokoro, type LoadState } from './engine/engines.ts'
import { download, exportMp3, type ExportProgress } from './engine/export.ts'
import { Home } from './ui/Home.tsx'
import { Reader } from './ui/Reader.tsx'
import { Check } from './ui/Check.tsx'
import { PlayerBar } from './ui/PlayerBar.tsx'
import { Settings } from './ui/Settings.tsx'
import { Transcribe } from './ui/Transcribe.tsx'
import { InstallButton } from './lib/install.tsx'
import * as formats from './lib/formats.ts'
import { sniff, type Kind } from './lib/formats.ts'
import { Arrow, BlankPage, Close, Download, Gear, Moon, Sun } from './ui/icons.tsx'

const SAMPLE = `# A short sample

This is Listen. Paste anything — an article, an email, a chapter, your own writing — and I'll read it to you, one sentence at a time.

Tap any sentence to jump to it. Speed goes from 0.75× to 3×, and the voice keeps its natural pitch.

Some things I read the way you'd say them:

- Dates and times: Thu 14 Nov at 3:15 pm.
- Money and sizes: $1,250, 2.5 GB and a 1920x1080 screen.
- Symbols: x ≤ y, about 30%, and 18°C.
- Abbreviations: e.g., etc., and Dr. Mensah.

> "The best way out is always through." — Robert Frost

If I get something wrong, open Check text and fix it, or add the word to your pronunciations in Voice settings.
`

type Route = { view: 'home' } | { view: 'stt' } | { view: 'say' } | { view: 'desktop' } | { view: 'doc'; id: string; tab: 'listen' | 'check' }
const parseRoute = (): Route => {
  if (/^#\/transcribe/.test(location.hash)) return { view: 'stt' }
  if (/^#\/say/.test(location.hash)) return { view: 'say' }
  if (/^#\/desktop/.test(location.hash)) return { view: 'desktop' }
  const m = location.hash.match(/^#\/doc\/([\w-]+)(\/check)?/)
  return m ? { view: 'doc', id: m[1], tab: m[2] ? 'check' : 'listen' } : { view: 'home' }
}
const go = (r: Route) => { location.hash = r.view === 'home' ? '#/app' : r.view === 'stt' ? '#/transcribe' : r.view === 'say' ? '#/say' : r.view === 'desktop' ? '#/desktop' : `#/doc/${r.id}${r.tab === 'check' ? '/check' : ''}` }

type Notice = { text: string; actions?: { label: string; run: () => void }[]; sticky?: boolean }
type PdfFail = { code: string; message: string; name: string }

const titleFrom = (md: string) => {
  const h = md.match(/^#{1,3}\s+(.+)$/m)?.[1]
  if (h && h.length < 90) return h
  const first = md.replace(/^[#>|`*-]+\s*/gm, '').trim().split(/(?<=[.!?])\s|\n/)[0] ?? 'Untitled'
  return first.length > 64 ? first.slice(0, 60).replace(/\s\S*$/, '') + '…' : first || 'Untitled'
}

export default function App() {
  const [route, setRoute] = useState<Route>(parseRoute)
  const [settings, setSettings] = useState<S>(loadSettings)
  const [all, setAll] = useState<Doc[] | null>(null)
  const [doc, setDoc] = useState<Doc | null>(null)
  const [missing, setMissing] = useState(false)
  const [busy, setBusy] = useState<{ label: string; frac: number } | null>(null)
  const [fail, setFail] = useState<PdfFail | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [showSettings, setShowSettings] = useState(false)
  const [load, setLoad] = useState<LoadState>(kokoro.state)
  const [exp, setExp] = useState<(ExportProgress & { ctl: AbortController }) | null>(null)
  const [started, setStarted] = useState(false)
  const [sttFile, setSttFile] = useState<File | null>(null)
  // one continuous stream where the browser can (Android, desktop), so reading carries on with the screen off
  const player = useMemo<Player | StreamPlayer>(() => (canStream() ? new StreamPlayer() : new Player()), [])
  const [st, setSt] = useState<PlayerState>(player.st)
  const saveT = useRef(0)

  /* ---------- settings ---------- */
  setDictionary(settings.dict)
  const change = useCallback((p: Partial<S>) => setSettings(s => { const n = { ...s, ...p }; saveSettings(n); return n }), [])
  useEffect(() => {
    const dark = settings.theme === 'dark' || (settings.theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches)
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    document.documentElement.style.setProperty('--size', String(settings.textSize))
  }, [settings.theme, settings.textSize])
  useEffect(() => {
    player.voice = settings.voice
    player.setVoice(settings.voice)
  }, [settings.voice])
  useEffect(() => { player.setRate(settings.rate) }, [settings.rate])

  /* ---------- engine ---------- */
  useEffect(() => {
    const on = () => setLoad(kokoro.state)
    kokoro.addEventListener('state', on)
    return () => kokoro.removeEventListener('state', on)
  }, [])
  useEffect(() => {
    if (load.s === 'failed' && player.st.playing) {
      setNotice({ text: `The voice stopped: ${load.reason}`, sticky: true, actions: [{ label: 'Try again', run: () => { setNotice(null); player.play() } }] })
    }
  }, [load])

  /* ---------- player events ---------- */
  useEffect(() => {
    const onState = () => setSt(player.st)
    const onPos = (e: Event) => {
      const i = (e as CustomEvent<number>).detail
      clearTimeout(saveT.current)
      saveT.current = window.setTimeout(() => {
        setDoc(d => { if (!d) return d; const n = { ...d, pos: i, total: player.sentences.length, opened: Date.now() }; store.put(n); return n })
      }, 600)
    }
    const onFail = (e: Event) => { player.pause(); setNotice({ text: 'The voice stopped: ' + (e as CustomEvent<string>).detail, sticky: true, actions: [{ label: 'Try again', run: () => { setNotice(null); player.play() } }] }) }
    const onErr = (e: Event) => setNotice({ text: (e as CustomEvent<string>).detail })
    const onDone = () => setNotice({ text: "That's the end. I'll start from the top next time you press play." })
    player.addEventListener('state', onState); player.addEventListener('position', onPos); 
    player.addEventListener('engine-failed', onFail); player.addEventListener('error', onErr); player.addEventListener('finished', onDone)
    return () => {
      player.removeEventListener('state', onState); player.removeEventListener('position', onPos); 
      player.removeEventListener('engine-failed', onFail); player.removeEventListener('error', onErr); player.removeEventListener('finished', onDone)
    }
  }, [])

  /* ---------- routing and documents ---------- */
  useEffect(() => {
    // moving between screens slides the new one in over the old (view transitions, where the browser has them)
    const f = () => {
      const next = parseRoute()
      const d = document as Document & { startViewTransition?: (cb: () => void) => unknown }
      if (!d.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) { setRoute(next); return }
      const back = next.view === 'home'
      document.documentElement.dataset.nav = back ? 'back' : 'forward'
      d.startViewTransition(() => { flushSync(() => setRoute(next)); scrollTo(0, 0) })
    }
    addEventListener('hashchange', f); return () => removeEventListener('hashchange', f)
  }, [])
  useEffect(() => { if (route.view === 'home' || route.view === 'stt') { store.all().then(setAll); player.pause() } }, [route.view])
  const docId = route.view === 'doc' ? route.id : ''
  useEffect(() => {
    if (!docId) { setDoc(null); return }
    setMissing(false)
    store.get(docId).then(d => {
      if (!d) { setMissing(true); return }
      setDoc(d)
      setStarted(d.pos > 0)
    })
    scrollTo(0, 0)
  }, [docId])

  // typing in Check text shouldn't wait for a whole book to be re-read after every key
  const text = useDeferredValue(doc?.text ?? '')
  const blocks = useMemo(() => (text ? parseBlocks(text) : []), [text, settings.dict])
  const sentences = useMemo(() => toSentences(blocks), [blocks])
  const loadedFor = useRef('')
  useEffect(() => {
    // wait until the sentences are from this document's current text (they lag a moment while you type)
    if (!doc || text !== doc.text) return
    // same document, edited text: keep the place
    const at = loadedFor.current === doc.id ? Math.min(player.st.i, sentences.length - 1) : doc.pos
    const same = loadedFor.current === doc.id
    const was = same && player.st.playing
    loadedFor.current = doc.id
    player.load(sentences, at, doc.title)
    if (was) player.play(at)
  }, [sentences])

  const create = async (text: string, source: Doc['source'], title?: string, pages?: number, url?: string) => {
    // converted documents arrive already in the editable format; pasted and plain text gets tidied first
    const md = source === 'paste' || source === 'text' ? cleanText(text) : text
    const d: Doc = { id: uid(), title: (title || titleFrom(md)).slice(0, 140), text: md, source, pages, url, created: Date.now(), opened: Date.now(), pos: 0, total: 0 }
    await store.put(d)
    // short things open on Check text so you can fix them first; books and long reports go straight to listening
    go({ view: 'doc', id: d.id, tab: source === 'sample' || md.length > 40_000 ? 'listen' : 'check' })
  }

  const failed = (e: any, name: string) => {
    setBusy(null)
    setFail({ code: e?.code ?? 'broken', message: e?.message ?? String(e), name })
  }

  /** Any document's bytes → a new doc. `kind` comes from sniffing the bytes, not the name. */
  const openData = async (buf: ArrayBuffer, kind: Kind, name: string, opts: { url?: string; charset?: string; file?: string } = {}) => {
    try {
      if (kind === 'pdf') {
        setBusy({ label: 'Opening the PDF…', frac: 0.02 })
        const { pdfToText, PdfError } = await import('./lib/pdf.ts')
        try {
          const r = await pdfToText(buf.slice(0), (d, t) => setBusy({ label: `Reading page ${d} of ${t}…`, frac: d / t }))
          setBusy(null)
          return create(r.text, 'pdf', r.title || name, r.pages, opts.url)
        } catch (e) {
          if (!(e instanceof PdfError) || e.code !== 'scanned') throw e
        }
        // a scan: read the pictures of the pages instead
        const { ocrPdf } = await import('./lib/ocr.ts')
        const r = await ocrPdf(buf, (l, f) => setBusy({ label: l, frac: f }))
        setBusy(null)
        if (r.text.replace(/\W/g, '').length < 20) throw Object.assign(new Error('no words'), { code: 'scanned' })
        return create(r.text, 'scan', headingOf(r.text) || name, r.pages, opts.url)
      }
      if (kind === 'docx' || kind === 'pptx' || kind === 'epub' || kind === 'odt') {
        setBusy({ label: kind === 'epub' ? 'Opening the book…' : kind === 'pptx' ? 'Reading the slides…' : 'Reading the document…', frac: 0.3 })
        const r = formats[kind](buf)
        setBusy(null)
        return create(r.text, kind, r.title || name, r.pages, opts.url)
      }
      if (kind === 'html') {
        setBusy({ label: 'Finding the article…', frac: 0.4 })
        const html = new TextDecoder(opts.charset || sniffCharset(buf)).decode(buf)
        const r = await formats.webPage(html, opts.url)
        setBusy(null)
        return create(r.text, 'web', r.title || name, undefined, opts.url)
      }
      if (kind === 'text') return create(new TextDecoder(opts.charset || 'utf-8').decode(buf), 'text', name, undefined, opts.url)
      if (kind === 'image') return openImages([new Blob([buf])], name, opts.file)
      if (kind === 'doc') throw Object.assign(new Error('old'), { code: 'old-office' })
      throw Object.assign(new Error('unknown'), { code: 'unsupported' })
    } catch (e: any) { failed(e, opts.url ?? opts.file ?? name) }
  }

  const openImages = async (files: Blob[], name: string, file = name) => {
    try {
      const { ocrImages } = await import('./lib/ocr.ts')
      const r = await ocrImages(files, (l, f) => setBusy({ label: l, frac: f }))
      setBusy(null)
      if (r.text.replace(/\W/g, '').length < 20) throw Object.assign(new Error('no words'), { code: 'no-text' })
      await create(r.text, 'scan', headingOf(r.text) || name, r.pages)
    } catch (e: any) { failed(e, file) }
  }

  const openFile = async (list: File[]) => {
    setFail(null)
    if (!list.length) return
    const f = list[0]
    const name = f.name.replace(/\.[^.]+$/, '')
    // several photos of pages at once: read them in the order they were picked
    if (list.length > 1) {
      const imgs = list.filter(x => x.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|heic|tiff?)$/i.test(x.name))
      if (imgs.length === list.length) return openImages(imgs, name, f.name)
      setNotice({ text: `I'll open “${f.name}”. To read several files, add them one at a time; several photos of pages can go in together.` })
    }
    if (isAudioName(f)) { setSttFile(f); return go({ view: 'stt' }) }
    if (f.size > 80 * 1024 * 1024) return failed({ code: 'big' }, f.name)
    // files that live in Google Drive, OneDrive or iCloud sometimes can't be read until they're on the phone
    let buf: ArrayBuffer
    try { buf = await f.arrayBuffer() }
    catch (e: any) { return failed({ code: 'unreadable', message: e?.message ?? '' }, f.name) }
    if (!buf.byteLength) return failed({ code: 'unreadable', message: 'empty' }, f.name)
    const kind = sniff(buf, f.name, f.type)
    // a recording or a video: write down what's said
    if (kind === 'audio') { setSttFile(f); return go({ view: 'stt' }) }
    await openData(buf, kind, name, { file: f.name })
  }

  const openLink = async (url: string) => {
    setFail(null)
    setBusy({ label: 'Fetching the page…', frac: 0.15 })
    try {
      const r = await fetch('/api/fetch?url=' + encodeURIComponent(url))
      if (!r.ok) {
        const b = await r.json().catch(() => null)
        throw Object.assign(new Error(b?.detail || `The page didn't load (${r.status}).`), { code: 'link' })
      }
      const buf = await r.arrayBuffer()
      const final = r.headers.get('X-Final-Url') || url
      const type = r.headers.get('Content-Type') || ''
      const charset = /charset=([\w-]+)/i.exec(type)?.[1]
      const name = decodeURIComponent(new URL(final).pathname.split('/').filter(Boolean).pop() ?? new URL(final).hostname)
      const kind = sniff(buf, name, type)
      await openData(buf, kind === 'unknown' && /html/.test(type) ? 'html' : kind, name.replace(/\.[^.]+$/, '') || new URL(final).hostname, { url: final, charset })
    } catch (e: any) {
      const offline = /Failed to fetch|NetworkError/i.test(String(e?.message))
      failed(offline ? { code: 'link', message: "You're offline, or the connection dropped." } : e, url)
    }
  }

  /** A finished transcript goes on the shelf, without leaving the transcribe page. */
  const saveTranscript = async (title: string, text: string) => {
    const d: Doc = { id: uid(), title: title.slice(0, 140) || 'Transcript', text, source: 'audio', created: Date.now(), opened: Date.now(), pos: 0, total: 0 }
    await store.put(d)
    return d.id
  }
  const updateTranscript = async (id: string, text: string) => {
    const d = await store.get(id)
    if (d && d.text !== text) await store.put({ ...d, text })
  }

  const remove = async (id: string) => {
    const d = all?.find(x => x.id === id)
    if (!d) return
    await store.remove(id)
    setAll(a => a?.filter(x => x.id !== id) ?? null)
    setNotice({ text: `Removed “${d.title}”.`, actions: [{ label: 'Undo', run: async () => { await store.put(d); setAll(await store.all()); setNotice(null) } }] })
  }

  const editText = (text: string) => setDoc(d => {
    if (!d) return d
    const n = { ...d, text }
    clearTimeout(saveT.current)
    saveT.current = window.setTimeout(() => store.put(n), 500)
    return n
  })

  const startExport = async () => {
    if (!doc || exp) return
    const ctl = new AbortController()
    setExp({ done: 0, total: sentences.length, seconds: 0, ctl })
    try {
      const blob = await exportMp3(sentences, settings.voice, p => setExp(x => x && { ...x, ...p }), ctl.signal)
      download(blob, doc.title)
      setNotice({ text: `Saved “${doc.title}.mp3” · ${Math.round(blob.size / 1048576 * 10) / 10} MB. Send it to your phone and play it anywhere.` })
    } catch (e: any) {
      if (e?.name !== 'AbortError') setNotice({ text: 'The MP3 stopped: ' + (e?.message || e) })
    }
    setExp(null)
  }

  /* ---------- "Share to Listen" from another app (Android) ---------- */
  useEffect(() => {
    if (!/^#\/app\/shared/.test(location.hash) || !('caches' in window)) return
    history.replaceState(null, '', '#/app')
    ;(async () => {
      const c = await caches.open('listen-share')
      const info = await (await c.match('/shared/info'))?.json().catch(() => null)
      const files: File[] = []
      for (let k = 0; k < (info?.files ?? 0); k++) {
        const r = await c.match('/shared/file-' + k)
        if (r) files.push(new File([await r.blob()], decodeURIComponent(r.headers.get('X-Name') || 'Shared file'), { type: r.headers.get('Content-Type') || '' }))
      }
      await Promise.all((await c.keys()).map(k => c.delete(k)))
      if (files.length) return openFile(files)
      // apps share links in any of the three fields, often with words around them
      const all = [info?.url, info?.text, info?.title].filter(Boolean).join(' ')
      const link = all.match(/https?:\/\/\S+/)?.[0]
      if (link) return openLink(link.replace(/[)\].,;!?'"”]+$/, ''))
      if (info?.text?.trim()) return create(info.text, 'paste', info.title || undefined)
    })().catch(() => {})
  }, [])

  /* ---------- keyboard ---------- */
  useEffect(() => {
    if (route.view !== 'doc' || route.tab !== 'listen') return
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input, textarea, [contenteditable]') || showSettings) return
      if (e.key === ' ') { e.preventDefault(); setStarted(true); player.toggle() }
      else if (e.key === 'ArrowRight') { e.preventDefault(); player.next() }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); player.prev() }
      else if (e.key === ']') change({ rate: Math.min(3, +(settings.rate + 0.25).toFixed(2)) })
      else if (e.key === '[') change({ rate: Math.max(0.75, +(settings.rate - 0.25).toFixed(2)) })
    }
    addEventListener('keydown', k)
    return () => removeEventListener('keydown', k)
  }, [route, showSettings, settings.rate])

  const dark = document.documentElement.dataset.theme === 'dark'
  const voiceName = KOKORO_VOICES.find(v => v.id === settings.voice)?.name ?? 'Voice'

  /* ---------- views ---------- */
  const top = (inner: React.ReactNode, lined = false) => (
    <header className={'top' + (lined ? ' lined' : '')}>
      {inner}
      <button className="ib theme-btn" onClick={() => change({ theme: dark ? 'light' : 'dark' })} aria-label={dark ? 'Paper theme' : 'Ink theme'}>{dark ? <Sun /> : <Moon />}</button>
      <button className="ib" onClick={() => setShowSettings(true)} aria-label="Voice and settings"><Gear /></button>
    </header>
  )

  let body: React.ReactNode
  if (route.view === 'home') {
    body = (
      <>
        {top(<><a className="mark" href="#/" aria-label="Listen, about"><Logo /></a><span className="sp" /><a className="btn-install btn-laptop" href="#/desktop"><Download /> Laptop app</a><InstallButton className="btn-install" /></>)}
        {fail ? (
          <div className="state">
            <BlankPage />
            <h2>{FAIL_TITLE[fail.code] ?? "I couldn't open that"}</h2>
            <p>{failText(fail)}</p>
            <button className="btn line" onClick={() => setFail(null)}>Try something else</button>
          </div>
        ) : (
          <Home docs={all} busy={busy} onText={t => create(t, 'paste')} onLink={openLink} onFile={openFile} onTranscribe={() => go({ view: 'stt' })} onSay={() => go({ view: 'say' })} onOpen={id => go({ view: 'doc', id, tab: 'listen' })} onRemove={remove} onSample={() => create(SAMPLE, 'sample', 'A short sample')} />
        )}
      </>
    )
  } else if (route.view === 'say') {
    body = (
      <>
        {top(<><button className="ib" onClick={() => go({ view: 'home' })} aria-label="Back"><Arrow /></button><span className="ttl">Say it</span><span className="sp" /></>)}
        <Say />
      </>
    )
  } else if (route.view === 'desktop') {
    body = (
      <>
        {top(<><button className="ib" onClick={() => go({ view: 'home' })} aria-label="Back"><Arrow /></button><span className="ttl">For your laptop</span><span className="sp" /></>)}
        <Desktop />
      </>
    )
  } else if (route.view === 'stt') {
    body = (
      <>
        {top(<><button className="ib" onClick={() => go({ view: 'home' })} aria-label="Back"><Arrow /></button><span className="ttl">Transcribe</span><span className="sp" /></>)}
        <Transcribe file={sttFile} onFileUsed={() => setSttFile(null)} onSave={saveTranscript} onUpdate={updateTranscript} onOpen={id => go({ view: 'doc', id, tab: 'listen' })} />
      </>
    )
  } else if (missing) {
    body = (<>{top(<><button className="ib" onClick={() => go({ view: 'home' })} aria-label="Back"><Arrow /></button><span className="sp" /></>)}
      <div className="state"><BlankPage /><h2>This one's gone</h2><p>It isn't on this device any more. Documents live in the browser you added them in.</p><button className="btn line" onClick={() => go({ view: 'home' })}>Back to your shelf</button></div></>)
  } else if (!doc) {
    body = top(<span className="sp" />)
  } else {
    const tab = route.tab
    const mins = Math.round(sentences.reduce((n, s) => n + s.text.length / 13.5 + s.pause / 1000, 0) / 60)
    const info = [doc.source === 'pdf' && doc.pages ? `${doc.pages} page${doc.pages > 1 ? 's' : ''}` : '', `${sentences.length.toLocaleString()} sentences`, `about ${mins < 1 ? 'a minute' : mins < 60 ? mins + ' min' : Math.floor(mins / 60) + ' h ' + (mins % 60) + ' min'} at 1×`].filter(Boolean).join(' · ')
    body = (
      <>
        {top(<>
          <button className="ib" onClick={() => go({ view: 'home' })} aria-label="Back to your shelf"><Arrow /></button>
          <span className="dtitle">{doc.title}</span>
          <div className="tabs" role="group" aria-label="View">
            <button aria-pressed={tab === 'listen'} onClick={() => go({ view: 'doc', id: doc.id, tab: 'listen' })}>Listen</button>
            <button aria-pressed={tab === 'check'} onClick={() => go({ view: 'doc', id: doc.id, tab: 'check' })}>Check<span className="hide-sm"> text</span></button>
          </div>
          <button className="btn line small dl-top" onClick={startExport} disabled={!!exp}><Download width={18} height={18} /><span>{exp ? 'Making MP3…' : 'Download MP3'}</span></button>
        </>, true)}
        {sentences.length === 0 ? (
          <div className="state"><BlankPage /><h2>Nothing to read yet</h2><p>There's no text left after tidying up. Add some in Check text.</p><button className="btn line" onClick={() => go({ view: 'doc', id: doc.id, tab: 'check' })}>Open Check text</button></div>
        ) : tab === 'listen' ? (
          <Reader title={doc.title} info={info} blocks={blocks} sentences={sentences} st={st} started={started} left={fmtLeft(player.remaining())} onExport={startExport} exporting={!!exp}
            voice={settings.voice} rate={settings.rate} dict={settings.dict}
            onDict={d => { change({ dict: d }); setNotice({ text: d.length >= settings.dict.length ? 'Saved. I’ll say it that way everywhere from now on.' : 'Removed that pronunciation.' }) }}
            onPick={i => { setStarted(true); player.st.playing ? player.seek(i) : player.play(i) }} />
        ) : (
          <>
            {doc.pos === 0 && !started && <div className="check" style={{ paddingBottom: 0, display: 'block' }}><p className="lede" style={{ margin: '0 0 4px' }}>Here's what I found. Fix anything that looks off, then press play. <span className="hide-sm">On the right is everything I'll say differently from the page.</span></p></div>}
            <Check text={doc.text} sentences={sentences} onText={editText} onPick={i => { setStarted(true); go({ view: 'doc', id: doc.id, tab: 'listen' }); setTimeout(() => player.play(i), 60) }} />
          </>
        )}
        {sentences.length > 0 && (
          <PlayerBar st={st} total={sentences.length} left={player.remaining()} label={doc.title} load={load} voiceName={voiceName}
            onToggle={() => { setStarted(true); player.toggle() }} onPrev={() => player.prev()} onNext={() => player.next()} onSeek={i => { setStarted(true); player.seek(i) }}
            onRate={r => change({ rate: r })} onVoice={() => setShowSettings(true)} />
        )}
        {exp && (
          <div className="export" role="status">
            <b>Making your MP3</b>
            <p>{exp.done} of {exp.total} sentences · {Math.floor(exp.seconds / 60)} min {String(Math.round(exp.seconds % 60)).padStart(2, '0')} s of audio. Keep this tab open.</p>
            <div className="prog"><i style={{ width: (exp.done / exp.total) * 100 + '%' }} /></div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 10 }}><button className="btn ghost small" onClick={() => exp.ctl.abort()}>Stop</button></div>
          </div>
        )}
      </>
    )
  }

  return (
    <>
      {body}
      {notice && (
        <div className="notice" role="status">
          <div style={{ flex: 1 }}>
            <p>{notice.text}</p>
            {notice.actions && <div className="acts">{notice.actions.map(a => <button key={a.label} className="btn line small" onClick={a.run}>{a.label}</button>)}</div>}
          </div>
          <button className="ib" style={{ width: 32, height: 32 }} onClick={() => setNotice(null)} aria-label="Dismiss"><Close width={17} height={17} /></button>
        </div>
      )}
      {notice && !notice.sticky && <AutoHide key={notice.text} onHide={() => setNotice(null)} />}
      {showSettings && <Settings s={settings} load={load} sample={doc && sentences.length ? pickSample(sentences, st.i) : undefined} onChange={change} onClose={() => setShowSettings(false)} />}
    </>
  )
}

const FAIL_TITLE: Record<string, string> = {
  broken: 'This file looks damaged',
  scanned: 'I found no words in this PDF',
  'no-text': 'I found no words in that picture',
  locked: 'This file is locked',
  'old-office': 'This is an older Word or PowerPoint file',
  unsupported: "I can't read this kind of file",
  big: 'That file is too large',
  empty: "There's no text in this file",
  link: "I couldn't read that link",
  unreadable: "Your device didn't hand me the file",
  error: 'Something went wrong on my side',
}
function failText(f: { code: string; message: string; name: string }): string {
  switch (f.code) {
    case 'scanned': return `“${f.name}” is pictures of pages, and I couldn't make out any words in them. If it's a photo or a faint scan, a clearer copy usually works.`
    case 'no-text': return 'Try a sharper photo, taken straight on, in good light, with the page filling the frame.'
    case 'locked': return f.message + ' Open it in the app that made it, save a copy without the password, and drop that in.'
    case 'old-office': return `“${f.name}” uses the old .doc or .ppt format. Open it in Word, PowerPoint or Google Docs and save it as .docx or .pptx (or as a PDF), then drop that in.`
    case 'unsupported': return `I can read PDFs, Word (.docx), PowerPoint (.pptx), EPUB books, OpenDocument (.odt), web pages, plain text, and photos of pages. “${f.name}” isn't one of those.`
    case 'big': return 'The limit is 80 MB. Try splitting it, or saving it as a smaller PDF.'
    case 'empty': return `“${f.name}” opened, but there's no text in it to read.`
    case 'link': return f.message
    case 'unreadable': return `“${f.name}” is probably fine. It may still be in Google Drive, OneDrive or iCloud rather than on this device. Download it first (or open it in its app and choose Save to device), then pick it again.`
    case 'error': return `“${f.name}” is probably fine; I tripped over something in it. Try again, and if it keeps happening, the file may use a feature I don't handle yet. (${f.message})`
    case 'broken': return `“${f.name}” isn't a valid ${/\.pdf$/i.test(f.name) ? 'PDF' : 'file of its type'} inside. If it opens elsewhere, try saving a fresh copy (Print → Save as PDF works well) and drop that in.`
    default: return `Something went wrong while reading “${f.name}”. Try again. (${f.message})`
  }
}

/** The first heading of a recognised scan, if it found one: a better title than "IMG_2041". */
const headingOf = (md: string) => md.match(/^#{1,3} (.{3,90})$/m)?.[1]?.trim()

/** A web page's own <meta charset>, for pages whose server didn't say. */
function sniffCharset(buf: ArrayBuffer): string {
  const head = new TextDecoder('latin1').decode(buf.slice(0, 2048))
  const m = /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)
  try { if (m) { new TextDecoder(m[1]); return m[1] } } catch { /* unknown name */ }
  return 'utf-8'
}

/** A sentence from your document for the blind test: the one you're on, if it's a good length, or a nearby one. */
function pickSample(ss: { text: string; spoken: string }[], at: number): string {
  for (let d = 0; d < 40; d++) for (const k of [at + d, at - d]) {
    const t = ss[k]?.text
    if (t && t.length >= 70 && t.length <= 200 && !/[|`{}]/.test(t)) return t
  }
  return ss[at]?.text ?? ''
}

function fmtLeft(s: number) {
  const m = Math.round(s / 60)
  return m < 1 ? 'under a minute' : m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0') + ' min'
}

function AutoHide({ onHide }: { onHide: () => void }) {
  useEffect(() => { const t = setTimeout(onHide, 7000); return () => clearTimeout(t) }, [])
  return null
}

/** Audio and video files, known by name or type before reading them (they can be large). */
function isAudioName(f: File): boolean {
  return /^(audio|video)\//.test(f.type) || /\.(mp3|m4a|wav|wave|ogg|oga|opus|flac|aac|amr|3gp|weba|webm|mp4|m4v|mov|mkv|wma|aiff?)$/i.test(f.name)
}
