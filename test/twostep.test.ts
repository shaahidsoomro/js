import { env } from 'cloudflare:workers'
import { beforeAll, describe, expect, it } from 'vitest'
import { codeAt, stepNow } from '../src/lib/totp'
import { admin, Client, PASSWORD, person, prepare } from './helpers'

describe('two-step sign-in', () => {
  const EMAIL = 'two@example.org'
  let chief: Client
  let c: Client
  let codes: string[]
  const secret = async () => (await env.DB.prepare('SELECT totp_secret FROM users WHERE email = ?').bind(EMAIL).first<string>('totp_secret'))!
  const code = async (d = 0) => codeAt(await secret(), stepNow() + d)
  const rewind = () => env.DB.prepare('UPDATE users SET totp_step = 1 WHERE email = ?').bind(EMAIL).run()
  const half = async () => { const x = new Client(); expect(await x.post('/login', { email: EMAIL, password: PASSWORD, next: '/profile' })).toBe('/login/code?next=%2Fprofile'); return x }
  beforeAll(async () => { await prepare(); chief = await admin(); c = await person(chief, EMAIL) })

  it('makes the codes of RFC 6238', () => {
    const key = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'
    expect([59, 1111111109, 1234567890, 20000000000].map((s) => codeAt(key, Math.floor(s / 30)))).toEqual(['287082', '081804', '005924', '353130'])
  })
  it('turns on only with a right code, and ends other sessions', async () => {
    const other = new Client()
    await other.post('/login', { email: EMAIL, password: PASSWORD })
    const page = await c.get('/profile/two-step')
    expect(page).toContain('<svg class="qr"')
    expect(page).toContain((await secret()).slice(0, 4))
    expect(await c.get('/profile/two-step')).toContain((await secret()).slice(0, 4))
    await c.post('/profile/two-step', { code: '000000' }, 400)
    expect(await c.post('/profile/two-step', { code: await code() })).toContain('ok=twostep')
    await other.get('/profile', 302)
    await c.get('/profile')
    const shown = await c.post('/profile/two-step/codes', {}, 200)
    codes = shown.match(/<pre[^]*<\/pre>/)![0].match(/[a-z2-7]{4}-[a-z2-7]{4}-[a-z2-7]{4}/g)!
    expect(codes).toHaveLength(10)
    // Replacing them needs a code
    await c.post('/profile/two-step/codes', {}, 400)
  })
  it('opens nothing until the code is right, and takes each code once', async () => {
    const x = await half()
    await x.get('/profile', 302)
    await x.post('/submit', {}, 302)
    await rewind()
    const now = await code()
    expect(await x.post('/login/code', { code: now, next: '/profile' })).toBe('/profile')
    await x.get('/profile')
    const y = await half()
    expect(await y.post('/login/code', { code: now }, 400)).toContain('already used')
    expect(await y.post('/login/code', { code: codes[0]!, next: '//evil.example' })).toBe('/dashboard')
    const z = await half()
    expect(await z.post('/login/code', { code: codes[0]! }, 400)).toContain('already used')
  })
  it('ends the attempt after five wrong codes', async () => {
    const x = await half()
    for (let i = 0; i < 5; i++) await x.post('/login/code', { code: 'aaaa' }, 400)
    expect(await x.post('/login/code', { code: codes[1]! }, 403)).toContain('sign in again')
  })
  it('limits guesses for the account, whatever the address', async () => {
    let refused = 0
    for (let i = 0; i < 3; i++) { const x = await half(); for (let k = 0; k < 5; k++) refused += (await x.fetch('/login/code', { method: 'POST', body: new URLSearchParams({ code: 'bbbb' }), headers: { origin: 'https://journal.test', 'x-form': '1' } })).status === 429 ? 1 : 0 }
    expect(refused).toBeGreaterThan(0)
  })
  it('can be turned off by the person, or by an administrator', async () => {
    await c.post('/profile/two-step/off', { code: '000000' }, 400)
    await c.post('/profile/two-step/off', { code: codes[2]! })
    expect(await new Client().post('/login', { email: EMAIL, password: PASSWORD })).toBe('/dashboard')
    const again = new Client()
    await again.post('/login', { email: EMAIL, password: PASSWORD })
    await again.get('/profile/two-step')
    await again.post('/profile/two-step', { code: await code() })
    const id = await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(EMAIL).first<number>('id')
    await again.post(`/editor/users/${id}/two-step`, {}, 403)
    expect(await chief.get(`/editor/users/${id}`)).toContain('Two-step sign-in')
    await chief.post(`/editor/users/${id}/two-step`)
    expect(await new Client().post('/login', { email: EMAIL, password: PASSWORD })).toBe('/dashboard')
  })
})
