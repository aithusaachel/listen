// Listen's offline cache. The app itself (and anything you've already heard, which lives in IndexedDB)
// works without a connection; making new speech still needs the voice server.
const V = 'listen-v4'
const SHARE = 'listen-share'
const SHELL = ['/', '/manifest.webmanifest', '/icon.svg', '/icons/icon-192.png', '/icons/icon-512.png', '/icons/apple-touch-icon.png',
  '/samples/demo.json', '/samples/demo-0.mp3', '/samples/demo-1.mp3', '/samples/demo-2.mp3', '/samples/demo-3.mp3']

self.addEventListener('install', e => {
  e.waitUntil(caches.open(V).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()))
})
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V && k !== SHARE).map(k => caches.delete(k)))).then(() => self.clients.claim()))
})

self.addEventListener('fetch', e => {
  const req = e.request
  // "Share to Listen" from another app: keep what was shared, then open the app, which picks it up
  if (req.method === 'POST' && new URL(req.url).pathname === '/share') {
    e.respondWith((async () => {
      try {
        const form = await req.formData()
        const c = await caches.open(SHARE)
        await Promise.all((await c.keys()).map(k => c.delete(k)))
        const files = form.getAll('files').filter(f => typeof f !== 'string' && f.size)
        await Promise.all(files.map((f, k) => c.put('/shared/file-' + k, new Response(f, { headers: { 'Content-Type': f.type || 'application/octet-stream', 'X-Name': encodeURIComponent(f.name || 'Shared file') } }))))
        const info = { title: form.get('title') || '', text: form.get('text') || '', url: form.get('url') || '', files: files.length }
        await c.put('/shared/info', new Response(JSON.stringify(info), { headers: { 'Content-Type': 'application/json' } }))
      } catch (err) { /* open the app anyway */ }
      return Response.redirect('/#/app/shared', 303)
    })())
    return
  }
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  // never cache the voice server, and leave audio range requests to the browser
  if (url.pathname.startsWith('/api/') || req.headers.has('range')) return
  const fonts = url.host === 'fonts.googleapis.com' || url.host === 'fonts.gstatic.com'
  if (url.origin !== location.origin && !fonts) return

  // pages: open at once from the saved copy and fetch the new version in the background for next time, so the
  // installed app never waits on the network to appear. With no saved copy yet, wait for the network.
  if (req.mode === 'navigate') {
    const net = fetch(req).then(r => { if (r.ok) { const c = r.clone(); caches.open(V).then(x => x.put('/', c)) } return r })
    e.waitUntil(net.catch(() => {}))
    e.respondWith(caches.match('/').then(hit => hit || net).catch(() => caches.match('/')))
    return
  }
  // built files have the content hash in their name, so a saved copy is always right
  if (url.pathname.startsWith('/assets/') || url.host === 'fonts.gstatic.com') {
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(r => { if (r.ok || r.type === 'opaque') { const c = r.clone(); caches.open(V).then(x => x.put(req, c)) } return r })))
    return
  }
  // everything else: answer from the cache at once, refresh it in the background
  e.respondWith(caches.match(req).then(hit => {
    const net = fetch(req).then(r => { if (r.ok) { const c = r.clone(); caches.open(V).then(x => x.put(req, c)) } return r }).catch(() => hit)
    return hit || net
  }))
})
