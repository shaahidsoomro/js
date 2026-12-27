import type { Context } from 'hono'

export interface Env {
  DB: D1Database
  FILES: R2Bucket
  EMAIL?: SendEmail
  AUTH_LIMIT: RateLimit
  MAIL_FROM: string
  SETUP_TOKEN?: string
}

export interface User {
  id: number; email: string; given_name: string; family_name: string; affiliation: string; country: string
  orcid: string; interests: string; is_admin: number; is_editor: number; is_reviewer: number
  verified_at: string | null; disabled: number
}

export type Settings = Record<string, string>
export type App = { Bindings: Env; Variables: { user: User | null; settings: Settings; pages: { slug: string; title: string }[] } }
export type C = Context<App>

export type Status = 'submitted' | 'in_review' | 'revisions' | 'accepted' | 'scheduled' | 'published' | 'declined' | 'withdrawn'

export interface Submission {
  id: number; submitter_id: number; section_id: number; issue_id: number | null; title: string; abstract: string
  keywords: string; refs: string; note: string; declarations: string; status: Status; round: number; pages: string; doi: string
  submitted_at: string; published_at: string | null; updated_at: string
}
export interface Author { id: number; submission_id: number; given_name: string; family_name: string; email: string; affiliation: string; country: string; orcid: string }
export interface Issue { id: number; volume: number; number: number; year: number; title: string; description: string; published_at: string | null }
export interface FileRow { id: number; submission_id: number; kind: 'manuscript' | 'review' | 'galley'; round: number; r2_key: string; name: string; mime: string; size: number; created_at: string }
export interface Review {
  id: number; submission_id: number; reviewer_id: number; round: number; status: 'invited' | 'accepted' | 'declined' | 'completed' | 'cancelled'
  due_at: string; recommendation: string | null; comments_author: string; comments_editor: string; file_id: number | null; completed_at: string | null
}

/** A published article with what lists and citations need. */
export interface Article extends Submission { section: string; issue: Issue; authors: Author[]; galley: number; views: number; downloads: number }

/** A problem the person can fix. Shown to them as written. */
export class UserError extends Error {
  constructor(message: string, readonly status: 400 | 403 | 404 | 409 | 413 | 429 = 400) { super(message) }
}
