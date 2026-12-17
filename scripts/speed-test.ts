// @ts-nocheck: Node-only. How long a big document takes to prepare: node --experimental-strip-types scripts/speed-test.ts book.epub
import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'
const w = new JSDOM('').window as any
Object.assign(globalThis, { DOMParser: w.DOMParser, Node: w.Node })
const f = await import('../src/lib/formats.ts')
const { parseBlocks, toSentences } = await import('../src/lib/structure.ts')
const b = readFileSync(process.argv[2]); const buf = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)
let t = performance.now(); const r = f.epub(buf); console.log('convert', Math.round(performance.now() - t), 'ms')
t = performance.now(); const blocks = parseBlocks(r.text); console.log('blocks', Math.round(performance.now() - t), 'ms', blocks.length)
t = performance.now(); const ss = toSentences(blocks); console.log('sentences', Math.round(performance.now() - t), 'ms', ss.length, 'words', ss.reduce((n, s) => n + s.words.length, 0))
t = performance.now(); toSentences(parseBlocks(r.text)); console.log('again (warm)', Math.round(performance.now() - t), 'ms')
