// A short factual sketch of the whole repo: layout, packages, where it starts,
// which functions the rest leans on. Sent along with every question, so broad
// questions ("where does the program start?") are answered from facts.

const ENTRY = /(^|\/)(server|main|app|index|cli|manage|program|__main__)\.(js|jsx|ts|tsx|mjs|cjs|py|go|rs|java|kt|cs|rb|php|swift|c|cpp)$/i
const LANGUAGE = {
  js: 'JavaScript', jsx: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript', ts: 'TypeScript', tsx: 'TypeScript', mts: 'TypeScript',
  vue: 'Vue', svelte: 'Svelte', py: 'Python', go: 'Go', java: 'Java', rb: 'Ruby', rs: 'Rust', php: 'PHP', cs: 'C#', c: 'C', h: 'C',
  cpp: 'C++', cc: 'C++', cxx: 'C++', hpp: 'C++', hh: 'C++', kt: 'Kotlin', kts: 'Kotlin', swift: 'Swift',
}

// mongoose.model('User'), CREATE TABLE users, Prisma "model User {", SQLAlchemy and Django models
const STORED = /mongoose\.model\(\s*['"](\w+)|CREATE TABLE (?:IF NOT EXISTS )?["'`]?(\w+)|^model (\w+) \{|^class (\w+)\((?:db\.Model|models\.Model|Base)\)/gim

const tally = (items) => [...items.reduce((m, x) => m.set(x, (m.get(x) || 0) + 1), new Map())].sort((a, b) => b[1] - a[1])

function readPackages(files) {
  return files.filter((f) => /(^|\/)package\.json$/.test(f.path)).slice(0, 8).flatMap((f) => {
    try {
      return [{ dir: f.path.split('/').slice(0, -1).join('/'), ...JSON.parse(f.code) }]
    } catch {
      return []
    }
  })
}

function findEntryPoints(parsed, packages) {
  const paths = new Set(parsed.filter((f) => f.role === 'source').map((f) => f.path))
  const found = new Set()
  const add = (dir, file) => {
    const path = [dir, String(file).replace(/^\.\//, '')].filter(Boolean).join('/')
    for (const p of [path, `${path}.js`, `${path}/index.js`]) if (paths.has(p)) return found.add(p)
  }
  for (const pkg of packages) {
    if (typeof pkg.main === 'string') add(pkg.dir, pkg.main)
    for (const bin of typeof pkg.bin === 'string' ? [pkg.bin] : Object.values(pkg.bin || {})) add(pkg.dir, bin)
    for (const script of [pkg.scripts?.start, pkg.scripts?.dev]) {
      const file = /\b([\w./-]+\.(?:js|ts|mjs|cjs|tsx))\b/.exec(script || '')
      if (file) add(pkg.dir, file[1])
    }
    if (!pkg.main) add(pkg.dir, 'index')
  }
  for (const f of parsed) {
    if (f.role !== 'source') continue
    const starts = /if __name__ == ['"]__main__['"]|\bFastAPI\(|\bFlask\(|^func main\(|\bfn main\(|static void main\(|createRoot\(|\.listen\(/m.test(f.code)
    if (starts && ENTRY.test(f.path)) found.add(f.path)
  }
  if (!found.size) [...paths].filter((p) => ENTRY.test(p)).sort((a, b) => a.length - b.length).slice(0, 3).forEach((p) => found.add(p))
  return [...found].sort((a, b) => a.split('/').length - b.split('/').length).slice(0, 8)
}

function buildOverview({ repoName, parsed, allFiles, graph, unitsById }) {
  const source = parsed.filter((f) => f.role === 'source')
  const packages = readPackages(allFiles)
  const out = [`Repo: ${repoName.replace('_', '/')}`]

  const described = packages.find((p) => p.description)
  if (described) out.push(`Description: ${described.description}`)

  const languages = tally(source.map((f) => LANGUAGE[f.path.split('.').pop()] || 'Other'))
  if (languages.length) out.push(`Languages: ${languages.map(([name, n]) => `${name} (${n} files)`).join(', ')}`)

  const folders = tally(source.map((f) => f.path.split('/').slice(0, -1).join('/') || '(top folder)')).slice(0, 24)
  out.push('Source folders:')
  for (const [folder] of folders.sort((a, b) => a[0].localeCompare(b[0]))) {
    const names = source.filter((f) => (f.path.split('/').slice(0, -1).join('/') || '(top folder)') === folder).map((f) => f.path.split('/').pop())
    out.push(`  ${folder}: ${names.slice(0, 12).join(', ')}${names.length > 12 ? `, and ${names.length - 12} more` : ''}`)
  }

  const entries = findEntryPoints(parsed, packages)
  if (entries.length) out.push(`Where it starts: ${entries.join(', ')}`)

  for (const p of packages.slice(0, 5)) {
    const deps = Object.keys(p.dependencies || {}).slice(0, 18)
    const scripts = Object.entries(p.scripts || {}).filter(([k]) => /^(start|dev|build|test)$/.test(k)).map(([k, v]) => `${k}: ${v}`)
    if (deps.length || scripts.length) {
      out.push(`Package ${p.dir || '(top folder)'}: ${[deps.length && `uses ${deps.join(', ')}`, scripts.length && `scripts ${scripts.join('; ')}`].filter(Boolean).join('. ')}`)
    }
  }

  const addresses = [...new Map(graph.routes.map((r) => [r.label, r.target?.name])).entries()].slice(0, 40)
  if (addresses.length) out.push(`Addresses the server answers: ${addresses.map(([label, name]) => (name && !name.includes('(') ? `${label} (${name})` : label)).join('; ')}`)

  const models = [...new Set(allFiles.flatMap((f) => (f.role && f.role !== 'source' ? [] : [...f.code.matchAll(STORED)].map((m) => m[1] || m[2] || m[3] || m[4]))))]
  if (models.length) out.push(`Kinds of data it stores: ${models.slice(0, 20).join(', ')}`)

  // Count real code only. A function used by 40 tests isn't central for that.
  const usesInSource = (by) => [...by.keys()].filter((id) => unitsById.has(id) || source.some((f) => id === `file:${f.path}`)).length
  const central = [...graph.calledBy].map(([id, by]) => [unitsById.get(id), usesInSource(by)]).filter(([u, n]) => u && n > 1)
    .sort((a, b) => b[1] - a[1]).slice(0, 10)
  if (central.length) out.push(`Most used functions: ${central.map(([u, n]) => `${u.name} in ${u.file} (used in ${n} places)`).join('; ')}`)

  return { text: out.join('\n').slice(0, 9000), entryPoints: entries, languages }
}

module.exports = { buildOverview }
