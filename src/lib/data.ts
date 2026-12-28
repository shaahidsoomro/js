import { all, now } from './db'

/**
 * Never copied: sign-ins, links and keys that would let whoever holds the file into an account,
 * waiting email (it contains such links), private drafts, the undo list, and the search index, which is made again from the articles.
 */
const SKIP = ['sessions', 'tokens', 'recovery_codes', 'mailbox', 'outbox', 'drafts', 'undo', 'prints', 'uploads', 'login_tries']
const SECRET = ['password_hash', 'totp_secret', 'totp_step', 'totp_on', 'code_fails', 'code_locked_until']
/** Letters read in one question to the database. Cloudflare's free plan allows 50 questions for each visit, and small tables share one. */
const PORTION = 2_000_000

interface Page { table: string; names: string[]; from: number; rows: number }
const quote = (name: string) => `"${name.replace(/"/g, '""')}"`

/** Everything the journal's database holds, as one JSON document in pieces. dev/restore.mjs reads it. */
export async function* exportData(db: D1Database) {
  const columns = await all<{ t: string; c: string }>(db, `SELECT m.name AS t, p.name AS c FROM sqlite_master m JOIN pragma_table_info(m.name) p
    WHERE m.type = 'table' AND m.name NOT LIKE 'sqlite%' AND m.name NOT LIKE '\\_cf%' ESCAPE '\\' AND m.name NOT LIKE 'd1\\_%' ESCAPE '\\' AND m.name NOT LIKE 'article\\_search%' ESCAPE '\\' ORDER BY m.rowid, p.cid`)
  const tables = new Map<string, string[]>()
  for (const { t, c } of columns) if (!SKIP.includes(t) && !(t === 'users' && SECRET.includes(c))) tables.set(t, [...(tables.get(t) ?? []), c])
  // How much each table holds decides how many of its rows are read at a time
  const measured = tables.size ? await db.batch<{ n: number; size: number }>([...tables].map(([table, names]) => db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(${names.map((x) => `COALESCE(length(${quote(x)}), 0) + 8`).join(' + ')}), 0) AS size FROM ${quote(table)}`))) : []
  const groups: Page[][] = [[]]
  let room = PORTION
  for (const [i, [table, names]] of [...tables].entries()) {
    const { n, size } = measured[i]!.results[0]!
    const rows = Math.max(1, Math.floor(PORTION / Math.max(1, size / Math.max(1, n))))
    for (let from = 0; from === 0 || from < n; from += rows) {
      const share = Math.min(size, PORTION)
      if (share > room) { groups.push([]); room = PORTION }
      room -= share
      // The last part has no limit in number, so a row that was just added is not lost
      groups.at(-1)!.push({ table, names, from, rows: from + rows >= n ? -1 : rows })
    }
  }
  yield `{"format":"jihss-data-1","exported_at":"${now()}","tables":{`
  let first = true
  for (const group of groups) {
    // The database writes the JSON, which spares the site's processor time
    const answers = await db.batch<{ r: string }>(group.map((p) => db.prepare(`SELECT json_array(${p.names.map(quote).join(', ')}) AS r FROM ${quote(p.table)} ORDER BY ${p.names.slice(0, 2).map(quote).join(', ')} LIMIT ? OFFSET ?`).bind(p.rows, p.from)))
    for (const [i, p] of group.entries()) {
      if (!p.from) yield `${first ? '' : ','}\n${JSON.stringify(p.table)}:{"columns":${JSON.stringify(p.names)},"rows":[`
      first = false
      const rows = answers[i]!.results
      if (rows.length) yield `${p.from ? ',' : ''}\n${rows.map((x) => x.r).join(',\n')}`
      if (p.rows < 0) yield ']}'
    }
  }
  yield '}}\n'
}
