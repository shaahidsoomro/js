// What the journal knows about its reviewers: work in hand, how they answer, and possible conflicts with a paper.
import type { Author, Submission, User } from '../types'
import { all, now } from './db'
import { freeMail } from './scan'

export interface Known extends User {
  active: number; done: number; declined: number; silent: number; on_time: number; days: number | null; last: string | null
  /** Said before that they have a conflict with this paper. */ refused: number
  /** What became of an earlier invitation in this round. */ before: string | null
  /** Has written with one of its authors for this journal. */ together: number
}
/** Papers of the person who looks are left out, or the numbers would tell them who reviewed those. */
const NOT_OWN = "s.submitter_id <> ?1 AND NOT EXISTS (SELECT 1 FROM authors x WHERE x.submission_id = s.id AND x.email = ?2)"
const NUMBERS = `COALESCE(n.active, 0) AS active, COALESCE(n.done, 0) AS done, COALESCE(n.declined, 0) AS declined, COALESCE(n.silent, 0) AS silent, COALESCE(n.on_time, 0) AS on_time, n.days, n.last`
const TALLY = `LEFT JOIN (SELECT r.reviewer_id, SUM(r.status = 'accepted' OR (r.status = 'invited' AND r.due_at >= ?3)) AS active, SUM(r.status = 'completed') AS done, SUM(r.status = 'declined') AS declined,
    SUM(r.status = 'invited' AND r.due_at < ?3) AS silent, SUM(r.status = 'completed' AND r.completed_at <= r.due_at) AS on_time,
    AVG(CASE WHEN r.status = 'completed' THEN julianday(r.completed_at) - julianday(r.invited_at) END) AS days, MAX(r.invited_at) AS last
  FROM reviews r JOIN submissions s ON s.id = r.submission_id WHERE ${NOT_OWN} GROUP BY r.reviewer_id) n ON n.reviewer_id = u.id`

export const allReviewers = (db: D1Database, viewer: User, q: string) => all<Known>(db, `SELECT u.*, ${NUMBERS}, 0 AS refused, 0 AS together, NULL AS before FROM users u ${TALLY}
  WHERE u.is_reviewer = 1 AND u.disabled = 0 AND (?4 = '' OR instr(lower(u.given_name || ' ' || u.family_name || ' ' || u.email || ' ' || u.affiliation || ' ' || u.interests), lower(?4))) ORDER BY u.family_name, u.given_name LIMIT 500`, viewer.id, viewer.email, now(), q)

const PAPER = `EXISTS (SELECT 1 FROM reviews r WHERE r.submission_id = ?4 AND r.reviewer_id = u.id AND r.decline_reason = 'conflict') AS refused,
  (SELECT r.status FROM reviews r WHERE r.submission_id = ?4 AND r.reviewer_id = u.id AND r.round = (SELECT round FROM submissions WHERE id = ?4)) AS before,
  EXISTS (SELECT 1 FROM authors a JOIN authors b ON b.submission_id = a.submission_id JOIN authors p ON p.email = b.email AND p.submission_id = ?4 WHERE a.email = u.email AND a.submission_id <> ?4) AS together`
/** People who may review this submission and are not asked in this round. Someone who declined, or whose review was cancelled, can be asked again. */
export const reviewersFor = (db: D1Database, viewer: User, s: Submission) => all<Known>(db, `SELECT u.*, ${NUMBERS}, ${PAPER} FROM users u ${TALLY} WHERE u.is_reviewer = 1 AND u.disabled = 0 AND u.id <> ?5
  AND NOT EXISTS (SELECT 1 FROM authors a WHERE a.submission_id = ?4 AND a.email = u.email) AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r.submission_id = ?4 AND r.reviewer_id = u.id AND r.round = ?6 AND r.status NOT IN ('declined', 'cancelled'))
  AND NOT EXISTS (SELECT 1 FROM guest_editors g WHERE g.issue_id = ?7 AND g.user_id = u.id) ORDER BY u.family_name LIMIT 500`, viewer.id, viewer.email, now(), s.id, s.submitter_id, s.round, s.special_id)
export const knownFor = async (db: D1Database, viewer: User, s: Submission, user: number) => (await all<Known>(db, `SELECT u.*, ${NUMBERS}, ${PAPER} FROM users u ${TALLY} WHERE u.id = ?5`, viewer.id, viewer.email, now(), s.id, user))[0]!

const plain = (v: string) => v.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
/** "Department of History, Example University" and "Example University" are one place. */
const places = (v: string) => v.split(/[,;\n]/).map(plain).filter((x) => x.length > 5 && !/^(department|dept|faculty|school|institute|centre|center|division) of /.test(x) && !/^(pakistan|islamabad|karachi|lahore|peshawar|quetta|hyderabad|rawalpindi|united kingdom|united states)$/.test(x))
/** The institution in an email address: its last parts, without free services and addresses for examples. */
const workplace = (email: string) => { const host = email.split('@')[1] ?? ''; return freeMail(email) || /(^|\.)example\.(com|org|net)$|\.(invalid|test)$/.test(host) ? '' : host.split('.').slice(/\.(edu|ac|com|org|gov|net)\.[a-z]{2}$/.test(host) ? -3 : -2).join('.') }
/** Reasons why this person may not be independent. They are hints for the editor, who decides. */
export function conflictsOf(r: Known, authors: Author[]) {
  const stated = plain(r.conflicts)
  const mine = places(r.affiliation)
  return [
    ...(r.is_editor || r.is_admin ? ['works in the editorial office, so can see who wrote this'] : []),
    ...(r.refused ? ['declined this paper because of a conflict'] : []), ...(r.together ? ['has written with an author'] : []),
    ...(authors.some((a) => a.email !== r.email && workplace(a.email) && workplace(a.email) === workplace(r.email)) ? ['email address at the same institution as an author'] : []),
    ...(authors.some((a) => places(a.affiliation).some((p) => mine.includes(p))) ? ['same institution as an author'] : []),
    ...(stated && authors.some((a) => stated.includes(plain(`${a.given_name} ${a.family_name}`)) || places(a.affiliation).some((p) => stated.includes(p))) ? ['named an author or institution as a conflict'] : []),
  ]
}
const SMALL = new Set(['and', 'the', 'for', 'with', 'from', 'study', 'studies', 'social', 'research'])
const words = (v: string) => new Set(plain(v).split(' ').filter((w) => w.length > 2 && !SMALL.has(w)))
/** How many words of the paper's title and keywords are among the person's interests. */
export const matching = (r: User, s: Pick<Submission, 'title' | 'keywords'>) => { const mine = words(r.interests); return [...words(`${s.title} ${s.keywords}`)].filter((w) => mine.has(w)).length }

/** Answered: said yes or no. Invitations that are still running, or were taken back, count for neither. */
export function rates(r: Known) {
  const running = r.active + r.done
  const answered = running + r.declined
  return { asked: answered + r.silent, answers: answered + r.silent ? Math.round((answered / (answered + r.silent)) * 100) : null, accepts: answered ? Math.round((running / answered) * 100) : null, onTime: r.done ? Math.round((r.on_time / r.done) * 100) : null, days: r.days === null ? null : Math.round(r.days) }
}
export const percent = (n: number | null) => (n === null ? '–' : `${n}%`)
