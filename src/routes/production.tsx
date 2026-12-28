// Copyediting, typesetting and proofs, from acceptance until the article is ready to publish
import { Hono } from 'hono'
import type { FC } from 'hono/jsx'
import { type App, type C, type FileRow, type Stage, type Submission, type User, UserError } from '../types'
import { handled, isAuthor, isEditor, mailEditors, origin, own, toldAbout } from '../lib/access'
import { editorOnly, me, signedIn } from '../lib/auth'
import { all, authorsOf, commit, logEvent, moveStage, now, one } from '../lib/db'
import { ACCEPT, storeFile } from '../lib/files'
import { id, readForm, text } from '../lib/form'
import { t } from '../lib/i18n'
import { mail } from '../lib/mail'
import { newUndo, undoable } from '../lib/undo'
import { Check, Field, names, Page, STAGES, When } from '../views/ui'
import { Files } from '../views/submission'

export const production = new Hono<App>()
production.use('/production/*', signedIn)

interface Note { stage: Exclude<Stage, ''>; note: string; created_at: string; name: string }
export const stageNotes = (db: D1Database, id: number) => all<Note>(db, "SELECT n.*, u.given_name || ' ' || u.family_name AS name FROM stage_notes n JOIN users u ON u.id = n.user_id WHERE submission_id = ? ORDER BY n.id", id)
const addNote = (db: D1Database, s: Submission, user: number, note: string) => (note ? [db.prepare('INSERT INTO stage_notes (submission_id, user_id, stage, note, created_at) VALUES (?, ?, ?, ?, ?)').bind(s.id, user, s.stage, note, now())] : [])

export const Steps: FC<{ stage: Stage }> = ({ stage }) => {
  const all = Object.keys(STAGES) as Exclude<Stage, ''>[]
  const at = all.indexOf(stage as Exclude<Stage, ''>)
  return <ol class="steps bare" aria-label={t('Production steps')}>{all.map((x, i) => <li class={i < at || stage === 'ready' ? 'done' : ''} aria-current={i === at ? 'step' : undefined}>{t(STAGES[x])}</li>)}</ol>
}
export const Notes: FC<{ notes: Note[] }> = ({ notes }) => <>{notes.length > 0 && <ul class="entries bare">{notes.map((n) => <li><strong>{n.name}</strong> <span class="muted">{t(STAGES[n.stage])} · <When at={n.created_at} /></span><p class="keep" dir="auto">{n.note}</p></li>)}</ul>}</>

/** What the copyeditor, or an editor doing the work, sends to the author. */
export const SendForm: FC<{ s: Submission }> = ({ s }) => {
  if (s.stage !== 'copyediting' && s.stage !== 'typesetting') return s.stage === 'ready' ? null : <p class="muted">{t('Waiting for the author.')}</p>
  const proof = s.stage === 'typesetting'
  return <form method="post" action={`/production/${s.id}/send`} enctype="multipart/form-data" class="fields">
    <input type="hidden" name="stage" value={s.stage} />
    <Field label={proof ? t('Proof (PDF)') : t('Copyedited file')} name="file" id="f-stage-file" type="file" accept={proof ? '.pdf' : ACCEPT} />
    <Field label={t('Message to the author')} name="note" id="f-stage-note" rows={4} max={5000} optional /><div><button class="button">{proof ? t('Send the proof') : t('Send for checking')}</button></div></form>
}
export const AuthorCheck: FC<{ s: Submission }> = ({ s }) => {
  const url = `/production/${s.id}/reply`
  if (s.stage === 'copyedit_author') return <form method="post" action={url} enctype="multipart/form-data" class="fields"><h3>{t('Check the copyedited file')}</h3><p>{t('Download the latest copyedited file below, answer any questions in it, and correct anything that changed your meaning.')}</p>
    <input type="hidden" name="stage" value={s.stage} /><Field label={t('Corrected file')} name="file" type="file" accept={ACCEPT} optional hint={t('Leave empty if you accept every change.')} /><Field label={t('Message to the copyeditor')} name="note" rows={4} max={5000} optional /><div><button class="button">{t('Send my answer')}</button></div></form>
  if (s.stage === 'proof_author') return <form method="post" action={url} class="fields"><h3>{t('Check the proof')}</h3><p>{t('Read the latest PDF below closely. Only errors can be corrected at this point, not the content.')}</p>
    <input type="hidden" name="stage" value={s.stage} /><Field label={t('Corrections')} name="note" rows={6} max={10000} optional hint={t('Give the page and line for each. Leave empty to approve the proof.')} /><Check name="approved" label={t('I approve this proof for publication without corrections.')} /><div><button class="button">{t('Send my answer')}</button></div></form>
  return null
}

/** For the assigned copyeditor, or an editor. Neither may be an author. */
const working = async (c: C) => {
  const s = await one<Submission>(c.env.DB, 'SELECT * FROM submissions WHERE id = ?', id(c))
  const u = me(c)
  if (!s || !(isEditor(u) || (u.is_copyeditor && s.staff_id === u.id)) || (await isAuthor(c.env.DB, u, s))) throw new UserError('This submission was not found.', 404)
  return s
}
const people = (c: C, s: Submission) => Promise.all([one<User>(c.env.DB, 'SELECT * FROM users WHERE id = ?', s.submitter_id), one<User>(c.env.DB, 'SELECT * FROM users WHERE id = ? AND is_copyeditor = 1 AND disabled = 0', s.staff_id ?? 0)])

production.get('/production/:id', async (c) => {
  const s = await working(c)
  if (isEditor(me(c))) return c.redirect(`/editor/submissions/${s.id}`)
  const [files, notes, authors] = await Promise.all([all<FileRow>(c.env.DB, "SELECT * FROM files WHERE submission_id = ? AND (kind IN ('copyedit', 'galley') OR (kind = 'manuscript' AND round = ?)) ORDER BY id", s.id, s.round), stageNotes(c.env.DB, s.id), authorsOf(c.env.DB, [s.id])])
  return c.html(<Page c={c} title={s.title}><nav class="crumbs" aria-label={t('Breadcrumb')}><a href="/dashboard">{t('Dashboard')}</a></nav>
    <div class="page-head"><div><h1 dir="auto">{s.title}</h1><p class="muted">{names(authors.get(s.id) ?? [])}</p></div></div><Steps stage={s.stage} />
    <section class="panel"><SendForm s={s} />{s.stage === 'ready' && <p>{t('This article is ready. Thank you.')}</p>}</section><section class="panel"><h2>{t('Files')}</h2><Files files={files} /></section>{notes.length > 0 && <section class="panel"><h2>{t('Messages')}</h2><Notes notes={notes} /></section>}</Page>)
})
/** The step a form was made for, so a form left open cannot act on a later step. */
const expect = (form: Awaited<ReturnType<typeof readForm>>, s: Submission, stages: Stage[]) => {
  if (s.status !== 'accepted' || !stages.includes(s.stage) || form.stage !== s.stage) throw new UserError('This submission has changed since you opened it. Please reload the page.', 409)
}
production.post('/production/:id/send', async (c) => {
  const s = await working(c)
  const f = await readForm(c)
  expect(f, s, ['copyediting', 'typesetting'])
  const db = c.env.DB
  const proof = s.stage === 'typesetting'
  const note = text(f, 'note', 'Message to the author', { max: 5000, optional: true })
  const [submitter] = await people(c, s)
  const file = await storeFile(c, f.file, s.id, proof ? 'galley' : 'copyedit', s.round)
  await commit(db, [moveStage(db, s.id, [s.stage], proof ? 'proof_author' : 'copyedit_author'), file, ...addNote(db, s, me(c).id, note), logEvent(db, s.id, me(c).id, proof ? 'Proof sent to the author' : 'Copyedited file sent to the author'),
    mail(db, submitter!, proof ? 'proof' : 'check', { title: s.title, id: String(s.id), note }, `${origin(c)}/submissions/${s.id}`)])
  return c.redirect(`${isEditor(me(c)) ? '/editor/submissions' : '/production'}/${s.id}?ok=stagesent`, 303)
})
production.post('/production/:id/reply', async (c) => {
  const s = await own(c)
  const f = await readForm(c)
  expect(f, s, ['copyedit_author', 'proof_author'])
  const db = c.env.DB
  const note = text(f, 'note', 'Message', { max: 10000, optional: true })
  const proof = s.stage === 'proof_author'
  if (proof && !note === (f.approved !== '1')) throw new UserError('Please either list corrections or approve the proof.')
  const file = !proof && f.file instanceof File && f.file.size ? [await storeFile(c, f.file, s.id, 'copyedit', s.round)] : []
  const done = proof && !note
  const [, staff] = await people(c, s)
  // A copyeditor who already hears about this as an editor gets one message
  const twice = staff && (await toldAbout(db, s.id)).some((e) => e.id === staff.id)
  const news = done ? 'has approved the proof' : proof ? 'has sent corrections to the proof' : 'has checked the copyedited file'
  await commit(db, [moveStage(db, s.id, [s.stage], done ? 'ready' : 'typesetting'), ...file, ...addNote(db, s, me(c).id, note), logEvent(db, s.id, me(c).id, `Author ${news}`),
    ...await mailEditors(c, s, 'author_answer', { title: s.title, answer: news }), ...(staff && !twice ? [mail(db, staff, 'author_answer', { title: s.title, answer: news }, `${origin(c)}/production/${s.id}`)] : [])])
  return c.redirect(`/submissions/${s.id}?ok=stagesent`, 303)
})

/** Messages about a step that an editor chose by hand: to the author when it is their turn, and to the copyeditor who has the paper. */
export async function tellStage(c: C, s: Submission, stage: Stage, undo: string) {
  if (s.stage === stage && s.status === 'accepted') return []
  const [submitter, staff] = await people(c, s)
  if (submitter && (stage === 'copyedit_author' || stage === 'proof_author')) return [mail(c.env.DB, submitter, stage === 'proof_author' ? 'proof' : 'check', { title: s.title, id: String(s.id), note: '' }, `${origin(c)}/submissions/${s.id}`, undo)]
  // Taking a finished article out of an issue changes nothing for the copyeditor
  const news = stage && !(s.status === 'scheduled' && stage === 'ready') && staff && staff.id !== me(c).id
  return news ? [mail(c.env.DB, staff, 'step_moved', { title: s.title, step: STAGES[stage] }, `${origin(c)}/production/${s.id}`, undo)] : []
}

/** Editors assign a copyeditor and can move the work to any step. */
production.post('/editor/submissions/:id/stage', editorOnly, async (c) => {
  const s = await handled(c)
  const f = await readForm(c)
  const db = c.env.DB
  const stage = text(f, 'stage', 'Step')
  if (!Object.hasOwn(STAGES, stage)) throw new UserError('Please choose a step.')
  if (s.status !== 'accepted') throw new UserError('Only accepted submissions are in production.', 409)
  const chosen = text(f, 'staff', 'Copyeditor', { optional: true })
  const staff = chosen ? await one<User>(db, 'SELECT * FROM users WHERE id = ? AND is_copyeditor = 1 AND disabled = 0', Number(chosen) || 0) : null
  if (chosen && !staff) throw new UserError('Please choose a copyeditor from the list.')
  if (staff && await isAuthor(db, staff, s)) throw new UserError('This person is an author of the submission.')
  const undo = newUndo()
  await commit(db, [undoable(c, undo, 'Production step', [{ do: 'set', table: 'submissions', where: { id: s.id, status: 'accepted', stage, staff_id: staff?.id ?? null }, values: { stage: s.stage, staff_id: s.staff_id } }], s.id), moveStage(db, s.id, [text(f, 'from', 'Step') as Stage], stage as Stage), db.prepare('UPDATE submissions SET staff_id = ? WHERE id = ?').bind(staff?.id ?? null, s.id), logEvent(db, s.id, me(c).id, `Production: ${STAGES[stage as keyof typeof STAGES]}${staff ? `, ${staff.given_name} ${staff.family_name}` : ''}`),
    ...await tellStage(c, { ...s, staff_id: staff && staff.id !== s.staff_id ? null : staff?.id ?? null }, stage as Stage, undo), ...(staff && staff.id !== s.staff_id ? [mail(db, staff, 'copyediting', { title: s.title }, `${origin(c)}/production/${s.id}`, undo)] : [])])
  return c.redirect(`/editor/submissions/${s.id}?ok=saved&undo=${undo}`, 303)
})
