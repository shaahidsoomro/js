// The stage board: every open submission in the column of its stage, with whom it waits for
import { Hono } from 'hono'
import type { FC } from 'hono/jsx'
import type { App, C, Status, Submission } from '../types'
import { editorOnly, me } from '../lib/auth'
import { all, now } from '../lib/db'
import { HANDLER } from '../lib/access'
import { Office } from '../views/office'

export const stages = new Hono<App>()
stages.use('/editor/stages', editorOnly)

export type Row = Submission & { done: number; waiting: number; late: number; mine: number; /** The latest entry in its history. */ moved: string; staff: string | null; /** Its editor, while that person can handle it. */ handler: number | null; editor: string | null; issue: string | null }
export const MOST = 200
/** Submissions with one status, or all that are still open, latest change first. `own`: only those the person handles. */
export const rowsOf = (c: C, status: Status | null, own = false) => all<Row>(c.env.DB, `SELECT s.*,
  (SELECT COUNT(*) FROM reviews r WHERE r.submission_id = s.id AND r.round = s.round AND r.status = 'completed') AS done,
  (SELECT COUNT(*) FROM reviews r WHERE r.submission_id = s.id AND r.round = s.round AND r.status IN ('invited', 'accepted')) AS waiting,
  (SELECT COUNT(*) FROM reviews r WHERE r.submission_id = s.id AND r.round = s.round AND r.status IN ('invited', 'accepted') AND r.due_at < ?) AS late,
  (s.submitter_id = ? OR EXISTS (SELECT 1 FROM authors a WHERE a.submission_id = s.id AND a.email = ?)) AS mine,
  COALESCE((SELECT MAX(created_at) FROM events e WHERE e.submission_id = s.id), s.updated_at) AS moved,
  (SELECT given_name || ' ' || family_name FROM users u WHERE u.id = s.staff_id) AS staff, ${HANDLER} AS handler, (SELECT given_name || ' ' || family_name FROM users u WHERE u.id = s.editor_id) AS editor, (SELECT 'Vol. ' || volume || ' No. ' || number FROM issues i WHERE i.id = s.issue_id) AS issue
  FROM submissions s WHERE ${status ? 's.status = ?' : "s.status NOT IN ('published', 'declined', 'withdrawn') AND ? IS NULL"} ${own ? `AND ${HANDLER} = ?` : ''} ORDER BY s.updated_at DESC LIMIT ${MOST}`, now(), me(c).id, me(c).email, status, ...(own ? [me(c).id] : []))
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

const COLUMNS: [string, (s: Row) => boolean][] = [
  ['New', (s) => s.status === 'submitted'], ['In review', (s) => s.status === 'in_review'], ['Revisions', (s) => s.status === 'revisions'],
  ['Copyediting', (s) => s.status === 'accepted' && (s.stage === 'copyediting' || s.stage === 'copyedit_author' || !s.stage)],
  ['Typesetting', (s) => s.status === 'accepted' && (s.stage === 'typesetting' || s.stage === 'proof_author')],
  ['Ready', (s) => s.status === 'accepted' && s.stage === 'ready'], ['Scheduled', (s) => s.status === 'scheduled'],
]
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
  return c.html(<Office c={c} title="Board"><div class="page-head"><div><h1>Submissions</h1><p class="muted">Every open submission by stage, longest wait first. A submission moves when someone decides, sends a file or replies on its page.</p></div></div><Views board own={own} />
    {rows.length === MOST && <p class="warning">Only the {MOST} submissions that changed last are shown.</p>}
    <div class="scroll" tabindex={0} role="region" aria-label="Board"><div class="stages">{columns.map(({ name, items }) => <section><h2>{name} <span class="muted">{items.length}</span></h2>
      {items.length ? <ul>{items.map((s) => {
        const n = next(s)
        return <li class={s.mine ? undefined : n.tone || undefined}><h3 dir="auto">{s.mine ? s.title : <a href={`/editor/submissions/${s.id}`}>{s.title}</a>}</h3>{s.mine ? <p>You are an author, so another editor handles this.</p> : <><p><strong>{n.text}</strong></p><p class="muted">No. {s.id}, {s.round > 1 ? `round ${s.round}, ` : ''}{ago(s.moved)}</p><p class="muted">Editor: <Handler c={c} s={s} /></p></>}</li>
      })}</ul> : <p class="muted">None</p>}</section>)}</div></div></Office>)
})
