import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { beforeAll, describe, expect, it } from 'vitest'
import worker from '../src/index'
import { purge } from '../src/lib/trash'
import { fromPakistan, inPakistan, moment } from '../src/lib/text'
import { admin, Client, idIn, manuscript, PDF, person, prepare, produce } from './helpers'

const WEBP = 'RIFF\x10\0\0\0WEBPpicture'
const picture = (body = WEBP, name = 'cover.webp') => new File([body], name)
const issue = (id: number) => env.DB.prepare('SELECT * FROM issues WHERE id = ?').bind(id).first<Record<string, string | null>>().then((x) => x!)
/** One visit, with the work it starts, whenever the queue last ran. */
const visit = async (path = '/') => {
  await env.DB.prepare("UPDATE settings SET value = '' WHERE key = 'last_queue'").run()
  const today = new Date().toISOString().slice(0, 10)
  await env.DB.prepare("UPDATE settings SET value = ? WHERE key IN ('last_daily', 'last_data')").bind(today).run()
  const ctx = createExecutionContext(); await worker.fetch(new Request(`https://journal.test${path}`), env, ctx); await waitOnExecutionContext(ctx)
}

describe('covers and dates', () => {
  let chief: Client, ed: Client, author: Client
  const reader = new Client()
  let number = 0
  const newIssue = async (over = {}) => idIn(await ed.post('/editor/issues', { volume: '7', number: String(++number), year: '2026', title: '', description: '', ...over }))
  const ready = async (title: string) => {
    const s = idIn(await author.post('/submit', manuscript({ title })))
    await ed.post(`/editor/submissions/${s}/decide`, { decision: 'accept', message: 'Yes' })
    await produce(ed, author, s)
    return s
  }
  beforeAll(async () => {
    await prepare()
    chief = await admin()
    ed = await person(chief, 'ed@example.org', { is_editor: '1' })
    author = await person(chief, 'author@example.org')
  })

  it('takes a cover, hides it until the issue is out, replaces it and deletes it', async () => {
    const i = await newIssue()
    expect(await ed.post(`/editor/issues/${i}/cover`, { alt: 'x' }, 400)).toContain('choose a picture')
    expect(await ed.post(`/editor/issues/${i}/cover`, { file: picture(PDF, 'cover.png') }, 400)).toContain('not a JPG, PNG or WebP')
    expect(await ed.post(`/editor/issues/${i}/cover`, { file: picture('<svg xmlns="http://www.w3.org/2000/svg" onload="x"/>', 'cover.webp') }, 400)).toContain('not a JPG')
    expect(await ed.post(`/editor/issues/${i}/cover`, { file: picture(WEBP + 'x'.repeat(1024 * 1024)) }, 413)).toContain('1 MB')
    await author.post(`/editor/issues/${i}/cover`, { file: picture() }, 403)
    await ed.post(`/editor/issues/${i}/cover`, { file: picture(), alt: 'A river at "dawn"' })
    const first = (await issue(i)).cover_key!
    expect(first).toMatch(/\.webp$/)
    const link = (await ed.get(`/editor/issues/${i}`)).match(/src="(\/issues\/\d+\/cover\?v=\w{8})"/)![1]!
    await reader.get(link, 404); await author.get(link, 404)
    const draft = await ed.fetch(link)
    expect([draft.status, draft.headers.get('cache-control'), draft.headers.get('content-type')]).toEqual([200, 'private, no-store', 'image/webp'])
    expect(await ed.get(`/editor/issues/${i}/preview`)).toContain('alt="A river at &quot;dawn&quot;"')
    // The description alone keeps the picture; a new picture replaces it
    await ed.post(`/editor/issues/${i}/cover`, { alt: 'A river' })
    expect((await issue(i)).cover_key).toBe(first)
    await ed.post(`/editor/issues/${i}/cover`, { file: picture('RIFF\x10\0\0\0WEBPother'), alt: 'Another river' })
    expect((await issue(i)).cover_key).not.toBe(first)
    expect(await env.FILES.get(first)).toBeNull()
    await ed.post(`/editor/issues/${i}/cover/remove`)
    expect(await issue(i)).toMatchObject({ cover_key: '', cover_alt: '' })
    expect((await env.FILES.list({ prefix: `covers/${i}/` })).keys).toEqual([])
  })

  it('shows the cover to readers once the issue is out', async () => {
    const i = await newIssue({ title: 'Rivers', description: 'About **water**.' })
    await ed.post(`/editor/issues/${i}/cover`, { file: picture(), alt: 'A river' })
    await ed.post(`/editor/issues/${i}/publish/articles`, { article: String(await ready('Boats')) })
    await ed.post(`/editor/issues/${i}/publish`)
    for (const path of ['/', `/issues/${i}`]) expect(await reader.get(path), path).toContain('alt="A river"')
    const link = (await reader.get('/issues')).match(/src="(\/issues\/\d+\/cover\?v=\w{8})"/)![1]!
    const r = await reader.fetch(link)
    expect([r.status, r.headers.get('cache-control')]).toEqual([200, 'public, max-age=31536000, immutable'])
    expect(await r.text()).toBe(WEBP)
  })

  it('keeps a cover with an issue in the trash, and deletes it with the issue', async () => {
    const i = await newIssue()
    await ed.post(`/editor/issues/${i}/cover`, { file: picture() })
    const key = (await issue(i)).cover_key!
    await ed.post(`/editor/issues/${i}/delete`)
    const trash = (await env.DB.prepare("SELECT id FROM trash WHERE kind = 'issue' ORDER BY id DESC").first<number>('id'))!
    await ed.post(`/editor/trash/${trash}/restore`)
    expect((await issue(i)).cover_key).toBe(key)
    await ed.post(`/editor/issues/${i}/delete`)
    await purge(env, (await env.DB.prepare("SELECT id FROM trash WHERE kind = 'issue' ORDER BY id DESC").first<number>('id'))!)
    expect(await env.FILES.get(key)).toBeNull()
  })

  it('reads dates on the clock in Pakistan', () => {
    expect(fromPakistan('2027-01-05', '09:00')).toBe('2027-01-05T04:00:00.000Z')
    expect(fromPakistan('2027-01-05', '02:00')).toBe('2027-01-04T21:00:00.000Z')
    for (const [d, t] of [['2027-02-30', '09:00'], ['2027-01-05', '25:00'], ['', ''], ['5 May', '9']]) expect(fromPakistan(d!, t!), `${d} ${t}`).toBeNull()
    expect(moment('2027-01-04T21:00:00.000Z')).toBe('5 January 2027, 02:00, Pakistan time')
    expect(inPakistan(new Date('2027-01-04T19:30:00Z'))).toEqual({ date: '2027-01-05', time: '00:30' })
  })

  it('publishes on the set date with the first visit after it, and tells the editor', async () => {
    const i = await newIssue()
    const plan = `/editor/issues/${i}/plan`
    const tomorrow = inPakistan(new Date(Date.now() + 86_400_000)).date
    expect(await ed.post(plan, { date: tomorrow, time: '09:00' }, 409)).toContain('no articles yet')
    const s = await ready('Timed')
    await ed.post(`/editor/issues/${i}/publish/articles`, { article: String(s) })
    expect(await ed.post(plan, { date: '2020-01-01', time: '09:00' }, 400)).toContain('has passed')
    expect(await ed.post(plan, { date: '2099-01-01', time: '09:00' }, 400)).toContain('one year')
    expect(await ed.post(plan, { date: 'soon', time: '09:00' }, 400)).toContain('date and a time')
    await author.post(plan, { date: tomorrow, time: '09:00' }, 403)
    expect(await ed.post(plan, { date: tomorrow, time: '09:00' })).toContain('ok=planned')
    expect(await ed.get(`/editor/issues/${i}`)).toContain('goes online by itself')
    expect(await ed.get('/editor/issues')).toContain('Planned for')
    expect(await ed.get('/editor')).not.toContain('issue is waiting to be published')
    await visit()
    await reader.get(`/article/${s}`, 404)
    // Taken back, then set again
    await ed.post(`/editor/issues/${i}/unplan`)
    expect((await issue(i)).publish_at).toBeNull()
    await ed.post(plan, { date: tomorrow, time: '09:00' })
    await env.DB.prepare("UPDATE issues SET publish_at = '2026-01-01T00:00:00.000Z' WHERE id = ?").bind(i).run()
    await Promise.all([visit(), visit()])
    expect(await reader.get(`/article/${s}`)).toContain('Timed')
    expect(await issue(i)).toMatchObject({ publish_at: null, publish_error: '', step: 0 })
    expect(await ed.get(`/editor/submissions/${s}`)).toContain('Published, as planned')
    const mails = async (template: string) => (await env.DB.prepare('SELECT recipient, body FROM outbox WHERE template = ? AND body LIKE ?').bind(template, `%No. ${number} %`).all<{ recipient: string; body: string }>()).results
    expect((await mails('planned')).map((m) => m.recipient)).toEqual(['ed@example.org'])
    expect((await mails('planned'))[0]!.body).toContain('It is published')
    expect((await mails('published')).length).toBe(1)
  })

  it('does not publish what is held back, says why, and does not try for ever', async () => {
    const i = await newIssue()
    const s = await ready('Held back')
    await ed.post(`/editor/issues/${i}/publish/articles`, { article: String(s) })
    await ed.post(`/editor/issues/${i}/plan`, { date: inPakistan(new Date(Date.now() + 86_400_000)).date, time: '09:00' })
    // Taken out after the date was set
    await ed.post(`/editor/submissions/${s}/production`, { issue: '', pages: '', doi: '' })
    await env.DB.prepare("UPDATE issues SET publish_at = '2026-01-01T00:00:00.000Z' WHERE id = ?").bind(i).run()
    await visit(); await visit()
    expect(await issue(i)).toMatchObject({ published_at: null, publish_at: null, publish_error: 'This issue has no scheduled articles.' })
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM outbox WHERE template = 'planned' AND body LIKE '%could not be published%'").first('n')).toBe(1)
    expect(await ed.get('/editor')).toContain('was not published on its date')
    expect(await ed.get(`/editor/issues/${i}`)).toContain('This issue has no scheduled articles.')
    await ed.post(`/editor/issues/${i}/unplan`)
    expect((await issue(i)).publish_error).toBe('')
  })

  it('works in the practice journal too', async () => {
    await ed.post('/editor/practice/open')
    await ed.post('/editor/issues/2/cover', { file: picture(), alt: 'Practice cover' })
    expect(await ed.get('/editor/issues/2')).toContain('alt="Practice cover"')
    await ed.post('/editor/issues/2/plan', { date: inPakistan(new Date(Date.now() + 86_400_000)).date, time: '09:00' })
    await env.PRACTICE!.prepare("UPDATE issues SET publish_at = '2026-01-01T00:00:00.000Z' WHERE id = 2").run()
    await ed.get('/editor')
    await expect.poll(() => env.PRACTICE!.prepare('SELECT published_at FROM issues WHERE id = 2').first('published_at')).toBeTruthy()
    await ed.post('/practice/leave')
  })
})
