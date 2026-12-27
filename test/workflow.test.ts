import { env } from 'cloudflare:workers'
import { createExecutionContext, createScheduledController, waitOnExecutionContext } from 'cloudflare:test'
import { beforeAll, describe, expect, it } from 'vitest'
import worker from '../src/index'
import { admin, Client, idIn, lastMail, manuscript, PDF, pdf, person, prepare } from './helpers'

describe('from submission to publication', () => {
  let chief: Client, author: Client, coauthor: Client, reviewer: Client, other: Client
  let sub: number, issue: number
  beforeAll(async () => {
    await prepare()
    chief = await admin()
    ;[author, coauthor, reviewer, other] = [await person(chief, 'author@example.org'), await person(chief, 'coauthor@example.org', { is_editor: '1', is_reviewer: '1' }), await person(chief, 'reviewer@example.org', { is_reviewer: '1' }), await person(chief, 'other@example.org', { is_reviewer: '1' })]
  })
  const reviewId = async (email: string) => (await env.DB.prepare('SELECT r.id FROM reviews r JOIN users u ON u.id = r.reviewer_id WHERE u.email = ? ORDER BY r.id DESC').bind(email).first<number>('id'))!
  const userId = async (email: string) => String(await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first('id'))
  const fileId = async (kind: string, round = 1) => (await env.DB.prepare('SELECT id FROM files WHERE submission_id = ? AND kind = ? AND round = ?').bind(sub, kind, round).first<number>('id'))!

  it('rejects bad submissions and leaves nothing behind', async () => {
    expect(await author.post('/submit', manuscript({ file: new File(['x'], 'evil.html') }), 400)).toMatch(/Accepted file types/)
    expect(await author.post('/submit', manuscript({ file: new File(['nope'], 'fake.pdf') }), 400)).toMatch(/not a valid PDF/)
    expect(await author.post('/submit', manuscript({ author_orcid: ['0000-0002-1825-0098', ''] }), 400)).toMatch(/ORCID/)
    expect(await author.post('/submit', manuscript({ declarations: '' }), 400)).toMatch(/Declarations/)
    expect(await author.post('/submit', manuscript({ section: '99' }), 400)).toMatch(/section/)
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM submissions').first('n')).toBe(0)
  })
  it('accepts a submission and tells editors who are not authors', async () => {
    sub = idIn(await author.post('/submit', manuscript()))
    expect((await lastMail('admin@example.org')).subject).toMatch(/New submission/)
    expect((await lastMail('coauthor@example.org')).subject).not.toMatch(/New submission/)
    expect(await author.get(`/submissions/${sub}`)).toContain('Kinship and labour')
    await other.get(`/submissions/${sub}`, 404)
  })
  it('keeps an editor away from their own paper', async () => {
    expect(await coauthor.get('/editor')).toContain('You are an author')
    await coauthor.get(`/editor/submissions/${sub}`, 403)
    await coauthor.post(`/editor/submissions/${sub}/decide`, { decision: 'accept', message: 'ok' }, 403)
    await coauthor.get(`/files/${await fileId('manuscript')}`, 404)
  })
  it('will not invite an author as reviewer', async () => {
    expect(await chief.post(`/editor/submissions/${sub}/invite`, { reviewer: await userId('coauthor@example.org'), days: '14' }, 400)).toMatch(/author/)
    expect(await chief.post(`/editor/submissions/${sub}/invite`, { given_name: 'S', family_name: 'A', email: 'AUTHOR@example.org', days: '14' }, 400)).toMatch(/author/)
  })
  it('reviews without revealing the author', async () => {
    await chief.post(`/editor/submissions/${sub}/invite`, { reviewer: await userId('reviewer@example.org'), days: '14' })
    const file = await fileId('manuscript')
    const r = await reviewId('reviewer@example.org')
    await reviewer.get(`/files/${file}`, 404)
    await other.get(`/reviews/${r}`, 404)
    await reviewer.post(`/reviews/${r}/reply`, { reply: 'accept' })
    const page = await reviewer.get(`/reviews/${r}`)
    for (const secret of ['Sana', 'Coauthor', 'author@example.org', 'Example University', 'Secret cover note', 'Hidden Grant']) expect(page).not.toContain(secret)
    const download = await reviewer.fetch(`/files/${file}`)
    expect(await download.text()).toBe(PDF)
    expect(download.headers.get('content-disposition')).toBe(`attachment; filename*=UTF-8''manuscript-${sub}-round-1.pdf`)
    await reviewer.post(`/reviews/${r}/complete`, { recommendation: 'minor', comments_author: 'Please clarify the sample.', comments_editor: 'Confidential doubt', file: pdf('notes.pdf') })
    await reviewer.post(`/reviews/${r}/complete`, { recommendation: 'accept', comments_author: 'again' }, 409)
    const early = await author.get(`/submissions/${sub}`)
    expect(early).not.toContain('clarify the sample')
  })
  it('asks for revisions, showing the review but not the reviewer', async () => {
    await chief.post(`/editor/submissions/${sub}/invite`, { given_name: 'New', family_name: 'Person', email: 'new@example.org', days: '14' })
    expect((await lastMail('new@example.org')).body).toMatch(/\/reset\?token=/)
    await chief.post(`/editor/submissions/${sub}/decide`, { decision: 'revisions', message: 'Please revise.' })
    expect((await lastMail('new@example.org')).subject).toMatch(/no longer needed/)
    const page = await author.get(`/submissions/${sub}`)
    expect(page).toContain('clarify the sample')
    for (const secret of ['Confidential doubt', 'reviewer@example.org', 'notes.pdf', 'Test reviewer']) expect(page).not.toContain(secret)
    await author.get(`/files/${await fileId('review')}`, 404)
    await chief.post(`/editor/submissions/${sub}/decide`, { decision: 'accept', message: 'twice' }, 409)
  })
  it('takes a revision into the next round', async () => {
    await author.post(`/submissions/${sub}/revision`, { file: pdf('v2.pdf'), note: 'Sample clarified.' })
    await author.post(`/submissions/${sub}/revision`, { file: pdf('v3.pdf'), note: 'Again' }, 409)
    await reviewer.get(`/files/${await fileId('manuscript', 2)}`, 404)
    const page = await chief.get(`/editor/submissions/${sub}`)
    expect(page).toContain('Only one review is')
    expect(page).toContain('Hidden Grant')
    await chief.post(`/editor/submissions/${sub}/decide`, { decision: 'accept', message: 'Accepted.' })
    await author.post(`/submissions/${sub}/withdraw`, {}, 409)
  })
  it('schedules and publishes an issue', async () => {
    issue = idIn(await chief.post('/editor/issues', { volume: '1', number: '1', year: '2027' }))
    await chief.post('/editor/issues', { volume: '1', number: '1', year: '2027' }, 409)
    await chief.post(`/editor/issues/${issue}/publish`, {}, 400)
    const production = `/editor/submissions/${sub}/production`
    expect(await chief.post(production, { issue: String(issue) }, 400)).toMatch(/final PDF/)
    expect(await chief.post(production, { doi: 'nonsense' }, 400)).toMatch(/DOI/)
    await chief.post(production, { issue: String(issue), pages: '1 – 18', doi: 'https://doi.org/10.5555/jihss.1', file: pdf('final.pdf') })
    const visitor = new Client()
    await visitor.get(`/article/${sub}`, 404)
    await visitor.get(`/issues/${issue}`, 404)
    expect(await visitor.get('/search?q=kinship')).toContain('No articles match')
    await chief.post(`/editor/issues/${issue}/publish`)
    await chief.post(`/editor/issues/${issue}/publish`, {}, 400)
  })
  it('shows the article to readers, search, harvesters and citation tools', async () => {
    const v = new Client()
    const page = await v.get(`/article/${sub}`)
    expect(page).toContain('<meta name="citation_author" content="Author, Sana"/>')
    expect(page).toContain(`content="https://journal.test/article/${sub}/pdf"`)
    for (const secret of ['author@example.org', 'Secret cover note', 'Please clarify']) expect(page).not.toContain(secret)
    expect(await v.get('/')).toContain('Published articles')
    for (const q of ['kinship', 'coauthor', 'skar', '10.5555/jihss.1', 'KINSHIP OR'].slice(0, 4)) expect(await v.get(`/search?q=${encodeURIComponent(q)}`), q).toContain(`href="/article/${sub}"`)
    for (const q of ['"', '***', 'NEAR(', "';--", 'a" OR "b']) await v.get(`/search?q=${encodeURIComponent(q)}`)
    expect(await v.get(`/article/${sub}/cite?style=apa`)).toBe('Author, S., & Coauthor, O. (2027). Kinship and labour in Skardu. Journal of Integrative Humanities and Social Sciences, 1(1), 1–18. https://doi.org/10.5555/jihss.1')
    await v.get(`/article/${sub}/cite?style=constructor`, 400)
    expect(await v.get(`/article/${sub}/ris`)).toMatch(/^TY {2}- JOUR\r\nAU {2}- Author, Sana\r\n[^]*SP {2}- 1\r\nEP {2}- 18[^]*ER {2}- \r\n$/)
    expect(await v.get(`/article/${sub}/bib`)).toContain('pages = {1--18}')
    expect(await v.get('/oai?verb=ListRecords&metadataPrefix=oai_dc')).toContain('<dc:creator>Author, Sana</dc:creator>')
    expect(await v.get(`/oai?verb=GetRecord&metadataPrefix=oai_dc&identifier=oai:journal.test:article/${sub}`)).toContain('<dc:title>Kinship')
    for (const [q, code] of [['', 'badVerb'], ['verb=toString', 'badVerb'], ['verb=ListRecords', 'badArgument'], ['verb=ListRecords&metadataPrefix=mods', 'cannotDisseminateFormat'], ['verb=ListRecords&resumptionToken=zz', 'badResumptionToken'], ['verb=ListIdentifiers&metadataPrefix=oai_dc&from=2090-01-01', 'noRecordsMatch'], ['verb=ListSets', 'noSetHierarchy'], ['verb=GetRecord&metadataPrefix=oai_dc&identifier=x', 'idDoesNotExist']]) expect(await v.get(`/oai?${q}`), q).toContain(`code="${code}"`)
    expect(await v.get('/rss.xml')).toContain('<title>Kinship and labour in Skardu</title>')
    expect(await v.get('/sitemap.xml')).toContain(`/article/${sub}</loc>`)
  })
  it('serves the PDF whole, in part and from cache, counting readers only', async () => {
    const v = new Client()
    const ask = (headers: Record<string, string>) => v.fetch(`/article/${sub}/pdf`, { headers: { 'user-agent': 'Mozilla/5.0 Firefox/140', ...headers } })
    const whole = await ask({})
    expect([whole.status, whole.headers.get('content-type'), await whole.text()]).toEqual([200, 'application/pdf', PDF])
    const part = await ask({ range: 'bytes=5-7' })
    expect([part.status, part.headers.get('content-range'), await part.text()]).toEqual([206, `bytes 5-7/${PDF.length}`, '1.4'])
    const cached = await ask({ 'if-none-match': whole.headers.get('etag')! })
    expect(cached.status).toBe(304)
    await cached.text()
    await (await ask({ 'user-agent': 'Googlebot/2.1' })).text()
    await expect.poll(() => env.DB.prepare('SELECT SUM(downloads) AS n FROM usage_daily WHERE submission_id = ?').bind(sub).first('n')).toBe(1)
  })
  it('updates search when details change, and publishes late additions at once', async () => {
    await chief.post(`/editor/submissions/${sub}/edit`, { ...manuscript({ title: 'Renamed <b>study</b> & more' }) })
    const v = new Client()
    expect(await v.get('/search?q=renamed')).toContain('Renamed &lt;b&gt;study&lt;/b&gt; &amp; more')
    const late = idIn(await author.post('/submit', manuscript({ title: 'Late paper' })))
    await chief.post(`/editor/submissions/${late}/decide`, { decision: 'accept', message: 'Yes' })
    expect(await chief.post(`/editor/submissions/${late}/production`, { issue: String(issue), doi: '10.5555/jihss.1', file: pdf() }, 400)).toMatch(/already has this DOI/)
    expect(await chief.post(`/editor/submissions/${late}/production`, { issue: String(issue), file: pdf() })).toContain('ok=live')
    expect(await v.get('/search?q=late')).toContain('Late paper')
  })
  it('lets only one of two simultaneous decisions through', async () => {
    const s = idIn(await author.post('/submit', manuscript({ title: 'Race' })))
    const post = (decision: string) => { const d = new FormData(); d.set('decision', decision); d.set('message', 'm'); return chief.fetch(`/editor/submissions/${s}/decide`, { method: 'POST', body: d, headers: { origin: 'https://journal.test' } }) }
    const codes = await Promise.all((await Promise.all([post('accept'), post('decline')])).map(async (r) => { await r.text(); return r.status }))
    expect(codes.sort()).toEqual([303, 409])
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM decisions WHERE submission_id = ?').bind(s).first('n')).toBe(1)
  })
  it('reminds a reviewer once', async () => {
    const s = idIn(await author.post('/submit', manuscript({ title: 'Reminder' })))
    await chief.post(`/editor/submissions/${s}/invite`, { reviewer: await userId('other@example.org'), days: '3' })
    for (let i = 0; i < 2; i++) { const ctx = createExecutionContext(); await worker.scheduled(createScheduledController({ scheduledTime: new Date(), cron: '17 3 * * *' }), env); await waitOnExecutionContext(ctx) }
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM outbox WHERE subject = 'Review due: Reminder'").first('n')).toBe(1)
  })
})
