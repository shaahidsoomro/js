import { applyD1Migrations } from 'cloudflare:test'
import { env, exports } from 'cloudflare:workers'
import { expect } from 'vitest'

export const prepare = () => applyD1Migrations(env.DB, env.MIGRATIONS)
export const PDF = '%PDF-1.4\n%%EOF'
export const PASSWORD = 'correct horse battery'
let ip = 0

type Fields = Record<string, string | string[] | File>
/** A browser: keeps cookies and sends what a same-origin form sends. */
export class Client {
  cookie = ''
  // Its own address, so tests do not share one sign-in limit
  readonly ip = `10.0.${ip >> 8}.${ip++ & 255}`
  async fetch(path: string, init: RequestInit = {}) {
    const headers = new Headers(init.headers)
    if (this.cookie) headers.set('cookie', this.cookie)
    if (!headers.has('cf-connecting-ip')) headers.set('cf-connecting-ip', this.ip)
    const r = await exports.default.fetch(new Request(`https://journal.test${path}`, { redirect: 'manual', ...init, headers }))
    const set = r.headers.get('set-cookie')
    if (set) this.cookie = set.split(';')[0]!
    return r
  }
  async get(path: string, status = 200) {
    const r = await this.fetch(path)
    const body = await r.text()
    expect(r.status, `${path}: ${body.slice(-400)}`).toBe(status)
    return body
  }
  /** Post a form. Returns where it leads, or the error message when a failure status is expected. */
  async post(path: string, fields: Fields = {}, status = 303) {
    const data = new FormData()
    for (const [k, v] of Object.entries(fields)) for (const x of [v].flat()) data.append(k, x)
    const r = await this.fetch(path, { method: 'POST', body: data, headers: { origin: 'https://journal.test', 'x-form': '1' } })
    const body = await r.text()
    expect(r.status, `${path}: ${body.slice(0, 400)}`).toBe(status)
    return status === 303 ? r.headers.get('location')! : status >= 400 ? (JSON.parse(body).error as string) : body
  }
}
export const lastMail = async (to: string) => (await env.DB.prepare('SELECT * FROM outbox WHERE recipient = ? ORDER BY id DESC LIMIT 1').bind(to).first<{ subject: string; body: string }>())!
export const token = async (to: string) => (await lastMail(to)).body.match(/token=([\w-]+)/)![1]!

export async function admin() {
  const c = new Client()
  await c.post('/setup', { token: 'test-setup-token', given_name: 'Ada', family_name: 'Admin', email: 'admin@example.org', password: PASSWORD })
  return c
}
/** Someone added by an administrator who has chosen a password and signed in. */
export async function person(by: Client, email: string, roles: Fields = {}) {
  await by.post('/editor/users', { given_name: 'Test', family_name: email.split('@')[0]!, email, ...roles })
  const c = new Client()
  await c.post('/reset', { token: await token(email), password: PASSWORD })
  await c.post('/login', { email, password: PASSWORD })
  return c
}
export const pdf = (name = 'paper.pdf') => new File([PDF], name, { type: 'application/pdf' })
export const manuscript = (over: Fields = {}): Fields => ({
  section: '1', language: 'en', title: 'Kinship and labour in Skardu', abstract: 'An abstract about households.', keywords: 'kinship; labour', refs: 'Ref one\nRef two', note: 'Secret cover note', declarations: 'Funded by the Hidden Grant.',
  author_given: ['Sana', 'Omar'], author_family: ['Author', 'Coauthor'], author_email: ['author@example.org', 'coauthor@example.org'], author_orcid: ['', ''], author_affiliation: ['Example University', ''], author_country: ['PK', 'GB'],
  file: pdf('Sana Author draft.pdf'), original: '1', agreed: '1', ...over,
})
export const idIn = (path: string) => Number(path.match(/\/(\d+)/)![1])
export const docx = () => new File(['PK'], 'edited.docx')
/** Take an accepted submission through copyediting and proof to "ready". */
export async function produce(editor: Client, author: Client, id: number) {
  await editor.post(`/production/${id}/send`, { stage: 'copyediting', file: docx() })
  await author.post(`/production/${id}/reply`, { stage: 'copyedit_author' })
  await editor.post(`/production/${id}/send`, { stage: 'typesetting', file: pdf('proof.pdf') })
  await author.post(`/production/${id}/reply`, { stage: 'proof_author', approved: '1' })
}
