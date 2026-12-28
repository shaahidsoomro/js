import { env } from 'cloudflare:workers'
import { beforeAll, describe, expect, it } from 'vitest'
import { exportData } from '../src/lib/data'
import { withoutNames } from '../src/lib/anonymous'
import { admin, Client, idIn, lastMail, manuscript, PASSWORD, person, prepare } from './helpers'

const db = env.DB
const status = (id: number) => db.prepare('SELECT status FROM submissions WHERE id = ?').bind(id).first('status')
const subjects = async (to: string) => (await db.prepare('SELECT subject FROM outbox WHERE recipient = ? ORDER BY id').bind(to).all<{ subject: string }>()).results.map((x) => x.subject)
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)

describe('what the audit found', () => {
  let chief: Client, rev: Client, revId: string
  let n = 0
  beforeAll(async () => {
    await prepare()
    chief = await admin()
    rev = await person(chief, 'rev@example.org', { is_reviewer: '1' })
    revId = String(await db.prepare("SELECT id FROM users WHERE email = 'rev@example.org'").first('id'))
  })
  /** A paper by a new author each time. */
  const paper = async () => {
    const email = `writer${++n}@example.org`
    const author = await person(chief, email)
    return { email, author, id: idIn(await author.post('/submit', manuscript())) }
  }
  const at = (id: number) => `/editor/submissions/${id}`
  const undo = async (location: string) => chief.post(`/editor/undo/${location.split('undo=')[1]}`)
  const invite = (id: number, days = '28') => chief.post(`${at(id)}/invite`, { reviewer: revId, days, despite: '1' })
  const reviewOf = async (id: number) => (await db.prepare('SELECT * FROM reviews WHERE submission_id = ?').bind(id).first<{ id: number; status: string; due_at: string; invited_at: string }>())!

  it('closes a paper whose author never sends the revision, and opens it at the same step', async () => {
    const { id, email, author } = await paper()
    await chief.post(`${at(id)}/close`, { reason: 'x' }, 409)
    await chief.post(`${at(id)}/decide`, { decision: 'revisions', message: 'Please revise.', due_on: day(5) })
    await chief.post(`${at(id)}/close`, { reason: '' }, 400)
    await undo(await chief.post(`${at(id)}/close`, { reason: 'No answer.' }))
    expect(await status(id)).toBe('revisions')
    expect(await subjects(email)).not.toContain(`Submission Closed: Kinship and labour in Skardu (ID: ${id})`)
    await chief.post(`${at(id)}/close`, { reason: 'We have waited since March.' })
    expect(await status(id)).toBe('withdrawn')
    expect((await lastMail(email)).body).toContain('We have waited since March.')
    await author.post(`/submissions/${id}/revision`, { note: 'x' }, 409)
    const page = await chief.get(at(id))
    expect(page).toContain('It waits for the revision again.')
    await chief.post(`${at(id)}/reopen`, { reason: 'As you asked.', due_on: day(-1) }, 400)
    await chief.post(`${at(id)}/reopen`, { reason: 'As you asked.', due_on: day(20) })
    expect(await status(id)).toBe('revisions')
    expect((await lastMail(email)).body).toContain('Please send your revised manuscript by')
    expect(await db.prepare('SELECT due_on FROM decisions WHERE submission_id = ?').bind(id).first('due_on')).toBe(day(20))
    await chief.post(`${at(id)}/reopen`, { reason: 'x', due_on: day(20) }, 409)
    // Authors have no such power
    await author.post(`${at(id)}/close`, { reason: 'x' }, 403)
  })
  it('closes an accepted paper and brings it back to its place in production', async () => {
    const { id } = await paper()
    await chief.post(`${at(id)}/decide`, { decision: 'accept', message: 'Yes.' })
    await chief.post(`${at(id)}/stage`, { from: 'copyediting', stage: 'proof_author' })
    await chief.post(`${at(id)}/close`, { reason: 'No answer to the proof.' })
    await chief.post(`${at(id)}/reopen`, { reason: 'Back.' })
    expect(await db.prepare('SELECT status, stage FROM submissions WHERE id = ?').bind(id).first()).toEqual({ status: 'accepted', stage: 'proof_author' })
  })
  it('hears an appeal, and keeps a new review from the author until the new decision', async () => {
    const { id, author } = await paper()
    await chief.post(`${at(id)}/decide`, { decision: 'decline', message: 'No.' })
    await undo(await chief.post(`${at(id)}/reopen`, { reason: 'Appeal accepted.' }))
    expect(await status(id)).toBe('declined')
    await chief.post(`${at(id)}/reopen`, { reason: 'Appeal accepted.' })
    expect(await status(id)).toBe('submitted')
    await invite(id)
    const r = await reviewOf(id)
    await rev.post(`/reviews/${r.id}/reply`, { reply: 'accept' })
    await rev.post(`/reviews/${r.id}/complete`, { recommendation: 'accept', comments_author: 'A fresh opinion' })
    expect(await author.get(`/submissions/${id}`)).not.toContain('A fresh opinion')
    await chief.post(`${at(id)}/decide`, { decision: 'accept', message: 'Yes after all.' })
    const page = await author.get(`/submissions/${id}`)
    expect(page.split('A fresh opinion')).toHaveLength(2)
    expect(page).toContain('Yes after all.')
  })
  it('asks a reviewer again who declined or was cancelled', async () => {
    const { id } = await paper()
    await invite(id)
    await chief.post(`${at(id)}/invite`, { reviewer: revId, days: '28', despite: '1' }, 409)
    const r = await reviewOf(id)
    await rev.post(`/reviews/${r.id}/reply`, { reply: 'decline', reason: 'conflict' })
    const page = await chief.get(at(id))
    expect(page).toContain('declined this round')
    expect(page).toContain('declined this paper because of a conflict')
    await undo(await invite(id, '40'))
    expect((await reviewOf(id)).status).toBe('declined')
    expect((await reviewOf(id)).due_at).toBe(r.due_at)
    await invite(id, '40')
    expect(await reviewOf(id)).toMatchObject({ id: r.id, status: 'invited' })
    await rev.post(`/reviews/${r.id}/reply`, { reply: 'accept' })
    await chief.post(`${at(id)}/reviews/${r.id}/cancel`)
    await rev.get(`/reviews/${r.id}`, 409)
    await invite(id)
    expect(await rev.get(`/reviews/${r.id}`)).toContain('Can you review this manuscript?')
  })
  it('moves the date of a review', async () => {
    const { id } = await paper()
    await invite(id)
    const r = await reviewOf(id)
    const save = (on: string, code?: number) => chief.post(`${at(id)}/reviews/${r.id}/due`, { [`due_${r.id}`]: on }, code)
    await save(day(-2), 400)
    await save(day(400), 400)
    await undo(await save(day(60)))
    expect((await reviewOf(id)).due_at).toBe(r.due_at)
    await save(day(60))
    expect((await reviewOf(id)).due_at.slice(0, 10)).toBe(day(60))
    expect((await subjects('rev@example.org')).filter((x) => x.startsWith('New Review Deadline'))).toHaveLength(1)
    await rev.post(`${at(id)}/reviews/${r.id}/due`, { [`due_${r.id}`]: day(90) }, 403)
  })
  it('tells reviewers that a paper was withdrawn', async () => {
    const { id, author } = await paper()
    await invite(id)
    await author.post(`/submissions/${id}/withdraw`)
    expect((await reviewOf(id)).status).toBe('cancelled')
    expect((await lastMail('rev@example.org')).subject).toBe('Review no longer needed: Kinship and labour in Skardu')
  })
  it('sends one confirmation link an hour, however often someone signs in', async () => {
    await new Client().post('/register', { given_name: 'Not', family_name: 'Me', email: 'victim@example.org', password: PASSWORD, consent: '1' })
    const count = async () => (await subjects('victim@example.org')).length
    const enter = () => new Client().post('/login', { email: 'victim@example.org', password: PASSWORD }, 403)
    for (let i = 0; i < 3; i++) expect(await enter()).toContain('less than an hour ago')
    expect(await count()).toBe(1)
    await db.prepare("UPDATE tokens SET expires_at = ? WHERE kind = 'verify'").bind(new Date(Date.now() + 46 * 3_600_000).toISOString()).run()
    expect(await enter()).toContain('sent you a new link')
    await enter()
    expect(await count()).toBe(2)
  })
  it('takes five new submissions a day from one account', async () => {
    const { author } = await paper()
    for (let i = 0; i < 4; i++) await author.post('/submit', manuscript())
    const files = () => db.prepare('SELECT COUNT(*) AS n FROM files').first('n')
    const before = await files()
    expect(await author.post('/submit', manuscript(), 429)).toContain('5 submissions in the last 24 hours')
    expect(await files()).toBe(before)
    await paper()
  })
  it('removes places on the author’s computer from an old Word file', () => {
    const b = Buffer.alloc(2048)
    Buffer.from('d0cf11e0a1b11ae1', 'hex').copy(b)
    const put = (text: string, from: number) => { b.writeUInt16LE(text.length, from); b.write(text, from + 2, 'utf16le') }
    put('C:\\Users\\Zubaida\\Thesis.dot', 600)
    put('\\\\server\\Zubaida\\t.dot', 900)
    b.write('See C:\\Data in the text', 1200, 'utf16le')
    const out = withoutNames(b, 'doc')
    expect(out).toHaveLength(b.length)
    expect(out.toString('utf16le')).not.toContain('Zubaida')
    expect(out.toString('utf16le')).toContain('See C:\\Data in the text')
  })
  it('copies the records with few questions, however many papers there are', async () => {
    const id = await db.prepare('SELECT MIN(id) AS id FROM submissions').first<number>('id')
    await db.prepare(`INSERT INTO submissions (id, submitter_id, section_id, title, abstract, refs, status, submitted_at, updated_at)
      WITH RECURSIVE k(i) AS (SELECT 1000 UNION ALL SELECT i + 1 FROM k WHERE i < 2499) SELECT i, submitter_id, section_id, 'T' || i, ?, ?, 'declined', submitted_at, updated_at FROM k, submissions WHERE id = ?`).bind('ا'.repeat(1500), 'r'.repeat(4000), id).run()
    let questions = 0
    const counted = new Proxy(db, { get: (o, k) => (k === 'batch' ? (x: D1PreparedStatement[]) => { questions++; return o.batch(x) } : (sql: string) => { if (sql.startsWith('SELECT m.name')) questions++; return o.prepare(sql) }) })
    let text = ''
    for await (const piece of exportData(counted)) text += piece
    const { tables } = JSON.parse(text) as { tables: Record<string, { columns: string[]; rows: unknown[][] }> }
    const real = await db.prepare('SELECT COUNT(*) AS n, SUM(id) AS s FROM submissions').first<{ n: number; s: number }>()
    expect(tables.submissions!.rows).toHaveLength(real!.n)
    expect(tables.submissions!.rows.reduce((a, r) => a + Number(r[0]), 0)).toBe(real!.s)
    expect(tables.settings!.rows.length).toBeGreaterThan(5)
    expect(Object.keys(tables).length).toBeGreaterThan(30)
    expect(questions).toBeLessThan(10)
  })
})
