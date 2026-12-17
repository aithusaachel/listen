// The pronunciation dictionary. Each entry says "when you see this, say that".
// These are the defaults; your own entries (from settings) are applied first.

export type Entry = { from: string; to: string }

// Starts empty on purpose: you add your own words as you find them.
// Universal fixes (e.g., etc., Dr., vs., units, numbers, symbols) are rules in normalize.ts, not entries here.
export const DEFAULT_DICT: Entry[] = []

// Short words in code that should be said as a word rather than spelled. Kept general.
export const CODE_WORDS: Record<string, string> = { str: 'string', def: 'def', elif: 'else if' }

// All-caps words that are said as words, not spelled out.
export const SAY_AS_WORD = new Set([
  'NASA', 'RAM', 'ROM', 'SIM', 'PIN', 'GIF', 'JPEG', 'NATO', 'LAN', 'WAN', 'AIDS', 'FIFO', 'LIFO', 'RAID',
  'CAPTCHA', 'COVID', 'MOOC', 'LASER', 'RADAR', 'SCUBA', 'UNICEF', 'UNESCO', 'OPEC', 'TOEFL', 'NASDAQ', 'SWAT', 'IKEA', 'FIFA', 'NAFTA', 'ASCII', 'PEMDAS', 'BODMAS',
])

// Capitalised names that look like words but are said letter by letter (law reports, universities).
export const SAY_AS_LETTERS = new Set(['GHASC', 'GHACA', 'GHAHC', 'KNUST', 'UPSA', 'GIMPA', 'UENR', 'UMAT', 'CHRAJ'])

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export type Compiled = { re: RegExp; to: string }[]

/** Longest entries first so "PostgreSQL" wins over "SQL". */
export function compile(entries: Entry[]): Compiled {
  const seen = new Set<string>()
  return entries
    .filter(e => e.from.trim() && e.to.trim())
    .filter(e => (seen.has(e.from) ? false : (seen.add(e.from), true)))
    .sort((a, b) => b.from.length - a.from.length)
    .map(e => {
      const caseSensitive = /[A-Z]/.test(e.from)
      return { re: new RegExp(`(?<![\\w])${esc(e.from.trim())}(?![\\w+#])`, caseSensitive ? 'g' : 'gi'), to: e.to.trim() }
    })
}
