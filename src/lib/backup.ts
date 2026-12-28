import type { Env, FileRow, Issue } from '../types'
import { exportData } from './data'
import { all, inDays, now, run } from './db'
import { accessToken, type Mailbox, mailbox } from './gmail'

const DRIVE = 'https://www.googleapis.com/drive/v3/files'
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files'

/** A call to Google Drive. A refusal becomes an error that an administrator can act on. */
async function drive(token: string, url: string, init: RequestInit = {}) {
  const response = await fetch(url, { ...init, headers: { ...init.headers as Record<string, string>, authorization: `Bearer ${token}` } })
  if (response.ok) return response
  const answer = await response.json<{ error?: { message?: string; errors?: { reason?: string }[] } }>().catch(() => null)
  const reason = answer?.error?.errors?.[0]?.reason ?? ''
  if (reason === 'accessNotConfigured') throw new Error('The Google Drive API is off. Enable it in the Google Cloud project, wait a few minutes, then choose "Back up now".')
  if (reason === 'storageQuotaExceeded') throw new Error('Google Drive is full. Make room in the mailbox\'s Drive, then choose "Back up now".')
  throw Object.assign(new Error(`Google Drive: ${answer?.error?.message?.slice(0, 200) || response.status}`), { status: response.status })
}
const json = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'content-type': 'application/json; charset=UTF-8' }, body: JSON.stringify(body) })
const ready = async (env: Env) => {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return null
  const box = await mailbox(env)
  return box?.backup ? box : null
}

async function folder(env: Env, token: string, box: Mailbox) {
  if (box.backup_folder) return box.backup_folder
  const name = (await env.DB.prepare("SELECT value FROM settings WHERE key = 'acronym'").first<string>('value')) || 'Journal'
  const { id } = await (await drive(token, `${DRIVE}?fields=id`, json({ name: `${name} backup`, mimeType: 'application/vnd.google-apps.folder', description: 'Copies of the journal website\'s files and database. Keep this folder private: it holds unpublished manuscripts and names of authors and reviewers.' }))).json<{ id: string }>()
  // Another visit may have made one at the same moment. The first one saved wins
  await run(env.DB, "UPDATE mailbox SET backup_folder = ? WHERE id = 1 AND backup_folder = ''", id)
  const kept = (await mailbox(env))!.backup_folder
  await run(env.DB, "UPDATE settings SET value = ? WHERE key = 'backup_folder'", kept)
  return kept
}

/** Store one file in the folder. Returns the copy's ID. */
async function upload(token: string, details: Record<string, unknown>, mime: string, size: number, body: BodyInit) {
  const start = await drive(token, `${UPLOAD}?uploadType=resumable&fields=id,size`, {
    method: 'POST', headers: { 'content-type': 'application/json; charset=UTF-8', 'x-upload-content-type': mime, 'x-upload-content-length': String(size) }, body: JSON.stringify(details),
  })
  const place = start.headers.get('location')
  if (!place?.startsWith('https://www.googleapis.com/')) throw new Error('Google Drive did not accept the upload.')
  const copy = await (await drive(token, place, { method: 'PUT', body })).json<{ id: string; size: string }>()
  if (!copy.id || Number(copy.size) !== size) throw new Error(`The copy of ${details.name} is incomplete. It will be made again.`)
  return copy.id
}

async function copy(env: Env, token: string, parent: string, f: FileRow) {
  const content = await env.FILES.get(f.r2_key, 'stream')
  if (!content) throw new Error(`File ${f.id} of submission ${f.submission_id} is missing from the site and has no copy.`)
  // The key lets the copy be matched to its place on the site even without the database
  const details = { name: `submission-${f.submission_id} round-${f.round} ${f.kind} ${f.id} ${f.name}`, parents: [parent], appProperties: { key: f.r2_key } }
  // Passed on as it is read, so a large file never fills the memory
  const id = await upload(token, details, f.mime, f.size, content.pipeThrough(new FixedLengthStream(f.size)))
  await run(env.DB, 'UPDATE files SET backup_id = ?, backup_at = ? WHERE id = ?', id, now(), f.id)
}

async function copyEvidence(env: Env, token: string, parent: string, e: FileRow & { case_id: number }) {
  const content = await env.FILES.get(e.r2_key, 'stream')
  if (!content) throw new Error(`Evidence ${e.id} of case ${e.case_id} is missing from the site and has no copy.`)
  const id = await upload(token, { name: `case-${e.case_id} ${e.id} ${e.name}`, parents: [parent], appProperties: { key: e.r2_key } }, e.mime, e.size, content.pipeThrough(new FixedLengthStream(e.size)))
  await run(env.DB, 'UPDATE case_entries SET backup_id = ?, backup_at = ? WHERE id = ?', id, now(), e.id)
}

const report = (env: Env, e: unknown) => run(env.DB, 'UPDATE mailbox SET backup_error = ? WHERE id = 1', e instanceof Error ? e.message.slice(0, 300) : '')

async function copyCover(env: Env, token: string, parent: string, i: Issue) {
  const content = await env.FILES.get(i.cover_key!, 'stream')
  if (!content) throw new Error(`The cover of issue ${i.id} is missing from the site and has no copy.`)
  const id = await upload(token, { name: `issue-${i.id} cover ${i.cover_key!.split('/').pop()}`, parents: [parent], appProperties: { key: i.cover_key } }, 'application/octet-stream', i.cover_size!, content.pipeThrough(new FixedLengthStream(i.cover_size!)))
  // The picture may have been replaced in the meantime
  if (!(await run(env.DB, 'UPDATE issues SET cover_copy = ?, cover_copy_at = ? WHERE id = ? AND cover_key = ?', id, now(), i.id, i.cover_key!))) await drive(token, `${DRIVE}/${id}`, { method: 'DELETE' })
}

async function copyDocument(env: Env, token: string, parent: string, d: FileRow & { title: string }) {
  const content = await env.FILES.get(d.r2_key, 'stream')
  if (!content) throw new Error(`The document "${d.title}" is missing from the site and has no copy.`)
  const id = await upload(token, { name: `document-${d.id} ${d.name}`, parents: [parent], appProperties: { key: d.r2_key } }, d.mime, d.size, content.pipeThrough(new FixedLengthStream(d.size)))
  await run(env.DB, 'UPDATE documents SET backup_id = ?, backup_at = ? WHERE id = ?', id, now(), d.id)
}

/** Copy files that have no copy yet, a few at a time. */
export async function backup(env: Env) {
  const box = await ready(env)
  if (!box) return
  // Claiming a file moves its next attempt forward, so two visits do not both copy it
  const due = await all<FileRow>(env.DB, `UPDATE files SET backup_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+30 minutes')
    WHERE id IN (SELECT id FROM files WHERE backup_id = '' AND backup_at <= ? ORDER BY backup_at, id LIMIT 3) RETURNING *`, now())
  const covers = await all<Issue>(env.DB, `UPDATE issues SET cover_copy_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+30 minutes')
    WHERE id IN (SELECT id FROM issues WHERE cover_key <> '' AND cover_copy = '' AND cover_copy_at <= ? LIMIT 1) RETURNING *`, now())
  const documents = await all<FileRow & { title: string }>(env.DB, `UPDATE documents SET backup_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+30 minutes')
    WHERE id IN (SELECT id FROM documents WHERE backup_id = '' AND backup_at <= ? LIMIT 1) RETURNING *`, now())
  const evidence = await all<FileRow & { case_id: number }>(env.DB, `UPDATE case_entries SET backup_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+30 minutes')
    WHERE id IN (SELECT id FROM case_entries WHERE kind = 'file' AND backup_id = '' AND backup_at <= ? LIMIT 1) RETURNING *`, now())
  if (!due.length && !covers.length && !documents.length && !evidence.length) return
  let problem: unknown = null
  try {
    const token = await accessToken(env, box)
    const parent = await folder(env, token, box)
    for (const work of [...due.map((f) => () => copy(env, token, parent, f)), ...covers.map((i) => () => copyCover(env, token, parent, i)), ...documents.map((d) => () => copyDocument(env, token, parent, d)), ...evidence.map((e) => () => copyEvidence(env, token, parent, e))]) {
      try { await work() } catch (e) {
        problem ??= e
        // The folder was deleted in Drive, so the next attempt makes a new one
        if ((e as { status?: number }).status === 404) { await run(env.DB, "UPDATE mailbox SET backup_folder = '' WHERE id = 1"); break }
      }
    }
  } catch (e) { problem = e }
  if (problem) console.error(problem)
  // An error stays visible until every file has its copy again
  if (problem || !(await env.DB.prepare("SELECT 1 FROM files WHERE backup_id = '' UNION ALL SELECT 1 FROM issues WHERE cover_key <> '' AND cover_copy = '' UNION ALL SELECT 1 FROM documents WHERE backup_id = '' UNION ALL SELECT 1 FROM case_entries WHERE kind = 'file' AND backup_id = '' LIMIT 1").first())) await report(env, problem)
}

/** Once a day: a copy of the database. Older ones are deleted after 30 days. */
export async function backupData(env: Env) {
  const box = await ready(env)
  if (!box) return
  try {
    const pieces: string[] = []
    for await (const piece of exportData(env.DB)) pieces.push(piece)
    const file = new Blob(pieces)
    const token = await accessToken(env, box)
    const parent = await folder(env, token, box)
    await upload(token, { name: `database ${now().slice(0, 16).replace('T', ' ').replace(':', '.')}.json`, parents: [parent], appProperties: { kind: 'database' } }, 'application/json', file.size, file)
    await run(env.DB, "UPDATE mailbox SET data_at = ?, data_error = '' WHERE id = 1", now())
    const query = new URLSearchParams({ q: `'${parent}' in parents and appProperties has { key='kind' and value='database' } and createdTime < '${inDays(-30)}'`, fields: 'files(id)', pageSize: '5' })
    for (const old of (await (await drive(token, `${DRIVE}?${query}`)).json<{ files: { id: string }[] }>()).files) await drive(token, `${DRIVE}/${old.id}`, { method: 'DELETE' })
  } catch (e) {
    console.error(e)
    // The folder was deleted in Drive, so the next attempt makes a new one
    if ((e as { status?: number }).status === 404) await run(env.DB, "UPDATE mailbox SET backup_folder = '' WHERE id = 1")
    await run(env.DB, 'UPDATE mailbox SET data_error = ? WHERE id = 1', String(e instanceof Error ? e.message : e).slice(0, 300))
  }
}

/** Once a day: files whose copy has disappeared from the Drive folder are copied again. */
export async function checkBackup(env: Env) {
  const box = await ready(env)
  if (!box?.backup_folder) return
  try {
    const token = await accessToken(env, box)
    const found: string[] = []
    let page = ''
    const { trashed } = await (await drive(token, `${DRIVE}/${box.backup_folder}?fields=trashed`)).json<{ trashed: boolean }>()
    // A new folder is made, and everything is copied into it
    if (trashed) await run(env.DB, "UPDATE mailbox SET backup_folder = '' WHERE id = 1")
    else do {
      const query = new URLSearchParams({ q: `'${box.backup_folder}' in parents and trashed = false`, fields: 'nextPageToken, files(id)', pageSize: '1000', ...(page && { pageToken: page }) })
      const answer = await (await drive(token, `${DRIVE}?${query}`)).json<{ files: { id: string }[]; nextPageToken?: string }>()
      found.push(...answer.files.map((f) => f.id))
      page = answer.nextPageToken ?? ''
    } while (page)
    // Google may list a new file late, so recent copies are left alone
    await run(env.DB, "UPDATE files SET backup_id = '', backup_at = '' WHERE backup_id <> '' AND backup_at < ? AND backup_id NOT IN (SELECT value FROM json_each(?))", new Date(Date.now() - 3_600_000).toISOString(), JSON.stringify(found))
    await run(env.DB, "UPDATE documents SET backup_id = '', backup_at = '' WHERE backup_id <> '' AND backup_at < ? AND backup_id NOT IN (SELECT value FROM json_each(?))", new Date(Date.now() - 3_600_000).toISOString(), JSON.stringify(found))
    await run(env.DB, "UPDATE case_entries SET backup_id = '', backup_at = '' WHERE backup_id <> '' AND backup_at < ? AND backup_id NOT IN (SELECT value FROM json_each(?))", new Date(Date.now() - 3_600_000).toISOString(), JSON.stringify(found))
    await run(env.DB, "UPDATE issues SET cover_copy = '', cover_copy_at = '' WHERE cover_copy <> '' AND cover_copy_at < ? AND cover_copy NOT IN (SELECT value FROM json_each(?))", new Date(Date.now() - 3_600_000).toISOString(), JSON.stringify(found))
  } catch (e) {
    if ((e as { status?: number }).status === 404) await run(env.DB, "UPDATE mailbox SET backup_folder = '' WHERE id = 1")
    await report(env, e)
  }
}

/** Note copies whose files were deleted for good. Batch it with that deletion. */
export const forgetCopies = (db: D1Database, ids: string[]) => db.prepare('INSERT OR IGNORE INTO old_copies (backup_id, created_at) SELECT value, ? FROM json_each(?)').bind(now(), JSON.stringify(ids.filter(Boolean)))
/** Delete those copies, a few at a time. What Drive refuses stays noted and is tried again each day, also when the backup was off in the meantime. */
export async function clearCopies(env: Env) {
  const old = await all<{ backup_id: string }>(env.DB, 'SELECT backup_id FROM old_copies ORDER BY created_at LIMIT 15')
  const box = old.length ? await ready(env) : null
  if (!box) return
  try {
    const token = await accessToken(env, box)
    for (const { backup_id: id } of old) {
      await drive(token, `${DRIVE}/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch((e) => { if (e.status !== 404) throw e })
      await run(env.DB, 'DELETE FROM old_copies WHERE backup_id = ?', id)
    }
  } catch (e) { console.error(e) }
}

/** Fetch a file that the site has lost, and put it back. Null when there is no usable copy. */
export async function restore(env: Env, f: FileRow): Promise<ArrayBuffer | null> {
  if (!f.backup_id) return null
  try {
    const box = await ready(env)
    if (!box) return null
    const content = await (await drive(await accessToken(env, box), `${DRIVE}/${encodeURIComponent(f.backup_id)}?alt=media`)).arrayBuffer()
    if (content.byteLength !== f.size) throw new Error(`The copy of file ${f.id} has the wrong size.`)
    await env.FILES.put(f.r2_key, content).catch((e) => console.error(e))
    return content
  } catch (e) {
    console.error(e)
    await report(env, e)
    return null
  }
}
