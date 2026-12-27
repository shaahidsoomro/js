import { applyD1Migrations } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { crossref } from '../src/plugins/crossref'
import { admin, Client, docx, idIn, lastMail, manuscript, pdf, person, produce } from './helpers'

let chief: Client, author: Client, copyeditor: Client, stranger: Client, issue: number
const scalar = <T>(sql: string, ...v: unknown[]) => env.DB.prepare(sql).bind(...v).first<T>()
const accept = async (title: string) => {
  const id = idIn(await author.post('/submit', manuscript({ title })))
  await chief.post(`/editor/submissions/${id}/decide`, { decision: 'accept', message: 'Yes' })
  return id
}
const publish = (id: number, fields = {}, status = 303) => chief.post(`/editor/submissions/${id}/production`, { issue: String(issue), ...fields }, status)

beforeAll(async () => {
  // A database that was in use before this version, with a file attached to a review
  const at = env.MIGRATIONS.findIndex((m) => m.name.startsWith('0004'))
  await applyD1Migrations(env.DB, env.MIGRATIONS.slice(0, at))
  await env.DB.batch(["INSERT INTO users (id, email, given_name, family_name, created_at) VALUES (900, 'old@example.org', 'O', 'L', '2026')", "INSERT INTO submissions (id, submitter_id, section_id, title, abstract, keywords, refs, note, status, submitted_at, updated_at) VALUES (900, 900, 1, 'Old', 'a', 'k', '', '', 'accepted', '2026', '2026')",
    "INSERT INTO files (id, submission_id, kind, r2_key, name, mime, size, created_at) VALUES (900, 900, 'review', 'k', 'n', 'm', 1, '2026')", "INSERT INTO reviews (submission_id, reviewer_id, round, due_at, invited_at, file_id) VALUES (900, 900, 1, '2026', '2026', 900)"].map((q) => env.DB.prepare(q)))
  await applyD1Migrations(env.DB, env.MIGRATIONS)
  chief = await admin()
  ;[author, copyeditor, stranger] = [await person(chief, 'author@example.org'), await person(chief, 'copy@example.org', { is_copyeditor: '1' }), await person(chief, 'stranger@example.org', { is_copyeditor: '1' })]
  issue = idIn(await chief.post('/editor/issues', { volume: '3', number: '2', year: '2027' }))
  // Published through its first article, so that later ones go live at once
  const first = await accept('First')
  await produce(chief, author, first)
  await publish(first)
  await chief.post(`/editor/issues/${issue}/publish`)
})
afterEach(() => { vi.restoreAllMocks() })

describe('upgrade', () => {
  it('keeps files, review attachments and accepted work', async () => {
    expect(await scalar('SELECT r.file_id, f.name, s.stage FROM reviews r JOIN files f ON f.id = r.file_id JOIN submissions s ON s.id = r.submission_id WHERE r.submission_id = 900')).toEqual({ file_id: 900, name: 'n', stage: 'copyediting' })
    expect((await env.DB.prepare('PRAGMA foreign_key_check').all()).results).toEqual([])
  })
})

describe('copyediting and proofs', () => {
  it('moves between copyeditor and author until the proof is approved', async () => {
    const id = await accept('Edited paper')
    const staff = String((await scalar<{ id: number }>("SELECT id FROM users WHERE email = 'copy@example.org'"))!.id)
    const send = `/production/${id}/send`
    const reply = `/production/${id}/reply`
    await copyeditor.get(`/production/${id}`, 404)
    await chief.post(`/editor/submissions/${id}/stage`, { from: 'copyediting', stage: 'copyediting', staff })
    expect((await lastMail('copy@example.org')).body).toContain(`/production/${id}`)
    expect(await copyeditor.get('/dashboard')).toContain('Edited paper')
    await copyeditor.get(`/production/${id}`)
    await copyeditor.get(`/editor/submissions/${id}`, 403)
    const file = await scalar<{ id: number }>("SELECT id FROM files WHERE submission_id = ? AND kind = 'manuscript'", id)
    await copyeditor.get(`/files/${file!.id}`)
    await stranger.get(`/production/${id}`, 404)
    await stranger.get(`/files/${file!.id}`, 404)
    await stranger.post(send, { stage: 'copyediting', file: docx() }, 404)

    await author.post(reply, { stage: 'copyedit_author' }, 409)
    await copyeditor.post(send, { stage: 'copyediting', file: docx(), note: 'Is table 2 yours?' })
    await copyeditor.post(send, { stage: 'copyediting', file: docx() }, 409)
    expect((await lastMail('author@example.org')).body).toContain('Is table 2 yours?')
    expect(await author.get(`/submissions/${id}`)).toContain('Check the copyedited file')
    await author.post(reply, { stage: 'copyedit_author', note: 'Yes, mine' })
    expect(await copyeditor.get(`/production/${id}`)).toContain('Yes, mine')
    await copyeditor.post(send, { stage: 'typesetting', file: docx() }, 400)
    await copyeditor.post(send, { stage: 'typesetting', file: pdf() })
    expect(await author.post(reply, { stage: 'proof_author' }, 400)).toMatch(/either list corrections/)
    await author.post(reply, { stage: 'proof_author', approved: '1', note: 'p. 2, line 4' }, 400)
    await author.post(reply, { stage: 'proof_author', note: 'p. 2, line 4' })
    await copyeditor.post(send, { stage: 'typesetting', file: pdf('second.pdf') })
    expect(await publish(id, {}, 409)).toMatch(/approve the proof/)
    // An old form cannot undo what happened since
    await chief.post(`/editor/submissions/${id}/stage`, { from: 'copyediting', stage: 'copyediting' }, 409)
    await author.post(reply, { stage: 'proof_author', approved: '1' })
    expect(await publish(id)).toContain('ok=live')
  })
})

describe('plugins', () => {
  const plugin = (id: string, fields = {}, status = 303) => chief.post(`/editor/plugins/${id}`, { on: '1', ...fields }, status)

  it('are for administrators, check their settings and switch off fully', async () => {
    await author.get('/editor/plugins', 403)
    await author.post('/editor/plugins/fees', { on: '1' }, 403)
    await chief.post('/editor/plugins/nothing', {}, 404)
    expect(await plugin('crossref', {}, 400)).toMatch(/DOI prefix is required/)
    await plugin('crossref', { crossref_prefix: '11.5' }, 400)
    await plugin('social', { social_facebook: 'javascript:alert(1)' }, 400)
    expect(await new Client().get('/')).toContain('https://www.instagram.com/pakanthro')
    await chief.post('/editor/plugins/social')
    expect(await new Client().get('/')).not.toContain('instagram.com')
    await chief.post('/editor/payments/1', { action: 'paid' }, 404)
    const policy = async () => (await new Client().fetch('/')).headers.get('content-security-policy')
    expect(await policy()).not.toContain('cloudflareinsights')
    await plugin('analytics', { analytics_token: 'a'.repeat(32) })
    expect(await policy()).toContain("script-src 'self' https://static.cloudflareinsights.com")
    await chief.post('/editor/plugins/analytics')
  })

  it('collects a fee, checks it and only then publishes', async () => {
    expect(await new Client().get('/p/guidelines')).toContain('charges no submission')
    await plugin('fees', { fees_amount: '15000', fees_currency: 'PKR', fees_bank: 'IBAN PK00 TEST' })
    expect(await new Client().get('/p/guidelines')).toContain('PKR 15000')
    const id = await accept('Paid paper')
    expect((await lastMail('author@example.org')).body).toContain('PKR 15000')
    await produce(chief, author, id)
    expect(await author.get(`/submissions/${id}`)).toContain('IBAN PK00 TEST')
    expect(await publish(id, {}, 409)).toMatch(/fee has not been paid/)
    await stranger.post(`/payments/${id}`, { action: 'sent', reference: 'x' }, 404)
    await author.post(`/payments/${id}`, { action: 'sent', reference: 'TX-1', file: new File(['x'], 'slip.exe') }, 400)
    await author.post(`/payments/${id}`, { action: 'sent', reference: 'TX-1', file: new File(['x'], 'slip.png') })
    await author.post(`/payments/${id}`, { action: 'sent', reference: 'TX-2' }, 409)
    await author.post(`/editor/payments/${id}`, { action: 'paid' }, 403)
    expect(await chief.get(`/editor/submissions/${id}`)).toContain('TX-1')
    await chief.post(`/editor/payments/${id}`, { action: 'paid' })
    expect(await publish(id)).toContain('ok=live')

    const waived = await accept('Waived paper')
    await produce(chief, author, waived)
    await author.post(`/payments/${waived}`, { action: 'waiver', reason: 'Student' })
    await chief.post(`/editor/payments/${waived}`, { action: 'waived' })
    expect(await publish(waived)).toContain('ok=live')
    await chief.post('/editor/plugins/fees')
    expect(await new Client().get('/p/guidelines')).toContain('charges no submission')
  })

  it('gives a DOI on publication and registers it, trying again after a failure', async () => {
    await plugin('crossref', { crossref_prefix: '10.5555', crossref_test: '1' })
    const id = await accept('Paper with <DOI> & more')
    await produce(chief, author, id)
    await publish(id, { pages: '1-9' })
    const doi = `10.5555/jihss.v3i2.${id}`
    expect(await new Client().get(`/article/${id}`)).toContain(`https://doi.org/${doi}`)
    expect(await new Client().get(`/search?q=${encodeURIComponent(doi)}`)).toContain('Paper with')

    const settings = { crossref_prefix: '10.5555', crossref_test: '1', site_url: 'https://journal.test', issn_online: '2049-3630', name: 'J', acronym: 'JIHSS', publisher: 'P', contact_email: 'j@example.org', licence_url: 'https://creativecommons.org/licenses/by/4.0/' }
    const state = () => scalar<{ status: string; message: string }>('SELECT status, message FROM doi_deposits WHERE submission_id = ?', id)
    const answers = [() => new Response('', { status: 401 }), () => new Response('<html>Busy</html>'), () => new Response('<doi_batch_diagnostic><failure_count>1</failure_count><msg>Bad title</msg></doi_batch_diagnostic>'), () => new Response('<doi_batch_diagnostic><failure_count>0</failure_count><msg>Successfully added</msg></doi_batch_diagnostic>')]
    const sent = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => answers.shift()!())
    const tick = async (secrets = true) => {
      await env.DB.prepare("UPDATE doi_deposits SET next_at = '2000'").run()
      await crossref.tick!({ ...env, ...(secrets ? { CROSSREF_USER: 'u', CROSSREF_PASSWORD: 'secret' } : {}) }, settings)
    }
    await tick(false)
    expect(sent).not.toHaveBeenCalled()
    await tick()
    expect(await state()).toEqual({ status: 'queued', message: 'Crossref did not accept the user name and password.' })
    await tick()
    expect((await state())!.status).toBe('queued')
    await tick()
    expect(await state()).toEqual({ status: 'queued', message: 'Bad title' })
    await tick()
    expect((await state())!.status).toBe('registered')
    const [url, init] = sent.mock.lastCall! as [string, RequestInit]
    expect(url).toBe('https://test.crossref.org/v2/deposits')
    const form = init.body as FormData
    expect([form.get('usr'), form.get('operation')]).toEqual(['u', 'doMDUpload'])
    const body = await (form.get('mdFile') as unknown as File).text()
    for (const part of [`<doi>${doi}</doi>`, `<resource>https://journal.test/article/${id}</resource>`, 'Paper with &#60;DOI&#62; &#38; more', '<first_page>1</first_page>']) expect(body).toContain(part)
    await tick()
    expect(sent).toHaveBeenCalledTimes(4)

    // A later correction is sent again, but the registered DOI stays
    await chief.post(`/editor/submissions/${id}/edit`, manuscript({ title: 'Corrected title' }))
    expect((await state())!.status).toBe('queued')
    expect(await publish(id, { doi: '10.5555/other', pages: '1-9' }, 409)).toMatch(/cannot change/)
    expect(await chief.get(`/editor/submissions/${id}`)).toContain('DOI registration')
  })
})
