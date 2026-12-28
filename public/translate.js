// Translates a public page inside the reader's browser, with the open-source engine of Firefox Translations.
// Nothing on the page is sent anywhere. The language file is fetched once from this site and kept in the browser.
const RTL = ['ar', 'fa', 'ur']
const phrases = JSON.parse(document.body.dataset.phrases ?? '{}')
const say = (text) => phrases[text] ?? text
/** Words that the engine gets wrong when they stand alone, such as "issue". */
const TERMS = ['Current', 'Current issue', 'Archive', 'Announcements', 'Editorial board', 'About', 'Search', 'Read', 'Publish', 'Contact', 'Abstract', 'Keywords', 'References', 'Calls for papers', 'Issue', 'Cite', 'Cite this article', 'How to cite', 'First issue', 'In this issue', 'View all issues', 'New issues by email', 'Published issues', 'Abstract views', 'Views', 'Downloads', 'views', 'downloads']
const WORDS = {
  ar: ['العدد الحالي', 'العدد الحالي', 'الأرشيف', 'الإعلانات', 'هيئة التحرير', 'عن المجلة', 'بحث', 'اقرأ', 'انشر', 'اتصل بنا', 'الملخص', 'الكلمات المفتاحية', 'المراجع', 'دعوات لتقديم الأبحاث', 'العدد', 'استشهد', 'استشهد بهذا المقال', 'كيفية الاستشهاد', 'العدد الأول', 'في هذا العدد', 'عرض جميع الأعداد', 'الأعداد الجديدة بالبريد الإلكتروني', 'الأعداد المنشورة', 'مشاهدات الملخص', 'المشاهدات', 'التنزيلات', 'مشاهدة', 'تنزيل'],
  fa: ['شماره جاری', 'شماره جاری', 'بایگانی', 'اطلاعیه‌ها', 'هیئت تحریریه', 'درباره مجله', 'جستجو', 'خواندن', 'انتشار', 'تماس', 'چکیده', 'کلیدواژه‌ها', 'منابع', 'فراخوان مقاله', 'شماره', 'استناد', 'استناد به این مقاله', 'نحوه استناد', 'نخستین شماره', 'در این شماره', 'همه شماره‌ها', 'شماره‌های جدید با ایمیل', 'شماره‌های منتشرشده', 'بازدید چکیده', 'بازدیدها', 'دانلودها', 'بازدید', 'دانلود'],
  tr: ['Güncel sayı', 'Güncel sayı', 'Arşiv', 'Duyurular', 'Yayın kurulu', 'Hakkında', 'Ara', 'Oku', 'Yayımla', 'İletişim', 'Özet', 'Anahtar kelimeler', 'Kaynakça', 'Makale çağrıları', 'Sayı', 'Alıntıla', 'Bu makaleyi alıntıla', 'Nasıl alıntılanır', 'İlk sayı', 'Bu sayıda', 'Tüm sayıları gör', 'E-postayla yeni sayılar', 'Yayımlanan sayılar', 'Özet görüntüleme', 'Görüntüleme', 'İndirme', 'görüntüleme', 'indirme'],
  zh: ['当期', '当期目录', '过刊', '公告', '编委会', '关于', '搜索', '阅读', '发表', '联系我们', '摘要', '关键词', '参考文献', '征稿启事', '期', '引用', '引用本文', '引用格式', '创刊号', '本期内容', '查看所有期次', '通过电子邮件接收新刊', '已出版期数', '摘要浏览量', '浏览量', '下载量', '次浏览', '次下载'],
  fr: ['Numéro actuel', 'Numéro actuel', 'Archives', 'Annonces', 'Comité de rédaction', 'À propos', 'Rechercher', 'Lire', 'Publier', 'Contact', 'Résumé', 'Mots-clés', 'Références', 'Appels à contributions', 'Numéro', 'Citer', 'Citer cet article', 'Comment citer', 'Premier numéro', 'Dans ce numéro', 'Voir tous les numéros', 'Nouveaux numéros par e-mail', 'Numéros publiés', 'Consultations du résumé', 'Consultations', 'Téléchargements', 'consultations', 'téléchargements'],
  es: ['Número actual', 'Número actual', 'Archivo', 'Anuncios', 'Consejo editorial', 'Acerca de', 'Buscar', 'Leer', 'Publicar', 'Contacto', 'Resumen', 'Palabras clave', 'Referencias', 'Convocatorias de artículos', 'Número', 'Citar', 'Citar este artículo', 'Cómo citar', 'Primer número', 'En este número', 'Ver todos los números', 'Nuevos números por correo', 'Números publicados', 'Visitas al resumen', 'Visitas', 'Descargas', 'visitas', 'descargas'],
  de: ['Aktuelle Ausgabe', 'Aktuelle Ausgabe', 'Archiv', 'Mitteilungen', 'Redaktionsbeirat', 'Über uns', 'Suche', 'Lesen', 'Veröffentlichen', 'Kontakt', 'Zusammenfassung', 'Schlüsselwörter', 'Literatur', 'Aufrufe für Beiträge', 'Ausgabe', 'Zitieren', 'Diesen Artikel zitieren', 'Zitierweise', 'Erste Ausgabe', 'In dieser Ausgabe', 'Alle Ausgaben ansehen', 'Neue Ausgaben per E-Mail', 'Erschienene Ausgaben', 'Aufrufe der Zusammenfassung', 'Aufrufe', 'Downloads', 'Aufrufe', 'Downloads'],
  ru: ['Текущий выпуск', 'Текущий выпуск', 'Архив', 'Объявления', 'Редакционная коллегия', 'О журнале', 'Поиск', 'Читать', 'Публикация', 'Контакты', 'Аннотация', 'Ключевые слова', 'Литература', 'Приглашения к публикации', 'Выпуск', 'Цитировать', 'Цитировать эту статью', 'Как цитировать', 'Первый выпуск', 'В этом выпуске', 'Все выпуски', 'Новые выпуски по почте', 'Опубликованные выпуски', 'Просмотры аннотаций', 'Просмотры', 'Загрузки', 'просмотров', 'загрузок'],
  bn: ['বর্তমান সংখ্যা', 'বর্তমান সংখ্যা', 'আর্কাইভ', 'ঘোষণা', 'সম্পাদনা পরিষদ', 'পরিচিতি', 'অনুসন্ধান', 'পড়ুন', 'প্রকাশ করুন', 'যোগাযোগ', 'সারসংক্ষেপ', 'মূল শব্দ', 'তথ্যসূত্র', 'প্রবন্ধ আহ্বান', 'সংখ্যা', 'উদ্ধৃত করুন', 'এই প্রবন্ধটি উদ্ধৃত করুন', 'যেভাবে উদ্ধৃত করবেন', 'প্রথম সংখ্যা', 'এই সংখ্যায়', 'সব সংখ্যা দেখুন', 'ইমেইলে নতুন সংখ্যা', 'প্রকাশিত সংখ্যা', 'সারসংক্ষেপ দেখা হয়েছে', 'দেখা হয়েছে', 'ডাউনলোড', 'বার দেখা', 'ডাউনলোড'],
  hi: ['वर्तमान अंक', 'वर्तमान अंक', 'अभिलेखागार', 'घोषणाएँ', 'संपादकीय मंडल', 'परिचय', 'खोजें', 'पढ़ें', 'प्रकाशित करें', 'संपर्क', 'सारांश', 'मुख्य शब्द', 'संदर्भ', 'शोध-पत्र आमंत्रण', 'अंक', 'उद्धृत करें', 'इस लेख को उद्धृत करें', 'उद्धरण कैसे दें', 'पहला अंक', 'इस अंक में', 'सभी अंक देखें', 'ईमेल से नए अंक', 'प्रकाशित अंक', 'सारांश देखे गए', 'देखे गए', 'डाउनलोड', 'बार देखा गया', 'डाउनलोड'],
  id: ['Edisi terkini', 'Edisi terkini', 'Arsip', 'Pengumuman', 'Dewan redaksi', 'Tentang', 'Cari', 'Baca', 'Terbitkan', 'Kontak', 'Abstrak', 'Kata kunci', 'Daftar pustaka', 'Panggilan naskah', 'Edisi', 'Kutip', 'Kutip artikel ini', 'Cara mengutip', 'Edisi pertama', 'Dalam edisi ini', 'Lihat semua edisi', 'Edisi baru lewat email', 'Edisi terbit', 'Abstrak dilihat', 'Dilihat', 'Unduhan', 'kali dilihat', 'unduhan'],
}

// ---------- The engine ----------
async function languageFile(code, progress) {
  const index = await (await fetch('/languages/index.json')).json()
  const { parts, size, files } = index[code]
  const store = await self.caches?.open('journal-languages').catch(() => null)
  let loaded = 0
  const read = async (name) => {
    const url = new URL(`/languages/${name}`, location.origin).href
    const kept = await store?.match(url)
    const answer = kept ?? await fetch(url)
    if (!answer.ok) throw new Error(`${name}: ${answer.status}`)
    const chunks = []
    const reader = answer.body.getReader()
    for (let x = await reader.read(); !x.done; x = await reader.read()) { chunks.push(x.value); loaded += x.value.length; progress(loaded / size) }
    const blob = new Blob(chunks)
    // A full disk only means that the file is fetched again next time
    if (!kept) await store?.put(url, new Response(blob)).catch(() => {})
    return blob
  }
  const all = []
  for (const name of parts) all.push(await read(name))
  for (const old of await store?.keys() ?? []) { const name = old.url.split('/').pop(); if (name.startsWith(`${code}-`) && !parts.includes(name)) await store.delete(old) }
  const data = await new Response(new Blob(all).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
  const part = (name) => data.slice(files[name][0], files[name][0] + files[name][1])
  return { model: part('model'), shortlist: part('lexicalShortlist'), vocabs: files.vocab ? [part('vocab')] : [part('srcVocab'), part('trgVocab')] }
}

async function start(code, progress) {
  const buffers = await languageFile(code, progress)
  const worker = new Worker('/languages/engine/translator-worker.js')
  const waiting = new Map()
  let last = 0
  worker.addEventListener('message', ({ data }) => { const [done, fail] = waiting.get(data.id); waiting.delete(data.id); data.error ? fail(new Error(data.error.message)) : done(data.result) })
  worker.addEventListener('error', (e) => { for (const [, fail] of waiting.values()) fail(new Error(e.message)) })
  const call = (name, ...args) => new Promise((done, fail) => { waiting.set(++last, [done, fail]); worker.postMessage({ id: last, name, args }) })
  await call('initialize', { cacheSize: 0 })
  await call('loadTranslationModel', { from: 'en', to: code }, buffers)
  return { stop: () => worker.terminate(), run: async (texts) => (await call('translate', { models: [{ from: 'en', to: code }], texts })).map((x) => x.target.text) }
}

// ---------- The page ----------
const SKIP = 'time, script, style, svg, template, iframe, textarea, input, select, code, .mono, [translate="no"], [lang]:not([lang="en"])'
/** Inside something to leave alone. The language of the whole page does not count. */
const isSkipped = (el) => ![null, document.documentElement].includes(el.closest(SKIP))
const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
/** Text that is English, and not an address, a number or an abbreviation. */
const words = (s) => /[a-z]{2}/.test(s) && !/^\s*Vol\. \d+ No\. \d+( \(\d+\))?\s*$/.test(s) && !/^\s*\S*[@/]\S*\s*$/.test(s) && (s.match(/[A-Za-z]/g)?.length ?? 0) > (s.match(/[^\x00-\u024f\u2000-\u20ff]/g)?.length ?? 0)
// "Call for Papers" opens many announcements, and an engine makes a telephone call of it
const CALL = /^(\s*)(call for papers\b[:\s]*)/i
const CALLS = { ar: 'دعوة لتقديم الأبحاث', fa: 'فراخوان مقاله', tr: 'Makale çağrısı', zh: '征稿启事', fr: 'Appel à contributions', es: 'Convocatoria de artículos', de: 'Aufruf zur Einreichung von Beiträgen', ru: 'Приглашение к публикации', bn: 'প্রবন্ধ আহ্বান', hi: 'शोध-पत्र आमंत्रण', id: 'Panggilan naskah', ur: 'مقالات کی دعوت' }
/** On an Urdu page: a sentence that is already Urdu, though it may hold an English name. */
const isUrdu = (el) => document.documentElement.lang === 'ur' && (el.textContent.match(/[\u0600-\u06ff]/g)?.length ?? 0) > (el.textContent.match(/[A-Za-z]/g)?.length ?? 0)
const isInline = (el) => el.localName === 'br' || (getComputedStyle(el).display.startsWith('inline') && [...el.children].every(isInline))

/** Words in another script than English inside an English text, such as a country in Urdu, are set apart so that the engine never sees them. */
function setApart(root) {
  const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const calls = []
  while (texts.nextNode()) if (CALL.test(texts.currentNode.data) && !isSkipped(texts.currentNode.parentElement)) calls.push(texts.currentNode)
  for (const node of calls) {
    const [, space, phrase] = node.data.match(CALL)
    const span = document.createElement('span')
    span.dataset.call = ''
    span.translate = false
    span.textContent = phrase
    node.replaceWith(space, span, node.data.slice(space.length + phrase.length))
  }
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const mixed = []
  while (walk.nextNode()) if (words(walk.currentNode.data) && /[^\x00-\u02ff\u1e00-\u20ff]/.test(walk.currentNode.data) && !isSkipped(walk.currentNode.parentElement) && !isUrdu(walk.currentNode.parentElement)) mixed.push(walk.currentNode)
  for (const node of mixed) node.replaceWith(...node.data.split(/([^\x00-\u02ff\u1e00-\u20ff]+(?:\s+[^\x00-\u02ff\u1e00-\u20ff]+)*)/).filter(Boolean).map((part) => {
    if (!/[^\x00-\u02ff\u1e00-\u20ff]/.test(part)) return part
    const span = document.createElement('span')
    span.textContent = part
    return span
  }))
}
function collect(root) {
  setApart(root)
  const units = []
  const visit = (el) => {
    if (!el.closest('[translate="no"]')) for (const name of ['aria-label', 'placeholder', 'title']) if (words(el.getAttribute(name) ?? '')) units.push({ el, name })
    if (el.matches(SKIP)) return
    const texts = [...el.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE && words(n.data))
    if (texts.length && isUrdu(el) && [...el.children].every(isInline)) return
    if (texts.length && [...el.children].every(isInline) && !(texts.length === 1 && TERMS.includes(texts[0].data.trim()))) units.push({ el })
    else { texts.forEach((node) => units.push({ node })); [...el.children].forEach(visit) }
  }
  visit(root)
  return units
}
/** What the engine gets. Elements inside the text become numbered tags, so that they can be put back. */
function write(unit) {
  if (unit.name) return { text: unit.el.getAttribute(unit.name), html: false }
  if (unit.node) return { text: unit.node.data.replace(/\s+/g, ' ').trim(), html: false }
  unit.inner = []
  const keep = getComputedStyle(unit.el).whiteSpace.startsWith('pre')
  const inside = (el) => [...el.childNodes].map((n) => {
    if (n.nodeType === Node.TEXT_NODE) return escape(keep ? n.data : n.data.replace(/\s+/g, ' '))
    if (n.nodeType !== Node.ELEMENT_NODE) return ''
    const id = unit.inner.push({ el: n, whole: n.matches(SKIP) || !words(n.textContent) }) - 1
    return n.localName === 'br' ? `<br id="${id}">` : unit.inner[id].whole ? `<img id="${id}">` : `<b id="${id}">${inside(n)}</b>`
  }).join('')
  return { text: inside(unit.el).trim(), html: true }
}
/** The text is no longer English, so it is not announced or styled as English. */
const relabel = (unit, code) => { const el = (unit.el ?? unit.node.parentElement)?.closest('[lang="en"]'); if (el && el !== document.documentElement) el.lang = code; (unit.el ?? unit.node.parentElement)?.closest('[dir="auto"]')?.setAttribute('dir', RTL.includes(code) ? 'rtl' : 'ltr') }
/** Puts a translation in. Answers false when a link or button would lose its text. The page's own elements are kept, and only text comes from the engine. */
function place(unit, text) {
  if (unit.name) unit.el.setAttribute(unit.name, text)
  else if (unit.node) unit.node.data = `${/^\s/.test(unit.node.data) ? ' ' : ''}${text}${/\s$/.test(unit.node.data) ? ' ' : ''}`
  else {
    const parsed = new DOMParser().parseFromString(text, 'text/html').body
    if (unit.inner.some(({ whole }, i) => !(whole ? parsed.querySelector(`[id="${i}"]`) : parsed.querySelector(`[id="${i}"]`)?.textContent.trim()))) return false
    const used = new Set()
    const build = (from) => [...from.childNodes].map((n) => {
      if (n.nodeType === Node.TEXT_NODE) return document.createTextNode(n.data)
      const known = unit.inner[Number(n.id)]
      const children = build(n)
      if (!known) return children
      if (used.has(n.id)) { if (known.whole) return []; const copy = known.el.cloneNode(false); copy.removeAttribute('id'); copy.append(...children); return copy }
      used.add(n.id)
      if (!known.whole) known.el.replaceChildren(...children)
      return known.el
    }).flat(Infinity)
    unit.el.replaceChildren(...build(parsed))
  }
  return true
}
const pieces = (el) => { const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); const found = []; while (walk.nextNode()) if (words(walk.currentNode.data) && !isSkipped(walk.currentNode.parentElement)) found.push({ node: walk.currentNode }); return found }

function remember(code) { try { code ? localStorage.setItem('journal-language', code) : localStorage.removeItem('journal-language') } catch { /* this page only */ } }

export async function translate(code) {
  // The journal writes its menus in Urdu itself. Only the texts that exist in English alone are left for the engine
  const urdu = code === 'ur'
  const chosen = document.querySelector(`[data-language="${code}"]`)
  const main = document.getElementById('main')
  const around = () => [...document.body.children].filter((el) => el !== main && el.localName !== 'dialog' && !el.matches('.translated')).flatMap(collect)
  if ((!urdu && !chosen) || document.querySelector('.translated') || (urdu && !collect(main).length && !around().length)) return
  const bar = document.createElement('div')
  bar.className = 'translated'
  bar.innerHTML = '<p role="status"></p><progress max="1" value="0"></progress><button type="button" class="button quiet small"></button>'
  const [text, meter, back] = bar.children
  back.textContent = urdu ? say('Show the original texts') : 'Show the English page'
  text.textContent = urdu ? say('Translating the texts that are only in English. The first time takes longer, because a language file is downloaded.') : `Preparing ${chosen.textContent}. The first time takes longer, because a language file is downloaded.`
  back.addEventListener('click', () => { remember(urdu ? 'original' : ''); location.reload() })
  // On an Urdu page that is written by hand, only the news or the footer may need the engine. That needs no note
  if (!urdu || collect(main).length) main.before(bar)
  let engine
  try {
    engine = await start(code, (part) => { meter.value = part })
    text.textContent = urdu ? say('Some texts on this page are translated by machine and can contain mistakes. If they differ, the English page is correct.') : 'This is a machine translation and can contain mistakes. If the two differ, the English page is correct.'
    const glossary = Object.fromEntries(TERMS.map((term, i) => [term, WORDS[code]?.[i]]))
    // The page itself first, then what surrounds it
    let units = [...collect(bar), ...collect(main), ...around()]
    document.documentElement.lang = code
    document.documentElement.dir = RTL.includes(code) ? 'rtl' : 'ltr'
    for (const time of document.querySelectorAll('time')) if (words(time.textContent)) time.textContent = new Date(time.dateTime).toLocaleDateString(`${code}-u-ca-gregory-nu-latn`, { dateStyle: 'long', timeZone: 'UTC' })
    const total = units.length
    for (let done = 0; units.length; done += 12) {
      const some = units.splice(0, 12).filter((unit) => {
        const own = unit.node && glossary[unit.node.data.trim()]
        if (own) place(unit, own)
        return !own
      })
      const answers = await engine.run(some.map(write))
      some.forEach((unit, i) => { if (place(unit, answers[i])) relabel(unit, code); else units.push(...pieces(unit.el)) })
      meter.value = Math.min(1, done / total)
    }
    for (const span of document.querySelectorAll('[data-call]')) { span.textContent = CALLS[code] + span.textContent.match(/[:\s]*$/)[0]; span.lang = code }
    // A title that is already Urdu only carries the English name of the journal
    if (words(document.title) && !(urdu && /[\u0600-\u06ff]/.test(document.title))) {
      const [start = ''] = document.title.match(CALL) ?? []
      document.title = (start && CALLS[code] + start.match(/[:\s]*$/)[0]) + (await engine.run([{ text: document.title.slice(start.length), html: false }]))[0]
    }
    document.querySelectorAll('[data-english-only]').forEach((el) => el.remove())
    if (!urdu) remember(code)
  } catch (e) {
    console.error(e)
    if (!urdu) {
      remember('')
      document.documentElement.lang = 'en'
      document.documentElement.dir = 'ltr'
    }
    text.textContent = urdu ? say('The remaining English texts could not be translated. Please reload the page and try again, or use a newer browser.') : 'The translation did not work in this browser. Please reload the page and try again, or use a newer browser.'
  }
  document.documentElement.dataset.translated = code
  meter.remove()
  engine?.stop()
}
