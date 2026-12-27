// Author and reviewer pages
import { Hono } from 'hono'
import { type App, type C, type FileRow, type Review, type Submission, type User, UserError } from '../types'
import { me, signedIn } from '../lib/auth'
import { all, authorsOf, commit, issueName, logEvent, move, now, one, publishedIssues, run } from '../lib/db'
import { ACCEPT, sendFile, storeFile } from '../lib/files'
import { id, readForm, text } from '../lib/form'
import { mail } from '../lib/mail'
import { day } from '../lib/text'
import { Check, Field, origin, Page, StatusTag, When } from '../views/ui'
import { Files, readSubmission, saveAuthors, SubmissionFields } from '../views/submission'

export const workspace = new Hono<App>()
for (const path of ['/dashboard', '/submit', '/submissions/*', '/reviews/*', '/files/*']) workspace.use(path, signedIn)

export const RECOMMENDATIONS: Record<string, string> = { accept: 'Accept', minor: 'Minor revisions', major: 'Major revisions', reject: 'Decline' }
const OPEN = ['submitted', 'in_review', 'revisions'] as const

/** True when this person wrote or sent the submission, so must not handle or review it. */
export const isAuthor = async (db: D1Database, user: Pick<User, 'id' | 'email'>, s: Pick<Submission, 'id' | 'submitter_id'>) =>
  s.submitter_id === user.id || !!(await one(db, 'SELECT 1 FROM authors WHERE submission_id = ? AND email = ?', s.id, user.email))

/** Mail for every editor who is not an author of the submission. */
export async function mailEditors(c: C, s: Pick<Submission, 'id' | 'submitter_id'>, subject: string, body: string) {
  const editors = await all<User>(c.env.DB, 'SELECT * FROM users u WHERE is_editor = 1 AND disabled = 0 AND id <> ? AND NOT EXISTS (SELECT 1 FROM authors a WHERE a.submission_id = ? AND a.email = u.email)', s.submitter_id, s.id)
  return editors.map((e) => mail(c.env.DB, e.email, subject, `${body}\n\n${origin(c)}/editor/submissions/${s.id}`))
}

workspace.get('/dashboard', async (c) => {
  const u = me(c)
  const [mine, reviews] = await Promise.all([
    all<Submission>(c.env.DB, 'SELECT * FROM submissions WHERE submitter_id = ? ORDER BY updated_at DESC', u.id),
    all<Review & { title: string }>(c.env.DB, "SELECT r.*, s.title FROM reviews r JOIN submissions s ON s.id = r.submission_id WHERE r.reviewer_id = ? AND r.status <> 'cancelled' ORDER BY r.status IN ('invited', 'accepted') DESC, r.due_at DESC", u.id),
  ])
  const label = { invited: ['Reply needed', 'act'], accepted: ['Review due', 'act'], completed: ['Completed', 'good'], declined: ['Declined', ''], cancelled: ['Cancelled', ''] } as const
  return c.html(<Page c={c} title="Dashboard">
    <div class="page-head"><h1>Dashboard</h1>{c.get('settings').accepting === '1' && <a class="button" href="/submit">New submission</a>}</div>
    {reviews.length > 0 && <section class="panel"><h2>Your reviews</h2><div class="scroll" tabindex={0} role="region" aria-label="Table"><table><thead><tr><th scope="col">Manuscript</th><th scope="col">Status</th><th scope="col">Due</th></tr></thead><tbody>
      {reviews.map((r) => <tr><th scope="row"><a href={`/reviews/${r.id}`}>{r.title}</a></th><td><span class={`status ${label[r.status][1]}`}>{label[r.status][0]}</span></td><td class="mono">{day(r.due_at)}</td></tr>)}
    </tbody></table></div></section>}
    <section class="panel"><h2>Your submissions</h2>{mine.length ? <div class="scroll" tabindex={0} role="region" aria-label="Table"><table><thead><tr><th scope="col">Title</th><th scope="col">Status</th><th scope="col">Updated</th></tr></thead><tbody>
      {mine.map((s) => <tr><th scope="row"><a href={`/submissions/${s.id}`}>{s.title}</a></th><td><StatusTag status={s.status} /></td><td class="mono">{day(s.updated_at)}</td></tr>)}
    </tbody></table></div> : <p class="muted">You have not submitted anything yet.</p>}</section>
  </Page>)
})

const openSections = (db: D1Database) => all<{ id: number; title: string; description: string }>(db, 'SELECT id, title, description FROM sections WHERE open = 1 ORDER BY position')
const mustAccept = (c: C) => { if (c.get('settings').accepting !== '1') throw new UserError('The journal is not accepting submissions at the moment.', 403) }

workspace.get('/submit', async (c) => {
  mustAccept(c)
  return c.html(<Page c={c} title="Submit a manuscript"><div class="page-head"><h1>Submit a manuscript</h1></div>
    <form method="post" enctype="multipart/form-data" class="panel fields">
      <SubmissionFields authors={[me(c)]} sections={await openSections(c.env.DB)} />
      <Field label="Manuscript file" name="file" type="file" accept={ACCEPT} hint="Word, OpenDocument, RTF, LaTeX, ZIP or PDF, up to 20 MB. Remove author names from the file, because reviewers will read it." />
      <Field label="Note to the editor" name="note" rows={4} max={5000} optional hint="Reviewers do not see this." />
      <Check name="original" required label="This work is original and is not under review elsewhere." />
      <Check name="agreed" required label="Every author has approved this submission, and the file does not show author names." />
      <div><button class="button">Send submission</button></div>
    </form></Page>)
})
workspace.post('/submit', async (c) => {
  mustAccept(c)
  const f = await readForm(c)
  const v = readSubmission(f, await openSections(c.env.DB))
  const note = text(f, 'note', 'Note to the editor', { max: 5000, optional: true })
  if (f.original !== '1' || f.agreed !== '1') throw new UserError('Please confirm both statements at the end of the form.')
  const u = me(c)
  const db = c.env.DB
  const created = (await one<{ id: number }>(db, "INSERT INTO submissions (submitter_id, section_id, title, abstract, keywords, refs, note, declarations, status, submitted_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'submitted', ?, ?) RETURNING id", u.id, v.section, v.title, v.abstract, v.keywords, v.refs, note, v.declarations, now(), now()))!
  try {
    const file = await storeFile(c, f.file, created.id, 'manuscript', 1)
    await db.batch([...saveAuthors(db, created.id, v.authors), file, logEvent(db, created.id, u.id, 'Submitted'),
      mail(db, u.email, `Submission received: ${v.title}`, `Dear ${u.given_name} ${u.family_name},\n\nThank you for submitting "${v.title}" to ${c.get('settings').name}. You can follow its progress here:\n\n${origin(c)}/submissions/${created.id}`)])
  } catch (e) {
    await run(db, 'DELETE FROM submissions WHERE id = ?', created.id)
    throw e
  }
  const notices = await mailEditors(c, { id: created.id, submitter_id: u.id }, `New submission: ${v.title}`, `A new manuscript was submitted: "${v.title}".`)
  if (notices.length) await db.batch(notices)
  return c.redirect(`/submissions/${created.id}?ok=sent`, 303)
})

const own = async (c: C) => {
  const s = await one<Submission>(c.env.DB, 'SELECT * FROM submissions WHERE id = ? AND submitter_id = ?', id(c), me(c).id)
  if (!s) throw new UserError('This submission was not found.', 404)
  return s
}

workspace.get('/submissions/:id', async (c) => {
  const s = await own(c)
  const db = c.env.DB
  const [files, decisions, reviews, issues, people] = await Promise.all([
    all<FileRow>(db, "SELECT * FROM files WHERE submission_id = ? AND kind <> 'review' ORDER BY id", s.id),
    all<{ round: number; decision: string; message: string; created_at: string }>(db, 'SELECT * FROM decisions WHERE submission_id = ? ORDER BY id DESC', s.id),
    // Reviews appear only once the editor has decided on that round
    all<Review>(db, "SELECT r.* FROM reviews r WHERE r.submission_id = ? AND r.status = 'completed' AND EXISTS (SELECT 1 FROM decisions d WHERE d.submission_id = r.submission_id AND d.round = r.round) ORDER BY r.id", s.id),
    publishedIssues(db), authorsOf(db, [s.id]),
  ])
  const issue = issues.find((i) => i.id === s.issue_id)
  return c.html(<Page c={c} title={s.title}>
    <nav class="crumbs" aria-label="Breadcrumb"><a href="/dashboard">Dashboard</a></nav>
    <div class="page-head"><div><h1>{s.title}</h1><p class="muted">Submission {s.id} · sent <When at={s.submitted_at} /></p></div><StatusTag status={s.status} /></div>
    {s.status === 'published' && <p><a class="button" href={`/article/${s.id}`}>View the published article</a> {issue && issueName(issue)}</p>}
    {s.status === 'revisions' && <form method="post" action={`/submissions/${s.id}/revision`} enctype="multipart/form-data" class="panel fields"><h2>Send your revised manuscript</h2>
      <Field label="Revised file" name="file" type="file" accept={ACCEPT} hint="Remove author names from the file." /><Field label="Response to the reviewers" name="note" rows={6} max={20000} hint="Editors see this. Do not include author names, as editors may share it with reviewers." /><div><button class="button">Send revision</button></div></form>}
    {decisions.map((d) => <section class="panel"><h2>{{ accept: 'Accepted', revisions: 'Revisions requested', decline: 'Declined' }[d.decision]}, round {d.round}</h2><p class="muted"><When at={d.created_at} /></p><p class="keep prose">{d.message}</p>
      {reviews.filter((r) => r.round === d.round && r.comments_author).map((r, i) => <><h3>Reviewer {i + 1}</h3><p class="keep prose">{r.comments_author}</p></>)}</section>)}
    <section class="panel"><h2>Files</h2><Files files={files} /></section>
    <section class="panel prose"><h2>Details</h2><p>{(people.get(s.id) ?? []).map((a) => `${a.given_name} ${a.family_name}`).join(', ')}</p><p class="keep">{s.abstract}</p><p class="muted">{s.keywords}</p><h3>Declarations</h3><p class="keep">{s.declarations}</p></section>
    {(OPEN as readonly string[]).includes(s.status) && <form method="post" action={`/submissions/${s.id}/withdraw`} class="panel" data-confirm="Withdraw this submission? This cannot be undone."><button class="button danger">Withdraw this submission</button></form>}
  </Page>)
})
workspace.post('/submissions/:id/revision', async (c) => {
  const s = await own(c)
  const f = await readForm(c)
  const note = text(f, 'note', 'Response to the reviewers', { max: 20000 })
  if (s.status !== 'revisions') throw new UserError('The editor is not waiting for a revision.', 409)
  const db = c.env.DB
  const file = await storeFile(c, f.file, s.id, 'manuscript', s.round + 1)
  await commit(db, [move(db, s.id, ['revisions'], 'in_review'), db.prepare('UPDATE submissions SET round = round + 1, note = ? WHERE id = ?').bind(note, s.id), file, logEvent(db, s.id, me(c).id, `Revision sent, round ${s.round + 1}`),
    ...await mailEditors(c, s, `Revision received: ${s.title}`, `A revised version of "${s.title}" has arrived.`)])
  return c.redirect(`/submissions/${s.id}?ok=revised`, 303)
})
workspace.post('/submissions/:id/withdraw', async (c) => {
  const s = await own(c)
  const db = c.env.DB
  await commit(db, [move(db, s.id, [...OPEN], 'withdrawn'), db.prepare("UPDATE reviews SET status = 'cancelled' WHERE submission_id = ? AND status IN ('invited', 'accepted')").bind(s.id), logEvent(db, s.id, me(c).id, 'Withdrawn by the author'),
    ...await mailEditors(c, s, `Withdrawn: ${s.title}`, `The author has withdrawn "${s.title}".`)])
  return c.redirect(`/submissions/${s.id}?ok=withdrawn`, 303)
})

const assigned = async (c: C) => {
  const r = await one<Review & Pick<Submission, 'title' | 'abstract' | 'keywords'>>(c.env.DB, 'SELECT r.*, s.title, s.abstract, s.keywords FROM reviews r JOIN submissions s ON s.id = r.submission_id WHERE r.id = ? AND r.reviewer_id = ?', id(c), me(c).id)
  if (!r) throw new UserError('This review was not found.', 404)
  if (r.status === 'cancelled') throw new UserError('This review is no longer needed. Thank you for your help.', 409)
  return r
}
workspace.get('/reviews/:id', async (c) => {
  const r = await assigned(c)
  const files = r.status === 'accepted' || r.status === 'completed' ? await all<FileRow>(c.env.DB, "SELECT * FROM files WHERE submission_id = ? AND kind = 'manuscript' AND round = ? ORDER BY id", r.submission_id, r.round) : []
  return c.html(<Page c={c} title={`Review: ${r.title}`}>
    <nav class="crumbs" aria-label="Breadcrumb"><a href="/dashboard">Dashboard</a></nav>
    <div class="page-head"><div><h1>{r.title}</h1><p class="muted">Review due <When at={r.due_at} /> · round {r.round}</p></div></div>
    <section class="panel prose"><h2>Abstract</h2><p class="keep">{r.abstract}</p><p class="muted">{r.keywords}</p></section>
    {r.status === 'invited' && <form method="post" action={`/reviews/${r.id}/reply`} class="panel fields"><h2>Can you review this manuscript?</h2><p>Please decline if you have a conflict of interest or recognise the author. The manuscript is confidential.</p><div class="row"><button class="button" name="reply" value="accept">Accept</button><button class="button quiet" name="reply" value="decline">Decline</button></div></form>}
    {files.length > 0 && <section class="panel"><h2>Manuscript</h2><Files files={files} anonymous /></section>}
    {r.status === 'accepted' && <form method="post" action={`/reviews/${r.id}/complete`} enctype="multipart/form-data" class="panel fields"><h2>Your review</h2>
      <Field label="Recommendation" name="recommendation" options={[['', 'Choose…'], ...Object.entries(RECOMMENDATIONS)]} /><Field label="Comments for the author" name="comments_author" rows={10} max={30000} hint="The author can read these after the editor decides. Do not identify yourself." />
      <Field label="Confidential comments for the editor" name="comments_editor" rows={4} max={10000} optional /><Field label="Attachment for the editor" name="file" type="file" accept={ACCEPT} optional hint="Only editors can open this." /><div><button class="button">Send review</button></div></form>}
    {r.status === 'completed' && <section class="panel prose"><h2>Your review</h2><p><strong>{RECOMMENDATIONS[r.recommendation!]}</strong></p><p class="keep">{r.comments_author}</p>{r.comments_editor && <><h3>For the editor</h3><p class="keep">{r.comments_editor}</p></>}</section>}
  </Page>)
})
workspace.post('/reviews/:id/reply', async (c) => {
  const r = await assigned(c)
  const accept = text(await readForm(c), 'reply', 'Your reply') === 'accept'
  const changed = await run(c.env.DB, "UPDATE reviews SET status = ? WHERE id = ? AND status = 'invited'", accept ? 'accepted' : 'declined', r.id)
  if (!changed) throw new UserError('You have already replied to this invitation.', 409)
  await c.env.DB.batch([logEvent(c.env.DB, r.submission_id, me(c).id, accept ? 'Review invitation accepted' : 'Review invitation declined'), ...await mailEditors(c, { id: r.submission_id, submitter_id: 0 }, `Reviewer ${accept ? 'accepted' : 'declined'}: ${r.title}`, `A reviewer has ${accept ? 'accepted' : 'declined'} the invitation for "${r.title}".`)])
  return c.redirect(accept ? `/reviews/${r.id}?ok=accepted` : '/dashboard?ok=declined', 303)
})
workspace.post('/reviews/:id/complete', async (c) => {
  const r = await assigned(c)
  if (r.status !== 'accepted') throw new UserError('This review has already been sent.', 409)
  const f = await readForm(c)
  const recommendation = text(f, 'recommendation', 'Recommendation')
  if (!Object.hasOwn(RECOMMENDATIONS, recommendation)) throw new UserError('Please choose a recommendation.')
  const comments = [text(f, 'comments_author', 'Comments for the author', { max: 30000 }), text(f, 'comments_editor', 'Comments for the editor', { max: 10000, optional: true })] as const
  const db = c.env.DB
  let file: number | null = null
  if (f.file instanceof File && f.file.size) file = (await (await storeFile(c, f.file, r.submission_id, 'review', r.round)).run()).meta.last_row_id
  if (!(await run(db, "UPDATE reviews SET status = 'completed', recommendation = ?, comments_author = ?, comments_editor = ?, file_id = ?, completed_at = ? WHERE id = ? AND status = 'accepted'", recommendation, ...comments, file, now(), r.id))) throw new UserError('This review has already been sent or is no longer needed.', 409)
  await db.batch([logEvent(db, r.submission_id, me(c).id, 'Review completed'), ...await mailEditors(c, { id: r.submission_id, submitter_id: 0 }, `Review received: ${r.title}`, `A review of "${r.title}" has arrived.`)])
  return c.redirect(`/reviews/${r.id}?ok=reviewed`, 303)
})

workspace.get('/files/:id', async (c) => {
  const u = me(c)
  const file = await one<FileRow>(c.env.DB, 'SELECT * FROM files WHERE id = ?', id(c))
  const s = file && await one<Submission>(c.env.DB, 'SELECT * FROM submissions WHERE id = ?', file.submission_id)
  if (file && s) {
    // Being an author takes priority over being an editor
    if (await isAuthor(c.env.DB, u, s)) { if (s.submitter_id === u.id && file.kind !== 'review') return sendFile(c, file) }
    else if (u.is_editor || u.is_admin) return sendFile(c, file)
    else if (file.kind === 'manuscript' && await one(c.env.DB, "SELECT 1 FROM reviews WHERE submission_id = ? AND reviewer_id = ? AND round = ? AND status IN ('accepted', 'completed')", s.id, u.id, file.round)) return sendFile(c, file, { anonymous: true })
  }
  throw new UserError('This file was not found.', 404)
})
