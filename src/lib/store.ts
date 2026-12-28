import type { Env } from '../types'
import { all, inDays, now, run } from './db'

/** Put a file into storage. It is noted first, so that a file whose form then failed is found and deleted. */
export async function put(env: Env, key: string, content: ArrayBuffer) {
  await run(env.DB, 'INSERT INTO uploads (r2_key, created_at) VALUES (?, ?)', key, now())
  await env.FILES.put(key, content)
}

const USED = `EXISTS (SELECT 1 FROM files f WHERE f.r2_key = uploads.r2_key) OR EXISTS (SELECT 1 FROM documents d WHERE d.r2_key = uploads.r2_key) OR EXISTS (SELECT 1 FROM case_entries e WHERE e.r2_key = uploads.r2_key)
  OR EXISTS (SELECT 1 FROM issues i WHERE i.cover_key = uploads.r2_key) OR EXISTS (SELECT 1 FROM trash t WHERE instr(t.data, uploads.r2_key))`
/** Delete files from yesterday or before that nothing uses, not even something in the trash. */
export async function dropUnused(env: Env) {
  const old = inDays(-1)
  await run(env.DB, `DELETE FROM uploads WHERE created_at < ? AND (${USED})`, old)
  for (const { r2_key: key } of await all<{ r2_key: string }>(env.DB, `SELECT r2_key FROM uploads WHERE created_at < ? AND NOT (${USED}) LIMIT 10`, old)) {
    await env.FILES.delete(key)
    await run(env.DB, 'DELETE FROM uploads WHERE r2_key = ?', key)
  }
}
