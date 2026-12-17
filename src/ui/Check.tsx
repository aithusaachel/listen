import { useEffect, useState } from 'react'
import type { Sentence } from '../lib/structure.ts'

const bare = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '')

/** Spoken text with the words that differ from the page marked. */
function Said({ s }: { s: Sentence }) {
  const seen = new Set(s.text.split(/\s+/).map(bare))
  return <span className="z">{s.spoken.split(/(\s+)/).map((w, k) => /\s/.test(w) || seen.has(bare(w)) || !bare(w) ? w : <ins key={k}>{w}</ins>)}</span>
}

export function Check(p: { text: string; sentences: Sentence[]; onText: (t: string) => void; onPick: (i: number) => void }) {
  const [onlyChanged, setOnly] = useState(true)
  // working out what's said differently takes a while for a whole book, so do it a slice at a time
  // and show results as they come in, instead of freezing the page
  const [changed, setChanged] = useState<{ list: Sentence[]; done: boolean }>({ list: [], done: false })
  useEffect(() => {
    if (!onlyChanged) return
    let k = 0, stop = false
    const found: Sentence[] = []
    const norm = (t: string) => t.replace(/[^\p{L}\p{N}]+/gu, ' ').trim().toLowerCase()
    const step = () => {
      if (stop) return
      const end = Math.min(p.sentences.length, k + 400)
      for (; k < end; k++) { const s = p.sentences[k]; if (norm(s.spoken) !== norm(s.text)) found.push(s) }
      setChanged({ list: [...found], done: k >= p.sentences.length })
      if (k < p.sentences.length) setTimeout(step, 0)
    }
    step()
    return () => { stop = true }
  }, [p.sentences, onlyChanged])
  const shown = onlyChanged ? changed.list : p.sentences
  return (
    <div className="check">
      <section>
        <h3><span>The text · edit anything that's wrong</span></h3>
        <textarea value={p.text} onChange={e => p.onText(e.target.value)} spellCheck aria-label="Document text" />
      </section>
      <section>
        <h3>
          <span>What I'll say · {onlyChanged ? `${shown.length.toLocaleString()}${changed.done ? '' : '+'} sentences read differently from the page` : `${shown.length.toLocaleString()} sentences`}</span>
          <label className="toggle"><input type="checkbox" checked={onlyChanged} onChange={e => setOnly(e.target.checked)} /> Only changes</label>
        </h3>
        <div className="said">
          {shown.length === 0 && (!onlyChanged || changed.done) && <p className="note" style={{ color: 'var(--mute)', padding: '12px 14px' }}>Everything will be read exactly as written.</p>}
          {shown.slice(0, 600).map(s => (
            <button key={s.i} onClick={() => p.onPick(s.i)} title="Listen from here">
              <span className="o">{s.text}</span>
              <Said s={s} />
            </button>
          ))}
          {shown.length > 600 && <p className="note" style={{ padding: '12px 14px' }}>…and {shown.length - 600} more.</p>}
        </div>
      </section>
    </div>
  )
}
