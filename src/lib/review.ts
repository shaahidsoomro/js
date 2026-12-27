// What reviewers are asked, and who knows whom while they work.
import { type Submission, UserError } from '../types'
import { all } from './db'
import { type readForm, text } from './form'

export type ReviewType = Submission['review_type']
export const REVIEW_TYPES: Record<ReviewType, string> = { double: 'Double-anonymous', single: 'Single-anonymous', open: 'Open' }
/** What each type means, in words that everyone sees. */
export const REVIEW_MEANS: Record<ReviewType, string> = {
  double: 'Double-anonymous: neither the authors nor the reviewers learn who the others are.',
  single: 'Single-anonymous: reviewers see who the authors are. Authors do not learn who the reviewers are.',
  open: 'Open: reviewers see who the authors are, and the authors see the reviewers’ names with their comments after the decision.',
}
export const isReviewType = (v: unknown): v is ReviewType => typeof v === 'string' && Object.hasOwn(REVIEW_TYPES, v)
/** The same for letters, which are in English only. */
export const inLetters = (type: ReviewType) => ({
  review_type: { double: 'double-anonymized', single: 'single-anonymized', open: 'open' }[type],
  review_policy: {
    double: 'a double-anonymized peer review policy. Both author and reviewer identities remain strictly confidential throughout the evaluation process.',
    single: 'a single-anonymized peer review policy for this manuscript. You will see who the authors are, and they will not learn who you are.',
    open: 'an open peer review policy for this manuscript. You will see who the authors are, and they will see your name with your review after the decision.',
  }[type],
})

export const DECLINE_REASONS: Record<string, string> = { conflict: 'I have a conflict of interest', busy: 'I have no time now', subject: 'It is outside my subject', other: 'Another reason' }

// ---------- The journal's own questions ----------
export interface Question { id: number; section_id: number | null; position: number; label: string; hint: string; kind: 'text' | 'scale' | 'yesno' | 'choice'; choices: string; required: number; for_author: number }
export interface Answer { q: string; a: string; author: boolean }
export const KINDS: Record<Question['kind'], string> = { scale: 'A mark from 1 (poor) to 5 (excellent)', yesno: 'Yes or no', choice: 'One of your own answers', text: 'Text' }
export const questionsFor = (db: D1Database, section: number) => all<Question>(db, 'SELECT * FROM review_questions WHERE section_id IS NULL OR section_id = ? ORDER BY position, id', section)
export const optionsOf = (q: Question) => (q.kind === 'scale' ? ['1', '2', '3', '4', '5'] : q.kind === 'yesno' ? ['Yes', 'No'] : q.choices.split('\n').filter(Boolean))
export function readAnswers(f: Awaited<ReturnType<typeof readForm>>, questions: Question[]) {
  return questions.flatMap((q): Answer[] => {
    const a = text(f, `q${q.id}`, q.label, { max: 5000, optional: !q.required })
    if (a && q.kind !== 'text' && !optionsOf(q).includes(a)) throw new UserError('Please choose one of the answers offered.')
    return a ? [{ q: q.label, a: q.kind === 'scale' ? `${a} / 5` : a, author: !!q.for_author }] : []
  })
}
export const answersOf = (r: { answers: string }): Answer[] => (r.answers ? JSON.parse(r.answers) : [])
/** Everything in one review that its author may read, as plain text. */
export const forAuthor = (r: { answers: string; comments_author: string }) => [...answersOf(r).filter((x) => x.author).map((x) => `${x.q}\n${x.a}`), r.comments_author].filter(Boolean).join('\n\n')
