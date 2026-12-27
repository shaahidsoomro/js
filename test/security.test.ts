import { env } from 'cloudflare:workers'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { admin, Client, lastMail, PASSWORD, person, prepare, token } from './helpers'
import { deliver } from '../src/lib/mail'

let chief: Client
beforeAll(async () => { await prepare(); chief = await admin() })

describe('accounts', () => {
  const details = { given_name: 'Reg', family_name: 'User', email: 'reg@example.org', password: PASSWORD, consent: '1' }
  it('registers, confirms and signs in', async () => {
    const c = new Client()
    expect(await c.post('/register', { ...details, password: 'short' }, 400)).toMatch(/12 characters/)
    const first = await c.post('/register', details)
    const verify = await token('reg@example.org')
    expect(await c.post('/register', details)).toBe(first)
    expect((await lastMail('reg@example.org')).subject).toMatch(/already have/)
    await c.post('/login', { email: details.email, password: PASSWORD }, 403)
    await c.post('/verify', { token: verify }, 400)
    const latest = await token('reg@example.org')
    await c.get(`/verify?token=${latest}`)
    await c.post('/verify', { token: latest })
    await c.post('/verify', { token: latest }, 400)
    expect(await c.post('/login', { email: 'REG@example.org', password: PASSWORD, next: '/submit' })).toBe('/submit')
    expect(c.cookie).toMatch(/^__Host-session=/)
    await c.post('/logout')
    await c.fetch('/dashboard').then((r) => expect(r.headers.get('location')).toContain('/login'))
  })
  it('never redirects to another site', async () => {
    for (const next of ['//evil.test', '/\\evil.test', 'https://evil.test', 'javascript:alert(1)']) expect(await new Client().post('/login', { email: 'admin@example.org', password: PASSWORD, next })).toBe('/dashboard')
  })
  it('gives the same answer for unknown accounts', async () => {
    const c = new Client()
    expect(await c.post('/login', { email: 'admin@example.org', password: 'wrong password' }, 400)).toBe(await c.post('/login', { email: 'nobody@example.org', password: 'wrong password' }, 400))
    expect(await c.post('/forgot', { email: 'nobody@example.org' })).toBe(await c.post('/forgot', { email: 'reg@example.org' }))
  })
  it('ends every session after a reset, and when disabled', async () => {
    const p = await person(chief, 'reset@example.org')
    await p.get('/dashboard')
    const c = new Client()
    await c.post('/forgot', { email: 'reset@example.org' })
    await c.post('/reset', { token: await token('reset@example.org'), password: `${PASSWORD} 2` })
    await p.get('/dashboard', 302)
    await c.post('/login', { email: 'reset@example.org', password: `${PASSWORD} 2` })
    const id = await env.DB.prepare("SELECT id FROM users WHERE email = 'reset@example.org'").first('id')
    await chief.post(`/editor/users/${id}`, { disabled: '1' })
    await c.get('/dashboard', 302)
  })
  it('limits repeated attempts', async () => {
    const c = new Client()
    const codes: number[] = []
    for (let i = 0; i < 12; i++) { const r = await c.fetch('/verify', { method: 'POST', body: new URLSearchParams({ token: 'x' }), headers: { origin: 'https://journal.test' } }); await r.text(); codes.push(r.status) }
    expect(codes).toContain(429)
  })
  it('closes setup once an administrator exists', async () => {
    await new Client().get('/setup', 404)
    await new Client().post('/setup', { token: 'test-setup-token' }, 404)
  })
})

describe('access', () => {
  it('keeps authors and editors out of pages above their role', async () => {
    const author = await person(chief, 'plain@example.org')
    const editor = await person(chief, 'editor@example.org', { is_editor: '1' })
    for (const p of ['/editor', '/editor/issues', '/editor/content', '/editor/users', '/editor/settings', '/editor/submissions/1']) { await author.get(p, 403); await new Client().get(p, 302) }
    await editor.get('/editor'); await editor.get('/editor/content')
    for (const p of ['/editor/users', '/editor/settings', '/editor/users/1']) await editor.get(p, 403)
    await editor.post('/editor/users/1/link', {}, 403)
    await editor.post('/editor/settings', { name: 'x' }, 403)
  })
  it('refuses forms sent from another site', async () => {
    const r = await chief.fetch('/editor/issues', { method: 'POST', body: new URLSearchParams({ volume: '9', number: '9', year: '2027' }), headers: { origin: 'https://evil.test', 'sec-fetch-site': 'cross-site' } })
    expect(r.status).toBe(403)
    await r.text()
  })
  it('keeps the last administrator', async () => { expect(await chief.post('/editor/users/1', { is_editor: '1' }, 400)).toMatch(/own administrator/) })
})

describe('content', () => {
  it('escapes everything editors type', async () => {
    await chief.post('/editor/announcements/new', { title: '<script>alert(1)</script>', body: '<img src=x onerror=alert(1)>\n\n[bad](javascript:alert(1)) [good](https://example.org/?a=1&b=2) **bold**' })
    const page = await new Client().get('/announcements/1')
    expect(page).not.toMatch(/<img|<script>alert|href="javascript/)
    expect(page).toContain('<strong>bold</strong>')
    expect(page).toMatch(/href="https:\/\/example\.org\/\?a=1&(#38|amp);b=2"/)
  })
  it('hides drafts, checks settings and stays out of search engines until launch', async () => {
    const v = new Client()
    await v.get('/p/archiving', 404)
    await chief.get('/p/archiving')
    expect(await v.get('/p/about')).toContain('The Journal of Integrative Humanities and Social Sciences (JIHSS) provides')
    await v.get('/p/about')
    expect(await v.get('/robots.txt')).toContain('Disallow: /\n')
    const good = { name: 'New Name', acronym: 'NN', publisher: 'PAA', review_days: '21', issn_online: '20496303', launched: '1', accepting: '1' }
    expect(await chief.post('/editor/settings', { ...good, issn_online: '2049-6304' }, 400)).toMatch(/ISSN/)
    expect(await chief.post('/editor/settings', { ...good, licence_url: 'javascript:alert(1)' }, 400)).toMatch(/web address/)
    await chief.post('/editor/settings', good)
    expect(await v.get('/')).toContain('e-ISSN: 2049-6303')
    expect(await v.get('/robots.txt')).toContain('Sitemap:')
    expect(await v.get('/p/about')).toContain('The New Name (NN) provides')
    for (const p of ['/', '/p/about', '/p/peer-review', '/p/open-access', '/p/ethics']) expect(await v.get(p), p).not.toMatch(/\{(journal|acronym)\}|\[e\.g\.|Pakistan Journal/)
  })
  it('sends security headers and hides nothing from odd paths', async () => {
    const r = await new Client().fetch('/')
    expect(await r.text()).toMatch(/^<!DOCTYPE html><html/)
    expect(r.headers.get('content-security-policy')).toContain("default-src 'self'")
    expect(r.headers.get('x-frame-options')).toBe('DENY')
    for (const p of ['/nope', '/article/0', '/article/abc', '/article/9999999999999999', '/issues/-1']) await new Client().get(p, 404)
  })
})

describe('mail', () => {
  it('sends once, forgets the text, and retries failures later', async () => {
    await env.DB.prepare('DELETE FROM outbox').run()
    await new Client().post('/forgot', { email: 'admin@example.org' })
    const sent: { to: string[]; from: string }[] = []
    const ready = { ...env, MAIL_FROM: 'journal@example.org', RESEND_API_KEY: 'test' }
    const answer = (reply: (m: { to: string[]; from: string }) => Response) => vi.stubGlobal('fetch', async (url: string, init: { body: string }) => { expect(url).toBe('https://api.resend.com/emails'); return reply(JSON.parse(init.body)) })
    answer(() => new Response('limit', { status: 429 }))
    await deliver(ready)
    expect(await env.DB.prepare('SELECT attempts, next_at > created_at AS later FROM outbox').first()).toEqual({ attempts: 0, later: 1 })
    await env.DB.prepare("UPDATE outbox SET next_at = '2000'").run()
    answer(() => new Response('E_DOWN', { status: 500 }))
    await deliver(ready)
    expect(await env.DB.prepare('SELECT attempts, last_error, next_at > created_at AS later FROM outbox').first()).toEqual({ attempts: 1, last_error: 'Error: 500 E_DOWN', later: 1 })
    answer((m) => { sent.push(m); return Response.json({ id: '1' }) })
    await deliver(ready)
    expect(sent).toHaveLength(0)
    await env.DB.prepare("UPDATE outbox SET next_at = '2000'").run()
    await Promise.all([deliver(ready), deliver(ready)])
    vi.unstubAllGlobals()
    expect(sent.map((m) => m.to)).toEqual([['admin@example.org']])
    expect(sent[0]!.from).toMatch(/^"[^"]+" <journal@example\.org>$/)
    expect(await env.DB.prepare('SELECT body FROM outbox').first('body')).toBe('')
  })
})
