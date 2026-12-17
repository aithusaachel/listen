import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Block, Sentence } from '../lib/structure.ts'
import type { PlayerState } from '../engine/player.ts'
import { Download, Follow } from './icons.tsx'
import { WordFix, type WordTarget } from './WordFix.tsx'
import type { Settings } from '../lib/store.ts'

type Props = { title: string; info: string; blocks: Block[]; sentences: Sentence[]; onPick: (i: number) => void }

/** Documents longer than this are drawn a piece at a time, starting where you are. */
const CHUNKED_FROM = 1500
const CHUNK_BLOCKS = 60

type Ctx = { blocks: Block[]; byBlock: Map<number, Sentence[]>; onPick: (i: number) => void; same: boolean }

function sentenceEl(s: Sentence, onPick: (i: number) => void) {
  return (
    <span key={s.i} className="s" data-i={s.i} onClick={() => onPick(s.i)}>
      {s.words.map((w, k) => <span key={k} className="w">{w}{k < s.words.length - 1 ? ' ' : ''}</span>)}
    </span>
  )
}
const runOf = (c: Ctx, b: number) => (c.byBlock.get(b) ?? []).flatMap((s, k, a) => k < a.length - 1 ? [sentenceEl(s, c.onPick), ' '] : [sentenceEl(s, c.onPick)])

function blockEl(c: Ctx, b: Block, bi: number) {
  const { byBlock, onPick } = c
  const run = (x: number) => runOf(c, x)
  if (c.same && bi === 0) return null
  if (b.kind === 'h') return b.level <= 2 ? <h2 key={bi}>{run(bi)}</h2> : <h3 key={bi}>{run(bi)}</h3>
  if (b.kind === 'p') return <p key={bi}>{run(bi)}</p>
  if (b.kind === 'quote') return <blockquote key={bi}>{run(bi)}</blockquote>
  if (b.kind === 'li') return <div key={bi} className="li" data-depth={b.depth}><span className="mk">{b.ordered ? b.marker : '•'}</span><span>{run(bi)}</span></div>
  if (b.kind === 'code') {
    const ss = byBlock.get(bi) ?? []
    return <pre key={bi}>{b.lines.map((l, k) => {
      const s = ss.find(x => x.sub === k)
      return <span key={k}>{s ? <span className="s" data-i={s.i} onClick={() => onPick(s.i)}><span className="w">{l || ' '}</span></span> : l}{'\n'}</span>
    })}</pre>
  }
  if (b.kind === 'table') {
    const ss = byBlock.get(bi) ?? []
    return <table key={bi}><tbody>{b.rows.map((r, k) => {
      const s = ss.find(x => x.sub === k)
      const Cell = k === 0 && ss[0]?.spoken.startsWith('A table') ? 'th' : 'td'
      return <tr key={k} className={s ? 's' : ''} data-i={s?.i} onClick={s ? () => onPick(s.i) : undefined}>{r.map((c, j) => <Cell key={j}>{c}</Cell>)}</tr>
    })}</tbody></table>
  }
  return null
}

/** One piece of a long document. Once drawn it never changes, so React skips it on later updates. */
const Chunk = memo(function Chunk({ ctx, c, drawn }: { ctx: Ctx; c: number; drawn: boolean }) {
  const from = c * CHUNK_BLOCKS
  const bs = ctx.blocks.slice(from, from + CHUNK_BLOCKS)
  if (!drawn) {
    // a stand-in about as tall as the text will be, so the scroll bar and your place stay put
    const chars = bs.reduce((n, b) => n + ('text' in b ? b.text.length : b.kind === 'code' ? b.lines.join('').length : 400), 0)
    return <div className="chunk wait" style={{ height: Math.round(chars / 60) * 31 + bs.length * 18 }} />
  }
  return <section className="chunk">{bs.map((b, k) => blockEl(ctx, b, from + k))}</section>
})

/** The page itself. Rendered once; the moving highlight is applied straight to the DOM so it stays smooth.
 * A long book is drawn in pieces: the part you're at first, the rest a piece at a time in the background,
 * so it opens at once even on a phone. Pieces off screen cost almost nothing to lay out (content-visibility). */
const Page = memo(function Page({ title, info, blocks, sentences, onPick, startAt, onDrawn }: Props & { startAt: number; onDrawn: () => void }) {
  const same = blocks[0]?.kind === 'h' && (blocks[0] as { text: string }).text.trim().toLowerCase() === title.trim().toLowerCase()
  const ctx = useMemo<Ctx>(() => {
    const byBlock = new Map<number, Sentence[]>()
    for (const s of sentences) { const a = byBlock.get(s.block) ?? []; a.push(s); byBlock.set(s.block, a) }
    return { blocks, byBlock, onPick, same }
  }, [blocks, sentences, onPick, same])
  const run = (b: number) => runOf(ctx, b)
  const block = (b: Block, bi: number) => blockEl(ctx, b, bi)

  const chunked = sentences.length > CHUNKED_FROM
  const chunks = chunked ? Math.ceil(blocks.length / CHUNK_BLOCKS) : 1
  const first = chunked ? Math.floor((sentences[Math.min(startAt, sentences.length - 1)]?.block ?? 0) / CHUNK_BLOCKS) : 0
  const [drawn, setDrawn] = useState<Set<number>>(() => new Set([0, first - 1, first, first + 1].filter(c => c >= 0 && c < chunks)))
  // a different document (or edited text): start over from where you are
  const forDoc = useRef(sentences)
  if (forDoc.current !== sentences) { forDoc.current = sentences; const n = new Set([0, first - 1, first, first + 1].filter(c => c >= 0 && c < chunks)); if (n.size !== drawn.size || [...n].some(c => !drawn.has(c))) setDrawn(n) }
  // then the rest, nearest first, one piece per idle moment
  useEffect(() => {
    if (!chunked || drawn.size >= chunks) return
    const order = Array.from({ length: chunks }, (_, c) => c).filter(c => !drawn.has(c)).sort((a, b) => Math.abs(a - first) - Math.abs(b - first))
    const idle = (window as any).requestIdleCallback ?? ((f: () => void) => setTimeout(f, 30))
    const cancel = (window as any).cancelIdleCallback ?? clearTimeout
    const h = idle(() => setDrawn(d => new Set(d).add(order[0])), { timeout: 400 })
    return () => cancel(h)
  }, [drawn, chunked, chunks, first])
  useLayoutEffect(() => { onDrawn() }, [drawn, sentences])

  if (!chunked) return (
    <>
      {same ? <h1 className="doc-h">{run(0)}</h1> : <h1 className="doc-h">{title}</h1>}
      {info && <div className="info">{info}</div>}
      {blocks.map(block)}
    </>
  )
  return (
    <>
      {same ? <h1 className="doc-h">{run(0)}</h1> : <h1 className="doc-h">{title}</h1>}
      {info && <div className="info">{info}</div>}
      {Array.from({ length: chunks }, (_, c) => <Chunk key={c} ctx={ctx} c={c} drawn={drawn.has(c)} />)}
    </>
  )
})

function Outline({ blocks, sentences, st, left, onPick, onExport, exporting }: { blocks: Block[]; sentences: Sentence[]; st: PlayerState; left: string; onPick: (i: number) => void; onExport: () => void; exporting: boolean }) {
  const heads = useMemo(() => {
    const firstOf = new Map<number, number>()
    for (const s of sentences) if (!firstOf.has(s.block)) firstOf.set(s.block, s.i)
    return blocks.map((b, bi) => b.kind === 'h' ? { text: b.text, level: b.level, i: firstOf.get(bi) ?? -1 } : null)
      .filter((h): h is { text: string; level: number; i: number } => !!h && h.i >= 0)
  }, [blocks, sentences])
  const cur = [...heads].reverse().find(h => h.i <= st.i)
  const pct = sentences.length > 1 ? Math.round((st.i / (sentences.length - 1)) * 100) : 0
  return (
    <nav className="rail left" aria-label="Contents">
      <div className="pct"><b>{pct}%</b><span>{left} left</span></div>
      <div className="prog"><i style={{ width: pct + '%' }} /></div>
      <button className="btn solid small dl" onClick={onExport} disabled={exporting}><Download width={18} height={18} /> {exporting ? 'Making MP3…' : 'Download MP3'}</button>
      {heads.length > 1 && <>
        <h5>In this document</h5>
        <ol>{heads.map(h => <li key={h.i} data-l={h.level}><button className={cur === h ? 'on' : ''} onClick={() => onPick(h.i)}>{h.text}</button></li>)}</ol>
      </>}
    </nav>
  )
}

const bareW = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '')
function Margin({ s, playing }: { s?: Sentence; playing: boolean }) {
  if (!s) return <aside className="rail right" />
  const seen = new Set(s.text.split(/\s+/).map(bareW))
  const differs = s.spoken.split(/\s+/).some(w => bareW(w) && !seen.has(bareW(w)))
  return (
    <aside className="rail right" aria-live="off">
      <h5>{playing ? 'Saying now' : 'Up next'}</h5>
      <p className="said-now">{s.spoken.split(/(\s+)/).map((w, k) => /\s/.test(w) || !bareW(w) || seen.has(bareW(w)) ? w : <ins key={k}>{w}</ins>)}</p>
      <p className="why">{differs ? 'Marked words are how I read what’s on the page. Wrong? Long-press (or right-click) the word to fix it.' : 'Read exactly as written.'}</p>
    </aside>
  )
}

export function Reader(p: Props & { st: PlayerState; started: boolean; left: string; onExport: () => void; exporting: boolean
  voice: string; rate: number; dict: Settings['dict']; onDict: (d: Settings['dict']) => void }) {
  const [fix, setFix] = useState<WordTarget | null>(null)
  const opened = useRef(0)
  const press = useRef<{ timer: number; x: number; y: number } | null>(null)
  /** Open the word card for the word under `el`, if it's an ordinary word in a sentence. */
  const openFix = (el: EventTarget | null) => {
    const w = (el as Element | null)?.closest?.('.w')
    const s = w?.closest('.s[data-i]') as HTMLElement | null
    if (!w || !s || w.closest('pre, table') || !w.textContent?.match(/[\p{L}\p{N}]/u)) return false
    opened.current = performance.now()
    setFix({ word: w.textContent.trim(), sentence: +s.dataset.i!, rect: w.getBoundingClientRect() })
    return true
  }
  const endPress = () => { if (press.current) { clearTimeout(press.current.timer); press.current = null } }
  // a long-press opens the word card; the tap that ends it mustn't also jump to the sentence
  const pickNow = useRef(p.onPick)
  pickNow.current = p.onPick
  // stable, so the page (which never needs to change while you listen) isn't redrawn on every word
  const [pick] = useState(() => (i: number) => { if (performance.now() - opened.current > 700) { setFollow(true); pickNow.current(i) } })
  const [startAt] = useState(() => p.st.i)
  const [drawnN, setDrawnN] = useState(0)
  const [onDrawn] = useState(() => () => setDrawnN(n => n + 1))
  const root = useRef<HTMLDivElement>(null)
  const els = useRef<HTMLElement[]>([])
  const last = useRef({ i: -1, w: -1 })
  const [follow, setFollow] = useState(true)
  const userScroll = useRef(0)

  // index sentence elements after each render of the page
  useLayoutEffect(() => {
    const a: HTMLElement[] = []
    root.current?.querySelectorAll<HTMLElement>('.s[data-i]').forEach(el => { a[+el.dataset.i!] = el })
    els.current = a
    last.current = { i: -1, w: -1 }
  }, [p.sentences, drawnN])

  // sentence and word state, straight to the DOM
  useLayoutEffect(() => {
    const { i, word } = p.st
    const a = els.current
    if (last.current.i !== i) {
      const lo = Math.min(Math.max(0, last.current.i), i), hi = Math.max(last.current.i, i)
      const from = last.current.i < 0 ? 0 : lo, to = last.current.i < 0 ? a.length - 1 : hi
      for (let k = from; k <= to; k++) { const el = a[k]; if (!el) continue; el.classList.toggle('past', k < i); el.classList.toggle('cur', k === i) }
      last.current.w = -1
    }
    const el = a[i]
    if (el) {
      el.classList.toggle('wait', p.st.waiting && p.st.playing)
      const ws = el.querySelectorAll('.w')
      if (word !== last.current.w || last.current.i !== i) ws.forEach((w, k) => { w.classList.toggle('on', k < word); w.classList.toggle('now', k === word && p.st.playing) })
    }
    if (last.current.i !== i && follow && el && p.started) {
      const r = el.getBoundingClientRect()
      const vh = innerHeight
      if (r.top < 90 || r.bottom > vh - 170) {
        const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
        // glide to the next sentence, but jump straight to a far one: a long smooth scroll gets thrown off
        // as the rest of a long book is drawn in around it
        const far = Math.abs(r.top) > vh * 2
        scrollTo({ top: scrollY + r.top - vh * 0.32, behavior: reduce || far ? 'auto' : 'smooth' })
        userScroll.current = performance.now()
      }
    }
    last.current = { i, w: word }
  }, [p.st, follow, p.started, drawnN])

  // if you scroll away yourself, stop following until you ask
  useEffect(() => {
    const off = () => { if (performance.now() - userScroll.current > 900 && p.st.playing) setFollow(false) }
    addEventListener('wheel', off, { passive: true }); addEventListener('touchmove', off, { passive: true })
    return () => { removeEventListener('wheel', off); removeEventListener('touchmove', off) }
  }, [p.st.playing])

  const back = () => {
    setFollow(true)
    const el = els.current[p.st.i]
    if (el) { userScroll.current = performance.now(); scrollTo({ top: scrollY + el.getBoundingClientRect().top - innerHeight * 0.32, behavior: 'smooth' }) }
  }

  return (
    <>
      <div className="layout">
        <Outline blocks={p.blocks} sentences={p.sentences} st={p.st} left={p.left} onPick={pick} onExport={p.onExport} exporting={p.exporting} />
        <article ref={root} className={'reader ' + (p.started ? 'on' : 'off')}
          onContextMenu={e => { if (openFix(e.target)) e.preventDefault() }}
          onPointerDown={e => {
            if (e.pointerType === 'mouse') return
            endPress()
            const t = e.target
            press.current = { x: e.clientX, y: e.clientY, timer: window.setTimeout(() => { press.current = null; if (openFix(t)) navigator.vibrate?.(8) }, 520) }
          }}
          onPointerMove={e => { if (press.current && Math.hypot(e.clientX - press.current.x, e.clientY - press.current.y) > 10) endPress() }}
          onPointerUp={endPress} onPointerCancel={endPress}>
          <Page title={p.title} info={p.info} blocks={p.blocks} sentences={p.sentences} onPick={pick} startAt={startAt} onDrawn={onDrawn} />
        </article>
        <Margin s={p.sentences[p.st.i]} playing={p.st.playing} />
      </div>
      {fix && <WordFix key={fix.sentence + fix.word + fix.rect.top} target={fix} voice={p.voice} rate={p.rate} dict={p.dict} onSave={p.onDict}
        onPlayFrom={i => { setFollow(true); p.onPick(i) }} onClose={() => setFix(null)} />}
      <button className={'follow' + (!follow && p.st.playing ? ' show' : '')} onClick={back}><Follow width={17} height={17} /> Back to the voice</button>
    </>
  )
}
