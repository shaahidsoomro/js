// Prepares public/languages: the translation engine from npm, and Mozilla's language files, checked against the
// fingerprints in languages.json. They are about 230 MB, so they are not in the repository. What is there already is kept.
import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { gunzipSync, gzipSync } from 'node:zlib'

const root = new URL('..', import.meta.url)
const target = new URL('public/languages/', root)
const engine = new URL('node_modules/@browsermt/bergamot-translator/worker/', root)
const PART = 20 * 1024 * 1024 // Cloudflare accepts files up to 25 MB
const sha = (data) => createHash('sha256').update(data).digest('hex')
const { from, languages } = JSON.parse(await readFile(new URL('languages.json', import.meta.url), 'utf8'))

await mkdir(new URL('engine/', target), { recursive: true })
for (const name of ['translator-worker.js', 'bergamot-translator-worker.js', 'bergamot-translator-worker.wasm']) await copyFile(new URL(name, engine), new URL(`engine/${name}`, target))

const known = await readFile(new URL('index.json', target), 'utf8').then(JSON.parse, () => ({}))
const present = new Set(await readdir(target))
const index = Object.fromEntries(await Promise.all(Object.entries(languages).map(async ([code, files]) => {
  const id = `${code}-${sha(JSON.stringify(files)).slice(0, 10)}`
  if (known[code]?.id === id && known[code].parts.every((p) => present.has(p))) return [code, known[code]]
  const layout = {}
  const pieces = []
  let at = 0
  for (const [name, { path, sha256 }] of Object.entries(files)) {
    const answer = await fetch(`${from}/${path}`, { signal: AbortSignal.timeout(180_000) })
    if (!answer.ok) throw new Error(`${path}: ${answer.status}`)
    const data = gunzipSync(Buffer.from(await answer.arrayBuffer()))
    if (sha(data) !== sha256) throw new Error(`${path} is not the file that was tested.`)
    layout[name] = [at, data.length]
    at += data.length
    pieces.push(data)
  }
  const packed = gzipSync(Buffer.concat(pieces))
  const parts = []
  for (let i = 0; i * PART < packed.length; i++) {
    parts.push(`${id}.${i}.bin`)
    await writeFile(new URL(parts[i], target), packed.subarray(i * PART, (i + 1) * PART))
  }
  console.log(`${code}: ${(packed.length / 1e6).toFixed(1)} MB`)
  return [code, { id, size: packed.length, total: at, files: layout, parts }]
})))
await writeFile(new URL('index.json', target), JSON.stringify(index))
const wanted = new Set(['engine', 'index.json', ...Object.values(index).flatMap((l) => l.parts)])
for (const name of present) if (!wanted.has(name)) await rm(new URL(name, target), { recursive: true })
