import { env } from 'cloudflare:workers'
import { beforeAll, describe, expect, it } from 'vitest'
import { inPakistan } from '../src/lib/text'
import { admin, Client, idIn, lastMail, manuscript, PASSWORD, person, prepare, token } from './helpers'

const day = (n: number) => inPakistan(new Date(Date.now() + n * 86_400_000)).date
const sent = async (to: string, template: string) => (await env.DB.prepare('SELECT COUNT(*) AS n FROM outbox WHERE recipient = ? AND template = ?').bind(to, template).first<number>('n'))!

describe('special issues', () => {
  let chief: Client, ed: Client, author: Client, guest: Client, other: Client
  let special = 0, plain = 0, paper = 0, elsewhere = 0
  const page = () => `/guest/papers/${paper}`
  beforeAll(async () => {
    await prepare()
    chief = await admin()
    ed = await person(chief, 'ed@example.org', { is_editor: '1' })
    author = await person(chief, 'author@example.org')
    await person(chief, 'rev@example.org', { is_reviewer: '1' })
    other = await person(chief, 'other@example.org')
    special = idIn(await ed.post('/editor/issues', { volume: '1', number: '1', year: '2027', title: 'Rivers and kin', description: 'Papers about **rivers**.' }))
    plain = idIn(await ed.post('/editor/issues', { volume: '1', number: '2', year: '2027', title: '', description: '' }))
  })

  it('opens a call for papers until a day, and only for an issue with a title', async () => {
    const reader = new Client()
    expect(await reader.get('/calls')).toContain('no open call')
    expect(await reader.get('/submit', 302)).toBeDefined()
    expect(await author.get('/submit')).not.toContain('name="special"')
    expect(await ed.post(`/editor/issues/${plain}/call`, { until: day(10) }, 400)).toContain('title first')
    expect(await ed.post(`/editor/issues/${special}/call`, { until: day(-1) }, 400)).toContain('has passed')
    await author.post(`/editor/issues/${special}/call`, { until: day(10) }, 403)
    await ed.post(`/editor/issues/${special}/call`, { until: day(0) })
    expect(await reader.get('/calls')).toMatch(/Rivers and kin[\s\S]*<strong>rivers<\/strong>/)
    expect(await reader.get('/')).toContain('Rivers and kin')
    expect(await author.get(`/submit?special=${special}`)).toMatch(new RegExp(`<option value="${special}" selected[^>]*>Rivers and kin`))
  })

  it('adds a guest editor, new to the site, who can undo nothing and open nothing else', async () => {
    const add = `/editor/issues/${special}/guests`
    expect(await ed.post(add, { email: 'guest@example.org' }, 400)).toContain('Given name')
    const back = await ed.post(add, { email: 'guest@example.org', given_name: 'Gul', family_name: 'Guest', affiliation: 'River University' })
    expect(await ed.post(add, { email: 'guest@example.org' }, 409)).toContain('already')
    guest = new Client()
    await guest.post('/reset', { token: await token('guest@example.org'), password: PASSWORD })
    await guest.post('/login', { email: 'guest@example.org', password: PASSWORD })
    expect(await new Client().get('/calls')).toContain('Gul Guest (River University)')
    expect(await guest.get('/dashboard')).toContain('Special issues you edit')
    await guest.get(`/guest/${special}`); await guest.get(`/guest/${plain}`, 404); await other.get(`/guest/${special}`, 404)
    for (const path of ['/editor', '/editor/submissions/1', `/editor/issues/${special}`, `/editor/issues/${special}/preview`]) await guest.get(path, 403)
    // Undo takes the invitation back; a second one stays
    await ed.post(`/editor/undo/${back.match(/undo=([\w-]+)/)![1]}`)
    await guest.get(`/guest/${special}`, 404)
    await ed.post(add, { email: 'guest@example.org' })
    expect((await lastMail('guest@example.org')).body).toContain('"password_link":""')
  })

  it('brings a paper to the guest editors and to the journal, and a closed call takes none', async () => {
    expect(await author.post('/submit', manuscript({ special: String(plain) }), 400)).toContain('takes no more papers')
    paper = idIn(await author.post('/submit', manuscript({ title: 'Boats', special: String(special) })))
    elsewhere = idIn(await author.post('/submit', manuscript({ title: 'Trains' })))
    expect([await sent('guest@example.org', 'new_submission'), await sent('ed@example.org', 'new_submission')]).toEqual([1, 2])
    expect(JSON.parse((await lastMail('guest@example.org')).body).link).toBe(`https://journal.test${page()}`)
    const list = await guest.get(`/guest/${special}`)
    expect(list).toContain('Boats'); expect(list).not.toContain('Trains')
    expect(await guest.get(page())).toContain('Recommend a decision')
    await guest.get(`/guest/papers/${elsewhere}`, 404); await other.get(page(), 404)
    expect(await ed.get(`/editor/submissions/${paper}`)).toMatch(/Sent for[\s\S]*Rivers and kin[\s\S]*Gul Guest/)
    await env.DB.prepare('UPDATE issues SET call_until = ? WHERE id = ?').bind(day(-1), special).run()
    expect(await author.post('/submit', manuscript({ special: String(special) }), 400)).toContain('takes no more papers')
    expect(await new Client().get('/calls')).toContain('no open call')
  })

  it('lets a guest editor open the manuscript and the reviews, and no other file', async () => {
    const file = async (submission: number, kind: string) => (await env.DB.prepare('INSERT INTO files (submission_id, kind, r2_key, name, mime, size, created_at) SELECT submission_id, ?, r2_key, name, mime, size, created_at FROM files WHERE submission_id = ? LIMIT 1 RETURNING id').bind(kind, submission).first<number>('id'))!
    await guest.get(`/files/${await file(paper, 'manuscript')}`); await guest.get(`/files/${await file(paper, 'review')}`)
    for (const kind of ['receipt', 'galley', 'copyedit']) await guest.get(`/files/${await file(paper, kind)}`, 404)
    await guest.get(`/files/${await file(elsewhere, 'manuscript')}`, 404)
  })

  it('invites, reminds and cancels reviewers, without the undo of the office', async () => {
    const rev = (await env.DB.prepare("SELECT id FROM users WHERE email = 'rev@example.org'").first<number>('id'))!
    expect(await guest.post(`${page()}/invite`, { reviewer: String(rev), days: '14' })).toBe(`${page()}?ok=asked`)
    expect(await env.DB.prepare("SELECT undo FROM outbox WHERE recipient = 'rev@example.org' AND template = 'invitation'").first('undo')).toBe('')
    expect(await guest.post(`${page()}/invite`, { email: 'coauthor@example.org', given_name: 'A', family_name: 'B', days: '14' }, 400)).toContain('is an author')
    expect(await ed.post(`/editor/submissions/${paper}/invite`, { email: 'guest@example.org', given_name: 'A', family_name: 'B', days: '14' }, 400)).toContain('guest editor')
    const review = (await env.DB.prepare('SELECT id FROM reviews WHERE submission_id = ?').bind(paper).first<number>('id'))!
    await other.post(`${page()}/reviews/${review}/remind`, {}, 404)
    await guest.post(`/guest/papers/${elsewhere}/reviews/${review}/cancel`, {}, 404)
    await guest.post(`${page()}/reviews/${review}/remind`)
    await guest.post(`${page()}/reviews/${review}/cancel`)
    expect(await sent('rev@example.org', 'review_cancelled')).toBe(1)
  })

  it('sends a recommendation that only an editor of the journal can turn into a decision', async () => {
    expect(await guest.post(`${page()}/advice`, { decision: 'publish', message: 'x' }, 400)).toContain('choose a recommendation')
    await guest.post(`${page()}/advice`, { decision: 'accept', message: 'First words', note: '' })
    await guest.post(`${page()}/advice`, { decision: 'revisions', message: 'Please explain the boats.', note: 'Only for you' })
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM advice').first('n')).toBe(1)
    expect(await env.DB.prepare('SELECT status FROM submissions WHERE id = ?').bind(paper).first('status')).toBe('in_review')
    expect(await sent('ed@example.org', 'advice')).toBe(2)
    await guest.post(`/editor/submissions/${paper}/decide`, { decision: 'accept', message: 'x' }, 403)
    // The author never sees it
    const own = await author.get(`/submissions/${paper}`)
    expect(own).not.toContain('explain the boats'); expect(own).not.toContain('Guest editor recommends')
    expect(await ed.get('/editor')).toContain('guest editor’s recommendation')
    const id = await env.DB.prepare('SELECT id FROM advice').first<number>('id')
    const form = await ed.get(`/editor/submissions/${paper}?do=revisions&advice=${id}`)
    expect(form).toMatch(/<option value="revisions" selected/); expect(form).toMatch(/<textarea[^>]*name="message"[^>]*>Please explain the boats\./)
    await ed.post(`/editor/submissions/${paper}/decide`, { decision: 'accept', message: 'Welcome' })
    expect(await guest.post(`${page()}/advice`, { decision: 'accept', message: 'x' }, 409)).toContain('not open')
    expect(await guest.get(page())).toContain('nothing to do here')
  })

  it('keeps guest editors away from their own papers', async () => {
    await ed.post(`/editor/issues/${special}/call`, { until: day(5) })
    const mine = idIn(await guest.post('/submit', manuscript({ title: 'My own', special: String(special) })))
    const coauthored = idIn(await author.post('/submit', manuscript({ title: 'Ours', special: String(special), author_email: ['author@example.org', 'guest@example.org'] })))
    const before = await sent('guest@example.org', 'new_submission')
    expect(before).toBe(1)
    for (const s of [mine, coauthored]) { await guest.get(`/guest/papers/${s}`, 403); await guest.post(`/guest/papers/${s}/advice`, { decision: 'accept', message: 'x' }, 403) }
    expect(await guest.get(`/guest/${special}`)).toContain('You are an author')
  })

  it('names guest editors on the published issue, and moves papers between issues in their details', async () => {
    expect(await ed.get(`/editor/issues/${special}/preview`)).toContain('Guest editor:')
    const people = { author_orcid: '', author_affiliation: '', author_country: '', author_given: 'Sana', author_family: 'Author', author_email: 'author@example.org' }
    const { file: _f, original: _o, agreed: _a, note: _n, ...details } = manuscript({ title: 'Trains', ...people })
    expect(await ed.get(`/editor/submissions/${elsewhere}/edit`)).toContain('name="special"')
    await ed.post(`/editor/submissions/${elsewhere}/edit`, { ...details, special: String(special) })
    await guest.get(`/guest/papers/${elsewhere}`)
    await ed.post(`/editor/submissions/${elsewhere}/edit`, { ...details, special: '' })
    await guest.get(`/guest/papers/${elsewhere}`, 404)
    expect(await ed.post(`/editor/issues/${special}/delete`, {}, 409)).toContain('were sent for this special issue')
  })

  it('takes a guest editor off, and brings guests back with an issue from the trash', async () => {
    const id = (await env.DB.prepare("SELECT id FROM users WHERE email = 'guest@example.org'").first<number>('id'))!
    await ed.post(`/editor/issues/${special}/guests/${id}/remove`)
    await guest.get(page(), 404)
    await ed.post(`/editor/issues/${plain}/guests`, { email: 'guest@example.org' })
    await ed.post(`/editor/issues/${plain}/delete`)
    await guest.get(`/guest/${plain}`, 404)
    await ed.post(`/editor/trash/${await env.DB.prepare("SELECT id FROM trash WHERE kind = 'issue'").first('id')}/restore`)
    await guest.get(`/guest/${plain}`)
  })
})
