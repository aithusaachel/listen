// Pasted text → clean, editable text → blocks → sentences.
//
// The editable text uses a light, readable format so you can fix anything by hand:
//   # Heading        - bullet        1. numbered        > quote
//   ``` code ```     | table | row |  blank line = new paragraph

import { speakCode, speakProse, tidyChars, wordWeights } from './normalize.ts'

export type Block =
  | { kind: 'h'; level: number; text: string }
  | { kind: 'p'; text: string }
  | { kind: 'quote'; text: string }
  | { kind: 'li'; marker: string; ordered: boolean; text: string; depth: number }
  | { kind: 'code'; lines: string[] }
  | { kind: 'table'; rows: string[][] }

export type Sentence = {
  i: number
  block: number
  /** what's on the page */
  text: string
  /** what will be said */
  spoken: string
  /** displayed words and where each one ends on the 0..1 timeline of the sentence */
  words: string[]
  ends: number[]
  /** silence after this sentence, in ms at 1× speed */
  pause: number
  /** table row index, code line index, etc. */
  sub?: number
}

/* ------------------------------------------------------------------ */
/* Cleaning pasted text                                               */
/* ------------------------------------------------------------------ */

const BULLET = /^\s*(?:[•◦▪‣●○■□➢➤►▶✓✔→⁃]|[-*–—](?=\s))\s*/
const ORDERED = /^\s*((?:\d{1,3}|[a-zA-Z]|[ivxIVX]{1,5})[.)])\s+/
const PAGE_NO = /^\s*(?:[-–—]\s*)?(?:page\s*)?\d{1,4}(?:\s*(?:of|\/)\s*\d{1,4})?(?:\s*[-–—])?\s*$/i
const TERMINAL = /[.!?…:;"”')\]]$/

function looksLikeCode(line: string): boolean {
  const t = line.trim()
  if (!t) return false
  if (/^(def|class|import|from|return|if|elif|else|for|while|try|except|with|print|const|let|var|function|public|private|#include|using|SELECT|INSERT|UPDATE)\b/.test(t) && /[(:=;{]/.test(t)) return true
  if (/[;{}]\s*$/.test(t)) return true
  if (/^\s{4,}\S/.test(line) && /[=()[\]]/.test(t)) return true
  if (/^[\w.[\]]+\s*[+\-*/]?=\s*[\w.'"([{-]/.test(t) && /[()[\]]/.test(t) && t.split(' ').length < 12) return true
  return false
}

function splitCells(line: string): string[] | null {
  if (/\|/.test(line)) {
    const cells = line.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map(c => c.trim())
    return cells.length >= 2 ? cells : null
  }
  if (/\t/.test(line)) { const c = line.split(/\t+/).map(x => x.trim()).filter(Boolean); return c.length >= 2 ? c : null }
  const c = line.trim().split(/\s{3,}/)
  return c.length >= 2 ? c : null
}

/** Pasted text (from anywhere) → the editable format. */
export function cleanText(raw: string, opts: { pdf?: boolean } = {}): string {
  let s = tidyChars(raw).replace(/\r\n?/g, '\n').replace(/\t/g, '\t')
  // words split across lines: "seg-\nmentation" → "segmentation" (but keep "state-of-\nthe-art")
  s = s.replace(/([A-Za-z]{2,})-\n\s*([a-z]{2,})/g, (m, a: string, b: string) => /-/.test(a) ? `${a}-${b}` : a + b)
  const lines = s.split('\n')
  const out: string[] = []
  let group: string[] = []
  let inFence = false

  const flush = () => {
    if (!group.length) return
    out.push(...formatGroup(group, opts.pdf), '')
    group = []
  }
  for (const line of lines) {
    if (/^\s*```/.test(line)) { flush(); out.push('```'); inFence = !inFence; if (!inFence) out.push(''); continue }
    if (inFence) { out.push(line); continue }
    if (PAGE_NO.test(line)) continue
    if (!line.trim()) { flush(); continue }
    group.push(line.replace(/\s+$/, ''))
  }
  flush()
  return markHeadings(out.join('\n')).replace(/\n{3,}/g, '\n\n').trim() + '\n'
}

const ABBR_END = /\b(?:Dr|Mr|Mrs|Ms|Prof|St|Jr|Sr|vs|No|Fig|Eq|Vol|pp|e\.g|i\.e|cf|al|approx)\.$/i

function formatGroup(g: string[], pdf = false): string[] {
  // already in the editable format?
  if (g.every(l => /^\s*(#{1,3}\s|>\s?|\|)/.test(l) || BULLET.test(l) || ORDERED.test(l))) {
    return g.map(l => BULLET.test(l) ? l.replace(BULLET, m => ' '.repeat(Math.floor((m.match(/^\s*/)![0].length) / 2) * 2) + '- ') : l)
  }
  // table
  const cells = g.map(splitCells)
  if (g.length >= 2 && cells.every(Boolean)) {
    const n = cells[0]!.length
    if (cells.filter(c => Math.abs(c!.length - n) <= 1).length >= g.length * 0.8)
      return cells.filter(c => !c!.every(x => /^:?-{2,}:?$/.test(x))).map(c => '| ' + c!.join(' | ') + ' |')
  }
  // code
  if (g.filter(looksLikeCode).length >= Math.max(1, g.length * 0.6)) {
    const indent = Math.min(...g.map(l => l.match(/^\s*/)![0].length))
    return ['```', ...g.map(l => l.slice(indent)), '```']
  }
  // prose, lists: unwrap hard line breaks
  const longest = Math.max(...g.map(l => l.trim().length))
  const res: string[] = []
  let cur = '', lastLen = 0
  for (const raw of g) {
    const l = raw.trim()
    const isItem = BULLET.test(raw) || ORDERED.test(raw)
    // a short line ending a sentence usually ends a paragraph, unless it ends on an abbreviation
    // or the next line carries on in lower case. PDFs already mark paragraphs by spacing, so skip the guess there.
    const brokeHere = !pdf && !!cur && TERMINAL.test(cur) && longest > 45 && lastLen < longest * 0.72
      && !ABBR_END.test(cur) && /^["“'‘(\[\p{Lu}\d]/u.test(l)
    if (isItem || !cur || brokeHere) {
      if (cur) res.push(cur)
      if (BULLET.test(raw)) cur = ' '.repeat(Math.min(4, Math.floor(raw.match(/^\s*/)![0].length / 2) * 2)) + '- ' + raw.replace(BULLET, '')
      else cur = l
      lastLen = l.length
      continue
    }
    cur += ' ' + l
    lastLen = l.length
  }
  if (cur) res.push(cur)
  // separate paragraphs that were only split by a line break
  const out: string[] = []
  res.forEach((l, i) => {
    out.push(l)
    const next = res[i + 1]
    if (next && !BULLET.test(l) && !ORDERED.test(l) && !BULLET.test(next) && !ORDERED.test(next)) out.push('')
  })
  return out
}

/** A short standalone line followed by a paragraph is a heading. */
function markHeadings(md: string): string {
  const paras = md.split(/\n\n/)
  return paras.map((p, i) => {
    const t = p.trim()
    if (t.includes('\n') || /^(#|>|\||```|- |\d+[.)]\s)/.test(t)) return p
    const words = t.split(/\s+/)
    const next = paras[i + 1]?.trim() ?? ''
    const prev = paras[i - 1]?.trim() ?? ''
    if (words.length >= 2 && words.length <= 12 && t.length <= 90 && !/[.!?,;…]$/.test(t) && /^[\p{Lu}\d"“'‘]/u.test(t)
      && next.length > t.length && !/,$/.test(prev) && !/^(hi|hello|dear|hey|thanks|thank you|regards|best|cheers|sincerely)\b/i.test(t))
      return '## ' + t
    return p
  }).join('\n\n')
}

/* ------------------------------------------------------------------ */
/* Editable text → blocks                                              */
/* ------------------------------------------------------------------ */

export function parseBlocks(md: string): Block[] {
  const blocks: Block[] = []
  const lines = md.replace(/\r\n?/g, '\n').split('\n')
  let para: string[] = []
  const flushPara = () => { if (para.length) { blocks.push({ kind: 'p', text: para.join(' ').replace(/\s+/g, ' ').trim() }); para = [] } }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const t = line.trim()
    if (/^```/.test(t)) {
      flushPara()
      const code: string[] = []
      for (i++; i < lines.length && !/^\s*```/.test(lines[i]); i++) code.push(lines[i])
      if (code.some(c => c.trim())) blocks.push({ kind: 'code', lines: code })
      continue
    }
    if (!t) { flushPara(); continue }
    let m: RegExpMatchArray | null
    if ((m = t.match(/^(#{1,6})\s+(.+)$/))) { flushPara(); blocks.push({ kind: 'h', level: Math.min(3, m[1].length), text: m[2].trim() }); continue }
    if (/^\|/.test(t)) {
      flushPara()
      const rows: string[][] = []
      for (; i < lines.length && /^\s*\|/.test(lines[i]); i++) {
        const cells = lines[i].trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim())
        if (!cells.every(c => /^:?-{2,}:?$/.test(c))) rows.push(cells)
      }
      i--
      if (rows.length) blocks.push({ kind: 'table', rows })
      continue
    }
    if ((m = line.match(/^(\s*)[-*•]\s+(.+)$/))) { flushPara(); blocks.push({ kind: 'li', marker: '•', ordered: false, text: m[2].trim(), depth: Math.min(2, Math.floor(m[1].length / 2)) }); continue }
    if ((m = line.match(/^(\s*)((?:\d{1,3}|[a-zA-Z]|[ivxIVX]{1,5})[.)])\s+(.+)$/)) && (/^\s*\d/.test(line) || /^[a-zA-Z][.)]$/.test(m[2]) || /^[ivx]+[.)]$/i.test(m[2]))) {
      flushPara(); blocks.push({ kind: 'li', marker: m[2], ordered: true, text: m[3].trim(), depth: Math.min(2, Math.floor(m[1].length / 2)) }); continue
    }
    if ((m = t.match(/^>\s?(.*)$/))) { flushPara(); const last = blocks[blocks.length - 1]; if (last?.kind === 'quote') last.text += ' ' + m[1]; else blocks.push({ kind: 'quote', text: m[1] }); continue }
    para.push(t)
  }
  flushPara()
  return blocks
}

/* ------------------------------------------------------------------ */
/* Sentences                                                           */
/* ------------------------------------------------------------------ */

const NO_BREAK = new Set(['mr', 'mrs', 'ms', 'dr', 'prof', 'st', 'jr', 'sr', 'vs', 'e.g', 'i.e', 'fig', 'figs', 'eq', 'eqs', 'eqn', 'no', 'vol',
  'pp', 'p', 'approx', 'inc', 'ltd', 'co', 'corp', 'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec',
  'u.s', 'u.k', 'cf', 'al', 'ch', 'sec', 'dept', 'est', 'gen', 'gov', 'lt', 'col', 'mt', 'rev', 'hon', 'ave', 'rd', 'blvd'])

/** Split a paragraph into sentences without breaking on "Dr.", "e.g.", "3.14" or "J. K. Rowling". */
export function splitSentences(text: string): string[] {
  const out: string[] = []
  const re = /([.!?…]+|\.{3})(["”’')\]]*)(\s+)(?=["“‘'(\[]?[\p{Lu}\d])/gu
  let start = 0, m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    const end = m.index + m[1].length + m[2].length
    const before = text.slice(start, m.index)
    const lastWord = (before.match(/([\p{L}.]+)$/u)?.[1] ?? '').toLowerCase()
    if (m[1] === '.' && (NO_BREAK.has(lastWord) || /^\p{L}$/u.test(lastWord) || /^(\p{L}\.)+\p{L}$/u.test(lastWord))) continue
    out.push(text.slice(start, end).trim())
    start = end + m[3].length
  }
  if (start < text.length) out.push(text.slice(start).trim())
  return out.filter(Boolean).flatMap(splitLong)
}

/** The voice model has a length limit, and very long sentences are hard to follow: split them at a natural pause. */
function splitLong(s: string): string[] {
  const MAX = 240
  if (s.length <= MAX) return [s]
  const mid = s.length / 2
  let best = -1, bestScore = Infinity
  const re = /[;:]\s|,\s|\s[—–]\s|\s(?=(?:and|but|which|while|whereas|because|although|so that)\s)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(s))) {
    const at = m.index + m[0].length
    const score = Math.abs(at - mid) * (/[;:]/.test(m[0]) ? 0.6 : /,/.test(m[0]) ? 0.85 : 1)
    if (at > 30 && s.length - at > 30 && score < bestScore) { best = at; bestScore = score }
  }
  if (best < 0) {
    const sp = s.lastIndexOf(' ', MAX)
    best = sp > 40 ? sp + 1 : MAX
  }
  return [...splitLong(s.slice(0, best).trim()), ...splitLong(s.slice(best).trim())]
}

const words = (s: string) => s.split(/\s+/).filter(Boolean)

function timeline(ws: string[], code = false): number[] {
  const w = wordWeights(ws, code)
  const total = w.reduce((a, b) => a + b, 0) || 1
  let acc = 0
  return w.map(x => (acc += x) / total)
}

/** A sentence whose spoken form and word timeline are worked out the first time something asks for them.
 * A long book has tens of thousands of sentences; only the few near where you're listening are needed at once. */
function sentence(i: number, block: number, text: string, say: () => string, pause: number, code = false, sub?: number): Sentence {
  const ws = words(text)
  let spoken: string | undefined, ends: number[] | undefined
  return {
    i, block, text, words: ws, pause, sub,
    get spoken() { return (spoken ??= say()) },
    get ends() { return (ends ??= timeline(ws, code)) },
  }
}

const PAUSE = { sentence: 260, paragraph: 520, heading: 700, item: 380, code: 320, row: 380, block: 520 }

/** Blocks → the list of sentences the player reads, in order. */
export function toSentences(blocks: Block[]): Sentence[] {
  const out: Sentence[] = []
  blocks.forEach((b, bi) => {
    // nothing to say: no letters, digits or symbols we'd read out
    const push = (text: string, say: () => string, pause: number, code = false, sub?: number) => {
      if (!/[\p{L}\p{N}$£€₵₦%&@#=+<>≤≥≠±×÷∞√∑∫πΩ°]/u.test(text)) return
      out.push(sentence(out.length, bi, text, say, pause, code, sub))
    }
    if (b.kind === 'h') { push(b.text, () => speakProse(b.text).replace(/[.:;]$/, '') + '.', PAUSE.heading); return }
    if (b.kind === 'p' || b.kind === 'quote') {
      const ss = splitSentences(b.text)
      ss.forEach((s, k) => push(s, () => speakProse(s), k === ss.length - 1 ? PAUSE.paragraph : PAUSE.sentence))
      return
    }
    if (b.kind === 'li') {
      const ss = splitSentences(b.text)
      const lead = () => (b.ordered ? speakProse(b.marker.replace(/[.)]$/, '')).replace(/[.]$/, '') + '. ' : '')
      ss.forEach((s, k) => push(s, () => (k === 0 ? lead() : '') + speakProse(s), k === ss.length - 1 ? PAUSE.item : PAUSE.sentence))
      return
    }
    if (b.kind === 'code') {
      const lines = b.lines.map((l, k) => [l, k] as const).filter(([l]) => l.trim())
      lines.forEach(([l, k], j) => push(l.trim(), () => speakCode(l), j === lines.length - 1 ? PAUSE.block : PAUSE.code, true, k))
      return
    }
    if (b.kind === 'table') {
      const [head, ...rows] = b.rows
      const hasHead = rows.length > 0 && head.every(c => c && !/^\d/.test(c))
      if (hasHead) push(head.join('  '), () => 'A table with ' + (head.length === 2 ? 'two' : head.length === 3 ? 'three' : String(head.length)) + ' columns: ' + head.map(c => speakProse(c).replace(/[.]$/, '')).join(', ') + '.', PAUSE.row, false, 0)
      ;(hasHead ? rows : b.rows).forEach((r, k) => {
        const say = () => r.map((c, j) => {
          const val = c ? speakProse(c).replace(/[.]$/, '') : 'blank'
          return hasHead && head[j] && j > 0 ? `${speakProse(head[j]).replace(/[.]$/, '')}: ${val}` : val
        }).join('; ') + '.'
        push(r.join('  '), say, k === rows.length - 1 ? PAUSE.block : PAUSE.row, false, hasHead ? k + 1 : k)
      })
    }
  })
  return out
}
