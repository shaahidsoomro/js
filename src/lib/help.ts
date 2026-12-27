/**
 * Help for each screen: what it is for, then what people do there. The first pattern that fits wins.
 * Screens of authors, reviewers and copyeditors need the same text in ur.ts; test/everyday.test.ts checks both.
 */
export const HELP: [RegExp, string[]][] = [
  // Authors, reviewers and copyeditors
  [/^\/dashboard$/, ['This page lists everything of yours: reviews, articles to prepare, and submissions.', 'Open a title to see its status and what you can do next.', 'A coloured label means that someone is waiting for you.']],
  [/^\/submit$/, ['Send a manuscript in four steps. Everything you type is saved, so you can stop and go on another day.', 'Have ready: the title and abstract, the names and emails of all authors, your references, and the file without author names.', 'The file can be PDF, DOC or DOCX, up to 1 MB. Choose it last, because files are not saved with the draft.', 'After you send it, you get an email and can follow the progress on your dashboard.']],
  [/^\/submissions\/\d+/, ['This page follows one submission from start to finish.', 'When the editor asks for a revision, or the copyeditor sends a file, a form appears here for your answer.', 'You see the reviewers’ comments after the editor has decided.']],
  [/^\/reviews\/\d+/, ['First say whether you can review. The manuscript opens after you accept.', 'Decline if you know who wrote it or have a conflict of interest.', 'Your review is saved while you type. Authors read your comments without your name; the confidential box is for the editor only.']],
  [/^\/production\/\d+/, ['Here you prepare one accepted article.', 'Download the latest file, edit it, and send it to the author for checking.', 'When the author has answered, send the proof as a PDF. The article is ready once the author approves it.']],
  [/^\/profile\/two-step/, ['Two-step sign-in asks for a code from your phone after your password.', 'Scan the picture with an authenticator app, type the code, and keep the recovery codes somewhere safe.']],
  [/^\/profile$/, ['Keep your name, affiliation and ORCID iD up to date. They are filled in for you when you submit.', 'Tick the reviewer box if you want to be invited, and name your subjects so that editors can find you.']],
  // Editorial office
  [/^\/editor$/, ['Start with the cards at the top. Each one is a thing that waits for you, with one button that takes you there.', 'Below them are all open submissions. "Mine" shows only those you handle, and "Board" shows them by stage.', 'Use the box at the top to find any submission, person, issue or setting.']],
  [/^\/editor\/stages/, ['Every column is a stage. The submission that has waited longest is at the top.', 'Drag a submission to the next column, or open its Move menu, which also works on a phone and with a keyboard.', 'Only moves that keep the journal’s rules are possible. If a move needs a decision or a reviewer, the form opens.', 'A wrong move can be undone from the message at the top.']],
  [/^\/editor\/submissions\/\d+\/edit/, ['Correct the title, abstract, authors or statements here.', 'Changes to a published article show at once. If readers may have relied on the old text, add a correction as well.']],
  [/^\/editor\/submissions\/\d+/, ['Everything about one submission is on this page. New work goes from top to bottom: invite reviewers, read the reviews, decide.', 'Before you invite anyone, open the manuscript and check that the text does not name its authors.', '"Preview the email" shows a decision exactly as the author will get it. After you record it, you have ten minutes to undo it.', 'After acceptance, the production part shows whose turn it is.']],
  [/^\/editor\/issues\/\d+\/publish/, ['Four steps lead to a published issue: details, articles, checks, and publishing.', 'Each step is saved. "Finish later" takes you out, and the issue remembers where you were.', 'Publishing is the only step that cannot be undone, so look at the preview first.']],
  [/^\/editor\/issues/, ['Create an issue as soon as you know its volume and number. Readers see it only after it is published.', '"Publish this issue" leads you through the rest one step at a time.', 'An empty issue can be deleted, and restored from the trash.']],
  [/^\/editor\/pages/, ['Change the text of a public page. "Preview" opens it in a new tab before you save.', 'Untick "Show this page to everyone" to keep a page as a draft.']],
  [/^\/editor\/(content|announcements)/, ['The public texts of the journal: pages, announcements and the editorial board.', 'An announcement appears on the homepage at once. Use "Preview" first if you are not sure.', 'Deleted announcements stay in the trash for 30 days.']],
  [/^\/editor\/letters/, ['Letters are starting points for decisions. Choose one on a submission, and change it before you send it.', 'Put [[ ]] around anything that has to be filled in each time. A decision cannot be sent while they are there.']],
  [/^\/editor\/indexing/, ['See how far the journal meets what indexes such as DOAJ and Scopus ask for.', 'Work through what is missing; each line says where to fix it.']],
  [/^\/editor\/users/, ['Give people their roles here. Everyone can submit; the other roles add work they can do.', 'Someone you add gets an email with a link to choose a password.', 'Disable an account instead of deleting it, so that the history of submissions stays complete.']],
  [/^\/editor\/emails/, ['Every message the journal sends. Open one to read it or to change its words.', 'Words in curly brackets are filled in for each person. "Send me an example" lets you see the result in your own mailbox.']],
  [/^\/editor\/plugins/, ['Extra features that can be switched on: DOIs, publication fees, social links and others.', 'A plugin that lacks something says what it needs.']],
  [/^\/editor\/settings/, ['The journal’s name, addresses and rules, and its connections to Google.', 'Changes show on the site at once. Use Undo at the top if something looks wrong.', 'Tick "The journal is launched" only when everything is ready: search engines then start to list the site.']],
  [/^\/editor\/health\/guide/, ['The guide shows one setup step at a time and what it is good for.', 'Do a step, then come back: the guide notices what is done. You can leave at any time.']],
  [/^\/editor\/health/, ['Green is good, blue is worth a look, and red needs fixing. "Fix this" opens the right screen.', 'The setup list below shows what is left before the journal is launched.']],
  [/^\/editor\/trash/, ['Take back your latest changes, or restore something that was deleted.', 'The trash empties itself after 30 days.']],
  [/^\/editor\/search/, ['One search for the whole office: submissions by title, number, author or DOI; issues; pages; and, for administrators, people and settings.']],
  [/^\/editor\/practice/, ['A sample journal that is safe to break. Leave it at any time with the button in the bar at the top.']],
]
export const helpFor = (path: string) => HELP.find(([p]) => p.test(path))?.[1]
