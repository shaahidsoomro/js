import { Hono } from 'hono'
import type { App, Article, C } from '../types'
import { all, articles, issueName, one } from '../lib/db'
import { fill, list, xml } from '../lib/text'
import { names, origin } from '../views/ui'

export const feeds = new Hono<App>()
const send = (c: C, body: string, type = 'application/xml') => c.body(`<?xml version="1.0" encoding="UTF-8"?>\n${body}`, 200, { 'content-type': `${type}; charset=utf-8` })
const tag = (name: string, value: string) => (value ? `<${name}>${xml(value)}</${name}>` : '')

feeds.get('/robots.txt', (c) => c.text(c.get('settings').launched === '1'
  ? `User-agent: *\nDisallow: /editor\nDisallow: /dashboard\nDisallow: /search?\nSitemap: ${origin(c)}/sitemap.xml\n` : 'User-agent: *\nDisallow: /\n'))

/** Makes the site installable as an app. */
feeds.get('/manifest.webmanifest', (c) => {
  const s = c.get('settings')
  const page = (name: string, url: string) => ({ name, url, icons: [{ src: '/app/icon-192.png', sizes: '192x192', type: 'image/png' }] })
  return c.body(JSON.stringify({
    id: '/', start_url: '/', scope: '/', display: 'standalone', lang: 'en', dir: 'ltr', categories: ['education', 'books'],
    name: s.name, short_name: s.acronym || s.name, description: `Open-access journal published by the ${s.publisher}.`, theme_color: '#000000', background_color: '#00c3f2',
    icons: [...[192, 512].map((n) => ({ src: `/app/icon-${n}.png`, sizes: `${n}x${n}`, type: 'image/png', purpose: 'any' })), { src: '/app/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }],
    screenshots: [{ src: '/app/screen-wide.png', sizes: '1280x720', type: 'image/png', form_factor: 'wide', label: 'Homepage' }, { src: '/app/screen-narrow.png', sizes: '540x960', type: 'image/png', form_factor: 'narrow', label: 'Homepage on a phone' }],
    shortcuts: [page('Current issue', '/current'), page('Search articles', '/search'), page('Your dashboard', '/dashboard'), ...(s.accepting === '1' ? [page('Submit a manuscript', '/submit')] : [])],
  }), 200, { 'content-type': 'application/manifest+json; charset=utf-8', 'cache-control': 'public, max-age=3600' })
})

feeds.get('/sitemap.xml', async (c) => {
  const base = origin(c)
  const [items, issues, news] = await Promise.all([
    all<{ id: number; updated_at: string }>(c.env.DB, "SELECT id, updated_at FROM submissions WHERE status = 'published' ORDER BY id DESC LIMIT 40000"),
    all<{ id: number }>(c.env.DB, 'SELECT id FROM issues WHERE published_at IS NOT NULL'), all<{ id: number }>(c.env.DB, 'SELECT id FROM announcements LIMIT 5000'),
  ])
  const urls = ['/', '/issues', '/board', '/announcements', '/calls', ...(c.get('settings').publisher_page === '1' ? ['/publisher'] : []), ...c.get('pages').map((p) => `/p/${p.slug}`), ...issues.map((i) => `/issues/${i.id}`), ...news.map((n) => `/announcements/${n.id}`)].map((p) => `<url><loc>${xml(base + p)}</loc></url>`)
  return send(c, `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.join('')}${items.map((a) => `<url><loc>${xml(base)}/article/${a.id}</loc><lastmod>${a.updated_at.slice(0, 10)}</lastmod></url>`).join('')}</urlset>`)
})

feeds.get('/rss.xml', async (c) => {
  const base = origin(c)
  const s = c.get('settings')
  const items = await articles(c.env.DB, '1', [], 'ORDER BY s.published_at DESC, s.id DESC LIMIT 30')
  return send(c, `<rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel>${tag('title', s.name ?? '')}${tag('link', base)}${tag('description', fill(s, s.introduction || '{journal}'))}${items.map((a) =>
    `<item>${tag('title', a.title)}${tag('link', `${base}/article/${a.id}`)}<guid>${xml(base)}/article/${a.id}</guid>${tag('dc:creator', names(a.authors))}${tag('pubDate', new Date(a.published_at!).toUTCString())}${tag('description', a.abstract)}</item>`).join('')}</channel></rss>`, 'application/rss+xml')
})

// OAI-PMH 2.0, https://www.openarchives.org/OAI/openarchivesprotocol.html
const BATCH = 100
const ARGUMENTS: Record<string, { required: string[]; optional: string[] }> = {
  Identify: { required: [], optional: [] }, ListMetadataFormats: { required: [], optional: ['identifier'] }, ListSets: { required: [], optional: ['resumptionToken'] },
  GetRecord: { required: ['identifier', 'metadataPrefix'], optional: [] }, ListIdentifiers: { required: ['metadataPrefix'], optional: ['from', 'until', 'set'] }, ListRecords: { required: ['metadataPrefix'], optional: ['from', 'until', 'set'] },
}
const stamp = (iso: string) => `${iso.slice(0, 19)}Z`
class OaiError extends Error { constructor(readonly code: string, message: string) { super(message) } }

const oai = async (c: C) => {
  const base = `${origin(c)}/oai`
  const pairs = c.req.method === 'POST' ? [...new URLSearchParams(await c.req.text())] : [...new URL(c.req.url).searchParams]
  const args = Object.fromEntries(pairs)
  let request = `<request>${xml(base)}</request>`
  let body: string
  try {
    const rule = Object.hasOwn(ARGUMENTS, args.verb ?? '') ? ARGUMENTS[args.verb!] : undefined
    if (!rule || pairs.filter(([k]) => k === 'verb').length !== 1) throw new OaiError('badVerb', 'The verb is missing, repeated or not recognised.')
    const given = Object.keys(args).filter((k) => k !== 'verb')
    const resuming = args.verb!.startsWith('List') && args.resumptionToken !== undefined && given.length === 1
    if (new Set(pairs.map(([k]) => k)).size !== pairs.length || (!resuming && (rule.required.some((k) => !args[k]) || given.some((k) => ![...rule.required, ...rule.optional].includes(k))))) throw new OaiError('badArgument', 'The arguments are missing, repeated or not allowed.')
    request = `<request ${pairs.map(([k, v]) => `${k}="${xml(v)}"`).join(' ')}>${xml(base)}</request>`
    body = `<${args.verb}>${await answer(c, args, resuming, base)}</${args.verb}>`
  } catch (e) {
    if (!(e instanceof OaiError)) throw e
    body = `<error code="${e.code}">${xml(e.message)}</error>`
  }
  return send(c, `<OAI-PMH xmlns="http://www.openarchives.org/OAI/2.0/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.openarchives.org/OAI/2.0/ http://www.openarchives.org/OAI/2.0/OAI-PMH.xsd"><responseDate>${stamp(new Date().toISOString())}</responseDate>${request}${body}</OAI-PMH>`, 'text/xml')
}
feeds.get('/oai', oai)
feeds.post('/oai', oai)

async function answer(c: C, args: Record<string, string>, resuming: boolean, base: string): Promise<string> {
  const db = c.env.DB
  const s = c.get('settings')
  const prefix = `oai:${new URL(base).hostname}:article/`
  const header = (a: Article) => `<header><identifier>${xml(prefix)}${a.id}</identifier><datestamp>${stamp(a.updated_at)}</datestamp></header>`
  const record = (a: Article) => {
    const url = `${origin(c)}/article/${a.id}`
    const dc = [['title', a.title], ['title', a.title_alt], ...a.authors.map((x) => ['creator', `${x.family_name}, ${x.given_name}`]), ...list(a.keywords).map((k) => ['subject', k]), ['description', a.abstract], ['description', a.abstract_alt], ['publisher', s.publisher], ['date', a.published_at!.slice(0, 10)],
      ['type', 'info:eu-repo/semantics/article'], ['format', a.galley ? 'application/pdf' : ''], ['identifier', url], ['identifier', a.doi && `https://doi.org/${a.doi}`], ['source', `${s.name}; ${issueName(a.issue)}${a.pages && `; ${a.pages}`}`], ['source', s.issn_online], ['source', s.issn_print], ['language', a.language], ['relation', a.galley ? `${url}/pdf` : ''], ['rights', s.licence_url || s.licence_name]]
    return `<record>${header(a)}<metadata><oai_dc:dc xmlns:oai_dc="http://www.openarchives.org/OAI/2.0/oai_dc/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.openarchives.org/OAI/2.0/oai_dc/ http://www.openarchives.org/OAI/2.0/oai_dc.xsd">${dc.map(([k, v]) => tag(`dc:${k}`, v ?? '')).join('')}</oai_dc:dc></metadata></record>`
  }
  const find = async (identifier: string) => {
    const id = identifier.startsWith(prefix) ? identifier.slice(prefix.length) : ''
    const [a] = /^[1-9]\d{0,14}$/.test(id) ? await articles(db, 's.id = ?', [Number(id)]) : []
    if (!a) throw new OaiError('idDoesNotExist', 'No published article has this identifier.')
    return a
  }
  switch (args.verb) {
    case 'Identify': {
      const first = await one<{ at: string | null }>(db, "SELECT MIN(updated_at) AS at FROM submissions WHERE status = 'published'")
      return `${tag('repositoryName', s.name ?? '')}${tag('baseURL', base)}<protocolVersion>2.0</protocolVersion>${tag('adminEmail', s.contact_email || `postmaster@${new URL(base).hostname}`)}<earliestDatestamp>${stamp(first?.at ?? new Date().toISOString())}</earliestDatestamp><deletedRecord>no</deletedRecord><granularity>YYYY-MM-DDThh:mm:ssZ</granularity>`
    }
    case 'ListMetadataFormats':
      if (args.identifier) await find(args.identifier)
      return '<metadataFormat><metadataPrefix>oai_dc</metadataPrefix><schema>http://www.openarchives.org/OAI/2.0/oai_dc.xsd</schema><metadataNamespace>http://www.openarchives.org/OAI/2.0/oai_dc/</metadataNamespace></metadataFormat>'
    case 'ListSets': throw new OaiError('noSetHierarchy', 'This repository does not use sets.')
  }
  let state = { from: args.from ?? '', until: args.until ?? '', at: '', id: 0 }
  if (resuming) {
    try {
      const [from, until, at, id] = JSON.parse(atob(args.resumptionToken!)) as unknown[]
      if (typeof from !== 'string' || typeof until !== 'string' || typeof at !== 'string' || !Number.isSafeInteger(id)) throw 0
      state = { from, until, at, id: id as number }
    } catch { throw new OaiError('badResumptionToken', 'The resumption token is not valid.') }
  } else {
    if (args.metadataPrefix !== 'oai_dc') throw new OaiError('cannotDisseminateFormat', 'Only oai_dc is available.')
    if (args.set) throw new OaiError('noSetHierarchy', 'This repository does not use sets.')
    const valid = (v: string) => /^\d{4}-\d\d-\d\d(T\d\d:\d\d:\d\dZ)?$/.test(v) && !Number.isNaN(Date.parse(v))
    if ([state.from, state.until].some((v) => v && !valid(v)) || (state.from && state.until && (state.from.length !== state.until.length || state.from > state.until))) throw new OaiError('badArgument', 'The dates are not valid.')
  }
  if (args.verb === 'GetRecord') return record(await find(args.identifier!))
  const rows = await articles(db, "s.updated_at >= ? AND s.updated_at <= ? AND (s.updated_at, s.id) > (?, ?)", [
    // Datestamps show whole seconds, so "until" covers the full second or day
    state.from.replace('Z', ''), state.until ? (state.until.length === 10 ? `${state.until}T23:59:59.999Z` : state.until.replace('Z', '.999Z')) : '9999', state.at, state.id, BATCH + 1], 'ORDER BY s.updated_at, s.id LIMIT ?')
  if (!rows.length) throw new OaiError(resuming ? 'badResumptionToken' : 'noRecordsMatch', 'No records match.')
  const shown = rows.slice(0, BATCH)
  const last = shown.at(-1)!
  const token = rows.length > BATCH ? `<resumptionToken>${btoa(JSON.stringify([state.from, state.until, last.updated_at, last.id]))}</resumptionToken>` : resuming ? '<resumptionToken/>' : ''
  return shown.map(args.verb === 'ListRecords' ? record : header).join('') + token
}
