// Fills the LOCAL development database with fictional content. It cannot reach the live site.
// Run after: npx wrangler d1 migrations apply DB --local
import { randomBytes, scryptSync } from 'node:crypto'
import { getPlatformProxy } from 'wrangler'

const { env, dispose } = await getPlatformProxy({ configPath: new URL('../wrangler.jsonc', import.meta.url).pathname, remoteBindings: false })
const db = env.DB
if (await db.prepare('SELECT 1 FROM users').first()) { console.log('The local database already has content.'); await dispose(); process.exit(0) }
const password = randomBytes(9).toString('base64url')
const salt = randomBytes(16)
const hash = `scrypt:${salt.toString('base64')}:${scryptSync(password, salt, 32, { N: 2 ** 14, r: 8, p: 5, maxmem: 2 ** 26 }).toString('base64')}`
const at = (days) => new Date(Date.now() - days * 86_400_000).toISOString()
const run = (sql, ...p) => db.prepare(sql).bind(...p).run()

for (const [email, given, family, a, e, r] of [['admin@example.org', 'Demo', 'Administrator', 1, 1, 0], ['author@example.org', 'Demo', 'Author', 0, 0, 0], ['reviewer@example.org', 'Demo', 'Reviewer', 0, 0, 1], ['reviewer2@example.org', 'Second', 'Reviewer', 0, 0, 1], ['copyeditor@example.org', 'Demo', 'Copyeditor', 0, 0, 0]])
  await run('INSERT INTO users (email, password_hash, given_name, family_name, is_admin, is_editor, is_reviewer, verified_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', email, hash, given, family, a, e, r, at(400), at(400))

function pdf(title) {
  const stream = `BT /F1 18 Tf 60 760 Td (${title.replace(/[()\\]/g, '')}) Tj 0 -30 Td /F1 12 Tf (Demonstration file. Not a real article.) Tj ET`
  const objects = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>', `<</Length ${stream.length}>>stream\n${stream}\nendstream`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>']
  let out = '%PDF-1.4\n'
  const offsets = objects.map((o, i) => { const at = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return at })
  const xref = out.length
  return `${out}xref\n0 6\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`
}
const people = [['Amina', 'Example', 'PK'], ['Daniel', 'Sample', 'GB'], ['Sana', 'Placeholder', 'PK'], ['Tomas', 'Specimen', 'CZ'], ['Leila', 'Example', 'TR'], ['Wei', 'Sample', 'MY'], ['Farah', 'Dummy', 'PK']]
const issues = [[1, 1, 2026, 300], [1, 2, 2026, 90]]
for (const [i, [v, n, y, days]] of issues.entries()) await run('INSERT INTO issues (id, volume, number, year, published_at) VALUES (?, ?, ?, ?, ?)', i + 1, v, n, y, at(days))
await run('INSERT INTO issues (id, volume, number, year) VALUES (3, 2, 1, 2027)')
const papers = [
  ['Household economies and seasonal migration in upland villages', 1, 2, [0, 1]], ['Listening to elders: oral history as method and obligation', 1, 2, [2]], ['Markets after dark: informal vending and the night-time city', 1, 2, [3, 4, 5]],
  ['Review: Fieldwork at Home', 3, 2, [6]], ['Craft apprenticeship and the transmission of tacit knowledge', 1, 1, [0]], ['Schooling, language choice and belonging in a border town', 1, 1, [4, 2]],
]
let id = 0
const add = async (title, section, issue, who, status, days) => {
  id++
  await run('INSERT INTO submissions (id, submitter_id, section_id, issue_id, title, abstract, keywords, refs, declarations, status, pages, doi, submitted_at, published_at, updated_at) VALUES (?, 2, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', id, section, issue, title,
    'This is demonstration text standing in for an abstract. It describes a fictional study, its setting, the methods used and what was found, at about the length a reader would expect from a published article in the social sciences.', 'demonstration; fieldwork; method', 'Example, A. (2020). A fictional reference. Imaginary Press.\nSample, D. (2021). Another fictional reference. Journal of Examples, 4(2), 10-20.', 'Demonstration declaration: no funding and no conflicts of interest.',
    status, issue && status === 'published' ? `${id * 18 - 17}-${id * 18}` : '', status === 'published' ? `10.5555/demo.${id}` : '', at(days + 120), status === 'published' ? at(days) : null, at(days))
  for (const [k, w] of who.entries()) await run('INSERT INTO authors (submission_id, position, given_name, family_name, email, affiliation, country) VALUES (?, ?, ?, ?, ?, ?, ?)', id, k, people[w][0], people[w][1], `person${w}@example.org`, 'Example University', people[w][2])
  for (const kind of status === 'published' ? ['manuscript', 'galley'] : ['manuscript']) {
    const key = `demo/${id}-${kind}.pdf`
    const body = pdf(title)
    await env.FILES.put(key, body)
    await run("INSERT INTO files (submission_id, kind, r2_key, name, mime, size, uploaded_by, created_at) VALUES (?, ?, ?, ?, 'application/pdf', ?, 2, ?)", id, kind, key, `${kind}.pdf`, body.length, at(days))
  }
  if (status === 'published') await run(`INSERT INTO article_search (rowid, title, authors, keywords, abstract, doi) SELECT id, title, ?, keywords, abstract, doi FROM submissions WHERE id = ?`, who.map((w) => `${people[w][0]} ${people[w][1]}`).join(', '), id)
}
for (const [t, s, i, w] of papers) await add(t, s, i, w, 'published', issues[i - 1][3])
await add('Ritual kinship and mutual aid during flood recovery', 1, null, [2, 0], 'submitted', 4)
await add('Digital remittances and changing obligations of care', 1, null, [5], 'in_review', 9)
await add('Water, work and waiting in a peri-urban settlement', 1, null, [1], 'accepted', 2)
await run("INSERT INTO reviews (submission_id, reviewer_id, round, status, due_at, recommendation, comments_author, invited_at, completed_at) VALUES (8, 4, 1, 'completed', ?, 'minor', 'Demonstration review: please say more about how interviewees were chosen.', ?, ?)", at(-10), at(9), at(3))
await run("INSERT INTO reviews (submission_id, reviewer_id, round, status, due_at, invited_at) VALUES (8, 3, 1, 'accepted', ?, ?)", at(1), at(9))
const usage = []
for (let d = 0; d < 370; d += 3) for (let a = 1; a <= papers.length; a++) if (d < issues[papers[a - 1][2] - 1][3]) usage.push(db.prepare('INSERT INTO usage_daily VALUES (?, ?, ?, ?)').bind(a, at(d).slice(0, 10), 8 + ((d * 7 + a * 5) % 13), 3 + ((d * 5 + a * 3) % 7)))
for (let i = 0; i < usage.length; i += 100) await db.batch(usage.slice(i, i + 100))
await run("UPDATE submissions SET declarations = '', funding = 'Demonstration text: no funding.', conflicts = 'None.', ethics = 'Demonstration text: approved by an example committee. Everyone interviewed gave consent.', data_access = 'Field notes stay closed to protect the people in them.', ai_use = 'None.'")
await run("INSERT INTO notices (submission_id, kind, body, user_id, created_at) VALUES (5, 'correction', 'Demonstration notice: the totals in table 2 were added up wrongly and have been replaced. The findings do not change.', 1, ?), (6, 'retraction', 'Demonstration notice: the journal has retracted this article because its interviews cannot be verified. The authors agree.', 1, ?)", at(30), at(20))
await run('INSERT INTO announcements (title, body, published_at) VALUES (?, ?, ?)', 'Demonstration announcement: call for papers', 'This is demonstration text for an announcement.', at(20))
await run("INSERT INTO board (name, role, affiliation, position) VALUES ('Example Person', 'Editor-in-chief', 'Example University', 0), ('Sample Person', 'Associate editors', 'Sample Institute', 1)")
await run("UPDATE users SET is_copyeditor = 1 WHERE email = 'copyeditor@example.org'")
await run("UPDATE submissions SET stage = CASE status WHEN 'published' THEN 'ready' WHEN 'accepted' THEN 'copyediting' ELSE '' END")
await run("UPDATE submissions SET editor_id = (SELECT id FROM users WHERE is_editor = 1 ORDER BY id LIMIT 1) WHERE status = 'in_review'")
await run("UPDATE submissions SET staff_id = (SELECT id FROM users WHERE is_copyeditor = 1) WHERE status = 'accepted'")
await run("UPDATE submissions SET language = 'ur', title_alt = title, abstract_alt = abstract, title = 'دستکاری کی شاگردی اور پوشیدہ علم کی منتقلی', abstract = 'یہ نمائشی متن ہے جو خلاصے کی جگہ دیا گیا ہے۔ اس میں ایک فرضی تحقیق، اس کا مقام، طریقۂ کار اور نتائج بیان کیے گئے ہیں۔' WHERE id = 5")
console.log(`Demo content added. Accounts: admin@example.org, author@example.org, reviewer@example.org, copyeditor@example.org\nPassword for all: ${password}`)
await dispose()
