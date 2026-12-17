// GET /api/fetch?url=https://…
// Fetches a web page (or a PDF, Word file or EPUB linked from the web) for the app, because browsers
// can't read other sites directly. Only public http(s) addresses, only documents, at most 20 MB.

import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'

const MAX_BYTES = 20 * 1024 * 1024
const TIMEOUT = 20_000
const OK_TYPES = /^(text\/(html|plain|markdown)|application\/(xhtml\+xml|pdf|epub\+zip|vnd\.openxmlformats-officedocument\.(wordprocessingml\.document|presentationml\.presentation)|vnd\.oasis\.opendocument\.text|octet-stream))/i

export async function GET(req: Request): Promise<Response> {
  // only the app's own pages may use this, so it can't be borrowed as a public proxy
  const site = req.headers.get('sec-fetch-site')
  if (site && site !== 'same-origin') return fail(403, 'Not allowed.')

  let url: URL
  try { url = new URL(new URL(req.url).searchParams.get('url') ?? '') } catch { return fail(400, "That doesn't look like a web address.") }

  let res: Response | null = null
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), TIMEOUT)
  try {
    // follow redirects by hand, checking every hop
    for (let hop = 0; hop < 6; hop++) {
      const bad = await unsafe(url)
      if (bad) return fail(400, bad)
      res = await fetch(url, {
        redirect: 'manual',
        signal: ctl.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; ListenReader/1.0; reads pages aloud)',
          Accept: 'text/html,application/xhtml+xml,application/pdf,application/epub+zip,text/plain;q=0.9,*/*;q=0.5',
          'Accept-Language': 'en;q=1, *;q=0.5',
        },
      })
      const loc = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null
      if (!loc) break
      url = new URL(loc, url)
      res = null
    }
  } catch (e) {
    clearTimeout(timer)
    return fail(502, (e as Error)?.name === 'AbortError' ? 'That site took too long to answer.' : "I couldn't reach that site.")
  }
  if (!res) { clearTimeout(timer); return fail(502, 'That address redirects too many times.') }
  if (res.status === 401 || res.status === 403) { clearTimeout(timer); return fail(502, 'That page needs you to be signed in, or it blocks readers like me. Open it, copy the text and paste it in instead.') }
  if (res.status === 404) { clearTimeout(timer); return fail(502, "That page doesn't exist (404).") }
  if (!res.ok) { clearTimeout(timer); return fail(502, `That site answered with an error (${res.status}).`) }

  const type = (res.headers.get('content-type') || 'application/octet-stream').split(';')[0].trim()
  if (!OK_TYPES.test(type)) { clearTimeout(timer); return fail(415, `That link is a ${type} file, which I can't read.`) }
  if (+(res.headers.get('content-length') || 0) > MAX_BYTES) { clearTimeout(timer); return fail(413, 'That file is larger than 20 MB.') }

  // read with a size cap
  const reader = res.body!.getReader()
  const parts: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.length
      if (size > MAX_BYTES) { ctl.abort(); return fail(413, 'That file is larger than 20 MB.') }
      parts.push(value)
    }
  } catch {
    return fail(502, 'The download broke off.')
  } finally { clearTimeout(timer) }

  const body = new Uint8Array(size)
  let o = 0
  for (const p of parts) { body.set(p, o); o += p.length }
  const charset = /charset=([\w-]+)/i.exec(res.headers.get('content-type') || '')?.[1]
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': type + (charset ? `; charset=${charset}` : ''),
      'X-Final-Url': url.href,
      'Cache-Control': 'private, max-age=300',
      'X-Content-Type-Options': 'nosniff',
      // the page is only ever read as data by the app, never shown as a page of ours
      'Content-Security-Policy': "sandbox; default-src 'none'",
    },
  })
}

/** Refuse anything that isn't a public internet address (this server's own network, the cloud's metadata service…). */
async function unsafe(url: URL): Promise<string | null> {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'Only http and https links work.'
  if (url.username || url.password) return 'Links with a password in them are not allowed.'
  if (url.port && !['80', '443', '8080', '8443'].includes(url.port)) return 'That port is not allowed.'
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (/^(localhost|.*\.local|.*\.internal|.*\.localhost)$/i.test(host)) return 'That address is not on the public internet.'
  let addrs: string[]
  try { addrs = isIP(host) ? [host] : (await lookup(host, { all: true })).map(a => a.address) }
  catch { return "I couldn't find that site. Check the address." }
  if (!addrs.length || addrs.some(privateAddr)) return 'That address is not on the public internet.'
  return null
}

function privateAddr(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number)
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224
  }
  const v = ip.toLowerCase()
  if (v.startsWith('::ffff:')) return privateAddr(v.slice(7))
  return v === '::' || v === '::1' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe8') || v.startsWith('fe9') || v.startsWith('fea') || v.startsWith('feb') || v.startsWith('ff')
}

function fail(status: number, detail: string): Response {
  return new Response(JSON.stringify({ error: 'fetch', detail }), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
}
