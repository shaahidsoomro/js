// What every public page carries: the announcement bar, the languages for machine translation, and the count of visits.
import type { C, Settings } from '../types'
import { both, lang, t } from './i18n'
import { ROBOTS } from './metrics'
import { date, fill, inPakistan, links } from './text'

/** Pages for readers. The offices, workspaces and account pages are left out. */
export const isPublic = (path: string) => !/^\/(editor|guest|publisher\/office|dashboard|submit|submissions|reviews|production|files|drafts|profile|practice|setup|login|logout|register|forgot|reset|verify|check-email|certificates|logo|ror|robots)(\/|$)/.test(path)
const isFile = (path: string) => /\.\w+$|\/(pdf|ris|bib|jats|cite|cover)$|^\/oai/.test(path)

/** What a browser may keep for reading without a connection: public pages without anyone's name on them, and published files. */
export const mayKeep = (c: C) => c.req.method === 'GET' && !c.get('practice') && [...new URL(c.req.url).searchParams.keys()].every((k) => k === 'lang')
  && (/^\/article\/\d+\/pdf$/.test(c.req.path) || (!c.get('user') && /^\/(|issues(\/\d+(\/cover)?)?|article\/\d+|p\/[\w-]+|board|calls|announcements(\/\d+)?|publisher|integrity\/\d+)$/.test(c.req.path)))

export interface Item { text: string; link: string | null }
export interface Front { ticker: Item[]; visits: { total: number; today: number; since: string } | null }

/** Languages of the translation engine, each with its own name. The files are listed in dev/languages.json. */
export const LANGUAGES: Record<string, string> = { ar: 'العربية', bn: 'বাংলা', zh: '中文', fr: 'Français', de: 'Deutsch', hi: 'हिन्दी', id: 'Bahasa Indonesia', fa: 'فارسی', ru: 'Русский', es: 'Español', tr: 'Türkçe' }

/** An arrival at the site: a person opens a page from elsewhere. Going on to a second page is the same visit. Nothing about the person is stored. */
export function isVisit(c: C) {
  const h = (name: string) => c.req.header(name) ?? ''
  return c.req.method === 'GET' && !c.get('practice') && !c.get('user')?.is_admin && !c.get('user')?.is_editor && !ROBOTS.test(h('user-agent')) && !h('sec-purpose').includes('prefetch')
    && ['', 'document'].includes(h('sec-fetch-dest')) && h('sec-fetch-site') !== 'same-origin' && !h('referer').startsWith(`${new URL(c.req.url).origin}/`) && !/no-cache|max-age=0/.test(h('cache-control'))
}
export const countVisit = (c: C) => c.env.DB.prepare("INSERT INTO visits (day, n) VALUES (?, 1), ('total', 1) ON CONFLICT DO UPDATE SET n = n + 1").bind(inPakistan(new Date()).date).run()

/** The three questions that a public page asks besides its own, or none. */
export function frontQueries(c: C) {
  if (c.req.method !== 'GET' || !isPublic(c.req.path) || isFile(c.req.path)) return []
  const today = inPakistan(new Date()).date
  return [
    c.env.DB.prepare("SELECT (SELECT n FROM visits WHERE day = 'total') AS total, (SELECT n FROM visits WHERE day = ?) AS today, (SELECT MIN(day) FROM visits) AS since").bind(today),
    c.env.DB.prepare("SELECT title, title_ur, call_until FROM issues WHERE published_at IS NULL AND title <> '' AND call_until >= ? ORDER BY call_until LIMIT 3").bind(today),
    c.env.DB.prepare('SELECT id, title, title_ur FROM announcements WHERE published_at >= ? ORDER BY published_at DESC, id DESC LIMIT 3').bind(new Date(Date.now() - 90 * 86_400_000).toISOString()),
  ]
}
export function frontOf(c: C, s: Settings, results: { results: unknown[] }[]): Front | undefined {
  if (!results.length) return
  const [[visits], calls, news] = results.map((r) => r.results) as [{ total: number | null; today: number | null; since: string | null }[], { title: string; title_ur: string; call_until: string }[], { id: number; title: string; title_ur: string }[]]
  const now = isVisit(c) ? 1 : 0
  return {
    ticker: [
      ...links(fill(s, (lang() === 'ur' && s.ticker_ur) || s.ticker || '')).map((x) => ({ text: x.label, link: x.url })),
      ...(s.ticker_news === '1' ? [...calls.map((i) => ({ text: t('Call for papers: {title}, open until {date}', { title: both(i.title, i.title_ur), date: date(i.call_until) }), link: '/calls' })), ...news.map((n) => ({ text: both(n.title, n.title_ur), link: `/announcements/${n.id}` }))] : []),
    ],
    visits: s.visits_shown === '1' ? { total: (visits!.total ?? 0) + now, today: (visits!.today ?? 0) + now, since: visits!.since ?? inPakistan(new Date()).date } : null,
  }
}
