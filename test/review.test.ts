import { env } from 'cloudflare:workers'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
// @ts-expect-error a script for browsers, without types
import { joined, parse } from '../public/autofill.js'
import { describe as say } from '../src/lib/audit'
import { jats } from '../src/lib/exports'
import { ror } from '../src/lib/ror'
import { depositXml } from '../src/plugins/crossref'
import { credit } from '../src/plugins/orcid'
import { articles } from '../src/lib/db'
import { admin, Client, idIn, lastMail, manuscript, pdf, person, prepare, produce } from './helpers'

const user = async (email: string) => String(await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first('id'))
const review = async (email: string) => (await env.DB.prepare('SELECT r.id FROM reviews r JOIN users u ON u.id = r.reviewer_id WHERE u.email = ? ORDER BY r.id DESC').bind(email).first<number>('id'))!
let chief: Client, author: Client, rana: Client, tom: Client
const invite = (sub: number, email: string, more = {}, status = 303) => user(email).then((reviewer) => chief.post(`/editor/submissions/${sub}/invite`, { reviewer, days: '14', ...more }, status))

beforeAll(async () => {
  await prepare()
  chief = await admin()
  ;[author, rana, tom] = [await person(chief, 'author@example.org'), await person(chief, 'rana@example.org', { is_reviewer: '1' }), await person(chief, 'tom@example.org', { is_reviewer: '1' })]
  const profile = { given_name: 'Rana', family_name: 'Reviewer', reviewer: '1' }
  await rana.post('/profile', { ...profile, affiliation: 'Department of History, Sample College', interests: 'kinship, labour migration' })
  await tom.post('/profile', { ...profile, given_name: 'Tom', family_name: 'Tester', affiliation: 'Faculty of Arts, Example University' })
})
afterEach(() => { vi.unstubAllGlobals() })

describe('reading a manuscript', () => {
  it('finds the details in a Word document', () => {
    const p = (t: string, more = {}) => ({ t, ...more })
    expect(parse([p('Original Article'), p('Kinship and labour in Skardu', { s: 16 }), p('Abstract', { heading: true }), p('This paper follows twelve households.'), p('Funding for them came late.'), p('Keywords: kinship; labour, Skardu.'), p('1. Introduction'), p('Data availability is a problem in the field.'), p('Conflict of interest', { heading: true }), p('The authors declare none.'), p('Funding: No funding was received.'), p('Use of AI tools'), p('None.'), p('References'), p('Ahmed, A. (2020). One.'), p('Baig, B. (2021). Two.')])).toEqual({
      language: 'en', title: 'Kinship and labour in Skardu', abstract: 'This paper follows twelve households.\n\nFunding for them came late.', keywords: 'kinship; labour; Skardu', conflicts: 'The authors declare none.', funding: 'No funding was received.', ai_use: 'None.', refs: 'Ahmed, A. (2020). One.\nBaig, B. (2021). Two.' })
    expect(parse([p('A letter without any headings at all')])).toEqual({ language: 'en' })
    const ur = parse([p('خاندان اور محنت کا مطالعہ'), p('خلاصہ'), p('یہ مقالہ بارہ گھرانوں کا مطالعہ ہے۔'), p('Abstract'), p('Twelve households.'), p('کلیدی الفاظ: خاندان، محنت'), p('تعارف'), p('متن یہاں سے شروع ہوتا ہے اور کافی طویل ہے۔')])
    expect(ur).toMatchObject({ language: 'ur', title: 'خاندان اور محنت کا مطالعہ', abstract: 'یہ مقالہ بارہ گھرانوں کا مطالعہ ہے۔', abstract_alt: 'Twelve households.', keywords: 'خاندان; محنت' })
  })
  it('joins the lines of a PDF', () => {
    const line = (t: string, y: number, x = 50, s = 11) => ({ t, y, x, s, n: 1 })
    expect(parse(joined([line('Kinship and labour in', 800, 50, 18), line('a mountain town', 780, 50, 18), line('Abstract', 750), line('This paper follows house-', 736), line('holds over a year.', 722), line('Keywords: kinship, labour', 700), line('Introduction', 680), line('Text.', 666), line('References', 640), line('Ahmed, A. (2020). A long title', 626), line('that goes on. Press.', 612, 80), line('Baig, B. (2021). Two. Press.', 598)])))
      .toEqual({ language: 'en', title: 'Kinship and labour in a mountain town', abstract: 'This paper follows households over a year.', keywords: 'kinship; labour', refs: 'Ahmed, A. (2020). A long title that goes on. Press.\nBaig, B. (2021). Two. Press.' })
  })
})

describe('affiliations', () => {
  it('checks ROR numbers', () => {
    for (const id of ['https://ror.org/03yrm5c26', 'ror.org/042nb2s44', '05dxps055', '013meh722', '052gg0110', '']) expect(ror(id)).toBe(id.split('/').pop())
    for (const id of ['03yrm5c27', '3yrm5c26', '03yrm5l26', 'x']) expect(() => ror(id)).toThrow(/ROR/)
  })
  it('asks the registry for signed-in people only', async () => {
    const asked: string[] = []
    vi.stubGlobal('fetch', async (url: string) => { asked.push(String(url)); return Response.json({ items: [{ id: 'https://ror.org/03yrm5c26', names: [{ value: 'CDL', types: ['acronym'] }, { value: 'Example University', types: ['ror_display', 'label'] }], locations: [{ geonames_details: { name: 'Quetta', country_code: 'PK' } }] }] }) })
    await new Client().get('/ror?q=example', 302)
    await author.get('/ror?q=ex', 400)
    expect(JSON.parse(await author.get('/ror?q=Example%20University'))).toEqual([{ id: '03yrm5c26', name: 'Example University', country: 'PK', town: 'Quetta' }])
    expect(asked).toEqual(['https://api.ror.org/v2/organizations?query=Example+University'])
    vi.stubGlobal('fetch', async () => new Response('', { status: 500 }))
    expect(await author.get('/ror?q=example', 503)).toContain('did not answer')
  })
})

describe('kinds of review, the review form and conflicts', () => {
  let sub: number
  it('warns of conflicts and asks before an invitation in spite of one', async () => {
    expect(await author.post('/submit', manuscript({ author_ror: ['nonsense', ''] }), 400)).toMatch(/ROR/)
    sub = idIn(await author.post('/submit', manuscript({ author_ror: ['03yrm5c26', ''] })))
    const page = await chief.get(`/editor/submissions/${sub}`)
    expect(page).toMatch(/Reviewer, Rana[^<]*fits the subject/)
    expect(page).toMatch(/Tester, Tom[^<]*possible conflict/)
    expect(page.indexOf('Reviewer, Rana')).toBeLessThan(page.indexOf('Tester, Tom'))
    expect(await invite(sub, 'tom@example.org', {}, 409)).toMatch(/same institution/)
    // Lists stay blind to the editor's own papers
    await rana.get('/editor/reviewers', 403)
  })
  it('keeps the kind of review once somebody was asked', async () => {
    const change = (type: string, status = 303) => chief.post(`/editor/submissions/${sub}/review-type`, { review_type: type }, status)
    await change('secret', 400)
    await author.post(`/editor/submissions/${sub}/review-type`, { review_type: 'open' }, 403)
    await change('open')
    await chief.post('/editor/review-form/new', { label: 'Is the method sound?', kind: 'scale', position: '1', required: '1', for_author: '1' })
    await chief.post('/editor/review-form/new', { label: 'Would you review it again?', kind: 'yesno', position: '2', required: '1' })
    await chief.post('/editor/review-form/new', { label: 'x', kind: 'choice', choices: 'one', position: '2' }, 400)
    await invite(sub, 'rana@example.org')
    await change('double', 409)
    expect(JSON.parse((await lastMail('rana@example.org')).body).review_policy).toContain('they will see your name')
  })
  it('shows names and answers as the kind of review allows', async () => {
    const r = await review('rana@example.org')
    const before = await rana.get(`/reviews/${r}`)
    expect(before).toContain('Sana Author')
    expect(before).not.toContain('Hidden Grant')
    await rana.post(`/reviews/${r}/reply`, { reply: 'accept' })
    expect(await rana.get(`/reviews/${r}`)).toContain('Is the method sound?')
    const [q1, q2] = (await env.DB.prepare('SELECT id FROM review_questions ORDER BY position').all<{ id: number }>()).results.map((x) => x.id)
    const send = { recommendation: 'minor', comments_author: 'Clear.' }
    expect(await rana.post(`/reviews/${r}/complete`, { ...send, [`q${q1}`]: '4' }, 400)).toMatch(/Would you review/)
    await rana.post(`/reviews/${r}/complete`, { ...send, [`q${q1}`]: '6', [`q${q2}`]: 'Yes' }, 400)
    await rana.post(`/reviews/${r}/complete`, { ...send, [`q${q1}`]: '4', [`q${q2}`]: 'No' })
    // Later changes to the form leave a finished review alone
    await chief.post(`/editor/review-form/${q1}/delete`)
    expect(await author.get(`/submissions/${sub}`)).not.toContain('Rana')
    await chief.post(`/editor/submissions/${sub}/decide`, { decision: 'accept', message: 'Yes.' })
    const page = await author.get(`/submissions/${sub}`)
    for (const x of ['Rana Reviewer', 'Is the method sound?', '4 / 5']) expect(page).toContain(x)
    expect(page).not.toContain('Would you review')
    const letter = JSON.parse((await lastMail('author@example.org')).body).reviews
    expect(letter).toBe('Reviewer 1, Rana Reviewer:\nIs the method sound?\n4 / 5\n\nClear.')
    expect(await chief.get(`/editor/submissions/${sub}`)).toContain('Would you review it again?')
    await env.DB.prepare('DELETE FROM review_questions').run()
  })
  it('hides reviewers in the other two kinds, and authors only in the double one', async () => {
    for (const type of ['single', 'double']) {
      const n = idIn(await author.post('/submit', manuscript({ title: `Paper with ${type} review` })))
      await chief.post(`/editor/submissions/${n}/review-type`, { review_type: type })
      await invite(n, 'rana@example.org')
      const r = await review('rana@example.org')
      expect((await rana.get(`/reviews/${r}`)).includes('Sana Author')).toBe(type === 'single')
      await rana.post(`/reviews/${r}/reply`, { reply: 'accept' })
      await rana.post(`/reviews/${r}/complete`, { recommendation: 'reject', comments_author: 'Not yet.' })
      await chief.post(`/editor/submissions/${n}/decide`, { decision: 'decline', message: 'No.' })
      expect(await author.get(`/submissions/${n}`)).not.toContain('Rana')
      const m = JSON.parse((await lastMail('author@example.org')).body)
      expect([m.reviews, m.review_type]).toEqual(['Reviewer 1:\nNot yet.', `${type}-anonymized`])
    }
  })
  it('follows the journal’s setting for new submissions', async () => {
    await env.DB.prepare("UPDATE settings SET value = 'single' WHERE key = 'review_type'").run()
    expect(await author.get('/submit')).toContain('Single-anonymous')
    const n = idIn(await author.post('/submit', manuscript({ title: 'Another' })))
    expect(await env.DB.prepare('SELECT review_type FROM submissions WHERE id = ?').bind(n).first('review_type')).toBe('single')
    await env.DB.prepare("UPDATE settings SET value = 'double' WHERE key = 'review_type'").run()
    // A reason for declining is remembered for this paper
    await invite(n, 'tom@example.org', { despite: '1' })
    await tom.post(`/reviews/${await review('tom@example.org')}/reply`, { reply: 'decline', reason: 'conflict' })
    expect(await chief.get(`/editor/submissions/${n}`)).toContain('a conflict of interest')
  })
  it('counts how reviewers answer', async () => {
    const page = await chief.get('/editor/reviewers?q=rana')
    expect(page).toContain('1 person')
    expect(page).toMatch(/kinship, labour migration<\/td><td class="num">0<\/td><td class="num">3<\/td><td class="num">100%<\/td><td class="num">100%/)
    expect(await chief.get('/editor/reviewers?q=tom')).toMatch(/<td class="num">100%<\/td><td class="num">0%/)
  })
  it('publishes the ROR number with the article', async () => {
    const s = { name: 'J', acronym: 'J', publisher: 'P', site_url: 'https://journal.test' }
    const issue = idIn(await chief.post('/editor/issues', { volume: '1', number: '1', year: '2026' }))
    await produce(chief, author, sub)
    await chief.post(`/editor/submissions/${sub}/production`, { issue: String(issue), pages: '1-9', doi: '10.12345/x.1', file: pdf() })
    await chief.post(`/editor/issues/${issue}/publish`)
    const [a] = await articles(env.DB, 's.id = ?', [sub])
    expect(jats(a!, s, [], 'https://journal.test')).toContain('<institution-wrap><institution>Example University</institution><institution-id institution-id-type="ROR">https://ror.org/03yrm5c26</institution-id></institution-wrap>')
    expect(depositXml(a!, s, 1)).toContain('<institution_id type="ror">https://ror.org/03yrm5c26</institution_id>')
    expect(await new Client().get(`/article/${sub}`)).toContain('https://ror.org/03yrm5c26')
  })
})

describe('credit in ORCID', () => {
  it('sends the journal and the year, and never the paper', async () => {
    const r = await env.DB.prepare("SELECT r.id FROM reviews r WHERE status = 'completed' ORDER BY id LIMIT 1").first<number>('id')
    await rana.get(`/orcid/add/${r}`, 404)
    await chief.post('/editor/plugins/orcid', { on: '1', orcid_ror: '03yrm5c26', orcid_city: 'Islamabad' })
    // Without membership nothing is offered
    expect(await rana.get(`/reviews/${r}`)).not.toContain('Add to my ORCID')
    const e = env as { ORCID_CLIENT_ID?: string; ORCID_CLIENT_SECRET?: string }
    e.ORCID_CLIENT_ID = 'app'; e.ORCID_CLIENT_SECRET = 'hidden'
    await env.DB.prepare("UPDATE settings SET value = '2049-3630' WHERE key = 'issn_online'").run()
    expect(await rana.get(`/reviews/${r}`)).toContain('Add to my ORCID')
    await tom.get(`/orcid/add/${r}`, 409)
    const to = new URL((await rana.fetch(`/orcid/add/${r}`)).headers.get('location')!)
    expect([to.origin, to.searchParams.get('scope')]).toEqual(['https://orcid.org', '/activities/update'])
    const back = `/orcid/return?code=abc&state=${to.searchParams.get('state')}`
    await rana.get('/orcid/return?code=abc&state=1.wrong', 403)
    await tom.get(back, 403)
    const sent: { url: string; body: string }[] = []
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      sent.push({ url: String(url), body: String(init.body) })
      return String(url).endsWith('/oauth/token') ? Response.json({ access_token: 'once', orcid: '0000-0002-1825-0097' }) : new Response(null, { status: 201, headers: { location: 'https://api.orcid.org/v3.0/0000-0002-1825-0097/peer-review/77' } })
    })
    await rana.get(back, 302)
    expect(sent[1]!.url).toBe('https://api.orcid.org/v3.0/0000-0002-1825-0097/peer-review')
    expect(JSON.parse(sent[1]!.body)).toMatchObject({ 'review-group-id': 'issn:2049-3630', 'review-completion-date': { year: { value: String(new Date().getUTCFullYear()) } } })
    expect(sent[1]!.body).not.toMatch(/Kinship|Sana/)
    expect(await env.DB.prepare('SELECT orcid_code FROM reviews WHERE id = ?').bind(r).first('orcid_code')).toBe('77')
    expect(await rana.get(`/reviews/${r}`)).toContain('is in your ORCID record')
    await rana.get(back, 409)
    expect(JSON.stringify(credit({ issn_online: '1', publisher: 'P' }, { id: 1, completed_at: '2026-01-02' }))).not.toContain('2026-01')
    delete e.ORCID_CLIENT_ID; delete e.ORCID_CLIENT_SECRET
  })
})

describe('the activity log', () => {
  it('names every action of the office', () => {
    expect([say('/editor/users/12'), say('/editor/submissions/4/decide'), say('/editor/emails/accepted/preview'), say('/editor/something/new'), say('/login'), say('/editor/issues/3/publish')]).toEqual(['Roles of person 12 changed', '', '', 'Action: /editor/something/new', '', 'Issue 3 published'])
  })
  it('records settings, roles and decisions, for administrators only', async () => {
    const editor = await person(chief, 'ed@example.org', { is_editor: '1' })
    await editor.get('/editor/log', 403)
    await editor.get('/editor/log/export', 403)
    await chief.post(`/editor/users/${await user('tom@example.org')}`, { is_reviewer: '1', is_copyeditor: '1' })
    await chief.post('/editor/letters/new', { name: '=HYPERLINK("x")', decision: 'accept', body: '' }, 400)
    const page = await chief.get('/editor/log')
    for (const x of ['Roles of Tom Tester', 'Reviewer, Copyeditor', 'Issue 1 published', 'Decision: Accepted', 'despite: same institution', 'Plugin orcid changed']) expect(page).toContain(x)
    expect(page).not.toContain('Letter new')
    expect(await chief.get('/editor/log?who=tom')).toMatch(/Review invitation declined/)
    expect(await chief.get('/editor/log?from=2020-01-01&to=2020-02-01')).toContain('0 entries')
    await chief.get('/editor/log?from=x', 400)
  })
  it('downloads as a safe CSV file, and records that', async () => {
    await env.DB.prepare(`UPDATE submissions SET title = '=1+1, "quoted"' WHERE title = 'Another'`).run()
    const r = await chief.fetch('/editor/log/export')
    expect(r.headers.get('content-type')).toContain('text/csv')
    const rows = (await r.text()).trim().split('\r\n')
    expect(rows[0]).toContain('"Time (UTC)","Person","Submission","Title","Action"')
    expect(rows.some((x) => x.includes(`"'=1+1, ""quoted"""`))).toBe(true)
    expect(rows.length).toBeGreaterThan(30)
    expect(await chief.get('/editor/log')).toContain('Activity log downloaded')
  })
  it('leaves out papers that the reader wrote', async () => {
    const n = idIn(await author.post('/submit', manuscript({ title: 'By the chief', author_given: ['Ada'], author_family: ['Admin'], author_email: ['admin@example.org'], author_orcid: [''], author_affiliation: [''], author_country: [''], author_ror: [''] })))
    expect(await chief.get(`/editor/log?paper=${n}`)).toContain('0 entries')
    expect(await (await chief.fetch(`/editor/log/export?paper=${n}`)).text()).not.toContain('By the chief')
  })
})
