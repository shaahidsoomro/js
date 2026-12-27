import { env } from 'cloudflare:workers'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Settings } from '../src/types'
import { checkDois, doiPath, explain, resolveDoi } from '../src/lib/doi'
import { askPortal, readRecord } from '../src/lib/issn'
import { csvRow } from '../src/lib/packs'
import { type About, comparePdf, readFacts } from '../src/lib/pdfcheck'
import { admin, Client, idIn, manuscript, person, prepare, produce, pdf } from './helpers'

// The parts of a public record that the site reads, as portal.issn.org wrote them on 27 December 2026
const record = (title = 'Journal of integrative humanities and social sciences (Online)', medium = 'Online', url = 'https://journal.test/', sure = true) => `<title>ISSN 3006-7960 - ${title}</title>
  <span ${sure ? 'data-category="reg">Confirmed record' : 'data-category="prov">Provisional'}</span><dd class="x" data-key="issn">3006-7960</dd><dd class="x" data-key="medium">${medium}</dd>
  ${url && `<li class="x" data-key="resource-link">\n<a href="${url}" target="_blank">x</a></li>`}`
const journal = { name: 'Journal of Integrative Humanities and Social Sciences', site_url: 'https://journal.test' } as Settings

describe('identifier rules', () => {
  afterEach(() => vi.restoreAllMocks())
  it('puts what Crossref says into plain words', () => {
    for (const [said, meant] of [
      ['ISSN "12345678" has already been assigned, issn (12345678) is assigned to another title (Old Name)', 'slightly different journal name'], ['ISSN "12345678" has already been assigned to a different publisher Other', 'under another publisher'],
      ['User not allowed to add records for prefix: 10.5555', 'this prefix'], ['Record not processed because submitted version: 1 is less or equal to previously submitted version 2', 'newer version'], ['cvc-pattern-valid: Value is not facet-valid with respect to pattern for type orcid_t', 'ORCID'],
      ['Crossref did not accept the user name and password.', 'did not accept the user name'], ['Something new', 'refused this article'],
    ] as const) expect(explain(said).text, said).toContain(meant)
  })
  it('tells whether a DOI leads to its article', async () => {
    const answer = (body: unknown) => vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json(body))
    const url = (value: string) => ({ responseCode: 1, values: [{ type: 'URL', data: { value } }] })
    const ask = () => resolveDoi('10.1/a', 'https://journal.test/article/1')
    answer(url('http://www.journal.test/article/1/')); expect((await ask()).state).toBe('good')
    answer(url('https://old.test/x')); expect(await ask()).toEqual({ state: 'elsewhere', found: 'https://old.test/x' })
    answer({ responseCode: 100 }); expect((await ask()).state).toBe('missing')
    answer({ responseCode: 2 }); expect((await ask()).state).toBe('unknown')
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('down')); expect((await ask()).state).toBe('unknown')
    expect(doiPath('10.1/a#b?c<d>')).toBe('10.1/a%23b%3Fc%3Cd%3E')
  })
  it('compares an ISSN record with the journal', async () => {
    const read = (html: string, medium: 'Online' | 'Print' = 'Online') => readRecord(html, '3006-7960', medium, journal)
    expect(read(record())).toMatchObject({ state: 'good', title: 'Journal of integrative humanities and social sciences (Online)' })
    expect(read(record('Journal of integrative humanities &amp; social sciences')).state).toBe('good')
    expect(read(record('Journal of humanities')).notes[0]).toContain('Indexes refuse')
    expect(read(record(), 'Print').state).toBe('bad')
    expect(read(record(undefined, 'Online', 'https://other.test')).notes[0]).toContain('other.test')
    expect(read(record(undefined, 'Online', '', false)).notes).toHaveLength(2)
    expect(() => read('<title>New design</title>')).toThrow('does not know')
    const asked = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('', { status: 404 }))
    expect((await askPortal('1234-5679', 'Online', journal)).state).toBe('bad')
    expect(asked.mock.calls[0]![0]).toBe('https://portal.issn.org/resource/ISSN/1234-5679')
    asked.mockResolvedValue(new Response('', { status: 500 })); await expect(askPortal('1234-5679', 'Online', journal)).rejects.toThrow('status 500')
  })
  it('compares the first page of a PDF with the article', () => {
    const a: About = { title: 'Kinship and labour in Skardu: a study of coefficients', authors: [{ given_name: 'Sana', family_name: 'Açar' }, { given_name: 'Omar', family_name: 'Beg' }], pages: '12-13', doi: '10.5555/jihss.1', language: 'en', refs: 'One', journal: journal.name!, size: 1000 }
    const lines = [{ t: 'Journal of Integrative Humanities and Social Sciences 3(2), 12-13', s: 9 }, { t: 'Kinship and labour in Skardu: a', s: 24 }, { t: 'study of coeﬃcients', s: 24 }, { t: 'Sana Açar and Omar Beg', s: 16 }, { t: 'https://doi.org/10.5555/JIHSS.1', s: 9 }]
    const facts = { pages: 2, chars: 4000, refs: true, lines }
    const states = (over: object, about: Partial<About> = {}) => Object.fromEntries(comparePdf({ ...a, ...about }, { ...facts, ...over }).map((f) => [f.name, f.state]))
    expect(states({})).toEqual({ Title: 'good', Authors: 'good', 'Journal name': 'good', DOI: 'good', References: 'good', Pages: 'good' })
    expect(states({ lines: [{ t: 'RESEARCH ARTICLE', s: 30 }, ...lines] }).Title).toBe('act')
    expect(states({}, { title: 'Something else' }).Title).toBe('bad')
    expect(states({}, { title: 'Something else', language: 'ur' }).Title).toBe('act')
    expect(states({ refs: false, pages: 5, lines: lines.slice(1, 3) })).toEqual({ Title: 'good', Authors: 'bad', 'Journal name': 'act', DOI: 'act', References: 'bad', Pages: 'act' })
    expect(states({ chars: 10 })).toEqual({ Text: 'bad' })
    expect(states({ broken: true })).toEqual({ File: 'bad' })
    for (const x of ['', '[]', '{"pages":"2"}', 'null']) expect(() => readFacts(x)).toThrow('could not be checked')
  })
  it('keeps formulas out of tables', () => expect(csvRow(['=1+1', 'a "b"', 3, null])).toBe(`"'=1+1","a ""b""","3",""`))
})

describe('identifiers', () => {
  let chief: Client, author: Client, id: number, file: number
  const set = (values: Record<string, string>) => env.DB.batch(Object.entries(values).map(([k, v]) => env.DB.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT DO UPDATE SET value = excluded.value').bind(k, v)))
  beforeAll(async () => {
    await prepare()
    chief = await admin()
    author = await person(chief, 'author@example.org')
    id = idIn(await author.post('/submit', manuscript({ title: '=Kinship & labour' })))
    await chief.post(`/editor/submissions/${id}/decide`, { decision: 'accept', message: 'Yes' })
    await produce(chief, author, id)
    const issue = idIn(await chief.post('/editor/issues', { volume: '3', number: '2', year: '2026' }))
    await chief.post(`/editor/submissions/${id}/production`, { issue: String(issue), pages: '1-9', doi: '', file: pdf('final.pdf') })
    await env.DB.batch([env.DB.prepare("UPDATE issues SET published_at = '2026-01-01T00:00:00.000Z' WHERE id = ?").bind(issue), env.DB.prepare("UPDATE submissions SET status = 'published', published_at = '2026-01-01T00:00:00.000Z' WHERE id = ?").bind(id)])
    file = (await env.DB.prepare("SELECT MAX(id) AS id FROM files WHERE submission_id = ? AND kind = 'galley'").bind(id).first<{ id: number }>())!.id
    await set({ name: journal.name!, site_url: 'https://journal.test' })
  })
  afterEach(() => vi.restoreAllMocks())

  it('gathers what each index asks for, and shares the answers between packs', async () => {
    for (const p of ['issn', 'crossref', 'doaj', 'hec', 'scopus', 'wos']) expect(await chief.get(`/editor/indexing/packs/${p}`)).toContain('Missing')
    await chief.post('/editor/indexing/packs/doaj', { country: 'Pakistan', contact: 'The editor\nin chief', billing: 'not asked here' })
    expect(await chief.get('/editor/indexing/packs/wos')).toContain('The editor, in chief')
    expect(await chief.get('/editor/indexing/packs/crossref')).not.toContain('not asked here')
    expect(await chief.get('/editor/indexing/packs/doaj/text')).toContain('  Pakistan\r\n')
    await chief.post('/editor/indexing/packs/doaj', { country: '' })
    expect(await chief.get('/editor/indexing/packs/hec')).not.toContain('>Pakistan<')
    await chief.get('/editor/indexing/packs/other', 404)
    expect(await chief.get('/editor/indexing/tables/articles.csv')).toContain(`"'=Kinship & labour"`)
    for (const t of ['board', 'issues']) await chief.get(`/editor/indexing/tables/${t}.csv`)
    await chief.get('/editor/indexing/tables/users.csv', 404)
    expect(await chief.get('/editor/indexing')).toContain('Web of Science')
    expect(await chief.get('/editor/indexing/sample')).toContain('=Kinship &amp; labour')
    await author.get('/editor/indexing/packs/doaj', 403)
    await author.get('/editor/indexing/tables/articles.csv', 403)
  })
  it('asks the ISSN Portal only when an editor wants it', async () => {
    const asked = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(record('Another journal')))
    expect(await chief.post('/editor/indexing/issn', {}, 400)).toContain('Enter an ISSN')
    await set({ issn_online: '3006-7960' })
    await chief.get('/editor/indexing/packs/issn')
    expect(asked).not.toHaveBeenCalled()
    await chief.post('/editor/indexing/issn')
    expect(await chief.get('/editor/indexing/packs/issn')).toContain('The Portal knows it as “Another journal”')
    expect(await chief.get('/editor/indexing')).toContain('Another journal')
    await chief.post('/editor/indexing/issn', {}, 429)
    expect(asked).toHaveBeenCalledTimes(1)
  })
  it('gives older articles DOIs, once Crossref is on, and explains refusals', async () => {
    expect(await chief.post('/editor/indexing/dois/assign', {}, 409)).toContain('Plugins')
    await chief.post('/editor/plugins/crossref', { on: '1', crossref_prefix: '10.5555', crossref_test: '0' })
    expect(await chief.get('/editor/indexing/dois')).toContain('Give DOIs to this article')
    await chief.post('/editor/indexing/dois/assign')
    const doi = `10.5555/jihss.v3i2.${id}`
    expect(await new Client().get(`/article/${id}`)).toContain(doi)
    expect(await new Client().get(`/search?q=${encodeURIComponent(doi)}`)).toContain('Kinship')
    await chief.post('/editor/indexing/dois/assign', {}, 409)
    await env.DB.prepare("UPDATE doi_deposits SET status = 'failed', attempts = 8, message = 'User not allowed to add records for prefix: 10.5555'").run()
    expect(await chief.get('/editor/indexing/dois')).toContain('Compare the prefix under Plugins')
    await chief.post('/editor/indexing/dois/again')
    expect(await env.DB.prepare('SELECT status, attempts FROM doi_deposits').first()).toEqual({ status: 'queued', attempts: 0 })
    await author.post('/editor/indexing/dois/assign', {}, 403)
  })
  it('finds DOIs that lead elsewhere, and leaves those alone that wait for Crossref', async () => {
    const asked = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ responseCode: 1, values: [{ type: 'URL', data: { value: 'https://old.test/1' } }] }))
    await chief.post('/editor/indexing/dois/check')
    expect(asked).not.toHaveBeenCalled()
    await env.DB.prepare("UPDATE doi_deposits SET status = 'registered', registered_at = '2026-01-02'").run()
    await chief.post('/editor/indexing/dois/check')
    expect(asked).toHaveBeenCalledTimes(1)
    expect(await chief.get('/editor/indexing/dois')).toContain('It leads to https://old.test/1')
    expect(await chief.get('/editor')).toContain('DOI does not lead to its article')
    await chief.post('/editor/indexing/dois/check', {}, 429)
    // The daily round waits a month
    expect(await checkDois(env.DB, journal, 10, '2026-01-01')).toBe(0)
  })
  it('keeps the comparison of a PDF until the article or the file changes', async () => {
    const here = `/editor/submissions/${id}`
    const auto = `data-file="${file}" data-auto="true"`
    expect(await chief.get(here)).toContain(auto)
    const found = JSON.stringify({ pages: 9, chars: 5000, refs: true, lines: [{ t: 'Kinship & labour', s: 24 }] })
    expect(await chief.post(`${here}/pdf-check`, { file: String(file), found }, 200)).toContain('The first page shows the title')
    expect(await chief.get(here)).not.toContain(auto)
    expect(await chief.get('/editor/indexing/pdfs')).toContain('Not found on the first page')
    expect(await chief.get('/editor/indexing')).toContain('1 of 1 checked PDFs')
    await env.DB.prepare("UPDATE submissions SET title = 'Changed' WHERE id = ?").bind(id).run()
    expect(await chief.get(here)).toContain(auto)
    await chief.post(`${here}/pdf-check`, { file: '1', found }, 409)
    await author.post(`${here}/pdf-check`, { file: String(file), found }, 403)
  })
})
