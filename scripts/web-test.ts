// @ts-nocheck: a Node-only test script. Fetches a page and prints what Listen would read.
import { JSDOM } from 'jsdom'
const w = new JSDOM('').window as any
Object.assign(globalThis, { DOMParser: w.DOMParser, Node: w.Node })
const { webPage } = await import('../src/lib/formats.ts')
const url = process.argv[2]
const html = await (await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; ListenReader/1.0)' } })).text()
const r = await webPage(html, url)
console.log('TITLE:', r.title)
console.log(r.text.slice(0, Number(process.argv[3] ?? 1500)))
