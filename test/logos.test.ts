import { env } from 'cloudflare:workers'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { deliver } from '../src/lib/mail'
import { emailLogoSize } from '../src/lib/logos'
import { admin, Client, person, prepare } from './helpers'

const png = (w: number, h: number, extra = 10) => {
  const b = Buffer.alloc(24 + extra, 7)
  Buffer.from('\x89PNG\r\n\x1a\n', 'latin1').copy(b)
  b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20)
  return new File([b], 'logo.png')
}
// An application block, then the frame header with 80 by 200
const jpg = new File([Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xc0, 0, 11, 8, 0, 80, 0, 200, 1, 1, 0x11, 0])], 'logo.jpg')
const PAGE = '/editor/logos'

describe('logos', () => {
  let chief: Client
  const link = async () => /src="(\/logo\/header\?v=[0-9a-f]{8})"/.exec(await new Client().get('/'))?.[1]
  beforeAll(async () => { await prepare(); chief = await admin() })
  afterEach(() => { vi.unstubAllGlobals() })

  it('are changed by administrators only, with small and sound pictures', async () => {
    const editor = await person(chief, 'ed@example.org', { is_editor: '1' })
    await editor.get(PAGE, 403)
    await editor.post(PAGE, { header: png(100, 100) }, 403)
    await chief.post(PAGE, {}, 400)
    await chief.post(PAGE, { header: png(100, 100, 101 * 1024) }, 413)
    await chief.post(PAGE, { header: new File(['<svg onload="x"/>'], 'a.png') }, 400)
    await chief.post(PAGE, { header: png(0, 100) }, 400)
    await chief.post(PAGE, { header: png(3000, 10) }, 400)
    // One bad picture saves neither
    await chief.post(PAGE, { header: png(100, 100), email: new File(['x'], 'b.png') }, 400)
    expect(await link()).toBeUndefined()
    await new Client().get('/logo/header', 404)
  })
  it('replaces the logo of the header, for everyone, and brings the old one back', async () => {
    await chief.post(PAGE, { header: png(300, 150) })
    const first = (await link())!
    const r = await new Client().fetch(first)
    expect([r.status, r.headers.get('content-type'), r.headers.get('x-content-type-options')]).toEqual([200, 'image/png', 'nosniff'])
    await r.arrayBuffer()
    await chief.post(PAGE, { header: jpg })
    expect(await link()).not.toBe(first)
    expect(await new Client().get('/')).toContain('width="200" height="80"')
    await chief.post(PAGE, { header_remove: '1' })
    expect(await link()).toBeUndefined()
    await new Client().get('/logo/header', 404)
  })
  it('replaces the logo in emails that are sent and previewed', async () => {
    expect(emailLogoSize({})).toEqual({ width: 260, height: 0 })
    expect(emailLogoSize({ logo_email: 'x 600 600' })).toEqual({ width: 80, height: 80 })
    expect(emailLogoSize({ logo_email: 'x 1300 200' })).toEqual({ width: 260, height: 40 })
    const sent: string[] = []
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      if (String(url).includes('oauth2')) return Response.json({ access_token: 'a', refresh_token: 'r', scope: 'https://www.googleapis.com/auth/gmail.send', id_token: `x.${Buffer.from(JSON.stringify({ email: 'journal@pakanthro.org' })).toString('base64url')}.x` })
      sent.push(Buffer.from(JSON.parse(init.body as string).raw, 'base64url').toString()); return Response.json({ id: '1' })
    })
    const to = new URL((await chief.fetch('/editor/settings/mail/connect')).headers.get('location')!)
    await chief.get(`/editor/settings/mail/return?code=abc&state=${to.searchParams.get('state')}`, 302)
    const mailed = async () => {
      sent.length = 0
      await env.DB.prepare('DELETE FROM outbox').run()
      await chief.post('/editor/emails/test/example')
      await env.DB.prepare("UPDATE outbox SET next_at = '2000'").run()
      await deliver(env)
      await vi.waitFor(() => expect(sent).toHaveLength(1))
      return sent[0]!
    }
    expect(await mailed()).toContain('name="logo.png"')
    await chief.post(PAGE, { email: jpg })
    const m = await mailed()
    expect(m).toContain('Content-Type: image/jpeg; name="logo.jpg"')
    expect(m).toContain(Buffer.from(await jpg.arrayBuffer()).toString('base64'))
    const html = Buffer.from(/text\/html[^\n]*\r\n[^\n]*\r\n\r\n([^-]+)/.exec(m)![1]!, 'base64').toString()
    expect(html).toContain('src="cid:logo" width="200"')
    expect(await chief.get('/editor/emails/test/preview')).toContain('data:image/jpeg;base64,')
    // A heavy logo leaves fewer messages in one round. Written directly, because saving the form would start a round of its own
    await env.DB.prepare("UPDATE logos SET data = ? WHERE key = 'email'").bind('A'.repeat(80_000)).run()
    await env.DB.prepare('DELETE FROM outbox').run()
    await env.DB.prepare("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 12) INSERT INTO outbox (recipient, template, subject, body, created_at, next_at) SELECT 'a@example.org', 'text', 's', 'b', '2026', '2000' FROM n").run()
    sent.length = 0
    await deliver(env)
    expect(sent).toHaveLength(8)
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM outbox WHERE attempts = 0').first('n')).toBe(4)
  })
})
