import { type C, type Env, type FileRow, type Issue, type Submission, UserError } from '../types'
import { me } from './auth'
import { clearCopies, forgetCopies } from './backup'
import { dropCover } from './covers'
import { all, inDays, now, one, run } from './db'
import { insertRows, newUndo, undoable } from './undo'

export const TRASH_DAYS = 30
type Row = Record<string, string | number | null>
const TABLES = { announcement: 'announcements', letter: 'letters', issue: 'issues', submission: 'submissions', document: 'documents' } as const
export type TrashKind = keyof typeof TABLES
export interface TrashItem { id: number; kind: TrashKind; item: number; name: string; data: string; deleted_at: string; by: string | null }
/** What belongs to a submission. A table comes after those it points to. */
const PARTS = ['authors', 'files', 'reviews', 'decisions', 'events', 'stage_notes', 'payments', 'lookups', 'advice', 'certificates', 'similarity', 'scans', 'prints'] as const

/** Move one thing to the trash. Returns the key that undoes it. */
export async function discard(c: C, kind: TrashKind, id: number, label: string) {
  const db = c.env.DB
  const table = TABLES[kind]
  const row = await one<Row>(db, `SELECT * FROM ${table} WHERE id = ?`, id)
  if (!row) throw new UserError('This was deleted already.', 404)
  const parts: Record<string, Row[]> = {}
  if (kind === 'submission') (await db.batch<Row>(PARTS.map((t) => db.prepare(`SELECT * FROM ${t} WHERE submission_id = ?`).bind(id)))).forEach((r, i) => { parts[PARTS[i]!] = r.results })
  if (kind === 'issue') parts.guest_editors = await all<Row>(db, 'SELECT * FROM guest_editors WHERE issue_id = ?', id)
  const undo = newUndo()
  const saved = (await one<{ id: number }>(db, 'INSERT INTO trash (kind, item, name, data, user_id, deleted_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING id', kind, id, label.slice(0, 400), JSON.stringify({ row, parts }), me(c).id, now()))!
  try {
    await db.batch([db.prepare(`DELETE FROM ${table} WHERE id = ?`).bind(id), undoable(c, undo, `Deleted: ${label}`, [{ do: 'trash', id: saved.id }])])
  } catch (e) {
    await run(db, 'DELETE FROM trash WHERE id = ?', saved.id)
    throw e
  }
  return undo
}

/** Put one thing back as it was. A number that something new has taken in the meantime is replaced. */
export async function restoreItem(db: D1Database, id: number) {
  const x = await one<TrashItem>(db, 'SELECT * FROM trash WHERE id = ?', id)
  if (!x) throw new UserError('This is no longer in the trash.', 404)
  const { row, parts } = JSON.parse(x.data) as { row: Row; parts: Record<string, Row[]> }
  const free = async (table: string, rows: Row[]) => {
    const taken = new Set((await all<{ id: number }>(db, `SELECT id FROM ${table} WHERE id IN (SELECT value FROM json_each(?))`, JSON.stringify(rows.map((r) => r.id!)))).map((r) => r.id))
    const map = new Map<unknown, number>()
    if (taken.size) {
      let next = (await one<{ n: number }>(db, `SELECT MAX(id) AS n FROM ${table}`))!.n
      for (const r of rows) if (taken.has(r.id as number)) { map.set(r.id, ++next); r.id = next }
    }
    return map
  }
  await free(TABLES[x.kind], [row])
  if (x.kind === 'issue' && await one(db, 'SELECT 1 FROM issues WHERE volume = ? AND number = ?', row.volume!, row.number!)) throw new UserError('Another issue now has this volume and number. Change that one first.', 409)
  if (parts.files) {
    const files = await free('files', parts.files)
    await free('reviews', parts.reviews ?? [])
    for (const r of [...(parts.reviews ?? []), ...(parts.payments ?? []), ...(parts.scans ?? [])]) if (files.has(r.file_id)) r.file_id = files.get(r.file_id)!
    // Nothing points to these, so they take new numbers
    for (const t of ['authors', 'decisions', 'events', 'stage_notes', 'advice']) for (const r of parts[t] ?? []) delete r.id
    for (const rows of Object.values(parts)) for (const r of rows) r.submission_id = row.id!
  }
  try {
    await db.batch([...insertRows(db, TABLES[x.kind], [row]), ...PARTS.flatMap((t) => insertRows(db, t, parts[t] ?? [])), ...insertRows(db, 'guest_editors', (parts.guest_editors ?? []).map((g) => ({ ...g, issue_id: row.id }))), db.prepare('DELETE FROM trash WHERE id = ?').bind(id)])
  } catch (e) {
    if (/constraint failed/i.test(String(e))) throw new UserError('This cannot be restored, because something it belongs to no longer exists.', 409)
    throw e
  }
  return { kind: x.kind, name: x.name, item: Number(row.id) }
}

/** Delete for good, with stored files and their copies. A few at a time, because one visit may do only so much. */
export async function purge(env: Env, id?: number) {
  const items = await all<TrashItem>(env.DB, `SELECT * FROM trash WHERE ${id ? 'id = ?' : 'deleted_at < ?'} LIMIT 5`, id ?? inDays(-TRASH_DAYS))
  for (const x of items) {
    const { row, parts } = JSON.parse(x.data) as { row?: Partial<Issue> & Partial<Pick<FileRow, 'r2_key' | 'backup_id'>>; parts?: { files?: FileRow[] } }
    const files: Pick<FileRow, 'r2_key' | 'backup_id'>[] = x.kind === 'document' && row?.r2_key ? [{ r2_key: row.r2_key, backup_id: row.backup_id ?? '' }] : parts?.files ?? []
    if (x.kind === 'issue' && row) await dropCover(env, row)
    await Promise.all(files.map((f) => env.FILES.delete(f.r2_key)))
    await env.DB.batch([env.DB.prepare('DELETE FROM trash WHERE id = ?').bind(x.id), forgetCopies(env.DB, files.map((f) => f.backup_id))])
    await clearCopies(env)
    // Nobody asked for this now, so no request records it
    if (!id) await run(env.DB, "INSERT INTO audit (name, action, created_at) VALUES ('The site itself', ?, ?)", `Deleted for good after ${TRASH_DAYS} days in the trash: ${x.kind} ${x.item}`, now())
  }
  return items.length
}
/** Only what never entered the journal's record can be deleted. Reviewed and accepted work stays. */
export const canDiscard = (s: Pick<Submission, 'status'>) => s.status === 'submitted' || s.status === 'declined' || s.status === 'withdrawn'
