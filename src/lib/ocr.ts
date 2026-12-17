// Reading pictures of text: scanned PDFs and photos of pages. Runs in the browser with Tesseract (free);
// the recogniser and the English model (about 4 MB together) download the first time and are cached after.

import type { Worker } from 'tesseract.js'
import { cleanText } from './structure.ts'

export type OcrProgress = (label: string, frac: number) => void

let worker: Promise<Worker> | null = null
let onLog: ((p: number) => void) | null = null

function getWorker(): Promise<Worker> {
  return (worker ??= import('tesseract.js').then(({ createWorker }) =>
    createWorker('eng', 1, { logger: m => { if (m.status === 'recognizing text') onLog?.(m.progress) } }),
  ).catch(e => { worker = null; throw e }))
}

/** Free the recogniser's memory (it's large) once we're done. */
export async function closeOcr() {
  const w = worker
  worker = null
  if (w) (await w.catch(() => null))?.terminate()
}

/** One image → paragraphs of plain text, in reading order. */
async function readImage(img: HTMLCanvasElement | Blob, onFrac?: (f: number) => void): Promise<string> {
  const w = await getWorker()
  onLog = onFrac ?? null
  const { data } = await w.recognize(img, {}, { blocks: true, text: true })
  onLog = null
  const paras: string[] = []
  for (const b of data.blocks ?? []) {
    for (const p of b.paragraphs) {
      // smudges and specks come back as a few low-confidence characters
      const t = p.lines.map(l => l.text.trim()).filter(Boolean).join('\n')
      if (!t || (p.confidence < 45 && t.replace(/\W/g, '').length < 12)) continue
      paras.push(t)
    }
  }
  return paras.length ? paras.join('\n\n') : data.text
}

/** A photo (or several) of pages. */
export async function ocrImages(files: Blob[], progress: OcrProgress): Promise<{ text: string; pages: number }> {
  try {
    progress('Getting the text reader ready…', 0.02)
    await getWorker()
    const out: string[] = []
    for (let k = 0; k < files.length; k++) {
      const label = files.length > 1 ? `Reading picture ${k + 1} of ${files.length}…` : 'Reading the picture…'
      out.push(await readImage(files[k], f => progress(label, (k + f) / files.length)))
    }
    return { text: tidyOcr(out.join('\n\n')), pages: files.length }
  } finally { closeOcr() }
}

/** A PDF made of scans: draw each page, then read it. */
export async function ocrPdf(file: ArrayBuffer, progress: OcrProgress, onlyPages?: number[]): Promise<{ text: string; pages: number; byPage: string[] }> {
  const { pdfjs } = await import('./pdf.ts')
  const doc = await pdfjs.getDocument({ data: new Uint8Array(file) }).promise
  try {
    progress('Getting the text reader ready…', 0.02)
    await getWorker()
    const want = onlyPages ?? Array.from({ length: doc.numPages }, (_, k) => k + 1)
    const byPage: string[] = []
    for (let k = 0; k < want.length; k++) {
      const page = await doc.getPage(want[k])
      // about 300 dots per inch, which is what the recogniser likes, capped so phones don't run out of memory
      const base = page.getViewport({ scale: 1 })
      const scale = Math.min(300 / 72, 3000 / Math.max(base.width, base.height))
      const vp = page.getViewport({ scale })
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(vp.width)
      canvas.height = Math.round(vp.height)
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      await page.render({ canvasContext: ctx, viewport: vp, canvas } as any).promise
      const label = `Reading scanned page ${k + 1} of ${want.length}…`
      byPage.push(await readImage(canvas, f => progress(label, (k + f) / want.length)))
      canvas.width = canvas.height = 0
      page.cleanup()
    }
    return { text: tidyOcr(byPage.join('\n\n')), pages: doc.numPages, byPage }
  } finally {
    closeOcr()
    ;(doc as any).destroy?.() ?? doc.loadingTask?.destroy()
  }
}

/** Recognised text has hard line breaks and the odd misread; shape it into the editable format. */
export function tidyOcr(s: string): string {
  const fixed = s
    .replace(/[|¦](?=\s*$)/gm, '') // stray rules at line ends
    .replace(/^[\s_\-—=~.·•]{3,}$/gm, '') // ruled lines
    .replace(/[“”]/g, '"').replace(/[‘’]/g, "'")
  return cleanText(fixed, { pdf: true })
}
