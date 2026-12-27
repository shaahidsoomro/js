// Certificates for reviewers. An editor issues one for a finished review; only that reviewer and the editors can open it.
import { type Context, Hono } from 'hono'
import { html } from 'hono/html'
import type { FC } from 'hono/jsx'
import { type App, type C, type Review, type Settings, type User, UserError } from '../types'
import { handled, isAuthor, isEditor, origin } from '../lib/access'
import { adminOnly, editorOnly, me, signedIn } from '../lib/auth'
import { all, logEvent, now, one, run } from '../lib/db'
import { countryName, id, readForm, text } from '../lib/form'
import { mail, nameOf } from '../lib/mail'
import { inPakistan } from '../lib/text'
import { Office } from '../views/office'
import { Check, Field, When } from '../views/ui'

export const certificates = new Hono<App>()
certificates.use('/certificates/*', signedIn)
certificates.use('/editor/submissions/:id/reviews/:review/certificate', editorOnly)
certificates.use('/editor/submissions/:id/reviews/:review/certificate/*', editorOnly)
for (const p of ['/editor/certificates', '/editor/certificates/*']) certificates.use(p, adminOnly)

interface Signers { chief: string; official: string; official_title: string; chief_image: number; official_image: number; seal_image: number; /** Certificates from before 28 December 2026 have none, and show the usual logo. */ logo_image?: number }
interface Certificate { id: number; submission_id: number; reviewer_id: number; round: number; name: string; affiliation: string; title: string; completed_on: string; issued_on: string; signers: string }
const IMAGES = [['logo_image', 'Logo'], ['chief_image', 'Signature of the editor-in-chief'], ['official_image', 'Signature of the second person'], ['seal_image', 'Seal of the association']] as const
/** SQL: the pictures that a certificate (k) shows. */
const SHOWN = IMAGES.map(([key]) => `json_extract(k.signers, '$.${key}')`).join(', ')
const signersOf = (s: Settings): Signers => ({ chief: s.cert_chief ?? '', official: s.cert_official ?? '', official_title: s.cert_official_title ?? '', chief_image: Number(s.cert_chief_image) || 0, official_image: Number(s.cert_official_image) || 0, seal_image: Number(s.cert_seal_image) || 0, logo_image: Number(s.cert_logo_image) || 0 })
const isReady = (s: Settings) => !!(s.cert_chief && s.cert_official && s.cert_official_title)
const numberOf = (c: C, k: Pick<Certificate, 'id' | 'issued_on'>) => `${c.get('practice') ? 'PRACTICE' : c.get('settings').acronym || 'JOURNAL'}-PR-${k.issued_on.slice(0, 4)}-${k.id ? String(k.id).padStart(4, '0') : '0000'}`
/** The certificate is in English, with dates as in "December 28, 2026". */
const long = (day: string) => new Date(day).toLocaleDateString('en-US', { month: 'long', day: '2-digit', year: 'numeric', timeZone: 'UTC' })
const today = () => inPakistan(new Date()).date

const Corner = () => <g id="corner"><path d="M9.5 25V9.5H25" stroke="#a98435" stroke-width="1.1" /><path d="M12 21C12 15.5 15.5 12 21 12M12 17.5C15 17.5 17.5 15 17.5 12" stroke="#a98435" stroke-width=".45" /><path d="M14 12l2 2-2 2-2-2z" fill="#14233f" /><circle cx="22.8" cy="12" r=".7" fill="#a98435" /><circle cx="12" cy="22.8" r=".7" fill="#a98435" /></g>
const Picture: FC<{ image: number; alt: string }> = ({ image, alt }) => (image ? <img src={`/certificates/images/${image}`} alt={alt} /> : null)

function sheet(c: C, k: Certificate, back: string, sample = false) {
  const s = c.get('settings')
  const by: Signers = JSON.parse(k.signers)
  const journal = `${s.name} (${s.acronym})`
  const publisher = `${s.publisher} (PAA)`
  const address = (s.address ?? '').split('\n').map((l) => l.trim()).filter((l) => l && l !== s.publisher).join(', ')
  c.header('cache-control', 'private, no-store')
  c.header('x-robots-tag', 'noindex')
  return c.html(html`<!DOCTYPE html>${<html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>{`Certificate ${numberOf(c, k)}`}</title><link rel="icon" href="/icon.svg" /><link rel="stylesheet" href="/certificate.css" /><script src="/certificate.js" defer></script></head><body>
    <aside class="tools" aria-label="Certificate"><button type="button" id="print">Print / Save as PDF</button><p>In the print window, choose <strong>Landscape</strong> and <strong>A4</strong>, and turn on <strong>Background graphics</strong>.</p>{back && <a href={back}>Back</a>}</aside>
    <div class="scroll" tabindex={0} role="region" aria-label="Certificate"><main class="sheet">
      <svg class="watermark" viewBox="0 0 297 210" aria-hidden="true"><g transform="translate(148.5 108)" fill="none" stroke="#14233f" opacity=".045"><circle r="58" stroke-width="1.2" /><circle r="55" stroke-width=".4" /><circle r="40" stroke-width=".4" /><circle r="38" stroke-width="1" /><circle r="47.5" stroke-width="5" stroke-dasharray="1 5.217" /></g></svg>
      <svg class="frame" viewBox="0 0 297 210" aria-hidden="true" fill="none"><defs><Corner /></defs><rect x="6" y="6" width="285" height="198" stroke="#14233f" stroke-width="1.4" /><rect x="9.5" y="9.5" width="278" height="191" stroke="#a98435" stroke-width=".45" />
        <use href="#corner" /><use href="#corner" transform="matrix(-1 0 0 1 297 0)" /><use href="#corner" transform="matrix(1 0 0 -1 0 210)" /><use href="#corner" transform="matrix(-1 0 0 -1 297 210)" /></svg>
      <div class="content" id="content">
        <header>{by.logo_image ? <div class="logo"><Picture image={by.logo_image} alt="Logo" /></div> : <svg class="logo" aria-hidden="true"><use href="/brand.svg#logo" /></svg>}<p class="association">{publisher}</p><p class="journal">{journal}</p><p class="access">Peer-Reviewed | Open Access</p></header>
        <div><h1>CERTIFICATE OF RECOGNITION</h1><p class="subtitle">Peer Review Service</p></div>
        <section class="body"><p>This is to certify that</p><p class="name" dir="auto">{k.name}</p>{k.affiliation && <p class="place" dir="auto">{k.affiliation}</p>}
          <p class="text">has served as an independent peer reviewer for the {journal}, published by the {publisher}.</p><p class="text">In recognition of your rigorous, double-anonymized evaluation and constructive scholarly feedback on the following manuscript:</p>
          <div class="details"><p class="title"><span class="label">Manuscript Title:</span>{' '}{k.title ? <span dir="auto">"{k.title}"</span> : 'Withheld for confidentiality'}</p><div class="row"><p><span class="label">Submission ID:</span> {k.submission_id}</p><p><span class="label">Review Completed:</span> {long(k.completed_on)}</p></div></div>
          <p class="text">Your expertise and dedication uphold the academic integrity of the journal and advance scholarship in anthropology, its allied branches, and the integrative humanities and social sciences.</p></section>
        <section class="signing"><div><div class="sign"><Picture image={by.chief_image} alt={`Signature of ${by.chief}`} /></div><div class="line"></div><p class="who">{by.chief}</p><p>Editor-in-Chief</p><p>{journal}</p></div>
          <div><div class="seal"><Picture image={by.seal_image} alt="Seal of the association" /></div><p><span class="label">Certificate No.:</span> {numberOf(c, k)}</p><p><span class="label">Date of Issue:</span> {long(k.issued_on)}</p></div>
          <div><div class="sign"><Picture image={by.official_image} alt={`Signature of ${by.official}`} /></div><div class="line"></div><p class="who">{by.official}</p><p>{by.official_title}</p><p>{publisher}</p></div></section>
        <footer>{s.publisher_registration && <p>{s.publisher_registration}</p>}<p>{address}</p><p>{[s.contact_email && `Email: ${s.contact_email}`, s.phone && `Tel: ${s.phone}`].filter(Boolean).join(' | ')}</p></footer>
      </div>{(sample || !!c.get('practice')) && <p class="sample">{sample ? 'PREVIEW' : 'PRACTICE'}</p>}</main></div></body></html>}`)
}

// ---------- To open one ----------
certificates.get('/certificates/images/:id', async (c) => {
  const u = me(c)
  const image = await one<{ mime: string; data: string }>(c.env.DB, `SELECT mime, data FROM certificate_images i WHERE id = ?1 AND (?2 = 1 OR EXISTS (SELECT 1 FROM certificates k WHERE k.reviewer_id = ?3 AND i.id IN (${SHOWN})))`, id(c), isEditor(u) ? 1 : 0, u.id)
  if (!image) throw new UserError('This picture was not found.', 404)
  return new Response(Buffer.from(image.data, 'base64'), { headers: { 'content-type': image.mime, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' } })
})
certificates.get('/certificates/:id', async (c) => {
  const u = me(c)
  const k = await one<Certificate & { submitter_id: number }>(c.env.DB, 'SELECT k.*, s.submitter_id FROM certificates k JOIN submissions s ON s.id = k.submission_id WHERE k.id = ?', id(c))
  // An editor who wrote the paper must not learn who reviewed it
  const mine = k?.reviewer_id === u.id
  if (!k || (!mine && (!isEditor(u) || await isAuthor(c.env.DB, u, { id: k.submission_id, submitter_id: k.submitter_id })))) throw new UserError('This certificate was not found.', 404)
  return sheet(c, k, mine ? '/dashboard' : `/editor/submissions/${k.submission_id}`)
})

// ---------- To issue one ----------
const OPEN = ['submitted', 'in_review', 'revisions']
async function finished(c: C) {
  const s = await handled(c)
  const r = await one<Review>(c.env.DB, "SELECT * FROM reviews WHERE id = ? AND submission_id = ? AND status = 'completed'", id(c, 'review'), s.id)
  if (!r) throw new UserError('A certificate needs a finished review.', 404)
  if (r.reviewer_id === me(c).id) throw new UserError('This is your own review, so another editor must issue the certificate.', 403)
  const [reviewer, issued] = await Promise.all([one<User>(c.env.DB, 'SELECT * FROM users WHERE id = ?', r.reviewer_id), one<Certificate>(c.env.DB, 'SELECT * FROM certificates WHERE submission_id = ? AND reviewer_id = ? AND round = ?', s.id, r.reviewer_id, r.round)])
  return { s, r, reviewer: reviewer!, issued, base: `/editor/submissions/${s.id}/reviews/${r.id}/certificate` }
}
async function filled(c: C, { s, r, issued }: Awaited<ReturnType<typeof finished>>): Promise<Certificate> {
  if (!isReady(c.get('settings'))) throw new UserError('First, an administrator has to say who signs certificates.', 409)
  const f = await readForm(c)
  if (f.show_title === '1' && OPEN.includes(s.status)) throw new UserError('The title can be printed only after the final decision on the paper.')
  return { id: issued?.id ?? 0, submission_id: s.id, reviewer_id: r.reviewer_id, round: r.round, name: text(f, 'name', 'Name', { max: 160 }), affiliation: text(f, 'affiliation', 'Affiliation', { max: 300, optional: true }).replace(/\s+/g, ' '),
    title: f.show_title === '1' ? s.title : '', completed_on: r.completed_at!.slice(0, 10), issued_on: issued?.issued_on ?? today(), signers: issued?.signers ?? JSON.stringify(signersOf(c.get('settings'))) }
}
certificates.get('/editor/submissions/:id/reviews/:review/certificate', async (c) => {
  const { s, r, reviewer, issued, base } = await finished(c)
  const open = OPEN.includes(s.status)
  return c.html(<Office c={c} title="Certificate"><nav class="crumbs" aria-label="Breadcrumb"><a href={`/editor/submissions/${s.id}`}>{s.title}</a></nav>
    <div class="page-head"><div><h1>Certificate for {nameOf(reviewer)}</h1><p class="muted">Review of round {r.round}, completed on <When at={r.completed_at!} /></p></div>{issued && <a class="button" href={`/certificates/${issued.id}`}>Open the certificate</a>}</div>
    {!isReady(c.get('settings')) ? <p class="warning">Certificates cannot be issued yet, because nobody is named to sign them. {me(c).is_admin ? <a href="/editor/certificates">Set up certificates</a> : 'Please ask an administrator to set them up.'}</p>
      : <form method="post" class="panel fields">{issued && <p>Issued as <strong>{numberOf(c, issued)}</strong> on <When at={issued.issued_on} />. You can correct it here. The number, the date and the signatures stay the same.</p>}
        <Field label="Name on the certificate" name="name" value={issued?.name ?? nameOf(reviewer)} max={160} hint="Add a title such as Dr. or Prof. if you know that it is right." /><Field label="Affiliation" name="affiliation" value={issued?.affiliation ?? [reviewer.affiliation, countryName(reviewer.country)].filter(Boolean).join(', ')} max={300} optional hint="Department, university, country" />
        {open ? <p class="muted">The title of the manuscript is withheld, because the final decision has not been made. The submission ID is printed.</p> : <><Check name="show_title" checked={!!issued?.title} label="Print the title of the manuscript" /><p class="muted">Without this, the certificate says that the title is withheld for confidentiality. With it, anyone who sees the certificate learns who reviewed the paper, so ask the reviewer first.</p></>}
        <div class="row"><button class="button">{issued ? 'Save the correction' : 'Issue it and tell the reviewer'}</button><button class="button quiet" formaction={`${base}/preview`} formtarget="_blank">Preview</button></div></form>}
    {issued && <form method="post" action={`${base}/withdraw`} class="panel" data-confirm="Withdraw this certificate? The reviewer can no longer open it, and its number is not used again."><button class="button danger">Withdraw this certificate</button></form>}</Office>)
})
certificates.post('/editor/submissions/:id/reviews/:review/certificate/preview', async (c) => sheet(c, await filled(c, await finished(c)), '', true))
certificates.post('/editor/submissions/:id/reviews/:review/certificate', async (c) => {
  const x = await finished(c)
  const k = await filled(c, x)
  const db = c.env.DB
  if (x.issued) {
    await db.batch([db.prepare('UPDATE certificates SET name = ?, affiliation = ?, title = ? WHERE id = ?').bind(k.name, k.affiliation, k.title, x.issued.id), logEvent(db, x.s.id, me(c).id, `Certificate corrected: ${nameOf(x.reviewer)}`)])
    return c.redirect(`${x.base}?ok=saved`, 303)
  }
  const made = await one<{ id: number }>(db, 'INSERT INTO certificates (submission_id, reviewer_id, round, name, affiliation, title, completed_on, issued_on, signers, issued_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING id', k.submission_id, k.reviewer_id, k.round, k.name, k.affiliation, k.title, k.completed_on, k.issued_on, k.signers, me(c).id)
  if (!made) throw new UserError('This certificate was issued a moment ago. Please reload the page.', 409)
  await db.batch([logEvent(db, x.s.id, me(c).id, `Certificate issued: ${nameOf(x.reviewer)}`), ...(x.reviewer.disabled ? [] : [mail(db, x.reviewer, 'certificate', { title: x.s.title, id: String(x.s.id) }, `${origin(c)}/certificates/${made.id}`)])])
  return c.redirect(`${x.base}?ok=certified`, 303)
})
certificates.post('/editor/submissions/:id/reviews/:review/certificate/withdraw', async (c) => {
  const { s, reviewer, issued, base } = await finished(c)
  if (!issued) throw new UserError('This certificate was withdrawn already.', 409)
  await c.env.DB.batch([c.env.DB.prepare('DELETE FROM certificates WHERE id = ?').bind(issued.id), logEvent(c.env.DB, s.id, me(c).id, `Certificate withdrawn: ${nameOf(reviewer)}`)])
  return c.redirect(`${base}?ok=saved`, 303)
})

// ---------- Who signs, and the list ----------
const MAX_IMAGE = 100 * 1024
async function readImage(value: unknown, label: string) {
  if (!(value instanceof File) || !value.size) return null
  if (value.size > MAX_IMAGE) throw new UserError(`${label}: the picture is larger than 100 KB. About 700 pixels wide is enough.`, 413)
  const b = Buffer.from(await value.arrayBuffer())
  const mime = b.subarray(0, 8).equals(Buffer.from('\x89PNG\r\n\x1a\n', 'latin1')) ? 'image/png' : b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ? 'image/jpeg' : ''
  if (!mime) throw new UserError(`${label}: this is not a PNG or JPG picture.`)
  return { mime, data: b.toString('base64') }
}
const example = (s: Settings): Certificate => ({ id: 0, submission_id: 128, reviewer_id: 0, round: 1, name: 'Dr. Amina Example', affiliation: 'Department of Anthropology, Example University, Pakistan', title: '', completed_on: today(), issued_on: today(), signers: JSON.stringify(signersOf(s)) })
certificates.get('/editor/certificates', async (c) => {
  const s = c.get('settings')
  const by = signersOf(s)
  // An administrator who wrote a paper does not see who reviewed it
  const list = await all<Certificate>(c.env.DB, `SELECT k.* FROM certificates k JOIN submissions s ON s.id = k.submission_id WHERE s.submitter_id <> ? AND NOT EXISTS (SELECT 1 FROM authors a WHERE a.submission_id = s.id AND a.email = ?) ORDER BY k.id DESC LIMIT 200`, me(c).id, me(c).email)
  return c.html(<Office c={c} title="Certificates"><div class="page-head"><div><h1>Certificates</h1><p class="muted">For reviewers. Open a submission and choose "Certificate" next to a finished review to issue one.</p></div><a class="button quiet" href="/editor/certificates/example" target="_blank" rel="noopener">See an example</a></div>
    {!isReady(s) && <p class="warning">Fill in the names below. Until then, no certificate can be issued.</p>}
    <form method="post" enctype="multipart/form-data" class="panel fields"><h2>Who signs</h2><div class="pair"><Field label="Editor-in-chief" name="cert_chief" value={by.chief} max={120} /><Field label="Second person" name="cert_official" value={by.official} max={120} /><Field label="Title of the second person" name="cert_official_title" value={by.official_title} max={120} hint="For example: Managing Editor, or President" /></div>
      <h2>Logo, signatures and seal</h2><p class="muted">PNG or JPG, up to 100 KB each. A PNG with a transparent background looks best. Use a signature only with that person's consent. Without a logo file, the Association's usual logo is printed. Without a signature or seal, the space stays free to sign or stamp by hand.</p>
      {IMAGES.map(([key, label]) => <div>{!!by[key] && <p><img src={`/certificates/images/${by[key]}`} alt={`${label}, in use`} height="60" /></p>}<Field label={label} name={key} type="file" accept=".png,.jpg,.jpeg" optional hint={by[key] ? 'Choose a file to replace it.' : undefined} />{!!by[key] && <Check name={`${key}_remove`} label="Remove this picture" />}</div>)}
      <p class="muted">Changes are for new certificates. Those already issued keep the names and pictures they were issued with.</p><div><button class="button">Save</button></div></form>
    <section class="panel"><h2>Issued</h2>{list.length ? <div class="scroll" tabindex={0} role="region" aria-label="Issued certificates"><table><thead><tr><th scope="col">Number</th><th scope="col">Name</th><th scope="col">Submission</th><th scope="col">Issued</th></tr></thead><tbody>{list.map((k) => <tr><th scope="row"><a href={`/certificates/${k.id}`}>{numberOf(c, k)}</a></th><td>{k.name}</td><td><a href={`/editor/submissions/${k.submission_id}`}>{k.submission_id}</a></td><td class="mono">{k.issued_on}</td></tr>)}</tbody></table></div> : <p class="muted">No certificate has been issued yet.</p>}</section></Office>)
})
certificates.get('/editor/certificates/example', (c: Context<App>) => sheet(c, example(c.get('settings')), '/editor/certificates', true))
certificates.post('/editor/certificates', async (c) => {
  const f = await readForm(c)
  const db = c.env.DB
  const names = [['cert_chief', text(f, 'cert_chief', 'Editor-in-chief', { max: 120 })], ['cert_official', text(f, 'cert_official', 'Second person', { max: 120 })], ['cert_official_title', text(f, 'cert_official_title', 'Title of the second person', { max: 120 })]] as [string, string][]
  const images = await Promise.all(IMAGES.map(async ([key, label]) => [key, await readImage(f[key], label)] as const))
  const save = (key: string, value: string) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT DO UPDATE SET value = excluded.value').bind(key, value)
  for (const [key, image] of images) {
    if (image) names.push([`cert_${key}`, String((await one<{ id: number }>(db, 'INSERT INTO certificate_images (mime, data, created_at) VALUES (?, ?, ?) RETURNING id', image.mime, image.data, now()))!.id)])
    else if (f[`${key}_remove`] === '1') names.push([`cert_${key}`, ''])
  }
  await db.batch(names.map(([k, v]) => save(k, v)))
  // Pictures that nothing shows any more. A certificate in the trash may still need one
  await run(db, `DELETE FROM certificate_images WHERE CAST(id AS TEXT) NOT IN (SELECT value FROM settings WHERE key LIKE 'cert\\_%\\_image' ESCAPE '\\') AND NOT EXISTS (SELECT 1 FROM trash WHERE kind = 'submission')
    AND NOT EXISTS (SELECT 1 FROM certificates k WHERE certificate_images.id IN (${SHOWN}))`)
  return c.redirect('/editor/certificates?ok=saved', 303)
})
