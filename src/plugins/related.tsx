import type { Plugin } from './types'
import { all, matchAny } from '../lib/db'
import { t } from '../lib/i18n'

export const related: Plugin = {
  id: 'related', name: 'Related articles', description: 'Up to four similar articles beside each article, matched by keyword and title.',
  settings: [],
  async articleAside(c, a) {
    const match = matchAny(`${a.keywords} ${a.title}`)
    const rows = match ? await all<{ id: number; title: string }>(c.env.DB, 'SELECT s.id, s.title FROM article_search x JOIN submissions s ON s.id = x.rowid WHERE article_search MATCH ? AND x.rowid <> ? ORDER BY bm25(article_search, 3, 1, 5, 1, 0) LIMIT 4', match, a.id) : []
    return rows.length > 0 && <section class="block"><h2>{t('Related articles')}</h2><ul>{rows.map((r) => <li><a href={`/article/${r.id}`} dir="auto">{r.title}</a></li>)}</ul></section>
  },
}
