import { all, now } from './db'

/**
 * Never copied: sign-ins, links and keys that would let whoever holds the file into an account,
 * waiting email (it contains such links), private drafts, the undo list, and the search index, which is made again from the articles.
 */
const SKIP = ['sessions', 'tokens', 'recovery_codes', 'mailbox', 'outbox', 'drafts', 'undo', 'prints']
const SECRET = ['password_hash', 'totp_secret', 'totp_step', 'totp_on']
/** Rows read at a time. Articles and reviews hold long texts. */
const ROWS: Record<string, number> = { submissions: 100, scans: 10, case_entries: 200, reviews: 200, decisions: 200, stage_notes: 200 }

const quote = (name: string) => `"${name.replace(/"/g, '""')}"`

/** Everything the journal's database holds, as one JSON document in pieces. dev/restore.mjs reads it. */
export async function* exportData(db: D1Database) {
  const columns = await all<{ t: string; c: string }>(db, `SELECT m.name AS t, p.name AS c FROM sqlite_master m JOIN pragma_table_info(m.name) p
    WHERE m.type = 'table' AND m.name NOT LIKE 'sqlite%' AND m.name NOT LIKE '\\_cf%' ESCAPE '\\' AND m.name NOT LIKE 'd1\\_%' ESCAPE '\\' AND m.name NOT LIKE 'article\\_search%' ESCAPE '\\' ORDER BY m.rowid, p.cid`)
  const tables = new Map<string, string[]>()
  for (const { t, c } of columns) if (!SKIP.includes(t) && !(t === 'users' && SECRET.includes(c))) tables.set(t, [...(tables.get(t) ?? []), c])
  yield `{"format":"jihss-data-1","exported_at":"${now()}","tables":{`
  let first = true
  for (const [table, names] of tables) {
    yield `${first ? '' : ','}\n${JSON.stringify(table)}:{"columns":${JSON.stringify(names)},"rows":[`
    first = false
    const size = ROWS[table] ?? 4000
    for (let from = 0; ; from += size) {
      // The database writes the JSON, which spares the site's processor time
      const rows = await all<{ r: string }>(db, `SELECT json_array(${names.map(quote).join(', ')}) AS r FROM ${quote(table)} ORDER BY ${names.slice(0, 2).map(quote).join(', ')} LIMIT ? OFFSET ?`, size, from)
      if (rows.length) yield `${from ? ',' : ''}\n${rows.map((x) => x.r).join(',\n')}`
      if (rows.length < size) break
    }
    yield ']}'
  }
  yield '}}\n'
}
