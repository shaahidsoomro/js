import { applyD1Migrations } from 'cloudflare:test'
import { env, exports } from 'cloudflare:workers'
import { expect } from 'vitest'

export const prepare = async () => { await applyD1Migrations(env.DB, env.MIGRATIONS); await applyD1Migrations(env.PRACTICE!, env.MIGRATIONS) }
export const PDF = '%PDF-1.4\n%%EOF'
export const PASSWORD = 'correct horse battery'
let ip = 0

type Fields = Record<string, string | string[] | File>
/** A browser: keeps cookies and sends what a same-origin form sends. */
export class Client {
  private jar = new Map<string, string>()
  get cookie() { return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ') }
  // Its own address, so tests do not share one sign-in limit
  readonly ip = `10.0.${ip >> 8}.${ip++ & 255}`
  async fetch(path: string, init: RequestInit = {}) {
    const headers = new Headers(init.headers)
    if (this.cookie) headers.set('cookie', this.cookie)
    if (!headers.has('cf-connecting-ip')) headers.set('cf-connecting-ip', this.ip)
    const r = await exports.default.fetch(new Request(`https://journal.test${path}`, { redirect: 'manual', ...init, headers }))
    for (const set of r.headers.getSetCookie()) {
      const [, name, value] = set.match(/^([^=]+)=([^;]*)/)!
      if (/max-age=0\b/i.test(set)) this.jar.delete(name!)
      else this.jar.set(name!, value!)
    }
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
  section: '1', language: 'en', title: 'Kinship and labour in Skardu', abstract: 'An abstract about households.', keywords: 'kinship; labour', refs: 'Ref one\nRef two', note: 'Secret cover note', funding: 'Funded by the Hidden Grant.', conflicts: 'None.', ethics: 'Does not apply.', data_access: 'Field notes stay closed.', ai_use: 'None.',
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
/** A small Word file whose details, comment and tracked change carry the name Zubaida Author. */
export const WORD = Buffer.from('UEsDBBQAAAAIAP2Cm13HHBc8CgAAAAgAAAATAAAAW0NvbnRlbnRfVHlwZXNdLnhtbLMJqSxILda3AwBQSwMEFAAAAAgA/YKbXdWKjsV5AAAAqgAAABEAAAB3b3JkL2RvY3VtZW50LnhtbLMpt0rJTy7NTc0rsbMpt0rKT6kE0QUgIjOvWAFIptgqGSoBGYmlJRn5RbZKUaVJiZkpiQqOYD5IJiWxJNVWycjAyEzXwBCIQgwMrMAoSglkThGIKLFzApqtUJJaUaJQXJJYWWyjDxIEkUVgEmgbmC4AkxCH6CO5DgBQSwMEFAAAAAgA/YKbXbR2tflCAAAAWAAAABEAAAB3b3JkL2NvbW1lbnRzLnhtbLMpt0rOz81NzSsptrOBsxXKrTJTbJUMlICMxNKSjPwiW6Wo0qTEzJREBUcwHySTmZdZkpmYUwyUc1TSt7PRRzILAFBLAwQUAAAACAD9gptdnT6Wh18AAACiAAAAEQAAAGRvY1Byb3BzL2NvcmUueG1ss0kusErOL0oNKMovSC0qyUwttrNJSbYqySzJSbXzTi0oUQAzbfThgiDp5KLUxJL8Iruo0qTEzJREBcfSkoz8IrAimJQN0OCcxOIS3/yUzLTM1BSnSgzVmCrAYmjOAQBQSwMEFAAAAAgA/YKbXY5sbsRBAAAAVAAAABAAAABkb2NQcm9wcy9hcHAueG1sswkoyi9ILSrJTC22s3HOzy1IzKu0iypNSsxMSVRwLC3JyC9S8MwrLsksKS1JtdGHqbAJSEwH6rC00YcwgDTCHABQSwECFAMUAAAACAD9gptdxxwXPAoAAAAIAAAAEwAAAAAAAAAAAAAAgAEAAAAAW0NvbnRlbnRfVHlwZXNdLnhtbFBLAQIUAxQAAAAIAP2Cm13Vio7FeQAAAKoAAAARAAAAAAAAAAAAAACAATsAAAB3b3JkL2RvY3VtZW50LnhtbFBLAQIUAxQAAAAIAP2Cm120drX5QgAAAFgAAAARAAAAAAAAAAAAAACAAeMAAAB3b3JkL2NvbW1lbnRzLnhtbFBLAQIUAxQAAAAIAP2Cm12dPpaHXwAAAKIAAAARAAAAAAAAAAAAAACAAVQBAABkb2NQcm9wcy9jb3JlLnhtbFBLAQIUAxQAAAAIAP2Cm12ObG7EQQAAAFQAAAAQAAAAAAAAAAAAAACAAeIBAABkb2NQcm9wcy9hcHAueG1sUEsFBgAAAAAFAAUAPAEAAFECAAAAAA==', 'base64')
