// Turns a copy of the journal's records into SQL that puts them back. See "Restore the database" in README.md.
// Usage: node dev/restore.mjs journal-records.json > restore.sql
import { readFileSync } from 'node:fs'

const { format, exported_at, tables } = JSON.parse(readFileSync(process.argv[2], 'utf8'))
if (format !== 'jihss-data-1') throw new Error('This is not a copy of the journal\'s records.')
// A table comes after those it points to
const FIRST = ['settings', 'users', 'sections', 'issues', 'submissions', 'authors', 'files', 'reviews']
const order = [...FIRST.filter((t) => tables[t]), ...Object.keys(tables).filter((t) => !FIRST.includes(t))]
const name = (n) => `"${n.replaceAll('"', '""')}"`
const value = (v) => (v === null ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replaceAll("'", "''")}'`)
// D1 takes statements of up to 100 KB, so long texts are put back in pieces
const PIECE = 8000
const pieces = (v) => { const all = [...v]; return Array.from({ length: Math.ceil(all.length / PIECE) }, (_, i) => all.slice(i * PIECE, (i + 1) * PIECE).join('')) }

const out = [`-- Records of ${exported_at}`, 'PRAGMA defer_foreign_keys = TRUE;', ...[...order].reverse().map((t) => `DELETE FROM ${name(t)};`)]
for (const t of order) {
  const { columns, rows } = tables[t]
  for (const row of rows) {
    const long = row.map((v) => typeof v === 'string' && v.length > PIECE)
    out.push(`INSERT INTO ${name(t)} (${columns.map(name).join(', ')}) VALUES (${row.map((v, i) => value(long[i] ? '' : v)).join(', ')});`)
    row.forEach((v, i) => { if (long[i]) for (const p of pieces(v)) out.push(`UPDATE ${name(t)} SET ${name(columns[i])} = ${name(columns[i])} || ${value(p)} WHERE ${name(columns[0])} = ${value(row[0])};`) })
  }
}
out.push(`DELETE FROM article_search;
INSERT INTO article_search (rowid, title, authors, keywords, abstract, doi) SELECT id, title || ' ' || title_alt,
  (SELECT COALESCE(group_concat(given_name || ' ' || family_name, ', '), '') FROM authors a WHERE a.submission_id = s.id), keywords, abstract || ' ' || abstract_alt, doi FROM submissions s WHERE status = 'published';`)
// The copy has no passwords. Without an administrator, the page /setup lets one in again
const { columns, rows } = tables.users
const at = (c) => columns.indexOf(c)
const chiefs = rows.filter((r) => r[at('is_admin')]).map((r) => r[at('email')])
out.push(`UPDATE users SET is_admin = 0;`, `-- Administrators in this copy, to be given the role again: ${chiefs.join(', ').replace(/[\r\n]/g, ' ')}`)
console.log(out.join('\n'))
