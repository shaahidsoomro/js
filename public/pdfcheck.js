// Reads a final PDF in the editor's browser, so that the site itself does not have to. Loaded only on pages with such a check.
import * as pdfjs from '/pdfjs/pdf.min.mjs'
pdfjs.GlobalWorkerOptions.workerSrc = '/pdfjs/pdf.worker.min.mjs'

const HEADING = /^[\d.\s]*(references|bibliography|works cited|literature cited|reference list|حوالہ جات|کتابیات|مآخذ)[\s:.]*$/i
/** The text of a page as lines, with the largest letter size in each. */
const linesOf = async (page) => {
  const lines = []
  for (const item of (await page.getTextContent()).items) {
    if (!item.str) continue
    const size = Math.hypot(item.transform[2], item.transform[3])
    const y = item.transform[5]
    const last = lines.at(-1)
    if (last && Math.abs(last.y - y) < Math.max(size, last.s) * 0.4) { last.t += item.str; if (item.str.trim()) last.s = Math.max(last.s, size) } else lines.push({ t: item.str, s: item.str.trim() ? size : 0, y })
  }
  return lines.filter((l) => l.t.trim())
}
export async function readPdf(url) {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Status ${response.status}`)
  const task = pdfjs.getDocument({ data: await response.arrayBuffer(), disableFontFace: true, verbosity: 0 })
  let pdf
  try { pdf = await task.promise } catch { return { broken: true } }
  let chars = 0, refs = false, first = []
  for (let n = 1; n <= Math.min(pdf.numPages, 120); n++) {
    const lines = await linesOf(await pdf.getPage(n))
    if (n === 1) first = [...lines].sort((a, b) => b.y - a.y)
    chars += lines.reduce((sum, l) => sum + l.t.length, 0)
    refs ||= lines.some((l) => HEADING.test(l.t.trim()))
  }
  const facts = { pages: pdf.numPages, chars, refs, lines: first.slice(0, 150).map(({ t, s }) => ({ t: t.slice(0, 400), s: Math.round(s * 10) / 10 })) }
  await task.destroy()
  return facts
}
