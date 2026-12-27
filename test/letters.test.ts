import { env } from 'cloudflare:workers'
import { beforeAll, describe, expect, it } from 'vitest'
import { compose, isMessage, MESSAGES } from '../src/lib/messages'
import { admin, Client, idIn, manuscript, pdf, person, prepare } from './helpers'

const REVIEW = { recommendation: 'major', comments_author: 'Say more about the households.', comments_editor: 'Between us: weak.' }

describe('letters to authors and reviewers', () => {
  let chief: Client, author: Client, reviewer: Client, reviewerId: number
  const sender = { name: 'JIHSS journal', acronym: 'JIHSS', publisher: 'Association', contact_email: 'office@example.org' }
  /** The last email to someone, as it would arrive. */
  const last = async (to: string) => {
    const m = (await env.DB.prepare('SELECT template, body FROM outbox WHERE recipient = ? ORDER BY id DESC LIMIT 1').bind(to).first<{ template: string; body: string }>())!
    if (!isMessage(m.template)) throw new Error(m.template)
    return { key: m.template, ...compose(MESSAGES[m.template], JSON.parse(m.body), sender) }
  }
  const submit = async (title: string) => idIn(await author.post('/submit', manuscript({ title })))
  const review = async (paper: number) => {
    await chief.post(`/editor/submissions/${paper}/invite`, { reviewer: String(reviewerId), days: '21' })
    return (await env.DB.prepare('SELECT MAX(id) AS id FROM reviews').first<number>('id'))!
  }
  beforeAll(async () => {
    await prepare(); chief = await admin()
    author = await person(chief, 'author@example.org')
    reviewer = await person(chief, 'reviewer@example.org', { is_reviewer: '1' })
    reviewerId = (await env.DB.prepare("SELECT id FROM users WHERE email = 'reviewer@example.org'").first<number>('id'))!
  })

  it('takes a paper from its arrival to acceptance', async () => {
    const paper = await submit('Paper one')
    let m = await last('author@example.org')
    expect(m.subject).toBe(`Submission Acknowledgment: Paper one (ID: ${paper})`)
    expect(m.text).toContain('with this email address: author@example.org')
    const r = await review(paper)
    m = await last('reviewer@example.org')
    expect(m.key).toBe('invitation')
    expect(m.text).toMatch(/portal by \d+ \w+ \d{4} to indicate/)
    expect(m.text).toMatch(/Sincerely,\n\nAda Admin\nHandling Editor/)
    expect(m.text).not.toMatch(/author@|Sana/)
    await reviewer.post(`/reviews/${r}/reply`, { reply: 'accept' })
    await reviewer.post(`/reviews/${r}/complete`, REVIEW)
    expect((await last('reviewer@example.org')).key).toBe('review_thanks')

    const decide = `/editor/submissions/${paper}/decide`
    await chief.post(decide, { decision: 'revisions', message: 'Please.', due_on: '2020-01-01' }, 400)
    await chief.post(decide, { decision: 'revisions', message: 'Please.', due_on: '2099-02-31' }, 400)
    await chief.post(`${decide}/preview`, { decision: '', message: '' }, 400)
    expect(await chief.post(`${decide}/preview`, { decision: 'decline', message: 'No' }, 200)).toContain('completed the double-anonymized peer review')
    await chief.post(decide, { decision: 'revisions', message: 'Please shorten it.', due_on: '2099-03-01' })
    m = await last('author@example.org')
    expect(m.key).toBe('revisions')
    for (const part of ['> Please shorten it.', '> Reviewer 1:\n> Say more about the households.', 'by 1 March 2099']) expect(m.text).toContain(part)
    expect(m.text).not.toMatch(/Between us|reviewer@/)
    expect(await author.get(`/submissions/${paper}`)).toContain('Please send it by 1 March 2099')

    await author.post(`/submissions/${paper}/revision`, { note: 'Done', file: pdf('second.pdf') })
    expect((await last('author@example.org')).key).toBe('revision_received')
    await chief.post(decide, { decision: 'accept', message: 'Welcome.' })
    m = await last('author@example.org')
    expect(m.key).toBe('accepted')
    // Comments of an earlier round are not sent again
    expect(m.text).not.toContain('Say more about')
  })
  it('writes differently to someone whose paper was not reviewed', async () => {
    const paper = await submit('Paper two')
    await chief.post(`/editor/submissions/${paper}/decide`, { decision: 'decline', message: 'Outside the scope.' })
    const m = await last('author@example.org')
    expect(m.subject).toBe(`Editorial Decision on Initial Screening: Paper two (ID: ${paper})`)
    expect(m.text).toContain('> Outside the scope.')
    expect(m.text).not.toContain('completed the double-anonymized')
  })
  it('no longer repeats the email in the letters editors start from', async () => {
    const { results } = await env.DB.prepare('SELECT name, body FROM letters').all<{ name: string; body: string }>()
    expect(results).toHaveLength(6)
    for (const l of results) expect(l.body, l.name).not.toMatch(/\[\[date\]\]|pleased to accept|sorry to tell|I have (read|not sent)/)
  })
})
