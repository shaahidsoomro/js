/// <reference types="vite/client" />
import { env } from 'cloudflare:workers'
import { beforeAll, describe, expect, it } from 'vitest'
import { UR } from '../src/lib/ur'
import { DECLARATIONS } from '../src/views/submission'
import { NOTICE_KINDS } from '../src/views/ui'
import { admin, Client, idIn, manuscript, PASSWORD, prepare } from './helpers'

const SOURCES = import.meta.glob('../src/**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true }) as Record<string, string>
// Shown only in the English editorial office or during first set-up
const ENGLISH = ['Set up', 'Create the first administrator', 'Setup token', 'The SETUP_TOKEN secret you set in Cloudflare.', 'Create administrator']

beforeAll(prepare)

describe('languages', () => {
  it('has an Urdu wording, with the same values, for every phrase', () => {
    const used = Object.entries(SOURCES).filter(([f]) => !f.endsWith('/ur.ts')).flatMap(([, s]) => [...s.matchAll(/\bt\('((?:[^'\\]|\\.)*)'/g)].map((m) => m[1]!.replace(/\\'/g, "'")))
    expect(used.length).toBeGreaterThan(200)
    expect([...new Set(used)].filter((k) => !(k in UR) && !ENGLISH.includes(k))).toEqual([])
    expect([...DECLARATIONS.flatMap(([, label, hint]) => [label, hint]), ...Object.values(NOTICE_KINDS)].filter((k) => !(k in UR))).toEqual([])
    const values = (s: string) => [...s.matchAll(/\{\w+\}/g)].map((m) => m[0]).sort().join()
    expect(Object.entries(UR).filter(([k, v]) => values(k) !== values(v)).map(([k]) => k)).toEqual([])
  })

  it('switches to Urdu, remembers it, and reads right to left', async () => {
    const c = new Client()
    expect(await c.get('/')).toContain('<html lang="en" dir="ltr">')
    const r = await c.fetch('/?lang=ur')
    expect(r.headers.get('set-cookie')).toMatch(/^lang=ur/)
    expect(await r.text()).toContain('<html lang="ur" dir="rtl">')
    const home = await c.get('/')
    for (const text of ['تلاش', 'سال میں دو شمارے', 'ہم مرتبہ جائزہ شدہ', 'دو طرفہ گمنام']) expect(home).toContain(text)
    expect(await c.get('/p/privacy')).toContain('صرف انگریزی میں')
    expect(await c.get('/article/999', 404)).toContain('یہ مضمون نہیں ملا۔')
    expect(await c.post('/login', { email: '', password: 'x' }, 400)).toBe('«ای میل» لازمی ہے۔')
    expect(await c.get('/?lang=xx')).toContain('lang="ur"')
    expect(await c.get('/?lang=en')).toContain('lang="en"')
  })

  it('has hand-written Urdu for every page, with the same parts, numbers and links as the English', async () => {
    const { results } = await env.DB.prepare("SELECT slug, body, body_ur, published FROM pages").all<{ slug: string; body: string; body_ur: string; published: number }>()
    expect(results.length).toBe(7)
    for (const { slug, body, body_ur, published } of results) {
      const count = (s: string, p: RegExp) => (s.match(p) ?? []).length
      for (const part of [/^## /gm, /^- /gm, /\n\n/g, /\*\*/g]) expect(count(body_ur, part), `${slug} ${part}`).toBe(count(body, part))
      for (const part of [/\]\([^)]+\)/g, /\{\w+\}/g, /\d,\d{3}/g]) expect((body_ur.match(part) ?? []).sort(), `${slug} ${part}`).toEqual((body.match(part) ?? []).sort())
      if (!published) continue
      const page = await new Client().get(`/p/${slug}?lang=ur`)
      expect(page).not.toContain('data-english-only')
      expect(page).toContain('<div class="prose" lang="ur" dir="rtl" translate="no">')
      expect(page).not.toMatch(/\{(journal|acronym|fees)\}/)
    }
  })

  it('keeps the editorial office in English', async () => {
    const a = await admin()
    const page = await (await a.fetch('/editor', { headers: { cookie: `${a.cookie}; lang=ur` } })).text()
    expect(page).toContain('<html lang="en"')
    expect(page).toContain('Submissions')
  })

  it('shows an announcement in the Urdu of its editor', async () => {
    const editor = new Client()
    await editor.post('/login', { email: 'admin@example.org', password: PASSWORD })
    await editor.post('/editor/announcements/new', { title: 'Office closed', body: 'We are away.', title_ur: 'دفتر بند ہے', body_ur: 'ہم JIHSS کے دفتر میں نہیں۔' })
    const n = await env.DB.prepare('SELECT MAX(id) AS id FROM announcements').first<number>('id')
    for (const path of ['/', '/announcements', `/announcements/${n}`]) {
      const page = await new Client().get(`${path}?lang=ur`)
      expect(page).toContain('دفتر بند ہے')
      expect(page).not.toContain('Office closed')
      expect(await new Client().get(path)).toContain('Office closed')
    }
    expect(await new Client().get(`/announcements/${n}?lang=ur`)).toContain('<div class="prose" lang="ur" dir="rtl" translate="no">')
    const undo = (await editor.post(`/editor/announcements/${n}`, { title: 'Office open', body: 'We are back.', title_ur: '', body_ur: '' })).split('undo=')[1]
    expect(await new Client().get(`/announcements/${n}?lang=ur`)).toContain('Office open')
    await editor.post(`/editor/undo/${undo}`)
    expect(await new Client().get(`/announcements/${n}?lang=ur`)).toContain('دفتر بند ہے')
  })

  it('takes Urdu articles only with an English title and abstract', async () => {
    const a = await admin().catch(() => null) ?? new Client()
    if (!a.cookie) await a.post('/login', { email: 'admin@example.org', password: 'correct horse battery' })
    const urdu = { language: 'ur', title: 'پہاڑی گھرانوں کی معیشت' }
    expect(await a.post('/submit', manuscript(urdu), 400)).toMatch(/in English/)
    const id = idIn(await a.post('/submit', manuscript({ ...urdu, title_alt: 'Economies of upland households', abstract_alt: 'About households.' })))
    expect(await env.DB.prepare('SELECT language, title_alt FROM submissions WHERE id = ?').bind(id).first()).toEqual({ language: 'ur', title_alt: 'Economies of upland households' })
  })
})
