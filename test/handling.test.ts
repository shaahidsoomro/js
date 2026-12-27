import { env } from 'cloudflare:workers'
import { beforeAll, describe, expect, it } from 'vitest'
import { admin, Client, idIn, lastMail, manuscript, person, prepare } from './helpers'

describe('handling editor', () => {
  let chief: Client, ed: Client, second: Client, author: Client, reviewer: Client, writer: Client
  let sub: number
  const userId = async (email: string) => String(await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first('id'))
  const told = async (template: string) => (await env.DB.prepare('SELECT recipient FROM outbox WHERE template = ? ORDER BY recipient').bind(template).all<{ recipient: string }>()).results.map((r) => r.recipient)
  const assign = (by: Client, to: string, status = 303) => by.post(`/editor/submissions/${sub}/editor`, { editor: to }, status)
  beforeAll(async () => {
    await prepare()
    chief = await admin()
    ed = await person(chief, 'ed@example.org', { is_editor: '1' })
    second = await person(chief, 'second@example.org', { is_editor: '1' })
    writer = await person(chief, 'coauthor@example.org', { is_editor: '1' })
    author = await person(chief, 'author@example.org')
    reviewer = await person(chief, 'reviewer@example.org', { is_reviewer: '1' })
    sub = idIn(await author.post('/submit', manuscript()))
  })

  it('tells every editor who is not an author until one is chosen', async () => {
    expect(await told('new_submission')).toEqual(['admin@example.org', 'ed@example.org', 'second@example.org'])
    const page = await ed.get(`/editor/submissions/${sub}`)
    expect(page).toContain('I will handle this')
    expect(page).not.toContain('Test coauthor</option>')
  })
  it('is chosen by editors only, and never an author or someone without the role', async () => {
    const id = await userId('ed@example.org')
    await assign(author, id, 403)
    await assign(writer, id, 403)
    for (const wrong of ['coauthor@example.org', 'reviewer@example.org', 'author@example.org']) expect(await assign(chief, await userId(wrong), 400)).toMatch(/from the list/)
    await assign(chief, id)
    expect((await lastMail('ed@example.org')).subject).toContain('You are the editor of')
    // Saving the same person again sends nothing
    await assign(chief, id)
    expect(await told('handling')).toEqual(['ed@example.org'])
    expect(await chief.get(`/editor/submissions/${sub}`)).toMatch(/Test ed handles this submission[^]*Editor: Test ed/)
    expect(await ed.get(`/editor/submissions/${sub}`)).not.toContain('handles this submission.')
  })
  it('gets the messages alone, while others can still step in', async () => {
    await second.post(`/editor/submissions/${sub}/invite`, { reviewer: await userId('reviewer@example.org'), days: '20' })
    const review = await env.DB.prepare('SELECT id FROM reviews').first('id')
    await reviewer.post(`/reviews/${review}/reply`, { reply: 'accept' })
    expect(await told('reviewer_answer')).toEqual(['ed@example.org'])
  })
  it('filters the list and the board, and leaves others’ work out of the tasks', async () => {
    for (const path of ['/editor?mine=1', '/editor/stages?mine=1', '/editor?mine=1&status=in_review']) {
      expect(await ed.get(path)).toContain('Kinship and labour')
      expect(await second.get(path)).not.toContain('Kinship and labour')
    }
    expect(await second.get('/editor/stages')).toContain('Editor: Test ed')
    expect(await writer.get('/editor/stages')).not.toContain('Editor: Test ed')
    await env.DB.prepare("UPDATE reviews SET due_at = '2020-01-01T00:00:00.000Z'").run()
    for (const c of [ed, chief]) expect(await c.get('/editor')).toContain('1 manuscript has an overdue review')
    expect(await second.get('/editor')).toContain('Nothing is waiting for you.')
  })
  it('goes back to all editors when the person cannot handle it any more', async () => {
    const review = await env.DB.prepare('SELECT id FROM reviews').first('id')
    await chief.post(`/editor/users/${await userId('ed@example.org')}`, { is_reviewer: '1' })
    expect(await second.get('/editor')).toContain('1 manuscript has an overdue review')
    expect(await second.get('/editor/stages')).toContain('Editor: No one yet')
    await reviewer.post(`/reviews/${review}/complete`, { recommendation: 'accept', comments_author: 'Good.' })
    expect(await told('review_received')).toEqual(['admin@example.org', 'second@example.org'])
    await assign(second, await userId('second@example.org'))
    expect(await told('handling')).toEqual(['ed@example.org'])
    await assign(second, '')
    expect(await env.DB.prepare('SELECT editor_id FROM submissions').first('editor_id')).toBeNull()
  })

  const section = (n: number, editor: string, status = 303) => chief.post(`/editor/settings/sections/${n}`, { title: `Section ${n}`, position: String(n), open: '1', editor }, status)
  const editorOf = (id: number) => env.DB.prepare('SELECT u.email FROM submissions s JOIN users u ON u.id = s.editor_id WHERE s.id = ?').bind(id).first('email')
  const count = async (template: string) => (await told(template)).length
  it('gives a new submission to the editor of its section', async () => {
    expect(await section(1, await userId('reviewer@example.org'), 400)).toMatch(/from the list/)
    await section(1, await userId('second@example.org'))
    expect(await chief.get('/editor/settings')).toMatch(/id="ed-1"[^]*?<option value="\d+" selected[^>]*>Test second/)
    const before = await count('new_submission')
    sub = idIn(await author.post('/submit', manuscript({ title: 'Placed paper' })))
    expect(await editorOf(sub)).toBe('second@example.org')
    expect(await count('new_submission')).toBe(before)
    expect(await lastMail('second@example.org')).toMatchObject({ subject: expect.stringContaining('Placed paper') })
    expect(await second.get(`/editor/submissions/${sub}`)).toContain('chosen by section')
    expect(await chief.get('/editor')).not.toContain('waited a week')
    await env.DB.prepare("UPDATE events SET created_at = '2020-01-01T00:00:00.000Z' WHERE submission_id = ?").bind(sub).run()
    expect(await chief.get('/editor')).toContain('1 new submission has waited a week for its editor')
  })
  it('keeps it with all editors when the section editor wrote it or left', async () => {
    await section(1, await userId('coauthor@example.org'))
    const before = await count('new_submission')
    const own = idIn(await author.post('/submit', manuscript({ title: 'Own paper' })))
    expect(await editorOf(own)).toBeNull()
    expect(await count('new_submission')).toBe(before + 2)
    await section(1, await userId('second@example.org'))
    await chief.post(`/editor/users/${await userId('second@example.org')}`, {})
    expect(await editorOf(idIn(await author.post('/submit', manuscript({ title: 'Left paper' }))))).toBeNull()
    await chief.post(`/editor/users/${await userId('second@example.org')}`, { is_editor: '1' })
  })
  it('follows a corrected section, but never takes a paper from its editor', async () => {
    await section(1, '')
    await section(2, await userId('second@example.org'))
    sub = idIn(await author.post('/submit', manuscript({ title: 'Moved paper' })))
    expect(await editorOf(sub)).toBeNull()
    const move = (to: string) => chief.post(`/editor/submissions/${sub}/edit`, manuscript({ title: 'Moved paper', section: to }))
    await move('2')
    expect(await editorOf(sub)).toBe('second@example.org')
    await section(1, await userId('admin@example.org'))
    await move('1')
    expect(await editorOf(sub)).toBe('second@example.org')
  })
})
