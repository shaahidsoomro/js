import { Hono } from 'hono'
import type { Plugin } from './types'
import { type App, type User, UserError } from '../types'
import { handled, mailEditors, origin, own } from '../lib/access'
import { editorOnly, me, signedIn } from '../lib/auth'
import { all, logEvent, now, one } from '../lib/db'
import { storeFile } from '../lib/files'
import { readForm, text, webUrl } from '../lib/form'
import { t } from '../lib/i18n'
import { mail } from '../lib/mail'
import { newUndo, undoable } from '../lib/undo'
import { Field } from '../views/ui'

interface Payment { amount: string; currency: string; status: 'due' | 'sent' | 'waiver_requested' | 'paid' | 'waived'; reference: string; reason: string; file_id: number | null; decided_by: number | null }
const LABEL = { due: ['Payment due', 'act'], sent: ['Payment being checked', ''], waiver_requested: ['Waiver requested', 'act'], paid: ['Paid', 'good'], waived: ['Waived', 'good'] } as const
const find = (db: D1Database, id: number) => one<Payment>(db, 'SELECT * FROM payments WHERE submission_id = ?', id)
/** Change a payment that still has one of the expected statuses; NULL otherwise, which undoes the batch. */
const set = (db: D1Database, id: number, from: string[], to: string) => db.prepare('UPDATE payments SET status = CASE WHEN status IN (SELECT value FROM json_each(?)) THEN ? END, updated_at = ? WHERE submission_id = ?').bind(JSON.stringify(from), to, now(), id)
const save = async (db: D1Database, statements: D1PreparedStatement[]) => {
  try { await db.batch(statements) } catch (e) {
    if (/NOT NULL constraint failed: payments\.status/.test(String(e))) throw new UserError('This payment has changed since you opened it. Please reload the page.', 409)
    throw e
  }
}
const payment = async (db: D1Database, id: number) => { const p = await find(db, id); if (!p) throw new UserError('No payment is due for this submission.', 404); return p }

const routes = new Hono<App>()
routes.post('/payments/:id', signedIn, async (c) => {
  const s = await own(c)
  // Before the receipt is stored
  if ((await payment(c.env.DB, s.id)).status !== 'due' || s.status === 'withdrawn') throw new UserError('No payment is expected for this submission now.', 409)
  const f = await readForm(c)
  const db = c.env.DB
  if (f.action === 'waiver') {
    const reason = text(f, 'reason', 'Reason', { max: 3000 })
    await save(db, [set(db, s.id, ['due'], 'waiver_requested'), db.prepare('UPDATE payments SET reason = ? WHERE submission_id = ?').bind(reason, s.id), logEvent(db, s.id, me(c).id, 'Fee waiver requested'), ...await mailEditors(c, s, 'waiver', { title: s.title })])
  } else {
    const reference = text(f, 'reference', 'Payment reference', { max: 100 })
    const file = f.file instanceof File && f.file.size ? [await storeFile(c, f.file, s.id, 'receipt', s.round)] : []
    await save(db, [...file, set(db, s.id, ['due'], 'sent'), db.prepare(`UPDATE payments SET reference = ?1, file_id = ${file.length ? "(SELECT MAX(id) FROM files WHERE submission_id = ?2 AND kind = 'receipt')" : 'NULL'} WHERE submission_id = ?2`).bind(reference, s.id), logEvent(db, s.id, me(c).id, 'Payment reported'), ...await mailEditors(c, s, 'payment', { title: s.title, reference })])
  }
  return c.redirect(`/submissions/${s.id}?ok=paymentsent`, 303)
})
routes.post('/editor/payments/:id', editorOnly, async (c) => {
  const s = await handled(c)
  const before = await payment(c.env.DB, s.id)
  const f = await readForm(c)
  const action = text(f, 'action', 'Action')
  // An answer that was a mistake
  const correct = action === 'correct'
  const why = correct ? text(f, 'why', 'Reason', { max: 1000 }) : ''
  if (correct && s.status === 'published') throw new UserError('This article is published, so its fee can no longer change.', 409)
  const to = ({ paid: 'paid', waived: 'waived', due: 'due', correct: 'due' } as Record<string, 'paid' | 'waived' | 'due'>)[action]
  if (!to) throw new UserError('Please choose an action.')
  const db = c.env.DB
  const submitter = (await one<User>(db, 'SELECT * FROM users WHERE id = ?', s.submitter_id))!
  const line = correct ? `We told you that the publication fee was ${before.status === 'paid' ? 'paid' : 'waived'}. That was a mistake, and the fee is still due.\n\n${why}` : { paid: 'We have received your payment. Thank you.', waived: 'The publication fee has been waived. You do not need to pay anything.', due: 'We could not confirm your payment or grant the waiver. Please open the submission for the next step.' }[to]
  const undo = newUndo()
  await save(db, [set(db, s.id, correct ? ['paid', 'waived'] : to === 'due' ? ['sent', 'waiver_requested'] : ['due', 'sent', 'waiver_requested'], to), db.prepare('UPDATE payments SET decided_by = ? WHERE submission_id = ?').bind(me(c).id, s.id), logEvent(db, s.id, me(c).id, `Publication fee: ${LABEL[to][0].toLowerCase()}${correct ? ` (corrected: ${why})` : ''}`),
    undoable(c, undo, `Publication fee: ${LABEL[to][0].toLowerCase()}`, [{ do: 'check', table: 'submissions', where: { id: s.id, status: s.status } }, { do: 'set', table: 'payments', where: { submission_id: s.id, status: to }, values: { status: before.status, decided_by: before.decided_by } }], s.id),
    mail(db, submitter, 'fee_answer', { title: s.title, result: line }, `${origin(c)}/submissions/${s.id}`, undo)])
  return c.redirect(`/editor/submissions/${s.id}?ok=saved&undo=${undo}`, 303)
})

export const fees: Plugin = {
  id: 'fees', name: 'Publication fee', description: 'Asks the author for a fee after acceptance, by bank transfer or a payment page. Editors confirm or waive it. Articles cannot be published before that. While this is off, the author guidelines say that the journal charges no fees.',
  settings: [
    { key: 'fees_amount', label: 'Amount', required: true, check: (v) => { if (!/^[1-9]\d{0,8}(\.\d\d)?$/.test(v)) throw new UserError('The amount should be a number such as 15000.'); return v } },
    { key: 'fees_currency', label: 'Currency', required: true, hint: 'For example PKR or USD', check: (v) => { if (!/^[A-Z]{3}$/.test(v)) throw new UserError('The currency should be three capital letters, such as PKR.'); return v } },
    { key: 'fees_bank', label: 'Bank transfer instructions', rows: 6, hint: 'Account title, bank, IBAN. Shown only to authors of accepted articles.' },
    { key: 'fees_link', label: 'Payment page', check: webUrl, hint: 'A payment link from your provider, for cards or wallets. Payments made there still need confirming here.' },
    { key: 'fees_waiver', label: 'Waiver policy', rows: 3, hint: 'Shown in the author guidelines.' },
  ],
  problems: (_env, s) => [...(s.fees_amount && s.fees_currency ? [] : ['Enter the amount and currency.']), ...(s.fees_bank || s.fees_link ? [] : ['Enter bank instructions or a payment page.'])],
  routes,
  facts: (s) => (s.fees_amount ? [['Publication fee', `${s.fees_currency} ${s.fees_amount}`]] : []),
  accepted: (c, s, submitter, undo) => {
    const { fees_amount: amount, fees_currency: currency } = c.get('settings')
    if (!amount || !currency) return []
    return [c.env.DB.prepare("INSERT INTO payments (submission_id, amount, currency, status, created_at, updated_at) VALUES (?, ?, ?, 'due', ?, ?) ON CONFLICT DO NOTHING").bind(s.id, amount, currency, now(), now()),
      mail(c.env.DB, submitter, 'fee_due', { title: s.title, amount: `${currency} ${amount}` }, `${origin(c)}/submissions/${s.id}`, undo)]
  },
  unaccepted: (c, s) => (c.get('settings').fees_amount && c.get('settings').fees_currency ? [{ do: 'remove', table: 'payments', where: { submission_id: s.id, status: 'due' } }] : []),
  async blocks(db, items) {
    const open = await all<{ id: number }>(db, "SELECT submission_id AS id FROM payments WHERE status NOT IN ('paid', 'waived') AND submission_id IN (SELECT value FROM json_each(?))", JSON.stringify(items.map((s) => s.id)))
    return new Map(open.map((p) => [p.id, 'The publication fee has not been paid or waived yet.']))
  },
  async authorPanel(c, s) {
    const p = await find(c.env.DB, s.id)
    if (!p || (s.status === 'withdrawn' && p.status !== 'paid')) return null
    const st = c.get('settings')
    return <section class="panel"><h2>{t('Publication fee')}</h2><p class="row"><strong dir="ltr">{p.currency} {p.amount}</strong><span class={`status ${LABEL[p.status][1]}`}>{t(LABEL[p.status][0])}</span></p>
      {p.status === 'due' && <>
        {st.fees_bank && <><h3>{t('Bank transfer')}</h3><p class="keep" dir="auto">{st.fees_bank}</p></>}
        {st.fees_link && <p><a class="button accent" href={st.fees_link} rel="noopener">{t('Open the payment page')}</a></p>}
        <form method="post" action={`/payments/${s.id}`} enctype="multipart/form-data" class="fields"><h3>{t('After you pay')}</h3><Field label={t('Payment reference')} name="reference" max={100} /><Field label={t('Receipt')} name="file" type="file" accept=".pdf,.jpg,.jpeg,.png" optional /><div><button class="button" name="action" value="sent">{t('Report payment')}</button></div></form>
        <details><summary>{t('Ask for a waiver')}</summary><form method="post" action={`/payments/${s.id}`} class="fields"><Field label={t('Reason')} name="reason" rows={4} max={3000} /><div><button class="button quiet" name="action" value="waiver">{t('Send request')}</button></div></form></details>
      </>}</section>
  },
  async editorPanel(c, s) {
    const p = await find(c.env.DB, s.id)
    if (!p || (s.status === 'withdrawn' && p.status !== 'paid')) return null
    return <section class="block"><h2>Publication fee</h2><div><p>{p.currency} {p.amount} <span class={`status ${LABEL[p.status][1]}`}>{LABEL[p.status][0]}</span></p>
      {p.reference && <p>Reference: <span class="mono">{p.reference}</span></p>}{p.file_id && <p><a href={`/files/${p.file_id}`}>Receipt</a></p>}{p.reason && <p class="keep">{p.reason}</p>}
      {p.status !== 'paid' && p.status !== 'waived' && <form method="post" action={`/editor/payments/${s.id}`} class="row" data-confirm="Record this for the author?"><button class="button small" name="action" value="paid">Confirm paid</button><button class="button quiet small" name="action" value="waived">Waive</button>{p.status !== 'due' && <button class="button danger small" name="action" value="due">Not accepted</button>}</form>}
      {(p.status === 'paid' || p.status === 'waived') && s.status !== 'published' && <details><summary>This was a mistake</summary><form method="post" action={`/editor/payments/${s.id}`} class="fields"><Field label="Reason" name="why" rows={2} max={1000} hint="The author gets this in an email. The fee is due again." /><div><button class="button quiet small" name="action" value="correct">Ask for the fee again</button></div></form></details>}
    </div></section>
  },
}
