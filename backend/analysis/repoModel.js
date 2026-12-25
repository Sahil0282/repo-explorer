// Everything the app knows about one repo, read from the copy on disk.
//
// Reading Express takes about a second, so the result is kept in memory for the
// last few repos and rebuilt whenever the copy moves to another commit.

const fs = require('fs')
const path = require('path')
const { buildFileTree, listFiles } = require('../utils/fileTree')
const { resolveRepoDir } = require('../utils/repoPaths')
const { headCommit } = require('../utils/clone')
const { roleOf } = require('./roles')
const { looksGenerated } = require('./text')
const js = require('./javascript')
const other = require('./otherLanguages')
const { isDoc, isConfig } = require('./documents')
const { buildCallGraph } = require('./callGraph')
const { buildOverview } = require('./overview')
const { buildChunks } = require('./chunks')

const KEEP_IN_MEMORY = 3
// Raise this when the same code gives better results than before, so repos that
// were already indexed are indexed again. Vectors are kept, so it costs no quota.
const READER = 3
const cache = new Map() // repoName -> { commit, model }

const breathe = () => new Promise((resolve) => setImmediate(resolve))
const extOf = (p) => (p.includes('.') ? p.slice(p.lastIndexOf('.')).toLowerCase() : '')
const size = (u) => u.endLine - u.startLine + 1

// Named functions are kept. Unnamed ones only when they are big and stand on
// their own: a callback inside another function is already part of that one.
function worthKeeping(units) {
  const bySize = [...units].sort((a, b) => size(b) - size(a))
  const kept = []
  for (const unit of bySize) {
    const parent = kept.find((k) => k.type !== 'class' && k.startLine <= unit.startLine && k.endLine >= unit.endLine)
    const duplicate = kept.some((k) => k.startLine === unit.startLine && k.endLine === unit.endLine && k.type === unit.type)
    if (duplicate) continue
    if (!unit.name && (parent || size(unit) < 10)) continue
    if (parent && size(unit) < 3) continue
    if (parent && /\('/.test(unit.name || '')) continue
    kept.push(unit)
  }
  return kept.sort((a, b) => a.startLine - b.startLine || b.endLine - a.endLine)
}

async function readRepo(dir, repoName) {
  const tree = buildFileTree(dir)
  const paths = listFiles(tree)
  const parsed = []
  const documents = []

  for (const filePath of paths) {
    const ext = extOf(filePath)
    const isCode = js.EXTENSIONS.has(ext) || other.EXTENSIONS.has(ext)
    const isText = isDoc(filePath) || isConfig(filePath)
    if (!isCode && !isText) continue

    let role = roleOf(filePath)
    if (role === 'generated') continue

    let code
    try {
      code = fs.readFileSync(path.join(dir, filePath), 'utf8')
    } catch { continue }
    if (code.includes('\0') || looksGenerated(code)) continue

    if (!isCode) {
      if (role === 'source') documents.push({ path: filePath, code, config: !isDoc(filePath) })
      continue
    }

    let read = null
    try {
      read = js.EXTENSIONS.has(ext) ? js.readJavaScript(filePath, code) : await other.readOther(filePath, code)
    } catch (err) {
      console.warn(`Could not read ${filePath}: ${err.message}`)
    }
    if (read) parsed.push({ path: filePath, role, code, ...read })
    // Let health checks and progress updates through between files.
    await breathe()
  }

  // Some repos are nothing but examples. Then the examples are the source.
  if (!parsed.some((f) => f.role === 'source' && f.units.length)) {
    for (const f of parsed) if (f.role === 'example') f.role = 'source'
  }

  const unitsById = new Map()
  for (const file of parsed) {
    const all = file.units
    file.units = file.role === 'source' ? worthKeeping(all) : all.filter((u) => u.name)
    for (const unit of file.units) {
      unit.file = file.path
      if (file.role !== 'source') continue
      unit.id = `${file.path}::${unit.name || ''}@${unit.startLine}`
      unitsById.set(unit.id, unit)
    }
  }

  const graph = buildCallGraph(parsed)
  const overview = buildOverview({ repoName, parsed, allFiles: [...parsed, ...documents], graph, unitsById })
  const chunks = buildChunks({ parsed, documents, graph, unitsById, entryPoints: overview.entryPoints })
  const functions = [...unitsById.values()].filter((u) => u.type !== 'class' && u.name).length

  return {
    tree,
    files: new Map(parsed.map((f) => [f.path, { role: f.role, units: f.units }])),
    unitsById,
    graph,
    overview,
    chunks,
    stats: { files: paths.length, functions, testFiles: parsed.filter((f) => f.role === 'test').length },
  }
}

const reading = new Map()

async function getRepoModel(repoName) {
  const dir = resolveRepoDir(repoName)
  if (!dir || !fs.existsSync(dir)) return null
  const commit = await headCommit(dir)

  const saved = cache.get(repoName)
  if (saved?.commit === commit) {
    cache.delete(repoName)
    cache.set(repoName, saved) // most recently used goes last
    return saved.model
  }

  // Several requests can arrive while a repo is being read. Read it once.
  const key = `${repoName}@${commit}`
  if (!reading.has(key)) {
    reading.set(key, readRepo(dir, repoName).then((model) => {
      model.commit = commit
      cache.set(repoName, { commit, model })
      while (cache.size > KEEP_IN_MEMORY) cache.delete(cache.keys().next().value)
      return model
    }).finally(() => reading.delete(key)))
  }
  return reading.get(key)
}

// Find a function in a file by name, preferring the one nearest a known line.
function findUnit(model, filePath, name, line) {
  const units = (model.files.get(filePath)?.units || []).filter((u) => u.id)
  const named = name ? units.filter((u) => u.name === name) : []
  if (named.length) return named.sort((a, b) => Math.abs(a.startLine - line) - Math.abs(b.startLine - line))[0]
  if (!line) return null
  return units.filter((u) => u.startLine <= line && u.endLine >= line).sort((a, b) => size(a) - size(b))[0] || null
}

module.exports = { READER, getRepoModel, readRepo, findUnit }
