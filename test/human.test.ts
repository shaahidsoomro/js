import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { daily } from '../src/daily'
import worker from '../src/index'
import { admin, Client, lastMail, PASSWORD, person, prepare, token } from './helpers'

const details = { given_name: 'Sana', family_name: 'Bot', password: PASSWORD, consent: '1' }
const count = (email: string) => env.DB.prepare('SELECT COUNT(*) AS n FROM users WHERE email = ?').bind(email).first('n')

describe('new accounts', () => {
  let asked: URLSearchParams[] = []
  const send = async (path: string, fields?: Record<string, string>, more = {}) => {
    const ctx = createExecutionContext()
    const r = await worker.fetch(new Request(`https://journal.test${path}`, fields && { method: 'POST', body: new URLSearchParams(fields), redirect: 'manual', headers: { origin: 'https://journal.test', 'x-form': '1', 'cf-connecting-ip': '192.0.2.7' } }), { ...env, TURNSTILE_SITE_KEY: 'site', TURNSTILE_SECRET: 'secret', ...more }, ctx)
    await waitOnExecutionContext(ctx)
    return r
  }
  beforeAll(async () => { await prepare(); await admin() })
  afterEach(() => { vi.unstubAllGlobals() })
  const cloudflare = (answer: () => Response | Promise<Response>) => { asked = []; vi.stubGlobal('fetch', async (_: string, init: RequestInit) => { asked.push(init.body as URLSearchParams); return answer() }) }

  it('need the check for people when it is set up', async () => {
    cloudflare(() => Response.json({ success: false, 'error-codes': ['invalid-input-response'] }))
    const form = { ...details, email: 'bot@example.org' }
    expect((await send('/register', form)).status).toBe(403)
    expect(asked).toHaveLength(0)
    expect((await send('/register', { ...form, 'cf-turnstile-response': 'bad' })).status).toBe(403)
    expect(Object.fromEntries(asked[0]!)).toEqual({ secret: 'secret', response: 'bad', remoteip: '192.0.2.7' })
    expect((await send('/forgot', { email: 'admin@example.org', 'cf-turnstile-response': 'bad' })).status).toBe(403)
    cloudflare(() => Promise.reject(new Error('down')))
    expect((await send('/register', { ...form, 'cf-turnstile-response': 'x' })).status).toBe(403)
    expect(await count('bot@example.org')).toBe(0)
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM outbox').first('n')).toBe(0)
    cloudflare(() => Response.json({ success: true }))
    expect((await send('/register', { ...form, 'cf-turnstile-response': 'good' })).status).toBe(303)
    expect(await count('bot@example.org')).toBe(1)
  })
  it('load the check only on the pages that use it', async () => {
    for (const path of ['/register', '/forgot']) {
      const r = await send(path)
      expect(r.headers.get('content-security-policy')).toMatch(/script-src 'self'[^;]* https:\/\/challenges\.cloudflare\.com;[^]*frame-src https:\/\/challenges\.cloudflare\.com/)
      expect(await r.text()).toContain('data-sitekey="site"')
    }
    expect((await send('/login')).headers.get('content-security-policy')).not.toContain('challenges')
    expect(await (await send('/register', undefined, { TURNSTILE_SECRET: '' })).text()).not.toContain('cf-turnstile')
  })
  it('are welcomed once, when the address is confirmed', async () => {
    const c = new Client()
    await c.post('/register', { ...details, email: 'sana@example.org' })
    expect((await lastMail('sana@example.org')).subject).toContain('Confirm')
    await c.post('/verify', { token: await token('sana@example.org') })
    expect((await lastMail('sana@example.org')).subject).toContain('Welcome to')
  })
  it('are deleted after two weeks if nobody confirms them', async () => {
    const chief = new Client()
    await chief.post('/login', { email: 'admin@example.org', password: PASSWORD })
    await chief.post('/editor/users', { given_name: 'In', family_name: 'Vited', email: 'invited@example.org', is_reviewer: '1' })
    await person(chief, 'member@example.org')
    await new Client().post('/register', { ...details, email: 'fresh@example.org' })
    await env.DB.prepare("UPDATE users SET created_at = '2020-01-01T00:00:00.000Z' WHERE email <> 'fresh@example.org'").run()
    await daily(env)
    expect(await count('bot@example.org')).toBe(0)
    for (const kept of ['invited@example.org', 'member@example.org', 'fresh@example.org', 'sana@example.org', 'admin@example.org']) expect(await count(kept), kept).toBe(1)
  })
})
