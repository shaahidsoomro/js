import { env } from 'cloudflare:workers'
import { beforeAll, describe, expect, it } from 'vitest'
import { purge } from '../src/lib/trash'
import { remindDocuments, stageOf, validity } from '../src/lib/documents'
import { admin, Client, idIn, lastMail, manuscript, pdf, person, prepare } from './helpers'

const day = (n: number) => new Date(Date.now() + 5 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10)
const doc = (over: Record<string, string | File> = {}) => ({ title: 'Registration certificate', kind: 'registration', issued_on: '2020-01-31', expires_on: '', remind_days: '60', note: '', file: pdf('certificate.pdf'), ...over })
const VAULT = '/publisher/office/documents'

describe('publisher', () => {
  let chief: Client, officer: Client, editor: Client, author: Client, paper: number
  const latest = async () => (await env.DB.prepare('SELECT * FROM documents ORDER BY id DESC LIMIT 1').first<{ id: number; r2_key: string; reminded: number; replaces: number | null }>())!
  beforeAll(async () => {
    await prepare()
    chief = await admin()
    officer = await person(chief, 'officer@example.org', { is_publisher: '1' })
    editor = await person(chief, 'editor@example.org', { is_editor: '1' })
    author = await person(chief, 'author@example.org')
    paper = idIn(await author.post('/submit', manuscript({ title: 'A secret title' })))
    const reviewer = await person(chief, 'reviewer@example.org', { is_reviewer: '1' })
    expect(await reviewer.get('/dashboard')).not.toContain('Publisher office')
    const r = (await env.DB.prepare("SELECT id FROM users WHERE email = 'reviewer@example.org'").first<{ id: number }>())!.id
    await env.DB.batch([
      env.DB.prepare("INSERT INTO reviews (submission_id, reviewer_id, round, status, due_at, invited_at) VALUES (?, ?, 1, 'accepted', '2020-01-01', '2020-01-01')").bind(paper, r),
      env.DB.prepare("UPDATE submissions SET status = 'in_review' WHERE id = ?").bind(paper),
    ])
  })

  it('shows numbers without naming papers or people', async () => {
    const pages = [await officer.get('/publisher/office'), await officer.get('/publisher/office/details'), await officer.get(VAULT), await officer.get('/dashboard')]
    expect(pages[0]).toMatch(/Submissions received<\/th><td class="mono">1</)
    expect(pages[0]).toMatch(/Overdue reviews<\/dt><dd><span class="status bad">1</)
    for (const p of pages) for (const secret of ['secret title', 'reviewer@', 'author@', 'Sana', 'Coauthor']) expect(p).not.toContain(secret)
    expect(pages[3]).toContain('/publisher/office')
  })
  it('gives the role nothing else', async () => {
    for (const path of ['/editor', '/editor/users', '/editor/indexing', `/editor/submissions/${paper}`, '/editor/search?q=secret', '/editor/indexing/tables/articles.csv', '/editor/settings/export']) await officer.get(path, 403)
    await officer.get(`/submissions/${paper}`, 404)
    const file = (await env.DB.prepare('SELECT id FROM files WHERE submission_id = ?').bind(paper).first<{ id: number }>())!.id
    await officer.get(`/files/${file}`, 404)
    for (const c of [editor, author]) { await c.get('/publisher/office', 403); await c.get(VAULT, 403) }
    expect((await new Client().fetch(VAULT)).status).toBe(302)
    await officer.post(VAULT, doc(), 403)
    await officer.post('/publisher/office/details', { publisher_legal: 'X' }, 403)
  })
  it('keeps the details, opens them to readers when asked, and fills in applications', async () => {
    const details = { publisher_legal: 'The Association <Regd.>', publisher_registration: 'No. 123', publisher_country: 'Pakistan', publisher_founded: '1999', publisher_memberships: 'World Council | https://council.example\nLocal Forum', publisher_officers: 'Ayesha Example | President', publisher_policies: '' }
    await chief.post('/publisher/office/details', details)
    await new Client().get('/publisher', 404)
    expect(await chief.get('/publisher')).toContain('Only administrators see this page')
    expect(await new Client().get('/')).not.toContain('About the publisher')
    await chief.post('/publisher/office/details', { ...details, publisher_page: '1' })
    const page = await new Client().get('/publisher')
    for (const part of ['The Association &lt;Regd.&gt;', 'No. 123', '<a href="https://council.example"', 'President']) expect(page).toContain(part)
    expect(await new Client().get('/publisher?lang=ur')).toContain('قانونی نام')
    expect(await new Client().get('/sitemap.xml')).toContain('/publisher<')
    expect(await new Client().get('/')).toContain('About the publisher')
    expect(await chief.get('/editor/indexing/packs/hec')).toContain('No. 123')
    expect(await chief.get('/editor/indexing/packs/crossref')).toContain('The Association &lt;Regd.&gt;')
    await chief.post('/publisher/office/details', { ...details, publisher_founded: '3000' }, 400)
    await chief.post('/publisher/office/details', { ...details, publisher_policies: 'Ethics | javascript:alert(1)' }, 400)
    await chief.post('/publisher/office/details', { ...details, publisher_officers: 'A | B | C' }, 400)
  })
  it('stores documents, checks what they are, and shows confidential ones to administrators only', async () => {
    expect(await chief.post(VAULT, doc({ file: new File(['MZ'], 'virus.pdf') }), 400)).toContain('not a PDF')
    await chief.post(VAULT, doc({ file: new File(['x'], 'a.html') }), 400)
    await chief.post(VAULT, doc({ expires_on: '2019-01-01' }), 400)
    await chief.post(VAULT, doc({ expires_on: '2026-02-30' }), 400)
    await chief.post(VAULT, doc({ kind: 'constructor' }), 400)
    await chief.post(VAULT, doc())
    const open = await latest()
    expect(await officer.get(VAULT)).toContain('Registration certificate')
    const r = await officer.fetch(`${VAULT}/${open.id}/file`)
    expect([r.status, r.headers.get('content-disposition'), r.headers.get('cache-control')]).toEqual([200, "attachment; filename*=UTF-8''certificate.pdf", 'private, no-store'])
    await r.arrayBuffer()
    await chief.post(VAULT, doc({ title: 'Bank letter', kind: 'finance', admin_only: '1' }))
    const secret = await latest()
    expect(await officer.get(VAULT)).not.toContain('Bank letter')
    await officer.get(`${VAULT}/${secret.id}/file`, 404)
    for (const c of [editor, author]) await c.get(`${VAULT}/${open.id}/file`, 403)
    expect(await chief.get(VAULT)).toContain('Bank letter')
  })
  it('keeps the old version when a document is renewed', async () => {
    const old = (await env.DB.prepare("SELECT id FROM documents WHERE title = 'Registration certificate'").first<{ id: number }>())!.id
    await chief.post(`${VAULT}/${old}/renew`, doc({ file: pdf('newer.pdf') }))
    expect((await latest()).replaces).toBe(old)
    const page = await officer.get(VAULT)
    expect(page).toContain('Earlier versions')
    expect(page.match(/Registration certificate<\/a><\/h3>/g)).toHaveLength(1)
    await chief.post(`${VAULT}/${old}/renew`, doc(), 409)
  })
  it('puts deleted documents in a trash that editors cannot see, and then deletes the file', async () => {
    const d = await latest()
    const to = await chief.post(`${VAULT}/${d.id}/delete`)
    expect(await officer.get(VAULT)).not.toContain('Earlier versions')
    expect(await editor.get('/editor/trash')).not.toContain('Registration certificate')
    const t = (await env.DB.prepare("SELECT id FROM trash WHERE kind = 'document'").first<{ id: number }>())!.id
    await editor.post(`/editor/trash/${t}/restore`, {}, 404)
    await chief.post(`/editor/undo/${/undo=([0-9a-f-]+)/.exec(to)![1]}`)
    expect((await latest()).replaces).toBe(d.replaces)
    await chief.post(`${VAULT}/${d.id}/delete`)
    await env.DB.prepare("UPDATE trash SET deleted_at = '2000'").run()
    await purge(env)
    expect(await env.FILES.get(d.r2_key)).toBeNull()
  })
  it('reminds in time, a week before and after the end, once each', async () => {
    expect([90, 60, 7, 0, -1].map((n) => stageOf({ expires_on: day(n), remind_days: 60 }))).toEqual([0, 1, 2, 2, 3])
    expect(validity({ expires_on: day(0), remind_days: 60 })).toEqual(['bad', 'Ends today'])
    await chief.post(VAULT, doc({ title: 'Agreement', kind: 'agreement', expires_on: day(30) }))
    const d = await latest()
    const written = async () => Number(await env.DB.prepare("SELECT COUNT(*) AS n FROM outbox WHERE template = 'document_due'").first('n'))
    const round = async () => { const before = await written(); const work = await remindDocuments(env.DB, 'https://journal.test'); if (work.length) await env.DB.batch(work); return await written() - before }
    expect(await round()).toBe(2)
    expect((await lastMail('officer@example.org')).body).toContain('Agreement')
    expect(await round()).toBe(0)
    expect(await chief.get('/editor')).toContain('1 document has to be renewed')
    await env.DB.prepare('UPDATE documents SET expires_on = ? WHERE id = ?').bind(day(-1), d.id).run()
    expect(await round()).toBe(2)
    expect((await lastMail('officer@example.org')).body).toContain('ended on')
    // Another date starts again; a confidential one is for administrators only
    const { file: _, ...rest } = doc({ title: 'Agreement', kind: 'agreement', expires_on: day(5), admin_only: '1' })
    await chief.post(`${VAULT}/${d.id}`, rest)
    expect(await round()).toBe(1)
    await chief.post(`${VAULT}/${d.id}/renew`, doc({ title: 'Agreement', kind: 'agreement', expires_on: day(400) }))
    await env.DB.prepare('UPDATE documents SET reminded = 0').run()
    expect(await round()).toBe(0)
  })
  it('is part of the backup', async () => {
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM documents WHERE backup_id = ''").first<{ n: number }>())!.n).toBeGreaterThan(0)
    expect(await chief.get('/editor/settings/export')).toContain('"documents":{"columns"')
  })
})
