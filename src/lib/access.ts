import { type C, type GuestEditor, type Issue, type Submission, type User, UserError } from '../types'
import { me } from './auth'
import { all, logEvent, one } from './db'
import { id } from './form'
import { inPakistan } from './text'
import { mail } from './mail'
import type { MessageKey } from './messages'

export const origin = (c: C) => c.get('settings').site_url?.replace(/\/+$/, '') || new URL(c.req.url).origin
export const isEditor = (u: User) => !!(u.is_editor || u.is_admin)

/** True when this person wrote or sent the submission, so must not handle or review it. */
export const isAuthor = async (db: D1Database, user: Pick<User, 'id' | 'email'>, s: Pick<Submission, 'id' | 'submitter_id'>) =>
  s.submitter_id === user.id || !!(await one(db, 'SELECT 1 FROM authors WHERE submission_id = ? AND email = ?', s.id, user.email))

/** The submission named in the address, for an editor who did not write it. */
export async function handled(c: C) {
  const s = await one<Submission>(c.env.DB, 'SELECT * FROM submissions WHERE id = ?', id(c))
  if (!s || !isEditor(me(c))) throw new UserError('This submission was not found.', 404)
  if (await isAuthor(c.env.DB, me(c), s)) throw new UserError('You are an author of this submission, so another editor must handle it.', 403)
  return s
}
/** The submission named in the address, for the person who sent it. */
export async function own(c: C) {
  const s = await one<Submission>(c.env.DB, 'SELECT * FROM submissions WHERE id = ? AND submitter_id = ?', id(c), me(c).id)
  if (!s) throw new UserError('This submission was not found.', 404)
  return s
}
/** SQL for people (u) who may handle a submission (s): active editors who are not its authors. */
const may = (role: 'is_editor' | 'is_admin') => `u.${role} = 1 AND u.disabled = 0 AND u.id <> s.submitter_id AND NOT EXISTS (SELECT 1 FROM authors x WHERE x.submission_id = s.id AND x.email = u.email)`
const MAY = may('is_editor')
/** SQL for the editor of a submission (s). Empty once that person can no longer handle it, so it goes back to all editors. */
export const HANDLER = `(SELECT u.id FROM users u WHERE u.id = s.editor_id AND ${MAY})`
export const editorsFor = (db: D1Database, submission: number) => all<User & { handles: number }>(db, `SELECT u.*, COALESCE(u.id = s.editor_id, 0) AS handles FROM submissions s JOIN users u ON ${MAY} WHERE s.id = ? ORDER BY u.family_name, u.given_name`, submission)
/** Who is told about a submission: its own editor, or every editor while it has none. Without any editor, the administrators. */
export async function toldAbout(db: D1Database, submission: number) {
  const editors = await editorsFor(db, submission)
  const own = editors.filter((e) => e.handles)
  if (own.length || editors.length) return own.length ? own : editors
  return all<User>(db, `SELECT u.* FROM submissions s JOIN users u ON ${may('is_admin')} WHERE s.id = ?`, submission)
}
export async function mailEditors(c: C, s: Pick<Submission, 'id'>, key: MessageKey, details: Record<string, string>) {
  const editors = await toldAbout(c.env.DB, s.id)
  return [...editors.map((e) => mail(c.env.DB, e, key, details, `${origin(c)}/editor/submissions/${s.id}`)), ...await mailGuests(c, s, key, details, editors)]
}

// ---------- Special issues ----------
/** The submission named in the address, for a guest editor of the special issue it was sent for. */
export async function guested(c: C) {
  const s = await one<Submission>(c.env.DB, 'SELECT s.* FROM submissions s JOIN guest_editors g ON g.issue_id = s.special_id AND g.user_id = ? WHERE s.id = ?', me(c).id, id(c))
  if (!s) throw new UserError('This submission was not found.', 404)
  if (await isAuthor(c.env.DB, me(c), s)) throw new UserError('You are an author of this submission, so another editor must handle it.', 403)
  return s
}
export const isGuest = async (db: D1Database, user: Pick<User, 'id'>, s: Pick<Submission, 'special_id'>) => !!s.special_id && !!(await one(db, 'SELECT 1 FROM guest_editors WHERE issue_id = ? AND user_id = ?', s.special_id, user.id))
/** The guest editors of one issue, or of all. */
export const guestEditors = (db: D1Database, issue?: number) => all<GuestEditor>(db, `SELECT g.issue_id, u.id, u.email, u.given_name, u.family_name, u.affiliation FROM guest_editors g JOIN users u ON u.id = g.user_id ${issue ? 'WHERE g.issue_id = ?' : ''} ORDER BY g.created_at, u.family_name`, ...(issue ? [issue] : []))
/** Special issues that authors can send papers for today. */
export const openCalls = (db: D1Database) => all<Issue>(db, "SELECT * FROM issues WHERE published_at IS NULL AND title <> '' AND call_until >= ? ORDER BY call_until, id", inPakistan(new Date()).date)
/** What guest editors hear about the papers of their issue. The rest is the journal's own work. */
const GUEST_NEWS: MessageKey[] = ['new_submission', 'revision', 'withdrawn', 'reviewer_answer', 'review_received']
export async function mailGuests(c: C, s: Pick<Submission, 'id'>, key: MessageKey, details: Record<string, string>, told: Pick<User, 'id'>[] = []) {
  if (!GUEST_NEWS.includes(key)) return []
  const guests = await all<User>(c.env.DB, `SELECT u.* FROM submissions s JOIN guest_editors g ON g.issue_id = s.special_id JOIN users u ON u.id = g.user_id
    WHERE s.id = ? AND u.disabled = 0 AND u.id <> s.submitter_id AND NOT EXISTS (SELECT 1 FROM authors x WHERE x.submission_id = s.id AND x.email = u.email)`, s.id)
  return guests.filter((g) => !told.some((e) => e.id === g.id)).map((g) => mail(c.env.DB, g, key, details, `${origin(c)}/guest/papers/${s.id}`))
}

/**
 * Give a submission without an editor to the editor of its section, unless that person may not handle it.
 * Returns the message and history entry to save, or nothing when it stays with all editors.
 */
export async function placeBySection(c: C, s: Pick<Submission, 'id' | 'title'>) {
  const db = c.env.DB
  await one(db, `UPDATE submissions AS s SET editor_id = (SELECT u.id FROM sections p JOIN users u ON u.id = p.editor_id WHERE p.id = s.section_id AND ${MAY}) WHERE s.id = ? AND ${HANDLER} IS NULL RETURNING id`, s.id)
  const e = (await editorsFor(db, s.id)).find((x) => x.handles)
  if (!e) return []
  return [logEvent(db, s.id, null, `Editor: ${e.given_name} ${e.family_name}, chosen by section`), ...(e.id === me(c).id ? [] : [mail(db, e, 'handling', { title: s.title }, `${origin(c)}/editor/submissions/${s.id}`)])]
}
