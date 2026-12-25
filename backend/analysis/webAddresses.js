// Joins a site to its server. When one function calls fetch('/api/login') and
// another file says router.post('/login', login), the code never mentions the
// link between them. The address does.

const METHODS = new Set(['get', 'post', 'put', 'patch', 'delete'])
const VERBS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']

// ----------------------------------------------------------- reading JavaScript

// The path in an address, with unknown parts as ":x". Null if it isn't one.
function pathOf(node) {
  const text = addressText(node)
  if (!text) return null
  const path = text.replace(/^https?:\/\/[^/]+/, '').split(/[?#]/)[0]
  return path.startsWith('/') ? path : null
}

function addressText(node) {
  if (node?.type === 'StringLiteral') return node.value
  if (node?.type === 'TemplateLiteral') {
    // `${API_URL}/api/users/${id}`: the first part is the server's address.
    return node.quasis.map((q, i) => (i === 0 ? q.value.cooked : (i === 1 && !node.quasis[0].value.cooked ? '' : ':x') + q.value.cooked)).join('')
  }
  if (node?.type === 'BinaryExpression' && node.operator === '+') {
    const right = addressText(node.right)
    const left = addressText(node.left)
    if (right?.startsWith('/')) return (left?.startsWith('/') ? left : '') + right // API + '/users'
    return left ? left + (right ?? ':x') : null // '/users/' + id
  }
  return null
}

const property = (object, name) => object?.type === 'ObjectExpression' && object.properties.find((p) => (p.key?.name || p.key?.value) === name)?.value

// Is this the server's app or router, rather than something that sends requests?
function isServer(path, object) {
  let root = object
  while (root?.type === 'CallExpression' || root?.type === 'MemberExpression') root = root.callee || root.object
  if (root?.type !== 'Identifier') return false
  const init = path.scope.getBinding(root.name)?.path.node.init
  const made = init?.type === 'CallExpression' || init?.type === 'NewExpression' ? init.callee : null
  const maker = made?.property?.name || made?.name
  if (maker) return /^(express|Router|fastify|Fastify|Hono|Koa|polka|restify|createServer)$/.test(maker)
  return /^(app|router|server|fastify)$/.test(root.name)
}

/**
 * Looks at one call. Adds to `web` when it declares a route, mounts a router
 * or sends a request.
 */
function readWebCall(path, web) {
  const { callee, arguments: args, loc } = path.node
  const line = loc.start.line

  if (callee.type === 'MemberExpression' && !callee.computed) {
    const verb = callee.property.name
    if (isServer(path, callee.object)) {
      if (METHODS.has(verb) || verb === 'all') {
        // router.get('/x', handler) or router.route('/x').get(handler)
        let inner = callee.object
        while (inner?.type === 'CallExpression' && inner.callee.property?.name !== 'route') inner = inner.callee.object
        const chained = inner?.type === 'CallExpression' ? pathOf(inner.arguments[0]) : null
        const own = chained ?? pathOf(args[0])
        const handler = args.at(-1)
        if (own && handler && (chained || args.length > 1)) {
          web.routes.push({ method: verb === 'all' ? '*' : verb.toUpperCase(), path: own, line, endLine: loc.end.line, on: callee.object.name, from: handler.start, to: handler.end })
        }
      } else if (verb === 'use' || verb === 'register' || verb === 'route') {
        const router = verb === 'register' ? args[0] : args.at(-1)
        const prefix = verb === 'register' ? pathOf(property(args[1], 'prefix')) : pathOf(args[0])
        const required = router?.type === 'CallExpression' && router.callee.name === 'require' ? router.arguments[0]?.value : null
        if (required || router?.type === 'Identifier') web.mounts.push({ prefix: prefix || '', local: router.name, required })
      }
      return
    }
    if (METHODS.has(verb)) {
      const address = pathOf(args[0])
      if (address) web.requests.push({ method: verb.toUpperCase(), path: address, line })
    }
    return
  }

  if (callee.type === 'Identifier' && /fetch|request|axios|^(http|api|ky|got)$/i.test(callee.name)) {
    const options = args[0]?.type === 'ObjectExpression' ? args[0] : args[1]
    const address = pathOf(args[0]) || pathOf(property(options, 'url'))
    const verb = property(options, 'method')?.value
    if (address) web.requests.push({ method: typeof verb === 'string' ? verb.toUpperCase() : 'GET', path: address, line })
  }
}

// Next.js declares routes with file names: app/api/users/[id]/route.ts
function nextRoute(filePath) {
  const app = /^(.*?\/)?(?:src\/)?app\/(.*?)\/?route\.[jt]sx?$/.exec(filePath)
  const pages = /^(.*?\/)?(?:src\/)?pages\/(api\/.*?)\.[jt]sx?$/.exec(filePath)
  const found = app || pages
  if (!found) return null
  const parts = found[2].split('/').filter((p) => p && !/^\(.*\)$/.test(p) && p !== 'index').map((p) => (p.startsWith('[') ? ':x' : p))
  return { root: found[1] || '', path: `/${parts.join('/')}`, exports: app ? VERBS : null }
}

// ----------------------------------------------------------- reading Python

// @app.post("/predict") above a function, with APIRouter(prefix="/ml")
function pythonRoutes(code, units) {
  const prefix = /(?:APIRouter|Blueprint)\([^)]*?(?:url_)?prefix\s*=\s*["']([^"']+)/.exec(code)?.[1] || ''
  const lines = code.split('\n')
  const routes = []
  for (const unit of units) {
    for (let n = unit.startLine; n <= unit.endLine && /^\s*(@|$)/.test(lines[n - 1]); n += 1) {
      const found = /@\w+\.(get|post|put|patch|delete|route)\(\s*["']([^"']+)["'](.*)/.exec(lines[n - 1])
      if (!found) continue
      const verbs = found[1] === 'route' ? (found[3].match(/GET|POST|PUT|PATCH|DELETE/g) || ['GET']) : [found[1].toUpperCase()]
      for (const method of verbs) routes.push({ method, path: prefix + found[2], line: n, endLine: n, unit })
    }
  }
  return routes
}

// ----------------------------------------------------------- joining both sides

const split = (path) => path.split('/').filter(Boolean).map((p) => (/^[:{<*]|:x/.test(p) ? ':x' : p.toLowerCase()))

// How well a request fits a route: null for no, otherwise lower is better.
function fit(request, route) {
  // The site may leave out a prefix that its base address adds, such as /api.
  const extra = route.length - request.length
  if (extra < 0 || extra > 2) return null
  let guesses = 0
  let named = 0
  for (let i = 0; i < request.length; i += 1) {
    const a = request[i]
    const b = route[i + extra]
    if (a === b) named += a === ':x' ? 0 : 1
    else if (b === ':x') guesses += 1
    else return null
  }
  return named ? extra * 10 + guesses : null
}

/**
 * @param files        parsed files, each with { path, web, exports, units }
 * @param handlerOf    (file, route) => the unit that handles it, if known
 * @param resolveLocal (file, name or require path) => path of the router's file
 * @returns {{ links: { file, line, target, routeFile, routeLine, label }[], routes: { label, target }[] }}
 */
function joinRequests(files, handlerOf, resolveLocal) {
  // Which addresses each file's router is mounted at.
  const mountedAt = new Map()
  for (const file of files) {
    for (const mount of file.web?.mounts || []) {
      const target = resolveLocal(file, mount)
      if (!target) continue
      if (!mountedAt.has(target)) mountedAt.set(target, [])
      mountedAt.get(target).push({ file: file.path, prefix: mount.prefix, only: target === file.path ? mount.local : null })
    }
  }
  const prefixes = (path, on, depth = 0) => {
    const mounts = (mountedAt.get(path) || []).filter((m) => (m.only ? m.only === on : true))
    if (!mounts.length || depth > 4) return ['']
    return mounts.flatMap((m) => (m.only ? [m.prefix] : prefixes(m.file, null, depth + 1).map((p) => p + m.prefix)))
  }

  const routes = []
  for (const file of files) {
    for (const route of file.web?.routes || []) {
      const target = handlerOf(file, route)
      for (const prefix of prefixes(file.path, route.on)) {
        routes.push({ ...route, file: file.path, target, full: prefix + route.path, parts: split(prefix + route.path), root: null })
      }
    }
    const next = nextRoute(file.path)
    if (next) {
      for (const unit of file.units) {
        const method = next.exports ? next.exports.find((v) => v === unit.name) : '*'
        if (method && (next.exports || unit.name === file.exports.default)) {
          routes.push({ method, path: next.path, full: next.path, parts: split(next.path), file: file.path, line: unit.startLine, endLine: unit.startLine, target: unit, root: next.root })
        }
      }
    }
  }

  const top = (path) => path.split('/')[0]
  const links = []
  for (const file of files) {
    for (const request of file.web?.requests || []) {
      const parts = split(request.path)
      const fits = routes.flatMap((route) => {
        if (route.method !== '*' && route.method !== request.method) return []
        // A Next.js app's own routes are only reached from inside that app.
        if (route.root != null && !file.path.startsWith(route.root)) return []
        const score = fit(parts, route.parts)
        if (score == null) return []
        const near = route.root != null || top(route.file) === top(file.path) ? 0 : 1
        return [{ route, score: score + near }]
      }).sort((a, b) => a.score - b.score)
      if (!fits.length) continue
      // Two equally good matches: better no link than a wrong one.
      if (fits[1]?.score === fits[0].score && fits[1].route.target !== fits[0].route.target) continue
      const { route } = fits[0]
      links.push({ file, line: request.line, target: route.target, routeFile: route.file, routeLine: route.line, label: `${request.method} ${route.full.replace(/:x/g, ':id').replace(/(.)\/$/, '$1')}` })
    }
  }
  return { links, routes: routes.map((r) => ({ label: `${r.method === '*' ? 'ANY' : r.method} ${r.full.replace(/:x/g, ':id').replace(/(.)\/$/, '$1')}`, target: r.target })) }
}

module.exports = { readWebCall, pythonRoutes, joinRequests }
