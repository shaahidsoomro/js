import type { C } from '../types'
import { me } from './auth'
import { inDays, one } from './db'

export type Draft = { data: Record<string, string | string[]>; updated_at: string }
/** Names a form: "submit", "review-12", "revision-7-1", "decision-7-2" (submission and round). */
export const DRAFT_KEY = /^(submit|review-\d{1,15}|(revision|decision|advice)-\d{1,15}-\d{1,4})$/
export const KEPT_DAYS = 180

export async function draftOf(c: C, key: string): Promise<Draft | null> {
  const row = await one<{ data: string; updated_at: string }>(c.env.DB, 'SELECT data, updated_at FROM drafts WHERE user_id = ? AND key = ?', me(c).id, key)
  return row && { data: JSON.parse(row.data), updated_at: row.updated_at }
}
export const dropDraft = (c: C, key: string) => c.env.DB.prepare('DELETE FROM drafts WHERE user_id = ? AND key = ?').bind(me(c).id, key)
export const dropOldDrafts = (db: D1Database) => db.prepare('DELETE FROM drafts WHERE updated_at < ?').bind(inDays(-KEPT_DAYS))

/** One field of a draft, if it holds a single text. */
export const drafted = (d: Draft | null, name: string) => { const v = d?.data[name]; return typeof v === 'string' ? v : undefined }
/** One field that can occur many times, such as the authors' names. */
export const draftedList = (d: Draft | null, name: string) => [d?.data[name] ?? []].flat()
