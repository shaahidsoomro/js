import { env } from 'cloudflare:workers'
import { beforeAll, describe, expect, it } from 'vitest'
import { LANGUAGES } from '../src/lib/front'
import pinned from '../dev/languages.json'
import script from '../public/translate.js?raw'
import { admin, Client, person, prepare } from './helpers'

const BROWSER = { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0', 'sec-fetch-dest': 'document', 'sec-fetch-site': 'none' }
describe('announcement bar, languages and visits', () => {
  let chief: Client, editor: Client, author: Client
  const reader = new Client()
  const total = async () => (await env.DB.prepare("SELECT n FROM visits WHERE day = 'total'").first<number>('n')) ?? 0
  const visit = async (headers: Record<string, string> = {}, path = '/', who = reader) => { const before = await total(); await (await who.fetch(path, { headers: { ...BROWSER, ...headers } })).text(); await new Promise((r) => setTimeout(r, 60)); return (await total()) - before }
  beforeAll(async () => { await prepare(); chief = await admin(); editor = await person(chief, 'editor@example.org', { is_editor: '1' }); author = await person(chief, 'author@example.org') })

  it('counts arrivals of people, once for each visit', async () => {
    expect(await visit()).toBe(1)
    expect(await visit({ 'sec-fetch-site': 'cross-site', referer: 'https://scholar.example/' }, '/issues')).toBe(1)
    expect(await visit({}, '/', author)).toBe(1)
    for (const [why, headers, path, who] of [
      ['the next page', { 'sec-fetch-site': 'same-origin' }, '/issues'], ['an old browser going on', { 'sec-fetch-site': '', referer: 'https://journal.test/' }, '/issues'], ['a reload', { 'cache-control': 'max-age=0' }], ['a robot', { 'user-agent': 'Googlebot/2.1' }], ['a page fetched ahead', { 'sec-purpose': 'prefetch' }],
      ['a missing page', {}, '/article/999'], ['a feed', {}, '/rss.xml'], ['an editor', {}, '/', 'editor'], ['the administrator', {}, '/', 'chief'],
    ] as [string, Record<string, string>, string?, string?][]) expect(await visit(headers, path, who === 'editor' ? editor : who === 'chief' ? chief : reader), why).toBe(0)
    const columns = await env.DB.prepare('SELECT name FROM pragma_table_info(?)').bind('visits').all<{ name: string }>()
    expect(columns.results.map((x) => x.name)).toEqual(['day', 'n'])
  })
  it('shows the count in the footer, with the visit itself', async () => {
    const n = await total()
    const page = await (await reader.fetch('/', { headers: BROWSER })).text()
    expect(page).toContain(`<dt>Visits</dt><dd>${n + 1}</dd>`)
  })
  it('moves the lines of the editor, then calls and news, on public pages only', async () => {
    await env.DB.prepare("INSERT INTO announcements (title, body, published_at) VALUES ('Fresh news', 'x', ?), ('Old news', 'x', '2020-01-01')").bind(new Date().toISOString()).run()
    await env.DB.prepare("INSERT INTO issues (volume, number, year, title, call_until) VALUES (9, 9, 2099, 'Rivers', '2099-01-31')").run()
    const bar = async (c: Client, path = '/about-nothing', status = 404) => (await c.get(path, status)).match(/<section class="ticker"[\s\S]*?<\/section>/)?.[0] ?? ''
    let html = await bar(reader, '/', 200)
    expect(html).toMatch(/Welcome to the Journal of Integrative[\s\S]*Call for papers: Rivers, open until 31 January 2099[\s\S]*Fresh news/)
    expect(html).not.toContain('Old news')
    for (const path of ['/dashboard', '/editor', '/submit']) { const page = await chief.get(path); expect(page).not.toContain('class="ticker"'); expect(page).not.toContain('data-languages') }
    await editor.post('/editor/front', { ticker: 'Hello <b>all</b>\nRead more | https://example.org/a', ticker_ur: 'خوش آمدید', visits_shown: '1' })
    html = await bar(reader, '/', 200)
    expect(html).toContain('Hello &lt;b&gt;all&lt;/b&gt;')
    expect(html).toContain('href="https://example.org/a"')
    expect(html).not.toContain('Fresh news')
    expect(await bar(new Client(), '/?lang=ur', 200)).toContain('خوش آمدید')
    for (const [ticker, words] of [['A | javascript:alert(1)', 'does not work'], [Array(9).fill('x').join('\n'), 'at most eight'], ['x'.repeat(161), 'up to 160']]) expect(await editor.post('/editor/front', { ticker: ticker! }, 400)).toContain(words)
    await editor.post('/editor/front', { ticker: '', ticker_ur: '' })
    const page = await reader.get('/')
    expect(page).not.toContain('class="ticker"')
    expect(page).not.toContain('class="visits"')
    await author.post('/editor/front', { ticker: 'Mine' }, 403)
  })
  it('offers each language with its file and its menu words', async () => {
    const page = await reader.get('/')
    for (const [code, name] of Object.entries(LANGUAGES)) {
      expect(page).toContain(`data-language="${code}">${name}</button>`)
      expect(script).toMatch(new RegExp(`\\n  ${code}: \\[(?:'[^']+'(?:, )?){28}\\],`))
      for (const file of Object.values(pinned.languages[code as keyof typeof pinned.languages])) expect(file.sha256).toMatch(/^[0-9a-f]{64}$/)
    }
    // A call for papers is not a telephone call, in any of the languages
    for (const code of [...Object.keys(LANGUAGES), 'ur']) expect(script.match(/const CALLS = \{(.*)\}/)![1]).toMatch(new RegExp(`\\b${code}: '`))
    // Urdu has menus of its own, and the engine for the rest
    expect(Object.keys(pinned.languages).sort()).toEqual([...Object.keys(LANGUAGES), 'ur'].sort())
    const kept = await env.DB.prepare("SELECT body_ur FROM pages WHERE slug = 'privacy'").first('body_ur')
    await env.DB.prepare("UPDATE pages SET body_ur = '' WHERE slug = 'privacy'").run()
    const urdu = await new Client().get('/p/privacy?lang=ur')
    await env.DB.prepare("UPDATE pages SET body_ur = ? WHERE slug = 'privacy'").bind(kept).run()
    expect(urdu).toContain('data-english-only')
    expect(urdu).toContain('اصل متن دکھائیں')
  })
})
