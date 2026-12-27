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
    sending = new AbortController()
    const { signal } = sending
    let saved = false
    // A page that is closing can still send up to 64 KB
    try { saved = (await fetch(address, { method: 'POST', body, signal, headers: { 'x-form': '1' }, keepalive: leaving && String(body).length < 60_000 })).status === 204 } catch { /* told below */ }
    if (signal.aborted) return
    status.textContent = saved ? say('Draft saved at {time}.').replace('{time}', new Date().toLocaleTimeString(root.lang === 'ur' ? 'ur-PK' : 'en-GB', { hour: '2-digit', minute: '2-digit' })) : say('The draft could not be saved. Please keep a copy of your text.')
    if (saved) remove.hidden = false
  }
  form.addEventListener('input', (e) => { if (e.target.type !== 'file') timer ||= setTimeout(save, 4000) })
  // Added and removed authors change the form without typing
  form.addEventListener('click', (e) => { if (e.target.closest('[data-add], [data-remove]')) timer ||= setTimeout(save, 4000) })
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && timer) save(true) })
  stopSaving.set(form, () => { clearTimeout(timer); timer = 0; sending?.abort() })
  remove.addEventListener('click', async () => {
    if (!confirm(say('Delete this draft and start again?'))) return
    stopSaving.get(form)()
    try { if ((await fetch(`${address}/delete`, { method: 'POST', body: new URLSearchParams(), headers: { 'x-form': '1' } })).status === 204) location.reload() } catch { /* the draft stays */ }
  })
})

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
  if (form.method !== 'post' || form.hasAttribute('data-plain') || e.submitter?.formTarget) return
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
    const response = await fetch(form.action, { method: 'POST', body: plain ? new URLSearchParams(data) : data, headers: { 'x-form': '1' } })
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
