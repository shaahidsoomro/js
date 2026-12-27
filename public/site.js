const root = document.documentElement
/** The phrase in the page's language. */
const phrases = JSON.parse(document.body.dataset.phrases ?? '{}')
const say = (text) => phrases[text] ?? text
const all = (selector, scope = document) => [...scope.querySelectorAll(selector)]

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

// Send forms in the background so that an error never clears what was typed.
// Without this script the same forms post normally and show an error page.
document.addEventListener('submit', async (e) => {
  const form = e.target
  if (form.method !== 'post' || form.hasAttribute('data-plain') || e.submitter?.formTarget) return
  e.preventDefault()
  if (form.dataset.confirm && !confirm(form.dataset.confirm)) return
  if (form.dataset.busy) return
  form.dataset.busy = '1'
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
  delete form.dataset.busy
  if (button) { button.disabled = false; button.textContent = label }
  let box = form.querySelector('.form-error')
  if (!box) { box = document.createElement('p'); box.className = 'form-error'; box.setAttribute('role', 'alert'); box.tabIndex = -1; form.prepend(box) }
  box.textContent = message
  box.focus()
})
