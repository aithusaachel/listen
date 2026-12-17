// @ts-nocheck
import { cutPoints, hasSpeech, resample, clean, toSrt, toParagraphs, wav, SR, quietest, compact, original, speechRegions } from '../src/lib/stt.ts'
import { flac } from '../src/lib/flac.ts'
import { readFileSync } from 'node:fs'
let fails = 0
const ok = (c, m) => { if (!c) { fails++; console.log('FAIL', m) } else console.log('ok  ', m) }

// 95 s of "speech": 3-6 s bursts of noise with 0.3-1.2 s gaps
let rnd = 7; const r = () => (rnd = (rnd * 16807) % 2147483647) / 2147483647
const x = new Float32Array(95 * SR)
const gaps = []
for (let t = 0; t < x.length;) {
  const on = Math.floor((3 + r() * 3) * SR), off = Math.floor((0.3 + r() * 0.9) * SR)
  for (let i = t; i < Math.min(x.length, t + on); i++) x[i] = (r() - 0.5) * 0.4
  gaps.push([t + on, t + on + off]); t += on + off
}
const cuts = cutPoints(x)
ok(cuts[0] === 0 && cuts.at(-1) === x.length, 'cuts span the whole file')
const lens = cuts.slice(1).map((c, i) => (c - cuts[i]) / SR)
ok(lens.every(l => l <= 29.5 + 1e-9), 'every piece is 29.5 s or less: ' + lens.map(l => l.toFixed(1)).join(', '))
ok(lens.slice(0, -1).every(l => l >= 18), 'pieces before the last are at least 18 s')
const inGap = cuts.slice(1, -1).every(c => gaps.some(([a, b]) => c >= a && c <= b))
ok(inGap, 'every cut lands in a pause')

ok(!hasSpeech(new Float32Array(10 * SR)), 'silence has no speech')
const hum = new Float32Array(10 * SR).map(() => (r() - 0.5) * 0.004)
ok(!hasSpeech(hum), 'faint hiss has no speech')
ok(hasSpeech(x.subarray(0, 5 * SR)), 'speech has speech')

const tone = new Float32Array(48000).map((_, i) => Math.sin(2 * Math.PI * 440 * i / 48000))
const d = resample(tone, 48000, SR)
ok(d.length === 16000, 'resample 48k → 16k length')
const a = resample(new Float32Array(44100).fill(0.5), 44100, SR)
ok(Math.abs(a.length - 16000) <= 1 && Math.abs(a[100] - 0.5) < 1e-6, '44.1k → 16k keeps level')

const w = wav(new Float32Array([0, 0.5, -0.5, 1, -1]))
ok(w.length === 54 && String.fromCharCode(...w.slice(0, 4)) === 'RIFF' && new DataView(w.buffer).getInt16(46, true) === 16383, 'wav header and samples')

const c = clean([{ start: 0, end: 2, text: 'Hello there.' }, { start: 2, end: 4, text: 'Hello there.' }, { start: 4, end: 9, text: 'and then and then and then and then we left' }])
ok(c.length === 2 && c[0].end === 4, 'repeated line merged')
ok(c[1].text === 'and then we left', 'loop collapsed: ' + c[1].text)
ok(clean([{ start: 0, end: 1, text: 'I had had enough.' }])[0].text === 'I had had enough.', 'normal doubles kept')
ok(clean([{ start: 0, end: 1, text: 'very very good' }])[0].text === 'very very good', 'short repeats kept')

const srt = toSrt([{ start: 61.25, end: 63.5, text: 'One' }, { start: 3725.004, end: 3726, text: 'Two' }])
ok(srt.startsWith('1\n00:01:01,250 --> 00:01:03,500\nOne\n') && srt.includes('01:02:05,004 --> 01:02:06,000'), 'srt times')
const paras = toParagraphs([{ start: 0, end: 2, text: 'First.' }, { start: 2.2, end: 4, text: 'Same.' }, { start: 7, end: 8, text: 'New.' }])
ok(paras === 'First. Same.\n\nNew.', 'paragraph after a long pause')

// silences shortened, times mapped back
const y = new Float32Array(20 * SR)
const burst = (a, b, amp = 0.2) => { for (let i = a * SR; i < b * SR; i++) y[i] = (r() - 0.5) * amp }
burst(1, 3); burst(8, 9); burst(9.5, 12); burst(17, 18, 0.03)
const { audio, map } = compact(y)
ok(audio.length < y.length * 0.5, `long silences shortened: ${(y.length / SR).toFixed(1)} s → ${(audio.length / SR).toFixed(1)} s`)
ok(map.length === 3, 'three stretches of speech (the 0.5 s pause is kept): ' + map.length)
ok(Math.abs(original(map[1][0] / SR + 0.3, map) - (map[1][1] / SR + 0.3)) < 1e-6, 'a time maps back to the original')
ok(Math.abs(original(map[2][0] / SR, map) - map[2][1] / SR) < 1e-6 && map[2][1] / SR < 17 && map[2][1] / SR > 16.5, 'quiet speech kept, with padding: starts ' + (map[2][1] / SR).toFixed(2))
const hissy = new Float32Array(10 * SR).map(() => (r() - 0.5) * 0.02)
for (let i = 4 * SR; i < 5 * SR; i++) hissy[i] = (r() - 0.5) * 0.3
const hr = speechRegions(hissy)
ok(hr.length === 1 && hr[0][0] / SR > 3.5 && hr[0][1] / SR < 5.5, 'speech found over steady hiss: ' + hr.map(([a, b]) => (a / SR).toFixed(2) + '–' + (b / SR).toFixed(2)).join(', '))

// FLAC
const raw = readFileSync(new URL('./fixtures/speech.wav', import.meta.url))
const pcm = new Int16Array(raw.buffer.slice(raw.byteOffset + 44, raw.byteOffset + raw.length - ((raw.length - 44) % 2)))
const sp = resample(Float32Array.from(pcm, v => v / 32768), 22050, SR)
const t0 = performance.now()
const f = flac(sp)
const ms = performance.now() - t0
const w2 = wav(sp)
ok(String.fromCharCode(...f.slice(0, 4)) === 'fLaC', 'flac header')
ok(f.length < w2.length * 0.7, `flac is ${Math.round(100 * f.length / w2.length)}% of wav (${(sp.length / SR).toFixed(1)} s in ${ms.toFixed(0)} ms)`)
const silentF = flac(new Float32Array(30 * SR))
ok(silentF.length < 2000, '30 s of silence → ' + silentF.length + ' bytes')

// ---- failures are reported, never silent, and "Try again" carries on without gaps ----
{
  const { Transcriber, SttError } = await import('../src/lib/stt.ts')
  const piece = x.subarray(0, 8 * SR)
  const reply = (n) => new Response(JSON.stringify({ engine: 'groq', results: Array.from({ length: n }, (_, k) => ({ segments: [[0, 1, 'w' + k]] })) }), { status: 200 })
  const run = async (failWith) => {
    let calls = 0, errs = []
    globalThis.fetch = async (_u, init) => {
      calls++
      const n = init.body.getAll('clip').length
      if (calls === 1) { if (failWith === 'timeout') { const e = new Error('t'); e.name = 'TimeoutError'; throw e } return new Response(JSON.stringify({ error: 'boom' }), { status: 500 }) }
      if (failWith === 'timeout' && calls === 2) { const e = new Error('t'); e.name = 'TimeoutError'; throw e }
      return reply(n)
    }
    const t = new Transcriber('en', '', () => {}, () => {}, e => errs.push(e.code))
    for (let i = 0; i < 3; i++) t.addMapped(piece, s => i * 10 + s)
    await t.finished()
    const stuck = t.left
    t.retry(); await t.finished()
    return { errs, stuck, left: t.left, segs: t.segments().length }
  }
  const a = await run('server')
  ok(a.errs[0] === 'server' && a.stuck === 3, 'a server error stops with a message and keeps all 3 pieces: ' + JSON.stringify(a))
  ok(a.left === 0 && a.segs === 3, 'Try again writes down every piece, none skipped')
  const b = await run('timeout')
  ok(b.errs[0] === 'timeout' && b.stuck === 3, 'a server that stops answering gives a timeout message: ' + JSON.stringify(b))
  ok(b.left === 0 && b.segs === 3, 'Try again after a timeout finishes the job')
}

// ---- long chunks: Groq takes them whole; if it can't soon, they're split into small FLAC pieces ----
{
  const { Transcriber } = await import('../src/lib/stt.ts')
  const long = x.subarray(0, 95 * SR)
  const run = async (groqBusy) => {
    const seen = []
    globalThis.fetch = async (_u, init) => {
      const f = init.body, n = f.getAll('clip').length, isLong = f.get('long') === '1'
      seen.push(isLong ? 'long' : 'small' + n)
      if (isLong && groqBusy) return new Response(JSON.stringify({ engine: 'groq', results: [{ retry: 90, fallback: true }] }), { status: 200 })
      return new Response(JSON.stringify({ engine: 'groq', results: Array.from({ length: n }, (_, k) => ({ segments: [[0, 1, (isLong ? 'L' : 'S') + k]] })) }), { status: 200 })
    }
    const t = new Transcriber('en', '', () => {}, () => {}, () => {})
    t.addChunk(long, s => s)
    await t.finished()
    return { seen, segs: t.segments().map(s => s.text), total: t.total }
  }
  const a = await run(false)
  ok(a.seen.length === 1 && a.seen[0] === 'long' && a.segs.length === 1, 'a long chunk goes to Groq whole, in one request: ' + JSON.stringify(a))
  const b = await run(true)
  ok(b.seen[0] === 'long' && b.seen.slice(1).every(s => s.startsWith('small')) && b.segs.length >= 4 && b.segs.every(s => s.startsWith('S')),
    'when Groq is busy for long, the chunk is split into small pieces and every piece comes back: ' + JSON.stringify(b))
}

console.log(fails ? fails + ' failed' : 'all passed')
process.exit(fails ? 1 : 0)
