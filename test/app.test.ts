import { env } from 'cloudflare:workers'
import { beforeAll, describe, expect, it } from 'vitest'
import { admin, Client, person, prepare } from './helpers'

describe('installable app', () => {
  const reader = new Client()
  let chief: Client, author: Client
  const kept = async (c: Client, path: string) => { const r = await c.fetch(path); await r.arrayBuffer(); return [r.status, r.headers.get('x-offline')] }
  beforeAll(async () => { await prepare(); chief = await admin(); author = await person(chief, 'author@example.org') })
  it('describes itself, with the name from the settings', async () => {
    const r = await reader.fetch('/manifest.webmanifest')
    expect(r.headers.get('content-type')).toContain('application/manifest+json')
    const m = await r.json() as { name: string; short_name: string; display: string; icons: { sizes: string; purpose: string }[] }
    expect(m).toMatchObject({ name: 'Journal of Integrative Humanities and Social Sciences', short_name: 'JIHSS', display: 'standalone' })
    expect(m.icons.map((i) => i.purpose)).toContain('maskable')
    expect(await reader.get('/')).toContain('rel="manifest"')
  })
  it('lets browsers keep public pages, but never a page of someone who is signed in', async () => {
    for (const path of ['/', '/issues', '/p/about', '/board', '/?lang=en']) {
      expect(await kept(reader, path), path).toEqual([200, '1'])
      for (const c of [author, chief]) expect((await kept(c, path))[1], path).toBeNull()
    }
    for (const path of ['/login', '/search?q=a', '/alerts', '/register', '/?ok=saved', '/article/99', '/manifest.webmanifest']) expect((await kept(reader, path))[1], path).toBeNull()
    for (const path of ['/dashboard', '/profile', '/editor', '/editor/users', '/submit']) expect((await kept(chief, path))[1], path).toBeNull()
  })
  it('has a page for no connection, in both languages', async () => {
    const page = await reader.get('/offline')
    for (const x of ['You are offline', 'آپ آف لائن ہیں', 'data-kept']) expect(page).toContain(x)
  })
  it('tells readers what their browser keeps', async () => { expect(await env.DB.prepare("SELECT body FROM pages WHERE slug = 'privacy'").first('body')).toContain('without a connection') })
})
