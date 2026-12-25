// Who uses a piece of code, what it uses, and how far a change could reach.
//
// An id is a function or class ("a.js::save@12"), or a file ("file:a.js") for
// code that sits outside any function, such as routes and setup.

const { roleOf } = require('../analysis/roles')

const FAR = 400 // stop counting here: "400+" is as useful as the exact number

const isFile = (id) => id.startsWith('file:')
const fileOf = (model, id) => (isFile(id) ? id.slice(5) : model.unitsById.get(id)?.file)

function place(model, id, edge) {
  const about = { line: edge.lines[0], certain: edge.certain, via: edge.via?.label }
  if (isFile(id)) return { name: null, file: id.slice(5), startLine: edge.lines[0], endLine: edge.lines[0], ...about }
  const unit = model.unitsById.get(id)
  return unit && { name: unit.name, file: unit.file, startLine: unit.startLine, endLine: unit.endLine, ...about }
}

const byCertainty = (a, b) => b.certain - a.certain || a.file.localeCompare(b.file) || a.startLine - b.startLine

// Everything that leads to these ids, directly or through other functions.
function reach(model, start) {
  const reached = new Set()
  const files = new Set()
  const queue = [...start]
  while (queue.length && reached.size < FAR) {
    for (const id of (model.graph.calledBy.get(queue.shift()) || new Map()).keys()) {
      const file = fileOf(model, id)
      if (!file || roleOf(file) !== 'source' || reached.has(id) || start.includes(id)) continue
      reached.add(id)
      files.add(file)
      queue.push(id)
    }
  }
  return { functions: [...reached].filter((id) => !isFile(id)).length, files: files.size, capped: reached.size >= FAR }
}

function lists(model, usedBy, uses) {
  const all = usedBy.map(([id, edge]) => place(model, id, edge)).filter(Boolean)
  return {
    usedBy: all.filter((p) => roleOf(p.file) === 'source').sort(byCertainty),
    uses: uses.map(([id, edge]) => place(model, id, edge)).filter(Boolean).sort(byCertainty),
    tests: all.filter((p) => roleOf(p.file) === 'test').sort(byCertainty),
  }
}

function connections(model, unit) {
  const { calls, calledBy } = model.graph
  return {
    function: { name: unit.name, type: unit.type, file: unit.file, startLine: unit.startLine, endLine: unit.endLine },
    ...lists(model, [...(calledBy.get(unit.id) || [])], [...(calls.get(unit.id) || [])]),
    reach: reach(model, [unit.id]),
  }
}

// The same for a whole file, so routes, setup and constants have links too.
function fileConnections(model, filePath) {
  const { calls, calledBy, imports } = model.graph
  const id = `file:${filePath}`
  const inside = [...model.unitsById.values()].filter((u) => u.file === filePath).map((u) => u.id)
  const outside = (map, ids) => {
    const found = new Map()
    for (const [other, edge] of ids.flatMap((one) => [...(map.get(one) || [])])) {
      if (fileOf(model, other) !== filePath && !found.has(other)) found.set(other, edge)
    }
    return found
  }
  const usedBy = outside(calledBy, [id, ...inside])
  // Files that import this one without a call that could be followed.
  const known = new Set([...usedBy.keys()].map((other) => fileOf(model, other)))
  for (const [other, targets] of imports) {
    if (targets.has(filePath) && !known.has(other)) usedBy.set(`file:${other}`, { certain: true, lines: [] })
  }
  const uses = outside(calls, [id])
  const covered = new Set([...uses.keys()].map((other) => fileOf(model, other)))
  for (const target of imports.get(filePath) || []) {
    if (!covered.has(target)) uses.set(`file:${target}`, { certain: true, lines: [] })
  }
  return {
    function: { name: null, type: 'file', file: filePath, startLine: null, endLine: null },
    ...lists(model, [...usedBy], [...uses]),
    reach: fileReach(model, filePath, [id, ...inside]),
  }
}

// For a file, importing it counts too, even when no single call can be followed.
function fileReach(model, filePath, ids) {
  const byCalls = reach(model, ids)
  const files = new Set([filePath])
  const queue = [filePath]
  while (queue.length) {
    const at = queue.shift()
    for (const [other, targets] of model.graph.imports) {
      if (targets.has(at) && !files.has(other) && roleOf(other) === 'source') { files.add(other); queue.push(other) }
    }
  }
  return { ...byCalls, files: Math.max(byCalls.files, files.size - 1) }
}

// --------------------------------------------------------------- call paths

// Does the code lead from one place to another, in at most a few steps?
function leadsTo(model, from, to, steps = 3) {
  let now = from
  for (let i = 0; i < steps; i += 1) {
    now = now.flatMap((id) => [...(model.graph.calls.get(id)?.keys() || [])])
    if (now.some((id) => to.includes(id))) return true
  }
  return false
}

// Marks the links of the AI's flow that the code itself confirms. `confirmed` is
// null when there is nothing to check, as with a person's click.
function confirmFlow(model, flow, findUnit) {
  const idsOf = new Map()
  const nodes = flow.nodes.map((node) => {
    const unit = node.file ? findUnit(model, node.file, null, node.startLine) : null
    idsOf.set(node.id, unit ? [unit.id] : node.file ? [`file:${node.file}`] : [])
    return unit?.name && unit.type !== 'class' ? { ...node, functionName: unit.name } : node
  })
  const at = new Map(flow.nodes.map((n) => [n.id, n]))
  // A request that arrives at this route line, for steps like "handle login route".
  const arrivesAt = (from, step) => from.some((id) => [...(model.graph.calls.get(id)?.values() || [])]
    .some((edge) => edge.via?.file === step.file && edge.via.line >= step.startLine && edge.via.line <= step.endLine))

  // Steps without a line between them follow each other: that is how they were listed.
  const joined = new Set(flow.edges.flatMap((e) => [e.source, e.target]))
  const extra = flow.nodes.slice(1).flatMap((node, i) => (joined.has(node.id) && joined.has(flow.nodes[i].id) ? [] : [{ source: flow.nodes[i].id, target: node.id, label: '' }]))

  const links = joinIslands(flow.nodes, [...flow.edges, ...extra])

  return {
    nodes,
    edges: links.map((edge) => {
      const from = idsOf.get(edge.source)
      const to = idsOf.get(edge.target)
      if (!from.length || !to.length) return { ...edge, confirmed: null }
      return { ...edge, confirmed: from[0] === to[0] || leadsTo(model, from, to) || arrivesAt(from, at.get(edge.target)) }
    }),
  }
}

const STARTS = new Set(['user_action', 'background_process'])

// Sometimes the AI draws two flows and forgets to say where they meet. The steps
// are listed in the order of the story, so that order says where to join them.
function joinIslands(nodes, edges) {
  const links = [...edges]
  const place = new Map(nodes.map((n, i) => [n.id, i]))
  for (let round = 0; round < nodes.length; round += 1) {
    const island = new Map(nodes.map((n) => [n.id, n.id]))
    const top = (id) => (island.get(id) === id ? id : top(island.get(id)))
    for (const e of links) island.set(top(e.source), top(e.target))
    const groups = Map.groupBy(nodes, (n) => top(n.id))
    if (groups.size < 2) break
    const [main, ...others] = [...groups.values()].sort((a, b) => b.length - a.length)
    const group = others[0]
    const first = group[0]
    const last = group.at(-1)
    const after = main.find((n) => place.get(n.id) > place.get(last.id))
    const before = main.findLast((n) => place.get(n.id) < place.get(first.id))
    // Something with its own trigger leads into the story. The rest follows from it.
    if ((STARTS.has(first.type) && (after || main.at(-1).type === 'output')) || !before) links.push({ source: last.id, target: (after || main.at(-1)).id, label: '' })
    else links.push({ source: before.id, target: first.id, label: '' })
  }
  return links
}

const MAX_STEPS = 12

// The functions an answer cites, with what they use and what uses them.
function flowAround(model, seeds) {
  const { calls, calledBy } = model.graph
  const picked = new Map(seeds.slice(0, 4).map((id) => [id, 0]))
  const source = (id) => roleOf(fileOf(model, id) || '') === 'source'
  const grow = (map, ids, most) => {
    const next = []
    for (const id of ids) {
      for (const other of [...(map.get(id)?.keys() || [])].filter(source).slice(0, most)) {
        if (!picked.has(other) && picked.size < MAX_STEPS) { picked.set(other, 1); next.push(other) }
      }
    }
    return next
  }
  const uses = grow(calls, [...picked.keys()], 5)
  grow(calledBy, seeds.slice(0, 4), 3)
  grow(calls, uses, 2)

  const ids = [...picked.keys()]
  const linked = new Set()
  const edges = ids.flatMap((from) => [...(calls.get(from) || [])].filter(([to]) => picked.has(to) && to !== from).map(([to, edge]) => {
    linked.add(from).add(to)
    return { source: from, target: to, label: edge.via?.label || '', confirmed: true }
  }))
  const nodes = ids.filter((id) => linked.has(id)).map((id) => {
    if (isFile(id)) return { id, label: id.slice(5).split('/').pop(), type: 'file', file: id.slice(5) }
    const unit = model.unitsById.get(id)
    return { id, label: unit.name || `lines ${unit.startLine}–${unit.endLine}`, type: 'function', file: unit.file, functionName: unit.name, startLine: unit.startLine, endLine: unit.endLine }
  })
  return { nodes, edges, about: 'functions' }
}

// The parts of the repo and how they lean on each other, folder by folder.
function flowOfParts(model) {
  const files = [...model.files].filter(([path, f]) => f.role === 'source' && !/(^|\/)[\w.-]*config\.[cm]?[jt]s$/.test(path)).map(([path]) => path)
  const folder = (path) => path.split('/').slice(0, -1).join('/') || '(top folder)'
  const parent = (name) => name.split('/').slice(0, -1).join('/')

  // A small repo shows its files. A bigger one shows folders, folding the
  // deepest sets of neighbours into their parent until the map is readable.
  const small = files.length <= MAX_STEPS
  const partOf = new Map(files.map((f) => [f, small ? f : folder(f)]))
  const fixed = new Set()
  while (!small && new Set(partOf.values()).size > MAX_STEPS + 2) {
    const sets = new Map()
    for (const part of new Set(partOf.values())) {
      const above = parent(part)
      if (above.includes('/') && !fixed.has(above)) sets.set(above, [...(sets.get(above) || []), part])
    }
    const [above, members] = [...sets].sort((a, b) => b[0].split('/').length - a[0].split('/').length || b[1].length - a[1].length)[0] || []
    if (!above) break
    fixed.add(above)
    // Folding one lonely folder gains nothing.
    if (members.length > 1) for (const [file, part] of partOf) if (members.includes(part)) partOf.set(file, above)
  }

  const between = new Map()
  const join = (from, to, label) => {
    const a = partOf.get(from)
    const b = partOf.get(to)
    if (!a || !b || a === b) return
    const key = `${a}\n${b}`
    const link = between.get(key) || { source: a, target: b, count: 0, requests: 0 }
    if (label) link.requests += 1
    else link.count += 1
    between.set(key, link)
  }
  for (const [from, targets] of model.graph.imports) for (const to of targets) join(from, to)
  for (const [from, targets] of model.graph.calls) {
    for (const [to, edge] of targets) if (edge.via) join(fileOf(model, from), edge.via.file, edge.via.label)
  }

  // Between two folders that use each other, keep the stronger direction.
  const weight = (l) => l.count + l.requests
  const links = [...between.values()].filter((l) => {
    const back = between.get(`${l.target}\n${l.source}`)
    return !back || weight(l) > weight(back) || (weight(l) === weight(back) && l.source < l.target)
  }).sort((a, b) => (b.requests > 0) - (a.requests > 0) || weight(b) - weight(a))

  // When A uses B and B uses C, a line from A to C adds clutter, not news.
  const leads = (from, to, skip) => {
    const seen = new Set([from])
    const queue = [from]
    while (queue.length) {
      const at = queue.shift()
      for (const l of links) {
        if (l === skip || l.dropped || l.source !== at || seen.has(l.target)) continue
        if (l.target === to) return true
        seen.add(l.target)
        queue.push(l.target)
      }
    }
    return false
  }
  for (const l of [...links].reverse()) if (!l.requests && leads(l.source, l.target, l)) l.dropped = true
  const needed = links.filter((l) => !l.dropped)

  // The most connected parts, and only the lines between those.
  const used = new Set()
  for (const l of needed) {
    const added = [l.source, l.target].filter((p) => !used.has(p))
    if (used.size + added.length <= MAX_STEPS) added.forEach((p) => used.add(p))
  }
  const drawn = needed.filter((l) => used.has(l.source) && used.has(l.target)).slice(0, 18)
  for (const part of used) if (!drawn.some((l) => l.source === part || l.target === part)) used.delete(part)
  const uses = (path) => [...model.graph.imports.values()].filter((targets) => targets.has(path)).length + (model.graph.imports.get(path)?.size || 0)
  const nodes = [...used].map((part) => {
    const own = files.filter((f) => partOf.get(f) === part)
    const main = own.find((f) => model.overview.entryPoints.includes(f)) || [...own].sort((a, b) => uses(b) - uses(a))[0]
    if (small) return { id: part, label: part.split('/').pop(), type: 'file', file: part }
    return { id: part, label: part, type: 'folder', file: main, note: `${own.length} ${own.length === 1 ? 'file' : 'files'}` }
  })
  const edges = drawn.map((l) => ({
    source: l.source, target: l.target, confirmed: true,
    label: l.requests ? `${l.requests} ${l.requests === 1 ? 'request' : 'requests'}` : '',
  }))
  return { nodes, edges, about: 'parts' }
}

// Source marks in an answer, such as [2:14-18], as ids in the call graph.
function citedIds(model, text, sources, findUnit) {
  const ids = []
  for (const [, inside] of text.matchAll(/\[(\d+(?::\d+)?[\d:,;\s–-]*)\]/g)) {
    let source = null
    for (const part of inside.split(/[,;]/)) {
      const found = /^\s*(?:(\d+):)?(\d+)/.exec(part)
      if (!found) continue
      if (found[1]) source = sources[found[1] - 1]
      const chunk = source || sources[found[2] - 1]
      if (!chunk || !model.files.has(chunk.file)) continue
      const unit = findUnit(model, chunk.file, null, source ? Number(found[2]) : chunk.startLine)
      const id = unit ? unit.id : `file:${chunk.file}`
      if (!ids.includes(id)) ids.push(id)
    }
  }
  return ids
}

/**
 * The call path to show with an answer.
 *
 * The AI's flow always comes first: it explains what happens, in words, across
 * people, servers and services. The code can only say which function calls which.
 * So the graph read from the code is a fallback, for when the AI gave no flow.
 */
function flowFor(model, { flow, text, sources }, findUnit) {
  if (flow.nodes.length > 1) return { ...confirmFlow(model, flow, findUnit), from: 'answer' }
  const seeds = citedIds(model, text, sources, findUnit)
  const near = seeds.length ? flowAround(model, seeds) : { nodes: [] }
  return near.nodes.length > 2 ? { ...near, from: 'code' } : repoMap(model)
}

function repoMap(model) {
  const parts = flowOfParts(model)
  if (parts.nodes.length > 1) return { ...parts, from: 'code' }
  // A repo with a single folder: show its functions instead.
  const busiest = [...model.graph.calls].filter(([id]) => roleOf(fileOf(model, id) || '') === 'source').sort((a, b) => b[1].size - a[1].size).slice(0, 3).map(([id]) => id)
  return { ...flowAround(model, busiest), from: 'code' }
}

module.exports = { joinIslands, connections, fileConnections, confirmFlow, flowFor, flowOfParts, repoMap }
