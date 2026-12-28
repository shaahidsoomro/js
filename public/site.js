const root = document.documentElement
/** The phrase in the page's language. */
const phrases = JSON.parse(document.body.dataset.phrases ?? '{}')
const say = (text) => phrases[text] ?? text
const all = (selector, scope = document) => [...scope.querySelectorAll(selector)]

// Cloudflare's check for people starts after this script
all('.cf-turnstile').forEach((box) => { box.dataset.theme = root.dataset.mode === 'dark' ? 'dark' : 'light' })

// Colour mode and text size
for (const [name, fallback] of [['mode', 'light'], ['text', 'normal']]) {
  const buttons = all(`[data-set-${name}]`)
  const show = (value) => buttons.forEach((b) => b.setAttribute('aria-pressed', String(b.getAttribute(`data-set-${name}`) === value)))
  show(root.dataset[name] ?? fallback)
  buttons.forEach((b) => b.addEventListener('click', () => {
    const value = b.getAttribute(`data-set-${name}`)
    root.dataset[name] = value
    show(value)
    try { localStorage.setItem(`journal-${name}`, value) } catch { /* applies to this page only */ }
  }))
}

// News above the header: moves unless the reader prefers stillness, and stops while it is pointed at or used
const news = document.querySelector('.ticker')
if (news?.animate && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
  const [view, track, button] = ['.ticker-view', '.ticker-track', '[data-ticker]'].map((s) => news.querySelector(s))
  const first = track.firstElementChild
  let moving, stopped = false, held = false
  try { stopped = localStorage.getItem('journal-ticker') === 'off' } catch { /* it moves */ }
  const play = () => { button.setAttribute('aria-pressed', String(stopped)); if (stopped || held) moving?.pause(); else moving?.play() }
  const lay = () => {
    const at = moving?.effect.getComputedTiming().progress ?? 0
    moving?.cancel()
    while (first.nextSibling) first.nextSibling.remove()
    const width = first.getBoundingClientRect().width
    if (!width) return
    // Copies fill the line, for the eye only
    for (let filled = width; filled < view.clientWidth + width; filled += width) { const copy = first.cloneNode(true); copy.inert = true; copy.setAttribute('aria-hidden', 'true'); track.append(copy) }
    const duration = width * 22
    moving = track.animate([{ transform: 'none' }, { transform: `translateX(${getComputedStyle(track).direction === 'rtl' ? '' : '-'}${width}px)` }], { duration, iterations: Infinity })
    moving.currentTime = at * duration
    play()
  }
  news.classList.add('moves')
  button.hidden = false
  view.removeAttribute('tabindex')
  button.addEventListener('click', () => { stopped = !stopped; try { localStorage.setItem('journal-ticker', stopped ? 'off' : 'on') } catch { /* this page only */ } play() })
  for (const [name, hold] of [['pointerenter', true], ['pointerleave', false], ['focusin', true], ['focusout', false]]) view.addEventListener(name, () => {
    held = hold
    // A link reached with the keyboard comes into view from the start of the line
    if (moving && name === 'focusin' && view.querySelector(':focus-visible')) moving.currentTime = 0
    if (name === 'focusout') view.scrollLeft = 0
    play()
  })
  new ResizeObserver(lay).observe(first)
  addEventListener('resize', lay)
}

// Machine translation, loaded only when a reader asks for it
const languages = document.querySelector('[data-languages]')
if (languages) {
  const box = document.getElementById('languages')
  const kept = { get: () => { try { return localStorage.getItem('journal-language') } catch { return null } }, set: (v) => { try { v ? localStorage.setItem('journal-language', v) : localStorage.removeItem('journal-language') } catch { /* this page only */ } } }
  const go = (code) => import('./translate.js').then((m) => m.translate(code))
  languages.hidden = false
  languages.addEventListener('click', () => box.showModal())
  box.addEventListener('click', (e) => {
    const code = e.target.closest('[data-language]')?.dataset.language
    if (!code) return
    kept.set(code)
    box.close()
    // The engine reads English, on a page that is not translated yet
    if (root.lang === 'en') go(code)
    else if (root.lang === 'ur') location.search = '?lang=en'
    else location.reload()
  })
  all('a.language, [data-own]').forEach((a) => a.addEventListener('click', () => kept.set('')))
  if (root.lang === 'en' && kept.get() && kept.get() !== 'original') go(kept.get())
  // The Urdu pages hold some texts in English only, unless the reader asked to see them as they are
  if (root.lang === 'ur' && kept.get() !== 'original') go('ur')
}

// Mobile menu
const toggle = document.querySelector('.nav-toggle')
toggle?.addEventListener('click', () => {
  const open = toggle.getAttribute('aria-expanded') !== 'true'
  toggle.setAttribute('aria-expanded', String(open))
  document.getElementById('nav').classList.toggle('open', open)
})

// Section filter on the homepage
const filters = document.querySelector('.filters')
if (filters) {
  const items = all('.cards > li')
  const status = filters.querySelector('[role=status]')
  const apply = (section) => {
    items.forEach((i) => { i.hidden = section !== '' && i.dataset.section !== section })
    all('button', filters).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.filter === section)))
    status.textContent = say('Showing {shown} of {total}').replace('{shown}', items.filter((i) => !i.hidden).length).replace('{total}', items.length)
  }
  filters.hidden = false
  apply('')
  filters.addEventListener('click', (e) => { const b = e.target.closest('[data-filter]'); if (b) apply(b.dataset.filter) })
}

// Copy buttons
document.addEventListener('click', async (e) => {
  const button = e.target.closest('[data-copy], [data-copy-from]')
  if (!button || button.dataset.label) return
  const text = button.dataset.copy ?? document.getElementById(button.dataset.copyFrom).textContent.trim()
  button.dataset.label = button.textContent
  try { await navigator.clipboard.writeText(text); button.textContent = say('Copied') } catch { button.textContent = say('Copy failed') }
  setTimeout(() => { button.textContent = button.dataset.label; delete button.dataset.label }, 1500)
})

// Citation dialog
const dialog = document.getElementById('cite')
if (dialog) {
  const output = document.getElementById('cite-output')
  const style = document.getElementById('cite-style')
  let article = ''
  let latest = 0
  const load = async () => {
    const request = ++latest
    output.textContent = '…'
    let text = say('The citation could not be loaded. Please try again.')
    try {
      const response = await fetch(`${article}/cite?style=${style.value}`)
      if (response.ok) text = await response.text()
    } catch { /* keep the message */ }
    if (request === latest) output.textContent = text
  }
  document.addEventListener('click', (e) => {
    const link = e.target.closest('[data-cite]')
    if (!link) return
    e.preventDefault()
    article = link.dataset.cite
    all('[data-format]', dialog).forEach((a) => { a.href = `${article}/${a.dataset.format}` })
    dialog.showModal()
    load()
  })
  style.addEventListener('change', load)
}

// Author rows on the submission form
all('[data-authors]').forEach((box) => {
  const rows = box.querySelector('.author-rows')
  const refresh = () => all('.author', rows).forEach((row, i, list) => {
    row.querySelector('legend').textContent = `${say('Author')} ${i + 1}`
    row.querySelector('[data-remove]').hidden = list.length === 1
  })
  const add = box.querySelector('[data-add]')
  add.hidden = false
  add.addEventListener('click', () => {
    rows.append(box.querySelector('template').content.cloneNode(true))
    refresh()
    rows.lastElementChild.querySelector('input').focus()
  })
  rows.addEventListener('click', (e) => {
    const remove = e.target.closest('[data-remove]')
    if (remove) { remove.closest('.author').remove(); refresh(); add.focus() }
  })
  refresh()
})

// Drafts: a long form saves what is typed a few seconds after each change
const stopSaving = new WeakMap()
const saveNow = new WeakMap()
all('form[data-draft]').forEach((form) => {
  const note = form.querySelector('[data-draft-note]')
  const status = note.querySelector('[data-draft-status]')
  const remove = note.querySelector('[data-draft-delete]')
  const address = `/drafts/${form.dataset.draft}`
  let timer = 0
  let sending = null
  note.hidden = false
  const save = async (leaving) => {
    clearTimeout(timer)
    timer = 0
    const body = new URLSearchParams([...new FormData(form)].filter(([, v]) => typeof v === 'string'))
    // Only the newest text counts
    sending?.abort()
    sending = new AbortController()
    const { signal } = sending
    let saved = false
    // A page that is closing can still send up to 64 KB
    try { saved = (await fetch(address, { method: 'POST', body, signal, headers: { 'x-form': '1' }, keepalive: leaving && String(body).length < 60_000 })).status === 204 } catch { /* told below */ }
    if (signal.aborted) return false
    status.textContent = saved ? say('Draft saved at {time}.').replace('{time}', new Date().toLocaleTimeString(root.lang === 'ur' ? 'ur-PK' : 'en-GB', { hour: '2-digit', minute: '2-digit' })) : say('The draft could not be saved. Please keep a copy of your text.')
    if (saved) remove.hidden = false
    return saved
  }
  form.addEventListener('input', (e) => { if (e.target.type !== 'file') timer ||= setTimeout(save, 4000) })
  // Added and removed authors change the form without typing
  form.addEventListener('click', (e) => { if (e.target.closest('[data-add], [data-remove], [data-ror-pick]')) timer ||= setTimeout(save, 4000) })
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && timer) save(true) })
  saveNow.set(form, save)
  stopSaving.set(form, () => { clearTimeout(timer); timer = 0; sending?.abort() })
  remove.addEventListener('click', async () => {
    if (!confirm(say('Delete this draft and start again?'))) return
    stopSaving.get(form)()
    try { if ((await fetch(`${address}/delete`, { method: 'POST', body: new URLSearchParams(), headers: { 'x-form': '1' } })).status === 204) location.reload() } catch { /* the draft stays */ }
  })
})

// Steps: a long form shows one part at a time, checks it before the next, and opens where the writer stopped
all('form[data-wizard]').forEach((form) => {
  const steps = all('[data-step]', form)
  const [head, text, bar, nav, next, back, later] = ['[data-wizard-head]', '[data-wizard-text]', 'progress', '[data-wizard-nav]', '[data-wizard-next]', '[data-wizard-back]', '[data-wizard-later]'].map((s) => form.querySelector(s))
  const wording = text.textContent
  const kept = form.elements.step
  let at = 0
  const show = (n, move = true) => {
    at = Math.min(Math.max(n, 0), steps.length - 1)
    kept.value = at
    steps.forEach((s, i) => { s.hidden = i !== at })
    text.textContent = wording.replace('{n}', at + 1).replace('{total}', steps.length).replace('{name}', steps[at].dataset.step)
    bar.max = steps.length
    bar.value = at
    back.hidden = at === 0
    next.hidden = at === steps.length - 1
    if (move) { head.scrollIntoView({ block: 'center' }); text.focus({ preventScroll: true }) }
  }
  /** Shows the first answer that is missing among the steps before `end`. */
  const complete = (end) => {
    for (let i = 0; i < end; i++) {
      const wrong = [...steps[i].querySelectorAll('input, select, textarea')].find((x) => !x.checkValidity())
      if (!wrong) continue
      if (i !== at) show(i, false)
      wrong.reportValidity()
      return false
    }
    return true
  }
  head.hidden = nav.hidden = false
  show(Number(kept.value) || 0, false)
  next.addEventListener('click', () => { if (complete(at + 1)) { show(at + 1); saveNow.get(form)() } })
  back.addEventListener('click', () => show(at - 1))
  later.addEventListener('click', async () => { later.disabled = true; if (await saveNow.get(form)()) location.assign('/dashboard?ok=draft'); else later.disabled = false })
  // Enter in a text field presses the sending button, even while its step is hidden
  form.querySelector('[data-wizard-send]').addEventListener('click', (e) => {
    if (at < steps.length - 1) { e.preventDefault(); next.click() } else if (!complete(steps.length)) e.preventDefault()
  })
})

// A new submission starts with the file. What can be read in it fills the fields that are still empty
all('[data-autofill]').forEach((box) => {
  const form = box.closest('form')
  const input = box.querySelector('input[type=file]')
  const status = box.querySelector('[data-autofill-status]')
  let latest = 0
  box.querySelector('[data-autofill-note]').hidden = false
  const label = (field) => form.querySelector(`label[for="${field.id}"]`)?.firstChild.textContent ?? field.name
  input.addEventListener('change', async () => {
    const turn = ++latest
    const file = input.files[0]
    status.textContent = ''
    if (!file) return
    if (file.size > 1024 * 1024) { status.textContent = say('The file is larger than 1 MB.'); return }
    status.textContent = say('Reading the file…')
    let found = null
    try { found = await (await import('/autofill.js')).readManuscript(file) } catch (e) { console.warn(e.message) }
    // Another file was chosen meanwhile
    if (turn !== latest) return
    const { language, ...texts } = found ?? {}
    const filled = Object.entries(texts).filter(([name]) => form.elements[name] && !form.elements[name].value.trim())
    if (!filled.length) { status.textContent = say(found && Object.keys(texts).length ? 'Nothing was changed, because these fields are filled in already.' : 'The details could not be read from this file. Please fill them in yourself.'); return }
    if (!form.elements.title.value.trim()) form.elements.language.value = language
    for (const [name, value] of filled) {
      const field = form.elements[name]
      field.value = value
      const more = field.closest('details')
      if (more) more.open = true
    }
    form.elements.title.dispatchEvent(new Event('input', { bubbles: true }))
    status.textContent = `${say('Filled in from your file. Please check:')} ${filled.map(([name]) => label(form.elements[name])).join(root.lang === 'ur' ? '، ' : ', ')}`
  })
})

// Affiliations: the public registry gives the usual name and number
all('[data-authors]').forEach((box) => {
  box.querySelectorAll('[data-ror]').forEach((x) => { x.hidden = false })
  box.querySelector('template').content.querySelector('[data-ror]').hidden = false
  const part = (row, name) => row.querySelector(`[name="${name}"]`)
  // A number belongs to the name it came with
  box.addEventListener('input', (e) => { if (e.target.name === 'author_affiliation') part(e.target.closest('.author'), 'author_ror').value = '' })
  box.addEventListener('click', async (e) => {
    const row = e.target.closest('.author')
    const find = e.target.closest('[data-ror-find]')
    const pick = e.target.closest('[data-ror-pick]')
    if (pick) {
      const place = JSON.parse(pick.dataset.rorPick)
      part(row, 'author_affiliation').value = place.name
      part(row, 'author_ror').value = place.id
      const country = part(row, 'author_country')
      if (!country.value) country.value = place.country
      row.querySelector('[data-ror-list]').replaceChildren()
      const status = row.querySelector('[data-ror-status]')
      status.textContent = `${say('Chosen:')} ${place.name}`
      country.dispatchEvent(new Event('input', { bubbles: true }))
      row.querySelector('[data-ror-find]').focus()
      return
    }
    if (!find) return
    const status = row.querySelector('[data-ror-status]')
    const list = row.querySelector('[data-ror-list]')
    list.replaceChildren()
    status.textContent = say('Please wait…')
    find.disabled = true
    try {
      const r = await fetch(`/ror?${new URLSearchParams({ q: part(row, 'author_affiliation').value })}`, { headers: { 'x-form': '1' } })
      const places = await r.json()
      if (!r.ok) throw new Error(places.error)
      status.textContent = places.length ? say('Choose the right one:') : say('Nothing was found. Try the full English name, or leave the ROR ID empty.')
      list.append(...places.map((p) => {
        const item = document.createElement('li')
        const button = document.createElement('button')
        button.type = 'button'
        button.className = 'button quiet small'
        button.dataset.rorPick = JSON.stringify(p)
        button.textContent = [p.name, p.town, p.country].filter(Boolean).join(', ')
        item.append(button)
        return item
      }))
    } catch (error) { status.textContent = error instanceof SyntaxError || error instanceof TypeError ? say('The connection failed. Nothing you typed was lost; please try again.') : error.message }
    find.disabled = false
  })
})

// Board: dropping a card presses the same button as its Move menu
const board = document.querySelector('[data-board]')
if (board) {
  const message = document.querySelector('[data-board-message]')
  let card = null
  const buttonFor = (column) => card && all('.move button', card).find((b) => b.value === column.dataset.column)
  const clear = () => all('.can-drop, .over', board).forEach((x) => x.classList.remove('can-drop', 'over'))
  board.addEventListener('dragstart', (e) => {
    card = e.target.closest('li[draggable]')
    if (!card) return
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', card.querySelector('h3').textContent)
    all('[data-column]', board).forEach((c) => c.classList.toggle('can-drop', !!buttonFor(c)))
  })
  board.addEventListener('dragover', (e) => {
    const column = e.target.closest('[data-column]')
    if (!card || !column) return
    e.preventDefault()
    all('.over', board).forEach((x) => x !== column && x.classList.remove('over'))
    if (buttonFor(column)) column.classList.add('over')
  })
  board.addEventListener('dragend', () => { clear(); card = null })
  board.addEventListener('drop', (e) => {
    const column = e.target.closest('[data-column]')
    if (!card || !column) return
    e.preventDefault()
    const button = buttonFor(column)
    message.hidden = true
    if (button) { card.querySelector('.move').open = true; button.click(); return }
    if (column.contains(card)) return
    message.textContent = `This submission cannot move to "${column.dataset.column}". Its Move menu shows where it can go.`
    message.hidden = false
    message.focus()
  })
}

// The form that a link asked for
const wanted = document.querySelector('[data-go]')
if (wanted) {
  wanted.scrollIntoView({ block: 'start' })
  wanted.querySelector('input:not([type=hidden]), select, textarea')?.focus({ preventScroll: true })
}

// Letters: a decision starts from one, and nothing the editor wrote is lost without asking
all('[data-letters]').forEach((box) => {
  const form = box.closest('form')
  const choice = box.querySelector('select')
  const message = form.elements.message
  let inserted = ''
  box.hidden = false
  choice.addEventListener('change', () => {
    const letter = choice.selectedOptions[0]
    if (!choice.value) return
    if (message.value.trim() && message.value !== inserted && !confirm('Replace the message you have written with this letter?')) { choice.value = ''; return }
    message.value = inserted = letter.dataset.body
    form.elements.decision.value = letter.dataset.decision
    message.dispatchEvent(new Event('input', { bubbles: true }))
    // Straight to the first part that needs the editor's own words
    const from = message.value.indexOf('[[')
    message.focus()
    if (from >= 0) message.setSelectionRange(from, message.value.indexOf(']]', from) + 2)
  })
})

// Send forms in the background so that an error never clears what was typed.
// Without this script the same forms post normally and show an error page.
document.addEventListener('submit', async (e) => {
  const form = e.target
  if (form.getAttribute('method') !== 'post' || form.hasAttribute('data-plain') || e.submitter?.formTarget) return
  e.preventDefault()
  if (form.dataset.confirm && !confirm(form.dataset.confirm)) return
  if (form.dataset.busy) return
  form.dataset.busy = '1'
  stopSaving.get(form)?.()
  const button = e.submitter
  const label = button?.textContent
  // Read the fields before disabling the button, which may carry a value itself
  const data = new FormData(form, button)
  // Known at once, without sending the file
  const large = [...data.values()].some((v) => v instanceof File && v.size > 1024 * 1024)
  if (button) { button.disabled = true; button.textContent = say('Please wait…') }
  let message = say('The connection failed. Nothing you typed was lost; please try again.')
  if (large) message = say('The file is larger than 1 MB.')
  else try {
    const plain = ![...data.values()].some((v) => v instanceof File)
    // Not form.action: a button with the name "action" would stand in its place
    const response = await fetch(e.submitter?.getAttribute('formaction') || form.getAttribute('action') || location.pathname + location.search, { method: 'POST', body: plain ? new URLSearchParams(data) : data, headers: { 'x-form': '1' } })
    if (response.ok) { location.assign(response.url); return }
    message = (await response.json()).error
  } catch { /* keep the message */ }
  // A check for people counts once
  if (data.get('cf-turnstile-response')) window.turnstile?.reset()
  delete form.dataset.busy
  if (button) { button.disabled = false; button.textContent = label }
  let box = form.querySelector('.form-error')
  if (!box) { box = document.createElement('p'); box.className = 'form-error'; box.setAttribute('role', 'alert'); box.tabIndex = -1; form.prepend(box) }
  box.textContent = message
  box.focus()
})

// Compare final PDFs with their articles, one after the other
const checks = all('[data-pdf-check]')
if (checks.length) (async () => {
  for (const box of checks) {
    const run = async () => {
      const status = box.querySelector('[role=status]')
      status.textContent = 'Reading the PDF…'
      try {
        const { readPdf } = await import('/pdfcheck.js')
        const body = new FormData()
        body.set('file', box.dataset.file)
        body.set('found', JSON.stringify(await readPdf(`/files/${box.dataset.file}`)))
        const r = await fetch(box.dataset.pdfCheck, { method: 'POST', body, headers: { 'x-form': '1' } })
        if (!r.ok) throw new Error((await r.json()).error)
        box.innerHTML = await r.text()
      } catch (e) { status.textContent = `The PDF could not be checked. ${e.message}` }
    }
    box.addEventListener('click', (e) => { if (e.target.closest('[data-check-again]')) run() })
    if (box.dataset.auto) await run()
  }
})()
// Integrity checks: the browser reads the manuscript, and the site keeps the findings
all('[data-scan]').forEach((box) => {
  const button = box.querySelector('[data-scan-start]')
  const status = box.querySelector('[role=status]')
  button.hidden = false
  status.textContent = ''
  button.addEventListener('click', async () => {
    button.disabled = true
    const tell = (x) => { status.textContent = x }
    try {
      tell('Opening the file…')
      const { scan } = await import('/integrity.js')
      const file = await fetch(`/files/${box.dataset.file}`)
      if (!file.ok) throw new Error('The file could not be opened.')
      const found = await scan(await file.arrayBuffer(), box.dataset.name, tell)
      const r = await fetch(box.dataset.scan, { method: 'POST', body: new URLSearchParams({ file: box.dataset.file, found: JSON.stringify(found) }), headers: { 'x-form': '1' } })
      if (!r.ok) throw new Error((await r.json()).error)
      location.reload()
    } catch (e) { tell(`The manuscript could not be checked. ${e.message}`); button.disabled = false }
  })
})
all('[data-print]').forEach((b) => b.addEventListener('click', () => print()))

// The app: opens public pages without a connection, and can be installed
navigator.serviceWorker?.register('/sw.js').catch(() => { /* the site works without it */ })
const offer = document.querySelector('[data-app]')
const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone
if (offer && !installed) {
  const [button, ios] = [offer.querySelector('button'), offer.querySelector('[data-app-ios]')]
  let ask
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); ask = e; offer.hidden = false })
  addEventListener('appinstalled', () => { offer.hidden = true })
  // Apple has no question to show, only a menu
  if (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) offer.hidden = false
  button.addEventListener('click', async () => {
    if (!ask) { ios.hidden = false; return }
    ask.prompt()
    // The question can be shown once
    await ask.userChoice
    ask = null
    offer.hidden = true
  })
}
const line = document.createElement('p')
line.className = 'connection'
line.setAttribute('role', 'status')
document.body.append(line)
let away
const connection = () => {
  if (navigator.onLine) { line.textContent = away ? say('You are online again.') : ''; if (away) setTimeout(() => { if (navigator.onLine) line.textContent = '' }, 4000) } else line.textContent = say('You are offline. Pages and articles you opened before can still be read.')
  away = !navigator.onLine
}
for (const x of ['online', 'offline']) addEventListener(x, connection)
connection()

// The page without a connection lists what was kept
const keptList = document.querySelector('[data-kept]')
if (keptList) {
  document.querySelector('[data-again]').addEventListener('click', () => location.reload())
  addEventListener('online', () => { if (location.pathname !== '/offline') location.reload() })
  const store = await self.caches?.open('journal-pages-1').catch(() => null)
  for (const request of (await store?.keys() ?? []).reverse().slice(0, 40)) {
    const answer = await store.match(request)
    if (!answer?.headers.get('content-type')?.startsWith('text/html')) continue
    const title = new DOMParser().parseFromString(await answer.text(), 'text/html').title.split(' | ')[0]
    const link = Object.assign(document.createElement('a'), { href: request.url, textContent: title, dir: 'auto' })
    const item = document.createElement('li')
    item.append(link)
    keptList.append(item)
  }
}
