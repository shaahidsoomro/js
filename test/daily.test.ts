import { env } from 'cloudflare:workers'
import { beforeAll, describe, expect, it } from 'vitest'
import { daily } from '../src/daily'
import { admin, Client, idIn, lastMail, manuscript, PASSWORD, person, prepare } from './helpers'

const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString()

describe('daily work', () => {
  let chief: Client, author: Client, reviewer: Client
  let sub: number
  beforeAll(async () => {
    await prepare()
    chief = await admin()
    author = await person(chief, 'author@example.org')
    reviewer = await person(chief, 'reviewer@example.org', { is_reviewer: '1' })
    sub = idIn(await author.post('/submit', manuscript()))
  })
  const userId = async (email: string) => String(await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first('id'))
  const mails = async (template: string) => env.DB.prepare('SELECT COUNT(*) AS n FROM outbox WHERE template = ?').bind(template).first<number>('n')
  const review = async (email: string) => (await env.DB.prepare('SELECT r.* FROM reviews r JOIN users u ON u.id = r.reviewer_id WHERE u.email = ?').bind(email).first<{ id: number; reminded_at: string }>())!

  it('keeps a draft for its owner and drops it once sent', async () => {
    expect(await author.fetch('/drafts/submit', { method: 'POST', body: new URLSearchParams([['title', 'Half a <b>title</b>'], ['author_given', 'Sana'], ['author_given', 'Omar'], ['author_family', 'Author'], ['author_family', 'Draft'], ['agreed', '1']]), headers: { origin: 'https://journal.test', 'x-form': '1' } }).then((r) => r.status)).toBe(204)
    const page = await author.get('/submit')
    expect(page).toContain('value="Half a &lt;b&gt;title&lt;/b&gt;"')
    expect(page).toContain('value="Omar"')
    expect(await env.DB.prepare('SELECT data FROM drafts').first('data')).not.toContain('agreed')
    expect(await reviewer.get('/submit')).not.toContain('Half a')
    await new Client().post('/drafts/submit', { title: 'x' }, 302)
    await author.post('/drafts/other', { title: 'x' }, 404)
    await author.post('/drafts/submit', { abstract: 'x'.repeat(300_001) }, 413)
    // A refused submission keeps the draft; a sent one removes it
    await author.post('/submit', manuscript({ ai_use: '' }), 400)
    expect(await author.get('/submit')).toContain('Half a')
    await author.post('/submit', manuscript({ title: 'Second paper' }))
    expect(await author.get('/submit')).not.toContain('Half a')
  })
  it('deletes a draft when asked, and old ones by itself', async () => {
    await author.post('/drafts/submit', { title: 'Unwanted' }, 204)
    await author.post('/drafts/submit/delete', {}, 204)
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM drafts').first('n')).toBe(0)
    await author.post('/drafts/submit', { title: 'Old' }, 204)
    await env.DB.prepare('UPDATE drafts SET updated_at = ?').bind(ago(181)).run()
    await daily(env)
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM drafts').first('n')).toBe(0)
  })
  it('reminds people who have not answered, and gives new ones a fresh link', async () => {
    await chief.post(`/editor/submissions/${sub}/invite`, { email: 'new@example.org', given_name: 'New', family_name: 'Person', days: '21' })
    await daily(env)
    expect(await mails('review_unanswered')).toBe(0)
    await env.DB.prepare('UPDATE reviews SET invited_at = ?').bind(ago(8)).run()
    await daily(env)
    await daily(env)
    expect(await mails('review_unanswered')).toBe(1)
    const link = JSON.parse((await lastMail('new@example.org')).body).password_link as string
    await new Client().get(link.replace(/^https:\/\/[^/]+/, ''))
  })
  it('reminds late reviewers up to three times, days apart', async () => {
    await chief.post(`/editor/submissions/${sub}/invite`, { reviewer: await userId('reviewer@example.org'), days: '21' })
    const r = await review('reviewer@example.org')
    await reviewer.post(`/reviews/${r.id}/reply`, { reply: 'accept' })
    await env.DB.prepare('UPDATE reviews SET due_at = ? WHERE id = ?').bind(ago(4), r.id).run()
    for (const n of [1, 2, 3, 3]) {
      await daily(env)
      await daily(env)
      expect(await mails('review_late')).toBe(n)
      await env.DB.prepare('UPDATE reviews SET reminded_at = ? WHERE id = ?').bind(ago(6), r.id).run()
    }
  })
  it('still reminds before the deadline after an earlier reminder', async () => {
    const r = await review('new@example.org')
    await env.DB.prepare("UPDATE reviews SET status = 'accepted', due_at = ?, reminded_at = ? WHERE id = ?").bind(ago(-2), ago(10), r.id).run()
    await daily(env)
    await daily(env)
    expect(await mails('review_due')).toBe(1)
  })
  it('lets an editor send a reminder once a day', async () => {
    const r = await review('reviewer@example.org')
    await chief.post(`/editor/submissions/${sub}/reviews/${r.id}/remind`)
    expect((await lastMail('reviewer@example.org')).subject).toMatch(/^Reminder: Peer Review Due/)
    expect(await chief.post(`/editor/submissions/${sub}/reviews/${r.id}/remind`, {}, 409)).toMatch(/24 hours/)
    await author.post(`/editor/submissions/${sub}/reviews/${r.id}/remind`, {}, 403)
  })
  it('shows editors what needs them, but not about their own papers', async () => {
    expect(await chief.get('/editor')).toMatch(/1 manuscript has an overdue review/)
    const own = await person(chief, 'both@example.org', { is_editor: '1' })
    await env.DB.prepare('UPDATE submissions SET submitter_id = ?').bind(await userId('both@example.org')).run()
    const page = await own.get('/editor')
    expect(page).toContain('Nothing is waiting for you.')
    expect(page).not.toContain('setup step')
    await env.DB.prepare('UPDATE submissions SET submitter_id = ?').bind(await userId('author@example.org')).run()
  })
  it('shows open submissions by stage, without details of the editor\'s own', async () => {
    const column = (page: string, name: string) => page.split(`<h2>${name} `)[1]!.split('</section>')[0]!
    let page = await chief.get('/editor/stages')
    expect(column(page, 'In review')).toContain('1 review overdue')
    expect(column(page, 'New')).toContain('Second paper')
    expect(column(page, 'Ready')).toContain('None')
    await env.DB.prepare("UPDATE events SET created_at = ? WHERE submission_id = (SELECT id FROM submissions WHERE title = 'Second paper')").bind(ago(9)).run()
    expect(column(await chief.get('/editor/stages'), 'New')).toContain('no change for 9 days')
    await env.DB.prepare("UPDATE submissions SET status = 'accepted', stage = 'copyediting' WHERE title = 'Second paper'").run()
    page = await chief.get('/editor/stages')
    expect(column(page, 'Copyediting')).toContain('Editor: assign a copyeditor')
    await env.DB.prepare("UPDATE submissions SET status = 'declined', stage = '' WHERE title = 'Second paper'").run()
    expect(await chief.get('/editor/stages')).not.toContain('Second paper')
    const own = new Client()
    await own.post('/login', { email: 'both@example.org', password: PASSWORD })
    await env.DB.prepare('UPDATE submissions SET submitter_id = ? WHERE id = ?').bind(await userId('both@example.org'), sub).run()
    page = await own.get('/editor/stages')
    expect(page).toContain('You are an author')
    expect(page).not.toContain(`/editor/submissions/${sub}"`)
    expect(page).not.toContain('overdue')
    await env.DB.prepare('UPDATE submissions SET submitter_id = ? WHERE id = ?').bind(await userId('author@example.org'), sub).run()
    await author.get('/editor/stages', 403)
  })
  it('starts decisions from shared letters and refuses unfinished ones', async () => {
    await chief.post('/editor/letters/new', { name: 'House letter', decision: 'decline', body: 'About "{title}" in {journal}: [[why]]' })
    const page = await chief.get(`/editor/submissions/${sub}`)
    expect(page).toContain('About &quot;Kinship and labour in Skardu&quot; in Journal of')
    expect(await chief.post(`/editor/submissions/${sub}/decide`, { decision: 'decline', message: 'Because [[why]]' }, 400)).toMatch(/\[\[ \]\]/)
    await author.get('/editor/letters', 403)
    const id = await env.DB.prepare("SELECT id FROM letters WHERE name = 'House letter'").first('id')
    await chief.post(`/editor/letters/${id}/delete`)
    await chief.get(`/editor/letters/${id}`, 404)
  })
  it('shows setup and health to administrators only', async () => {
    const page = await chief.get('/editor/health')
    expect(page).toContain('No mailbox is connected')
    expect(page).toContain('Protect every administrator account')
    await chief.post('/editor/health/policies', { done: '1' })
    expect(await env.DB.prepare("SELECT value FROM settings WHERE key = 'checked_policies'").first('value')).not.toBe('')
    await chief.post('/editor/health/policies', { done: '' })
    expect(await env.DB.prepare("SELECT value FROM settings WHERE key = 'checked_policies'").first('value')).toBe('')
    await chief.post('/editor/health/launched', { done: '1' }, 404)
    await author.get('/editor/health', 403)
  })
})
