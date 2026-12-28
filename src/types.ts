import type { Front } from './lib/front'
import type { Context } from 'hono'

export interface Env {
  DB: D1Database
  /** The practice journal. It shares nothing with the real one. */
  PRACTICE?: D1Database
  VERSION?: { id: string; tag: string; timestamp: string }
  FILES: KVNamespace
  AUTH_LIMIT: RateLimit
  MAIL_FROM: string
  GOOGLE_CLIENT_ID?: string
  GOOGLE_CLIENT_SECRET?: string
  /** Another client, open to everyone, for the button "Sign in with Google". */
  GOOGLE_SIGNIN_CLIENT_ID?: string
  GOOGLE_SIGNIN_CLIENT_SECRET?: string
  TURNSTILE_SITE_KEY?: string
  TURNSTILE_SECRET?: string
  SETUP_TOKEN?: string
  CROSSREF_USER?: string
  CROSSREF_PASSWORD?: string
  /** From ORCID membership. */
  ORCID_CLIENT_ID?: string
  ORCID_CLIENT_SECRET?: string
}

export interface User {
  id: number; email: string; given_name: string; family_name: string; affiliation: string; country: string
  orcid: string; interests: string; /** People and institutions this person should not review. */ conflicts: string; is_admin: number; is_editor: number; is_reviewer: number; is_copyeditor: number; /** Sees the publisher's numbers and documents, and no names. */ is_publisher: number
  /** How the office made sure who this is. See lib/scan.ts. */ identity_how: string; identity_note: string; identity_at: string | null
  verified_at: string | null; disabled: number; totp_secret: string; totp_on: number; totp_step: number; /** Wrong codes since the last right one. */ code_fails: number; code_locked_until: string
  /** Shows every screen of the editorial office, not only the everyday ones. */ advanced: number; digest: '' | 'daily' | 'weekly'
}

export type Settings = Record<string, string>
export interface PageLink { slug: string; title: string; title_ur: string }
export type App = { Bindings: Env; Variables: { user: User | null; settings: Settings; pages: PageLink[]; /** For public pages, see lib/front.ts. */ front?: Front; /** The answer is an email to show in a frame. */ email?: boolean; /** What to write in the activity log, instead of the usual words. */ audit?: string; /** The page holds the check for people. */ human?: boolean; /** Set in the practice journal, where env.DB is the practice database: who the visitor plays, and the real environment. */ practice?: { role: string; real: Env } } }
export type C = Context<App>

export type Status = 'submitted' | 'in_review' | 'revisions' | 'accepted' | 'scheduled' | 'published' | 'declined' | 'withdrawn'

/** Where an accepted article is in production. Empty before acceptance. */
export type Stage = '' | 'copyediting' | 'copyedit_author' | 'typesetting' | 'proof_author' | 'ready'

export interface Submission {
  id: number; submitter_id: number; section_id: number; issue_id: number | null; title: string; abstract: string
  keywords: string; refs: string; note: string; declarations: string; funding: string; conflicts: string; ethics: string; data_access: string; ai_use: string; status: Status; round: number; pages: string; doi: string
  stage: Stage; staff_id: number | null; /** See HANDLER: this person may no longer be able to handle it. */ editor_id: number | null; /** The special issue it was sent for. */ special_id: number | null; language: 'en' | 'ur'; title_alt: string; abstract_alt: string
  /** Who knows whom during review. See lib/review.ts. */ review_type: 'double' | 'single' | 'open'
  submitted_at: string; published_at: string | null; updated_at: string
}
export interface Author { id: number; submission_id: number; given_name: string; family_name: string; email: string; affiliation: string; country: string; orcid: string; /** Number of the affiliation in the Research Organization Registry. */ ror: string }
export interface Issue { id: number; volume: number; number: number; year: number; title: string; description: string; title_ur?: string; description_ur?: string; published_at: string | null; /** Where someone stopped in the steps for publishing it. */ step?: number
  cover_key?: string; cover_alt?: string; cover_size?: number; cover_copy?: string
  /** The date it is planned for, who asked for it, and why it did not work. */ publish_at?: string | null; publish_by?: number | null; publish_error?: string
  /** The last day on which authors can send papers for this special issue. */ call_until?: string; /** See lib/alerts.ts. */ alert_next?: number | null }
export interface FileRow { id: number; submission_id: number; kind: 'manuscript' | 'review' | 'copyedit' | 'galley' | 'receipt'; round: number; r2_key: string; name: string; mime: string; size: number; created_at: string; backup_id: string; backup_at: string }
export interface Review {
  id: number; submission_id: number; reviewer_id: number; round: number; status: 'invited' | 'accepted' | 'declined' | 'completed' | 'cancelled'
  due_at: string; recommendation: string | null; comments_author: string; comments_editor: string; file_id: number | null; completed_at: string | null
  /** JSON, see lib/review.ts. */ answers: string; decline_reason: string; orcid_code: string
}

/** A published article with what lists and citations need. */
export interface Article extends Submission { section: string; section_ur: string; issue: Issue; authors: Author[]; galley: number; views: number; downloads: number; /** The most serious notice. */ notice: NoticeKind | null }

/** What a similarity service said about the manuscript of one round. */
export interface Similarity { round: number; percent: number; service: string; note: string; checked_at: string }

export type GuestEditor = Pick<User, 'id' | 'email' | 'given_name' | 'family_name' | 'affiliation'> & { issue_id: number }
export interface Advice { id: number; submission_id: number; round: number; user_id: number; decision: 'accept' | 'revisions' | 'decline'; message: string; note: string; created_at: string }

export type NoticeKind = 'correction' | 'concern' | 'retraction'
export interface Notice { id: number; submission_id: number; kind: NoticeKind; body: string; created_at: string }

/** A problem the person can fix. Shown to them as written. */
export class UserError extends Error {
  constructor(message: string, readonly status: 400 | 403 | 404 | 409 | 413 | 429 | 503 = 400) { super(message) }
}
