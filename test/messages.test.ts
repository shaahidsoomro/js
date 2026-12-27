import { env } from 'cloudflare:workers'
import { beforeAll, describe, expect, it } from 'vitest'
import { compose, examples, type MessageKey, MESSAGES } from '../src/lib/messages'
import { admin, type Client, lastMail, person, prepare } from './helpers'

const sender = { name: 'Journal', acronym: 'JHS', publisher: 'Association', address: 'Association\nIslamabad', contact_email: 'office@example.org', site_url: 'https://journal.test' }

describe('messages', () => {
  it.each(Object.keys(MESSAGES) as MessageKey[])('%s has complete wording', (key) => {
    const m = compose(MESSAGES[key], { ...examples(key), link: 'https://journal.test/go' }, sender)
    expect(m.subject + m.text + m.html.replace(/<style>.*?<\/style>/s, '')).not.toMatch(/[{}]|undefined/)
    expect(m.text).toContain('https://journal.test/go')
    expect(m.html.includes('href="https://journal.test/go"')).toBe(MESSAGES[key].button !== '')
  })
  it('leaves out a paragraph with no details, and quotes what people wrote', () => {
    const values = { name: 'Sana', title: 'A {name} <b>', link: 'https://journal.test/x' }
    const without = compose(MESSAGES.check, { ...values, note: '' }, sender)
    expect(without.text).not.toMatch(/^>/m)
    expect(without.html).not.toContain('class="quote"')
    const m = compose(MESSAGES.check, { ...values, note: 'First <script>\n\nhttps://evil.example/x' }, sender)
    expect(m.text).toContain('> First <script>\n>\n> https://evil.example/x')
    expect(m.html).toContain('First &#60;script&#62;')
    expect(m.html).not.toContain('href="https://evil')
    // Details are put in once, so a title cannot pull in another detail
    expect(m.text).toContain('"A {name} <b>"')
  })
  it('puts the button where the wording says, and never where a person wrote it', () => {
    const w = { subject: 's', body: 'One\n\n{note}\n\n{link}\n\nTwo', button: 'Go' }
    const m = compose(w, { note: '{link}', link: 'https://journal.test/x' }, sender)
    expect(m.text.indexOf('> {link}')).toBeLessThan(m.text.indexOf('Go:\nhttps://journal.test/x'))
    expect(m.text.indexOf('https://journal.test/x')).toBeLessThan(m.text.indexOf('Two'))
    expect(m.html.indexOf('https://journal.test/x')).toBeLessThan(m.html.indexOf('Two'))
    expect(compose(w, { note: '', link: '' }, sender).text).toMatch(/^One\n\nTwo\n\n--/)
    expect(compose({ ...w, body: 'One' }, { link: 'https://journal.test/x' }, sender).text).toContain('One\n\nGo:')
  })
  it('names the registration only when there is one', () => {
    const v = { ...examples('accepted'), link: 'https://journal.test/x' }
    expect(compose(MESSAGES.accepted, v, { ...sender, publisher_registration: 'Registered 1' }).text).toContain('Association (PAA)\nRegistered 1')
    expect(compose(MESSAGES.accepted, { ...v, reviews: '' }, sender).text).not.toContain('Comments of the reviewers')
  })
})

describe('emails page', () => {
  let chief: Client
  beforeAll(async () => { await prepare(); chief = await admin() })
  const form = { subject: 'Welcome to {acronym}', body: 'Hello {name},\n\nPlease choose a password.', button: 'Begin' }

  it('is only for administrators', async () => {
    const editor = await person(chief, 'ed@example.org', { is_editor: '1' })
    for (const path of ['/editor/emails', '/editor/emails/account', '/editor/emails/account/preview']) await editor.get(path, 403)
    await editor.post('/editor/emails/account', form, 403)
  })
  it('shows each message in a frame that runs nothing', async () => {
    const r = await chief.fetch('/editor/emails/revisions/preview')
    expect(r.headers.get('content-security-policy')).toContain("frame-ancestors 'self'; form-action 'none'; base-uri 'none'; sandbox")
    expect(await r.text()).toContain('data:image/png')
    expect((await chief.fetch('/editor/emails')).headers.get('x-frame-options')).toBe('DENY')
    await chief.get('/editor/emails/constructor', 404)
  })
  it('refuses wording that would break a message', async () => {
    expect(await chief.post('/editor/emails/account', { ...form, body: 'Hello {title}' }, 400)).toContain('{title}')
    expect(await chief.post('/editor/emails/revisions', { subject: 'x', body: '{revise_by}', button: 'x' }, 400)).toContain('{message}')
  })
  it('previews without saving, saves, and restores', async () => {
    expect(await chief.post('/editor/emails/account/preview', form, 200)).toContain('Hello Amina Example')
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM messages').first('n')).toBe(0)
    await chief.post('/editor/emails/account', form)
    expect(await chief.get('/editor/emails')).toContain('Changed')
    expect(await chief.get('/editor/emails/account/preview')).toContain('Hello Amina Example')
    await chief.post('/editor/emails/account/example')
    expect((await lastMail('admin@example.org')).body).toContain('Ada Admin')
    await chief.post('/editor/emails/account/restore')
    expect(await chief.get('/editor/emails')).not.toContain('Changed')
  })
})
