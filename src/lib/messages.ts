import { escape } from './text'

export interface Wording { subject: string; body: string; button: string }
interface Message extends Wording {
  name: string
  group: 'Accounts' | 'Authors' | 'Reviewers' | 'Editors and copyeditors' | 'Readers'
  /** Details this message can mention, besides {name}, {journal} and {acronym}. */
  details: (keyof typeof DETAILS)[]
  /** Details that must stay in the text, because the message is useless without them. */
  needs?: (keyof typeof DETAILS)[]
}

/** What each detail means, and an example for the preview. */
export const DETAILS = {
  name: ['Name of the person who receives the message', 'Amina Example'],
  journal: ['Name of the journal', ''],
  acronym: ['Abbreviation of the journal', ''],
  title: ['Title of the article', 'Household economies and seasonal migration in upland villages'],
  due: ['Date the review is due', '24 January 2027'],
  abstract: ['Abstract of the article', 'This article follows twelve households through one year of seasonal movement, and asks how work, care and debt are shared between those who leave and those who stay.'],
  password_link: ['Link to choose a password, for a reviewer who is new to the site', 'https://journal.pakanthro.org/reset?token=example'],
  decision: ['The decision, for example: revisions requested', 'revisions requested'],
  message: ['Message the editor wrote', 'Both reviewers find the material rich and the argument promising.\n\nPlease explain how the households were chosen, and shorten the review of earlier work.'],
  document: ['What the author should check: the proof or the copyedited version', 'The proof'],
  note: ['Message from the editorial office, which can be empty', 'Is the spelling of the village names in table 2 correct?'],
  answer: ['What the person has done', 'has approved the proof'],
  issue: ['The issue', 'Vol. 1 No. 2 (2026)'],
  amount: ['The fee', 'PKR 15000'],
  result: ['What the office decided about the fee', 'We have received your payment. Thank you.'],
  notice: ['The type of notice: correction, expression of concern or retraction', 'correction'],
  items: ['The news since the last summary, each with its link', 'New submission: Listening to elders\nhttps://journal.pakanthro.org/editor/submissions/12\n\nReview received: Markets after dark\nhttps://journal.pakanthro.org/editor/submissions/9'],
  reference: ['Payment reference the author entered', 'HBL-204518'],
  articles: ['The articles of the issue, each with its authors and link', 'Listening to elders: oral history as method and obligation\nAmina Example, Daniel Sample\nhttps://journal.pakanthro.org/article/12\n\nMarkets after dark\nSana Example\nhttps://journal.pakanthro.org/article/9'],
  stop_link: ['Link that takes the reader off the list', 'https://journal.pakanthro.org/alerts/stop?token=example'],
  paper: ['The document in the publisher’s vault', 'Membership agreement'],
  expiry: ['When the document ends', 'ends on 24 January 2027'],
  recommendation: ['What the guest editor recommends', 'accept'],
} as const

const define = <K extends string>(m: Record<K, Message>) => m
/** The original wording of every message. Text between empty lines is one paragraph; a paragraph disappears when all its details are empty. */
export const MESSAGES = define({
  verify: { group: 'Accounts', name: 'Confirm email address', details: [], subject: 'Confirm your email address', button: 'Confirm my address',
    body: 'Dear {name},\n\nPlease confirm your email address to finish creating your account at {journal}. Your account is not active until you do.\n\nThe link works for two days. If you did not ask for an account, please ignore this message.' },
  welcome: { group: 'Accounts', name: 'Account ready', details: [], subject: 'Welcome to {journal}', button: 'Open your dashboard',
    body: 'Dear {name},\n\nThank you for joining {journal}. Your email address is confirmed and your account is ready.\n\nFrom your dashboard you can submit a manuscript and follow its progress. If you offered to review, we will write to you when a manuscript matches your interests.\n\nIf you did not create this account, please reply to this message.' },
  exists: { group: 'Accounts', name: 'Account already exists', details: [], subject: 'You already have an account', button: 'Sign in',
    body: 'Dear {name},\n\nSomeone tried to create an account at {journal} with this address, but you already have one.\n\nIf you have forgotten your password, choose "Forgot your password?" on the sign-in page. If this was not you, please ignore this message.' },
  password: { group: 'Accounts', name: 'Reset password', details: [], subject: 'Reset your password', button: 'Choose a new password',
    body: 'Dear {name},\n\nYou can now choose a new password for your account at {journal}.\n\nThe link works for two hours. If you did not ask for this, please ignore this message; your password stays the same.' },
  account: { group: 'Accounts', name: 'Account created by an administrator', details: [], subject: 'Your account at {journal}', button: 'Choose a password',
    body: 'Dear {name},\n\nAn account has been created for you at {journal}. Please choose a password to start using it.\n\nThe link works for seven days.' },
  test: { group: 'Accounts', name: 'Test email', details: [], subject: 'Test email from {acronym}', button: 'Open the journal',
    body: 'Dear {name},\n\nThis message shows that the journal website can send email.' },
  received: { group: 'Authors', name: 'Submission received', details: ['title'], subject: 'Submission received: {title}', button: 'Follow your submission',
    body: 'Dear {name},\n\nThank you for submitting "{title}" to {journal}.\n\nAn editor will read it first and then decide whether to send it to reviewers. You can follow its progress on the journal website at any time.' },
  decision: { group: 'Authors', name: 'Decision', details: ['title', 'decision', 'message'], needs: ['decision', 'message'], subject: 'Decision on your submission: {title}', button: "Read the reviewers' comments",
    body: 'Dear {name},\n\nThe editor has made a decision on "{title}": {decision}.\n\n{message}' },
  check: { group: 'Authors', name: 'Check the edits or the proof', details: ['title', 'document', 'note'], needs: ['document', 'note'], subject: 'Please check: {title}', button: 'Open the file',
    body: 'Dear {name},\n\n{document} of your article "{title}" is ready for you to check. Please send your answer on the journal website.\n\n{note}' },
  published: { group: 'Authors', name: 'Article published', details: ['title', 'issue'], subject: 'Published: {title}', button: 'Read your article',
    body: 'Dear {name},\n\nCongratulations. Your article "{title}" is now published in {issue}.\n\nThank you for choosing {journal}.' },
  notice: { group: 'Authors', name: 'Correction or retraction published', details: ['title', 'notice', 'message'], needs: ['notice', 'message'], subject: 'Notice about your article: {title}', button: 'Open the article',
    body: 'Dear {name},\n\nThe journal has published a notice with your article "{title}". Type of notice: {notice}.\n\n{message}\n\nIf you disagree or have questions, please reply to this message.' },
  fee_due: { group: 'Authors', name: 'Publication fee due', details: ['title', 'amount'], needs: ['amount'], subject: 'Publication fee: {title}', button: 'See how to pay',
    body: 'Dear {name},\n\nYour article "{title}" has been accepted. The publication fee is {amount}.\n\nThe submission page has payment instructions, and a form to ask for a waiver.' },
  fee_answer: { group: 'Authors', name: 'Answer about the fee', details: ['title', 'result'], needs: ['result'], subject: 'Publication fee: {title}', button: 'Open your submission',
    body: 'Dear {name},\n\nThis is about the publication fee for "{title}".\n\n{result}' },
  invitation: { group: 'Reviewers', name: 'Invitation to review', details: ['title', 'due', 'abstract', 'password_link'], needs: ['password_link'], subject: 'Invitation to review: {title}', button: 'Accept or decline',
    body: 'Dear {name},\n\n{journal} invites you to review the manuscript "{title}". The review would be due by {due}.\n\nAbstract:\n{abstract}\n\nYou are new to our website, so please first choose a password here:\n{password_link}\n\nPlease tell us soon whether you can review, so that the author does not wait.' },
  review_due: { group: 'Reviewers', name: 'Review due soon', details: ['title', 'due'], subject: 'Review due: {title}', button: 'Open the review',
    body: 'Dear {name},\n\nYour review of "{title}" is due on {due}.\n\nIf you need more time, please reply to this message.' },
  review_unanswered: { group: 'Reviewers', name: 'Invitation not answered', details: ['title', 'due', 'password_link'], needs: ['password_link'], subject: 'Can you review: {title}?', button: 'Accept or decline',
    body: 'Dear {name},\n\nA short time ago {journal} invited you to review the manuscript "{title}". We have not had your answer yet. The review would be due by {due}.\n\nYou are new to our website, so please first choose a password here:\n{password_link}\n\nIf you cannot review it, please decline, so that we can ask someone else.' },
  review_late: { group: 'Reviewers', name: 'Review overdue', details: ['title', 'due'], subject: 'Review overdue: {title}', button: 'Open the review',
    body: 'Dear {name},\n\nYour review of "{title}" was due on {due}, and the author is waiting for a decision.\n\nPlease send it soon. If you need more time or can no longer do it, please reply to this message.' },
  review_cancelled: { group: 'Reviewers', name: 'Review cancelled', details: ['title'], subject: 'Review no longer needed: {title}', button: '',
    body: 'Dear {name},\n\nYour review of "{title}" is no longer needed.\n\nThank you for your help.' },
  review_closed: { group: 'Reviewers', name: 'Decision made before the review', details: ['title'], subject: 'Review no longer needed: {title}', button: '',
    body: 'Dear {name},\n\nThe editor has made a decision on "{title}", so your review is no longer needed.\n\nThank you for your help.' },
  new_submission: { group: 'Editors and copyeditors', name: 'New submission', details: ['title'], subject: 'New submission: {title}', button: 'Open the submission',
    body: 'Dear {name},\n\nA new manuscript was submitted: "{title}".' },
  handling: { group: 'Editors and copyeditors', name: 'Assigned to an editor', details: ['title'], subject: 'You are the editor of: {title}', button: 'Open the submission',
    body: 'Dear {name},\n\nYou have been chosen to handle the submission "{title}". Messages about it now come to you.\n\nIf you have a conflict of interest or cannot take it, please choose another editor on its page.' },
  revision: { group: 'Editors and copyeditors', name: 'Revision received', details: ['title'], subject: 'Revision received: {title}', button: 'Open the submission',
    body: 'Dear {name},\n\nA revised version of "{title}" has arrived.' },
  withdrawn: { group: 'Editors and copyeditors', name: 'Submission withdrawn', details: ['title'], subject: 'Withdrawn: {title}', button: 'Open the submission',
    body: 'Dear {name},\n\nThe author has withdrawn "{title}".' },
  reviewer_answer: { group: 'Editors and copyeditors', name: 'Reviewer accepted or declined', details: ['title', 'answer'], needs: ['answer'], subject: 'Reviewer {answer}: {title}', button: 'Open the submission',
    body: 'Dear {name},\n\nA reviewer has {answer} the invitation for "{title}".' },
  review_received: { group: 'Editors and copyeditors', name: 'Review received', details: ['title'], subject: 'Review received: {title}', button: 'Read the review',
    body: 'Dear {name},\n\nA review of "{title}" has arrived.' },
  author_answer: { group: 'Editors and copyeditors', name: 'Author answered in production', details: ['title', 'answer'], needs: ['answer'], subject: 'Author’s answer: {title}', button: 'Open the article',
    body: 'Dear {name},\n\nThe author {answer} of "{title}".' },
  copyediting: { group: 'Editors and copyeditors', name: 'Assigned to a copyeditor', details: ['title'], subject: 'For copyediting: {title}', button: 'Open the article',
    body: 'Dear {name},\n\nYou have been assigned to prepare "{title}" for publication.' },
  digest: { group: 'Editors and copyeditors', name: 'Daily or weekly summary', details: ['items'], needs: ['items'], subject: 'Your summary from {acronym}', button: 'Open the journal',
    body: 'Dear {name},\n\nThis is what happened at {journal} since your last summary.\n\n{items}\n\nYou can change how often you get this in your profile.' },
  waiver: { group: 'Editors and copyeditors', name: 'Fee waiver requested', details: ['title'], subject: 'Waiver requested: {title}', button: 'Open the submission',
    body: 'Dear {name},\n\nThe author of "{title}" has asked for a fee waiver.' },
  payment: { group: 'Editors and copyeditors', name: 'Payment to check', details: ['title', 'reference'], needs: ['reference'], subject: 'Payment to check: {title}', button: 'Open the submission',
    body: 'Dear {name},\n\nThe author of "{title}" reports a payment with reference {reference}. Please check it against the bank statement.' },
  planned: { group: 'Editors and copyeditors', name: 'Issue planned for a date', details: ['issue', 'due', 'result'], needs: ['result'], subject: 'Your planned issue: {issue}', button: 'Open the issue',
    body: 'Dear {name},\n\nYou planned {issue} for {due}.\n\n{result}' },
  guest: { group: 'Editors and copyeditors', name: 'Guest editor invited', details: ['issue', 'password_link'], needs: ['password_link'], subject: 'You are a guest editor: {issue}', button: 'Open the special issue',
    body: 'Dear {name},\n\nYou are now a guest editor of {issue} in {journal}.\n\nOn the journal website you can read the papers sent for this issue, invite reviewers and recommend decisions. An editor of the journal makes the final decision on each paper. Papers that you wrote yourself are handled by others.\n\nYou are new to our website, so please first choose a password here:\n{password_link}' },
  advice: { group: 'Editors and copyeditors', name: 'Recommendation from a guest editor', details: ['title', 'recommendation'], needs: ['recommendation'], subject: 'Recommendation for: {title}', button: 'Open the submission',
    body: 'Dear {name},\n\nA guest editor has sent a recommendation for "{title}": {recommendation}.\n\nPlease read it with the reviews, and then make the decision.' },
  document_due: { group: 'Editors and copyeditors', name: 'Document to renew', details: ['paper', 'expiry'], needs: ['paper', 'expiry'], subject: 'Document to renew: {paper}', button: 'Open the documents',
    body: 'Dear {name},\n\nThe document "{paper}" {expiry}.\n\nPlease arrange for a new one. An administrator can add it with the button "Renew", and the old one is kept with it.' },
  alert_confirm: { group: 'Readers', name: 'Confirm new issues by email', details: [], subject: 'Please confirm: new issues of {acronym} by email', button: 'Confirm my address',
    body: 'Dear reader,\n\nSomeone, probably you, asked to get an email from {journal} when a new issue is published.\n\nPlease confirm that you want this. If you did not ask for it, do nothing: you will hear no more from us, and the address is deleted after seven days.' },
  alert: { group: 'Readers', name: 'New issue', details: ['issue', 'articles', 'stop_link'], needs: ['stop_link'], subject: 'New issue: {issue}', button: 'Read the issue',
    body: 'Dear reader,\n\nA new issue of {journal} is online: {issue}.\n\n{articles}\n\nYou get this email because you asked for new issues. To stop, open this address:\n{stop_link}' },
})
export type MessageKey = keyof typeof MESSAGES
export const isMessage = (key: string): key is MessageKey => Object.hasOwn(MESSAGES, key)
export const detailsOf = (key: MessageKey): (keyof typeof DETAILS)[] => ['name', ...MESSAGES[key].details, 'journal', 'acronym']
/** Example details for the preview and for test messages. */
export const examples = (key: MessageKey) => Object.fromEntries(detailsOf(key).filter((d) => DETAILS[d][1]).map((d) => [d, d === 'answer' && key === 'reviewer_answer' ? 'accepted' : DETAILS[d][1]]))

export const PLACEHOLDER = /\{(\w+)\}/g
/** Texts people wrote stand apart as quotations, marked as plain mail does it. */
const QUOTED = new Set(['message', 'note', 'abstract'])
const put = (text: string, values: Record<string, string>) => text.replace(PLACEHOLDER, (_, key: string) => values[key] ?? '')
export const subjectOf = (subject: string, values: Record<string, string>) => put(subject, values).replace(/\s+/g, ' ').trim().slice(0, 200)

const FONT = "font-family:Montserrat,'Segoe UI',Helvetica,Arial,sans-serif"
/** Lines that quote someone, lines that are only an address, and ordinary lines. */
const lines = (block: string) => block.split('\n').map((l) => (/^https:\/\/\S+$/.test(l) ? `<a href="${escape(l)}" class="link" style="color:#006c8a;word-break:break-all">${escape(l)}</a>` : escape(l))).join('<br>')
const P = 'margin:0 0 16px'
function paragraphs(text: string) {
  return text.split(/\n{2,}/).map((block) => {
    const at = block.split('\n').findIndex((l) => l.startsWith('>'))
    if (at < 0) return `<p dir="auto" style="${P}">${lines(block)}</p>`
    const rows = block.split('\n')
    const quote = rows.slice(at).map((l) => l.replace(/^> ?/, '')).join('\n').split(/\n{2,}/).map((q, i) => `<p dir="auto" style="margin:${i ? '12px' : '0'} 0 0">${escape(q).replaceAll('\n', '<br>')}</p>`).join('')
    return `${at ? `<p dir="auto" style="margin:0 0 8px">${lines(rows.slice(0, at).join('\n'))}</p>` : ''}<div class="quote" style="margin:0 0 16px;padding:14px 18px;background:#eef9fd;border-left:4px solid #00c3f2">${quote}</div>`
  }).join('')
}

export interface Sender { name?: string; acronym?: string; publisher?: string; address?: string; phone?: string; contact_email?: string; site_url?: string }
/**
 * One message as plain text and as HTML in the Association's style. Mail programs ignore style sheets
 * in many places, so the look is written on each element, in tables, and the style block only adds dark mode.
 */
export function compose(wording: Wording, values: Record<string, string>, sender: Sender, logo = 'cid:logo') {
  const { link = '', ...given } = values
  const all: Record<string, string> = { ...given, journal: sender.name ?? '', acronym: sender.acronym || sender.name || '' }
  const body = wording.body.replace(/\r/g, '').split(/\n{2,}/).filter((block) => {
    const used = [...block.matchAll(PLACEHOLDER)].map((m) => all[m[1]!] ?? '')
    return block.trim() && (!used.length || used.some(Boolean))
  }).map((block) => block.split('\n').map((line) => {
    const only = /^\{(\w+)\}$/.exec(line.trim())?.[1] ?? ''
    return QUOTED.has(only) ? (all[only] ?? '').replace(/\r/g, '').trim().split('\n').map((l) => `> ${l}`.trimEnd()).join('\n') : put(line, all)
  }).join('\n').trim()).join('\n\n')
  const subject = subjectOf(wording.subject, all)
  const button = link && wording.button ? wording.button : ''
  // The publisher's name often opens the postal address already
  const address = (sender.address ?? '').split('\n').map((l) => l.trim()).filter((l) => l && l !== sender.publisher).join(', ')
  const contact = [sender.contact_email, sender.phone].filter(Boolean).join(' · ')
  const text = [body, ...(link ? [`${button || 'Open'}:\n${link}`] : []), ['--', sender.name, sender.publisher, address, contact, sender.site_url].filter(Boolean).join('\n')].join('\n\n')
  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>${escape(subject)}</title>
<style>@media (prefers-color-scheme: dark) { .page { background: #000 !important } .card { background: #101517 !important; color: #f1f5f6 !important } .quote { background: #06303b !important } .link { color: #5fd9f8 !important } .soft { color: #a9b4b8 !important } } @media (max-width: 480px) { .pad { padding-left: 20px !important; padding-right: 20px !important } }</style></head>
<body class="page" style="margin:0;padding:0;background:#eef2f4"><table role="presentation" class="page" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#eef2f4"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px">
<tr><td bgcolor="#000000" style="background:#000;border-bottom:5px solid #00c3f2;border-radius:12px 12px 0 0;padding:10px 12px"><img src="${escape(logo)}" width="260" alt="${escape(sender.publisher ?? '')}" style="display:block;width:260px;max-width:100%;height:auto;border:0;color:#fff;${FONT};font-size:18px;font-weight:700"></td></tr>
<tr><td class="card pad" bgcolor="#ffffff" style="background:#fff;padding:32px 36px 20px;color:#0d0f10;${FONT};font-size:16px;line-height:1.6">
<p class="link" style="margin:0 0 20px;font-size:13px;font-weight:700;color:#006c8a">${escape(sender.name ?? '')}</p>
${paragraphs(body)}${button ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px"><tr><td bgcolor="#00c3f2" style="background:#00c3f2;border-radius:8px"><a href="${escape(link)}" style="display:inline-block;padding:13px 24px;color:#000;${FONT};font-size:16px;font-weight:700;text-decoration:none">${escape(button)}</a></td></tr></table><p class="soft" style="margin:0 0 16px;font-size:13px;color:#545b5e">If the button does not work, open this address:<br><a href="${escape(link)}" class="link" style="color:#006c8a;word-break:break-all">${escape(link)}</a></p>` : ''}</td></tr>
<tr><td class="pad" bgcolor="#000000" style="background:#000;border-radius:0 0 12px 12px;padding:20px 36px;color:#dfe5e7;${FONT};font-size:13px;line-height:1.6"><strong style="color:#fff">${escape(sender.publisher ?? '')}</strong>${address ? `<br>${escape(address)}` : ''}${sender.contact_email || sender.phone ? `<br>${[sender.contact_email ? `<a href="mailto:${escape(sender.contact_email)}" style="color:#5fd9f8">${escape(sender.contact_email)}</a>` : '', escape(sender.phone ?? '')].filter(Boolean).join(' &middot; ')}` : ''}${sender.site_url ? `<br><a href="${escape(sender.site_url)}" style="color:#5fd9f8">${escape(sender.site_url.replace(/^https?:\/\//, ''))}</a>` : ''}</td></tr>
</table></td></tr></table></body></html>`
  return { subject, text, html }
}
