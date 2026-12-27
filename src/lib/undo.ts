import { type C, UserError } from '../types'
import { me } from './auth'
import { all, inDays, logEvent, now, one, run } from './db'

type Value = string | number | null
type Values = Record<string, Value>
type Table = 'submissions' | 'reviews' | 'decisions' | 'payments' | 'pages' | 'announcements' | 'letters' | 'issues' | 'settings' | 'sections' | 'users' | 'board' | 'drafts' | 'files' | 'guest_editors' | 'documents'
/**
 * One step back. `where` finds the rows and also says how they must still look, so that a later change by
 * someone else is never overwritten: every `set`, `check` and `remove` has to find its row.
 */
export type Step =
  | { do: 'set'; table: Table; where: Values; values: Values }
  | { do: 'check'; table: Table; where: Values }
  | { do: 'remove'; table: Table; where: Values }
  | { do: 'insert'; table: Table; rows: Values[] }
  | { do: 'replace'; table: Table; rows: Values[] }
  | { do: 'trash'; id: number }

/** Email about a change waits this long, so that undoing the change also stops the email. */
export const HOLD_MINUTES = 10
export const holdUntil = () => new Date(Date.now() + HOLD_MINUTES * 60_000).toISOString()
export const newUndo = () => crypto.randomUUID()
export const UNDO_ID = /^[0-9a-f-]{36}$/

const name = (n: string) => { if (!/^[a-z][a-z0-9_]*$/.test(n)) throw new Error(`Not a name in the database: ${n}`); return `"${n}"` }
const matches = (where: Values) => ({ sql: Object.keys(where).map((k) => `${name(k)} IS ?`).join(' AND '), values: Object.values(where) })
/** Put whole rows into a table, whatever their number, with one statement. */
export function insertRows(db: D1Database, table: string, rows: Record<string, unknown>[]) {
  const columns = Object.keys(rows[0] ?? {})
  return rows.length ? [db.prepare(`INSERT INTO ${name(table)} (${columns.map(name).join(', ')}) SELECT ${columns.map((k) => `json_extract(value, '$.${k}')`).join(', ')} FROM json_each(?)`).bind(JSON.stringify(rows))] : []
}

/** The statement that remembers how to take a change back. Put it in the change's own transaction. */
export const undoable = (c: C, id: string, label: string, steps: Step[], submission: number | null = null) =>
  c.env.DB.prepare('INSERT INTO undo (id, user_id, submission_id, label, steps, created_at) VALUES (?, ?, ?, ?, ?, ?)').bind(id, me(c).id, submission, label.slice(0, 200), JSON.stringify(steps), now())

export interface UndoRow { id: string; submission_id: number | null; label: string; steps: string; created_at: string }
/** What this person can still take back. */
export const undoList = (c: C) => all<Omit<UndoRow, 'steps'>>(c.env.DB, `SELECT id, submission_id, label, created_at FROM undo u WHERE user_id = ? AND created_at > ?
  AND NOT EXISTS (SELECT 1 FROM outbox o WHERE o.undo = u.id AND (o.sent_at IS NOT NULL OR o.attempts > 0)) ORDER BY created_at DESC LIMIT 20`, me(c).id, inDays(-1))

const CHANGED = 'This can no longer be undone, because it has been changed again since.'
/** Take a change back. Returns it, or explains why it is too late. */
export async function takeBack(c: C, id: string, restore: (trash: number) => Promise<unknown>): Promise<UndoRow> {
  const db = c.env.DB
  // Claimed first, so that a double click cannot undo twice
  const u = UNDO_ID.test(id) ? await one<UndoRow>(db, 'DELETE FROM undo WHERE id = ? AND user_id = ? AND created_at > ? RETURNING *', id, me(c).id, inDays(-1)) : null
  if (!u) throw new UserError('This was undone already, or is more than a day old.', 409)
  const steps = JSON.parse(u.steps) as Step[]
  // From here on the message cannot be sent, and if it was, nothing changes
  const waiting = await all<{ id: number }>(db, 'SELECT id FROM outbox WHERE undo = ?', id)
  if (waiting.length) {
    const held = await run(db, "UPDATE outbox SET next_at = '9999' WHERE undo = ? AND sent_at IS NULL AND attempts = 0", id)
    if (held < waiting.length) {
      await run(db, "UPDATE outbox SET next_at = ? WHERE undo = ? AND next_at = '9999'", now(), id)
      throw new UserError('This can no longer be undone, because the email about it has been sent.', 409)
    }
  }
  try {
    const found = await db.batch(steps.flatMap((x) => {
      if (x.do === 'insert' || x.do === 'replace' || x.do === 'trash') return []
      const w = matches(x.where)
      return [db.prepare(`SELECT 1 FROM ${name(x.table)} WHERE ${w.sql}`).bind(...w.values)]
    }).concat(db.prepare('SELECT 1')))
    if (found.some((r) => !r.results.length)) throw new UserError(CHANGED, 409)
    for (const x of steps) if (x.do === 'trash') await restore(x.id)
    await db.batch([...steps.flatMap((x) => {
      if (x.do === 'set') {
        const w = matches(x.where)
        return [db.prepare(`UPDATE ${name(x.table)} SET ${Object.keys(x.values).map((k) => `${name(k)} = ?`).join(', ')} WHERE ${w.sql}`).bind(...Object.values(x.values), ...w.values)]
      }
      if (x.do === 'remove') { const w = matches(x.where); return [db.prepare(`DELETE FROM ${name(x.table)} WHERE ${w.sql}`).bind(...w.values)] }
      if (x.do === 'replace') return [db.prepare(`DELETE FROM ${name(x.table)}`), ...insertRows(db, x.table, x.rows)]
      return x.do === 'insert' ? insertRows(db, x.table, x.rows) : []
    }), db.prepare('DELETE FROM outbox WHERE undo = ?').bind(id), ...(u.submission_id ? [logEvent(db, u.submission_id, me(c).id, `Undone: ${u.label}`)] : [])])
  } catch (e) {
    await run(db, "UPDATE outbox SET next_at = ? WHERE undo = ? AND next_at = '9999'", now(), id)
    if (/constraint failed/i.test(String(e))) throw new UserError(CHANGED, 409)
    throw e
  }
  return u
}
