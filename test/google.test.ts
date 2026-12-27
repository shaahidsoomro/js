import { env } from 'cloudflare:workers'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { codeAt, stepNow } from '../src/lib/totp'
import { admin, Client, lastMail, PASSWORD, person, prepare, token } from './helpers'

describe('sign in with Google', () => {
  let chief: Client
  let says: Record<string, unknown> = {}
  let sent: URLSearchParams
  const user = (email: string) => env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(email).first<Record<string, unknown>>()
  /** Go to Google and come back as this person. */
  const go = async (c: Client, who: Record<string, unknown>, next = '', change: { state?: string } = {}) => {
    const to = new URL((await c.fetch(`/login/google${next && `?next=${next}`}`)).headers.get('location')!)
    expect(to.origin + to.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    expect(to.searchParams.get('scope')).toBe('openid email profile')
    says = { iss: 'https://accounts.google.com', aud: 'signin', exp: Date.now() / 1000 + 3600, nonce: to.searchParams.get('nonce'), email_verified: true, given_name: 'Gul', family_name: 'Khan', ...who }
    const r = await c.fetch(`/login/google/return?code=abc&state=${change.state ?? to.searchParams.get('state')}`)
    return { status: r.status, to: r.headers.get('location'), body: await r.text() }
  }
  const join = { given_name: 'Gul', family_name: 'Khan', consent: '1' }
  beforeAll(async () => { await prepare(); chief = await admin() })
  beforeEach(() => { vi.stubGlobal('fetch', async (_: string, init: RequestInit) => { sent = init.body as URLSearchParams; return Response.json({ id_token: `x.${Buffer.from(JSON.stringify(says)).toString('base64url')}.x` }) }) })
  afterEach(() => { vi.unstubAllGlobals() })

  it('shows both buttons, and keeps the page to return to', async () => {
    const c = new Client()
    expect(await c.get('/login?next=/submit')).toMatch(/href="\/login\/google\?next=%2Fsubmit"[^]*Sign in with Google/)
    expect(await c.get('/register')).toContain('Sign up with Google')
  })
  it('makes an account only after the details and consent', async () => {
    const c = new Client()
    expect((await go(c, { sub: '1', email: 'Gul@gmail.com' }, '/submit')).to).toBe('/register/google')
    expect(sent.get('redirect_uri')).toBe('https://journal.test/login/google/return')
    expect(await user('gul@gmail.com')).toBeNull()
    expect(await c.get('/register/google')).toMatch(/gul@gmail\.com[^]*value="Gul"/)
    await c.post('/register/google', { ...join, consent: '' }, 400)
    expect(await c.post('/register/google', join)).toBe('/check-email?for=account')
    expect(await c.get('/check-email?for=account')).toContain('not active until')
    // Even a Gmail address opens nothing before the link in the email is used
    expect(await user('gul@gmail.com')).toMatchObject({ verified_at: null })
    expect((await lastMail('gul@gmail.com')).subject).toContain('Confirm')
    await c.get('/profile', 302)
    expect((await go(c, { sub: '1', email: 'gul@gmail.com' })).to).toBe('/check-email?for=account')
    await c.get('/profile', 302)
    await c.post('/verify', { token: await token('gul@gmail.com') })
    expect(await user('gul@gmail.com')).toMatchObject({ google_sub: '1', password_hash: null, is_admin: 0, is_editor: 0 })
    expect((await lastMail('gul@gmail.com')).subject).toContain('Welcome to')
    expect((await go(c, { sub: '1', email: 'gul@gmail.com' }, '/submit')).to).toBe('/submit')
    expect(await c.get('/profile')).toContain('This account has no password')
    await c.post('/profile/password', { current: 'x', password: PASSWORD }, 400)
    await new Client().post('/login', { email: 'gul@gmail.com', password: PASSWORD }, 400)
    // Next time it opens at once, even after the address changed at Google
    const again = new Client()
    expect((await go(again, { sub: '1', email: 'new@gmail.com' })).to).toBe('/dashboard')
    expect(await again.get('/profile')).toContain('gul@gmail.com')
  })
  it('opens an existing account when Google runs the address, and keeps its password', async () => {
    await person(chief, 'member@gmail.com')
    const c = new Client()
    expect((await go(c, { sub: '2', email: 'member@gmail.com' })).to).toBe('/dashboard')
    await new Client().post('/login', { email: 'member@gmail.com', password: PASSWORD })
    // Another Google account with the same address later is not let in
    expect((await go(new Client(), { sub: '2b', email: 'member@gmail.com' })).status).toBe(409)
    await person(chief, 'dean@uni.example')
    expect((await go(new Client(), { sub: '3', email: 'dean@uni.example' })).status).toBe(409)
    expect((await user('dean@uni.example'))!.google_sub).toBeNull()
    expect((await go(new Client(), { sub: '3', email: 'dean@uni.example', hd: 'uni.example' })).to).toBe('/dashboard')
  })
  it('removes the password of someone who registered another person’s address', async () => {
    await new Client().post('/register', { ...join, email: 'victim@gmail.com', password: PASSWORD })
    const link = await token('victim@gmail.com')
    const owner = new Client()
    expect((await go(owner, { sub: '4', email: 'victim@gmail.com' })).to).toBe('/check-email?for=account')
    await owner.get('/profile', 302)
    await new Client().post('/login', { email: 'victim@gmail.com', password: PASSWORD }, 400)
    await new Client().post('/verify', { token: link }, 400)
    await owner.post('/verify', { token: await token('victim@gmail.com') })
    await new Client().post('/login', { email: 'victim@gmail.com', password: PASSWORD }, 400)
    expect((await go(owner, { sub: '4', email: 'victim@gmail.com' })).to).toBe('/dashboard')
    expect((await user('victim@gmail.com'))!.google_sub).toBe('4')
  })
  it('asks for a confirmed address when Google does not run it', async () => {
    const c = new Client()
    await go(c, { sub: '5', email: 'sana@yahoo.example' })
    expect(await c.post('/register/google', join)).toBe('/check-email?for=account')
    await c.get('/profile', 302)
    expect((await go(c, { sub: '5', email: 'sana@yahoo.example' })).to).toBe('/check-email?for=account')
    // The owner of the address takes the account over with a password link
    await new Client().post('/forgot', { email: 'sana@yahoo.example' })
    await new Client().post('/reset', { token: await token('sana@yahoo.example'), password: PASSWORD })
    expect((await go(c, { sub: '5', email: 'sana@yahoo.example' })).status).toBe(409)
    const d = new Client()
    await go(d, { sub: '6', email: 'omar@yahoo.example' })
    await d.post('/register/google', join)
    await d.post('/verify', { token: await token('omar@yahoo.example') })
    expect((await go(d, { sub: '6', email: 'omar@yahoo.example' })).to).toBe('/dashboard')
  })
  it('still asks for the second step, and refuses closed accounts', async () => {
    const c = await person(chief, 'two@gmail.com')
    await c.get('/profile/two-step')
    const secret = (await user('two@gmail.com'))!.totp_secret as string
    await c.post('/profile/two-step', { code: await codeAt(secret, stepNow()) })
    const x = new Client()
    expect((await go(x, { sub: '7', email: 'two@gmail.com' }, '/profile')).to).toBe('/login/code?next=%2Fprofile')
    await x.get('/profile', 302)
    await env.DB.prepare("UPDATE users SET disabled = 1 WHERE email = 'two@gmail.com'").run()
    expect((await go(new Client(), { sub: '7', email: 'two@gmail.com' })).status).toBe(403)
  })
  it('refuses answers that were not made for this visit', async () => {
    const who = { sub: '8', email: 'eve@gmail.com' }
    expect((await go(new Client(), who, '', { state: 'other' })).status).toBe(403)
    for (const bad of [{ aud: 'other' }, { iss: 'https://evil.example' }, { nonce: 'other' }, { exp: 1 }, { sub: '' }]) expect((await go(new Client(), { ...who, ...bad })).status, JSON.stringify(bad)).toBe(503)
    expect((await go(new Client(), { ...who, email_verified: false })).status).toBe(403)
    // The note cannot be altered, used for the wrong step, or skipped
    const c = new Client()
    await c.fetch('/login/google')
    await c.post('/register/google', join, 403)
    await go(c, who)
    const cookie = c.cookie.replace(/(__Host-google=)(.)/, (_, name, x) => name + (x === 'e' ? 'f' : 'e'))
    expect((await new Client().fetch('/register/google', { headers: { cookie } })).headers.get('location')).toBe('/register')
    expect((await go(new Client(), who, '//evil.example')).to).toBe('/register/google')
    expect(await user('eve@gmail.com')).toBeNull()
  })
})
