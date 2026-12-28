import { env } from 'cloudflare:workers'
import { beforeAll, describe, expect, it } from 'vitest'
import { helpFor, HELP } from '../src/lib/help'
import { UR } from '../src/lib/ur'
import { LATEST } from '../src/lib/version'
import { purge } from '../src/lib/trash'
import { sendDigests } from '../src/lib/digest'
import { fillPractice } from '../src/lib/practice'
import { admin, Client, idIn, manuscript, pdf, person, prepare, produce } from './helpers'

const undoOf = (path: string) => /undo=([0-9a-f-]{36})/.exec(path)![1]!
const rowOf = (table: string, id: number | string) => env.DB.prepare(`SELECT * FROM ${table} WHERE id = ?`).bind(id).first<Record<string, unknown>>()
const queued = async (template: string) => (await env.DB.prepare('SELECT * FROM outbox WHERE template = ? ORDER BY id').bind(template).all<{ id: number; recipient: string; undo: string; digest: string; next_at: string; sent_at: string | null; body: string }>()).results

describe('everyday work', () => {
  let chief: Client, ed: Client, author: Client, reviewer: Client
  let sub: number
  const userId = async (email: string) => String(await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first('id'))
  beforeAll(async () => {
    await prepare()
    chief = await admin()
    ed = await person(chief, 'ed@example.org', { is_editor: '1' })
    author = await person(chief, 'author@example.org')
    reviewer = await person(chief, 'reviewer@example.org', { is_reviewer: '1' })
    sub = idIn(await author.post('/submit', manuscript()))
  })

  describe('simple and advanced', () => {
    it('shows fewer tabs in simple mode, while every screen still opens', async () => {
      const simple = await chief.get('/editor')
      expect(simple).not.toMatch(/class="tabs"[^]*href="\/editor\/plugins"[^]*<\/nav>/)
      expect(await chief.get('/editor/plugins')).toMatch(/href="\/editor\/plugins" aria-current="page"/)
      expect(await chief.post('/editor/mode', { mode: 'advanced' })).toBe('/editor')
      const advanced = await chief.get('/editor')
      for (const tab of ['letters', 'indexing', 'emails', 'plugins', 'settings']) expect(advanced).toContain(`href="/editor/${tab}"`)
      await chief.post('/editor/mode', { mode: 'simple' })
      await author.post('/editor/mode', { mode: 'advanced' }, 403)
    })
  })

  describe('undo', () => {
    it('takes back an invitation, with its email', async () => {
      const to = await ed.post(`/editor/submissions/${sub}/invite`, { reviewer: await userId('reviewer@example.org'), days: '20' })
      expect(await ed.get(to)).toMatch(/action="\/editor\/undo\/[^]*Undo<\/button>/)
      const held = (await queued('invitation'))[0]
      expect(held?.next_at! > new Date(Date.now() + 9 * 60_000).toISOString()).toBe(true)
      await chief.post(`/editor/undo/${undoOf(to)}`, {}, 409)
      expect(await ed.post(`/editor/undo/${undoOf(to)}`)).toBe(`/editor/submissions/${sub}?ok=undone`)
      expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM reviews').first('n')).toBe(0)
      expect(await queued('invitation')).toEqual([])
      expect(await ed.post(`/editor/undo/${undoOf(to)}`, {}, 409)).toMatch(/undone already/)
    })
    it('takes back a decision, and brings its text back as a draft', async () => {
      await ed.post(`/editor/submissions/${sub}/invite`, { reviewer: await userId('reviewer@example.org'), days: '20' })
      const to = await ed.post(`/editor/submissions/${sub}/decide`, { decision: 'accept', message: 'Welcome to the journal' })
      expect(await rowOf('submissions', sub)).toMatchObject({ status: 'accepted', stage: 'copyediting' })
      await ed.post(`/editor/undo/${undoOf(to)}`)
      expect(await rowOf('submissions', sub)).toMatchObject({ status: 'in_review', stage: '' })
      expect(await env.DB.prepare('SELECT status FROM reviews').first('status')).toBe('invited')
      expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM decisions').first('n')).toBe(0)
      expect([...await queued('decision'), ...await queued('review_closed')]).toEqual([])
      const page = await ed.get(`/editor/submissions/${sub}`)
      expect(page).toContain('Welcome to the journal')
      expect(page).toContain('Undone: Decision')
      expect(await author.get(`/submissions/${sub}`)).not.toContain('Welcome to the journal')
    })
    it('refuses once the email has left, or someone changed it again', async () => {
      const late = await ed.post(`/editor/submissions/${sub}/decide`, { decision: 'revisions', message: 'Please revise' })
      await env.DB.prepare("UPDATE outbox SET sent_at = 'x' WHERE undo = ? AND template IN ('revisions', 'accepted', 'declined', 'desk_declined')").bind(undoOf(late)).run()
      expect(await ed.post(`/editor/undo/${undoOf(late)}`, {}, 409)).toMatch(/has been sent/)
      expect(await rowOf('submissions', sub)).toMatchObject({ status: 'revisions' })
      // What was not sent yet is released again
      expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM outbox WHERE next_at = '9999'").first('n'))).toBe(0)
      const first = await chief.post('/editor/pages/about', { title: 'About one', body: 'One', published: '1' })
      await chief.post('/editor/pages/about', { title: 'About two', body: 'Two', published: '1' })
      expect(await chief.post(`/editor/undo/${undoOf(first)}`, {}, 409)).toMatch(/changed again/)
      expect(await chief.get('/p/about')).toContain('Two')
    })
    it('takes back pages, settings and the board', async () => {
      const before = await env.DB.prepare("SELECT value FROM settings WHERE key = 'name'").first('value')
      const fields: Record<string, string> = {}
      for (const s of (await env.DB.prepare('SELECT key, value FROM settings').all<{ key: string; value: string }>()).results) if (s.value) fields[s.key] = s.value
      const to = await chief.post('/editor/settings', { ...fields, contact_email: 'office@example.org', name: 'A wrong name' })
      expect(await env.DB.prepare("SELECT value FROM settings WHERE key = 'name'").first('value')).toBe('A wrong name')
      await chief.post(`/editor/undo/${undoOf(to)}`)
      expect(await env.DB.prepare("SELECT value FROM settings WHERE key = 'name'").first('value')).toBe(before)
      await chief.post('/editor/board', { board: 'Ann One | Editor' })
      const wrong = await chief.post('/editor/board', { board: 'Bob Two | Editor' })
      await chief.post(`/editor/undo/${undoOf(wrong)}`)
      expect((await env.DB.prepare('SELECT name FROM board').all()).results).toEqual([{ name: 'Ann One' }])
    })
  })

  describe('trash', () => {
    it('keeps an announcement for restoring', async () => {
      await ed.post('/editor/announcements/new', { title: 'Call for papers', body: 'Send yours' })
      const n = await env.DB.prepare('SELECT id FROM announcements').first<number>('id')
      await ed.post(`/editor/announcements/${n}/delete`)
      await new Client().get(`/announcements/${n}`, 404)
      expect(await ed.get('/editor/trash')).toContain('Call for papers')
      const item = await env.DB.prepare("SELECT id FROM trash WHERE kind = 'announcement'").first('id')
      await ed.post(`/editor/trash/${item}/delete`, {}, 403)
      expect(await ed.post(`/editor/trash/${item}/restore`)).toBe(`/editor/announcements/${n}?ok=restored`)
      expect(await new Client().get(`/announcements/${n}`)).toContain('Call for papers')
    })
    it('restores a whole submission, and deletes it for good with its file', async () => {
      const id = idIn(await author.post('/submit', manuscript({ title: 'Sent by mistake' })))
      await ed.post(`/editor/submissions/${id}/delete`, {}, 403)
      await chief.post(`/editor/submissions/${sub}/delete`, {}, 409)
      const key = await env.DB.prepare('SELECT r2_key FROM files WHERE submission_id = ?').bind(id).first<string>('r2_key')
      await chief.post(`/editor/submissions/${id}/delete`)
      await author.get(`/submissions/${id}`, 404)
      expect(await ed.get('/editor/trash')).not.toContain('Sent by mistake')
      const item = await env.DB.prepare("SELECT id FROM trash WHERE kind = 'submission'").first<number>('id')
      await ed.post(`/editor/trash/${item}/restore`, {}, 404)
      // Its number stays free for it
      const other = idIn(await author.post('/submit', manuscript({ title: 'Another one' })))
      expect(other).toBeGreaterThan(id)
      await chief.post(`/editor/trash/${item}/restore`)
      expect(await author.get(`/submissions/${id}`)).toContain('Coauthor')
      expect(await env.FILES.get(key!)).not.toBeNull()
      await chief.post(`/editor/submissions/${id}/delete`)
      await env.DB.prepare("UPDATE trash SET deleted_at = '2020-01-01T00:00:00.000Z'").run()
      await purge(env)
      expect(await env.FILES.get(key!)).toBeNull()
      expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM trash').first('n')).toBe(0)
    })
  })

  describe('the board', () => {
    let id: number
    const move = (to: string, from: string, status = 303, by = ed) => by.post(`/editor/stages/${id}`, { to, from }, status)
    it('opens the form a move needs, and refuses moves that skip a rule', async () => {
      id = idIn(await author.post('/submit', manuscript({ title: 'Moved around' })))
      expect(await ed.get('/editor/stages')).toMatch(/draggable="true"[^]*Moved around/)
      expect(await move('In review', 'submitted ')).toBe(`/editor/submissions/${id}?do=invite`)
      expect(await move('Copyediting', 'submitted ')).toBe(`/editor/submissions/${id}?do=accept`)
      expect(await ed.get(`/editor/submissions/${id}?do=accept`)).toMatch(/data-go[^]*value="accept" selected/)
      for (const to of ['Ready', 'Scheduled', 'Typesetting', 'Nowhere']) expect(await move(to, 'submitted ', 409)).toMatch(/cannot move there/)
      expect(await rowOf('submissions', id)).toMatchObject({ status: 'submitted' })
      await move('In review', 'submitted ', 403, author)
    })
    it('moves between production columns at once, with undo', async () => {
      await ed.post(`/editor/submissions/${id}/decide`, { decision: 'accept', message: 'Yes' })
      const to = await move('Typesetting', 'accepted copyediting')
      expect(await rowOf('submissions', id)).toMatchObject({ stage: 'typesetting' })
      expect(await move('Ready', 'accepted copyediting', 409)).toMatch(/changed since/)
      await ed.post(`/editor/undo/${undoOf(to)}`)
      expect(await rowOf('submissions', id)).toMatchObject({ stage: 'copyediting' })
    })
  })

  describe('publishing in steps', () => {
    it('saves each step, checks the articles, shows a preview and then publishes', async () => {
      const id = idIn(await author.post('/submit', manuscript({ title: 'The published one' })))
      await ed.post(`/editor/submissions/${id}/decide`, { decision: 'accept', message: 'Yes' })
      const issue = idIn(await ed.post('/editor/issues', { volume: '1', number: '1', year: '2026' }))
      const guide = `/editor/issues/${issue}/publish`
      expect(await ed.get(guide)).toContain('Step 1 of 4: Details')
      expect(await ed.post(`${guide}/details`, { volume: '1', number: '1', year: '2026', title: 'First issue' })).toBe(`${guide}?step=2`)
      expect(await ed.get(guide)).toMatch(/Step 2 of 4[^]*Not ready yet[^]*Fix this/)
      expect(await ed.post(`${guide}/articles`, { article: String(id) }, 409)).toMatch(/not approved the proof/)
      await produce(ed, author, id)
      const to = await ed.post(`${guide}/articles`, { article: String(id), [`pages-${id}`]: '1 - 9' })
      expect(await rowOf('submissions', id)).toMatchObject({ status: 'scheduled', issue_id: issue, pages: '1-9' })
      await ed.post(`/editor/undo/${undoOf(to)}`)
      expect(await rowOf('submissions', id)).toMatchObject({ status: 'accepted', issue_id: null })
      await ed.post(`${guide}/articles`, { article: String(id), [`pages-${id}`]: '1-9' })
      // Stopping here and coming back opens the same step
      expect(await ed.get('/editor/issues')).toContain('Go on with step 3 of 4')
      expect(await ed.get(`/editor/issues/${issue}/preview`)).toContain('The published one')
      expect(await ed.get(`/editor/submissions/${id}/preview`)).toMatch(/Preview[^]*The published one/)
      expect((await ed.fetch(`/editor/submissions/${id}/preview/pdf`)).status).toBe(200)
      const reader = new Client()
      await reader.get(`/article/${id}`, 404)
      await reader.get(`/issues/${issue}`, 404)
      await author.get(`/editor/submissions/${id}/preview`, 403)
      await ed.post(`${guide}/checked`)
      expect(await ed.get(guide)).toContain('Publish this issue now</button>')
      await ed.post(guide)
      expect(await reader.get(`/article/${id}`)).toContain('The published one')
      expect(await ed.post(`${guide}/details`, { volume: '1', number: '1', year: '2026' }, 409)).toMatch(/already published/)
    })
  })

  it('previews texts and the decision email without saving', async () => {
    expect(await ed.post('/editor/preview', { title: 'Draft page', body: 'Some words' }, 200)).toContain('Some words')
    const before = (await queued('decision')).length
    const r = await ed.fetch(`/editor/submissions/${sub}/decide/preview`, { method: 'POST', body: new URLSearchParams({ decision: 'accept', message: 'Dear <b>you</b>' }), headers: { origin: 'https://journal.test' } })
    expect(await r.text()).toContain('Dear &#60;b&#62;you&#60;/b&#62;')
    expect((await queued('decision')).length).toBe(before)
  })

  describe('search', () => {
    it('finds submissions, people, issues and settings, by role', async () => {
      expect(await ed.get('/editor/search?q=kinship')).toContain(`/editor/submissions/${sub}`)
      expect(await ed.get(`/editor/search?q=${sub}`)).toContain(`/editor/submissions/${sub}`)
      expect(await ed.get('/editor/search?q=coauthor@example.org')).toContain(`/editor/submissions/${sub}`)
      expect(await ed.get('/editor/search?q=First+issue')).toMatch(/Vol\. 1/)
      expect(await chief.get('/editor/search?q=reviewer@example.org')).toMatch(/\/editor\/users\/\d+/)
      expect(await chief.get('/editor/search?q=issn')).toContain('/editor/settings#f-issn')
      const none = await ed.get('/editor/search?q=issn')
      expect(none).not.toContain('/editor/settings')
      expect(await ed.get('/editor/search?q=reviewer@example.org')).not.toMatch(/\/editor\/users\/\d+/)
      expect(await ed.get('/editor/search?q=zz%25_')).toContain('Nothing was found')
      await author.get('/editor/search?q=x', 403)
    })
    it('does not lead editors into their own papers', async () => {
      const both = await person(chief, 'coauthor@example.org', { is_editor: '1' })
      const page = await both.get('/editor/search?q=Kinship')
      expect(page).toContain('You are an author')
      expect(page).not.toContain(`href="/editor/submissions/${sub}"`)
    })
  })

  it('collects news for editors in one email, and nothing else', async () => {
    await env.DB.prepare('DELETE FROM outbox').run()
    // One account sends at most five a day
    await env.DB.prepare("UPDATE submissions SET submitted_at = '2026-01-01T00:00:00.000Z'").run()
    await ed.post('/profile', { given_name: 'Test', family_name: 'ed', digest: 'daily' })
    await author.post('/submit', manuscript({ title: 'News one' }))
    await author.post('/submit', manuscript({ title: 'News two' }))
    expect((await queued('new_submission')).filter((m) => m.recipient === 'ed@example.org').map((m) => m.digest)).toEqual(['daily', 'daily'])
    expect((await queued('new_submission')).filter((m) => m.recipient === 'admin@example.org').map((m) => m.digest)).toEqual(['', ''])
    await env.DB.batch(await sendDigests(env.DB, 'https://journal.test'))
    const one = await queued('digest')
    expect(one).toHaveLength(1)
    expect(one[0]!.body).toMatch(/News one[^]*News two/)
    expect(await sendDigests(env.DB, 'https://journal.test')).toEqual([])
    await author.post('/submit', manuscript({ title: 'News three' }))
    await ed.post('/profile', { given_name: 'Test', family_name: 'ed', digest: '' })
    expect((await queued('new_submission')).filter((m) => m.digest && !m.sent_at)).toEqual([])
  })

  it('leads through the setup and says whether updates are complete', async () => {
    const page = await chief.get('/editor/health/guide')
    expect(page).toMatch(/of \d+ needed steps are done/)
    expect(page).toContain('Do this later, next step')
    const health = await chief.get('/editor/health')
    for (const x of ['Updates', 'Backup', 'Security', 'Indexing', 'Fix this']) expect(health).toContain(x)
    await ed.get('/editor/health/guide', 403)
    const newest = Object.keys(import.meta.glob('../migrations/*.sql')).sort().at(-1)!.split('/').at(-1)
    expect(LATEST).toBe(newest)
  })

  describe('practice journal', () => {
    it('is a full journal that never touches the real one', async () => {
      const count = async () => (await env.DB.prepare('SELECT (SELECT COUNT(*) FROM submissions) || (SELECT COUNT(*) FROM outbox) || (SELECT COUNT(*) FROM users) AS n').first('n'))
      const before = await count()
      await author.post('/editor/practice/open', {}, 403)
      expect(await ed.post('/editor/practice/open')).toBe('/editor')
      const home = await ed.get('/editor')
      expect(home).toMatch(/Practice journal: nothing here is real[^]*Ritual kinship/)
      expect(home).not.toContain('Kinship and labour in Skardu')
      await ed.post('/editor/submissions/5/decide', { decision: 'accept', message: 'Practice yes' })
      expect(await ed.get('/practice/mail')).toContain('Practice yes')
      await ed.post('/editor/issues/2/publish')
      expect(await ed.get('/issues/2')).toContain('Tea stalls as public rooms')
      const file = await ed.fetch('/article/1/pdf')
      expect(file.status).toBe(200)
      expect(file.headers.get('cache-control')).toBe('private, no-store')
      for (const role of ['author', 'reviewer', 'copyeditor']) { await ed.post('/practice/as', { role }); await ed.get('/editor', 403); await ed.get('/dashboard') }
      await ed.post('/practice/as', { role: 'author' })
      await ed.post('/submit', manuscript({ title: 'Practice submission', file: pdf() }))
      expect(await ed.post('/profile/password', { current: 'x', password: 'y' }, 409)).toMatch(/practice/)
      expect(await count()).toBe(before)
      await ed.post('/practice/leave')
      expect(await ed.get('/editor')).toContain('Kinship and labour in Skardu')
    })
    it('opens for editors only, whatever the cookie says', async () => {
      for (const c of [new Client(), author, reviewer]) {
        const r = await c.fetch('/', { headers: { cookie: `${c.cookie}; practice=editor` } })
        expect(await r.text()).not.toContain('Practice journal: nothing here is real')
      }
    })
    it('starts again with the samples', async () => {
      await fillPractice(env)
      expect(await env.PRACTICE!.prepare('SELECT COUNT(*) AS n FROM submissions').first('n')).toBe(11)
      expect(await env.PRACTICE!.prepare("SELECT COUNT(*) AS n FROM users WHERE email NOT LIKE '%@practice.invalid'").first('n')).toBe(0)
    })
    it('has every screen working on the samples', async () => {
      await ed.post('/editor/practice/open')
      for (const path of ['/editor/stages', '/editor/issues', '/editor/issues/2/publish', '/editor/issues/2/preview', '/editor/health', '/editor/users', '/editor/settings', '/editor/trash', '/editor/plugins', ...Array.from({ length: 11 }, (_, i) => `/editor/submissions/${i + 1}`)]) await ed.get(path)
      await ed.post('/practice/leave')
    })
  })

  it('has help on every screen, in Urdu for authors, reviewers and copyeditors', async () => {
    const screens = ['/editor', '/editor/stages', '/editor/issues', '/editor/issues/1', '/editor/content', '/editor/pages/about', '/editor/announcements/new', '/editor/letters', '/editor/letters/new', '/editor/indexing', '/editor/users', '/editor/users/2', '/editor/emails', '/editor/emails/revisions', '/editor/plugins', '/editor/settings', '/editor/health', '/editor/health/guide', '/editor/trash', '/editor/search', '/editor/practice', `/editor/submissions/${sub}`, `/editor/submissions/${sub}/edit`, '/profile', '/profile/two-step', '/dashboard']
    for (const path of screens) expect(await chief.get(path), path).toContain('Help with this page')
    expect(helpFor('/reviews/1') && helpFor('/production/1') && helpFor('/submit') && helpFor('/submissions/1')).toBeTruthy()
    const own = HELP.filter(([p]) => !/^\^\\\/(editor|guest|publisher)/.test(p.source)).flatMap(([, lines]) => lines)
    expect(own.filter((x) => !(x in UR))).toEqual([])
    expect(await author.get('/submit?lang=ur')).toContain('اس صفحے کے بارے میں مدد')
  })

  it('goes on with an unfinished submission from the dashboard', async () => {
    await author.post('/drafts/submit', { title: 'Half written', step: '2' }, 204)
    expect(await author.get('/dashboard')).toMatch(/Unfinished submission|نامکمل مسودہ/)
    expect(await author.get('/submit')).toMatch(/name="step" value="2"/)
  })
})
