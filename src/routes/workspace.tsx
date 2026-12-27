// Author and reviewer pages
import { Hono } from 'hono'
import type { FC } from 'hono/jsx'
import { type App, type C, type FileRow, type Issue, type Review, type Submission, UserError } from '../types'
import { isAuthor, isEditor, isGuest, mailEditors, mailGuests, openCalls, own, placeBySection } from '../lib/access'
import { me, signedIn } from '../lib/auth'
import { all, authorsOf, commit, issueName, logEvent, move, now, one, publishedIssues, run } from '../lib/db'
import { ACCEPT, sendFile, storeFile } from '../lib/files'
import { id, readForm, text } from '../lib/form'
import { t } from '../lib/i18n'
import { type Answer, answersOf, DECLINE_REASONS, inLetters, optionsOf, type Question, questionsFor, readAnswers, REVIEW_MEANS, isReviewType } from '../lib/review'
import { mail } from '../lib/mail'
import { date, day } from '../lib/text'
import { Check, Field, origin, Page, STAGES, StatusTag, When } from '../views/ui'
import { DECLARATIONS, Files, readSubmission, saveAuthors, saveDeclarations, Statements, SubmissionFields } from '../views/submission'

import { active } from '../plugins'
import { drafted, draftedList, draftOf, dropDraft } from '../lib/drafts'
import { DraftNote } from './drafts'
import { AuthorCheck, Notes, stageNotes, Steps } from './production'

export const workspace = new Hono<App>()
for (const path of ['/dashboard', '/submit', '/submissions/*', '/reviews/*', '/files/*']) workspace.use(path, signedIn)

export const RECOMMENDATIONS: Record<string, string> = { accept: 'Accept', minor: 'Minor revisions', major: 'Major revisions', reject: 'Decline' }
const OPEN = ['submitted', 'in_review', 'revisions'] as const

workspace.get('/dashboard', async (c) => {
  const u = me(c)
  const [mine, reviews, tasks, draft, special] = await Promise.all([
    all<Submission>(c.env.DB, 'SELECT * FROM submissions WHERE submitter_id = ? ORDER BY updated_at DESC', u.id),
    all<Review & { title: string; certificate: number | null }>(c.env.DB, "SELECT r.*, s.title, (SELECT k.id FROM certificates k WHERE k.submission_id = r.submission_id AND k.reviewer_id = r.reviewer_id AND k.round = r.round) AS certificate FROM reviews r JOIN submissions s ON s.id = r.submission_id WHERE r.reviewer_id = ? AND r.status <> 'cancelled' ORDER BY r.status IN ('invited', 'accepted') DESC, r.due_at DESC", u.id),
    u.is_copyeditor ? all<Submission>(c.env.DB, "SELECT * FROM submissions WHERE staff_id = ? AND status = 'accepted' ORDER BY stage IN ('copyediting', 'typesetting') DESC, updated_at", u.id) : [],
    draftOf(c, 'submit'),
    all<Issue & { open: number }>(c.env.DB, "SELECT i.*, (SELECT COUNT(*) FROM submissions s WHERE s.special_id = i.id AND s.status IN ('submitted', 'in_review')) AS open FROM issues i JOIN guest_editors g ON g.issue_id = i.id WHERE g.user_id = ? ORDER BY i.published_at IS NULL DESC, i.id DESC", u.id),
  ])
  const label = { invited: ['Reply needed', 'act'], accepted: ['Review due', 'act'], completed: ['Completed', 'good'], declined: ['Declined', ''], cancelled: ['Cancelled', ''] } as const
  return c.html(<Page c={c} title={t('Dashboard')}>
    <div class="page-head"><h1>{t('Dashboard')}</h1>{c.get('settings').accepting === '1' && <a class="button" href="/submit">{t('New submission')}</a>}</div>
    {draft && <section class="panel"><h2>{t('Unfinished submission')}</h2><p dir="auto"><strong>{drafted(draft, 'title') || t('No title yet')}</strong></p><p class="muted">{t('Saved on')}{' '}<When at={draft.updated_at} /></p><p><a class="button" href="/submit">{t('Go on writing')}</a></p></section>}
    {special.length > 0 && <section class="panel"><h2>{t('Special issues you edit')}</h2><ul class="entries bare">{special.map((i) => <li><a href={`/guest/${i.id}`} dir="auto">{i.title || issueName(i)}</a> {i.open > 0 && <span class="status act">{t('{n} under review', { n: i.open })}</span>}</li>)}</ul></section>}
    {!!u.is_publisher && <section class="panel"><h2>{t('Publisher office')}</h2><p>{t('The progress of the journal in numbers, and the publisher’s documents.')}</p><p><a class="button" href="/publisher/office">{t('Open the publisher office')}</a></p></section>}
    {reviews.length > 0 && <section class="panel"><h2>{t('Your reviews')}</h2><div class="scroll" tabindex={0} role="region" aria-label={t('Table')}><table><thead><tr><th scope="col">{t('Manuscript')}</th><th scope="col">{t('Status')}</th><th scope="col">{t('Due')}</th></tr></thead><tbody>
      {reviews.map((r) => <tr><th scope="row"><a href={`/reviews/${r.id}`} dir="auto">{r.title}</a></th><td><span class={`status ${label[r.status][1]}`}>{t(label[r.status][0])}</span>{r.certificate && <> <a href={`/certificates/${r.certificate}`}>{t('Certificate')}<span class="sr">: {r.title}</span></a></>}</td><td class="mono">{day(r.due_at)}</td></tr>)}
    </tbody></table></div></section>}
    {tasks.length > 0 && <section class="panel"><h2>{t('Copyediting and proofs')}</h2><ul class="entries bare">{tasks.map((s) => <li><a href={`/production/${s.id}`} dir="auto">{s.title}</a> <span class={`status ${s.stage === 'copyediting' || s.stage === 'typesetting' ? 'act' : ''}`}>{t(STAGES[s.stage as keyof typeof STAGES])}</span></li>)}</ul></section>}
    <section class="panel"><h2>{t('Your submissions')}</h2>{mine.length ? <div class="scroll" tabindex={0} role="region" aria-label={t('Table')}><table><thead><tr><th scope="col">{t('Title')}</th><th scope="col">{t('Status')}</th><th scope="col">{t('Updated')}</th></tr></thead><tbody>
      {mine.map((s) => <tr><th scope="row"><a href={`/submissions/${s.id}`} dir="auto">{s.title}</a></th><td><StatusTag status={s.status} />{s.status === 'accepted' && s.stage.endsWith('_author') && <> <span class="status act">{t('Your answer is needed')}</span></>}</td><td class="mono">{day(s.updated_at)}</td></tr>)}
    </tbody></table></div> : <p class="muted">{t('You have not submitted anything yet.')}</p>}</section>
  </Page>)
})

const openSections = (db: D1Database) => all<{ id: number; title: string; description: string }>(db, 'SELECT id, title, description FROM sections WHERE open = 1 ORDER BY position')
const mustAccept = (c: C) => { if (c.get('settings').accepting !== '1') throw new UserError('The journal is not accepting submissions at the moment.', 403) }

/** The kind of review that new submissions get. */
const typeNow = (c: C) => { const v = c.get('settings').review_type; return isReviewType(v) ? v : 'double' }

workspace.get('/submit', async (c) => {
  mustAccept(c)
  const [d, specials] = await Promise.all([draftOf(c, 'submit'), openCalls(c.env.DB)])
  const asked = Number(c.req.query('special')) || null
  const type = typeNow(c)
  const value = (name: string) => drafted(d, name) ?? ''
  const s = d ? { ...Object.fromEntries(['title', 'abstract', 'keywords', 'refs', 'title_alt', 'abstract_alt', ...DECLARATIONS.map(([k]) => k)].map((k) => [k, value(k)])), section_id: Number(value('section')), special_id: asked ?? (Number(value('special')) || null), language: value('language') === 'ur' ? 'ur' as const : 'en' as const } : asked ? { special_id: asked } : undefined
  const column = (name: string, i: number) => draftedList(d, `author_${name}`)[i] ?? ''
  const authors = d ? draftedList(d, 'author_given').slice(0, 50).map((given_name, i) => ({ given_name, family_name: column('family', i), email: column('email', i), orcid: column('orcid', i), affiliation: column('affiliation', i), country: column('country', i), ror: column('ror', i) })) : []
  return c.html(<Page c={c} title={t('Submit a manuscript')}><div class="page-head"><h1>{t('Submit a manuscript')}</h1></div>
    <form method="post" enctype="multipart/form-data" class="panel fields" data-draft="submit" data-wizard><DraftNote draft={d} file />
      {/* The browser script turns the parts below into steps. Without it, this is one long form */}
      <input type="hidden" name="step" value={value('step') || '0'} />
      <div data-wizard-head hidden><p data-wizard-text id="wizard-text" tabindex={-1}>{t('Step {n} of {total}: {name}')}</p><progress value="0" max="5" aria-labelledby="wizard-text"></progress></div>
      <div class="fields" data-step={t('Manuscript')} data-autofill>
      <Field label={t('Manuscript file')} name="file" type="file" accept={ACCEPT} hint={type === 'double' ? t('Remove author names from the text, because reviewers will read it. Names in the file’s properties, comments and tracked changes are removed for you.') : t('Names in the file’s properties, comments and tracked changes are removed for you.')} />
      <p class="muted" data-autofill-note hidden>{t('After you choose a DOCX or PDF file, the title, abstract, keywords, references and statements are filled in where they can be read. Your browser does this. Please check them in the next steps.')}</p><p role="status" class="keep" data-autofill-status></p>
      <p>{t(REVIEW_MEANS[type])}</p>
      </div>
      <SubmissionFields s={s} authors={authors.length ? authors : [me(c)]} sections={await openSections(c.env.DB)} specials={specials} />
      <div class="fields" data-step={t('Sending')}>
      <Field label={t('Note to the editor')} name="note" value={value('note')} rows={4} max={5000} optional hint={t('Reviewers do not see this.')} />
      <Check name="original" required label={t('This work is original and is not under review elsewhere.')} />
      <Check name="agreed" required label={type === 'double' ? t('Every author has approved this submission, and the file does not show author names.') : t('Every author has approved this submission.')} />
      <div><button class="button" data-wizard-send>{t('Send submission')}</button></div>
      </div>
      <div class="row" data-wizard-nav hidden><button type="button" class="button" data-wizard-next>{t('Save and go on')}</button><button type="button" class="button quiet" data-wizard-back>{t('Back')}</button><button type="button" class="button quiet" data-wizard-later>{t('Finish later')}</button></div>
    </form></Page>)
})
workspace.post('/submit', async (c) => {
  mustAccept(c)
  const f = await readForm(c)
  const v = readSubmission(f, await openSections(c.env.DB), await openCalls(c.env.DB))
  const note = text(f, 'note', 'Note to the editor', { max: 5000, optional: true })
  if (f.original !== '1' || f.agreed !== '1') throw new UserError('Please confirm both statements at the end of the form.')
  const u = me(c)
  const db = c.env.DB
  // A number in the trash is not given out again, so that links to it stay right
  const created = (await one<{ id: number }>(db, "INSERT INTO submissions (id, submitter_id, section_id, special_id, title, abstract, keywords, refs, note, language, title_alt, abstract_alt, status, submitted_at, updated_at) VALUES ((SELECT MAX(COALESCE((SELECT MAX(id) FROM submissions), 0), COALESCE((SELECT MAX(item) FROM trash WHERE kind = 'submission'), 0)) + 1), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'submitted', ?, ?) RETURNING id", u.id, v.section, v.special, v.title, v.abstract, v.keywords, v.refs, note, v.language, v.title_alt, v.abstract_alt, now(), now()))!
  try {
    const file = await storeFile(c, f.file, created.id, 'manuscript', 1)
    await db.batch([db.prepare('UPDATE submissions SET review_type = ? WHERE id = ?').bind(typeNow(c), created.id), ...saveAuthors(db, created.id, v.authors), saveDeclarations(db, created.id, v.declared), file, dropDraft(c, 'submit'), logEvent(db, created.id, u.id, 'Submitted'),
      mail(db, u, 'received', { title: v.title, id: String(created.id), email: u.email, ...inLetters(typeNow(c)) }, `${origin(c)}/submissions/${created.id}`)])
  } catch (e) {
    await run(db, 'DELETE FROM submissions WHERE id = ?', created.id)
    throw e
  }
  const placed = await placeBySection(c, { id: created.id, title: v.title })
  const notices = placed.length ? [...placed, ...await mailGuests(c, created, 'new_submission', { title: v.title })] : await mailEditors(c, created, 'new_submission', { title: v.title })
  if (notices.length) await db.batch(notices)
  return c.redirect(`/submissions/${created.id}?ok=sent`, 303)
})

workspace.get('/submissions/:id', async (c) => {
  const s = await own(c)
  const db = c.env.DB
  const [files, decisions, reviews, issues, people, notes, panels] = await Promise.all([
    all<FileRow>(db, "SELECT * FROM files WHERE submission_id = ? AND kind <> 'review' ORDER BY id", s.id),
    all<{ round: number; decision: string; message: string; due_on: string; created_at: string }>(db, 'SELECT * FROM decisions WHERE submission_id = ? ORDER BY id DESC', s.id),
    // Reviews appear only once the editor has decided on that round
    all<Review & { reviewer: string }>(db, "SELECT r.*, u.given_name || ' ' || u.family_name AS reviewer FROM reviews r JOIN users u ON u.id = r.reviewer_id WHERE r.submission_id = ? AND r.status = 'completed' AND EXISTS (SELECT 1 FROM decisions d WHERE d.submission_id = r.submission_id AND d.round = r.round) ORDER BY r.id", s.id),
    publishedIssues(db), authorsOf(db, [s.id]), stageNotes(db, s.id), Promise.all(active(c.get('settings')).map((p) => p.authorPanel?.(c, s))),
  ])
  const issue = issues.find((i) => i.id === s.issue_id)
  const draft = s.status === 'revisions' ? await draftOf(c, `revision-${s.id}-${s.round}`) : null
  return c.html(<Page c={c} title={s.title}>
    <nav class="crumbs" aria-label={t('Breadcrumb')}><a href="/dashboard">{t('Dashboard')}</a></nav>
    <div class="page-head"><div><h1 dir="auto">{s.title}</h1><p class="muted">{t('Submission {id}', { id: s.id })} · {t('Received')} <When at={s.submitted_at} /></p></div><StatusTag status={s.status} /></div>
    {s.status === 'published' && <p><a class="button" href={`/article/${s.id}`}>{t('View the published article')}</a> {issue && issueName(issue)}</p>}
    {s.status === 'accepted' && <section class="panel"><h2>{t('Production')}</h2><Steps stage={s.stage} /><AuthorCheck s={s} /><Notes notes={notes} /></section>}
    {panels}
    {s.status === 'revisions' && <form method="post" action={`/submissions/${s.id}/revision`} enctype="multipart/form-data" class="panel fields" data-draft={`revision-${s.id}-${s.round}`}><h2>{t('Send your revised manuscript')}</h2>{decisions[0]?.due_on && <p>{t('Please send it by {date}.', { date: date(decisions[0].due_on) })}</p>}<DraftNote draft={draft} file />
      <Field label={t('Revised file')} name="file" type="file" accept={ACCEPT} hint={t('Remove author names from the text. Names in the file’s properties, comments and tracked changes are removed for you.')} /><Field label={t('Response to the reviewers')} name="note" value={drafted(draft, 'note')} rows={6} max={20000} hint={t('Editors see this. Do not include author names, as editors may share it with reviewers.')} /><div><button class="button">{t('Send revision')}</button></div></form>}
    {decisions.map((d) => <section class="panel"><h2>{t({ accept: 'Accepted', revisions: 'Revisions requested', decline: 'Declined' }[d.decision]!)} · {t('round {n}', { n: d.round })}</h2><p class="muted"><When at={d.created_at} /></p><p class="keep prose" dir="auto">{d.message}</p>
      {reviews.filter((r) => r.round === d.round && r.comments_author).map((r, i) => <><h3>{t('Reviewer')}{' '}{i + 1}{s.review_type === 'open' && <>: {r.reviewer}</>}</h3><Answers items={answersOf(r).filter((x) => x.author)} /><p class="keep prose" dir="auto">{r.comments_author}</p></>)}</section>)}
    <section class="panel"><h2>{t('Files')}</h2><Files files={files} /></section>
    <section class="panel prose"><h2>{t('Details')}</h2><p>{(people.get(s.id) ?? []).map((a) => `${a.given_name} ${a.family_name}`).join(', ')}</p><p class="keep" dir="auto">{s.abstract}</p><p class="muted" dir="auto">{s.keywords}</p><h3>{t('Declarations')}</h3><Statements s={s} heading="h4" /></section>
    {(OPEN as readonly string[]).includes(s.status) && <form method="post" action={`/submissions/${s.id}/withdraw`} class="panel" data-confirm={t('Withdraw this submission? This cannot be undone.')}><button class="button danger">{t('Withdraw this submission')}</button></form>}
  </Page>)
})
workspace.post('/submissions/:id/revision', async (c) => {
  const s = await own(c)
  const f = await readForm(c)
  const note = text(f, 'note', 'Response to the reviewers', { max: 20000 })
  if (s.status !== 'revisions') throw new UserError('The editor is not waiting for a revision.', 409)
  const db = c.env.DB
  const file = await storeFile(c, f.file, s.id, 'manuscript', s.round + 1)
  await commit(db, [move(db, s.id, ['revisions'], 'in_review'), db.prepare('UPDATE submissions SET round = round + 1, note = ? WHERE id = ?').bind(note, s.id), file, dropDraft(c, `revision-${s.id}-${s.round}`), logEvent(db, s.id, me(c).id, `Revision sent, round ${s.round + 1}`),
    mail(db, me(c), 'revision_received', { title: s.title, id: String(s.id) }, `${origin(c)}/submissions/${s.id}`), ...await mailEditors(c, s, 'revision', { title: s.title })])
  return c.redirect(`/submissions/${s.id}?ok=revised`, 303)
})
workspace.post('/submissions/:id/withdraw', async (c) => {
  const s = await own(c)
  const db = c.env.DB
  await commit(db, [move(db, s.id, [...OPEN], 'withdrawn'), db.prepare("UPDATE reviews SET status = 'cancelled' WHERE submission_id = ? AND status IN ('invited', 'accepted')").bind(s.id), logEvent(db, s.id, me(c).id, 'Withdrawn by the author'),
    ...await mailEditors(c, s, 'withdrawn', { title: s.title })])
  return c.redirect(`/submissions/${s.id}?ok=withdrawn`, 303)
})

const Answers: FC<{ items: Answer[] }> = ({ items }) => (items.length ? <dl class="facts prose">{items.map((x) => <><dt dir="auto"><strong>{x.q}</strong></dt><dd class="left keep" dir="auto">{x.a}</dd></>)}</dl> : null)
/** One of the journal's own questions, with the answer from the draft. */
const Ask: FC<{ q: Question; value?: string }> = ({ q, value }) => <Field label={q.label} name={`q${q.id}`} value={value} optional={!q.required} rows={q.kind === 'text' ? 4 : undefined} max={q.kind === 'text' ? 5000 : undefined}
  options={q.kind === 'text' ? undefined : [['', t('Choose…')], ...optionsOf(q).map((o) => [o, q.kind === 'yesno' ? t(o === 'Yes' ? 'Yes' : 'No') : o === '1' && q.kind === 'scale' ? t('1, poor') : o === '5' && q.kind === 'scale' ? t('5, excellent') : o] as const)]} hint={[q.hint, q.for_author ? t('The author can read this answer after the decision.') : t('Only editors read this answer.')].filter(Boolean).join(' ')} />

const assigned = async (c: C) => {
  const r = await one<Review & Pick<Submission, 'title' | 'abstract' | 'keywords' | 'review_type' | 'section_id'>>(c.env.DB, 'SELECT r.*, s.title, s.abstract, s.keywords, s.review_type, s.section_id FROM reviews r JOIN submissions s ON s.id = r.submission_id WHERE r.id = ? AND r.reviewer_id = ?', id(c), me(c).id)
  if (!r) throw new UserError('This review was not found.', 404)
  if (r.status === 'cancelled') throw new UserError('This review is no longer needed. Thank you for your help.', 409)
  return r
}
workspace.get('/reviews/:id', async (c) => {
  const r = await assigned(c)
  const draft = r.status === 'accepted' ? await draftOf(c, `review-${r.id}`) : null
  const certificate = r.status === 'completed' && await one<{ id: number }>(c.env.DB, 'SELECT id FROM certificates WHERE submission_id = ? AND reviewer_id = ? AND round = ?', r.submission_id, r.reviewer_id, r.round)
  const files = r.status === 'accepted' || r.status === 'completed' ? await all<FileRow>(c.env.DB, "SELECT * FROM files WHERE submission_id = ? AND kind = 'manuscript' AND round = ? ORDER BY id", r.submission_id, r.round) : []
  const [questions, authors, panels] = await Promise.all([r.status === 'accepted' ? questionsFor(c.env.DB, r.section_id) : [], r.review_type === 'double' ? [] : authorsOf(c.env.DB, [r.submission_id]).then((x) => x.get(r.submission_id) ?? []), Promise.all(active(c.get('settings')).map((p) => p.reviewPanel?.(c, r)))])
  return c.html(<Page c={c} title={`Review: ${r.title}`}>
    <nav class="crumbs" aria-label={t('Breadcrumb')}><a href="/dashboard">{t('Dashboard')}</a></nav>
    <div class="page-head"><div><h1 dir="auto">{r.title}</h1><p class="muted">{t('Review due')} <When at={r.due_at} /> · {t('round {n}', { n: r.round })}</p></div></div>
    <section class="panel prose"><h2>{t('Abstract')}</h2><p class="keep" dir="auto">{r.abstract}</p><p class="muted" dir="auto">{r.keywords}</p>{authors.length > 0 && <><h2>{t('Authors')}</h2><ul class="bare">{authors.map((a) => <li dir="auto"><strong>{a.given_name} {a.family_name}</strong> <span class="muted">{a.affiliation}</span></li>)}</ul></>}<p>{t(REVIEW_MEANS[r.review_type])}</p></section>
    {r.status === 'invited' && <form method="post" action={`/reviews/${r.id}/reply`} class="panel fields"><h2>{t('Can you review this manuscript?')}</h2><p>{r.review_type === 'double' ? t('Please decline if you have a conflict of interest or recognise the author. The manuscript is confidential.') : t('Please decline if you have a conflict of interest. The manuscript is confidential.')}</p><Field label={t('If you decline: why?')} name="reason" optional options={[['', t('Choose…')], ...Object.entries(DECLINE_REASONS).map(([k, v]) => [k, t(v)] as const)]} hint={t('Only editors see this.')} /><div class="row"><button class="button" name="reply" value="accept">{t('Accept')}</button><button class="button quiet" name="reply" value="decline">{t('Decline')}</button></div></form>}
    {files.length > 0 && <section class="panel"><h2>{t('Manuscript')}</h2><Files files={files} anonymous /></section>}
    {r.status === 'accepted' && <form method="post" action={`/reviews/${r.id}/complete`} enctype="multipart/form-data" class="panel fields" data-draft={`review-${r.id}`}><h2>{t('Your review')}</h2><DraftNote draft={draft} file />
      <Field label={t('Recommendation')} name="recommendation" value={drafted(draft, 'recommendation')} options={[['', t('Choose…')], ...Object.entries(RECOMMENDATIONS).map(([k, v]) => [k, t(v)] as const)]} />{questions.map((q) => <Ask q={q} value={drafted(draft, `q${q.id}`)} />)}<Field label={t('Comments for the author')} name="comments_author" value={drafted(draft, 'comments_author')} rows={10} max={30000} hint={t('The author can read these after the editor decides. Do not identify yourself.')} />
      <Field label={t('Confidential comments for the editor')} name="comments_editor" value={drafted(draft, 'comments_editor')} rows={4} max={10000} optional /><Field label={t('Attachment for the editor')} name="file" type="file" accept={ACCEPT} optional hint={t('Only editors can open this.')} /><div><button class="button">{t('Send review')}</button></div></form>}
    {certificate && <section class="panel"><h2>{t('Certificate')}</h2><p>{t('The journal thanks you with a certificate for this review.')}</p><p><a class="button" href={`/certificates/${certificate.id}`}>{t('Open your certificate')}</a></p></section>}
    {panels}
    {r.status === 'completed' && <section class="panel prose"><h2>{t('Your review')}</h2><p><strong>{t(RECOMMENDATIONS[r.recommendation!]!)}</strong></p><Answers items={answersOf(r)} /><p class="keep">{r.comments_author}</p>{r.comments_editor && <><h3>{t('For the editor')}</h3><p class="keep">{r.comments_editor}</p></>}</section>}
  </Page>)
})
workspace.post('/reviews/:id/reply', async (c) => {
  const r = await assigned(c)
  const f = await readForm(c)
  const accept = text(f, 'reply', 'Your reply') === 'accept'
  const reason = !accept && typeof f.reason === 'string' && Object.hasOwn(DECLINE_REASONS, f.reason) ? f.reason : ''
  const changed = await run(c.env.DB, "UPDATE reviews SET status = ?, decline_reason = ? WHERE id = ? AND status = 'invited'", accept ? 'accepted' : 'declined', reason, r.id)
  if (!changed) throw new UserError('You have already replied to this invitation.', 409)
  await c.env.DB.batch([logEvent(c.env.DB, r.submission_id, me(c).id, accept ? 'Review invitation accepted' : 'Review invitation declined'), ...await mailEditors(c, { id: r.submission_id }, 'reviewer_answer', { title: r.title, answer: accept ? 'accepted' : 'declined' })])
  return c.redirect(accept ? `/reviews/${r.id}?ok=accepted` : '/dashboard?ok=declined', 303)
})
workspace.post('/reviews/:id/complete', async (c) => {
  const r = await assigned(c)
  if (r.status !== 'accepted') throw new UserError('This review has already been sent.', 409)
  const f = await readForm(c)
  const recommendation = text(f, 'recommendation', 'Recommendation')
  if (!Object.hasOwn(RECOMMENDATIONS, recommendation)) throw new UserError('Please choose a recommendation.')
  const answers = readAnswers(f, await questionsFor(c.env.DB, r.section_id))
  const comments = [text(f, 'comments_author', 'Comments for the author', { max: 30000 }), text(f, 'comments_editor', 'Comments for the editor', { max: 10000, optional: true })] as const
  const db = c.env.DB
  let file: number | null = null
  if (f.file instanceof File && f.file.size) file = (await (await storeFile(c, f.file, r.submission_id, 'review', r.round)).run()).meta.last_row_id
  if (!(await run(db, "UPDATE reviews SET status = 'completed', recommendation = ?, comments_author = ?, comments_editor = ?, answers = ?, file_id = ?, completed_at = ? WHERE id = ? AND status = 'accepted'", recommendation, ...comments, answers.length ? JSON.stringify(answers) : '', file, now(), r.id))) throw new UserError('This review has already been sent or is no longer needed.', 409)
  await db.batch([dropDraft(c, `review-${r.id}`), logEvent(db, r.submission_id, me(c).id, 'Review completed'), mail(db, me(c), 'review_thanks', { title: r.title, id: String(r.submission_id) }), ...await mailEditors(c, { id: r.submission_id }, 'review_received', { title: r.title })])
  return c.redirect(`/reviews/${r.id}?ok=reviewed`, 303)
})

workspace.get('/files/:id', async (c) => {
  const u = me(c)
  const file = await one<FileRow>(c.env.DB, 'SELECT * FROM files WHERE id = ?', id(c))
  const s = file && await one<Submission>(c.env.DB, 'SELECT * FROM submissions WHERE id = ?', file.submission_id)
  if (file && s) {
    // Being an author takes priority over being an editor
    if (await isAuthor(c.env.DB, u, s)) { if (s.submitter_id === u.id && file.kind !== 'review') return sendFile(c, file) }
    else if (isEditor(u)) return sendFile(c, file)
    else if (u.is_copyeditor && s.staff_id === u.id && (file.kind === 'copyedit' || file.kind === 'galley' || (file.kind === 'manuscript' && file.round === s.round))) return sendFile(c, file)
    else if ((file.kind === 'manuscript' || file.kind === 'review') && await isGuest(c.env.DB, u, s)) return sendFile(c, file)
    else if (file.kind === 'manuscript' && await one(c.env.DB, "SELECT 1 FROM reviews WHERE submission_id = ? AND reviewer_id = ? AND round = ? AND status IN ('accepted', 'completed')", s.id, u.id, file.round)) return sendFile(c, file, { anonymous: true })
  }
  throw new UserError('This file was not found.', 404)
})
