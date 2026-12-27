// Integrity checks of a manuscript, in the editor's browser. Text and pictures are compared here; only the findings go to the site, and nothing goes anywhere else.
import { labelled, pdf, unzip, word } from './autofill.js'

// ---------- Text ----------
const LEFT = [
  ['A chatbot speaking about itself', /\bas an? (?:AI|artificial intelligence)(?: language)? (?:model|assistant)\b/i],
  ['A chatbot speaking about its knowledge', /\b(?:as of my (?:last|latest) (?:knowledge )?update|my knowledge cut-?off|I (?:do not|don['’]t) have access to real-time)\b/i],
  ['An answer to a request', /(?:^|[.!?]\s)(?:Certainly|Sure|Of course|Absolutely)[!,]\s*(?:here|below|I)\b/i],
  ['An answer to a request', /\bhere(?:['’]s| is) (?:a|an|the|your) (?:revised|rewritten|improved|polished|possible|more (?:formal|academic|concise)) (?:version|paragraph|text|introduction|abstract)\b/i],
  ['An offer of help', /\b(?:I hope this helps|let me know if you(?:['’]d| would)? (?:like|need|want)|would you like me to)\b/i],
  ['A refusal', /\bI(?:['’]m| am) (?:sorry|unable)[^.]{0,40}\b(?:cannot|can['’]t|to (?:provide|fulfil|assist|generate))\b/i],
  ['A button of a chatbot page', /\bregenerate response\b/i],
  ['A mark of a chatbot’s source', /(?:oaicite|contentReference|turn\d+(?:search|view|news)\d+|utm_source=(?:chatgpt|openai|copilot|perplexity)|citeturn\d)/i],
  ['A gap to be filled in', /\[(?:insert|add|your|provide)\b[^\]]{2,80}\]/i],
]
const STYLE = 'delv(?:e|es|ed|ing)|underscor(?:e|es|ed|ing)|intricate(?:ly)?|intricac(?:y|ies)|pivotal|multifaceted|tapestry|meticulous(?:ly)?|commendable|showcas(?:e|es|ed|ing)|testament|realms?|garner(?:s|ed|ing)?|bolster(?:s|ed|ing)?|seamless(?:ly)?|transformative|groundbreaking|noteworthy|invaluable|holistic(?:ally)?|nuanced|interplay|fostering|harness(?:es|ed|ing)?|navigating|landscape|paramount|embark(?:s|ed|ing)?|unwavering|ever-evolving|vibrant|profound(?:ly)?|enduring|leverag(?:e|es|ed|ing)|crucial(?:ly)?'
/** Known terms, and the nonsense that programs for disguising copied text make of them. */
const TORTURED = {
  'counterfeit consciousness': 'artificial intelligence', 'man-made brainpower': 'artificial intelligence', 'profound learning': 'deep learning', 'profound neural organization': 'deep neural network', 'neural organization': 'neural network', 'fake neural': 'artificial neural', 'colossal information': 'big data', 'huge information': 'big data', 'enormous information': 'big data', 'information mining': 'data mining', 'information stockroom': 'data warehouse', 'arbitrary woodland': 'random forest', 'irregular timberland': 'random forest', 'irregular backwoods': 'random forest', 'choice tree': 'decision tree', 'credulous bayes': 'naive Bayes', 'bolster vector machine': 'support vector machine', 'haze figuring': 'fog computing', 'distributed figuring': 'cloud computing', 'mean square blunder': 'mean square error', 'flag to clamor': 'signal to noise', 'flag to commotion': 'signal to noise', 'bosom malignancy': 'breast cancer', 'bosom peril': 'breast cancer', 'lung disappointment': 'lung failure', 'kidney disappointment': 'kidney failure', 'heart disappointment': 'heart failure', 'invulnerable framework': 'immune system', 'web of things gadgets': 'Internet of Things devices',
  'subjective examination strategy': 'qualitative research method', 'subjective exploration': 'qualitative research', 'quantitative exploration technique': 'quantitative research method', 'semi-organized meeting': 'semi-structured interview', 'semi-organized meetings': 'semi-structured interviews', 'center gathering': 'focus group', 'center gatherings': 'focus groups', 'writing survey': 'literature review', 'contextual investigation strategy': 'case study method', 'social capital hypothesis of': 'social capital theory of', 'grounded hypothesis': 'grounded theory', 'member perception': 'participant observation', 'member observation': 'participant observation', 'relapse examination': 'regression analysis', 'relapse investigation': 'regression analysis', 'fluctuation examination': 'analysis of variance', 'gross homegrown item': 'gross domestic product', 'gross homegrown product': 'gross domestic product', 'unfamiliar direct speculation': 'foreign direct investment', 'worldwide warming': 'global warming', 'environmental change hypothesis': 'climate change theory', 'common liberties': 'human rights', 'psychological well-being problems of labor': 'mental health problems of work', 'web-based media': 'social media', 'online media stages': 'social media platforms', 'sexual orientation balance': 'gender equality', 'sex uniformity': 'gender equality', 'native individuals groups': 'indigenous communities',
}
const RUN = 8
/** A number for each run of eight words; one in sixteen is kept, always the same ones, so two texts can be compared by them. */
export function samples(text) {
  const words = text.toLowerCase().normalize('NFKC').match(/[\p{L}\p{M}\p{N}]+/gu) ?? []
  const out = new Set()
  for (let i = 0; i + RUN <= words.length; i++) {
    let h = 0x811c9dc5
    const run = words.slice(i, i + RUN).join(' ')
    for (let k = 0; k < run.length; k++) h = Math.imul(h ^ run.charCodeAt(k), 0x01000193)
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d); h ^= h >>> 13
    if ((h & 15) === 0) out.add(h >>> 0)
  }
  return [...out].sort((a, b) => a - b).slice(0, 3000)
}
export function readText(paragraphs) {
  const list = paragraphs.map((p) => p.t.replace(/\s+/g, ' ').trim()).filter(Boolean)
  // Everybody's references look alike, so they are left out
  let end = list.length
  list.forEach((t, i) => { const l = labelled(t); if (l?.key === 'refs' && !l.rest && i > list.length / 3) end = i })
  const body = list.slice(0, end)
  const all = body.join('\n')
  const words = all.match(/[\p{L}\p{M}\p{N}’'-]+/gu) ?? []
  const letters = all.match(/\p{L}/gu)?.length ?? 0
  const english = letters > 0 && (all.match(/[a-z]/gi)?.length ?? 0) / letters > 0.8
  const around = (t, at, n) => t.slice(Math.max(0, at - 60), at + n + 100).trim()
  const leftovers = []
  for (const t of list) for (const [what, pattern] of LEFT) { const m = pattern.exec(t); if (m && leftovers.length < 12) leftovers.push({ what, text: around(t, m.index, m[0].length) }) }
  const seen = new Map()
  let count = 0
  if (english) for (const m of all.toLowerCase().matchAll(new RegExp(`\\b(?:${STYLE})\\b`, 'g'))) { count++; seen.set(m[0], (seen.get(m[0]) ?? 0) + 1) }
  const low = all.toLowerCase().replace(/\s+/g, ' ')
  const tortured = Object.entries(TORTURED).filter(([said]) => new RegExp(`\\b${said}\\b`).test(low)).map(([said, means]) => ({ said, means })).slice(0, 20)
  const sizes = body.filter((t) => t.length > 200).join(' ').split(/(?<=[.!?])\s+(?=\p{Lu})/u).map((x) => x.split(' ').length).filter((n) => n > 3)
  const mean = sizes.reduce((a, b) => a + b, 0) / (sizes.length || 1)
  const steady = english && sizes.length >= 60 ? Math.round((Math.sqrt(sizes.reduce((a, b) => a + (b - mean) ** 2, 0) / sizes.length) / mean) * 100) / 100 : 0
  return { words: words.length, english, leftovers, tortured, steady, style: { count, rate: words.length ? Math.round((count / words.length) * 10_000) / 10 : 0, words: [...seen].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([w]) => w) }, text: samples(all) }
}

// ---------- Pictures: { w, h, g }, with one grey value from 0 to 255 for each point ----------
/** Where a point of a square of n lies after a turn: 1 to 3 are quarter turns clockwise, 4 to 7 the same after mirroring left to right. */
const place = (turn, x, y, n) => {
  if (turn > 3) x = n - 1 - x
  for (let k = turn & 3; k > 0; k--) [x, y] = [n - 1 - y, x]
  return [x, y]
}
const shrink = ({ w, h, g }, n) => {
  const out = new Float32Array(n * n)
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const [x0, y0] = [Math.floor((x * w) / n), Math.floor((y * h) / n)]
    // Rounded outwards on both sides, so a turned picture gives the same values
    const [x1, y1] = [Math.ceil(((x + 1) * w) / n), Math.ceil(((y + 1) * h) / n)]
    let sum = 0
    for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) sum += g[j * w + i]
    out[y * n + x] = sum / ((x1 - x0) * (y1 - y0))
  }
  return out
}
const level = (v) => {
  const mean = v.reduce((a, b) => a + b, 0) / v.length
  const out = Float32Array.from(v, (x) => x - mean)
  const size = Math.sqrt(out.reduce((a, b) => a + b * b, 0))
  return { v: size > 0 ? out.map((x) => x / size) : out, spread: size / Math.sqrt(v.length) }
}
/** Charts, tables and logos: most points have one of a few grey values. */
export const isDrawing = ({ g }) => {
  const bins = new Uint32Array(64)
  for (const x of g) bins[Math.min(255, x) >> 2]++
  return [...bins].sort((a, b) => b - a).slice(0, 3).reduce((a, b) => a + b, 0) / g.length > 0.55
}
const N = 48
/** Pairs of pictures that are the same, also when one was turned, mirrored or resized. */
export function same(pictures) {
  const all = pictures.map((p) => ({ ...level(shrink(p, N)), ratio: p.w / p.h, drawing: isDrawing(p) }))
  const out = []
  for (let a = 0; a < all.length; a++) for (let b = a + 1; b < all.length; b++) {
    const [p, q] = [all[a], all[b]]
    if (p.spread < 6 || q.spread < 6) continue
    // Two charts from one template are nearly the same picture, so they have to agree more closely
    const least = p.drawing || q.drawing ? 0.995 : 0.975
    let best = null
    for (let turn = 0; turn < 8; turn++) {
      const ratio = turn & 1 ? 1 / q.ratio : q.ratio
      if (Math.abs(Math.log(p.ratio / ratio)) > 0.12) continue
      let sum = 0
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const [i, j] = place(turn, x, y, N); sum += p.v[y * N + x] * q.v[j * N + i] }
      if (sum >= least && (!best || sum > best.sum + 0.002)) best = { sum, turn }
    }
    if (best) out.push({ a, b, turn: best.turn })
  }
  return out
}
/**
 * Numbers for a photograph that stay the same when it is turned or mirrored; none for charts and flat pictures. Each says which parts are
 * brighter than the average. Saving a picture again can change the closest calls, so these are counted both ways, and one common number is enough.
 */
export function prints(p) {
  if (isDrawing(p)) return []
  const { v, spread } = level(shrink(p, 7))
  if (spread < 10) return []
  const close = [...v.keys()].sort((a, b) => Math.abs(v[a]) - Math.abs(v[b])).slice(0, 2)
  return [...new Set([[], [close[0]], [close[1]], close].map((flip) => smallest(v.map((x, i) => (flip.includes(i) ? -x || -1 : x)))))]
}
const smallest = (v) => {
  let best = Infinity
  for (let turn = 0; turn < 8; turn++) {
    let n = 0
    for (let y = 0; y < 7; y++) for (let x = 0; x < 7; x++) { const [i, j] = place(turn, x, y, 7); n = n * 2 + (v[j * 7 + i] > 0 ? 1 : 0) }
    best = Math.min(best, n)
  }
  return best
}

const B = 16
/**
 * Regions of a photograph that appear in it twice, also turned or mirrored. Small squares with enough detail are looked up in the
 * whole picture; when many neighbouring squares moved in the same way, a region was copied. A repeated pattern, such as cloth or bricks, moves in many ways at once and is not reported.
 */
export function copied({ w, h, g }) {
  const none = { regions: [], pattern: false }
  if (w < 4 * B || h < 4 * B) return none
  const W = w + 1
  const table = (f) => { const t = new Float64Array(W * (h + 1)); for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += f(x, y); t[(y + 1) * W + x + 1] = t[y * W + x + 1] + row } } return t }
  const area = (t, x, y, s) => t[(y + s) * W + x + s] - t[y * W + x + s] - t[(y + s) * W + x] + t[y * W + x]
  const dx = (x, y) => (x > 0 && x < w - 1 ? g[y * w + x + 1] - g[y * w + x - 1] : 0) / 2
  const dy = (x, y) => (y > 0 && y < h - 1 ? g[(y + 1) * w + x] - g[(y - 1) * w + x] : 0) / 2
  const [grey, xx, yy, xy] = [table((x, y) => g[y * w + x]), table((x, y) => dx(x, y) ** 2), table((x, y) => dy(x, y) ** 2), table((x, y) => dx(x, y) * dy(x, y))]
  // Detail in both directions: skies and straight edges look alike everywhere
  const rich = (x, y) => { const [a, b, c] = [area(xx, x, y, B), area(yy, x, y, B), area(xy, x, y, B)]; return (a + b) / 2 - Math.sqrt(((a - b) / 2) ** 2 + c * c) > 25 * B * B }
  const cells = (x, y, out) => { let mean = 0; for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) mean += out[j * 4 + i] = area(grey, x + i * 4, y + j * 4, 4) / 16; return mean / 16 }
  const cols = w - B + 1
  const total = cols * (h - B + 1)
  const code = new Int32Array(total).fill(-1)
  const starts = new Int32Array(65_537)
  const c = new Float32Array(16)
  for (let y = 0; y <= h - B; y++) for (let x = 0; x < cols; x++) {
    if (!rich(x, y)) continue
    const mean = cells(x, y, c)
    let bits = 0
    for (let k = 0; k < 16; k++) if (c[k] > mean) bits |= 1 << k
    code[y * cols + x] = bits
    starts[bits + 1]++
  }
  for (let k = 0; k < 65_536; k++) starts[k + 1] += starts[k]
  const next = starts.slice()
  const spots = new Int32Array(starts[65_536])
  for (let i = 0; i < total; i++) if (code[i] >= 0) spots[next[code[i]]++] = i
  const votes = new Map()
  const d = new Float32Array(16)
  const turned = new Float32Array(16)
  const block = new Float32Array(B * B)
  for (let y = 0; y <= h - B; y += 6) for (let x = 0; x < cols; x += 6) {
    if (code[y * cols + x] < 0) continue
    cells(x, y, c)
    for (let turn = 0; turn < 8; turn++) {
      for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) { const [p, q] = place(turn, i, j, 4); turned[q * 4 + p] = c[j * 4 + i] }
      const a = level(turned)
      let bits = 0
      for (let k = 0; k < 16; k++) if (a.v[k] > 0) bits |= 1 << k
      const [from, to] = [starts[bits], starts[bits + 1]]
      if (to === from || to - from > 1500) continue
      let ready = null
      for (let k = from; k < to; k++) {
        const [u, v] = [spots[k] % cols, Math.floor(spots[k] / cols)]
        if (Math.hypot(u - x, v - y) < B * 1.5) continue
        // The first square has mean 0 and length 1, so this is how well the two agree
        let mean = cells(u, v, d), size = 0, sum = 0
        for (let m = 0; m < 16; m++) { const e = d[m] - mean; size += e * e; sum += a.v[m] * e }
        if (sum < 0.985 * Math.sqrt(size)) continue
        if (!ready) { for (let j = 0; j < B; j++) for (let i = 0; i < B; i++) { const [p, q] = place(turn, i, j, B); block[q * B + p] = g[(y + j) * w + x + i] } ready = level(block).v }
        mean = area(grey, u, v, B) / (B * B); size = 0; sum = 0
        for (let j = 0; j < B; j++) for (let i = 0; i < B; i++) { const e = g[(v + j) * w + u + i] - mean; size += e * e; sum += ready[j * B + i] * e }
        if (sum < 0.96 * Math.sqrt(size)) continue
        // The same move for the whole region: where the middle of the square went, less where a turn alone would put it
        const [mx, my] = place(turn, x, y, 0)
        const key = `${turn},${Math.round((u - mx) / 3)},${Math.round((v - my) / 3)}`
        if (!votes.has(key)) votes.set(key, new Map())
        votes.get(key).set(y * w + x, { x, y, u, v })
      }
    }
  }
  const regions = []
  for (const [key, hits] of [...votes].sort((a, b) => b[1].size - a[1].size)) {
    const left = new Map(hits)
    // Neighbouring squares only
    while (left.size) {
      const group = []
      const queue = [left.keys().next().value]
      while (queue.length) {
        const at = queue.pop()
        const hit = left.get(at)
        if (!hit) continue
        left.delete(at); group.push(hit)
        for (let j = -6; j <= 6; j += 6) for (let i = -6; i <= 6; i += 6) if (left.has(at + j * w + i)) queue.push(at + j * w + i)
      }
      if (group.length < 8) continue
      const box = (p, q) => { const [xs, ys] = [group.map((z) => z[p]), group.map((z) => z[q])]; const [x, y] = [Math.min(...xs), Math.min(...ys)]; return { x, y, w: Math.max(...xs) + B - x, h: Math.max(...ys) + B - y } }
      const [turn, p, q] = key.split(',').map(Number)
      const r = { turn, move: [p, q], n: group.length, from: box('x', 'y'), to: box('u', 'v') }
      const meet = (p, q, gap = 0) => p.x < q.x + q.w + gap && q.x < p.x + p.w + gap && p.y < q.y + q.h + gap && q.y < p.y + p.h + gap
      const union = (p, q) => { const [x, y] = [Math.min(p.x, q.x), Math.min(p.y, q.y)]; return { x, y, w: Math.max(p.x + p.w, q.x + q.w) - x, h: Math.max(p.y + p.h, q.y + q.h) - y } }
      // Parts of one region, and the same copy seen from its other side
      const part = regions.find((o) => o.turn === turn && Math.abs(o.move[0] - p) < 3 && Math.abs(o.move[1] - q) < 3 && meet(o.from, r.from, 24))
      if (part) { part.from = union(part.from, r.from); part.to = union(part.to, r.to); part.n += r.n } else if (!regions.some((o) => meet(o.from, r.to) && meet(o.to, r.from))) regions.push(r)
    }
  }
  const sure = regions.filter((r) => r.n >= 14)
  return sure.length > 4 ? { regions: [], pattern: true } : { regions: sure, pattern: false }
}

// ---------- Getting the pictures out of the file ----------
const SIDE = 640
const TOOLS = [['Adobe Photoshop', /Adobe Photoshop/], ['GIMP', /\bGIMP\b/], ['Pixelmator', /Pixelmator/], ['Affinity Photo', /Affinity Photo/], ['Snapseed', /Snapseed/], ['PicsArt', /PicsArt/i], ['a program that makes pictures (AI)', /trainedAlgorithmicMedia|Midjourney|Stable Diffusion|DALL[·-]E|Adobe Firefly/]]
function grey(source, width, height, original = source) {
  const scale = Math.min(1, SIDE / Math.max(width, height))
  const [w, h] = [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))]
  const canvas = document.createElement('canvas')
  canvas.width = w; canvas.height = h
  const at = canvas.getContext('2d', { willReadFrequently: true })
  at.fillStyle = '#fff'; at.fillRect(0, 0, w, h)
  at.drawImage(original, 0, 0, w, h)
  const { data } = at.getImageData(0, 0, w, h)
  const g = new Float32Array(w * h)
  for (let i = 0; i < g.length; i++) g[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]
  return { w, h, g, canvas }
}
/** What pdf.js gives for a picture: a bitmap, or rows of points of one of three kinds. */
function drawn(image) {
  if (image.bitmap) return image.bitmap
  const { width: w, height: h, data, kind } = image
  const out = new ImageData(w, h)
  const row = (w + 7) >> 3
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [i, to] = [y * w + x, (y * w + x) * 4]
    if (kind === 1) out.data.fill((data[y * row + (x >> 3)] >> (7 - (x & 7))) & 1 ? 255 : 0, to, to + 3)
    else for (let k = 0; k < 3; k++) out.data[to + k] = data[i * (kind === 2 ? 3 : 4) + k]
    out.data[to + 3] = 255
  }
  const canvas = document.createElement('canvas')
  canvas.width = w; canvas.height = h
  canvas.getContext('2d').putImageData(out, 0, 0)
  return canvas
}
const MOST = 40
async function open(buffer, kind) {
  const pictures = []
  let unread = 0
  const add = (source, width, height, tool = '') => {
    if (width < 80 || height < 80) return
    if (pictures.length >= MOST) unread++
    else pictures.push({ ...grey(source, width, height), tool })
  }
  if (kind === 'docx') {
    for (const f of await unzip(buffer, /^word\/media\//)) {
      const head = new TextDecoder('latin1').decode(f.bytes.subarray(0, 65_536))
      try { const bitmap = await createImageBitmap(new Blob([f.bytes])); add(bitmap, bitmap.width, bitmap.height, TOOLS.find(([, p]) => p.test(head))?.[0]); bitmap.close() } catch { unread++ }
    }
    return { paragraphs: await word(buffer), pictures, unread }
  }
  const done = new Set()
  const paragraphs = await pdf(buffer, async (page, pdfjs) => {
    const { fnArray, argsArray } = await page.getOperatorList()
    for (const [i, f] of fnArray.entries()) {
      if (f !== pdfjs.OPS.paintImageXObject || done.has(argsArray[i][0])) continue
      const key = argsArray[i][0]
      // Pictures used on several pages have one name for the whole file
      if (key.startsWith('g_')) done.add(key)
      try {
        const image = await Promise.race([new Promise((ready) => (key.startsWith('g_') ? page.commonObjs : page.objs).get(key, ready)), new Promise((_, no) => setTimeout(no, 5000))])
        add(drawn(image), image.width, image.height)
      } catch { unread++ }
    }
  })
  return { paragraphs, pictures, unread }
}
/** Both pictures side by side, or one with its regions marked. */
function preview(sides) {
  const height = 180
  const parts = sides.map(({ p, boxes = [] }) => ({ p, boxes, scale: Math.min(height / p.h, 300 / p.w) }))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(parts.reduce((sum, x) => sum + x.p.w * x.scale, 0) + 10 * (parts.length - 1)); canvas.height = height
  const at = canvas.getContext('2d')
  at.fillStyle = '#fff'; at.fillRect(0, 0, canvas.width, height)
  let left = 0
  for (const { p, boxes, scale } of parts) {
    at.drawImage(p.canvas, left, 0, p.w * scale, p.h * scale)
    boxes.forEach((b, i) => { for (const [color, width] of [['#000', 5], [i ? '#ffd400' : '#00c3f2', 3]]) { at.strokeStyle = color; at.lineWidth = width; at.strokeRect(left + b.x * scale, b.y * scale, b.w * scale, b.h * scale) } })
    left += p.w * scale + 10
  }
  return canvas.toDataURL('image/jpeg', 0.7)
}
const pause = () => new Promise((done) => setTimeout(done))

/** Everything the site needs to know about one manuscript, or null for a kind of file that cannot be read. */
export async function scan(buffer, name, tell = () => {}) {
  const kind = name.split('.').pop().toLowerCase()
  if (kind !== 'docx' && kind !== 'pdf') return null
  tell('Reading the text and the pictures…')
  const { paragraphs, pictures, unread } = await open(buffer, kind)
  const found = []
  for (const m of same(pictures)) if (found.length < 8) found.push({ kind: 'same', a: m.a + 1, b: m.b + 1, turn: m.turn, tool: '', preview: preview([{ p: pictures[m.a] }, { p: pictures[m.b] }]) })
  let [drawings, patterns] = [0, 0]
  const started = Date.now()
  let late = 0
  for (const [i, p] of pictures.entries()) {
    if (p.tool) found.push({ kind: 'tool', a: i + 1, b: 0, turn: 0, tool: p.tool, preview: '' })
    if (isDrawing(p)) { drawings++; continue }
    if (Date.now() - started > 60_000) { late++; continue }
    tell(`Looking for copied regions: picture ${i + 1} of ${pictures.length}…`)
    await pause()
    const { regions, pattern } = copied(p)
    if (pattern) patterns++
    for (const r of regions) if (found.length < 20) found.push({ kind: 'copied', a: i + 1, b: 0, turn: r.turn, tool: '', preview: found.length < 12 ? preview([{ p, boxes: [r.from, r.to] }]) : '' })
  }
  return { ...readText(paragraphs), images: pictures.length, unread: unread + late, drawings, patterns, pictures: found, prints: [...new Set(pictures.flatMap(prints))] }
}
