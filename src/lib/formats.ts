// Word, PowerPoint, EPUB, OpenDocument and web pages → the editable text format (see structure.ts).
// All of these are XML or HTML inside (most of them zipped), so each one comes down to walking a tree
// and writing headings, paragraphs, lists, quotes, code and tables in reading order.

import { unzipSync, strFromU8 } from 'fflate'
import { tidyChars } from './normalize.ts'

export class FormatError extends Error {
  code: 'broken' | 'empty' | 'locked' | 'unsupported'
  constructor(code: FormatError['code'], message: string) { super(message); this.code = code }
}

export type Converted = { title: string; text: string; pages?: number }

/* ------------------------------------------------------------------ */
/* shared                                                              */
/* ------------------------------------------------------------------ */

const xml = (s: string) => new DOMParser().parseFromString(s, 'application/xml')
/** Children of `el` with this local name, ignoring XML prefixes (w:p, a:p, text:p…). */
const kids = (el: Element, name: string) => Array.from(el.children).filter(c => c.localName === name)
const all = (el: Element | Document, name: string) => Array.from(el.getElementsByTagNameNS('*', name))
const one = (el: Element | Document, name: string) => all(el, name)[0] as Element | undefined

/** Squash whitespace inside one line of text, and tidy odd characters. */
const line = (s: string) => tidyChars(s).replace(/\s+/g, ' ').trim()
const lineOf = line
/** Table cells can't hold a pipe or a line break in the editable format. */
const cell = (s: string) => line(s).replace(/\|/g, '/')

function unzip(buf: ArrayBuffer): Record<string, Uint8Array> {
  try { return unzipSync(new Uint8Array(buf)) }
  catch { throw new FormatError('broken', "This file didn't open. It may be damaged, or not what its name says.") }
}
const text = (files: Record<string, Uint8Array>, path: string) => (files[path] ? strFromU8(files[path]) : '')

function finish(md: string[], title: string, pages?: number): Converted {
  const out = md.join('\n').replace(/\n{3,}/g, '\n\n').trim()
  if (out.replace(/[#>|`\-\s]/g, '').length < 2) throw new FormatError('empty', 'There is no text in this file to read.')
  return { title: title.trim() || (out.match(/^#{1,3} (.+)$/m)?.[1] ?? ''), text: out + '\n', pages }
}

/* ------------------------------------------------------------------ */
/* Word (.docx)                                                        */
/* ------------------------------------------------------------------ */

export function docx(buf: ArrayBuffer): Converted {
  const files = unzip(buf)
  if (files['EncryptionInfo'] || files['EncryptedPackage']) throw new FormatError('locked', 'This document is password-protected.')
  const main = text(files, 'word/document.xml')
  if (!main) throw new FormatError('broken', "This doesn't look like a Word document.")
  const doc = xml(main)
  const styles = xml(text(files, 'word/styles.xml') || '<x/>')
  // style id → heading level (Word lets people rename styles, so follow the outline level too)
  const level = new Map<string, number>()
  for (const st of all(styles, 'style')) {
    const id = st.getAttribute('w:styleId') ?? ''
    const name = (one(st, 'name')?.getAttribute('w:val') ?? id).toLowerCase()
    const outline = one(st, 'outlineLvl')?.getAttribute('w:val')
    const m = name.match(/^heading\s*(\d)/) || id.match(/^Heading(\d)/i)
    if (name === 'title' || id === 'Title') level.set(id, 1)
    else if (m) level.set(id, Math.min(3, +m[1] + 1))
    else if (outline != null && +outline < 3) level.set(id, +outline + 1)
    if (/quote/i.test(name)) level.set(id, -1)
  }
  const title = one(xml(text(files, 'docProps/core.xml') || '<x/>'), 'title')?.textContent ?? ''
  const md: string[] = []
  const boldStyles = new Set(all(styles, 'style').filter(st => { const r = one(st, 'rPr'); const b = r && kids(r, 'b')[0]; return !!b && !/^(0|false)$/.test(b.getAttribute('w:val') ?? '') }).map(st => st.getAttribute('w:styleId') ?? ''))
  // which lists are numbered: numId → abstractNum → the format at each level
  const numbering = xml(text(files, 'word/numbering.xml') || '<x/>')
  const abstractFmt = new Map<string, string[]>()
  for (const a of all(numbering, 'abstractNum')) {
    const fmts: string[] = []
    for (const l of kids(a, 'lvl')) fmts[+(l.getAttribute('w:ilvl') ?? 0)] = kids(l, 'numFmt')[0]?.getAttribute('w:val') ?? 'bullet'
    abstractFmt.set(a.getAttribute('w:abstractNumId') ?? '', fmts)
  }
  const numFmt = new Map<string, string[]>()
  for (const n of all(numbering, 'num')) numFmt.set(n.getAttribute('w:numId') ?? '', abstractFmt.get(kids(n, 'abstractNumId')[0]?.getAttribute('w:val') ?? '') ?? [])
  const counters = new Map<string, number>()
  // the style itself can carry the numbering (List Number)
  const styleNum = new Map<string, string>()
  for (const st of all(styles, 'style')) { const n = one(st, 'numId')?.getAttribute('w:val'); if (n) styleNum.set(st.getAttribute('w:styleId') ?? '', n) }

  const runs = (p: Element): string => {
    let s = ''
    const walk = (el: Element) => {
      for (const c of Array.from(el.children)) {
        const n = c.localName
        if (n === 't') s += c.textContent ?? ''
        else if (n === 'tab') s += ' '
        else if (n === 'br' || n === 'cr') s += ' '
        else if (n === 'noBreakHyphen') s += '-'
        else if (n === 'sym') s += ''
        else if (n === 'delText' || n === 'instrText' || n === 'footnoteReference' || n === 'endnoteReference' || n === 'commentReference') continue
        else if (n === 'del') continue // tracked deletion
        else walk(c)
      }
    }
    walk(p)
    return line(s)
  }

  const on = (rpr: Element | undefined, tag: string) => { const b = rpr && kids(rpr, tag)[0]; return !!b && !/^(0|false|none)$/.test(b.getAttribute('w:val') ?? '') }
  const allBold = (p: Element) => {
    const rs = all(p, 'r').filter(r => all(r, 't').some(t => (t.textContent ?? '').trim()))
    const pStyle = kids(p, 'pPr')[0] && kids(kids(p, 'pPr')[0], 'pStyle')[0]?.getAttribute('w:val')
    const styleBold = !!pStyle && boldStyles.has(pStyle)
    return rs.length > 0 && rs.every(r => { const rpr = kids(r, 'rPr')[0]; return on(rpr, 'b') || (styleBold && !(rpr && kids(rpr, 'b')[0])) })
  }

  const para = (p: Element) => {
    const t = runs(p)
    if (!t) return
    const ppr = kids(p, 'pPr')[0]
    const style = ppr ? kids(ppr, 'pStyle')[0]?.getAttribute('w:val') ?? '' : ''
    const lvl = level.get(style)
    const num = ppr ? kids(ppr, 'numPr')[0] : undefined
    if (lvl && lvl > 0 && t.length < 160) md.push('', '#'.repeat(lvl) + ' ' + t, '')
    // many documents make headings by hand: a short line, all in bold (or all capitals), on its own
    else if (!num && t.length <= 90 && !/[.,;:]$/.test(t) && /\p{L}/u.test(t) && (allBold(p) || (t.length > 3 && t === t.toUpperCase() && /\p{Lu}{3}/u.test(t))))
      md.push('', '## ' + t, '')
    else if (lvl === -1) md.push('', '> ' + t, '')
    else if (num || styleNum.has(style) || /^List/i.test(style)) {
      const ilvl = +(num ? kids(num, 'ilvl')[0]?.getAttribute('w:val') ?? 0 : 0)
      const id = (num ? kids(num, 'numId')[0]?.getAttribute('w:val') : undefined) ?? styleNum.get(style) ?? ''
      if (id === '0') { md.push('', t, ''); return } // numbering switched off
      const fmt = numFmt.get(id)?.[ilvl] ?? (/Number/i.test(style) ? 'decimal' : 'bullet')
      const depth = Math.min(2, ilvl)
      if (fmt === 'bullet' || fmt === 'none') { md.push('  '.repeat(depth) + '- ' + t); return }
      const key = id + ':' + ilvl
      const k = (counters.get(key) ?? 0) + 1
      counters.set(key, k)
      // a new list at a level above restarts the ones below it
      for (const c of counters.keys()) if (c.startsWith(id + ':') && +c.split(':')[1] > ilvl) counters.delete(c)
      const mark = fmt === 'lowerLetter' ? String.fromCharCode(96 + ((k - 1) % 26) + 1) : fmt === 'upperLetter' ? String.fromCharCode(64 + ((k - 1) % 26) + 1)
        : fmt === 'lowerRoman' ? roman(k) : fmt === 'upperRoman' ? roman(k).toUpperCase() : String(k)
      md.push('  '.repeat(depth) + mark + '. ' + t)
    } else md.push('', t, '')
  }

  const table = (tbl: Element) => {
    const rows = kids(tbl, 'tr').map(tr => kids(tr, 'tc').map(tc => cell(all(tc, 'p').map(runs).filter(Boolean).join(' '))))
      .filter(r => r.some(Boolean))
    if (!rows.length) return
    // a one-column "table" is just layout: read it as paragraphs
    if (rows.every(r => r.length === 1)) { rows.forEach(r => md.push('', r[0], '')); return }
    md.push('', ...rows.map(r => '| ' + r.join(' | ') + ' |'), '')
  }

  const body = one(doc, 'body')
  if (!body) throw new FormatError('broken', "This Word document has no body.")
  const walk = (el: Element) => {
    for (const c of Array.from(el.children)) {
      if (c.localName === 'p') para(c)
      else if (c.localName === 'tbl') table(c)
      else if (c.localName === 'sdt' || c.localName === 'sdtContent' || c.localName === 'customXml') walk(c)
    }
  }
  walk(body)
  return finish(md, title)
}

function roman(n: number): string {
  const r: [number, string][] = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']]
  let s = ''
  for (const [v, c] of r) while (n >= v) { s += c; n -= v }
  return s
}

/* ------------------------------------------------------------------ */
/* PowerPoint (.pptx)                                                  */
/* ------------------------------------------------------------------ */

export function pptx(buf: ArrayBuffer, opts: { notes?: boolean } = { notes: true }): Converted {
  const files = unzip(buf)
  if (files['EncryptionInfo']) throw new FormatError('locked', 'This presentation is password-protected.')
  // slide order comes from presentation.xml → its relationships
  const pres = xml(text(files, 'ppt/presentation.xml') || '<x/>')
  const rels = xml(text(files, 'ppt/_rels/presentation.xml.rels') || '<x/>')
  const target = new Map(all(rels, 'Relationship').map(r => [r.getAttribute('Id') ?? '', r.getAttribute('Target') ?? '']))
  let order = all(pres, 'sldId').map(s => target.get(s.getAttribute('r:id') ?? '') ?? '').filter(Boolean).map(t => 'ppt/' + t.replace(/^\/?ppt\//, '').replace(/^\.\.\//, ''))
  if (!order.length) order = Object.keys(files).filter(f => /^ppt\/slides\/slide\d+\.xml$/.test(f)).sort((a, b) => +a.match(/\d+/)![0] - +b.match(/\d+/)![0])
  if (!order.length) throw new FormatError('broken', "This doesn't look like a PowerPoint file.")
  const title = one(xml(text(files, 'docProps/core.xml') || '<x/>'), 'title')?.textContent ?? ''

  const paras = (el: Element) => all(el, 'p').map(p => {
    const t = line(all(p, 't').map(t => t.textContent ?? '').join(''))
    const lvl = +(kids(p, 'pPr')[0]?.getAttribute('lvl') ?? 0)
    return { t, lvl }
  }).filter(p => p.t)

  const md: string[] = []
  let shown = 0
  order.forEach((path, k) => {
    const s = xml(text(files, path) || '<x/>')
    if (s.documentElement.getAttribute('show') === '0') return // hidden slide
    let heading = ''
    const rest: { t: string; lvl: number; bullet: boolean }[] = []
    for (const sp of all(s, 'sp')) {
      const ph = one(sp, 'ph')?.getAttribute('type') ?? ''
      if (/^(sldNum|dt|ftr|hdr)$/.test(ph)) continue
      const ps = paras(sp)
      if (!ps.length) continue
      if (/^(title|ctrTitle)$/.test(ph) && !heading) { heading = ps.map(p => p.t).join(' '); continue }
      const bullets = ph === 'body' || (ph === '' && ps.length > 1)
      ps.forEach(p => rest.push({ ...p, bullet: bullets }))
    }
    const tables = all(s, 'tbl').map(tbl => all(tbl, 'tr').map(tr => all(tr, 'tc').map(tc => cell(all(tc, 't').map(t => t.textContent ?? '').join(' ')))))
      .filter(rows => rows.length)
    if (!rest.length && !heading && !tables.length) return
    shown++
    md.push('', `## ${heading || 'Slide ' + (k + 1)}`, '')
    for (const p of rest) md.push(...(p.bullet ? ['  '.repeat(Math.min(2, p.lvl)) + '- ' + p.t] : ['', p.t, '']))
    for (const rows of tables) md.push('', ...rows.map(r => '| ' + r.join(' | ') + ' |'), '')
    // speaker notes, if there are any, are often the real script
    if (opts.notes) {
      const rel = xml(text(files, path.replace(/slides\/(slide\d+\.xml)$/, 'slides/_rels/$1.rels')) || '<x/>')
      const n = all(rel, 'Relationship').find(r => /notesSlide/.test(r.getAttribute('Type') ?? ''))?.getAttribute('Target')
      if (n) {
        const notes = xml(text(files, 'ppt/' + n.replace(/^\.\.\//, '')) || '<x/>')
        const body = all(notes, 'sp').filter(sp => one(sp, 'ph')?.getAttribute('type') === 'body').flatMap(paras).map(p => p.t).join(' ')
        if (body) md.push('', '> Notes: ' + body, '')
      }
    }
  })
  if (!shown) throw new FormatError('empty', 'There is no text on these slides.')
  return finish(md, title, order.length)
}

/* ------------------------------------------------------------------ */
/* OpenDocument (.odt)                                                 */
/* ------------------------------------------------------------------ */

export function odt(buf: ArrayBuffer): Converted {
  const files = unzip(buf)
  const c = text(files, 'content.xml')
  if (!c) throw new FormatError('broken', "This doesn't look like an OpenDocument file.")
  const doc = xml(c)
  const md: string[] = []
  const say = (el: Element): string => {
    let s = ''
    for (const n of Array.from(el.childNodes)) {
      if (n.nodeType === 3) s += n.textContent
      else if (n.nodeType === 1) {
        const e = n as Element
        if (e.localName === 's') s += ' '.repeat(+(e.getAttribute('text:c') ?? 1))
        else if (e.localName === 'tab' || e.localName === 'line-break') s += ' '
        else if (e.localName === 'note' || e.localName === 'annotation') continue
        else s += say(e)
      }
    }
    return s
  }
  const walk = (el: Element, depth = -1) => {
    for (const c of Array.from(el.children)) {
      const n = c.localName
      if (n === 'h') { const t = line(say(c)); if (t) md.push('', '#'.repeat(Math.min(3, +(c.getAttribute('text:outline-level') ?? 1))) + ' ' + t, '') }
      else if (n === 'p') { const t = line(say(c)); if (t) md.push(depth >= 0 ? '  '.repeat(Math.min(2, depth)) + '- ' + t : '\n' + t + '\n') }
      else if (n === 'list') walk(c, depth + 1)
      else if (n === 'list-item' || n === 'section' || n === 'list-header') walk(c, depth)
      else if (n === 'table') {
        const rows = all(c, 'table-row').map(r => kids(r, 'table-cell').map(tc => cell(say(tc))))
        if (rows.length) md.push('', ...rows.map(r => '| ' + r.join(' | ') + ' |'), '')
      }
    }
  }
  const body = one(doc, 'text')
  if (body) walk(body)
  const title = one(xml(text(files, 'meta.xml') || '<x/>'), 'title')?.textContent ?? ''
  return finish(md, title)
}

/* ------------------------------------------------------------------ */
/* HTML (web pages and EPUB chapters)                                  */
/* ------------------------------------------------------------------ */

const SKIP = new Set(['figure', 'figcaption', 'script', 'style', 'noscript', 'template', 'svg', 'canvas', 'iframe', 'object', 'video', 'audio', 'button', 'input', 'select', 'textarea', 'form', 'nav', 'head', 'math'])
const BLOCK = new Set(['p', 'div', 'section', 'article', 'main', 'header', 'footer', 'aside', 'figure', 'figcaption', 'li', 'ul', 'ol', 'dl', 'dt', 'dd', 'blockquote', 'pre', 'table', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'br', 'tr', 'td', 'th', 'details', 'summary', 'address', 'center'])

/** An HTML element (a whole page, or the main article picked out of it) → the editable format. */
export function htmlToText(root: Element): string {
  // reference marks and editors' notes, as on Wikipedia: [12], [a], [citation needed], [edit]
  const line = (s: string) => lineOf(s.replace(/\[(?:\d{1,3}(?:[,–-]\d{1,3})*|[a-z]|note \d+|citation needed|clarification needed|edit|update|when\?|who\?|by whom\?|according to whom\?|dubious[^\]]*|failed verification|better source needed|page needed|verification needed)\s*\]/gi, ''))
  const md: string[] = []
  let buf = ''
  const flush = (prefix = '') => {
    const t = line(buf)
    buf = ''
    if (t) md.push('', prefix + t, '')
  }
  const inline = (el: Node): string => {
    let s = ''
    for (const n of Array.from(el.childNodes)) {
      if (n.nodeType === 3) s += n.textContent
      else if (n.nodeType === 1) {
        const e = n as Element, tag = e.localName
        if (SKIP.has(tag) || e.getAttribute('aria-hidden') === 'true' || e.hasAttribute('hidden')) continue
        if (tag === 'br') s += ' '
        else if (tag === 'img') s += ''
        else if (tag === 'sup' && /^\[?\d+\]?$/.test((e.textContent ?? '').trim())) continue // footnote markers
        else if (tag === 'rt' || tag === 'rp') continue
        else s += inline(e)
      }
    }
    return s
  }
  // inline() reads an element's children; hand it a stand-in parent so the element's own tag is checked too
  const wrap = (e: Element) => { const d = e.ownerDocument.createElement('span'); d.appendChild(e.cloneNode(true)); return d }
  const list = (el: Element, depth: number) => {
    const ordered = el.localName === 'ol'
    let k = +(el.getAttribute('start') ?? 1)
    for (const li of kids(el, 'li')) {
      const own = Array.from(li.childNodes).filter(n => !(n.nodeType === 1 && /^(ul|ol)$/.test((n as Element).localName)))
      const t = line(own.map(n => (n.nodeType === 1 ? inline(n) : n.textContent ?? '')).join(' '))
      if (t) md.push('  '.repeat(Math.min(2, depth)) + (ordered ? `${k}. ` : '- ') + t)
      k++
      for (const sub of Array.from(li.children)) if (/^(ul|ol)$/.test(sub.localName)) list(sub, depth + 1)
    }
    md.push('')
  }
  const walk = (el: Element) => {
    for (const n of Array.from(el.childNodes)) {
      if (n.nodeType === 3) { buf += n.textContent; continue }
      if (n.nodeType !== 1) continue
      const e = n as Element, tag = e.localName
      if (SKIP.has(tag) || e.getAttribute('aria-hidden') === 'true' || e.hasAttribute('hidden') || /^(navigation|banner|contentinfo|search)$/.test(e.getAttribute('role') ?? '')) continue
      if (!BLOCK.has(tag)) { buf += inline(el === e ? e : wrap(e)); continue }
      flush()
      const h = tag.match(/^h([1-6])$/)
      if (h) { const t = line(inline(e)); if (t) md.push('', '#'.repeat(Math.min(3, +h[1])) + ' ' + t, '') }
      else if (tag === 'ul' || tag === 'ol') list(e, 0)
      else if (tag === 'blockquote') { const t = line(inline(e)); if (t) md.push('', '> ' + t, '') }
      else if (tag === 'pre') {
        const lines = (e.textContent ?? '').replace(/\n+$/, '').split('\n')
        if (lines.some(l => l.trim())) md.push('', '```', ...lines, '```', '')
      } else if (tag === 'table') {
        const rows = Array.from(e.querySelectorAll('tr')).map(tr => Array.from(tr.children).filter(c => /^t[dh]$/.test(c.localName)).map(c => cell(inline(c))))
          .filter(r => r.some(Boolean))
        if (rows.length && rows.some(r => r.length > 1)) md.push('', ...rows.map(r => '| ' + r.join(' | ') + ' |'), '')
        else rows.forEach(r => md.push('', r.join(' '), ''))
      } else if (tag === 'dt') { const t = line(inline(e)); if (t) md.push('', t + (/[.:?!]$/.test(t) ? '' : ':'), '') }
      else if (tag === 'hr' || tag === 'br') { /* paragraph break only */ }
      else walk(e)
      flush()
    }
  }
  walk(root)
  flush()
  return md.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

/** A full web page → just the article, using Firefox's Reader View logic. */
export async function webPage(html: string, url = ''): Promise<Converted> {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  if (url) { const b = doc.createElement('base'); b.href = url; doc.head.prepend(b) }
  const pageTitle = line(doc.querySelector('meta[property="og:title"]')?.getAttribute('content') || doc.title || '')
  const { Readability } = await import('@mozilla/readability')
  const art = new Readability(doc.cloneNode(true) as Document, { charThreshold: 200 }).parse()
  let body: string
  if (art?.content) {
    const d = new DOMParser().parseFromString(art.content, 'text/html')
    body = htmlToText(d.body)
  } else body = htmlToText(doc.body)
  const title = line(art?.title || pageTitle)
  // the article usually repeats its own title as the first heading
  const md = body.replace(/^#{1,3} (.+)\n+/, (m, h: string) => (h.trim().toLowerCase() === title.toLowerCase() ? '' : m))
  return finish([title ? '# ' + title : '', '', art?.byline ? line(art.byline) : '', '', md], title)
}

/* ------------------------------------------------------------------ */
/* EPUB                                                                */
/* ------------------------------------------------------------------ */

export function epub(buf: ArrayBuffer): Converted {
  const files = unzip(buf)
  if (files['META-INF/encryption.xml'] && /EncryptedData/.test(text(files, 'META-INF/encryption.xml')) && !/obfuscation/i.test(text(files, 'META-INF/encryption.xml')))
    throw new FormatError('locked', 'This book is copy-protected (DRM), so its text is scrambled.')
  const container = xml(text(files, 'META-INF/container.xml') || '<x/>')
  const opfPath = one(container, 'rootfile')?.getAttribute('full-path')
  if (!opfPath || !files[opfPath]) throw new FormatError('broken', "This doesn't look like an EPUB book.")
  const base = opfPath.includes('/') ? opfPath.replace(/[^/]+$/, '') : ''
  const opf = xml(text(files, opfPath))
  const items = new Map(all(opf, 'item').map(i => [i.getAttribute('id') ?? '', { href: i.getAttribute('href') ?? '', type: i.getAttribute('media-type') ?? '', props: i.getAttribute('properties') ?? '' }]))
  const title = one(opf, 'title')?.textContent ?? ''
  const md: string[] = []
  for (const ref of all(opf, 'itemref')) {
    if (ref.getAttribute('linear') === 'no') continue
    const it = items.get(ref.getAttribute('idref') ?? '')
    if (!it || !/html/.test(it.type) || /\bnav\b/.test(it.props)) continue
    const path = resolve(base, decodeURIComponent(it.href.split('#')[0]))
    const src = text(files, path)
    if (!src) continue
    let d = new DOMParser().parseFromString(src, 'application/xhtml+xml')
    if (d.getElementsByTagName('parsererror').length) d = new DOMParser().parseFromString(src, 'text/html')
    const body = d.getElementsByTagName('body')[0]
    if (!body) continue
    const t = htmlToText(body)
    // skip covers, copyright pages and the like that are only a line or two of small print
    if (t.replace(/\s+/g, ' ').length < 40 && !/^#/.test(t)) continue
    md.push('', t, '')
  }
  return finish(md, title)
}

function resolve(base: string, href: string): string {
  const parts = (base + href).split('/')
  const out: string[] = []
  for (const p of parts) { if (p === '..') out.pop(); else if (p && p !== '.') out.push(p) }
  return out.join('/')
}

/* ------------------------------------------------------------------ */
/* which one?                                                          */
/* ------------------------------------------------------------------ */

export type Kind = 'pdf' | 'docx' | 'pptx' | 'epub' | 'odt' | 'html' | 'text' | 'image' | 'audio' | 'doc' | 'unknown'

/** Decide by the first bytes where we can, since file names and types are often wrong. */
export function sniff(buf: ArrayBuffer, name = '', type = ''): Kind {
  const b = new Uint8Array(buf.slice(0, 8))
  const head = String.fromCharCode(...b)
  const ext = (name.match(/\.([a-z0-9]+)$/i)?.[1] ?? '').toLowerCase()
  // PDFs may have a little junk before their header (some scanners and email programs add it)
  if (new TextDecoder('latin1').decode(buf.slice(0, 1024)).includes('%PDF-')) return 'pdf'
  if (b[0] === 0xd0 && b[1] === 0xcf) return ext === 'docx' || ext === 'pptx' ? ext : 'doc' // old Office, or an encrypted new one
  if (head.startsWith('PK')) {
    if (ext === 'docx' || ext === 'pptx' || ext === 'epub' || ext === 'odt') return ext
    // list the names without inflating anything
    const files: string[] = []
    try { unzipSync(new Uint8Array(buf), { filter: f => { files.push(f.name); return false } }) } catch { return 'unknown' }
    if (files.includes('word/document.xml')) return 'docx'
    if (files.includes('ppt/presentation.xml')) return 'pptx'
    if (files.includes('META-INF/container.xml')) return 'epub'
    if (files.includes('content.xml')) return 'odt'
    return 'unknown'
  }
  if (/^(png|jpe?g|webp|gif|bmp|heic|heif|tiff?)$/.test(ext) || type.startsWith('image/') || (b[0] === 0x89 && head.slice(1, 4) === 'PNG') || (b[0] === 0xff && b[1] === 0xd8)) return 'image'
  // recordings and videos: ID3 or MPEG frames, RIFF/WAVE, Ogg, FLAC, MP4/M4A ("ftyp"), WebM/Matroska, AMR
  const tag = String.fromCharCode(...b.slice(4, 8))
  if (head.startsWith('ID3') || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0 && b[1] !== 0xd8) || (head.startsWith('RIFF') && new TextDecoder('latin1').decode(buf.slice(8, 12)) === 'WAVE')
    || head.startsWith('OggS') || head.startsWith('fLaC') || (tag === 'ftyp' && !/^(hei|hev|mif|msf|avi)/.test(new TextDecoder('latin1').decode(buf.slice(8, 12)))) || (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) || head.startsWith('#!AMR')) return 'audio'
  if (/^(mp3|m4a|wav|ogg|oga|opus|flac|aac|amr|3gp|weba|webm|mp4|m4v|mov|mkv|wma|aiff?)$/.test(ext) || /^(audio|video)\//.test(type)) return 'audio'
  if (/^(html?|xhtml)$/.test(ext) || /html/.test(type)) return 'html'
  if (ext === 'pdf' || type === 'application/pdf') return 'pdf' // let the PDF reader say what's wrong with it
  if (/^(docx|pptx|epub|odt)$/.test(ext)) return ext as Kind
  if (/^(txt|md|markdown|text|csv|tsv|log|rtf)$/.test(ext) || type.startsWith('text/')) return 'text'
  return 'unknown'
}
