import { Hono } from 'hono'
import type { FC } from 'hono/jsx'
import { type App, type C, UserError } from '../types'
import { me, signedIn } from '../lib/auth'
import { now, run } from '../lib/db'
import { type Draft, DRAFT_KEY, dropDraft } from '../lib/drafts'
import { readForm } from '../lib/form'
import { t } from '../lib/i18n'
import { When } from '../views/ui'

export const drafts = new Hono<App>()
drafts.use('/drafts/*', signedIn)

/** Ticks and choices that a person makes afresh each time. */
const SKIP = ['original', 'agreed', 'letter']
const MAX = 300_000
const keyOf = (c: C) => { const key = c.req.param('key') ?? ''; if (!DRAFT_KEY.test(key)) throw new UserError('Page not found.', 404); return key }

drafts.post('/drafts/:key', async (c) => {
  const key = keyOf(c)
  const text = (v: unknown) => (typeof v === 'string' ? v : '')
  const data = JSON.stringify(Object.fromEntries(Object.entries(await readForm(c)).filter(([k]) => !SKIP.includes(k)).map(([k, v]) => [k, Array.isArray(v) ? v.map(text) : text(v)])))
  if (data.length > MAX) throw new UserError('This draft is too long to be saved.', 413)
  // Nobody has this many forms open; the limit keeps one account from filling the database
  const saved = await run(c.env.DB, `INSERT INTO drafts (user_id, key, data, updated_at) SELECT ?1, ?2, ?3, ?4 WHERE (SELECT COUNT(*) FROM drafts WHERE user_id = ?1 AND key <> ?2) < 100
    ON CONFLICT (user_id, key) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`, me(c).id, key, data, now())
  if (!saved) throw new UserError('This draft could not be saved.', 409)
  return c.body(null, 204)
})
drafts.post('/drafts/:key/delete', async (c) => { await dropDraft(c, keyOf(c)).run(); return c.body(null, 204) })

/** Says that a form saves itself. Shown by the browser script, which does the saving. */
export const DraftNote: FC<{ draft: Draft | null; file?: boolean }> = ({ draft, file }) => <div class="draft" data-draft-note hidden>
  <p data-draft-status>{draft ? <>{t('This is your draft, saved on')}{' '}<When at={draft.updated_at} />.</> : t('What you type is saved as a draft, so you can finish later.')}</p>{file && <p>{t('A chosen file is not saved with the draft.')}</p>}
  <button type="button" class="button quiet small" data-draft-delete hidden={!draft}>{t('Delete the draft')}</button></div>
