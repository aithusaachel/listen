// @ts-nocheck: a Node-only test script
// Runs the file converters on the fixtures (and any files passed on the command line, printing only counts).
//   node --experimental-strip-types scripts/formats-test.ts [more files…]
import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'
const w = new JSDOM('').window as any
Object.assign(globalThis, { DOMParser: w.DOMParser, Node: w.Node })
const f = await import('../src/lib/formats.ts')
const { parseBlocks, toSentences } = await import('../src/lib/structure.ts')

const run = (path: string, show: boolean) => {
  const b = readFileSync(path)
  const buf = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)
  const kind = f.sniff(buf, path)
  try {
    const r = kind === 'docx' || kind === 'pptx' || kind === 'epub' || kind === 'odt' ? (f as any)[kind](buf) : null
    if (!r) return console.log(path, '→', kind, '(not a converter type)')
    const blocks = parseBlocks(r.text), ss = toSentences(blocks)
    const count = (k: string) => blocks.filter(x => x.kind === k).length
    console.log(`${path.split('/').pop()} → ${kind} · title "${show ? r.title : r.title ? '(set)' : ''}" · ${count('h')} headings, ${count('p')} paras, ${count('li')} items, ${count('table')} tables, ${count('quote')} quotes, ${count('code')} code · ${ss.length} sentences`)
    if (show) console.log(r.text.split('\n').map((l: string) => '    | ' + l).join('\n'))
  } catch (e: any) { console.log(path, '→', kind, 'FAILED:', e?.code, e?.message) }
}
for (const n of ['test.docx', 'test.pptx', 'test.epub']) run(new URL('./fixtures/' + n, import.meta.url).pathname.replace(/^\/(\w:)/, '$1'), true)
for (const p of process.argv.slice(2)) run(p, false)
