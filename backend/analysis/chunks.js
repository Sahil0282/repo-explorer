// Turns a read repo into the pieces that get searched.

const crypto = require('crypto')
const { sliceLines } = require('./text')
const { docChunks, configChunk } = require('./documents')

const MAX_LINES = 140 // longer pieces are split, so a citation stays precise
const OVERLAP = 8
const MAX_DOC_CHUNKS = 80

const TRIVIAL = /^\s*($|\/\/|\/\*|\*|#|import\b|from\b|export\s*(\*|\{)|(const|var|let)\s+[^=]*=\s*require\(|module\.exports|['"]use |package\b|use\b|using\b|[)\]}\s;,]+$)/

function split(chunk) {
  const length = chunk.endLine - chunk.startLine + 1
  if (length <= MAX_LINES) return [chunk]
  const lines = chunk.code.split('\n')
  const parts = []
  for (let from = 0; from < length; from += MAX_LINES - OVERLAP) {
    const to = Math.min(from + MAX_LINES, length)
    parts.push({ ...chunk, startLine: chunk.startLine + from, endLine: chunk.startLine + to - 1, code: lines.slice(from, to).join('\n'), doc: from === 0 ? chunk.doc : '' })
    if (to === length) break
  }
  return parts
}

// Lines of a file that no function or class covers: routes, setup, constants.
function topLevelChunk(file, lines) {
  const covered = new Uint8Array(lines.length + 2)
  for (const u of file.units) for (let i = u.startLine; i <= u.endLine; i += 1) covered[i] = 1

  const segments = []
  let meaningful = 0
  for (let n = 1; n <= lines.length; n += 1) {
    if (covered[n] || !lines[n - 1].trim()) continue
    if (!TRIVIAL.test(lines[n - 1])) meaningful += 1
    const last = segments.at(-1)
    if (last && n - last[1] <= 2) last[1] = n
    else segments.push([n, n])
  }
  if (meaningful < 2) return null

  let budget = MAX_LINES
  const kept = []
  for (const [from, to] of segments) {
    if (budget <= 0) break
    const end = Math.min(to, from + budget - 1)
    kept.push([from, end])
    budget -= end - from + 1
  }
  return {
    kind: 'module', file: file.path, name: file.path.split('/').pop(),
    startLine: kept[0][0], endLine: kept.at(-1)[1], segments: kept,
    code: kept.map(([a, b]) => sliceLines(lines, a, b)).join('\n'),
  }
}

// A long class is shown as its outline; its methods have pieces of their own.
function classChunk(file, unit, lines) {
  if (unit.endLine - unit.startLine < 80) return { code: sliceLines(lines, unit.startLine, unit.endLine) }
  const inner = file.units.filter((u) => u !== unit && u.type !== 'class' && u.startLine > unit.startLine && u.endLine <= unit.endLine)
  const segments = []
  for (let n = unit.startLine; n <= unit.endLine && segments.length < 60; n += 1) {
    const method = inner.find((u) => n >= u.startLine && n <= u.endLine)
    if (method && n !== method.startLine) continue
    const last = segments.at(-1)
    if (last && last[1] === n - 1) last[1] = n
    else segments.push([n, n])
  }
  return { segments, code: segments.map(([a, b]) => sliceLines(lines, a, b)).join('\n') }
}

const MAX_LANDMARKS = 16
const NEIGHBOURS = 5

// The pieces to read first to understand the whole: where it starts, and the
// best connected piece of each part. Broad questions are answered from these.
function markLandmarks(chunks, { graph, unitsById, entryPoints }) {
  // What counts is how much a piece directs, not how often it's used: a
  // scheduler explains a system, a Button that is on every page doesn't.
  const directs = (id) => 2 * (graph.calls.get(id)?.size || 0) + Math.min(graph.calledBy.get(id)?.size || 0, 3)
  const HELPERS = /(^|\/)(utils?|helpers?|ui|common|shared|constants|types|styles|config|scripts|assets|icons)(\/|$)/i
  const folders = new Set(chunks.filter((c) => ['function', 'class', 'module'].includes(c.kind)).map((c) => c.file.split('/').slice(0, -1).join('/')))
  const partOf = (path) => (folders.size < 6 ? path : path.split('/').slice(0, -1).join('/') || '.')
  const code = chunks.filter((c) => ['function', 'class', 'module'].includes(c.kind) && c.endLine - c.startLine >= 3)

  const marked = new Set(code.filter((c) => entryPoints.includes(c.file)).sort((a, b) => (b.endLine - b.startLine) - (a.endLine - a.startLine)).slice(0, 4))
  const parts = new Map()
  for (const chunk of code) {
    // Routes and setup sit outside functions, so count the file's own links.
    const score = directs(chunk.unit || `file:${chunk.file}`) * (HELPERS.test(chunk.file) ? 0.2 : 1)
    const part = partOf(chunk.file)
    if (!parts.has(part)) parts.set(part, { total: 0, best: [] })
    parts.get(part).total += score
    parts.get(part).best.push([score, chunk])
  }
  const ranked = [...parts.values()].sort((a, b) => b.total - a.total)
  for (const part of ranked) part.best.sort((a, b) => b[0] - a[0])
  // One from every part, then a second from the biggest.
  const names = new Set()
  for (const round of [0, 1]) {
    for (const part of ranked) {
      const pick = part.best.filter(([, c]) => !marked.has(c) && !names.has(c.name))[round ? 1 : 0]?.[1]
      if (!pick || marked.size >= MAX_LANDMARKS) continue
      marked.add(pick)
      names.add(pick.name) // a copy of the same thing in another folder adds nothing
    }
  }
  for (const chunk of marked) chunk.landmark = true
}

function buildChunks({ parsed, documents, graph, unitsById, entryPoints = [] }) {
  const nameOf = (id) => (id.startsWith('file:') ? id.slice(5) : unitsById.get(id)?.name)
  const linked = (map, id) => [...(map.get(id) || [])].map(([other, edge]) => {
    const name = nameOf(other)
    return name && (edge.via ? `${name} (${edge.via.label})` : name)
  }).filter(Boolean).slice(0, 12)
  const chunks = []

  for (const file of parsed) {
    const lines = file.code.split('\n')

    if (file.role !== 'source') {
      // Tests and examples: one searchable piece per file, listing what's in it.
      const titles = file.units.map((u) => /\('(.+)'\)$/.exec(u.name || '')?.[1] || u.name).filter(Boolean)
      const endLine = Math.min(lines.length, 100)
      chunks.push({
        kind: file.role, file: file.path, name: file.path.split('/').pop(), startLine: 1, endLine,
        code: sliceLines(lines, 1, endLine), doc: [...new Set(titles)].slice(0, 80).join('; '),
      })
      continue
    }

    for (const unit of file.units) {
      const base = {
        kind: unit.type === 'class' ? 'class' : 'function',
        file: file.path, name: unit.name, startLine: unit.startLine, endLine: unit.endLine, doc: unit.doc,
        unit: unit.id, calls: linked(graph.calls, unit.id), calledBy: linked(graph.calledBy, unit.id),
      }
      if (unit.type === 'class') chunks.push({ ...base, ...classChunk(file, unit, lines) })
      else chunks.push(...split({ ...base, code: sliceLines(lines, unit.startLine, unit.endLine) }))
    }
    const rest = topLevelChunk(file, lines)
    if (rest) chunks.push(rest)
  }

  const docs = documents.flatMap((d) => (d.config ? [configChunk(d.path, d.code)] : docChunks(d.path, d.code)))
    .sort((a, b) => a.file.split('/').length - b.file.split('/').length)
    .slice(0, MAX_DOC_CHUNKS)
  const readme = docs.find((c) => /^readme\.(md|mdx|rst)$/i.test(c.file))
  if (readme) readme.pinned = true
  chunks.push(...docs)

  markLandmarks(chunks, { graph, unitsById, entryPoints })
  const ready = chunks.map((c) => ({
    ...c,
    id: crypto.createHash('sha1').update(`${c.kind}:${c.file}:${c.name}:${c.startLine}`).digest('hex').slice(0, 16),
    name: c.name || `lines ${c.startLine}–${c.endLine}`,
    doc: c.doc || '',
    segments: c.segments || [[c.startLine, c.endLine]],
  }))

  // Pieces next to this one in the call graph. Without them the AI sees single
  // steps of a flow, and cannot tell what comes before or after.
  const pieceOf = new Map()
  for (const c of ready) {
    const key = c.unit || (c.kind === 'module' ? `file:${c.file}` : null)
    if (key && !pieceOf.has(key)) pieceOf.set(key, c.id)
  }
  return ready.map(({ unit, ...c }) => {
    const key = unit || (c.kind === 'module' ? `file:${c.file}` : null)
    const near = (map) => [...(map.get(key)?.keys() || [])].map((id) => pieceOf.get(id)).filter((id) => id && id !== c.id).slice(0, NEIGHBOURS)
    return { ...c, before: key ? near(graph.calledBy) : [], after: key ? near(graph.calls) : [] }
  })
}

module.exports = { buildChunks }
