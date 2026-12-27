import { env } from 'cloudflare:workers'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { doiIn, likeness, overlap, references } from '../src/lib/integrity'
import { admin, Client, idIn, manuscript, pdf, person, prepare, produce } from './helpers'

describe('reference and duplicate rules', () => {
  it('finds the DOI without the punctuation around it', () => {
    expect(doiIn('Smith (2020). Title. https://doi.org/10.1234/AB.c-1.')).toBe('10.1234/ab.c-1')
    expect(doiIn('(see doi:10.1016/S0140-6736(97)11096-0)')).toBe('10.1016/s0140-6736(97)11096-0')
    expect(doiIn('Vol. 10.1 pages')).toBe('')
  })
  it('points out what is wrong in a list', () => {
    const found = references('Ali, A. (2020). One. Press.\nBeg, B. Two. Press.\nAli, A. (2020). One. Press\nCan, C. (2999). Three.\nDar, D. (n.d.). Four. doi: missing\nخان (۲۰۲۰)۔ پانچ۔')
    expect(found.map((r) => r.problems.join())).toEqual(['', 'No year.', 'Same as reference 1.', 'The year 2999 is in the future.', 'The DOI is incomplete.', ''])
  })
  it('compares titles by words and abstracts by phrases, in any script', () => {
    expect(likeness('Kinship and labour in Skardu', 'Labour and Kinship in Skardu!')).toBe(1)
    expect(likeness('Kinship and labour', 'Markets after dark')).toBe(0)
    expect(likeness('پوشیدہ علم کی منتقلی', 'پوشیدہ علم کی منتقلی')).toBe(1)
    expect(overlap('one two three four five six', 'zero one two three four five nine')).toBe(0.5)
    expect(overlap('short', 'short')).toBe(0)
  })
})

describe('indexing', () => {
  let chief: Client, author: Client
  let first: number
  const abstract = 'This paper follows twelve households through one winter and asks who does which work and why it changes.'
  beforeAll(async () => {
    await prepare()
    chief = await admin()
    author = await person(chief, 'author@example.org')
    first = idIn(await author.post('/submit', manuscript({ abstract, title: 'Kinship <&> labour in Skardu', refs: 'Real, R. (1998). Ileal hyperplasia in children. https://doi.org/10.1/retracted\nFake, F. (2021). Invented. https://doi.org/10.1/none\nOdd, O. (2020). Something about goats. https://doi.org/10.1/other' })))
  })
  afterEach(() => vi.restoreAllMocks())

  it('shows editors the same work sent twice', async () => {
    expect(await chief.get(`/editor/submissions/${first}`)).toContain('No similar submission was found')
    const other = await person(chief, 'second@example.org')
    const again = idIn(await other.post('/submit', manuscript({ title: 'A quite different heading', abstract: `Shortened. ${abstract}`, author_email: ['x@example.org', 'y@example.org'] })))
    const page = await chief.get(`/editor/submissions/${again}`)
    expect(page).toContain('the same file')
    expect(page).toMatch(/\d+% of the abstract in common/)
    expect(await other.get(`/submissions/${again}`)).not.toContain('Already sent')
  })
  it('looks up the title and DOIs, and sends nothing else', async () => {
    const asked: string[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = decodeURIComponent(String(input))
      asked.push(url)
      const items = (x: unknown[]) => Response.json({ message: { items: x } })
      if (url.includes('doi.org/api')) return Response.json({ responseCode: 100 })
      if (url.includes('updates:')) return items([{ DOI: '10.1/notice', 'update-to': [{ DOI: '10.1/Retracted', type: 'retraction' }, { DOI: '10.1/other', type: 'correction' }] }])
      if (url.includes('filter=doi:')) return items([{ DOI: '10.1/retracted', title: ['RETRACTED: Ileal hyperplasia in children'] }, { DOI: '10.1/other', title: ['Quantum fields in curved spacetime'] }])
      return items([{ DOI: '10.1/before', title: ['Kinship and labour in Skardu'], 'container-title': ['Other Journal'], issued: { 'date-parts': [[2019]] } }, { DOI: '10.1/x', title: ['Unrelated'] }])
    })
    await env.DB.prepare("UPDATE submissions SET title = 'Kinship & labour in Skardu', refs = replace(refs, '10.1/', '10.1000/') WHERE id = ?").bind(first).run()
    vi.mocked(fetch).mockClear()
    const mock = vi.mocked(fetch).getMockImplementation()!
    vi.mocked(fetch).mockImplementation(async (i, o) => { const r = await mock(i, o); return new Response((await r.text()).replaceAll('10.1/', '10.1000/')) })
    await chief.post(`/editor/submissions/${first}/lookup`)
    const page = await chief.get(`/editor/submissions/${first}`)
    expect(page).toContain('1. Retracted.')
    expect(page).toContain('2. This DOI does not exist.')
    expect(page).toContain('3. This DOI belongs to another work: “Quantum fields')
    expect(page).toContain('Other Journal, 2019')
    expect(asked.join()).not.toMatch(/Sana|Coauthor|households|goats/)
    expect(await chief.post(`/editor/submissions/${first}/lookup`, {}, 429)).toMatch(/minute/)
    await author.post(`/editor/submissions/${first}/lookup`, {}, 403)
  }, 20_000)
  it('tries again when Crossref is busy', async () => {
    await env.DB.prepare('DELETE FROM lookups').run()
    let n = 0
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => (n++ ? Response.json({ message: { items: [] }, responseCode: 1 }) : new Response('', { status: 429 })))
    await chief.post(`/editor/submissions/${first}/lookup`)
    expect(await chief.get(`/editor/submissions/${first}`)).toContain('No problems were found.')
  }, 20_000)
  it('says so when Crossref does not answer', async () => {
    await env.DB.prepare('DELETE FROM lookups').run()
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('', { status: 500 }))
    expect(await chief.post(`/editor/submissions/${first}/lookup`, {}, 503)).toMatch(/status 500/)
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM lookups').first('n')).toBe(0)
  })
  it('exports published articles as JATS and for DOAJ', async () => {
    await new Client().get(`/article/${first}/jats`, 404)
    await chief.post(`/editor/submissions/${first}/decide`, { decision: 'accept', message: 'Yes' })
    await produce(chief, author, first)
    const issue = idIn(await chief.post('/editor/issues', { volume: '1', number: '1', year: '2026' }))
    await chief.post(`/editor/submissions/${first}/production`, { issue: String(issue), pages: '1-9', file: pdf() })
    await chief.post(`/editor/issues/${issue}/publish`)
    const xml = await new Client().get(`/article/${first}/jats`)
    expect(xml).toContain('<article-title>Kinship &#38; labour in Skardu</article-title>')
    expect(xml).toContain('<fpage>1</fpage><lpage>9</lpage>')
    expect(xml).not.toContain('@example.org')
    expect(await chief.get('/editor/indexing/doaj.xml', 400)).toContain('ISSN')
    await env.DB.prepare("UPDATE settings SET value = '1234-5679' WHERE key = 'issn_online'").run()
    const records = await chief.get(`/editor/indexing/doaj.xml?issue=${issue}`)
    expect(records).toContain('<eissn>1234-5679</eissn>')
    expect(records).not.toContain('@example.org')
    await chief.get('/editor/indexing/doaj.xml?issue=999', 404)
    await author.get('/editor/indexing/doaj.xml', 403)
  })
  it('scores readiness from what the site holds', async () => {
    const page = await chief.get('/editor/indexing')
    expect(page).toContain('It has 1.')
    expect(page).toContain('1 of 1 published articles had fewer than two reviews')
    expect(page).toContain('The board is empty.')
    expect(page).toContain('Missing: DOI')
    await author.get('/editor/indexing', 403)
  })

  it('shows logos on the homepage only for services that accepted the journal', async () => {
    const set = (key: string, value: string) => env.DB.prepare('UPDATE settings SET value = ? WHERE key = ?').bind(value, key).run()
    const planned = await new Client().get('/')
    expect(planned).toMatch(/id="indexing"[^]*do not index the journal yet[^]*DOAJ[^]*Scopus/)
    expect(planned).not.toContain('/indexes.svg#')
    await set('indexing', 'Scopus | https://www.scopus.com/sourceid/1')
    const page = await new Client().get('/')
    expect(page).toContain('/indexes.svg#scopus')
    expect(page.match(/>Scopus</g)).toHaveLength(1)
    await set('indexing', '')
  })
})
