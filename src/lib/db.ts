import { type Article, type Author, type Issue, type NoticeKind, type Stage, type Status, type Submission, UserError } from '../types'
import { t } from './i18n'

type Value = string | number | null

export const all = async <T>(db: D1Database, sql: string, ...params: Value[]) => (await db.prepare(sql).bind(...params).all<T>()).results
export const one = <T>(db: D1Database, sql: string, ...params: Value[]) => db.prepare(sql).bind(...params).first<T>()
/** Runs a statement and returns how many rows it changed. */
export const run = async (db: D1Database, sql: string, ...params: Value[]) => (await db.prepare(sql).bind(...params).run()).meta.changes
export const now = () => new Date().toISOString()
export const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString()

export const logEvent = (db: D1Database, submission: number, user: number | null, action: string) =>
  db.prepare('INSERT INTO events (submission_id, user_id, action, created_at) VALUES (?, ?, ?, ?)').bind(submission, user, action, now())

export const issueName = (i: Issue) => t('Vol. {volume} No. {number} ({year})', { volume: i.volume, number: i.number, year: i.year })

export const publishedIssues = (db: D1Database) =>
  all<Issue>(db, 'SELECT * FROM issues WHERE published_at IS NOT NULL ORDER BY volume DESC, number DESC')

/** Published articles matching a trusted SQL condition on s (submissions) or i (issues). `preview` adds those that wait in an issue, for editors only. */
export async function articles(db: D1Database, where = '1', params: Value[] = [], tail = 'ORDER BY i.volume DESC, i.number DESC, sec.position, s.id', preview = false): Promise<Article[]> {
  const rows = await all<Submission & { section: string; section_ur: string; notice: NoticeKind | null; galley: number; views: number; downloads: number; i_volume: number; i_number: number; i_year: number; i_title: string; i_published: string }>(db, `
    SELECT s.*, sec.title AS section, sec.title_ur AS section_ur, i.volume AS i_volume, i.number AS i_number, i.year AS i_year, i.title AS i_title, i.published_at AS i_published,
      EXISTS (SELECT 1 FROM files f WHERE f.submission_id = s.id AND f.kind = 'galley') AS galley,
      (SELECT COALESCE(SUM(views), 0) FROM usage_daily u WHERE u.submission_id = s.id) AS views,
      (SELECT COALESCE(SUM(downloads), 0) FROM usage_daily u WHERE u.submission_id = s.id) AS downloads,
      (SELECT kind FROM notices n WHERE n.submission_id = s.id ORDER BY kind = 'retraction' DESC, kind = 'concern' DESC LIMIT 1) AS notice
    FROM submissions s JOIN issues i ON i.id = s.issue_id JOIN sections sec ON sec.id = s.section_id
    WHERE ${preview ? "s.status IN ('scheduled', 'published')" : "s.status = 'published' AND i.published_at IS NOT NULL"} AND ${where} ${tail}`, ...params)
  const people = await authorsOf(db, rows.map((r) => r.id))
  return rows.map((r) => ({
    ...r, published_at: r.published_at ?? now(), authors: people.get(r.id) ?? [],
    // Marked here, so that lists, citations, indexes and Crossref all say so
    ...(r.notice === 'retraction' && { title: `RETRACTED: ${r.title}`, title_alt: r.title_alt && `RETRACTED: ${r.title_alt}` }),
    issue: { id: r.issue_id!, volume: r.i_volume, number: r.i_number, year: r.i_year, title: r.i_title, description: '', published_at: r.i_published },
  }))
}

export async function authorsOf(db: D1Database, ids: number[]): Promise<Map<number, Author[]>> {
  const map = new Map<number, Author[]>()
  if (!ids.length) return map
  // One JSON parameter, because D1 allows at most 100 bound parameters
  for (const a of await all<Author>(db, 'SELECT * FROM authors WHERE submission_id IN (SELECT value FROM json_each(?)) ORDER BY submission_id, position', JSON.stringify(ids))) {
    map.set(a.submission_id, [...(map.get(a.submission_id) ?? []), a])
  }
  return map
}

/** Statements that bring the search index in step with each article's public state. */
export async function reindex(db: D1Database, ids: number[]) {
  const people = await authorsOf(db, ids)
  return ids.flatMap((id) => {
    const names = (people.get(id) ?? []).map((a) => `${a.given_name} ${a.family_name}`).join(', ')
    return [db.prepare('DELETE FROM article_search WHERE rowid = ?').bind(id),
      db.prepare(`INSERT INTO article_search (rowid, title, authors, keywords, abstract, doi)
        SELECT id, title || ' ' || title_alt, ?, keywords, abstract || ' ' || abstract_alt, doi FROM submissions WHERE id = ? AND status = 'published'`).bind(names, id)]
  })
}

/**
 * Change a submission's status, provided it still has one of the expected ones.
 * Otherwise the status becomes NULL, which the schema refuses, and the whole batch is undone.
 */
export const move = (db: D1Database, id: number, from: Status[], to: Status) =>
  db.prepare('UPDATE submissions SET status = CASE WHEN status IN (SELECT value FROM json_each(?)) THEN ? END, updated_at = ? WHERE id = ?').bind(JSON.stringify(from), to, now(), id)

/** Change the production stage of an accepted submission, under the same rule. */
export const moveStage = (db: D1Database, id: number, from: Stage[], to: Stage) =>
  db.prepare("UPDATE submissions SET stage = CASE WHEN status = 'accepted' AND stage IN (SELECT value FROM json_each(?)) THEN ? END, updated_at = ? WHERE id = ?").bind(JSON.stringify(from), to, now(), id)

/** Run statements as one transaction. */
export async function commit(db: D1Database, statements: D1PreparedStatement[]) {
  try { return await db.batch(statements) } catch (e) {
    if (/NOT NULL constraint failed: submissions\.(status|stage)/.test(String(e))) throw new UserError('This submission has changed since you opened it. Please reload the page.', 409)
    throw e
  }
}

/** Matches text that shares any of the longer words. */
export const matchAny = (text: string) => [...new Set(text.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? [])].slice(0, 20).map((w) => `"${w}"`).join(' OR ')

export const matchQuery = (text: string) =>
  // Each word quoted, so FTS5 operators typed by a reader are plain text
  (text.match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, 12).map((w) => `"${w}"*`).join(' ')
