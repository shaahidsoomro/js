import type { C } from '../types'
import { all, one } from './db'
import { countryName } from './form'
import { locale } from './i18n'

// Crawlers and command-line clients are not readers
export const ROBOTS = /bot|crawl|spider|slurp|scholar|preview|monitor|curl|wget|python|java\/|okhttp|go-http|headless|^$/i

export function countUse(c: C, article: number, kind: 'views' | 'downloads') {
  if (ROBOTS.test(c.req.header('user-agent') ?? '') || c.req.header('sec-purpose')?.includes('prefetch')) return
  // Later parts of a PDF opened in a viewer are the same download
  const range = c.req.header('range')
  if (range && !/^bytes=0-/.test(range)) return
  c.executionCtx.waitUntil(c.env.DB.prepare(`INSERT INTO usage_daily (submission_id, day, ${kind}) VALUES (?, ?, 1) ON CONFLICT DO UPDATE SET ${kind} = ${kind} + 1`)
    .bind(article, new Date().toISOString().slice(0, 10)).run())
}

const LIVE = "s.status = 'published'"

/** The last twelve complete months, or null before anyone has read anything. */
export async function readership(db: D1Database) {
  const today = new Date()
  const month = (offset: number) => new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + offset, 1))
  const usage = await all<{ month: string; views: number; downloads: number }>(db, 'SELECT substr(day, 1, 7) AS month, SUM(views) AS views, SUM(downloads) AS downloads FROM usage_daily WHERE day >= ? AND day < ? GROUP BY month', month(-12).toISOString().slice(0, 10), month(0).toISOString().slice(0, 10))
  if (!usage.length) return null
  return Array.from({ length: 12 }, (_, i) => {
    const d = month(i - 12)
    const row = usage.find((u) => u.month === d.toISOString().slice(0, 7))
    return { label: d.toLocaleDateString(locale(), { month: 'short', timeZone: 'UTC' }), name: d.toLocaleDateString(locale(), { month: 'long', year: 'numeric', timeZone: 'UTC' }), views: row?.views ?? 0, downloads: row?.downloads ?? 0 }
  })
}
export async function homeMetrics(db: D1Database) {
  const [totals, countries, months, read] = await Promise.all([
    one<{ articles: number; issues: number; authors: number; countries: number }>(db, `SELECT
      (SELECT COUNT(*) FROM submissions s WHERE ${LIVE}) AS articles,
      (SELECT COUNT(*) FROM issues WHERE published_at IS NOT NULL) AS issues,
      (SELECT COUNT(DISTINCT LOWER(a.email)) FROM authors a JOIN submissions s ON s.id = a.submission_id WHERE ${LIVE}) AS authors,
      (SELECT COUNT(DISTINCT a.country) FROM authors a JOIN submissions s ON s.id = a.submission_id WHERE ${LIVE} AND a.country <> '') AS countries`),
    all<{ country: string; authors: number }>(db, `SELECT a.country, COUNT(DISTINCT LOWER(a.email)) AS authors FROM authors a JOIN submissions s ON s.id = a.submission_id
      WHERE ${LIVE} AND a.country <> '' GROUP BY a.country ORDER BY authors DESC, a.country`),
    readership(db),
    all<{ id: number; title: string; views: number; downloads: number }>(db, `SELECT s.id, s.title, SUM(u.views) AS views, SUM(u.downloads) AS downloads FROM usage_daily u JOIN submissions s ON s.id = u.submission_id
      WHERE u.day >= ? AND ${LIVE} GROUP BY s.id ORDER BY SUM(u.views + u.downloads) DESC, s.id LIMIT 4`, new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10)),
  ])
  return { totals: totals!, countries: countries.map((c) => ({ name: countryName(c.country), authors: c.authors })), months, read }
}

/** Smallest 4, 8, 12 or 20 × 10ⁿ at or above the value, so quarter ticks are whole. */
export function niceMaximum(value: number) {
  for (let unit = 1; ; unit *= 10) for (const step of [4, 8, 12, 20]) if (step * unit >= value) return step * unit
}
