// Works out which functions use which, from the code itself. No AI involved.
//
// Links are "certain" when the name can be followed to its definition (same
// file, an import, a method on the same class). When only the method name is
// known, as in service.save(), a single match in the repo is kept as "likely".
// Requests from a site to its own server are joined by address.

const { joinRequests } = require('./webAddresses')

const EXTS = ['', '.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.mts', '.cts', '.vue', '.svelte', '/index.js', '/index.jsx', '/index.ts', '/index.tsx', '/index.mjs']

// Methods that belong to the language more often than to the repo.
const COMMON = new Set(('get set has add delete remove push pop shift map filter reduce forEach find some every includes indexOf slice splice join split ' +
  'concat sort reverse keys values entries then catch finally next resolve reject all race call apply bind toString parse stringify log warn error info ' +
  'debug emit on off once use send json status end write read close open start stop run exec test match replace trim append extend update clear copy ' +
  'items format strip startswith endswith lower upper encode decode print len str int list dict super init new clone unwrap expect iter collect len ' +
  'println printf fmt Error String Number Object Array Promise query create insert select connect listen handle render path type name value length').split(' '))

const short = (name) => name.replace(/\(.*$/, '').split('.').pop()

function resolveImport(files, fromFile, spec) {
  if (!spec) return null
  const tryAll = (base) => {
    for (const ext of EXTS) if (files.has(base + ext)) return base + ext
    // TypeScript projects import "./x.js" and mean "./x.ts"
    const bare = base.replace(/\.(m|c)?jsx?$/, '')
    if (bare !== base) for (const ext of EXTS) if (files.has(bare + ext)) return bare + ext
    return null
  }
  if (spec.startsWith('.')) {
    const parts = fromFile.split('/').slice(0, -1)
    for (const part of spec.split('/')) {
      if (part === '..') parts.pop()
      else if (part !== '.' && part !== '') parts.push(part)
    }
    return tryAll(parts.join('/')) || (parts.length ? null : tryAll('index'))
  }
  const alias = /^(@|~|src)\/(.+)$/.exec(spec)
  if (!alias) return null
  const pkg = fromFile.includes('/src/') ? fromFile.slice(0, fromFile.indexOf('/src/') + 5) : ''
  return tryAll(pkg + alias[2]) || tryAll(`src/${alias[2]}`) || tryAll(alias[2])
}

function buildCallGraph(parsedFiles) {
  const files = new Map(parsedFiles.map((f) => [f.path, f]))
  const calls = new Map()    // unit id or "file:path" -> Map(target id -> { certain, lines, via })
  const calledBy = new Map() // the same links, seen from the other end
  const imports = new Map()  // file path -> Set of the repo files it imports

  const byShort = new Map()
  const byFull = new Map()
  for (const file of parsedFiles) {
    if (file.role !== 'source') continue
    for (const unit of file.units) {
      if (!unit.name || /\('/.test(unit.name)) continue
      const key = short(unit.name)
      if (!byShort.has(key)) byShort.set(key, [])
      byShort.get(key).push(unit)
      byFull.set(unit.name, byFull.has(unit.name) ? null : unit) // null when ambiguous
    }
  }

  const inFile = (file, name) =>
    file.units.find((u) => u.name === name) || file.units.find((u) => u.name === `exports.${name}`)

  // Follow an exported name to its definition, through index files.
  const findExport = (path, name, depth = 0) => {
    const file = files.get(path)
    if (!file || depth > 5) return null
    if (name === 'default') {
      const local = file.exports.default
      return (local && inFile(file, local)) || null
    }
    // "authApi.login" is the login function inside the exported authApi object.
    const [base, ...inside] = name.split('.')
    const tail = inside.length ? `.${inside.join('.')}` : ''
    const local = base === 'default' ? file.exports.default || base : file.exports.names[base] || base
    const own = inFile(file, local + tail) || inFile(file, name)
    if (own) return own
    const viaLocalImport = file.imports.find((i) => i.local === local)
    if (viaLocalImport) {
      const target = resolveImport(files, path, viaLocalImport.from)
      if (target && viaLocalImport.imported !== '*') return findExport(target, viaLocalImport.imported + tail, depth + 1)
      if (target) return findExport(target, tail.slice(1) || 'default', depth + 1)
    }
    for (const re of file.exports.from) {
      if (re.name !== base && re.name !== '*') continue
      const target = resolveImport(files, path, re.from)
      const found = target && findExport(target, re.name === '*' ? name : re.imported + tail, depth + 1)
      if (found) return found
    }
    return null
  }

  const resolve = (file, ref, caller) => {
    if (ref.unit) return [ref.unit, true]

    if (ref.from) {
      const path = resolveImport(files, file.path, ref.from)
      if (!path) return null
      const whole = ref.imported === '*'
      const target = ref.member
        ? (!whole && findExport(path, `${ref.imported}.${ref.member}`)) ||
          (whole || ref.imported === 'default' ? findExport(path, ref.member) || files.get(path).units.find((u) => u.name?.endsWith(`.${ref.member}`)) : null) ||
          (whole ? null : findExport(path, ref.imported))
        : findExport(path, whole ? 'default' : ref.imported)
      return target ? [target, true] : null
    }

    const parts = ref.member.split('.')
    const last = parts.at(-1)
    if (parts[0] === 'this' && parts.length === 2) {
      const owner = caller?.name?.includes('.') ? caller.name.split('.').slice(0, -1).join('.') : null
      const target = owner && file.units.find((u) => u.name === `${owner}.${last}`)
      return target ? [target, true] : null
    }
    const sameFile = file.units.find((u) => u.name === ref.member)
    if (sameFile) return [sameFile, true]

    if (!ref.called) return null
    // app.use() in one file and "app.use = function" in another
    const sameName = parts.length > 1 && byFull.get(ref.member)
    if (sameName) return [sameName, false]

    if (last.length < 4 || COMMON.has(last)) return null
    const matches = byShort.get(last) || []
    // A bare call in Python, Go and the rest is as good as certain if unique.
    return matches.length === 1 ? [matches[0], parts.length === 1 && !ref.loose] : null
  }

  const link = (from, to, certain, line, via) => {
    for (const [map, a, b] of [[calls, from, to], [calledBy, to, from]]) {
      if (!map.has(a)) map.set(a, new Map())
      const edge = map.get(a).get(b) || { certain: false, lines: [] }
      edge.certain ||= certain
      if (via) edge.via = via
      if (!edge.lines.includes(line)) edge.lines.push(line)
      map.get(a).set(b, edge)
    }
  }
  const callerAt = (file, line) => file.units
    .filter((u) => u.id && u.type !== 'class' && line >= u.startLine && line <= u.endLine)
    .sort((a, b) => (a.endLine - a.startLine) - (b.endLine - b.startLine))[0] || null

  for (const file of parsedFiles) {
    const from = [...file.imports.map((i) => i.from), ...file.exports.from.map((e) => e.from)]
    imports.set(file.path, new Set(from.map((spec) => resolveImport(files, file.path, spec)).filter((p) => p && p !== file.path)))

    for (const ref of file.refs) {
      const caller = callerAt(file, ref.line)
      const found = resolve(file, ref, caller)
      if (!found || !found[0].id || found[0] === caller) continue
      const [target, certain] = found
      // The definition's own line is not a use of it.
      if (!caller && target.file === file.path && ref.line >= target.startLine && ref.line <= target.endLine) continue
      link(caller ? caller.id : `file:${file.path}`, target.id, certain, ref.line)
    }
  }

  // The handler is the last function named in router.post('/login', check, login)
  const handlerOf = (file, route) => {
    if (route.unit) return route.unit.id ? route.unit : null
    const inside = file.refs.filter((r) => r.at >= route.from && r.at < route.to)
    for (const ref of inside.reverse()) {
      const found = resolve(file, ref, null)
      // Skip helpers called inside an inline handler: those aren't the handler.
      if (found?.[0].id && !(ref.line > route.line && callerAt(file, ref.line))) return found[0]
    }
    return callerAt(file, route.line)
  }
  const routerFile = (file, mount) => {
    if (mount.required) return resolveImport(files, file.path, mount.required)
    const imported = file.imports.find((i) => i.local === mount.local)
    return imported ? resolveImport(files, file.path, imported.from) : file.path
  }
  const readable = parsedFiles.filter((f) => f.role === 'source')
  const web = joinRequests(readable, handlerOf, routerFile)
  for (const request of web.links) {
    const caller = callerAt(request.file, request.line)
    const from = caller ? caller.id : `file:${request.file.path}`
    const to = request.target ? request.target.id : `file:${request.routeFile}`
    if (from !== to) link(from, to, true, request.line, { label: request.label, file: request.routeFile, line: request.routeLine })
  }

  return { calls, calledBy, imports, routes: web.routes }
}

module.exports = { buildCallGraph, resolveImport }
