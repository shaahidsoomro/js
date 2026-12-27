import { env } from 'cloudflare:workers'
import { beforeAll, describe, expect, it } from 'vitest'
import { machineText, oddities, readScan, type Scan, stacking } from '../src/lib/scan'
// @ts-expect-error a script for the browser
import { copied, isDrawing, prints, readText, same, samples } from '../public/integrity.js'
import { admin, Client, idIn, lastMail, manuscript, pdf, person, prepare } from './helpers'

/** A picture with detail everywhere, always the same for one seed. */
const picture = (seed: number, w = 200, h = 160) => {
  let x = seed
  const next = () => ((x = (Math.imul(x, 1103515245) + 12345) >>> 0) >>> 8) / 0xffffff
  const [cw, ch] = [Math.ceil(w / 8) + 2, Math.ceil(h / 8) + 2]
  const c = Array.from({ length: cw * ch }, () => next() * 255)
  const g = new Float32Array(w * h)
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const [a, b, u, v] = [i >> 3, j >> 3, (i & 7) / 8, (j & 7) / 8]
    g[j * w + i] = (c[b * cw + a]! * (1 - u) + c[b * cw + a + 1]! * u) * (1 - v) + (c[(b + 1) * cw + a]! * (1 - u) + c[(b + 1) * cw + a + 1]! * u) * v
  }
  return { w, h, g }
}
const quarter = (p: ReturnType<typeof picture>) => { const g = new Float32Array(p.w * p.h); for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) g[x * p.h + (p.h - 1 - y)] = p.g[y * p.w + x]!; return { w: p.h, h: p.w, g } }
const words = (n: number, from = 0) => Array.from({ length: n }, (_, i) => `word${i + from}`).join(' ')
const found = (over: Record<string, unknown> = {}) => ({ words: 900, english: true, leftovers: [], style: { count: 0, rate: 0, words: [] }, steady: 0, tortured: [], images: 0, unread: 0, drawings: 0, patterns: 0, pictures: [], text: samples(words(900)), prints: [], ...over })

describe('reading a manuscript', () => {
  it('compares texts by samples of their words', () => {
    const [a, b] = [samples(words(3000)), samples(words(3000, 2000))]
    const both = a.filter((h: number) => b.includes(h)).length
    expect(both / a.length).toBeGreaterThan(0.2)
    expect(both / a.length).toBeLessThan(0.45)
    expect(samples('Too short')).toEqual([])
  })
  it('finds phrases left behind and odd terms, and leaves the references out', () => {
    const r = readText([{ t: 'Introduction' }, { t: 'As an AI language model, I cannot visit the field.' }, { t: 'We use counterfeit consciousness to delve into kinship.' }, { t: 'Plain text.' }, { t: 'References' }, { t: `Delve, A. (2020). ${words(200)}` }])
    expect(r.leftovers[0].text).toContain('As an AI language model')
    expect(r.tortured).toEqual([{ said: 'counterfeit consciousness', means: 'artificial intelligence' }])
    expect(r.style).toMatchObject({ count: 1, words: ['delve'] })
    expect(r.text).toEqual([])
    expect(readText([{ t: 'We asked an AI model researcher about language. Certainly this matters.' }]).leftovers).toEqual([])
  })
  it('sees the same picture when it was turned, and a region that was copied', () => {
    const [p, other] = [picture(7), picture(8)]
    expect(same([p, other, quarter(p)])).toEqual([{ a: 0, b: 2, turn: 1 }])
    expect(prints(p)).toHaveLength(4)
    expect(prints(quarter(p))).toEqual(expect.arrayContaining([prints(p)[0]]))
    expect(prints(other).some((x: number) => prints(p).includes(x))).toBe(false)
    expect(copied(p).regions).toEqual([])
    const q = { ...p, g: p.g.slice() }
    for (let y = 0; y < 60; y++) for (let x = 0; x < 60; x++) q.g[(y + 90) * 200 + x + 130] = p.g[(y + 5) * 200 + 5 + (59 - x)]!
    expect(copied(q).regions).toMatchObject([{ turn: 4 }])
    expect(isDrawing({ w: 100, h: 100, g: new Float32Array(10_000).fill(255) })).toBe(true)
  })
})

describe('explaining findings', () => {
  it('does not trust what a browser sends', () => {
    for (const bad of ['', '[]', '{}', JSON.stringify(found({ text: ['x'] })), JSON.stringify(found({ steady: -1 }))]) expect(() => readScan(bad)).toThrow()
    const { scan } = readScan(JSON.stringify(found({ pictures: [{ kind: 'same', a: 1, b: 2, turn: 0, tool: '', preview: 'https://evil.example/x.png' }] })))
    expect(scan.pictures[0]!.preview).toBe('')
  })
  it('gives no score for AI text', () => {
    const scan = { ...found({ style: { count: 30, rate: 10, words: ['delve', 'pivotal', 'realm', 'tapestry', 'nuanced', 'crucial'] } }) } as unknown as Scan
    expect(machineText(scan, 'Used for grammar')).toMatchObject([{ level: 'weak' }])
    expect(machineText({ ...scan, english: false }, '')).toEqual([])
  })
  it('notices who is cited too often', () => {
    const refs = [...Array.from({ length: 6 }, (_, i) => `Khan, S. (${2010 + i}). Paper ${i}. Journal.`), ...Array.from({ length: 10 }, (_, i) => `Person${'abcdefghij'[i]}, B. (2001). A khan s building. Press.`)].join('\n')
    const s = { refs } as never
    expect(stacking(s, [{ given_name: 'Sana', family_name: 'Khan' }], [], '', null).map((f) => f.name)).toEqual(['Many references to an author’s own work'])
    expect(stacking(s, [], [{ given_name: 'Sana', family_name: 'Khan' }], '', { journals: { 'One Journal': 8, Other: 4 } } as never).map((f) => f.name)).toEqual(['Many references to one name', 'Many references to one journal', 'References to a reviewer'])
    expect(stacking(s, [{ given_name: 'Omar', family_name: 'Khan' }], [], '', null)).toEqual([])
  })
})

describe('in the office', () => {
  let chief: Client, editor: Client, second: Client, author: Client, reviewer: Client, officer: Client, paper: number, other: number
  const user = async (email: string) => (await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first<{ id: number }>())!.id
  const file = async (s: number) => String((await env.DB.prepare("SELECT id FROM files WHERE submission_id = ? AND kind = 'manuscript'").bind(s).first<{ id: number }>())!.id)
  const scan = async (by: Client, s: number, over = {}, status = 200) => by.post(`/editor/submissions/${s}/integrity`, { file: await file(s), found: JSON.stringify(found(over)) }, status)
  const open = async (by: Client, over: Record<string, string> = {}) => idIn(await by.post('/editor/cases', { kind: 'images', title: 'One picture twice', concern: 'Figure 2 and 4 look the same.', source: 'check', submission: String(paper), owner: '', about: '', ...over }))
  beforeAll(async () => {
    await prepare()
    chief = await admin()
    editor = await person(chief, 'editor@example.org', { is_editor: '1' })
    second = await person(chief, 'second@example.org', { is_editor: '1' })
    author = await person(chief, 'author@example.org')
    reviewer = await person(chief, 'reviewer@example.org', { is_reviewer: '1' })
    officer = await person(chief, 'officer@example.org', { is_publisher: '1' })
    paper = idIn(await author.post('/submit', manuscript({ title: 'The first secret title' })))
    other = idIn(await reviewer.post('/submit', manuscript({ title: 'Something else entirely', abstract: 'Rivers and boats.', author_email: ['reviewer@example.org', 'x@example.org'], file: pdf('b.pdf') })))
  })
  it('checks manuscripts and compares them with each other', async () => {
    const path = `/editor/submissions/${paper}/integrity`
    expect(await editor.get(path)).toContain('Check the manuscript first')
    await scan(author, paper, {}, 403)
    await editor.post(path, { file: '999', found: JSON.stringify(found()) }, 409)
    await scan(editor, paper, { prints: [77] })
    await scan(editor, other, { prints: [77], pictures: [{ kind: 'same', a: 1, b: 2, turn: 1, tool: '', preview: '' }] })
    const page = await editor.get(path)
    expect(page).toContain('About 100% of the shorter text')
    expect(page).toContain('still open here at the same time')
    expect(page).toContain('Text shared with a paper by other people')
    expect(page).toContain('may also be in')
    expect(await editor.get(`/editor/submissions/${other}/integrity`)).toContain('Pictures 1 and 2 are the same, but one is turned by 90°')
    expect(await editor.get(`/editor/submissions/${paper}`)).toContain('The manuscript was checked on')
    await author.get(path, 403)
    // An editor who wrote the paper sees nothing of it
    const own = idIn(await second.post('/submit', manuscript({ title: 'My own', author_email: ['second@example.org', 'y@example.org'] })))
    await second.get(`/editor/submissions/${own}/integrity`, 403)
  })
  it('records how a reviewer was identified', async () => {
    const r = await user('reviewer@example.org')
    expect(await editor.get(`/editor/reviewers/${r}`)).toContain('Gives no institution')
    await editor.post(`/editor/reviewers/${r}/identity`, { how: 'magic' }, 400)
    await editor.post(`/editor/reviewers/${r}/identity`, { how: 'institution', note: 'Found in the staff list' })
    expect(await editor.get(`/editor/reviewers/${r}`)).toContain('Found in the staff list')
    expect(await editor.get('/editor/reviewers')).toContain('Confirmed')
    await editor.post(`/editor/reviewers/${await user('editor@example.org')}/identity`, { how: 'known' }, 403)
    await reviewer.get(`/editor/reviewers/${r}`, 403)
    expect(oddities({ email: 'a@gmail.com', given_name: 'Sana', family_name: 'Author', orcid: '', affiliation: 'X', twins: 0, repeated: 0, hasty: 1, verified_at: 'x' } as never, [{ given_name: 'Sana', family_name: 'Author', email: 'b@x.org' }] as never)).toHaveLength(3)
  })
  it('keeps a case with steps, letters and evidence', async () => {
    const k = await open(editor, { owner: String(await user('editor@example.org')) })
    const at = `/editor/cases/${k}`
    await editor.post(`${at}/step`, { step: '0', done: '1' })
    await editor.post(`${at}/step`, { step: '99', done: '1' }, 400)
    await editor.post(`${at}/entry`, { body: 'The authors sent the originals.', next: '2020-01-01', file: pdf('originals.pdf') })
    const e = (await env.DB.prepare("SELECT * FROM case_entries WHERE kind = 'file'").first<{ id: number; r2_key: string; digest: string }>())!
    expect(e.digest).toMatch(/^[0-9a-f]{64}$/)
    expect((await editor.fetch(`${at}/evidence/${e.id}`)).status).toBe(200)
    await env.FILES.put(e.r2_key, '%PDF-1.4\nchanged')
    await editor.get(`${at}/evidence/${e.id}`, 409)
    expect(await editor.get('/editor')).toContain('1 integrity case needs its next step')
    expect(await editor.get(`${at}?letter=explain`)).toContain('The first secret title')
    const letter = { to: `a${(await env.DB.prepare('SELECT id FROM authors WHERE submission_id = ? LIMIT 1').bind(paper).first<{ id: number }>())!.id}`, name: '', email: '', subject: 'A question', next: '2030-01-01' }
    await editor.post(`${at}/letter`, { ...letter, body: 'Hello [Describe the concern in neutral words.]' }, 400)
    await editor.post(`${at}/letter`, { ...letter, body: 'First part.\n\nSecond part.' })
    const mail = await lastMail('author@example.org')
    expect(mail.subject).toBe('A question')
    expect(JSON.parse(mail.body).letter).toContain('Second part.')
    const page = await editor.get(at)
    for (const x of ['originals.pdf', 'Second part.', 'Done', 'The authors sent the originals.']) expect(page).toContain(x)
    await chief.post(`/editor/submissions/${paper}/delete`, {}, 409)
    await editor.post(`${at}/close`, { outcome: 'mistake', body: 'The wrong file was used.' })
    await editor.post(`${at}/entry`, { body: 'More', next: '' }, 409)
    expect(await editor.get(at)).toContain('An honest mistake, put right')
    await editor.post(`${at}/reopen`, { body: 'New evidence' })
  })
  it('hides a case from those who should not see it', async () => {
    const k = await open(chief, { title: 'About the second editor', about: String(await user('second@example.org')), owner: String(await user('editor@example.org')) })
    const hidden = await open(chief, { kind: 'complaint', title: 'Only for the chief', restricted: '1' })
    await second.get(`/editor/cases/${k}`, 404)
    await second.post(`/editor/cases/${k}/entry`, { body: 'x', next: '' }, 404)
    expect(await second.get('/editor/cases')).not.toContain('About the second editor')
    await editor.get(`/editor/cases/${k}`)
    await editor.get(`/editor/cases/${hidden}`, 404)
    await editor.post('/editor/cases', { kind: 'other', title: 'x', concern: 'y', source: 'editor', submission: '', owner: '', about: String(await user('editor@example.org')) }, 403)
    // The administrator is an author of this paper, so even they may not see it
    await env.DB.prepare("UPDATE authors SET email = 'admin@example.org' WHERE submission_id = ? AND email = 'x@example.org'").bind(other).run()
    const own = await open(editor, { title: 'The chief wrote it', submission: String(other) })
    await chief.get(`/editor/cases/${own}`, 404)
    for (const c of [author, reviewer, officer]) await c.get('/editor/cases', 403)
    const log = await chief.get('/editor/log')
    expect(log).toContain(`Integrity case ${k} opened`)
    expect(log).not.toContain('About the second editor')
  })
  it('reports a year without names', async () => {
    const year = new Date(Date.now() + 5 * 3_600_000).getUTCFullYear()
    const page = await officer.get('/publisher/office/integrity')
    expect(page).toContain('Fewer than 3')
    for (const secret of ['secret title', 'Sana', 'One picture twice', 'reviewer@']) expect(page).not.toContain(secret)
    const reader = new Client()
    await reader.get(`/integrity/${year}`, 404)
    await officer.post(`/editor/integrity/${year}/publish`, {}, 403)
    await editor.post(`/editor/integrity/${year}/publish`, {}, 403)
    await chief.post(`/editor/integrity/${year}/publish`)
    expect(await reader.get(`/integrity/${year}`)).toMatch(/Cases opened<\/dt><dd>4</)
    expect(await reader.get('/')).toContain(`/integrity/${year}`)
    await chief.post(`/editor/integrity/${year}/hide`)
    expect(await reader.get('/')).not.toContain(`/integrity/${year}`)
    await officer.get('/editor/integrity', 403)
  })
})
