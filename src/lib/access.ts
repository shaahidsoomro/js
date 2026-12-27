import { type C, type Submission, type User, UserError } from '../types'
import { me } from './auth'
import { all, one } from './db'
import { id } from './form'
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
/** Mail for every editor who is not an author of the submission. */
export async function mailEditors(c: C, s: Pick<Submission, 'id' | 'submitter_id'>, key: MessageKey, details: Record<string, string>) {
  const editors = await all<User>(c.env.DB, 'SELECT * FROM users u WHERE is_editor = 1 AND disabled = 0 AND id <> ? AND NOT EXISTS (SELECT 1 FROM authors a WHERE a.submission_id = ? AND a.email = u.email)', s.submitter_id, s.id)
  return editors.map((e) => mail(c.env.DB, e, key, details, `${origin(c)}/editor/submissions/${s.id}`))
}
