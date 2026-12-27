import { env } from 'cloudflare:workers'
import { beforeAll, describe, expect, it } from 'vitest'
import { admin, Client, idIn, lastMail, manuscript, person, prepare } from './helpers'

const PNG = (mark: string) => new File([Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), mark], 'a.png')
const SETUP = '/editor/certificates'
const NAMES = { cert_chief: 'Dr. Chief One', cert_official: 'Prof. Official', cert_official_title: 'President' }

describe('footer', () => {
  it('names who made the site', async () => {
    await prepare()
    expect(await new Client().get('/')).toMatch(/Maintained by <a href="https:\/\/www\.mentisera\.pk"[^>]*>MENTISERA<\/a>/)
  })
  it('names the publisher and how to reach it', async () => {
    const page = await new Client().get('/')
    for (const x of ['Pakistan Anthropological Association (PAA)</a>', 'https://pakanthro.org/about', 'mailto:journal@pakanthro.org"', 'mailto:info@pakanthro.org', 'tel:+92512765174', 'Office No. 7 &amp; 9', 'certificate no. CRRFA/ICT/428 of 2025', 'href="/publisher"']) expect(page).toContain(x)
    expect(await new Client().get('/publisher')).toContain('info@pakanthro.org')
  })
})

describe('certificates for reviewers', () => {
  let chief: Client, author: Client, reviewer: Client, other: Client, editor: Client, paper: number, review: number, base: string
  const count = () => env.DB.prepare('SELECT COUNT(*) AS n FROM certificates').first<number>('n')
  const latest = async () => (await env.DB.prepare('SELECT * FROM certificates ORDER BY id DESC LIMIT 1').first<{ id: number; title: string; signers: string }>())!
  const year = new Date(Date.now() + 5 * 3_600_000).getUTCFullYear()
  beforeAll(async () => {
    await prepare(); chief = await admin()
    author = await person(chief, 'author@example.org', { is_editor: '1' })
    reviewer = await person(chief, 'reviewer@example.org', { is_reviewer: '1' })
    other = await person(chief, 'other@example.org', { is_reviewer: '1' })
    editor = await person(chief, 'editor@example.org', { is_editor: '1' })
    paper = idIn(await author.post('/submit', manuscript({ title: 'A secret title' })))
    const who = (await env.DB.prepare("SELECT id FROM users WHERE email = 'reviewer@example.org'").first<number>('id'))!
    await chief.post(`/editor/submissions/${paper}/invite`, { reviewer: String(who), days: '21' })
    review = (await env.DB.prepare('SELECT id FROM reviews').first<number>('id'))!
    base = `/editor/submissions/${paper}/reviews/${review}/certificate`
  })

  it('needs a finished review, and someone to sign', async () => {
    await editor.get(base, 404)
    await reviewer.post(`/reviews/${review}/reply`, { reply: 'accept' })
    await reviewer.post(`/reviews/${review}/complete`, { recommendation: 'minor', comments_author: 'Good.', comments_editor: '' })
    expect(await editor.get(`/editor/submissions/${paper}`)).toContain(base)
    expect(await editor.get(base)).toContain('ask an administrator')
    await editor.post(base, { name: 'Dr. R', affiliation: '' }, 409)
    await editor.get(SETUP, 403)
    await editor.post(SETUP, NAMES, 403)
    await chief.post(SETUP, { ...NAMES, chief_image: new File(['<svg/>'], 'a.png') }, 400)
    await chief.post(SETUP, { ...NAMES, chief_image: PNG('x'.repeat(101 * 1024)) }, 413)
    await chief.post(SETUP, { ...NAMES, chief_image: PNG('first'), seal_image: PNG('seal') })
    expect(await chief.get(`${SETUP}/example`)).toContain('/brand.svg#logo')
    await chief.post(SETUP, { ...NAMES, logo_image: PNG('x'.repeat(101 * 1024)) }, 413)
    await chief.post(SETUP, { ...NAMES, logo_image: PNG('logo') })
    expect(await chief.get(`${SETUP}/example`)).toMatch(/alt="Logo"[^]*PREVIEW/)
  })
  it('is issued once, tells the reviewer, and keeps the title to itself', async () => {
    expect(await editor.post(`${base}/preview`, { name: 'Dr. <b>R</b>', affiliation: 'X' }, 200)).toContain('Dr. &lt;b&gt;R&lt;/b&gt;')
    expect(await count()).toBe(0)
    await editor.post(base, { name: 'Dr. R', affiliation: 'X', show_title: '1' }, 400)
    await editor.post(base, { name: 'Dr. Rana Reviewer', affiliation: 'Example University' })
    const k = await latest()
    expect((await lastMail('reviewer@example.org')).body).toContain(`/certificates/${k.id}`)
    const page = await reviewer.get(`/certificates/${k.id}`)
    for (const part of ['Dr. Rana Reviewer', 'Example University', 'Withheld for confidentiality', `JIHSS-PR-${year}-${String(k.id).padStart(4, '0')}`, 'Dr. Chief One', 'President', 'Email: journal@pakanthro.org | Tel']) expect(page).toContain(part)
    expect(page).toMatch(/^<!DOCTYPE html>/)
    expect(page).not.toMatch(/A secret title|PREVIEW|org\.pk/)
    expect(await reviewer.get('/dashboard')).toContain(`/certificates/${k.id}`)
    expect(await reviewer.get(`/reviews/${review}`)).toContain('Open your certificate')
  })
  it('opens only for its reviewer and for editors who did not write the paper', async () => {
    const k = await latest()
    const image = JSON.parse(k.signers).chief_image
    await editor.get(`/certificates/${k.id}`)
    for (const c of [author, other]) await c.get(`/certificates/${k.id}`, 404)
    await author.get(base, 403)
    await other.get(`/certificates/images/${image}`, 404)
    expect(await reviewer.get(`/certificates/images/${image}`)).toContain('first')
    expect(await reviewer.get(`/certificates/images/${JSON.parse(k.signers).logo_image}`)).toContain('logo')
    expect((await new Client().fetch(`/certificates/${k.id}`)).status).toBe(302)
    expect((await new Client().fetch(`/certificates/images/${image}`)).status).toBe(302)
  })
  it('keeps the signature it was issued with, and can be corrected', async () => {
    const k = await latest()
    await chief.post(SETUP, { ...NAMES, cert_chief: 'Dr. Chief Two', chief_image: PNG('second'), seal_image_remove: '1' })
    await env.DB.prepare("UPDATE submissions SET status = 'declined' WHERE id = ?").bind(paper).run()
    await editor.post(base, { name: 'Prof. Rana Reviewer', affiliation: '', show_title: '1' })
    expect(await count()).toBe(1)
    const page = await reviewer.get(`/certificates/${k.id}`)
    for (const part of ['Prof. Rana Reviewer', 'A secret title', 'Dr. Chief One', 'Seal of the association']) expect(page).toContain(part)
    expect(await reviewer.get(`/certificates/images/${JSON.parse(k.signers).chief_image}`)).toContain('first')
  })
  it('comes back from the trash with its paper, and never reuses a number', async () => {
    const k = await latest()
    const to = await chief.post(`/editor/submissions/${paper}/delete`)
    await reviewer.get(`/certificates/${k.id}`, 404)
    await chief.post(`/editor/undo/${/undo=([0-9a-f-]+)/.exec(to)![1]}`)
    await reviewer.get(`/certificates/${k.id}`)
    await editor.post(`${base}/withdraw`)
    await reviewer.get(`/certificates/${k.id}`, 404)
    await editor.post(`${base}/withdraw`, {}, 409)
    await editor.post(base, { name: 'Dr. R', affiliation: '' })
    expect((await latest()).id).toBe(k.id + 1)
    // The old picture goes once no certificate shows it
    await chief.post(SETUP, NAMES)
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM certificate_images').first('n')).toBe(2)
  })
  it('does not list certificates to an administrator who wrote the paper', async () => {
    expect(await chief.get(SETUP)).toContain(`/editor/submissions/${paper}`)
    await env.DB.prepare("UPDATE users SET is_admin = 1 WHERE email = 'author@example.org'").run()
    expect(await author.get(SETUP)).toContain('No certificate has been issued yet')
  })
})
