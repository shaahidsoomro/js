import { env } from 'cloudflare:workers'
import { beforeAll, describe, expect, it } from 'vitest'
import { admin, Client, idIn, manuscript, person, prepare } from './helpers'

describe('workspaces', () => {
  let chief: Client, editor: Client, author: Client, reviewer: Client, copyeditor: Client, reader: Client, officer: Client, paper: number
  const user = async (email: string) => (await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first<{ id: number }>())!.id
  const set = (sql: string) => env.DB.prepare(`UPDATE submissions SET ${sql} WHERE id = ?`).bind(paper).run()
  const ask = async (status: string, due: string) => env.DB.prepare(`INSERT INTO reviews (submission_id, reviewer_id, round, status, due_at, invited_at) VALUES (?, ?, 1, ?, ?, '2020-01-01') ON CONFLICT DO UPDATE SET status = excluded.status, due_at = excluded.due_at`).bind(paper, await user('reviewer@example.org'), status, due).run()
  const SCREENS = ['/dashboard', '/dashboard/submissions', '/dashboard/reviews', '/dashboard/production', '/dashboard/special', '/dashboard/reading']
  beforeAll(async () => {
    await prepare()
    chief = await admin()
    editor = await person(chief, 'editor@example.org', { is_editor: '1' })
    author = await person(chief, 'author@example.org')
    reviewer = await person(chief, 'reviewer@example.org', { is_reviewer: '1' })
    copyeditor = await person(chief, 'copyeditor@example.org', { is_copyeditor: '1' })
    officer = await person(chief, 'officer@example.org', { is_publisher: '1' })
    reader = await person(chief, 'reader@example.org')
    paper = idIn(await author.post('/submit', manuscript({ title: 'Winter wages' })))
  })
  it('opens for everyone who signs in, and for nobody else', async () => {
    for (const path of SCREENS) {
      for (const c of [chief, editor, author, reviewer, copyeditor, officer, reader]) expect(await c.get(path), path).toContain('Help with this page')
      expect((await new Client().fetch(path)).status).toBe(302)
    }
  })
  it('gives a reader somewhere to start, and only the screens that fit', async () => {
    const page = await reader.get('/dashboard')
    for (const x of ['Where would you like to start?', 'Offer to review', '/dashboard/reading']) expect(page).toContain(x)
    for (const x of ['/dashboard/reviews', '/dashboard/production', '/dashboard/special', 'href="/editor"', '/publisher/office', 'Winter wages']) expect(page).not.toContain(x)
  })
  it('tells an author what happens and when it is their turn, but nothing about reviewers', async () => {
    await set("status = 'in_review'"); await ask('accepted', '2020-01-01')
    let page = await author.get('/dashboard/submissions')
    expect(page).toContain('Reviewers are reading it.')
    expect(page).not.toMatch(/reviewer@|Overdue|2020-01-01/)
    expect(await author.get('/dashboard')).toContain('Nothing is waiting for you.')
    await set("status = 'revisions'")
    page = await author.get('/dashboard')
    expect(page).toContain('Send your revision')
    expect(page).toMatch(/Your submissions <span class="count">1/)
    await set("status = 'accepted', stage = 'proof_author'")
    expect(await author.get('/dashboard')).toContain('Check the proof')
    for (const c of [reader, reviewer]) expect(await c.get('/dashboard/submissions')).not.toContain('Winter wages')
  })
  it('puts late reviews first for a reviewer', async () => {
    await set("status = 'in_review', stage = ''")
    expect(await reviewer.get('/dashboard')).toContain('Your review is overdue')
    await ask('invited', '2099-01-01')
    expect(await reviewer.get('/dashboard')).toContain('An invitation to review')
    const page = await reviewer.get('/dashboard/reviews')
    expect(page).toContain('days left')
    expect(page).not.toMatch(/Sana|author@/)
  })
  it('sorts the articles of a copyeditor by whose turn it is', async () => {
    await set(`status = 'accepted', stage = 'typesetting', staff_id = ${await user('copyeditor@example.org')}`)
    expect(await copyeditor.get('/dashboard')).toContain('A proof to prepare')
    await set("stage = 'proof_author'")
    expect(await copyeditor.get('/dashboard')).toContain('Nothing is waiting for you.')
    expect(await copyeditor.get('/dashboard/production')).toMatch(/<h2>With the author<\/h2>[\s\S]*Winter wages/)
  })
  it('shows editors what waits in the office, without their own papers', async () => {
    await set("status = 'in_review', stage = ''"); await ask('accepted', '2020-01-01')
    expect(await editor.get('/dashboard')).toContain('1 manuscript has an overdue review')
    expect(await editor.get('/dashboard?lang=ur')).toContain('ادارتی دفتر')
    await editor.get('/dashboard?lang=en')
    const office = await editor.get('/editor')
    for (const x of ['Where the papers are', 'Overdue since', 'Review by Test reviewer', 'Latest changes']) expect(office).toContain(x)
    expect(office).not.toContain('<h2>The site</h2>')
    expect(await chief.get('/editor')).toContain('<h2>The site</h2>')
    await env.DB.prepare("UPDATE authors SET email = 'editor@example.org' WHERE submission_id = ? AND position = 1").bind(paper).run()
    const own = await editor.get('/editor')
    for (const x of ['Overdue since', 'Review by Test reviewer', `/editor/submissions/${paper}`]) expect(own).not.toContain(x)
  })
  it('gives the publisher numbers only', async () => {
    const page = await officer.get('/publisher/office')
    expect(page).toContain('Where the papers are')
    expect(page).toContain('Worth watching')
    for (const x of ['Winter wages', 'reviewer', '/editor']) expect(page.split('<main')[1]!.split('</main>')[0]).not.toContain(x)
  })
  it('speaks Urdu', async () => {
    expect(await author.get('/dashboard?lang=ur')).toContain('خوش آمدید')
    await author.get('/dashboard?lang=en')
  })
})
