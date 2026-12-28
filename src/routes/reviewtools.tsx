// The reviewer database, the journal's own review questions, and the look-up of affiliations
import { Hono } from 'hono'
import type { FC } from 'hono/jsx'
import { type App, UserError } from '../types'
import { editorOnly, me, signedIn } from '../lib/auth'
import { all, one, run } from '../lib/db'
import { id, integer, readForm, text } from '../lib/form'
import { KINDS, optionsOf, type Question } from '../lib/review'
import { allReviewers } from '../lib/reviewers'
import { findPlaces } from '../lib/ror'
import { Office } from '../views/office'
import { Check, Field } from '../views/ui'
import { ReviewerTable } from './reviewing'

export const reviewTools = new Hono<App>()
for (const p of ['/editor/reviewers', '/editor/review-form', '/editor/review-form/*']) reviewTools.use(p, editorOnly)

reviewTools.get('/ror', signedIn, async (c) => {
  const q = (c.req.query('q') ?? '').replace(/\s+/g, ' ').trim()
  if (q.length < 3 || q.length > 200) throw new UserError('Please type at least three letters of the affiliation first.')
  if (!(await c.env.AUTH_LIMIT.limit({ key: `ror:${me(c).id}` })).success) throw new UserError('Too many searches. Please wait a minute.', 429)
  return c.json(await findPlaces(q))
})

reviewTools.get('/editor/reviewers', async (c) => {
  const q = (c.req.query('q') ?? '').trim().slice(0, 100)
  const free = c.req.query('free') === '1'
  const found = await allReviewers(c.env.DB, me(c), q)
  const people = found.filter((r) => !free || !r.active)
  return c.html(<Office c={c} title="Reviewers"><div class="page-head"><div><h1>Reviewers</h1><p class="muted">Everyone who agreed to review, or was invited once. Numbers from papers that you wrote are left out.</p></div></div>
    <form class="panel fields" role="search"><Field label="Name, institution or subject" name="q" type="search" value={q} optional max={100} /><Check name="free" checked={free} label="Only people without an open review" /><div><button class="button">Search</button></div></form>
    <section class="panel"><p role="status">{people.length} {people.length === 1 ? 'person' : 'people'}</p>{found.length === 500 && <p class="warning">Only the first 500 people are looked at. Search by name, institution or subject to find others.</p>}{people.length > 0 && <ReviewerTable people={people} />}
      <p class="muted">Answers: how many invitations got a yes or a no before the deadline. Accepts: how many of those were a yes. On time: reviews sent by their deadline. Days: the average from invitation to review. Reviewers write their interests and conflicts in their own profile.</p></section></Office>)
})

const QuestionForm: FC<{ q?: Question; sections: { id: number; title: string }[]; next: number }> = ({ q, sections, next }) => { const n = q?.id ?? 'new'; return <form method="post" action={`/editor/review-form/${n}`} class="fields">
  <Field label="Question" name="label" id={`label-${n}`} value={q?.label} max={300} /><Field label="Explanation" name="hint" id={`hint-${n}`} value={q?.hint} max={500} optional />
  <div class="pair"><Field label="Answer" name="kind" id={`kind-${n}`} value={q?.kind ?? 'scale'} options={Object.entries(KINDS)} /><Field label="Section" name="section" id={`section-${n}`} value={q?.section_id ?? ''} optional options={[['', 'All sections'], ...sections.map((s) => [s.id, s.title] as const)]} /></div>
  <Field label="Your own answers" name="choices" id={`choices-${n}`} value={q?.choices} rows={3} max={1000} optional hint="One per line. Only used with “One of your own answers”." />
  <Field label="Order" name="position" id={`position-${n}`} type="number" value={q?.position ?? next} min={0} />
  <Check name="required" checked={q ? !!q.required : true} label="Reviewers must answer" /><Check name="for_author" checked={!!q?.for_author} label="The author can read the answer after the decision" />
  <div><button class="button">{q ? 'Save' : 'Add this question'}</button></div></form> }
reviewTools.get('/editor/review-form', async (c) => {
  const [questions, sections] = await Promise.all([all<Question>(c.env.DB, 'SELECT * FROM review_questions ORDER BY position, id'), all<{ id: number; title: string }>(c.env.DB, 'SELECT id, title FROM sections ORDER BY position')])
  const next = Math.max(0, ...questions.map((q) => q.position)) + 1
  return c.html(<Office c={c} title="Review form"><div class="page-head"><div><h1>Review form</h1><p class="muted">Every review has a recommendation, comments for the author, confidential comments for the editor and an attachment. Add your own questions here; they stand between the recommendation and the comments.</p></div></div>
    <section class="panel"><h2>Your questions</h2>{questions.length ? <ul class="entries bare">{questions.map((q) => <li><strong dir="auto">{q.label}</strong><p class="muted">{q.kind === 'text' ? 'Text' : optionsOf(q).join(' / ')} · {sections.find((s) => s.id === q.section_id)?.title ?? 'All sections'} · {q.required ? 'required' : 'optional'} · {q.for_author ? 'the author can read it' : 'only for editors'}</p>
      <details><summary>Change<span class="sr">: {q.label}</span></summary><div class="space"><QuestionForm q={q} sections={sections} next={next} /></div></details>
      <form method="post" action={`/editor/review-form/${q.id}/delete`} data-confirm="Remove this question? Reviews that were already sent keep their answers."><button class="button quiet small">Remove<span class="sr">: {q.label}</span></button></form></li>)}</ul> : <p class="muted">None yet. Reviewers see only the usual fields.</p>}</section>
    <section class="panel"><h2>Add a question</h2><QuestionForm sections={sections} next={next} /></section></Office>)
})
reviewTools.post('/editor/review-form/:id', async (c) => {
  const f = await readForm(c)
  const db = c.env.DB
  const kind = text(f, 'kind', 'Answer') as Question['kind']
  if (!Object.hasOwn(KINDS, kind)) throw new UserError('Please choose a kind of answer.')
  const choices = kind === 'choice' ? [...new Set(text(f, 'choices', 'Your own answers', { max: 1000 }).split('\n').map((x) => x.trim()).filter(Boolean))] : []
  if (kind === 'choice' && choices.length < 2) throw new UserError('Please write at least two answers, one per line.')
  const chosen = text(f, 'section', 'Section', { optional: true })
  const section = chosen ? await one<{ id: number }>(db, 'SELECT id FROM sections WHERE id = ?', Number(chosen) || 0) : null
  if (chosen && !section) throw new UserError('Please choose a section from the list.')
  const v = [section?.id ?? null, integer(text(f, 'position', 'Order'), 'Order', 0, 999), text(f, 'label', 'Question', { max: 300 }).replace(/\s+/g, ' '), text(f, 'hint', 'Explanation', { max: 500, optional: true }), kind, choices.join('\n'), f.required === '1' ? 1 : 0, f.for_author === '1' ? 1 : 0] as const
  if (c.req.param('id') === 'new') {
    if (!(await run(db, 'INSERT INTO review_questions (section_id, position, label, hint, kind, choices, required, for_author) SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM review_questions) < 40', ...v))) throw new UserError('The form can have at most 40 questions.')
  } else if (!(await run(db, 'UPDATE review_questions SET section_id = ?, position = ?, label = ?, hint = ?, kind = ?, choices = ?, required = ?, for_author = ? WHERE id = ?', ...v, id(c)))) throw new UserError('This question was not found.', 404)
  return c.redirect('/editor/review-form?ok=saved', 303)
})
reviewTools.post('/editor/review-form/:id/delete', async (c) => {
  await run(c.env.DB, 'DELETE FROM review_questions WHERE id = ?', id(c))
  return c.redirect('/editor/review-form?ok=saved', 303)
})
