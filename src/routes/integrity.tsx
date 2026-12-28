// Research integrity: the checks of one manuscript, case files, the identity of reviewers, and the yearly report.
import { Hono } from 'hono'
import type { FC } from 'hono/jsx'
import { type App, type C, type FileRow, type Similarity, type Submission, type User, UserError } from '../types'
import { handled } from '../lib/access'
import { adminOnly, editorOnly, me, publisherOnly } from '../lib/auth'
import { KINDS, isKind, isLetter, type LetterKey, LETTERS, OUTCOMES, outcomeName, SOURCES } from '../lib/cope'
import { all, authorsOf, inDays, logEvent, now, one, run } from '../lib/db'
import { DOCUMENT_ACCEPT, storeDocument, today } from '../lib/documents'
import { sendFile } from '../lib/files'
import { email, id, integer, readForm, text } from '../lib/form'
import type { Lookup } from '../lib/integrity'
import { mail, nameOf } from '../lib/mail'
import { type Checked, type Finding, IDENTITY, identities, machineText, millSigns, oddities, readScan, type Scan, type Shared, shared, stacking, TURNS } from '../lib/scan'
import { Frame } from './publisher'
import { day, mailDate, moment } from '../lib/text'
import { Office } from '../views/office'
import { Check, Field, Page, StatusTag, When } from '../views/ui'
import { t } from '../lib/i18n'

export const integrity = new Hono<App>()
for (const p of ['/editor/submissions/:id/integrity', '/editor/submissions/:id/similarity', '/editor/cases', '/editor/cases/*', '/editor/reviewers/:id', '/editor/reviewers/:id/identity', '/editor/integrity', '/editor/integrity/*']) integrity.use(p, editorOnly)

// ---------- One manuscript ----------
/** The score of each round, the newest first. */
const scoresOf = (db: D1Database, s: Submission) => all<Similarity>(db, 'SELECT round, percent, service, note, checked_at FROM similarity WHERE submission_id = ? ORDER BY round DESC', s.id)
const limitOf = (c: C) => Number(c.get('settings').similarity_limit) || 0
const Score: FC<{ x: Similarity; limit: number }> = ({ x, limit }) => <span class={`status ${limit && x.percent > limit ? 'bad' : 'good'}`}>{x.percent}% similar{limit && x.percent > limit ? `, above the limit of ${limit}%` : ''}</span>
const latest = (db: D1Database, s: Submission) => one<FileRow>(db, "SELECT * FROM files WHERE submission_id = ? AND kind = 'manuscript' ORDER BY round DESC, id DESC LIMIT 1", s.id)
/** For the page of a submission: whether it was checked, and its cases. */
export const IntegrityCard: FC<{ c: C; s: Submission }> = async ({ c, s }) => {
  const u = me(c)
  const x = (await one<{ checked: string | null; fresh: number; open: number }>(c.env.DB, `SELECT (SELECT checked_at FROM scans WHERE submission_id = ?1) AS checked,
    EXISTS (SELECT 1 FROM files f WHERE f.submission_id = ?1 AND f.kind = 'manuscript' AND f.id > COALESCE((SELECT file_id FROM scans WHERE submission_id = ?1), 0)) AS fresh,
    (SELECT COUNT(*) FROM cases k WHERE k.submission_id = ?1 AND k.status = 'open' AND ${SEES}) AS open`, s.id, u.id, u.is_admin))!
  const [score] = await scoresOf(c.env.DB, s)
  return <section class="panel"><h2>Integrity</h2><p>{score && <Score x={score} limit={limitOf(c)} />} {!score ? 'No similarity score has been recorded yet.' : <>{score.service}, round {score.round}, <When at={score.checked_at} />.{score.round < s.round && ' The revised manuscript has no score yet.'}</>}</p><p>{x.checked ? <>The manuscript was checked on <When at={x.checked} />.{x.fresh ? ' A newer file has come since.' : ''}</> : 'The manuscript has not been checked for copied text, altered pictures and other warning signs yet.'}{x.open > 0 && <> <strong>{x.open === 1 ? 'One case is' : `${x.open} cases are`} open.</strong></>}</p><p><a class="button quiet" href={`/editor/submissions/${s.id}/integrity`}>Open the integrity checks</a></p></section>
}

const LEVEL = { look: ['bad', 'Look closely'], weak: ['act', 'Weak hint'], good: ['good', 'Nothing found'] } as const
const Findings: FC<{ items: Finding[]; none: string }> = ({ items, none }) => items.length ? <ul class="lights bare">{items.map((f) => <li><span class={`status ${LEVEL[f.level][0]}`}>{LEVEL[f.level][1]}</span><div><h3>{f.name}</h3>{f.found.map((x) => <p dir="auto">{x}</p>)}<p class="muted">{f.plain} <strong>But:</strong> {f.harmless}</p></div></li>)}</ul> : <p>{none}</p>
const Pictures: FC<{ scan: Scan; same: Shared[] }> = ({ scan, same }) => {
  const reused = same.filter((x) => x.images)
  return <>{scan.pictures.length + reused.length > 0 ? <ul class="entries bare">{scan.pictures.map((p) => <li><strong>{p.kind === 'same' ? `Pictures ${p.a} and ${p.b} are the same${p.turn ? `, but one is ${TURNS[p.turn]}` : ''}.` : p.kind === 'copied' ? `A part of picture ${p.a} appears in it twice${p.turn ? `, the second time ${TURNS[p.turn]}` : ''}.` : `Picture ${p.a} was saved with ${p.tool}.`}</strong>
    {p.preview && <p><img class="evidence" src={p.preview} alt={p.kind === 'same' ? `Pictures ${p.a} and ${p.b} side by side` : `Picture ${p.a} with both parts marked`} /></p>}<p class="muted">{p.kind === 'same' ? 'The authors may show one picture on purpose twice. If the captions describe different things, ask.' : p.kind === 'copied' ? 'Something may have been covered or multiplied. Repeated objects, such as windows or tiles, can look the same by nature.' : 'Cropping or brightening is common and allowed. Ask only if something else looks wrong.'}</p></li>)}
    {reused.map((x) => <li><strong>A picture may also be in <a href={`/editor/submissions/${x.id}`}>submission {x.id}: {x.title}</a>.</strong><p class="muted">Compare them yourself. This looks only at the rough pattern of light and dark.</p></li>)}</ul> : <p>{scan.images ? 'No repeated or copied parts were found.' : 'The file has no pictures that can be checked.'}</p>}
    <p class="muted">{scan.images} {scan.images === 1 ? 'picture was' : 'pictures were'} read, numbered in the order of the file.{scan.unread > 0 && ` ${scan.unread} could not be checked.`}{scan.drawings > 0 && ` ${scan.drawings} ${scan.drawings === 1 ? 'is a chart or drawing and was' : 'are charts or drawings and were'} only compared with the others.`}{scan.patterns > 0 && ` ${scan.patterns} ${scan.patterns === 1 ? 'has' : 'have'} a repeating pattern, so copies cannot be told from it.`} Smooth areas, cropped copies and small changes can be missed. Look at important pictures yourself.</p></>
}
const People: FC<{ people: Checked[]; authors?: Parameters<typeof oddities>[1] }> = ({ people, authors }) => <ul class="entries bare">{people.map((p) => { const odd = oddities(p, authors); return <li><a href={`/editor/reviewers/${p.id}`}><strong>{nameOf(p)}</strong></a> <span class={`status ${p.identity_how ? 'good' : odd.length ? 'act' : ''}`}>{p.identity_how ? 'Identity confirmed' : 'Not confirmed yet'}</span>{odd.map((x) => <p>{x}</p>)}</li> })}</ul>

integrity.get('/editor/submissions/:id/integrity', async (c) => {
  const s = await handled(c)
  const db = c.env.DB
  const [scores, file, saved, people, looked, same, reviewers, cases] = await Promise.all([
    scoresOf(db, s), latest(db, s), one<{ file_id: number; result: string; checked_at: string }>(db, 'SELECT * FROM scans WHERE submission_id = ?', s.id), authorsOf(db, [s.id]),
    one<{ result: string }>(db, 'SELECT result FROM lookups WHERE submission_id = ?', s.id), shared(db, s.id), identities(db, me(c), 'u.id IN (SELECT reviewer_id FROM reviews WHERE submission_id = ?3)', s.id), casesOf(c, 'k.submission_id = ?4', s.id),
  ])
  const authors = people.get(s.id) ?? []
  const scan = saved && (JSON.parse(saved.result) as Scan)
  const old = !!saved && !!file && file.id !== saved.file_id
  const mill = await millSigns(db, s, authors, scan, same)
  const cited = stacking(s, authors, reviewers, c.get('settings').name ?? '', looked && (JSON.parse(looked.result) as Lookup))
  const near = same.filter((x) => x.share)
  const wait = <p class="muted">Check the manuscript first.</p>
  const [last, limit] = [scores.find((x) => x.round === s.round), limitOf(c)]
  return c.html(<Office c={c} title="Integrity checks"><nav aria-label="Breadcrumb"><a href={`/editor/submissions/${s.id}`}>Back to the submission</a></nav><div class="page-head"><div><h1>Integrity checks</h1><p class="muted" dir="auto">{s.title}</p></div><button type="button" class="button quiet no-print" data-print>Print</button></div>
    <p class="warning">These are hints, not proof. Never decline a paper or accuse anyone because of them alone. Look yourself, and ask the authors. Authors and reviewers do not see this page.</p>
    <section class="panel"><h2>The manuscript</h2>{!file ? <p>There is no manuscript file.</p> : <>
      <p>{saved ? <>Checked on <When at={saved.checked_at} />: {scan!.words.toLocaleString('en-GB')} words and {scan!.images} {scan!.images === 1 ? 'picture' : 'pictures'}.</> : 'Not checked yet.'}{old && <strong> A newer file has come since. Check it again.</strong>}</p>
      {/\.docx?$|\.pdf$/i.test(file.name) && !/\.doc$/i.test(file.name) ? <div data-scan={`/editor/submissions/${s.id}/integrity`} data-file={file.id} data-name={file.name} class="no-print"><button type="button" class={saved && !old ? 'button quiet' : 'button'} data-scan-start hidden>{saved ? 'Check again' : 'Check the manuscript'}</button><p role="status" class="muted">This needs JavaScript.</p></div> : <p>Old DOC files cannot be read here. Ask for DOCX or PDF.</p>}
      <p class="muted">Your browser reads the file. The manuscript is not sent to any other service.</p></>}</section>
    <section class="panel" id="similarity"><h2>Similarity score</h2><p>Check the manuscript with the journal's similarity service, such as Turnitin or iThenticate, and write the result here. This site does not send it there.</p>
      {scores.length > 0 && <ul class="entries bare">{scores.map((x) => <li><strong>Round {x.round}</strong> <Score x={x} limit={limit} /><p class="muted">{x.service}, <When at={x.checked_at} />{x.note && <>. <span dir="auto">{x.note}</span></>}</p></li>)}</ul>}
      <form method="post" action={`/editor/submissions/${s.id}/similarity`} class="fields space no-print"><input type="hidden" name="round" value={s.round} /><h3>{last ? `Change the score of round ${s.round}` : `Record the score of round ${s.round}`}</h3><div class="pair"><Field label="Similarity in percent" name="percent" type="number" min={0} value={last?.percent} hint={limit ? `The journal's limit is ${limit}%. References, quotations and standard phrases can raise the figure, so read the report too.` : 'Read the report too: references, quotations and standard phrases can raise the figure.'} /><Field label="Service" name="service" value={last?.service ?? scores[0]?.service} max={100} hint="For example Turnitin." /></div>
        <Field label="Note" name="note" value={last?.note} max={1000} rows={2} optional hint="For example where the report is kept, or what explains a high figure." /><div><button class="button">Save the score</button></div></form></section>
    <section class="panel"><h2>Same text in other submissions</h2>{scan ? near.length ? <ul class="entries bare">{near.map((x) => <li><a href={`/editor/submissions/${x.id}`} dir="auto">{x.title}</a> <StatusTag status={x.status} /><p>About {x.share}% of the shorter text is the same as in submission {x.id}.{['submitted', 'in_review', 'revisions', 'accepted', 'scheduled'].includes(x.status) && ' It is still open here at the same time.'}{x.strangers ? ' No author wrote both.' : ''}</p></li>)}</ul> : <p>No long passages were found in other manuscripts.</p> : wait}<p class="muted">Compares the full text, without the references, with every manuscript of this journal that was checked here before. Titles, abstracts and identical files are compared for all submissions, on the <a href={`/editor/submissions/${s.id}#checks`}>page of the submission</a>. What was sent to other journals or published elsewhere needs a <a href="#similarity">similarity service</a>, which this is not.</p></section>
    <section class="panel"><h2>Signs of AI-written text</h2><p class="warning">Indicative only. No program can tell reliably who wrote a text, and people who write in a second language are often suspected wrongly.</p>{scan ? <Findings items={machineText(scan, s.ai_use)} none={scan.english ? 'None of the signs was found. That does not show that no AI tool was used.' : 'No chatbot phrases were found. The other signs work for English only.'} /> : wait}</section>
    <section class="panel"><h2>Pictures</h2>{scan ? <Pictures scan={scan} same={same} /> : wait}</section>
    <section class="panel"><h2>Signs of a paper mill</h2><p class="muted">Paper mills write papers and sell the names on them. One sign means little; several together deserve a closer look.</p><Findings items={mill} none="None of the signs was found." />{!scan && <p class="muted">Two of the signs need the manuscript to be checked first.</p>}</section>
    <section class="panel"><h2>Citation patterns</h2><Findings items={cited} none={s.refs.trim() ? 'No person or journal is cited unusually often.' : 'The reference list on the form is empty.'} />{!looked && <p class="muted">The share of each journal is known once the references were looked up.</p>}<p><a href={`/editor/submissions/${s.id}#checks`}>Retracted works and broken DOIs</a></p></section>
    <section class="panel"><h2>Reviewers of this paper</h2>{reviewers.length ? <People people={reviewers} authors={authors} /> : <p>Nobody was invited yet.</p>}<p class="muted">Possible conflicts of interest are shown where you invite a reviewer.</p></section>
    <section class="panel"><h2>Cases</h2>{cases.length > 0 && <CaseList cases={cases} />}<p><a class="button quiet no-print" href={`/editor/cases/new?submission=${s.id}`}>Open a case about this paper</a></p></section></Office>)
})
integrity.post('/editor/submissions/:id/similarity', async (c) => {
  const s = await handled(c)
  const f = await readForm(c)
  if (f.round !== String(s.round)) throw new UserError('This submission has changed since you opened it. Please reload the page.', 409)
  const percent = integer(text(f, 'percent', 'Similarity in percent'), 'Similarity in percent', 0, 100)
  await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO similarity (submission_id, round, percent, service, note, checked_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET percent = excluded.percent, service = excluded.service, note = excluded.note, checked_at = excluded.checked_at')
      .bind(s.id, s.round, percent, text(f, 'service', 'Service', { max: 100 }), text(f, 'note', 'Note', { max: 1000, optional: true }), now()),
    logEvent(c.env.DB, s.id, me(c).id, `Similarity score of round ${s.round}: ${percent}%`),
  ])
  return c.redirect(`/editor/submissions/${s.id}/integrity?ok=similarity`, 303)
})
integrity.post('/editor/submissions/:id/integrity', async (c) => {
  const s = await handled(c)
  const db = c.env.DB
  const f = await readForm(c)
  const file = await latest(db, s)
  if (!file || String(file.id) !== f.file) throw new UserError('There is a newer file. Please reload the page.', 409)
  const { scan, text: words, images } = readScan(typeof f.found === 'string' ? f.found : '')
  const add = db.prepare('INSERT OR IGNORE INTO prints (kind, hash, submission_id) SELECT ?, value, ? FROM json_each(?)')
  await db.batch([
    db.prepare('INSERT INTO scans (submission_id, file_id, result, checked_at) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET file_id = excluded.file_id, result = excluded.result, checked_at = excluded.checked_at').bind(s.id, file.id, JSON.stringify(scan), now()),
    db.prepare('DELETE FROM prints WHERE submission_id = ?').bind(s.id), add.bind('text', s.id, JSON.stringify(words)), add.bind('image', s.id, JSON.stringify(images)), logEvent(db, s.id, me(c).id, 'Manuscript checked for integrity'),
  ])
  return c.json({ ok: true })
})

// ---------- Reviewers ----------
integrity.get('/editor/reviewers/:id', async (c) => {
  const [p] = await identities(c.env.DB, me(c), 'u.id = ?3 AND (u.is_reviewer = 1 OR EXISTS (SELECT 1 FROM reviews r WHERE r.reviewer_id = u.id))', id(c)) as (Checked & User)[]
  if (!p) throw new UserError('This person was not found.', 404)
  const odd = oddities(p)
  return c.html(<Office c={c} title={nameOf(p)}><nav aria-label="Breadcrumb"><a href="/editor/reviewers">Reviewers</a></nav><div class="page-head"><div><h1 dir="auto">{nameOf(p)}</h1><p class="muted">{p.email}</p></div></div>
    <section class="panel"><h2>Details</h2><dl class="facts prose">{([['Institution', p.affiliation], ['Interests', p.interests], ['Stated conflicts', p.conflicts]] as const).map(([k, v]) => <div><dt>{k}</dt><dd dir="auto">{v || 'Not stated'}</dd></div>)}<div><dt>ORCID iD</dt><dd>{p.orcid ? <a href={`https://orcid.org/${p.orcid}`} rel="noopener noreferrer">{p.orcid}</a> : 'Not stated'}</dd></div></dl></section>
    <section class="panel"><h2>Is this really the person?</h2>{odd.length ? <ul>{odd.map((x) => <li>{x}</li>)}</ul> : <p>Nothing unusual was found.</p>}<p class="muted">None of this proves anything. Fake reviewers usually come with an address that anyone could have opened, so look for the person at their institution, not through the address they gave.</p>
      {p.identity_how && <p><strong>Confirmed on <When at={p.identity_at!} />:</strong> {(IDENTITY as Record<string, string>)[p.identity_how]}{p.identity_note && `. ${p.identity_note}`}</p>}
      <form method="post" action={`/editor/reviewers/${p.id}/identity`} class="fields space"><Field label="How did you confirm it?" name="how" value={p.identity_how} optional options={[['', 'Not confirmed'], ...Object.entries(IDENTITY)]} /><Field label="Note" name="note" value={p.identity_note} max={500} optional hint="For example the address of the page where you found the person." /><div><button class="button">Save</button></div></form></section></Office>)
})
integrity.post('/editor/reviewers/:id/identity', async (c) => {
  const f = await readForm(c)
  const how = text(f, 'how', 'How', { optional: true })
  if (how && !Object.hasOwn(IDENTITY, how)) throw new UserError('Please choose an answer from the list.')
  const person = id(c)
  if (person === me(c).id) throw new UserError('Somebody else has to confirm your identity.', 403)
  if (!(await run(c.env.DB, 'UPDATE users SET identity_how = ?, identity_note = ?, identity_at = ? WHERE id = ?', how, how ? text(f, 'note', 'Note', { max: 500, optional: true }) : '', how ? now() : null, person))) throw new UserError('This person was not found.', 404)
  c.set('audit', how ? `Identity of person ${person} confirmed` : `Identity of person ${person} set to not confirmed`)
  return c.redirect(`/editor/reviewers/${person}?ok=saved`, 303)
})

// ---------- Cases ----------
interface Case { id: number; kind: keyof typeof KINDS; title: string; concern: string; source: keyof typeof SOURCES; submission_id: number | null; restricted: number; about_id: number | null; owner_id: number | null; status: 'open' | 'closed'; outcome: string; next_on: string; created_at: string; closed_at: string | null; paper: string | null; owner: string | null }
interface Entry extends FileRow { case_id: number; by_name: string; what: 'note' | 'step' | 'letter' | 'file' | 'change'; step: number | null; body: string; recipient: string; digest: string }
/** SQL: the case (k) may be seen by the person `me`, who is an administrator when `admin` is 1. Authors of the paper and the person concerned never see it. */
export const sees = (me: string, admin: string) => `(k.restricted = 0 OR ${admin} = 1 OR k.owner_id = ${me}) AND COALESCE(k.about_id, 0) <> ${me}
  AND NOT EXISTS (SELECT 1 FROM submissions q WHERE q.id = k.submission_id AND (q.submitter_id = ${me} OR EXISTS (SELECT 1 FROM authors x JOIN users who ON who.id = ${me} WHERE x.submission_id = q.id AND x.email = who.email)))`
const SEES = sees('?2', '?3')
const casesOf = (c: C, where: string, value: string | number) => all<Case>(c.env.DB, `SELECT k.*, s.title AS paper, u.given_name || ' ' || u.family_name AS owner FROM cases k LEFT JOIN submissions s ON s.id = k.submission_id LEFT JOIN users u ON u.id = k.owner_id
  WHERE (?1 = ?1) AND ${SEES} AND ${where} ORDER BY k.status = 'closed', k.next_on = '', k.next_on, k.id DESC LIMIT 300`, 0, me(c).id, me(c).is_admin, value)
/** Cases with something to do today, for the start page. */
export const casesDue = (c: C) => casesOf(c, `k.status = 'open' AND k.next_on <> '' AND k.next_on <= ?4 AND (k.owner_id = ?2 OR k.owner_id IS NULL)`, today())
async function caseIn(c: C) {
  const [k] = await casesOf(c, 'k.id = ?4', id(c))
  if (!k) throw new UserError('This case was not found.', 404)
  return k
}
const entry = (c: C, k: number, kind: Entry['what'], body: string, more: { step?: number; recipient?: string } = {}) => c.env.DB.prepare('INSERT INTO case_entries (case_id, user_id, by_name, kind, step, body, recipient, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').bind(k, me(c).id, nameOf(me(c)), kind, more.step ?? null, body, more.recipient ?? '', now())
const officers = (db: D1Database) => all<User>(db, 'SELECT * FROM users WHERE (is_editor = 1 OR is_admin = 1) AND disabled = 0 ORDER BY family_name')
const day2 = (v: string, label: string) => { if (v && (!/^\d{4}-\d\d-\d\d$/.test(v) || Number.isNaN(Date.parse(v)))) throw new UserError(`${label}: please choose a date.`); return v }

const CaseList: FC<{ cases: Case[] }> = ({ cases }) => <ul class="entries bare">{cases.map((k) => <li><a class="title-link" href={`/editor/cases/${k.id}`}>Case {k.id}: {k.title}</a> <span class={`status ${k.status === 'closed' ? 'good' : k.next_on && k.next_on <= today() ? 'bad' : 'act'}`}>{k.status === 'closed' ? 'Closed' : k.next_on && k.next_on <= today() ? 'Due' : 'Open'}</span>
  <p class="muted">{KINDS[k.kind].name} · opened <When at={k.created_at} />{k.owner && ` · ${k.owner}`}{k.status === 'open' && k.next_on && <> · next step on <When at={k.next_on} /></>}{k.status === 'closed' && ` · ${outcomeName(k.outcome)}`}</p></li>)}</ul>
integrity.get('/editor/cases', async (c) => {
  const cases = await casesOf(c, '?4 = 0', 0)
  const [open, closed] = [cases.filter((k) => k.status === 'open'), cases.filter((k) => k.status === 'closed')]
  return c.html(<Office c={c} title="Integrity cases"><div class="page-head"><div><h1>Integrity cases</h1><p class="muted">One confidential file for each concern: what was said, the evidence, the letters and the steps. The steps follow the guidance of the <a href="https://publicationethics.org/guidance">Committee on Publication Ethics (COPE)</a> in the journal’s own words.</p></div><a class="button" href="/editor/cases/new">Open a case</a></div>
    <section class="panel"><h2>Open</h2>{open.length ? <CaseList cases={open} /> : <p>No case is open.</p>}</section>{closed.length > 0 && <section class="panel"><h2>Closed</h2><CaseList cases={closed} /></section>}
    <p><a href="/editor/integrity">Yearly integrity report</a></p></Office>)
})

const AskWho: FC<{ people: User[]; k?: Case; mine?: number }> = ({ people, k, mine }) => <><div class="pair"><Field label="Handled by" name="owner" value={k ? k.owner_id ?? '' : mine} optional options={[['', 'No one yet'], ...people.map((p) => [p.id, nameOf(p)] as const)]} hint="Not someone whom it concerns, and if possible not the editor of the paper." /><Field label="Keep away from" name="about" value={k?.about_id ?? ''} optional options={[['', 'Nobody'], ...people.map((p) => [p.id, nameOf(p)] as const)]} hint="Someone of the office whom the concern is about. They cannot see the case." /></div>
  <Check name="restricted" checked={!!k?.restricted} label="Only administrators and the person who handles it can see this case" /></>
async function who(c: C, f: Awaited<ReturnType<typeof readForm>>) {
  const people = await officers(c.env.DB)
  const pick = (name: string) => { const v = text(f, name, name, { optional: true }); if (!v) return null; const p = people.find((x) => String(x.id) === v); if (!p) throw new UserError('Please choose a person from the list.'); return p }
  const [owner, about] = [pick('owner'), pick('about')]
  if (owner && owner.id === about?.id) throw new UserError('The person whom it concerns cannot handle the case.')
  return { owner, about, restricted: f.restricted === '1' ? 1 : 0 }
}
integrity.get('/editor/cases/new', async (c) => {
  const people = await officers(c.env.DB)
  return c.html(<Office c={c} title="Open a case"><nav aria-label="Breadcrumb"><a href="/editor/cases">Integrity cases</a></nav><div class="page-head"><h1>Open a case</h1></div><form method="post" action="/editor/cases" class="panel fields">
    <Field label="Kind of concern" name="kind" value={c.req.query('kind') ?? ''} options={[['', 'Choose…'], ...Object.entries(KINDS).map(([k, v]) => [k, v.name] as const)]} /><Field label="Short name" name="title" max={200} hint="Neutral words, for example “Same table in two papers”. Leave out names of people." />
    <Field label="What is the concern?" name="concern" rows={6} max={10000} hint="Only what is known, and where it can be seen. No conclusions yet." /><div class="pair"><Field label="Who raised it?" name="source" options={[['', 'Choose…'], ...Object.entries(SOURCES)]} /><Field label="Submission number" name="submission" value={c.req.query('submission') ?? ''} max={9} optional /></div>
    <AskWho people={people} mine={me(c).id} /><div><button class="button">Open the case</button></div></form></Office>)
})
integrity.post('/editor/cases', async (c) => {
  const f = await readForm(c)
  const db = c.env.DB
  if (!isKind(f.kind)) throw new UserError('Please choose the kind of concern.')
  if (typeof f.source !== 'string' || !Object.hasOwn(SOURCES, f.source)) throw new UserError('Please say who raised it.')
  const number = text(f, 'submission', 'Submission number', { max: 9, optional: true })
  const paper = number ? await one<Submission>(db, `SELECT * FROM submissions s WHERE id = ?1 AND submitter_id <> ?2 AND NOT EXISTS (SELECT 1 FROM authors a WHERE a.submission_id = s.id AND a.email = ?3)`, integer(number, 'Submission number', 1, 999_999_999), me(c).id, me(c).email) : null
  if (number && !paper) throw new UserError('This submission was not found.', 404)
  const w = await who(c, f)
  if (w.about?.id === me(c).id) throw new UserError('Somebody else has to open a case about you.', 403)
  const k = (await one<{ id: number }>(db, 'INSERT INTO cases (kind, title, concern, source, submission_id, restricted, about_id, owner_id, next_on, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id',
    f.kind, text(f, 'title', 'Short name', { max: 200 }), text(f, 'concern', 'What is the concern?', { max: 10000 }), f.source, paper?.id ?? null, w.restricted, w.about?.id ?? null, w.owner?.id ?? null, day(inDays(7)), now()))!
  await entry(c, k.id, 'change', 'Case opened').run()
  c.set('audit', `Integrity case ${k.id} opened`)
  return c.redirect(`/editor/cases/${k.id}?ok=saved`, 303)
})

const letterFor = (key: LetterKey, k: Case, until: string) => { const put = (v: string) => v.replaceAll('{title}', k.paper ?? '[title]').replaceAll('{id}', String(k.submission_id ?? '[number]')).replaceAll('{date}', mailDate(until)); return { subject: put(LETTERS[key].subject), body: put(LETTERS[key].body) } }
integrity.get('/editor/cases/:id', async (c) => {
  const k = await caseIn(c)
  const db = c.env.DB
  const [entries, people, authors, reviewers] = await Promise.all([
    all<Entry>(db, 'SELECT *, kind AS what FROM case_entries WHERE case_id = ? ORDER BY id', k.id), officers(db), k.submission_id ? authorsOf(db, [k.submission_id]).then((x) => x.get(k.submission_id!) ?? []) : [],
    k.submission_id ? all<User>(db, 'SELECT DISTINCT u.* FROM users u JOIN reviews r ON r.reviewer_id = u.id WHERE r.submission_id = ?', k.submission_id) : [],
  ])
  const kind = KINDS[k.kind]
  // The latest word on each step counts
  const steps = new Map<number, Entry>()
  for (const e of entries) if (e.what === 'step') { if (e.body === 'Not done after all') steps.delete(e.step!); else steps.set(e.step!, e) }
  const open = k.status === 'open'
  const chosen = isLetter(c.req.query('letter')) ? (c.req.query('letter') as LetterKey) : null
  const until = day(inDays(21))
  const letter = chosen && letterFor(chosen, k, until)
  const at = `/editor/cases/${k.id}`
  return c.html(<Office c={c} title={`Case ${k.id}`}><nav aria-label="Breadcrumb"><a href="/editor/cases">Integrity cases</a></nav>
    <div class="page-head"><div><h1>Case {k.id}: {k.title}</h1><p class="muted">{kind.name} · raised by {SOURCES[k.source].toLowerCase()} · opened <When at={k.created_at} /></p></div><div class="row"><span class={`status ${open ? 'act' : 'good'}`}>{open ? 'Open' : 'Closed'}</span><button type="button" class="button quiet no-print" data-print>Print the file</button></div></div>
    <p class="warning">Confidential. Treat everyone fairly: until the end, this is a question and not a finding.</p>
    <section class="panel"><h2>The concern</h2><p class="keep prose" dir="auto">{k.concern}</p>{k.submission_id && <p>Submission {k.submission_id}: <a href={`/editor/submissions/${k.submission_id}`} dir="auto">{k.paper}</a> · <a href={`/editor/submissions/${k.submission_id}/integrity`}>Integrity checks</a></p>}{!open && <p><strong>Closed on <When at={k.closed_at!} />: {outcomeName(k.outcome)}.</strong></p>}</section>
    <section class="panel"><h2>Steps</h2><p class="muted">In the journal’s own words. Read <a href={kind.link} rel="noopener noreferrer">what COPE says</a> as well, and leave out what does not fit.</p><ol class="entries steps-list">{kind.steps.map((x, i) => { const done = steps.get(i); return <li><p>{x}</p>{done ? <p class="muted"><span class="status good">Done</span> {done.by_name}, {moment(done.created_at)}</p> : null}{open && <form method="post" action={`${at}/step`} class="no-print"><input type="hidden" name="step" value={i} /><button class="button quiet small" name="done" value={done ? '0' : '1'}>{done ? 'Not done after all' : 'Mark as done'}<span class="sr">: {x}</span></button></form>}</li> })}</ol></section>
    <section class="panel"><h2>Timeline and evidence</h2><p class="muted">Entries cannot be changed or removed here, so that the file stays reliable. Correct a mistake with a new note.</p><ul class="entries bare">{entries.map((e) => <li><p class="muted">{moment(e.created_at)} · {e.by_name}</p>{e.what === 'letter' ? <><p><strong>Letter sent to {e.recipient}</strong></p><details><summary>Read it</summary><p class="keep prose" dir="auto">{e.body}</p></details></> : e.what === 'step' ? <p>{e.body}: {kind.steps[e.step!]}</p> : e.what === 'file' ? <><p><a href={`${at}/evidence/${e.id}`} dir="auto">{e.name}</a> ({Math.ceil(e.size / 1024)} KB)</p>{e.body && <p class="keep" dir="auto">{e.body}</p>}<p class="muted">Fingerprint (SHA-256): <span class="mono whole-file">{e.digest}</span></p></> : <p class="keep" dir="auto">{e.body}</p>}</li>)}</ul></section>
    {open && <div class="no-print stack space">
      <form method="post" action={`${at}/entry`} enctype="multipart/form-data" class="panel fields"><h2>Add a note or evidence</h2><Field label="Note" name="body" rows={4} max={10000} optional hint="A finding, a phone call, an answer you received, or where the file comes from." /><Field label="File" name="file" type="file" accept={DOCUMENT_ACCEPT} optional hint="Its fingerprint is kept, so that a later change would be noticed." /><Field label="Next step on" name="next" type="date" value={k.next_on} optional hint="The case then appears under “Needs your attention”." /><div><button class="button">Add to the file</button></div></form>
      <section class="panel" id="letter"><h2>Send a letter</h2><form method="get" action={`${at}#letter`} class="row" data-plain="true"><Field label="Start from" name="letter" value={chosen ?? ''} options={[['', 'Choose…'], ...Object.entries(LETTERS).map(([key, l]) => [key, l.name] as const)]} /><button class="button quiet">Use this letter</button></form>
        {letter && <form method="post" action={`${at}/letter`} class="fields space" data-confirm="Send this letter now? It cannot be taken back."><Field label="To" name="to" options={[['', 'Someone else (enter below)'], ...authors.map((a, i) => [`a${a.id}`, `${nameOf(a)}, ${i ? 'author' : 'first author'}`] as const), ...reviewers.map((r) => [`r${r.id}`, `${nameOf(r)}, reviewer`] as const)]} optional /><div class="pair"><Field label="Name" name="name" max={150} optional /><Field label="Email" name="email" type="email" optional /></div>
          <Field label="Subject" name="subject" value={letter.subject} max={200} /><Field label="Letter" name="body" value={letter.body} rows={16} max={10000} hint="Replace what stands in square brackets. The greeting, your name and the journal are added. Answers go to the journal’s address." /><Field label="Next step on" name="next" type="date" value={LETTERS[chosen!].answer ? until : k.next_on} optional /><div><button class="button">Send the letter</button></div></form>}</section>
      <details class="panel"><summary>Who can see and handle this case</summary><form method="post" action={`${at}/people`} class="fields space"><AskWho people={people} k={k} /><div><button class="button quiet">Save</button></div></form></details>
      <form method="post" action={`${at}/close`} class="panel fields" data-confirm="Close this case?"><h2>Close the case</h2><Field label="How did it end?" name="outcome" options={[['', 'Choose…'], ...Object.entries(OUTCOMES)]} /><Field label="Reasons" name="body" rows={4} max={10000} hint="What was found, who decided, and what follows. This stays in the file." /><div><button class="button">Close the case</button></div>{k.submission_id && <p class="muted">Corrections, expressions of concern and retractions are published on the page of the submission.</p>}</form></div>}
    {!open && <form method="post" action={`${at}/reopen`} class="panel fields no-print"><h2>Open it again</h2><Field label="Reason" name="body" rows={3} max={2000} /><div><button class="button quiet">Open the case again</button></div></form>}</Office>)
})
const change = async (c: C) => { const k = await caseIn(c); if (k.status !== 'open') throw new UserError('This case is closed. Open it again first.', 409); return { k, f: await readForm(c), db: c.env.DB } }
const again = (c: C, k: Case, what: string) => { c.set('audit', `Integrity case ${k.id}: ${what}`); return c.redirect(`/editor/cases/${k.id}?ok=saved`, 303) }
integrity.post('/editor/cases/:id/step', async (c) => {
  const { k, f } = await change(c)
  const step = integer(text(f, 'step', 'Step'), 'Step', 0, KINDS[k.kind].steps.length - 1)
  await entry(c, k.id, 'step', f.done === '1' ? 'Done' : 'Not done after all', { step }).run()
  return again(c, k, 'step marked')
})
integrity.post('/editor/cases/:id/entry', async (c) => {
  const { k, f, db } = await change(c)
  const body = text(f, 'body', 'Note', { max: 10000, optional: true })
  const next = day2(text(f, 'next', 'Next step on', { optional: true }), 'Next step on')
  const file = f.file instanceof File && f.file.size > 0 ? f.file : null
  if (!body && !file && next === k.next_on) throw new UserError('Please write a note or choose a file.')
  const work = [db.prepare('UPDATE cases SET next_on = ? WHERE id = ?').bind(next, k.id)]
  if (file) {
    const digest = Buffer.from(await crypto.subtle.digest('SHA-256', await file.arrayBuffer())).toString('hex')
    const d = await storeDocument(c, file)
    work.push(db.prepare("INSERT INTO case_entries (case_id, user_id, by_name, kind, body, r2_key, name, mime, size, digest, created_at) VALUES (?, ?, ?, 'file', ?, ?, ?, ?, ?, ?, ?)").bind(k.id, me(c).id, nameOf(me(c)), body, d.r2_key, d.name, d.mime, d.size, digest, now()))
  } else if (body) work.push(entry(c, k.id, 'note', body))
  await db.batch(work)
  return again(c, k, file ? 'evidence added' : 'note added')
})
integrity.get('/editor/cases/:id/evidence/:entry', async (c) => {
  const k = await caseIn(c)
  const e = await one<Entry>(c.env.DB, "SELECT * FROM case_entries WHERE id = ? AND case_id = ? AND kind = 'file'", id(c, 'entry'), k.id)
  if (!e) throw new UserError('This file was not found.', 404)
  const answer = await sendFile(c, e)
  const content = await answer.arrayBuffer()
  if (Buffer.from(await crypto.subtle.digest('SHA-256', content)).toString('hex') !== e.digest) throw new UserError('This file is not the one that was added to the case. Its fingerprint has changed. Please tell the person who runs the site.', 409)
  return new Response(content, answer)
})
integrity.post('/editor/cases/:id/letter', async (c) => {
  const { k, f, db } = await change(c)
  const chosen = text(f, 'to', 'To', { optional: true })
  let to: { given_name: string; family_name: string; email: string } | null = null
  if (chosen) {
    const n = Number(chosen.slice(1)) || 0
    to = chosen[0] === 'a' ? await one(db, 'SELECT given_name, family_name, email FROM authors WHERE id = ? AND submission_id = ?', n, k.submission_id ?? 0) : await one(db, 'SELECT given_name, family_name, email FROM users u WHERE id = ? AND EXISTS (SELECT 1 FROM reviews r WHERE r.reviewer_id = u.id AND r.submission_id = ?)', n, k.submission_id ?? 0)
    if (!to) throw new UserError('Please choose a person from the list.')
  } else to = { given_name: text(f, 'name', 'Name', { max: 150 }).replace(/\s+/g, ' '), family_name: '', email: email(text(f, 'email', 'Email')) }
  const [subject, body] = [text(f, 'subject', 'Subject', { max: 200 }).replace(/\s+/g, ' '), text(f, 'body', 'Letter', { max: 10000 })]
  if (/\[[A-Z][^\]]{8,}\]|\[(title|number|facts only|decision, )/.test(`${subject} ${body}`)) throw new UserError('Please replace the words in square brackets first.')
  const next = day2(text(f, 'next', 'Next step on', { optional: true }), 'Next step on')
  await db.batch([mail(db, to, 'case_letter', { subject, letter: body, sender: nameOf(me(c)) }), entry(c, k.id, 'letter', `${subject}\n\n${body}`, { recipient: `${nameOf(to)} <${to.email}>` }), db.prepare('UPDATE cases SET next_on = ? WHERE id = ?').bind(next, k.id)])
  return again(c, k, 'letter sent')
})
integrity.post('/editor/cases/:id/people', async (c) => {
  const { k, f, db } = await change(c)
  const w = await who(c, f)
  await db.batch([db.prepare('UPDATE cases SET owner_id = ?, about_id = ?, restricted = ? WHERE id = ?').bind(w.owner?.id ?? null, w.about?.id ?? null, w.restricted, k.id), entry(c, k.id, 'change', `Handled by ${w.owner ? nameOf(w.owner) : 'no one yet'}${w.restricted ? '. Seen only by administrators and this person' : ''}${w.about ? `. Kept away from ${nameOf(w.about)}` : ''}`)])
  c.set('audit', `Integrity case ${k.id}: people changed`)
  // Whoever hands a restricted case over may no longer see it
  return c.redirect(w.restricted && !me(c).is_admin && w.owner?.id !== me(c).id ? '/editor/cases?ok=saved' : `/editor/cases/${k.id}?ok=saved`, 303)
})
integrity.post('/editor/cases/:id/close', async (c) => {
  const { k, f, db } = await change(c)
  const outcome = text(f, 'outcome', 'How did it end?')
  if (!Object.hasOwn(OUTCOMES, outcome)) throw new UserError('Please choose how it ended.')
  await db.batch([db.prepare("UPDATE cases SET status = 'closed', outcome = ?, closed_at = ?, next_on = '' WHERE id = ?").bind(outcome, now(), k.id), entry(c, k.id, 'change', `Case closed: ${outcomeName(outcome)}\n\n${text(f, 'body', 'Reasons', { max: 10000 })}`)])
  return again(c, k, 'closed')
})
integrity.post('/editor/cases/:id/reopen', async (c) => {
  const k = await caseIn(c)
  if (k.status === 'open') throw new UserError('This case is open already.', 409)
  await c.env.DB.batch([c.env.DB.prepare("UPDATE cases SET status = 'open', outcome = '', closed_at = NULL, next_on = ? WHERE id = ?").bind(day(inDays(7)), k.id), entry(c, k.id, 'change', `Case opened again: ${text(await readForm(c), 'body', 'Reason', { max: 2000 })}`)])
  return again(c, k, 'opened again')
})

// ---------- The yearly report ----------
interface Report { year: number; checks: [string, number][]; cases: [string, number][]; kinds: [string, number][]; ends: [string, number][]; days: number | null; notices: [string, number][] }
async function reportOf(db: D1Database, year: number): Promise<Report> {
  // Years begin at midnight in Pakistan
  const span = [new Date(`${year}-01-01T00:00:00+05:00`).toISOString(), new Date(`${year + 1}-01-01T00:00:00+05:00`).toISOString()]
  const n = 'BETWEEN ?1 AND ?2'
  const [counts, kinds, ends, spans, notices] = (await db.batch<Record<string, any>>([
    db.prepare(`SELECT (SELECT COUNT(*) FROM submissions WHERE submitted_at ${n}) AS received, (SELECT COUNT(*) FROM scans WHERE checked_at ${n}) AS scanned,
      (SELECT COUNT(*) FROM scans WHERE checked_at ${n} AND EXISTS (SELECT 1 FROM json_each(result, '$.pictures') p WHERE json_extract(p.value, '$.kind') <> 'tool')) AS pictures, (SELECT COUNT(*) FROM lookups WHERE created_at ${n}) AS looked, (SELECT COUNT(*) FROM lookups WHERE created_at ${n} AND result LIKE '%"Retracted.%') AS retracted,
      (SELECT COUNT(*) FROM users WHERE identity_at ${n}) AS confirmed, (SELECT COUNT(*) FROM reviews WHERE decline_reason = 'conflict' AND invited_at ${n}) AS conflicts,
      (SELECT COUNT(*) FROM cases WHERE created_at ${n}) AS opened, (SELECT COUNT(*) FROM cases WHERE closed_at ${n}) AS closed, (SELECT COUNT(*) FROM cases WHERE created_at <= ?2 AND (closed_at IS NULL OR closed_at > ?2)) AS open`).bind(...span),
    db.prepare(`SELECT kind AS k, COUNT(*) AS n FROM cases WHERE created_at ${n} GROUP BY kind ORDER BY n DESC, k`).bind(...span), db.prepare(`SELECT outcome AS k, COUNT(*) AS n FROM cases WHERE closed_at ${n} GROUP BY outcome ORDER BY n DESC, k`).bind(...span),
    db.prepare(`SELECT julianday(closed_at) - julianday(created_at) AS d FROM cases WHERE closed_at ${n} ORDER BY d`).bind(...span), db.prepare(`SELECT kind AS k, COUNT(*) AS n FROM notices WHERE created_at ${n} GROUP BY kind`).bind(...span),
  ])).map((r) => r.results)
  const x = counts![0]!
  const said = (k: string) => notices!.find((r) => r.k === k)?.n ?? 0
  return {
    year, checks: [['Submissions received', x.received], ['Manuscripts checked for copied text and pictures', x.scanned], ['Manuscripts with a repeated or copied picture', x.pictures], ['Reference lists looked up in Crossref', x.looked], ['Reference lists that cited retracted work', x.retracted], ['Reviewers whose identity was confirmed', x.confirmed], ['Reviewers who declined because of a conflict of interest', x.conflicts]],
    cases: [['Cases opened', x.opened], ['Cases closed', x.closed], ['Cases open at the end', x.open]],
    kinds: kinds!.map((r) => [isKind(r.k) ? KINDS[r.k].name : r.k, r.n]), ends: ends!.map((r) => [outcomeName(r.k), r.n]),
    // With fewer than three, the middle would give away a single case
    days: spans!.length >= 3 ? Math.max(1, Math.round(spans![Math.floor(spans!.length / 2)]!.d)) : null, notices: [['Corrections', said('correction')], ['Expressions of concern', said('concern')], ['Retractions', said('retraction')]],
  }
}
const Rows: FC<{ rows: [string, number][]; few?: boolean }> = ({ rows, few }) => <dl class="facts prose">{rows.map(([k, n]) => <div><dt>{k}</dt><dd>{few && n < 3 ? 'Fewer than 3' : n}</dd></div>)}</dl>
/** With one or two cases, the kind or the end would point to a person. */
const sum = (rows: [string, number][]) => rows.reduce((a, [, n]) => a + n, 0)
const ReportView: FC<{ r: Report }> = ({ r }) => <><section class="panel"><h2>Checks</h2><Rows rows={r.checks} /></section>
  <section class="panel"><h2>Cases</h2><Rows rows={r.cases} />{r.days !== null && <p>Half of the closed cases took {r.days} {r.days === 1 ? 'day' : 'days'} or less.</p>}{sum(r.kinds) >= 3 && <><h3 class="space">What they were about</h3><Rows rows={r.kinds} few /></>}{sum(r.ends) >= 3 && <><h3 class="space">How they ended</h3><Rows rows={r.ends} few /></>}{sum(r.kinds) > 0 && sum(r.kinds) < 3 && <p class="muted">What they were about is not shown, because there were fewer than three.</p>}</section>
  <section class="panel"><h2>Corrections of the record</h2><Rows rows={r.notices} /></section>
  <p class="muted">Without names, titles or numbers of papers. In the lists of kinds and ends, one and two are shown as “fewer than 3”, so that nobody can be recognized. A case is a question that was looked into. It does not mean that anyone did something wrong.</p></>
const yearIn = (c: C) => { const y = Number(c.req.query('year')); const last = Number(today().slice(0, 4)); return Number.isInteger(y) && y >= 2020 && y <= last ? y : last }
const reportPage = async (c: C) => {
  const db = c.env.DB
  const year = yearIn(c)
  const last = Number(today().slice(0, 4))
  const [r, shown] = await Promise.all([reportOf(db, year), one<{ published_at: string }>(db, 'SELECT published_at FROM integrity_reports WHERE year = ?', year)])
  const body = <><div class="page-head"><div><h1>Integrity report {year}</h1><p class="muted">{c.get('settings').name}{year === last && ', until today'}</p></div><button type="button" class="button quiet no-print" data-print>Print</button></div>
    <nav class="tabs no-print" aria-label="Year">{[last, last - 1, last - 2].map((y) => <a href={`${c.req.path}?year=${y}`} aria-current={y === year ? 'page' : undefined}>{y}</a>)}</nav><ReportView r={r} />
    {!!me(c).is_admin && <section class="panel no-print"><h2>For readers</h2>{shown ? <><p>Published on <When at={shown.published_at} />: <a href={`/integrity/${year}`}>see the page</a>. It keeps the numbers of that day.</p><div class="row"><form method="post" action={`/editor/integrity/${year}/publish`}><button class="button quiet">Publish today’s numbers</button></form><form method="post" action={`/editor/integrity/${year}/hide`} data-confirm="Take this report off the website?"><button class="button quiet">Take it off the website</button></form></div></> : <><p>Readers do not see this report. When you publish it, it gets its own page and a link in the footer.</p><form method="post" action={`/editor/integrity/${year}/publish`} data-confirm="Publish this report for readers?"><button class="button">Publish the report</button></form></>}</section>}</>
  return c.html(c.req.path.startsWith('/publisher') ? <Frame c={c} title="Integrity report">{body}</Frame> : <Office c={c} title="Integrity report">{body}</Office>)
}
integrity.get('/editor/integrity', reportPage)
integrity.get('/publisher/office/integrity', publisherOnly, reportPage)
const reportYear = (c: C) => { const y = id(c, 'year'); if (y < 2020 || y > Number(today().slice(0, 4))) throw new UserError('Page not found.', 404); return y }
integrity.post('/editor/integrity/:year/publish', adminOnly, async (c) => {
  const y = reportYear(c)
  await c.env.DB.batch([c.env.DB.prepare('INSERT INTO integrity_reports (year, data, published_at) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET data = excluded.data, published_at = excluded.published_at').bind(y, JSON.stringify(await reportOf(c.env.DB, y)), now()), latestReport(c.env.DB)])
  return c.redirect(`/editor/integrity?year=${y}&ok=saved`, 303)
})
integrity.post('/editor/integrity/:year/hide', adminOnly, async (c) => {
  const y = reportYear(c)
  await c.env.DB.batch([c.env.DB.prepare('DELETE FROM integrity_reports WHERE year = ?').bind(y), latestReport(c.env.DB)])
  return c.redirect(`/editor/integrity?year=${y}&ok=saved`, 303)
})
/** The footer links to the newest one, and every page has the settings at hand. */
const latestReport = (db: D1Database) => db.prepare("INSERT INTO settings (key, value) VALUES ('integrity_year', COALESCE((SELECT MAX(year) FROM integrity_reports), '')) ON CONFLICT DO UPDATE SET value = excluded.value")
integrity.get('/integrity/:year', async (c) => {
  const r = await one<{ data: string; published_at: string }>(c.env.DB, 'SELECT * FROM integrity_reports WHERE year = ?', id(c, 'year'))
  if (!r) throw new UserError('This page was not found.', 404)
  const others = await all<{ year: number }>(c.env.DB, 'SELECT year FROM integrity_reports WHERE year <> ? ORDER BY year DESC', id(c, 'year'))
  const data = JSON.parse(r.data) as Report
  return c.html(<Page c={c} title={`${t('Integrity report')} ${data.year}`} description={`How ${c.get('settings').name} looked after research integrity in ${data.year}.`}><article class="stack" lang="en" dir="ltr"><div class="page-head"><div><h1>Integrity report {data.year}</h1><p class="muted">{c.get('settings').name}, as of <time datetime={r.published_at}>{mailDate(r.published_at)}</time></p></div></div><ReportView r={data} />{others.length > 0 && <p>Other years: {others.map((o, i) => <>{i > 0 && ', '}<a href={`/integrity/${o.year}`}>{o.year}</a></>)}</p>}</article></Page>)
})
