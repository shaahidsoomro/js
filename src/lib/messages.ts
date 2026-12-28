import { emailLogoSize } from './logos'
import { escape } from './text'

export interface Wording { subject: string; body: string; button: string }
interface Message extends Wording {
  name: string
  group: 'Accounts' | 'Authors' | 'Reviewers' | 'Editors and copyeditors' | 'Integrity' | 'Readers'
  /** Details this message can mention, besides those that every message can (see detailsOf). */
  details: (keyof typeof DETAILS)[]
  /** Details that must stay in the text, because the message is useless without them. */
  needs?: (keyof typeof DETAILS)[]
}

/** What each detail means, and an example for the preview. */
export const DETAILS = {
  name: ['Name of the person who receives the message', 'Amina Example'],
  journal: ['Name of the journal', ''],
  acronym: ['Abbreviation of the journal', ''],
  publisher: ['Name of the publisher', ''],
  registration: ['Registration of the publisher, from its details', ''],
  contact: ['Contact email of the journal', ''],
  review_type: ['The kind of peer review of this paper: double-anonymized, single-anonymized or open', 'double-anonymized'],
  review_policy: ['What this kind of review means for the reviewer', 'a double-anonymized peer review policy. Both author and reviewer identities remain strictly confidential throughout the evaluation process.'],
  link: ['On a line of its own: where the button stands. Without it, the button comes last', ''],
  id: ['Number of the submission', '128'],
  email: ['Address the person signs in with', 'amina@example.org'],
  sender: ['Name of the editor who sends it', 'Bilal Example'],
  role: ['Whether the sender is the handling editor or a guest editor', 'Handling Editor'],
  respond_by: ['Date by which a reviewer should accept or decline', '10 January 2027'],
  revise_by: ['Date by which the revision is due', '23 February 2027'],
  reviews: ['The reviewers’ comments for the author, without names. Empty if there are none', 'Reviewer 1:\nThe fieldwork is rich, and the argument is clear. Please say more about how the households were chosen.\n\nReviewer 2:\nThe review of earlier work could be shorter.'],
  title: ['Title of the article', 'Household economies and seasonal migration in upland villages'],
  due: ['Date the review is due', '24 January 2027'],
  abstract: ['Abstract of the article', 'This article follows twelve households through one year of seasonal movement, and asks how work, care and debt are shared between those who leave and those who stay.'],
  password_link: ['Link to choose a password, for a reviewer who is new to the site', 'https://journal.pakanthro.org/reset?token=example'],
  message: ['Message the editor wrote', 'Both reviewers find the material rich and the argument promising.\n\nPlease explain how the households were chosen, and shorten the review of earlier work.'],
  note: ['Message from the editorial office, which can be empty', 'Is the spelling of the village names in table 2 correct?'],
  step: ['The production step the article is in now', 'Typesetting'],
  answer: ['What the person has done', 'has approved the proof'],
  issue: ['The issue', 'Vol. 1 No. 2 (2026)'],
  amount: ['The fee', 'PKR 15000'],
  next: ['What happens to the reopened submission now', 'An editor will consider it again and write to you with a decision.'],
  result: ['What the office decided about the fee', 'We have received your payment. Thank you.'],
  notice: ['The type of notice: correction, expression of concern or retraction', 'correction'],
  items: ['The news since the last summary, each with its link', 'New submission: Listening to elders\nhttps://journal.pakanthro.org/editor/submissions/12\n\nReview received: Markets after dark\nhttps://journal.pakanthro.org/editor/submissions/9'],
  reference: ['Payment reference the author entered', 'HBL-204518'],
  articles: ['The articles of the issue, each with its authors and link', 'Listening to elders: oral history as method and obligation\nAmina Example, Daniel Sample\nhttps://journal.pakanthro.org/article/12\n\nMarkets after dark\nSana Example\nhttps://journal.pakanthro.org/article/9'],
  stop_link: ['Link that takes the reader off the list', 'https://journal.pakanthro.org/alerts/stop?token=example'],
  paper: ['The document in the publisher’s vault', 'Membership agreement'],
  expiry: ['When the document ends', 'ends on 24 January 2027'],
  subject: ['Subject of a letter in an integrity case', 'A question about your manuscript (ID: 128)'],
  letter: ['The letter that the editor wrote in an integrity case', 'We are writing about your manuscript.\n\nPlease send us your explanation by 24 January 2027.'],
  recommendation: ['What the guest editor recommends', 'accept'],
} as const

/** How a letter ends. The Association's name, address and telephone follow at the foot of every email. */
const EDITOR = 'Sincerely,\n\n{sender}\n{role}\n{journal} ({acronym})'
const OFFICE = 'Sincerely,\n\nEditorial Office\n{journal} ({acronym})'
const CHARITY = '{publisher} (PAA)\n{registration}'
const COMMENTS = 'Comments of the reviewers:\n{reviews}'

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
  wrong_codes: { group: 'Accounts', name: 'Wrong two-step codes', details: [], subject: 'Wrong sign-in codes for your account', button: 'Open your profile',
    body: 'Dear {name},\n\nSomeone entered the right password for your account at {journal}, and then five wrong codes for two-step sign-in. Codes from the app now do not work for a while. A recovery code still does.\n\nIf this was you, wait 15 minutes and try again with the newest code.\n\nIf it was not you, someone knows your password. They did not get in. Please choose a new password at once.' },
  test: { group: 'Accounts', name: 'Test email', details: [], subject: 'Test email from {acronym}', button: 'Open the journal',
    body: 'Dear {name},\n\nThis message shows that the journal website can send email.' },
  received: { group: 'Authors', name: 'Submission received', details: ['title', 'id', 'email', 'review_type'], subject: 'Submission Acknowledgment: {title} (ID: {id})', button: 'Follow your submission',
    body: `Dear {name},\n\nThank you for submitting your manuscript, "{title}" (Submission ID: {id}), to the {journal} ({acronym}), published by the {publisher} (PAA).\n\nYou can follow your submission through the editorial process by signing in to the journal portal with this email address: {email}\n\n{link}\n\nYour manuscript will undergo an initial editorial screening to verify alignment with the journal's scope in anthropology, its allied branches, and interdisciplinary humanities and social sciences, as well as compliance with formatting and originality guidelines. If it passes initial screening, it will proceed to {review_type} peer review.\n\nShould you have any questions regarding your submission, please reply to this message or contact the editorial desk directly at {contact}, quoting your Submission ID.\n\nThank you for considering the {journal} as a venue for your scholarly work.\n\n${OFFICE}` },
  desk_declined: { group: 'Authors', name: 'Declined at initial screening', details: ['title', 'id', 'message', 'sender', 'role'], needs: ['message'], subject: 'Editorial Decision on Initial Screening: {title} (ID: {id})', button: 'Open your submission',
    body: `Dear {name},\n\nThank you for submitting your manuscript, "{title}" (Submission ID: {id}), to the {journal} ({acronym}), published by the {publisher} (PAA).\n\nFollowing an initial editorial screening, I regret to inform you that we are unable to send your manuscript forward for external peer review.\n\n{message}\n\nSubmissions are screened for alignment with the journal's focus on anthropology, its allied branches, and interdisciplinary humanities and social sciences, as well as methodological readiness, formatting compliance, and originality. This decision is made promptly at the editorial stage to allow you to pursue other suitable publication venues without unnecessary delay.\n\n{link}\n\nShould you have any questions, please contact the editorial office at {contact}, referencing Submission ID {id}.\n\nWe appreciate your interest in {acronym} and wish you success in placing your work.\n\n${EDITOR}` },
  declined: { group: 'Authors', name: 'Declined after review', details: ['title', 'id', 'review_type', 'message', 'reviews', 'sender', 'role'], needs: ['message', 'reviews'], subject: 'Editorial Decision: {title} (ID: {id})', button: 'Open your submission',
    body: `Dear {name},\n\nWe have completed the {review_type} peer review process for your manuscript, "{title}" (Submission ID: {id}), submitted to the {journal} ({acronym}).\n\nAfter careful consideration of the reviewers' evaluations and editorial assessment, I regret to inform you that we are unable to accept the manuscript for publication.\n\n{message}\n\nThe reviewers' comments are also available on your submission dashboard, to assist you in developing the manuscript further.\n\n${COMMENTS}\n\n{link}\n\nWe value your contribution to anthropological and interdisciplinary inquiry and encourage you to consider {acronym} for future scholarly submissions. For any inquiries, please write to {contact}, quoting Submission ID {id}.\n\n${EDITOR}` },
  revisions: { group: 'Authors', name: 'Revisions required', details: ['title', 'id', 'message', 'reviews', 'revise_by', 'sender', 'role'], needs: ['message', 'reviews', 'revise_by'], subject: 'Editorial Decision – Revisions Required: {title} (ID: {id})', button: 'Send your revision',
    body: `Dear {name},\n\nWe have reached a decision regarding your submission to the {journal} ({acronym}), "{title}" (Submission ID: {id}).\n\nOur decision is: Revisions Required.\n\nWe recognize the potential contribution of your work to anthropology and interdisciplinary scholarship; however, revisions are necessary before the manuscript can be considered for publication.\n\n{message}\n\n${COMMENTS}\n\nWhen preparing your revised submission, please provide:\n1. A revised, anonymized manuscript with all changes clearly incorporated.\n2. A point-by-point response addressing each reviewer and editorial comment. The form has a field for it.\n\nPlease submit your revision via the journal portal by {revise_by}. If you require an extension, kindly notify the editorial office in advance at {contact}.\n\n{link}\n\nWe look forward to receiving your revised manuscript.\n\n${EDITOR}` },
  revision_received: { group: 'Authors', name: 'Revised manuscript received', details: ['title', 'id'], subject: 'Confirmation of Revised Manuscript Receipt: {title} (ID: {id})', button: 'Follow your submission',
    body: `Dear {name},\n\nThis confirms that we have received your revised manuscript and response to the reviewers for "{title}" (Submission ID: {id}) in the {journal} ({acronym}).\n\nYour revision will now be reviewed by the handling editor and, where applicable, returned to the peer reviewers to verify that all required revisions have been adequately addressed. You can monitor the status of your submission via the journal portal:\n\n{link}\n\nFor any questions regarding the review timeline, please contact the editorial office at {contact}, quoting Submission ID {id}.\n\n${OFFICE}` },
  accepted: { group: 'Authors', name: 'Accepted', details: ['title', 'id', 'message', 'reviews', 'sender', 'role'], needs: ['message', 'reviews'], subject: 'Acceptance of Manuscript for Publication: {title} (ID: {id})', button: 'Open your submission',
    body: `Dear {name},\n\nI am pleased to inform you that your manuscript, "{title}" (Submission ID: {id}), has been formally accepted for publication in the {journal} ({acronym}), published by the {publisher} (PAA).\n\nThe editorial board congratulates you on the quality and rigor of your scholarship and thanks you for addressing the feedback provided during the peer review process.\n\n{message}\n\n${COMMENTS}\n\nNext Steps:\nYour manuscript will now move to the copyediting and production stage. You will be contacted via the journal portal with a proof for final verification prior to publication. Please ensure that all author names, institutional affiliations, ORCID iDs, funding disclosures, and reference details are accurate and complete. If any of them has to change, please write to us.\n\n{link}\n\nShould you have any questions regarding the production schedule or publication agreement, please contact the editorial office at {contact}, referencing Submission ID {id}.\n\nThank you for contributing to the {journal} and supporting the mission of the {publisher}.\n\n${EDITOR}\n\n${CHARITY}` },
  check: { group: 'Authors', name: 'Check the copyedited version', details: ['title', 'id', 'note'], needs: ['note'], subject: 'Please check the copyedited version: {title} (ID: {id})', button: 'Open the file',
    body: `Dear {name},\n\nThe copyedited version of your article, "{title}" (Submission ID: {id}), is ready for you to check. Please send your answer on the journal portal.\n\n{note}\n\n{link}\n\n${OFFICE}` },
  proof: { group: 'Authors', name: 'Approve the proof', details: ['title', 'id', 'note'], needs: ['note'], subject: 'Final Proof Approval Required: {title} (ID: {id})', button: 'Open the proof',
    body: `Dear {name},\n\nYour accepted manuscript, "{title}" (Submission ID: {id}), has completed copyediting and typesetting and is now ready for final author verification prior to publication in the {journal} ({acronym}).\n\n{note}\n\nPlease sign in to the journal portal to review the proof carefully:\n\n{link}\n\nWhen reviewing the proof, please verify:\n1. Spelling and formatting of all author names, institutional affiliations, and ORCID iDs.\n2. Accuracy of the abstract, keywords, tables, figures, and reference list.\n3. Completeness of funding disclosures, ethical approval statements, and acknowledgments.\n\nPlease submit any minor typographical corrections, or confirm your final approval, via the journal portal or by emailing {contact} within five business days. Note that substantial textual or structural changes cannot be introduced at the proof stage.\n\nSincerely,\n\nProduction & Editorial Office\n{journal} ({acronym})\n\n${CHARITY}` },
  closed: { group: 'Authors', name: 'Submission closed by the editor', details: ['title', 'id', 'message', 'sender', 'role'], needs: ['message'], subject: 'Submission Closed: {title} (ID: {id})', button: 'Open your submission',
    body: `Dear {name},\n\nWe have closed your submission to the {journal} ({acronym}), "{title}" (Submission ID: {id}), and will not consider it further.\n\n{message}\n\n{link}\n\nIf you would like to continue with it, please write to {contact}, quoting Submission ID {id}. We can reopen a closed submission.\n\n${EDITOR}` },
  reopened: { group: 'Authors', name: 'Submission reopened', details: ['title', 'id', 'message', 'next', 'sender', 'role'], needs: ['message', 'next'], subject: 'Submission Reopened: {title} (ID: {id})', button: 'Open your submission',
    body: `Dear {name},\n\nWe have reopened your submission to the {journal} ({acronym}), "{title}" (Submission ID: {id}).\n\n{message}\n\n{next}\n\n{link}\n\nFor any questions, please write to {contact}, quoting Submission ID {id}.\n\n${EDITOR}` },
  published: { group: 'Authors', name: 'Article published', details: ['title', 'issue'], subject: 'Published: {title}', button: 'Read your article',
    body: 'Dear {name},\n\nCongratulations. Your article "{title}" is now published in {issue}.\n\nThank you for choosing {journal}.' },
  notice: { group: 'Authors', name: 'Correction or retraction published', details: ['title', 'notice', 'message'], needs: ['notice', 'message'], subject: 'Notice about your article: {title}', button: 'Open the article',
    body: 'Dear {name},\n\nThe journal has published a notice with your article "{title}". Type of notice: {notice}.\n\n{message}\n\nIf you disagree or have questions, please reply to this message.' },
  fee_due: { group: 'Authors', name: 'Publication fee due', details: ['title', 'amount'], needs: ['amount'], subject: 'Publication fee: {title}', button: 'See how to pay',
    body: 'Dear {name},\n\nYour article "{title}" has been accepted. The publication fee is {amount}.\n\nThe submission page has payment instructions, and a form to ask for a waiver.' },
  fee_answer: { group: 'Authors', name: 'Answer about the fee', details: ['title', 'result'], needs: ['result'], subject: 'Publication fee: {title}', button: 'Open your submission',
    body: 'Dear {name},\n\nThis is about the publication fee for "{title}".\n\n{result}' },
  invitation: { group: 'Reviewers', name: 'Invitation to review', details: ['title', 'id', 'review_type', 'review_policy', 'due', 'respond_by', 'abstract', 'password_link', 'sender', 'role'], needs: ['password_link'], subject: 'Invitation to Review: {title} – {acronym}', button: 'Accept or decline',
    body: `Dear {name},\n\nGiven your scholarly expertise, I am writing to invite you to serve as an independent peer reviewer for the following manuscript submitted to the {journal} ({acronym}), published by the {publisher} (PAA).\n\nManuscript Title: {title}\nSubmission ID: {id}\n\nAbstract:\n{abstract}\n\n{acronym} operates under {review_policy}\n\nIf you are available to review this manuscript, please sign in to the journal portal by {respond_by} to indicate whether you accept or decline the invitation. Should you accept, you will be able to access the manuscript and submit your evaluation by {due}.\n\nYou are new to our website, so please first choose a password here:\n{password_link}\n\n{link}\n\nIf you are unable to undertake this review, we would welcome recommendations of qualified colleagues who may be available. Please treat this invitation and all associated manuscript details as strictly confidential.\n\nFor any technical assistance or inquiries, please contact the editorial desk at {contact}.\n\nThank you for supporting rigorous scholarship and the academic community through your service.\n\n${EDITOR}` },
  review_due: { group: 'Reviewers', name: 'Review due soon', details: ['title', 'due'], subject: 'Review due: {title}', button: 'Open the review',
    body: 'Dear {name},\n\nYour review of "{title}" is due on {due}.\n\nIf you need more time, please reply to this message.' },
  review_unanswered: { group: 'Reviewers', name: 'Invitation not answered', details: ['title', 'due', 'password_link'], needs: ['password_link'], subject: 'Can you review: {title}?', button: 'Accept or decline',
    body: 'Dear {name},\n\nA short time ago {journal} invited you to review the manuscript "{title}". We have not had your answer yet. The review would be due by {due}.\n\nYou are new to our website, so please first choose a password here:\n{password_link}\n\nIf you cannot review it, please decline, so that we can ask someone else.' },
  review_late: { group: 'Reviewers', name: 'Review overdue', details: ['title', 'id', 'due'], subject: 'Reminder: Peer Review Due for {title} – {acronym}', button: 'Open the review',
    body: `Dear {name},\n\nThis is a polite reminder regarding your peer review assignment for the manuscript, "{title}" (Submission ID: {id}), submitted to the {journal} ({acronym}).\n\nOur records indicate that the review was due on {due}. To help us maintain timely editorial decisions for our authors, we would be grateful if you could submit your evaluation through the journal portal at your earliest convenience.\n\n{link}\n\nIf you need additional time to complete the review, or if circumstances prevent you from proceeding, please notify us at {contact} so we can update the schedule accordingly.\n\nThank you once again for your service to the journal and the scholarly community.\n\n${OFFICE}` },
  review_thanks: { group: 'Reviewers', name: 'Thank you for the review', details: ['title', 'id'], subject: 'Thank You for Completing Your Review: {title} – {acronym}', button: '',
    body: `Dear {name},\n\nThank you for completing your peer review of the manuscript, "{title}" (Submission ID: {id}), for the {journal} ({acronym}), published by the {publisher} (PAA).\n\nYour constructive evaluation and scholarly insight are essential to maintaining the academic rigor of the journal and supporting both established researchers and emerging scholars in anthropology and its allied disciplines.\n\nIf you require an official letter or certificate acknowledging your peer review service for institutional or academic records, please reply to this message or contact {contact}.\n\nWe sincerely appreciate your time and look forward to collaborating with you again in the future.\n\n${OFFICE}` },
  certificate: { group: 'Reviewers', name: 'Certificate for a review', details: ['title', 'id'], subject: 'Your Peer Review Certificate – {acronym}', button: 'Open your certificate',
    body: `Dear {name},\n\nIn recognition of your peer review of the manuscript "{title}" (Submission ID: {id}), the {journal} ({acronym}) has issued you a certificate.\n\nPlease sign in to open it. You can then print it or save it as a PDF.\n\n{link}\n\nIf your name or affiliation should be written differently, please reply to this message.\n\n${OFFICE}` },
  review_moved: { group: 'Reviewers', name: 'New date for a review', details: ['title', 'id', 'due'], subject: 'New Review Deadline: {title} – {acronym}', button: 'Open the review',
    body: `Dear {name},\n\nYour review of the manuscript "{title}" (Submission ID: {id}) for the {journal} ({acronym}) is now due on {due}.\n\n{link}\n\nIf this date does not suit you, please write to {contact}.\n\n${OFFICE}` },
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
  step_moved: { group: 'Editors and copyeditors', name: 'Editor changed the production step', details: ['title', 'step'], needs: ['step'], subject: 'Production step changed: {title}', button: 'Open the article',
    body: 'Dear {name},\n\nAn editor has moved "{title}", which you prepare for publication, to this step: {step}.' },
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
  case_letter: { group: 'Integrity', name: 'Letter in an integrity case', details: ['subject', 'letter', 'sender'], needs: ['subject', 'letter'], subject: '{subject}', button: '',
    body: 'Dear {name},\n\n{letter}\n\nThis message is confidential. You can answer it directly.\n\nSincerely,\n\n{sender}\n{journal} ({acronym})' },
  document_due: { group: 'Editors and copyeditors', name: 'Document to renew', details: ['paper', 'expiry'], needs: ['paper', 'expiry'], subject: 'Document to renew: {paper}', button: 'Open the documents',
    body: 'Dear {name},\n\nThe document "{paper}" {expiry}.\n\nPlease arrange for a new one. An administrator can add it with the button "Renew", and the old one is kept with it.' },
  alert_confirm: { group: 'Readers', name: 'Confirm new issues by email', details: [], subject: 'Please confirm: new issues of {acronym} by email', button: 'Confirm my address',
    body: 'Dear reader,\n\nSomeone, probably you, asked to get an email from {journal} when a new issue is published.\n\nPlease confirm that you want this. If you did not ask for it, do nothing: you will hear no more from us, and the address is deleted after seven days.' },
  alert: { group: 'Readers', name: 'New issue', details: ['issue', 'articles', 'stop_link'], needs: ['stop_link'], subject: 'New issue: {issue}', button: 'Read the issue',
    body: 'Dear reader,\n\nA new issue of {journal} is online: {issue}.\n\n{articles}\n\nYou get this email because you asked for new issues. To stop, open this address:\n{stop_link}' },
})
export type MessageKey = keyof typeof MESSAGES
export const isMessage = (key: string): key is MessageKey => Object.hasOwn(MESSAGES, key)
export const detailsOf = (key: MessageKey): (keyof typeof DETAILS)[] => ['name', ...MESSAGES[key].details, ...(MESSAGES[key].button ? ['link' as const] : []), 'journal', 'acronym', 'publisher', 'registration', 'contact']
/** Example details for the preview and for test messages. */
export const examples = (key: MessageKey) => Object.fromEntries(detailsOf(key).filter((d) => DETAILS[d][1]).map((d) => [d, d === 'answer' && key === 'reviewer_answer' ? 'accepted' : d === 'message' && key === 'desk_declined' ? 'The manuscript reports on soil chemistry, which falls outside what the journal publishes.' : d === 'message' && key === 'accepted' ? 'A copyeditor will write to you with questions about the text.' : DETAILS[d][1]]))

export const PLACEHOLDER = /\{(\w+)\}/g
/** Texts people wrote stand apart as quotations, marked as plain mail does it. */
const QUOTED = new Set(['message', 'note', 'abstract', 'reviews'])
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

export interface Sender { name?: string; acronym?: string; publisher?: string; address?: string; phone?: string; logo_email?: string; publisher_registration?: string; contact_email?: string; site_url?: string }
/**
 * One message as plain text and as HTML in the Association's style. Mail programs ignore style sheets
 * in many places, so the look is written on each element, in tables, and the style block only adds dark mode.
 */
export function compose(wording: Wording, values: Record<string, string>, sender: Sender, logo = 'cid:logo') {
  const { link = '', ...given } = values
  const all: Record<string, string> = { ...given, journal: sender.name ?? '', acronym: sender.acronym || sender.name || '', publisher: sender.publisher ?? '', registration: sender.publisher_registration ?? '', contact: sender.contact_email ?? '' }
  const written = wording.body.replace(/\r/g, '').split(/\n{2,}/).map((block) => block.trim())
  const fillIn = (blocks: string[]) => blocks.filter((block) => {
    const used = [...block.matchAll(PLACEHOLDER)].map((m) => all[m[1]!] ?? '')
    return block && block !== '{link}' && (!used.length || used.some(Boolean))
  }).map((block) => block.split('\n').map((line) => {
    const only = /^\{(\w+)\}$/.exec(line.trim())?.[1] ?? ''
    return QUOTED.has(only) ? (all[only] ?? '').replace(/\r/g, '').trim().split('\n').map((l) => `> ${l}`.trimEnd()).join('\n') : put(line, all)
  }).join('\n').trim()).join('\n\n')
  // The button stands where the wording puts it, or last
  const at = written.includes('{link}') ? written.indexOf('{link}') : written.length
  const [before, after] = [fillIn(written.slice(0, at)), fillIn(written.slice(at))]
  const subject = subjectOf(wording.subject, all)
  const button = link && wording.button ? wording.button : ''
  // The publisher's name often opens the postal address already
  const address = (sender.address ?? '').split('\n').map((l) => l.trim()).filter((l) => l && l !== sender.publisher).join(', ')
  const contact = [sender.contact_email, sender.phone].filter(Boolean).join(' · ')
  const text = [before, link && `${button || 'Open'}:\n${link}`, after, ['--', sender.name, sender.publisher, address, contact, sender.site_url].filter(Boolean).join('\n')].filter(Boolean).join('\n\n')
  const { width } = emailLogoSize({ logo_email: sender.logo_email })
  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>${escape(subject)}</title>
<style>@media (prefers-color-scheme: dark) { .page { background: #000 !important } .card { background: #101517 !important; color: #f1f5f6 !important } .quote { background: #06303b !important } .link { color: #5fd9f8 !important } .soft { color: #a9b4b8 !important } } @media (max-width: 480px) { .pad { padding-left: 20px !important; padding-right: 20px !important } }</style></head>
<body class="page" style="margin:0;padding:0;background:#eef2f4"><table role="presentation" class="page" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#eef2f4"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px">
<tr><td bgcolor="#000000" style="background:#000;border-bottom:5px solid #00c3f2;border-radius:12px 12px 0 0;padding:10px 12px"><img src="${escape(logo)}" width="${width}" alt="${escape(sender.publisher ?? '')}" style="display:block;width:${width}px;max-width:100%;height:auto;border:0;color:#fff;${FONT};font-size:18px;font-weight:700"></td></tr>
<tr><td class="card pad" bgcolor="#ffffff" style="background:#fff;padding:32px 36px 20px;color:#0d0f10;${FONT};font-size:16px;line-height:1.6">
<p class="link" style="margin:0 0 20px;font-size:13px;font-weight:700;color:#006c8a">${escape(sender.name ?? '')}</p>
${paragraphs(before)}${button ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px"><tr><td bgcolor="#00c3f2" style="background:#00c3f2;border-radius:8px"><a href="${escape(link)}" style="display:inline-block;padding:13px 24px;color:#000;${FONT};font-size:16px;font-weight:700;text-decoration:none">${escape(button)}</a></td></tr></table><p class="soft" style="margin:0 0 16px;font-size:13px;color:#545b5e">If the button does not work, open this address:<br><a href="${escape(link)}" class="link" style="color:#006c8a;word-break:break-all">${escape(link)}</a></p>` : ''}${after && paragraphs(after)}</td></tr>
<tr><td class="pad" bgcolor="#000000" style="background:#000;border-radius:0 0 12px 12px;padding:20px 36px;color:#dfe5e7;${FONT};font-size:13px;line-height:1.6"><strong style="color:#fff">${escape(sender.publisher ?? '')}</strong>${address ? `<br>${escape(address)}` : ''}${sender.contact_email || sender.phone ? `<br>${[sender.contact_email ? `<a href="mailto:${escape(sender.contact_email)}" style="color:#5fd9f8">${escape(sender.contact_email)}</a>` : '', escape(sender.phone ?? '')].filter(Boolean).join(' &middot; ')}` : ''}${sender.site_url ? `<br><a href="${escape(sender.site_url)}" style="color:#5fd9f8">${escape(sender.site_url.replace(/^https?:\/\//, ''))}</a>` : ''}</td></tr>
</table></td></tr></table></body></html>`
  return { subject, text, html }
}
