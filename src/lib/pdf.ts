// PDF → the editable text format, in reading order.
// Uses each piece of text's position and size to rebuild lines, columns, headings and paragraphs,
// and drops headers, footers and page numbers that repeat on every page.

// The "legacy" build carries its own copies of very new JavaScript features (Map.getOrInsert, Math.sumPrecise,
// Uint8Array.toHex…). The modern build needs a browser from 2025 or later, and on anything older every PDF
// failed and looked "damaged".
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
import { cleanText } from './structure.ts'
import { tidyChars } from './normalize.ts'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
export { pdfjs }

type Item = { str: string; x: number; y: number; w: number; size: number; mono: boolean }
type Line = { items: Item[]; x: number; y: number; right: number; size: number; text: string; mono: boolean; page: number }

export class PdfError extends Error {
  code: 'scanned' | 'locked' | 'broken' | 'empty' | 'error'
  constructor(code: PdfError['code'], message: string) { super(message); this.code = code }
}

export type PdfProgress = (done: number, total: number) => void

export async function pdfToText(file: ArrayBuffer, onProgress?: PdfProgress): Promise<{ title: string; text: string; pages: number }> {
  let doc: pdfjs.PDFDocumentProxy
  try {
    // stopAtErrors off: read past small faults in the file instead of giving up
    doc = await pdfjs.getDocument({ data: new Uint8Array(file), stopAtErrors: false }).promise
  } catch (e) {
    const name = (e as Error)?.name ?? ''
    const msg = String((e as Error)?.message || e)
    if (name === 'PasswordException' || /password/i.test(msg)) throw new PdfError('locked', 'This PDF is password-protected.')
    // only a file that really isn't a valid PDF is called damaged; anything else is our problem, so say what it was
    if (name === 'InvalidPDFException' || /invalid pdf|no pdf header|bad xref|unexpected end/i.test(msg)) throw new PdfError('broken', "This file doesn't open as a PDF.")
    throw new PdfError('error', msg.slice(0, 200))
  }
  const pages: { lines: Line[]; width: number; height: number }[] = []
  let skipped = 0
  for (let p = 1; p <= doc.numPages; p++) {
    // one bad page shouldn't lose the whole document: skip it and carry on
    try {
    const page = await doc.getPage(p)
    const vp = page.getViewport({ scale: 1 })
    const tc = await page.getTextContent()
    const items: Item[] = []
    for (const it of tc.items as any[]) {
      if (!('str' in it) || !it.str) continue
      const [a, b, , d, e, f] = it.transform as number[]
      const size = Math.hypot(a, b) || Math.abs(d) || it.height || 10
      if (Math.abs(b) > Math.abs(a) * 0.3) continue // rotated text (watermarks, side labels)
      const family = (tc.styles as any)[it.fontName]?.fontFamily ?? ''
      items.push({ str: tidyChars(it.str), x: e, y: f, w: it.width, size, mono: /mono|courier|consol/i.test(family + ' ' + it.fontName) })
    }
    pages.push({ lines: toLines(items, p), width: vp.width, height: vp.height })
    page.cleanup()
    } catch (e) {
      skipped++
      console.warn(`Listen: skipped page ${p}`, e)
    }
    onProgress?.(p, doc.numPages)
  }
  if (skipped === doc.numPages) throw new PdfError('error', "None of the pages could be read.")
  const meta = await doc.getMetadata().catch(() => null)
  const chars = pages.reduce((n, p) => n + p.lines.reduce((m, l) => m + l.text.length, 0), 0)
  if (chars < Math.max(40, doc.numPages * 25)) throw new PdfError('scanned', 'This PDF is pictures of pages, so there is no text in it to read.')

  dropRepeats(pages)
  const ordered = pages.map(p => readingOrder(p.lines, p.width))
  const body = bodySize(ordered.flat())
  const md = toMarkdown(ordered, body)
  const infoTitle = (meta?.info as any)?.Title as string | undefined
  const firstHeading = md.match(/^#{1,3} (.+)$/m)?.[1]
  await (doc as any).cleanup?.()
  return { title: (infoTitle && infoTitle.length > 3 && !/^(untitled|microsoft word|slide ?\d*)/i.test(infoTitle) ? infoTitle : firstHeading) ?? '', text: md, pages: pages.length }
}

/* items → lines */
function toLines(items: Item[], page: number): Line[] {
  items.sort((a, b) => b.y - a.y || a.x - b.x)
  const lines: Line[] = []
  for (const it of items) {
    const line = lines.find(l => Math.abs(l.y - it.y) < Math.min(l.size, it.size) * 0.5 && overlapsGap(l, it))
    if (line) { line.items.push(it); line.size = Math.max(line.size, it.size) }
    else lines.push({ items: [it], x: 0, y: it.y, right: 0, size: it.size, text: '', mono: false, page })
  }
  for (const l of lines) {
    l.items.sort((a, b) => a.x - b.x)
    let text = '', prevEnd = -Infinity
    for (const it of l.items) {
      const gap = it.x - prevEnd
      if (text && gap > it.size * 0.18 && !/\s$/.test(text) && !/^\s/.test(it.str)) text += gap > it.size * 2.2 ? '   ' : ' '
      text += it.str
      prevEnd = it.x + it.w
    }
    l.text = text.replace(/[ \t]+$/, '')
    l.x = l.items[0].x
    l.right = prevEnd
    l.mono = l.items.filter(i => i.mono).length > l.items.length / 2
    // the body size is the most common size in the line, not the biggest (drop caps, superscripts)
    l.size = l.items.reduce((best, i) => (i.str.length > best.n ? { s: i.size, n: i.str.length } : best), { s: l.size, n: 0 }).s
  }
  return lines.filter(l => l.text.trim())
}
// Two items on the same baseline but far apart may belong to different columns; keep them apart later.
function overlapsGap(_l: Line, _it: Item) { return true }

/* headers, footers and page numbers */
function dropRepeats(pages: { lines: Line[]; height: number }[]) {
  const key = (t: string) => t.toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ').trim()
  const counts = new Map<string, number>()
  const edge = (l: Line, h: number) => l.y > h * 0.9 || l.y < h * 0.1
  for (const p of pages) {
    const seen = new Set<string>()
    for (const l of p.lines) if (edge(l, p.height)) { const k = key(l.text); if (!seen.has(k)) { seen.add(k); counts.set(k, (counts.get(k) ?? 0) + 1) } }
  }
  const need = Math.max(2, Math.ceil(pages.length * 0.4))
  for (const p of pages) {
    p.lines = p.lines.filter(l => {
      if (!edge(l, p.height)) return true
      const t = l.text.trim()
      if (/^(?:page\s*)?[-–—]?\s*\d{1,4}\s*[-–—]?(?:\s*(?:of|\/)\s*\d{1,4})?$/i.test(t)) return false
      if (/^[ivxlc]{1,6}$/i.test(t)) return false
      return pages.length < 3 || (counts.get(key(t)) ?? 0) < need
    })
  }
}

/* two-column pages: read the left column, then the right */
function readingOrder(lines: Line[], width: number): Line[] {
  if (lines.length < 12) return lines
  // split lines that contain a wide gap in the middle (left and right column on the same baseline)
  const split: Line[] = []
  for (const l of lines) {
    let cut = -1
    for (let k = 1; k < l.items.length; k++) {
      const gapStart = l.items[k - 1].x + l.items[k - 1].w, gapEnd = l.items[k].x
      if (gapEnd - gapStart > l.size * 1.5 && gapStart > width * 0.3 && gapEnd < width * 0.72) { cut = k; break }
    }
    if (cut < 0) { split.push(l); continue }
    const mk = (items: Item[]): Line => ({ ...l, items, x: items[0].x, right: items[items.length - 1].x + items[items.length - 1].w, text: items.map(i => i.str).join(' ').replace(/\s+/g, ' ').trim() })
    split.push(mk(l.items.slice(0, cut)), mk(l.items.slice(cut)))
  }
  // find a gutter: an x band in the middle that almost no line crosses
  const bins = new Array(100).fill(0)
  for (const l of split) for (let b = Math.floor((l.x / width) * 100); b <= Math.min(99, Math.floor((l.right / width) * 100)); b++) bins[b]++
  let gutter = -1, low = Infinity
  for (let b = 35; b <= 65; b++) if (bins[b] < low) { low = bins[b]; gutter = b }
  const left = split.filter(l => l.right <= (gutter / 100) * width + 2)
  const right = split.filter(l => l.x >= (gutter / 100) * width - 2)
  const twoCol = low <= split.length * 0.08 && left.length >= 6 && right.length >= 6
  if (!twoCol) return split
  const gx = (gutter / 100) * width
  const spans = (l: Line) => l.x < gx - 2 && l.right > gx + 2
  // read in vertical bands separated by full-width lines (titles, figures)
  const out: Line[] = []
  const sorted = [...split].sort((a, b) => b.y - a.y)
  let band: Line[] = []
  const flush = () => {
    out.push(...band.filter(l => l.right <= gx + 2).sort((a, b) => b.y - a.y), ...band.filter(l => l.x >= gx - 2 && !(l.right <= gx + 2)).sort((a, b) => b.y - a.y))
    band = []
  }
  for (const l of sorted) { if (spans(l)) { flush(); out.push(l) } else band.push(l) }
  flush()
  return out
}

function bodySize(lines: Line[]): number {
  const by = new Map<number, number>()
  for (const l of lines) { const k = Math.round(l.size * 2) / 2; by.set(k, (by.get(k) ?? 0) + l.text.length) }
  return [...by.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 11
}

/* lines → editable text */
function toMarkdown(pages: Line[][], body: number): string {
  const out: string[] = []
  let prev: Line | null = null
  let gaps: number[] = []
  for (const lines of pages) for (let i = 1; i < lines.length; i++) {
    const g = lines[i - 1].y - lines[i].y
    if (g > 0 && g < body * 3) gaps.push(g)
  }
  gaps.sort((a, b) => a - b)
  const lineGap = gaps[Math.floor(gaps.length * 0.4)] ?? body * 1.3
  let inCode = false
  for (const lines of pages) {
    for (const l of lines) {
      const t = l.text.trim()
      const heading = l.size >= body * 1.18 && t.length <= 120 && !/[.,;]$/.test(t)
      const newBlock = !prev || prev.page !== l.page && !continues(prev, l) || (prev.y - l.y) > lineGap * 1.45 || (prev.y < l.y && prev.page === l.page)
      if (l.mono) {
        if (!inCode) { out.push('', '```'); inCode = true }
        out.push(' '.repeat(Math.max(0, Math.round((l.x - minX(lines)) / (l.size * 0.6)))) + t)
        prev = l; continue
      }
      if (inCode) { out.push('```', ''); inCode = false }
      if (heading) {
        const lvl = l.size >= body * 1.7 ? '#' : '##'
        // a heading that wraps onto a second line stays one heading
        const lastH = out[out.length - 1] === '' ? out.length - 2 : out.length - 1
        if (prev && prev.page === l.page && out[lastH]?.startsWith(lvl + ' ') && Math.abs(prev.size - l.size) < 0.6 && prev.y - l.y > 0 && prev.y - l.y < l.size * 1.7) out[lastH] += ' ' + t
        else out.push('', `${lvl} ${t}`, '')
        prev = l; continue
      }
      const bullet = /^([•◦▪‣●○■□➢➤►▶✓✔-]|\d{1,3}[.)]|[a-z][.)])\s/.test(t)
      if (newBlock || bullet) out.push('')
      out.push(t)
      prev = l
    }
  }
  if (inCode) out.push('```')
  return cleanText(out.join('\n'), { pdf: true })
}
const minX = (lines: Line[]) => Math.min(...lines.map(l => l.x))
/** A paragraph that runs on across a page or column break. */
function continues(a: Line, b: Line) {
  const x = a.text.trim(), y = b.text.trim()
  if (/^[a-z(]/.test(y)) return true
  if (/\b(?:Dr|Mr|Mrs|Ms|Prof|St|No|Fig|vs|e\.g|i\.e|cf)\.$/i.test(x)) return true
  return !/[.!?:"”')\]]$/.test(x) && !/^[•◦▪‣●-]|^\d{1,3}[.)]\s/.test(y)
}
