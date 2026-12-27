import { env } from 'cloudflare:workers'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { backup, checkBackup } from '../src/lib/backup'
import { admin, Client, manuscript, PDF, person, prepare } from './helpers'

const GMAIL = 'https://www.googleapis.com/auth/gmail.send'
const DRIVE = 'https://www.googleapis.com/auth/drive.file'

describe('backup', () => {
  let chief: Client
  let scope = GMAIL
  let account = 'journal@pakanthro.org'
  let refuse: Response | null = null
  let made = 0
  let binned = false
  const copies = new Map<string, { name: string; parent: string; body: string }>()
  const file = () => env.DB.prepare('SELECT * FROM files ORDER BY id DESC LIMIT 1').first<{ id: number; r2_key: string; backup_id: string }>()
  const problem = () => env.DB.prepare('SELECT backup_error FROM mailbox').first('backup_error')
  const due = () => env.DB.prepare("UPDATE files SET backup_at = '' WHERE backup_id = ''").run()
  const connect = async (path: string) => {
    const to = new URL((await chief.fetch(path)).headers.get('location')!)
    return { scope: to.searchParams.get('scope')!, back: `/editor/settings/mail/return?code=abc&state=${to.searchParams.get('state')}` }
  }
  beforeAll(async () => { await prepare(); chief = await admin() })
  beforeEach(() => {
    refuse = null
    vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
      const url = new URL(String(input))
      if (url.host === 'oauth2.googleapis.com') return Response.json({ access_token: 'access', refresh_token: 'refresh-me', scope, id_token: `x.${Buffer.from(JSON.stringify({ email: account })).toString('base64url')}.x` })
      if (url.host === 'gmail.googleapis.com') return Response.json({ id: '1' })
      if (refuse) return refuse.clone()
      if (url.pathname === '/upload/drive/v3/files' && init.method === 'POST') {
        const { name, parents } = JSON.parse(init.body as string)
        return new Response(null, { headers: { location: `https://www.googleapis.com/put?name=${encodeURIComponent(name)}&parent=${parents[0]}` } })
      }
      if (url.pathname === '/put') {
        const body = await new Response(init.body).text()
        const id = `copy-${++made}`
        copies.set(id, { name: url.searchParams.get('name')!, parent: url.searchParams.get('parent')!, body })
        return Response.json({ id, size: String(body.length) })
      }
      if (url.pathname === '/drive/v3/files' && init.method === 'POST') return Response.json({ id: `folder-${++made}` })
      if (url.pathname === '/drive/v3/files') return Response.json({ files: [...copies.keys()].map((id) => ({ id })) })
      if (url.searchParams.get('fields') === 'trashed') return Response.json({ trashed: binned })
      const copy = copies.get(url.pathname.split('/').pop()!)
      return copy ? new Response(copy.body) : Response.json({ error: { message: 'File not found' } }, { status: 404 })
    })
  })
  afterEach(() => { vi.unstubAllGlobals() })

  it('asks for Drive only when an administrator turns the backup on', async () => {
    const mail = await connect('/editor/settings/mail/connect')
    expect(mail.scope).not.toContain('drive')
    await chief.get(mail.back, 302)
    const on = await connect('/editor/settings/backup/connect')
    expect(on.scope).toContain(DRIVE)
    // Permission left unticked
    await chief.get(on.back, 400)
    expect(await env.DB.prepare('SELECT backup FROM mailbox').first('backup')).toBe(0)
    scope = `${GMAIL} ${DRIVE}`
    await chief.get(on.back, 302)
    expect(await chief.get('/editor/settings')).toContain('0 of 0 files are copied')
    expect(await env.DB.prepare("SELECT body FROM pages WHERE slug = 'privacy'").first('body')).toContain('stores backup copies')
    // Connecting again keeps the backup
    expect((await connect('/editor/settings/mail/connect')).scope).toContain(DRIVE)
  })
  it('copies each file once', async () => {
    const author = await person(chief, 'author@example.org')
    await author.post('/submit', manuscript())
    await Promise.all([backup(env), backup(env)])
    await vi.waitFor(async () => expect((await file())!.backup_id).not.toBe(''))
    await backup(env)
    expect(copies.size).toBe(1)
    const [copy] = copies.values()
    expect(copy).toMatchObject({ body: PDF, parent: await env.DB.prepare('SELECT backup_folder FROM mailbox').first('backup_folder') })
    expect(copy!.name).toMatch(/^submission-\d+ round-1 manuscript \d+ Sana Author draft\.pdf$/)
  })
  it('puts a lost file back when someone opens it', async () => {
    const f = (await file())!
    await env.FILES.delete(f.r2_key)
    expect(await chief.get(`/files/${f.id}`)).toBe(PDF)
    expect(await env.FILES.get(f.r2_key)).toBe(PDF)
  })
  it('refuses a copy of the wrong size', async () => {
    const f = (await file())!
    const good = copies.get(f.backup_id)!
    copies.set(f.backup_id, { ...good, body: 'cut' })
    await env.FILES.delete(f.r2_key)
    await chief.get(`/files/${f.id}`, 404)
    expect(await problem()).toContain('wrong size')
    copies.set(f.backup_id, good)
    expect(await chief.get(`/files/${f.id}`)).toBe(PDF)
  })
  it('makes a deleted copy again, but trusts recent ones', async () => {
    copies.clear()
    await checkBackup(env)
    expect((await file())!.backup_id).not.toBe('')
    await env.DB.prepare("UPDATE files SET backup_at = '2020'").run()
    await checkBackup(env)
    expect((await file())!.backup_id).toBe('')
    await backup(env)
    expect(copies.size).toBe(1)
    expect(await problem()).toBe('')
  })
  it('makes a new folder when the old one is in the bin', async () => {
    const before = await env.DB.prepare('SELECT backup_folder FROM mailbox').first('backup_folder')
    await env.DB.prepare("UPDATE files SET backup_at = '2020'").run()
    binned = true
    await checkBackup(env)
    binned = false
    await backup(env)
    expect((await file())!.backup_id).not.toBe('')
    expect(await env.DB.prepare('SELECT backup_folder FROM mailbox').first('backup_folder')).not.toBe(before)
  })
  it('forgets no copy when Google does not answer, and says what is wrong', async () => {
    await env.DB.prepare("UPDATE files SET backup_at = '2020'").run()
    refuse = Response.json({ error: { message: 'x', errors: [{ reason: 'accessNotConfigured' }] } }, { status: 403 })
    await checkBackup(env)
    expect((await file())!.backup_id).not.toBe('')
    expect(await chief.get('/editor')).toContain('The Google Drive API is off')
  })
  it('starts again in the Drive of another mailbox', async () => {
    const before = await env.DB.prepare('SELECT backup_folder FROM mailbox').first('backup_folder')
    account = 'office@pakanthro.org'
    await chief.get((await connect('/editor/settings/mail/connect')).back, 302)
    await due()
    await vi.waitFor(async () => { await backup(env); expect((await file())!.backup_id).not.toBe('') })
    expect(await env.DB.prepare('SELECT backup_folder FROM mailbox').first('backup_folder')).not.toBe(before)
  })
  it('is only for administrators, and can be turned off', async () => {
    const editor = await person(chief, 'ed@example.org', { is_editor: '1' })
    await editor.get('/editor/settings/backup/connect', 403)
    await editor.post('/editor/settings/backup/stop', {}, 403)
    await chief.post('/editor/settings/backup/stop')
    await due()
    await env.DB.prepare("UPDATE files SET backup_id = ''").run()
    await backup(env)
    expect((await file())!.backup_id).toBe('')
    expect(await chief.get('/editor/settings')).toContain('Turn on backup')
  })
})
