// Lets the journal open like an app, and keeps public pages readable without a connection.
// The network always comes first, so readers see the newest version. A copy is kept only of the site's own design files and
// of answers that the server marks with x-offline: public pages for people who are not signed in, and published PDFs.
const DESIGN = 'journal-design-1'
const PAGES = 'journal-pages-1'
const PAPERS = 'journal-papers-1'
const FIRST = ['/site.css', '/site.js', '/prefs.js', '/brand.svg', '/river.svg', '/icon.svg', '/pattern.svg', '/pattern-dark.svg', '/fonts/montserrat-latin-wght-normal.woff2', '/fonts/amatic-sc-latin-700-normal.woff2', '/fonts/noto-nastaliq-urdu-arabic-wght-normal.woff2']
const isDesign = (path) => /^\/(fonts\/|app\/|languages\/(engine\/|index\.json)|[\w-]+\.(css|js|svg)$)/.test(path) && path !== '/sw.js'

self.addEventListener('install', (e) => e.waitUntil((async () => {
  const design = await caches.open(DESIGN)
  await design.addAll(FIRST)
  // Without cookies, so that the page holds nobody's name
  await design.put('/offline', await fetch('/offline', { credentials: 'omit' }))
  await self.skipWaiting()
})()))
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  // Older copies go. Language files belong to translate.js
  for (const name of await caches.keys()) if (/^journal-(design|pages|papers)-/.test(name) && ![DESIGN, PAGES, PAPERS].includes(name)) await caches.delete(name)
  await self.registration.navigationPreload?.enable()
  await self.clients.claim()
})()))

/** Keeps the newest copy, and no more than so many. */
async function keep(name, url, answer, most) {
  try {
    const store = await caches.open(name)
    await store.delete(url)
    await store.put(url, answer)
    const all = await store.keys()
    for (const old of all.slice(0, Math.max(0, all.length - most))) await store.delete(old)
  } catch { /* the device is full; the page still opens */ }
}
/** One copy for each page, whatever its language was. */
const address = (request) => { const url = new URL(request.url); url.searchParams.delete('lang'); url.hash = ''; return url.href }
const find = async (request, names) => { for (const name of names) { const found = await (await caches.open(name)).match(address(request), { ignoreVary: true }); if (found) return found } }

async function answer(e) {
  const { request } = e
  const path = new URL(request.url).pathname
  if (path.startsWith('/fonts/')) { const found = await find(request, [DESIGN]); if (found) return found }
  let fresh
  try { fresh = await e.preloadResponse ?? await fetch(request) } catch (error) {
    const found = await find(request, isDesign(path) ? [DESIGN] : [PAGES, PAPERS])
    if (found) return found
    if (request.mode === 'navigate' && request.destination === 'document') return (await (await caches.open(DESIGN)).match('/offline')) ?? Response.error()
    throw error
  }
  if (fresh.status === 200 && !fresh.redirected) {
    if (isDesign(path)) e.waitUntil(keep(DESIGN, address(request), fresh.clone(), 80))
    else if (fresh.headers.get('x-offline')) e.waitUntil(keep(path.endsWith('/pdf') ? PAPERS : PAGES, address(request), fresh.clone(), path.endsWith('/pdf') ? 20 : 80))
    // A page that is gone, or was taken back, is not kept either
  } else if ([403, 404, 410].includes(fresh.status)) e.waitUntil(Promise.all([PAGES, PAPERS].map(async (n) => (await caches.open(n)).delete(address(request)))))
  return fresh
}
self.addEventListener('fetch', (e) => {
  const { request } = e
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== location.origin) return
  // Parts of a file, and language files, go straight to the network
  if (request.mode !== 'navigate' && (request.headers.has('range') || !(isDesign(url.pathname) || request.destination === 'image'))) return
  e.respondWith(answer(e))
})
