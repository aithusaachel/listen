// Everything is kept in this browser: your documents, where you stopped, and generated audio.

export type Doc = {
  id: string
  title: string
  text: string
  source: 'paste' | 'text' | 'pdf' | 'scan' | 'docx' | 'pptx' | 'epub' | 'odt' | 'web' | 'audio' | 'sample'
  pages?: number
  /** where it came from, for web pages and linked files */
  url?: string
  created: number
  opened: number
  /** sentence index you were at */
  pos: number
  /** sentence count at the time pos was saved, for the progress line */
  total: number
}

const DB = 'listen'
let dbp: Promise<IDBDatabase> | null = null
function db(): Promise<IDBDatabase> {
  return (dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1)
    r.onupgradeneeded = () => {
      r.result.createObjectStore('docs', { keyPath: 'id' })
      r.result.createObjectStore('audio')
    }
    r.onsuccess = () => res(r.result)
    r.onerror = () => rej(r.error)
  }))
}

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  return db().then(d => new Promise<T>((res, rej) => {
    const t = d.transaction(store, mode)
    const req = fn(t.objectStore(store))
    t.oncomplete = () => res(req ? (req.result as T) : (undefined as T))
    t.onerror = () => rej(t.error)
    t.onabort = () => rej(t.error)
  }))
}

export const docs = {
  all: () => tx<Doc[]>('docs', 'readonly', s => s.getAll()).then(d => d.sort((a, b) => b.opened - a.opened)),
  get: (id: string) => tx<Doc | undefined>('docs', 'readonly', s => s.get(id)),
  put: (d: Doc) => tx('docs', 'readwrite', s => { s.put(d) }),
  remove: (id: string) => tx('docs', 'readwrite', s => { s.delete(id) }),
}

/** words: [spoken word, start s, end s] from the voice server, when it sent them */
export type Clip = { mp3: Blob; duration: number; words?: [string, number, number][] }
export const audio = {
  get: (k: string) => tx<Clip | undefined>('audio', 'readonly', s => s.get(k)).catch(() => undefined),
  put: (k: string, c: Clip) => tx('audio', 'readwrite', s => { s.put(c, k) }).catch(() => undefined),
  clear: () => tx('audio', 'readwrite', s => { s.clear() }),
}

/** A short, stable key for a piece of text. */
export function hash(s: string): string {
  let h1 = 0x811c9dc5, h2 = 0x01000193
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 16777619)
    h2 = Math.imul(h2 ^ c, 2246822519)
  }
  return (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36) + s.length.toString(36)
}

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7)

/* settings */
export type Settings = {
  voice: string
  rate: number
  theme: 'auto' | 'light' | 'dark'
  dict: { from: string; to: string }[]
  textSize: number
}
const DEFAULTS: Settings = { voice: 'af_heart', rate: 1, theme: 'auto', dict: [], textSize: 1 }
export function loadSettings(): Settings {
  try {
    const { engine, browserVoice, ...saved } = JSON.parse(localStorage.getItem('listen.settings') || '{}')
    return { ...DEFAULTS, ...saved }
  } catch { return DEFAULTS }
}
export function saveSettings(s: Settings) { localStorage.setItem('listen.settings', JSON.stringify(s)) }
