// The stage board: every open submission in the column of its stage, with whom it waits for
import { Hono } from 'hono'
import type { FC } from 'hono/jsx'
import { type App, type C, type Stage, type Status, type Submission, UserError } from '../types'
import { editorOnly, me } from '../lib/auth'
import { all, commit, logEvent, move, moveStage, now } from '../lib/db'
import { handled, HANDLER } from '../lib/access'
import { readForm, text } from '../lib/form'
import { newUndo, type Step, undoable } from '../lib/undo'
import { tellStage } from './production'
import { Office } from '../views/office'

export const stages = new Hono<App>()
stages.use('/editor/stages', editorOnly)
stages.use('/editor/stages/*', editorOnly)

export type Row = Submission & { done: number; waiting: number; late: number; mine: number; /** The latest entry in its history. */ moved: string; /** Its copyeditor, while that person still is one. */ staff: string | null; /** Its editor, while that person can handle it. */ handler: number | null; editor: string | null; issue: string | null; /** Guest editors of the special issue it was sent for. */ guests: number }
export const MOST = 200
/** Submissions with one status, or all that are still open, latest change first. `own`: only those the person handles. */
export const rowsOf = (c: C, status: Status | null, own = false, page = 1) => all<Row>(c.env.DB, `SELECT s.*,
  (SELECT COUNT(*) FROM reviews r WHERE r.submission_id = s.id AND r.round = s.round AND r.status = 'completed') AS done,
  (SELECT COUNT(*) FROM reviews r WHERE r.submission_id = s.id AND r.round = s.round AND r.status IN ('invited', 'accepted')) AS waiting,
  (SELECT COUNT(*) FROM reviews r WHERE r.submission_id = s.id AND r.round = s.round AND r.status IN ('invited', 'accepted') AND r.due_at < ?) AS late,
  (s.submitter_id = ? OR EXISTS (SELECT 1 FROM authors a WHERE a.submission_id = s.id AND a.email = ?)) AS mine,
  COALESCE((SELECT MAX(created_at) FROM events e WHERE e.submission_id = s.id), s.updated_at) AS moved,
  (SELECT given_name || ' ' || family_name FROM users u WHERE u.id = s.staff_id AND u.is_copyeditor = 1 AND u.disabled = 0) AS staff, ${HANDLER} AS handler, (SELECT given_name || ' ' || family_name FROM users u WHERE u.id = s.editor_id) AS editor, (SELECT 'Vol. ' || volume || ' No. ' || number FROM issues i WHERE i.id = s.issue_id) AS issue, (SELECT COUNT(*) FROM guest_editors g WHERE g.issue_id = s.special_id) AS guests
  FROM submissions s WHERE ${status ? 's.status = ?' : "s.status NOT IN ('published', 'declined', 'withdrawn') AND ? IS NULL"} ${own ? `AND ${HANDLER} = ?` : ''} ORDER BY s.updated_at DESC, s.id DESC LIMIT ${MOST} OFFSET ${(page - 1) * MOST}`, now(), me(c).id, me(c).email, status, ...(own ? [me(c).id] : []))
/** Whether the page shows only the submissions this person handles. */
export const ownOnly = (c: C) => c.req.query('mine') === '1'

export const Views: FC<{ board: boolean; own: boolean }> = ({ board, own }) => {
  const link = (toBoard: boolean, mine: boolean) => `${toBoard ? '/editor/stages' : '/editor'}${mine ? '?mine=1' : ''}`
  const on = (x: boolean) => (x ? 'page' : undefined)
  return <div class="views"><nav class="tabs" aria-label="View"><a href={link(false, own)} aria-current={on(!board)}>List</a><a href={link(true, own)} aria-current={on(board)}>Board</a></nav>
    <nav class="tabs" aria-label="Whose"><a href={link(board, false)} aria-current={on(!own)}>All submissions</a><a href={link(board, true)} aria-current={on(own)}>Mine</a></nav></div>
}
/** Who handles it, for lists. */
export const Handler: FC<{ c: C; s: Row }> = ({ c, s }) => s.handler ? <>{s.handler === me(c).id ? 'You' : s.editor}</> : <>No one yet</>

const COLUMNS: [Column, (s: Row) => boolean][] = [
  ['New', (s) => s.status === 'submitted'], ['In review', (s) => s.status === 'in_review'], ['Revisions', (s) => s.status === 'revisions'],
  ['Copyediting', (s) => s.status === 'accepted' && (s.stage === 'copyediting' || s.stage === 'copyedit_author' || !s.stage)],
  ['Typesetting', (s) => s.status === 'accepted' && (s.stage === 'typesetting' || s.stage === 'proof_author')],
  ['Ready', (s) => s.status === 'accepted' && s.stage === 'ready'], ['Scheduled', (s) => s.status === 'scheduled'],
]
type Column = 'New' | 'In review' | 'Revisions' | 'Copyediting' | 'Typesetting' | 'Ready' | 'Scheduled'
/**
 * What moving a submission to another column means. Some moves happen at once; others need something from
 * the editor first, so they open the form for it. A move that is not listed would skip a rule of the journal.
 */
function plan(s: Pick<Submission, 'status' | 'stage'>, to: Column): { form: string; label: string } | { stage: Exclude<Stage, ''>; label: string } | null {
  const inside = { Copyediting: 'copyediting', Typesetting: 'typesetting', Ready: 'ready' } as const
  if (s.status === 'submitted' || s.status === 'in_review') {
    if (to === 'In review' && s.status === 'submitted') return { form: 'invite', label: 'Invite a reviewer…' }
    if (to === 'Revisions') return { form: 'revisions', label: 'Request revisions…' }
    return to === 'Copyediting' ? { form: 'accept', label: 'Accept…' } : null
  }
  if (s.status !== 'accepted' && s.status !== 'scheduled') return null
  if (to === 'Scheduled' && s.stage === 'ready' && s.status === 'accepted') return { form: 'schedule', label: 'Choose an issue…' }
  if (to in inside && !(s.status === 'accepted' && inside[to as keyof typeof inside] === s.stage)) return { stage: inside[to as keyof typeof inside], label: s.status === 'scheduled' && to === 'Ready' ? 'Take out of the issue' : `Move to ${to}` }
  return null
}
/** What happens next, and whether an editor has to act. */
function next(s: Row): { text: string; tone: '' | 'act' | 'bad' } {
  if (s.status === 'submitted') return { text: 'Editor: read it', tone: 'act' }
  if (s.status === 'in_review') {
    if (s.late) return { text: `${s.late} ${s.late === 1 ? 'review' : 'reviews'} overdue`, tone: 'bad' }
    if (s.waiting) return { text: `Reviewers: ${s.done} done, ${s.waiting} open`, tone: '' }
    return s.done >= 2 ? { text: 'Editor: decide', tone: 'act' } : { text: 'Editor: invite reviewers', tone: 'act' }
  }
  if (s.status === 'revisions') return { text: 'Author: revise', tone: '' }
  if (s.status === 'scheduled') return { text: s.issue ?? 'Scheduled', tone: '' }
  if (s.stage === 'copyedit_author') return { text: 'Author: check the edits', tone: '' }
  if (s.stage === 'proof_author') return { text: 'Author: check the proof', tone: '' }
  if (s.stage === 'ready') return { text: 'Editor: choose an issue', tone: 'act' }
  return s.staff ? { text: `Copyeditor: ${s.staff}`, tone: '' } : { text: 'Editor: assign a copyeditor', tone: 'act' }
}
const ago = (iso: string) => { const d = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000); return d < 1 ? 'changed today' : d === 1 ? 'changed yesterday' : `no change for ${d} days` }

stages.get('/editor/stages', async (c) => {
  const own = ownOnly(c)
  const rows = await rowsOf(c, null, own)
  // The one that has waited longest comes first
  const columns = COLUMNS.map(([name, belongs]) => ({ name, items: rows.filter(belongs).sort((a, b) => a.moved.localeCompare(b.moved)) }))
  return c.html(<Office c={c} title="Board"><div class="page-head"><div><h1>Submissions</h1><p class="muted">Every open submission by stage, longest wait first. Drag one to another column, or use its Move menu. Where a move needs a decision, a reviewer or an issue, the right form opens.</p></div></div><Views board own={own} />
    {rows.length === MOST && <p class="warning">Only the {MOST} submissions that changed last are shown.</p>}
    <p class="form-error" role="alert" tabindex={-1} data-board-message hidden></p>
    <div class="scroll" tabindex={0} role="region" aria-label="Board"><div class="stages" data-board>{columns.map(({ name, items }) => <section data-column={name}><h2>{name} <span class="muted">{items.length}</span></h2>
      {items.length ? <ul>{items.map((s) => {
        const n = next(s)
        const moves = s.mine ? [] : COLUMNS.flatMap(([column]) => { const p = column === name && s.stage !== 'copyedit_author' && s.stage !== 'proof_author' ? null : plan(s, column); return p ? [{ column, label: p.label }] : [] })
        return <li class={s.mine ? undefined : n.tone || undefined} draggable={moves.length ? 'true' : undefined}><h3 dir="auto">{s.mine ? s.title : <a href={`/editor/submissions/${s.id}`}>{s.title}</a>}</h3>{s.mine ? <p>You are an author, so another editor handles this.</p> : <><p><strong>{n.text}</strong></p><p class="muted">No. {s.id}, {s.round > 1 ? `round ${s.round}, ` : ''}{ago(s.moved)}</p><p class="muted">Editor: <Handler c={c} s={s} /></p>
          {moves.length > 0 && <details class="move"><summary>Move<span class="sr">: {s.title}</span></summary><form method="post" action={`/editor/stages/${s.id}`}><input type="hidden" name="from" value={`${s.status} ${s.stage}`} />{own && <input type="hidden" name="mine" value="1" />}{moves.map((m) => <button class="button quiet small" name="to" value={m.column}>{m.label}</button>)}</form></details>}</>}</li>
      })}</ul> : <p class="muted">None</p>}</section>)}</div></div></Office>)
})
stages.post('/editor/stages/:id', async (c) => {
  const s = await handled(c)
  const f = await readForm(c)
  const to = text(f, 'to', 'Column')
  if (f.from !== `${s.status} ${s.stage}`) throw new UserError('This submission has changed since you opened the board. Please reload the page.', 409)
  const p = COLUMNS.some(([name]) => name === to) ? plan(s, to as Column) : null
  if (!p) throw new UserError('This submission cannot move there. Reviews, decisions and the author’s answers come first.', 409)
  if ('form' in p) return c.redirect(`/editor/submissions/${s.id}?do=${p.form}`, 303)
  const db = c.env.DB
  const undo = newUndo()
  const taken = s.status === 'scheduled'
  const step: Step = { do: 'set', table: 'submissions', where: { id: s.id, status: 'accepted', stage: p.stage, ...(taken && { issue_id: null }) }, values: { status: s.status, stage: s.stage, ...(taken && { issue_id: s.issue_id }) } }
  await commit(db, [...(taken ? [move(db, s.id, ['scheduled'], 'accepted'), db.prepare('UPDATE submissions SET issue_id = NULL WHERE id = ?').bind(s.id)] : []), moveStage(db, s.id, [s.stage], p.stage), undoable(c, undo, `Move on the board: ${to}`, [step], s.id), logEvent(db, s.id, me(c).id, `${taken ? 'Taken out of the issue. ' : ''}Production: ${to}`), ...await tellStage(c, s, p.stage, undo)])
  return c.redirect(`/editor/stages?ok=moved&undo=${undo}${f.mine === '1' ? '&mine=1' : ''}`, 303)
})
