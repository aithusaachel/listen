import type { CSSProperties, ReactNode } from 'react'

/**
 * Splits a line into words that rise into place one after another, each from behind its own edge
 * (see .words in styles.css). Strings are split on spaces; an element counts as one word.
 * Screen readers get the whole line through aria-label.
 */
export function Words({ children, delay = 0, label }: { children: ReactNode; delay?: number; label?: string }) {
  const parts = (Array.isArray(children) ? children : [children]).flatMap(c =>
    typeof c === 'string' ? c.split(/(\s+)/).filter(Boolean) : c == null || c === false ? [] : [c])
  const text = label ?? parts.filter(p => typeof p === 'string').join('')
  let i = 0
  return (
    <span className="words" style={{ '--d': delay + 'ms' } as CSSProperties} role="text" aria-label={text || undefined}>
      {parts.map((p, k) => typeof p === 'string' && /^\s+$/.test(p)
        ? ' '
        : <span key={k} className="w" aria-hidden><span style={{ '--i': i++ } as CSSProperties}>{p}</span></span>)}
    </span>
  )
}
