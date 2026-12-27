import { env } from 'cloudflare:workers'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { daily } from '../src/daily'
import { DAILY_ALERTS, sendAlerts } from '../src/lib/alerts'
import { deliver } from '../src/lib/mail'
import { admin, Client, idIn, lastMail, manuscript, person, prepare, produce } from './helpers'

const SITE = 'https://journal.test'
const count = async (sql: string) => (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${sql}`).first<number>('n'))!
const secret = async (email: string) => (await env.DB.prepare('SELECT token FROM subscribers WHERE email = ?').bind(email).first<string>('token'))!

describe('new issues by email', () => {
  let chief: Client, ed: Client, author: Client
  const sent: string[] = []
  beforeAll(async () => {
    await prepare()
    chief = await admin()
    ed = await person(chief, 'ed@example.org', { is_editor: '1' })
    author = await person(chief, 'author@example.org')
  })
  beforeEach(() => vi.stubGlobal('fetch', async (input: string, init: { body: string }) => {
    const url = String(input)
    if (url.startsWith('https://gmail')) { sent.push(Buffer.from(JSON.parse(init.body).raw, 'base64url').toString()); return Response.json({ id: '1' }) }
    if (url.endsWith('/token')) return Response.json({ access_token: 'a', refresh_token: 'r', scope: 'openid https://www.googleapis.com/auth/gmail.send', id_token: `x.${Buffer.from(JSON.stringify({ email: 'journal@pakanthro.org' })).toString('base64url')}.x` })
    throw new Error(`Unexpected request to ${url}`)
  }))
  afterEach(() => { vi.unstubAllGlobals() })
  const publish = async (number: number, titles: string[]) => {
    const i = idIn(await ed.post('/editor/issues', { volume: '3', number: String(number), year: '2026', title: '', description: '' }))
    const ids: number[] = []
    for (const title of titles) {
      const s = idIn(await author.post('/submit', manuscript({ title })))
      await ed.post(`/editor/submissions/${s}/decide`, { decision: 'accept', message: 'Yes' })
      await produce(ed, author, s)
      ids.push(s)
    }
    await ed.post(`/editor/issues/${i}/publish/articles`, { article: ids.map(String) })
    await env.DB.prepare('UPDATE issues SET alert_next = NULL').run()
    await ed.post(`/editor/issues/${i}/publish`)
    return i
  }

  it('needs consent and a confirmed address, and never says who is on the list', async () => {
    const reader = new Client()
    expect(await reader.post('/alerts', { email: 'reader@example.org' }, 400)).toContain('may store your address')
    expect(await reader.post('/alerts', { email: 'nobody', consent: '1' }, 400)).toContain('not a valid email')
    const answer = await reader.post('/alerts', { email: 'Reader@example.org', consent: '1' })
    // Asked twice in an hour: one message
    await reader.post('/alerts', { email: 'reader@example.org', consent: '1' })
    expect(await count("outbox WHERE template = 'alert_confirm'")).toBe(1)
    const link = JSON.parse((await lastMail('reader@example.org')).body).link as string
    expect(link).toBe(`${SITE}/alerts/confirm?token=${await secret('reader@example.org')}`)
    // Opening the link is not enough
    expect(await reader.get(link.slice(SITE.length))).toContain('Confirm my address')
    expect(await count('subscribers WHERE confirmed_at IS NOT NULL')).toBe(0)
    await reader.post('/alerts/confirm', { token: 'x'.repeat(43) }, 400)
    await reader.post('/alerts/confirm', { token: await secret('reader@example.org') })
    expect(await count('subscribers WHERE confirmed_at IS NOT NULL')).toBe(1)
    await env.DB.prepare("UPDATE subscribers SET asked_at = '2020'").run()
    expect(await reader.post('/alerts', { email: 'reader@example.org', consent: '1' })).toBe(answer)
    expect(await count("outbox WHERE template = 'alert_confirm'")).toBe(1)
  })

  it('works in Urdu', async () => {
    const page = await new Client().get('/alerts?lang=ur')
    expect(page).toContain('نئے شمارے ای میل پر')
  })

  it('sends one email for a new issue, in portions, below the daily limit and after other mail', async () => {
    const add = env.DB.prepare("INSERT INTO subscribers (email, token, asked_at, confirmed_at) VALUES (?, ?, '2025', ?)")
    await env.DB.batch(Array.from({ length: 60 }, (_, n) => add.bind(`r${n}@example.org`, String(n).padStart(43, '0'), n === 59 ? null : '2025-01-01')))
    const i = await publish(1, ['Boats', 'Nets'])
    // Someone who joins after the issue came out waits for the next one
    await add.bind('late@example.org', 'l'.repeat(43), '2099-01-01').run()
    await env.DB.prepare("DELETE FROM outbox").run()
    await Promise.all([sendAlerts(env, SITE), sendAlerts(env, SITE)])
    expect(await count("outbox WHERE template = 'alert'")).toBe(25)
    // The next portion waits until this one has left
    await sendAlerts(env, SITE)
    expect(await count("outbox WHERE template = 'alert'")).toBe(25)
    const done = () => env.DB.prepare("UPDATE outbox SET sent_at = '2026'").run()
    await done(); await sendAlerts(env, SITE); await done(); await sendAlerts(env, SITE); await done(); await sendAlerts(env, SITE); await sendAlerts(env, SITE)
    expect(await count("outbox WHERE template = 'alert'")).toBe(60)
    expect(await count("(SELECT DISTINCT recipient FROM outbox WHERE template = 'alert')")).toBe(60)
    expect(await count("outbox WHERE recipient IN ('late@example.org', 'r59@example.org')")).toBe(0)
    expect(await env.DB.prepare('SELECT alert_next FROM issues WHERE id = ?').bind(i).first('alert_next')).toBeNull()
    const body = JSON.parse((await lastMail('r1@example.org')).body)
    expect(body.articles).toMatch(/Boats\nSana Author, Omar Coauthor\nhttps:\/\/journal\.test\/article\/\d+\n\nNets/)
    // At the limit nothing more leaves today
    await env.DB.prepare('UPDATE issues SET alert_next = 0 WHERE id = ?').bind(i).run()
    await env.DB.prepare(`INSERT INTO outbox (recipient, template, subject, body, created_at, next_at, sent_at) SELECT 'x', 'alert', '', '', ?1, ?1, ?1 FROM json_each('[${Array(DAILY_ALERTS - 60 - 10).fill(0)}]')`).bind(new Date().toISOString()).run()
    await sendAlerts(env, SITE); await done(); await sendAlerts(env, SITE)
    expect(await count("outbox WHERE template = 'alert'")).toBe(DAILY_ALERTS)
  })

  it('writes the way out into the email, for people and for mail programs', async () => {
    const to = new URL((await chief.fetch('/editor/settings/mail/connect')).headers.get('location')!)
    await chief.get(`/editor/settings/mail/return?code=abc&state=${to.searchParams.get('state')}`, 302)
    await env.DB.batch([env.DB.prepare('DELETE FROM outbox'), env.DB.prepare('DELETE FROM subscribers'), env.DB.prepare('UPDATE issues SET alert_next = 0 WHERE id = 1')])
    await env.DB.prepare("INSERT INTO subscribers (email, token, asked_at, confirmed_at) VALUES ('one@example.org', ?, '2025', '2025')").bind('t'.repeat(43)).run()
    await sendAlerts(env, SITE)
    sent.length = 0
    await deliver(env)
    const alert = sent.find((m) => m.includes('To: <one@example.org>'))!
    const stop = `${SITE}/alerts/stop?token=${'t'.repeat(43)}`
    expect(alert).toContain(`List-Unsubscribe: <${stop}>\r\nList-Unsubscribe-Post: List-Unsubscribe=One-Click\r\n`)
    expect(Buffer.from(alert.split('\r\n\r\n')[2]!, 'base64').toString()).toContain(stop)
    // Opening the page changes nothing. A mail program posts without coming from this site
    await new Client().get(`/alerts/stop?token=${'t'.repeat(43)}`)
    expect(await count('subscribers')).toBe(1)
    const r = await new Client().fetch(`/alerts/stop?token=${'t'.repeat(43)}`, { method: 'POST', body: 'List-Unsubscribe=One-Click', headers: { 'content-type': 'application/x-www-form-urlencoded' } })
    expect(r.status).toBe(303)
    expect(await count('subscribers')).toBe(0)
    await new Client().post(`/alerts/stop?token=${'t'.repeat(43)}`)
  })

  it('forgets addresses that were never confirmed, and counts readers for administrators', async () => {
    await env.DB.prepare("INSERT INTO subscribers (email, token, asked_at, confirmed_at) VALUES ('old@example.org', 'a', '2025', NULL), ('kept@example.org', 'b', '2025', '2025'), ('new@example.org', 'c', ?, NULL)").bind(new Date().toISOString()).run()
    await daily(env)
    expect((await env.DB.prepare('SELECT email FROM subscribers ORDER BY email').all()).results.map((x) => x.email)).toEqual(['kept@example.org', 'new@example.org'])
    expect(await chief.get('/editor/emails')).toMatch(/1 reader gets[^<]*1 has not confirmed/)
    expect(await new Client().get('/p/privacy')).toContain('ask for new issues by email')
  })
})
