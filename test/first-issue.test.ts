import { env } from 'cloudflare:workers'
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test'
import { beforeAll, describe, expect, it } from 'vitest'
import worker from '../src/index'
import { exportData } from '../src/lib/data'
import { date, day, mailDate } from '../src/lib/text'
import { codeAt, stepNow } from '../src/lib/totp'
import { admin, Client, idIn, lastMail, manuscript, PASSWORD, person, prepare, produce } from './helpers'

const db = env.DB
const sent = async (to: string) => (await db.prepare('SELECT subject FROM outbox WHERE recipient = ? ORDER BY id').bind(to).all<{ subject: string }>()).results.map((x) => x.subject)
const userId = (email: string) => db.prepare('SELECT id FROM users WHERE email = ?').bind(email).first('id').then(String)

describe('before the first issue', () => {
  let chief: Client, author: Client, helper: Client
  beforeAll(async () => {
    await prepare()
    chief = await admin()
    author = await person(chief, 'author@example.org')
    helper = await person(chief, 'helper@example.org', { is_copyeditor: '1' })
    await person(chief, 'rev@example.org', { is_reviewer: '1' })
  })
  // By another writer when a test needs many, because one account sends five a day
  const paper = async (title: string, by = author) => idIn(await by.post('/submit', manuscript({ title })))
  const at = (id: number) => `/editor/submissions/${id}`
  const undo = (location: string) => chief.post(`/editor/undo/${location.split('undo=')[1]!.split('&')[0]}`)

  it('writes the date in Pakistan, also just after midnight there', async () => {
    expect(day('2027-06-29T19:30:00.000Z')).toBe('2027-06-30')
    expect(day('2027-06-29T18:59:59.999Z')).toBe('2027-06-29')
    expect([day('2027-06-30'), date('2027-06-30'), mailDate('2027-06-30')]).toEqual(['2027-06-30', '30 June 2027', '30 June 2027'])
    expect(date('2027-12-31T19:00:00.000Z')).toBe('1 January 2028')
    const id = await paper('At midnight')
    await chief.post(`${at(id)}/decide`, { decision: 'accept', message: 'Good.' })
    await produce(chief, author, id)
    const issue = idIn(await chief.post('/editor/issues', { volume: '1', number: '1', year: '2027', title: 'Water', title_ur: 'پانی', description: 'On rivers.', description_ur: 'دریاؤں کے بارے میں۔' }))
    await chief.post(`${at(id)}/production`, { issue: String(issue) })
    await chief.post(`/editor/issues/${issue}/publish`)
    await db.batch([db.prepare("UPDATE issues SET published_at = '2027-06-29T19:30:00.000Z'"), db.prepare("UPDATE submissions SET published_at = '2027-06-29T19:30:00.000Z' WHERE id = ?").bind(id)])
    const reader = new Client()
    const page = await reader.get(`/article/${id}`)
    expect(page).toContain('name="citation_publication_date" content="2027/06/30"')
    expect(page).toContain('30 June 2027')
    expect(page).not.toContain('29 June 2027')
    expect(await reader.get(`/article/${id}/ris`)).toContain('DA  - 2027/06/30')
    expect(await reader.get(`/issues/${issue}`)).toContain('<h1 dir="auto">Water</h1>')
    const urdu = await reader.get(`/issues/${issue}?lang=ur`)
    expect(urdu).toContain('>پانی</h1>')
    expect(urdu).toContain('دریاؤں کے بارے میں۔')
    expect(urdu).not.toContain('On rivers.')
  })
  it('shows sections and the board in the Urdu that the office wrote', async () => {
    await chief.post('/editor/settings/sections/new', { title: 'Letters from the field', title_ur: 'میدان سے خطوط', description: 'Short.', description_ur: 'مختصر۔', position: '9', open: '1' })
    const lines = 'Amina Example | Editor-in-chief | Example University\nBilal Example | Adviser | Another University'
    expect(await chief.post('/editor/board', { board: lines, board_ur: 'آمنہ' }, 400)).toContain('one line for each member')
    await chief.post('/editor/board', { board: lines, board_ur: 'آمنہ مثال | | مثالی یونیورسٹی\nبلال مثال | مشیر |' })
    const urdu = new Client()
    const board = await urdu.get('/board?lang=ur')
    for (const x of ['آمنہ مثال', 'مدیرِ اعلیٰ', 'مثالی یونیورسٹی', 'مشیر', 'Another University']) expect(board).toContain(x)
    expect(board).not.toContain('Amina Example')
    expect(await urdu.get('/search')).toContain('میدان سے خطوط')
    const english = await new Client().get('/board')
    expect(english).toContain('Amina Example')
    expect(english).not.toContain('آمنہ')
  })
  it('does not tell authors when their paper went to a reviewer', async () => {
    const id = await paper('Quiet')
    await db.batch([db.prepare("UPDATE submissions SET submitted_at = '2026-03-01T09:00:00.000Z' WHERE id = ?").bind(id), db.prepare("UPDATE files SET created_at = '2026-03-01T09:00:00.000Z' WHERE submission_id = ?").bind(id)])
    await chief.post(`${at(id)}/invite`, { reviewer: await userId('rev@example.org'), days: '28' })
    await db.prepare("UPDATE submissions SET updated_at = '2026-04-11T09:00:00.000Z' WHERE id = ?").bind(id).run()
    const page = await author.get('/dashboard/submissions')
    expect(page).toContain('Quiet')
    expect(page).toContain('1 March 2026')
    expect(page).not.toContain('11 April 2026')
  })
  it('writes to whoever has to act when an editor changes the step', async () => {
    const id = await paper('Steps')
    await chief.post(`${at(id)}/decide`, { decision: 'accept', message: 'Good.' })
    const staff = await userId('helper@example.org')
    const step = (from: string, stage: string, who = staff) => chief.post(`${at(id)}/stage`, { from, stage, staff: who })
    await step('copyediting', 'copyediting')
    expect((await sent('helper@example.org')).slice(1)).toEqual(['For copyediting: Steps'])
    await step('copyediting', 'proof_author')
    expect(await sent('author@example.org')).toContain(`Final Proof Approval Required: Steps (ID: ${id})`)
    expect(await sent('helper@example.org')).toHaveLength(2)
    await step('proof_author', 'typesetting')
    expect((await lastMail('helper@example.org')).subject).toBe('Production step changed: Steps')
    expect(JSON.parse((await lastMail('helper@example.org')).body).step).toBe('Typesetting')
    // Undone in time, the message is never sent
    await undo(await chief.post(`/editor/stages/${id}`, { from: 'accepted typesetting', to: 'Copyediting' }))
    expect(await sent('helper@example.org')).toHaveLength(3)
    await chief.post(`/editor/stages/${id}`, { from: 'accepted typesetting', to: 'Copyediting' })
    expect(await sent('helper@example.org')).toHaveLength(4)
    await helper.get(`/production/${id}`)
    // Nothing changed, so nobody is written to
    await step('copyediting', 'copyediting')
    expect(await sent('helper@example.org')).toHaveLength(4)
  })
  it('keeps the similarity score of each round for editors only', async () => {
    const id = await paper('Score')
    expect(await chief.get(at(id))).toContain('No similarity score has been recorded yet.')
    const save = (percent: string, status = 303) => chief.post(`${at(id)}/similarity`, { round: '1', percent, service: 'Turnitin', note: 'Mostly references.' }, status)
    await save('101', 400)
    await save('', 400)
    await save('24')
    expect(await chief.get(at(id))).toContain('24% similar, above the limit of 19%')
    await save('12')
    expect(await db.prepare('SELECT COUNT(*) AS n, MAX(percent) AS p FROM similarity').first()).toEqual({ n: 1, p: 12 })
    await author.post(`${at(id)}/similarity`, { round: '1', percent: '1', service: 'x' }, 403)
    expect(await author.get(`/submissions/${id}`)).not.toContain('Turnitin')
    // It comes back with the paper from the trash
    await undo(await chief.post(`${at(id)}/delete`))
    expect(await db.prepare('SELECT percent FROM similarity WHERE submission_id = ?').bind(id).first('percent')).toBe(12)
  })
  it('sends messages again that it had given up on, or deletes them', async () => {
    const add = async (subject: string, attempts: number) => (await db.prepare("INSERT INTO outbox (recipient, template, subject, body, created_at, next_at, attempts, last_error) VALUES ('x@example.org', 'received', ?, '{}', '2026-01-01', '2099-01-01', ?, 'Invalid address') RETURNING id").bind(subject, attempts).first<number>('id'))!
    const [a, b, waiting] = [await add('Gone one', 6), await add('Gone two', 6), await add('Trying', 3)]
    const page = await chief.get('/editor/settings')
    expect(page).toContain('To x@example.org')
    expect(page).toContain('Send all of them again')
    await chief.post('/editor/settings/mail/again', { message: String(waiting) }, 409)
    await chief.post('/editor/settings/mail/drop', { message: String(waiting) }, 409)
    await chief.post('/editor/settings/mail/drop', { message: String(a) })
    await author.post('/editor/settings/mail/again', {}, 403)
    await chief.post('/editor/settings/mail/again')
    expect(await db.prepare('SELECT attempts, last_error, next_at < ? AS due FROM outbox WHERE id = ?').bind('2098', b).first()).toEqual({ attempts: 0, last_error: '', due: 1 })
    expect(await db.prepare('SELECT attempts FROM outbox WHERE id = ?').bind(waiting).first('attempts')).toBe(3)
  })
  it('repeats the daily work after a failure, and loses no reminder', async () => {
    const id = await paper('Late review', await person(chief, 'fifth@example.org'))
    await chief.post(`${at(id)}/invite`, { reviewer: await userId('rev@example.org'), days: '3' })
    const reminders = () => db.prepare("SELECT COUNT(*) AS n FROM outbox WHERE subject = 'Review due: Late review'").first('n')
    const setting = (key: string, value: string) => db.prepare('UPDATE settings SET value = ? WHERE key = ?').bind(value, key).run()
    const visit = async () => { const ctx = createExecutionContext(); await worker.fetch(new Request('https://journal.test/'), env, ctx); await waitOnExecutionContext(ctx) }
    await setting('last_daily', '2026-01-01')
    await db.prepare("CREATE TRIGGER broken BEFORE INSERT ON outbox WHEN NEW.subject = 'Review due: Late review' BEGIN SELECT RAISE(ABORT, 'broken'); END").run()
    await visit()
    expect(await reminders()).toBe(0)
    expect(await db.prepare('SELECT reminded_at FROM reviews WHERE submission_id = ?').bind(id).first('reminded_at')).toBeNull()
    expect(await db.prepare("SELECT value FROM settings WHERE key = 'last_daily'").first('value')).toBe('2026-01-01')
    await db.prepare('DROP TRIGGER broken').run()
    // Not at once, but when the hour is over
    await visit()
    expect(await reminders()).toBe(0)
    await setting('daily_retry', '')
    await visit()
    expect(await reminders()).toBe(1)
    expect(await db.prepare("SELECT value FROM settings WHERE key = 'last_daily'").first('value')).toBe(new Date().toISOString().slice(0, 10))
  })
  it('closes an account to codes after five wrong ones, and tells its owner', async () => {
    const EMAIL = 'two@example.org'
    const c = await person(chief, EMAIL)
    await c.get('/profile/two-step')
    const secret = (await db.prepare('SELECT totp_secret FROM users WHERE email = ?').bind(EMAIL).first<string>('totp_secret'))!
    await c.post('/profile/two-step', { code: codeAt(secret, stepNow()) })
    const recovery = (await c.post('/profile/two-step/codes', {}, 200)).match(/[a-z2-7]{4}-[a-z2-7]{4}-[a-z2-7]{4}/)![0]
    const user = () => db.prepare('SELECT code_fails, code_locked_until, (julianday(code_locked_until) - julianday()) * 1440 AS minutes FROM users WHERE email = ?').bind(EMAIL).first<{ code_fails: number; code_locked_until: string; minutes: number }>().then((x) => x!)
    const change = (sql: string) => db.prepare(`UPDATE users SET ${sql} WHERE email = ?`).bind(EMAIL).run()
    const half = async () => { const x = new Client(); await x.post('/login', { email: EMAIL, password: PASSWORD }); return x }
    const bad = ['000000', '111111', '222222', '333333', '444444', '555555', '666666'].filter((x) => ![-2, -1, 0, 1, 2].some((d) => codeAt(secret, stepNow() + d) === x))
    const x = await half()
    for (const code of bad.slice(0, 5)) await x.post('/login/code', { code }, 400)
    expect((await user()).minutes).toBeGreaterThan(14)
    expect((await user()).minutes).toBeLessThan(15.1)
    expect(await sent(EMAIL)).toContain('Wrong sign-in codes for your account')
    // Even the right code waits now, but a recovery code opens the account
    await change('totp_step = 1')
    const y = await half()
    expect(await y.post('/login/code', { code: codeAt(secret, stepNow()) }, 429)).toContain('A recovery code works now.')
    await y.post('/login/code', { code: recovery })
    // The next five close it for longer
    await change("code_locked_until = '', code_fails = 9")
    const z = await half()
    await z.post('/login/code', { code: bad[0]! }, 400)
    expect(Math.round((await user()).minutes)).toBe(30)
    await change("code_locked_until = '', code_fails = 999")
    await db.prepare("UPDATE sessions SET tries = 0").run()
    await z.post('/login/code', { code: bad[1]! }, 400)
    expect(Math.round((await user()).minutes)).toBe(1440)
    // A right code clears the count
    await change("code_locked_until = '', totp_step = 1")
    await z.post('/login/code', { code: codeAt(secret, stepNow()) })
    expect(await user()).toMatchObject({ code_fails: 0, code_locked_until: '' })
    let copy = ''
    for await (const piece of exportData(db)) copy += piece
    expect(copy).not.toContain('code_fails')
    expect(copy).toContain('"similarity"')
  })
})
