import { env } from 'cloudflare:workers'
import { beforeAll, describe, expect, it } from 'vitest'
import { daily } from '../src/daily'
import { dropUnused } from '../src/lib/store'
import { purge } from '../src/lib/trash'
import { safeUrl } from '../src/lib/text'
import { admin, Client, idIn, lastMail, manuscript, PASSWORD, pdf, person, prepare, produce, token } from './helpers'

const db = env.DB
const userId = (email: string) => db.prepare('SELECT id FROM users WHERE email = ?').bind(email).first('id').then(String)
const key = (location: string) => location.split('undo=')[1]!.split('&')[0]!
const count = (sql: string, ...v: unknown[]) => db.prepare(sql).bind(...v).first<number>('n')

describe('the lower findings of the audit', () => {
  let chief: Client, second: Client, n = 0
  beforeAll(async () => {
    await prepare()
    chief = await admin()
    second = await person(chief, 'second@example.org', { is_admin: '1', is_editor: '1' })
    await person(chief, 'rev@example.org', { is_reviewer: '1' })
    await person(chief, 'copy@example.org', { is_copyeditor: '1' })
  })
  // A new author each time, because one account sends five papers a day
  const paper = async (title: string, by?: Client) => idIn(await (by ?? await person(chief, `writer${++n}@example.org`)).post('/submit', manuscript({ title, author_given: ['Sana'], author_family: ['Author'], author_email: ['sana@example.org'], author_orcid: [''], author_affiliation: ['Example University'], author_country: ['PK'] })))
  const at = (id: number) => `/editor/submissions/${id}`
  const roles = async (email: string, fields: Record<string, string>) => chief.post(`/editor/users/${await userId(email)}`, fields)

  it('closes an address after ten wrong passwords, whoever tries, with or without an account', async () => {
    const wrong = (email: string, status = 400) => new Client().post('/login', { email, password: 'not the password' }, status)
    await person(chief, 'target@example.org')
    const answers: string[][] = []
    for (const email of ['Target@example.org', 'nobody@example.org']) {
      const said: string[] = []
      said.push(await wrong(email))
      await db.prepare('UPDATE login_tries SET fails = 7 WHERE fails = 1').run()
      for (let i = 0; i < 3; i++) said.push(await wrong(email))
      said.push(await wrong(email, 429))
      await db.prepare('UPDATE login_tries SET fails = 10').run()
      answers.push(said)
    }
    expect(answers[0]).toEqual(answers[1])
    // The right password waits too, but a link by email opens the account
    await new Client().post('/login', { email: 'target@example.org', password: PASSWORD }, 429)
    await new Client().post('/forgot', { email: 'target@example.org' })
    await new Client().post('/reset', { token: await token('target@example.org'), password: PASSWORD })
    await new Client().post('/login', { email: 'target@example.org', password: PASSWORD })
    expect(await count('SELECT COUNT(*) AS n FROM login_tries')).toBe(1)
    // The next ten close it for longer, and never for more than an hour
    const minutes = () => count('SELECT ROUND((julianday(closed_until) - julianday()) * 1440) AS n FROM login_tries')
    expect(await minutes()).toBe(5)
    await db.prepare("UPDATE login_tries SET fails = 19, closed_until = ''").run()
    await wrong('nobody@example.org')
    expect(await minutes()).toBe(10)
    await db.prepare("UPDATE login_tries SET fails = 999, closed_until = ''").run()
    await wrong('nobody@example.org')
    expect(await minutes()).toBe(60)
    // Each password takes real work to check
  }, 30_000)
  it('ends password links when the password changes', async () => {
    const c = await person(chief, 'links@example.org')
    await new Client().post('/forgot', { email: 'links@example.org' })
    const old = await token('links@example.org')
    await c.post('/profile/password', { current: PASSWORD, password: 'another long password' })
    await new Client().post('/reset', { token: old, password: PASSWORD }, 400)
  })
  it('lets nobody undo what they may no longer change', async () => {
    await person(chief, 'member@example.org', { is_editor: '1' })
    const undo = key(await second.post(`/editor/users/${await userId('member@example.org')}`, { is_reviewer: '1' }))
    await roles('second@example.org', { is_editor: '1' })
    expect(await second.post(`/editor/undo/${undo}`, {}, 403)).toContain('Only an administrator')
    // It is still there for when the role comes back
    await roles('second@example.org', { is_editor: '1', is_admin: '1' })
    await second.post(`/editor/undo/${undo}`)
    expect(await db.prepare("SELECT is_editor FROM users WHERE email = 'member@example.org'").first('is_editor')).toBe(1)
  })
  it('leaves an administrator’s own paper in the trash to someone else', async () => {
    const id = await paper('My own paper', second)
    await chief.post(`${at(id)}/delete`)
    const trash = (await db.prepare('SELECT id FROM trash WHERE item = ?').bind(id).first('id'))!
    expect(await second.get('/editor/trash')).toContain('another administrator decides')
    await second.post(`/editor/trash/${trash}/restore`, {}, 403)
    await second.post(`/editor/trash/${trash}/delete`, {}, 403)
    await chief.post(`/editor/trash/${trash}/restore`)
    expect(await count('SELECT COUNT(*) AS n FROM submissions WHERE id = ?', id)).toBe(1)
  })
  it('keeps a case out of the log of the administrator whom it concerns', async () => {
    const k = idIn(await chief.post('/editor/cases', { kind: 'plagiarism', title: 'A question', concern: 'Something was said.', source: 'editor', about: await userId('second@example.org') }))
    expect(await chief.get('/editor/log')).toContain(`Integrity case ${k} opened`)
    expect(await second.get('/editor/log')).not.toContain('Integrity case')
    expect(await (await second.fetch('/editor/log/export')).text()).not.toContain('Integrity case')
  })
  it('names waiting messages about reviews by their kind', async () => {
    await db.prepare("INSERT INTO outbox (recipient, template, subject, body, created_at, next_at) VALUES ('x@example.org', 'review_received', 'Review received: A telling title', '{}', '2026-01-01', '2099-01-01')").run()
    const page = await chief.get('/editor/settings')
    expect(page).not.toContain('A telling title')
    expect(page).toContain('Review received')
  })
  it('does not put an article back into an issue that has been published', async () => {
    const issue = idIn(await chief.post('/editor/issues', { volume: '7', number: '1', year: '2027' }))
    const ids: number[] = []
    for (const title of ['First of two', 'Second of two']) {
      const by = await person(chief, `writer${++n}@example.org`)
      const id = await paper(title, by)
      await chief.post(`${at(id)}/decide`, { decision: 'accept', message: 'Good.' })
      await produce(chief, by, id)
      await chief.post(`${at(id)}/production`, { issue: String(issue) })
      ids.push(id)
    }
    const undo = key(await chief.post(`/editor/issues/${issue}/publish/articles`, { article: String(ids[0]) }))
    await chief.post(`/editor/issues/${issue}/publish`)
    expect(await chief.post(`/editor/undo/${undo}`, {}, 409)).toContain('changed again since')
    expect(await db.prepare('SELECT status, issue_id FROM submissions WHERE id = ?').bind(ids[1]).first()).toEqual({ status: 'accepted', issue_id: null })
  })
  it('corrects a fee that was confirmed by mistake', async () => {
    await chief.post('/editor/plugins/fees', { on: '1', fees_amount: '5000', fees_currency: 'PKR', fees_bank: 'Example Bank' })
    const by = await person(chief, 'payer@example.org')
    const id = await paper('With a fee', by)
    await chief.post(`${at(id)}/decide`, { decision: 'accept', message: 'Good.' })
    const status = () => db.prepare('SELECT status FROM payments WHERE submission_id = ?').bind(id).first('status')
    const pay = `/editor/payments/${id}`
    await by.post(`/payments/${id}`, { action: 'sent', reference: 'T-1', file: pdf('receipt.pdf') })
    expect(await count("SELECT COUNT(*) AS n FROM payments p JOIN files f ON f.id = p.file_id AND f.kind = 'receipt' WHERE p.submission_id = ?", id)).toBe(1)
    // At once, with undo, and the author hears nothing
    const mails = () => count("SELECT COUNT(*) AS n FROM outbox WHERE recipient = 'payer@example.org' AND template = 'fee_answer'")
    await chief.post(`/editor/undo/${key(await chief.post(pay, { action: 'paid' }))}`)
    expect([await status(), await mails()]).toEqual(['sent', 0])
    // Or later, with a reason
    await chief.post(pay, { action: 'paid' })
    await chief.post(pay, { action: 'correct' }, 400)
    await chief.post(pay, { action: 'correct', why: 'The transfer was for another paper.' })
    expect(await status()).toBe('due')
    expect((await lastMail('payer@example.org')).body).toContain('The transfer was for another paper.')
    await chief.post(pay, { action: 'correct', why: 'Again' }, 409)
    await chief.post('/editor/plugins/fees', { on: '', fees_amount: '5000', fees_currency: 'PKR', fees_bank: 'Example Bank' })
  })
  it('deletes files that nothing uses, and no others', async () => {
    const id = await paper('With a file')
    const used = (await db.prepare('SELECT r2_key FROM files WHERE submission_id = ?').bind(id).first<string>('r2_key'))!
    await chief.post(`${at(id)}/delete`)
    await env.FILES.put('submissions/0/lost.pdf', 'x')
    await db.prepare("INSERT INTO uploads VALUES ('submissions/0/lost.pdf', '2099-01-01')").run()
    await dropUnused(env)
    expect(await env.FILES.get('submissions/0/lost.pdf')).toBe('x')
    await db.prepare("UPDATE uploads SET created_at = '2026-01-01'").run()
    await dropUnused(env)
    expect(await env.FILES.get('submissions/0/lost.pdf')).toBeNull()
    // The file of a paper in the trash stays, for as long as the paper can come back
    expect(await env.FILES.get(used)).not.toBeNull()
    expect(await count('SELECT COUNT(*) AS n FROM uploads')).toBe(0)
  })
  it('remembers copies in Drive that could not be deleted yet', async () => {
    const id = await paper('Copied')
    await db.prepare("UPDATE files SET backup_id = 'copy-1' WHERE submission_id = ?").bind(id).run()
    await chief.post(`${at(id)}/delete`)
    // The backup is off here
    await purge(env, (await db.prepare('SELECT id FROM trash WHERE item = ?').bind(id).first<number>('id'))!)
    expect(await db.prepare("SELECT backup_id FROM old_copies").first('backup_id')).toBe('copy-1')
    expect(await chief.get('/editor/health')).toContain('1 copy of deleted files')
  })
  it('restores a paper with the data that finds copied text', async () => {
    const id = await paper('With prints')
    const file = (await db.prepare('SELECT id FROM files WHERE submission_id = ?').bind(id).first('id'))!
    await db.batch([db.prepare("INSERT INTO prints VALUES ('text', 123, ?), ('image', 456, ?)").bind(id, id), db.prepare("INSERT INTO scans VALUES (?, ?, '{}', '2026-01-01')").bind(id, file)])
    await chief.post(`/editor/undo/${key(await chief.post(`${at(id)}/delete`))}`)
    expect(await count('SELECT COUNT(*) AS n FROM prints WHERE submission_id = ?', id)).toBe(2)
    expect(await count('SELECT COUNT(*) AS n FROM scans s JOIN files f ON f.id = s.file_id WHERE s.submission_id = ?', id)).toBe(1)
  })
  it('invites a listed person who never signed in with a link, and warns about people of the office', async () => {
    const id = await paper('To review')
    await chief.post(`${at(id)}/invite`, { email: 'new@example.org', given_name: 'New', family_name: 'Person', days: '28' })
    const other = await paper('To review as well')
    await chief.post(`${at(other)}/invite`, { reviewer: await userId('new@example.org'), days: '28' })
    expect(JSON.parse((await lastMail('new@example.org')).body).password_link).toContain('/reset?token=')
    await roles('second@example.org', { is_editor: '1', is_admin: '1', is_reviewer: '1' })
    const ask = { reviewer: await userId('second@example.org'), days: '28' }
    expect(await chief.post(`${at(other)}/invite`, ask, 409)).toContain('works in the editorial office')
    await chief.post(`${at(other)}/invite`, { ...ask, despite: '1' })
  })
  it('keeps no invitation when the paper is withdrawn at the same moment', async () => {
    const id = await paper('Gone')
    // Between the check and the invitation
    await db.prepare(`CREATE TRIGGER faster AFTER INSERT ON reviews WHEN NEW.submission_id = ${id} BEGIN UPDATE submissions SET status = 'withdrawn' WHERE id = ${id}; END`).run()
    await chief.post(`${at(id)}/invite`, { reviewer: await userId('rev@example.org'), days: '28' }, 409)
    await db.prepare('DROP TRIGGER faster').run()
    expect(await count('SELECT COUNT(*) AS n FROM reviews WHERE submission_id = ?', id)).toBe(0)
  })
  it('counts only a copyeditor who still is one, and reminds no closed account', async () => {
    const id = await paper('Left alone')
    await chief.post(`${at(id)}/decide`, { decision: 'accept', message: 'Good.' })
    await chief.post(`${at(id)}/stage`, { from: 'copyediting', stage: 'copyediting', staff: await userId('copy@example.org') })
    expect(await chief.get('/editor/stages')).toContain('Copyeditor: Test copy')
    await roles('copy@example.org', { is_copyeditor: '1', disabled: '1' })
    expect(await chief.get('/editor/stages')).not.toContain('Copyeditor: Test copy')
    expect(await chief.get('/editor')).toContain('no copyeditor')
    const late = await paper('Late')
    await chief.post(`${at(late)}/invite`, { reviewer: await userId('rev@example.org'), days: '28' })
    await db.prepare("UPDATE reviews SET status = 'accepted', due_at = '2026-01-01' WHERE submission_id = ?").bind(late).run()
    await roles('rev@example.org', { is_reviewer: '1', disabled: '1' })
    const reminders = () => count("SELECT COUNT(*) AS n FROM outbox WHERE template = 'review_late'")
    await daily(env)
    expect(await reminders()).toBe(0)
    await roles('rev@example.org', { is_reviewer: '1' })
    await daily(env)
    expect(await reminders()).toBe(1)
  })
  it('shows long lists page by page', async () => {
    await db.prepare("WITH RECURSIVE x(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM x WHERE i < 230) INSERT INTO users (email, given_name, family_name, created_at) SELECT 'many' || i || '@example.org', 'Many', 'Zz' || (1000 + i), '2026-01-01' FROM x").run()
    const first = await chief.get('/editor/users?q=many')
    expect(first).toContain('1 to 200 of 230')
    expect(first).not.toContain('Zz1230')
    expect(await chief.get('/editor/users?q=many&page=2')).toContain('Zz1230')
    await db.prepare("WITH RECURSIVE x(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM x WHERE i < 210) INSERT INTO submissions (submitter_id, section_id, title, abstract, status, submitted_at, updated_at) SELECT 1, 1, 'Old ' || i, 'x', 'declined', '2026-01-01', '2026-01-01' FROM x").run()
    expect(await chief.get('/editor?status=declined&page=2')).toContain('201 to 210 of 210')
  })
  it('tells the administrators when no editor is left, and trusts no address with a backslash', async () => {
    expect([safeUrl('/\\evil.example'), safeUrl('//evil.example'), safeUrl('/about')]).toEqual([null, null, '/about'])
    const editors = (await db.prepare('SELECT id FROM users WHERE is_editor = 1').all<{ id: number }>()).results.map((x) => x.id)
    await db.prepare('UPDATE users SET is_editor = 0').run()
    await paper('Nobody there')
    expect((await lastMail('admin@example.org')).body).toContain('Nobody there')
    await db.prepare(`UPDATE users SET is_editor = 1 WHERE id IN (${editors.join()})`).run()
  })
})
