const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { readRepo, findUnit } = require('../analysis/repoModel')
const { connections, confirmFlow, fileConnections, flowFor, joinIslands } = require('../utils/connections')

async function read(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reading-'))
  for (const [name, code] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true })
    fs.writeFileSync(path.join(dir, name), code)
  }
  try {
    return await readRepo(dir, 'owner_repo')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

const names = (model, file) => model.files.get(file).units.map((u) => u.name)
const unit = (model, name) => [...model.unitsById.values()].find((u) => u.name === name)
const links = (model) => [...model.graph.calls].filter(([from]) => !from.startsWith('file:')).flatMap(([from, to]) =>
  [...to].map(([id, edge]) => `${model.unitsById.get(from).name} ${edge.certain ? '->' : '~>'} ${model.unitsById.get(id).name}`)).sort()

test('functions get the name a person would use', async () => {
  const model = await read({
    'src/app.jsx': `
      app.use = function use() { return 1 }
      app.get('/users/:id', auth, async (req, res) => {
        res.send('hi')
      })
      const Button = forwardRef((props, ref) => {
        return <button ref={ref} />
      })
      const doubled = list.map((x) => {
        const y = x * 2
        return y
      })
      const store = {
        save() { return 1 },
        load: () => { return 2 },
      }
      export class Cart {
        total() { return 3 }
        add = () => { return 4 }
      }`,
    'src/widgets/index.js': 'export default function () { return 5 }',
  })
  const found = names(model, 'src/app.jsx')
  for (const name of ['app.use', "app.get('/users/:id')", 'Button', 'store.save', 'store.load', 'Cart', 'Cart.total', 'Cart.add']) {
    assert.ok(found.includes(name), `${name} in ${found}`)
  }
  assert.ok(!found.includes('doubled'), 'a callback is not named after the variable its result goes into')
  assert.deepEqual(names(model, 'src/widgets/index.js'), ['widgets'])
})

test('tests and examples do not become functions', async () => {
  const model = await read({
    'lib/a.js': 'function real() { return 1 }',
    'test/a.test.js': "describe('real', () => { it('returns one', () => { real() }) })",
    'examples/b.js': 'function sample() { return 2 }',
  })
  assert.deepEqual(model.chunks.filter((c) => c.kind === 'function').map((c) => c.name), ['real'])
  const tests = model.chunks.find((c) => c.kind === 'test')
  assert.match(tests.doc, /returns one/)
  assert.equal(model.stats.functions, 1)
})

test('top-level code, docs and package.json are searchable', async () => {
  const model = await read({
    'server.js': "const app = express()\napp.use(cors())\napp.set('port', 3000)\nfunction boot() {\n  return app\n}\n",
    'README.md': '# Shop\n\nA small shop that sells tea to people who like tea.\n',
    'package.json': '{"name":"shop","description":"Sells tea","main":"server.js"}',
  })
  const by = Object.fromEntries(model.chunks.map((c) => [c.kind, c]))
  assert.match(by.module.code, /app\.use\(cors/)
  assert.doesNotMatch(by.module.code, /function boot/)
  assert.equal(by.doc.name, 'Shop')
  assert.equal(by.doc.pinned, true)
  assert.match(model.overview.text, /Sells tea/)
  assert.match(model.overview.text, /Where it starts: server\.js/)
})

test('line numbers point at the code they belong to', async () => {
  const code = Array.from({ length: 400 }, (_, i) => `  step(${i})`).join('\n')
  const source = `// setup\nconst a = make()\nconst b = make()\n\nfunction long() {\n${code}\n}\n\nrun(a, b)\nrun(b, a)\n`
  const model = await read({ 'long.js': source })
  const lines = source.split('\n')
  for (const chunk of model.chunks) {
    const expected = chunk.segments.flatMap(([from, to]) => lines.slice(from - 1, to))
    assert.deepEqual(chunk.code.split('\n'), expected, chunk.name)
  }
  assert.ok(model.chunks.filter((c) => c.name === 'long').length >= 3, 'long functions are split')
})

test('links follow imports, renames, index files and require', async () => {
  const model = await read({
    'src/main.ts': "import { save as store } from './lib'\nimport * as fmt from './format.js'\nimport run from './run'\nexport function main() {\n  store()\n  fmt.pretty()\n  run()\n}",
    'src/lib/index.ts': "export * from './db'",
    'src/lib/db.ts': 'export function save() { return connect() }\nfunction connect() { return 1 }',
    'src/format.ts': 'export const pretty = () => { return 2 }',
    'src/run.ts': 'export default function start() { return 3 }',
    'old.js': "const { helper } = require('./util')\nconst util = require('./util')\nfunction legacy() {\n  helper()\n  util.other()\n}",
    'util.js': 'function helper() { return 1 }\nfunction other() { return 2 }\nmodule.exports = { helper, other }',
  })
  assert.deepEqual(links(model), [
    'legacy -> helper', 'legacy -> other', 'main -> pretty', 'main -> save', 'main -> start', 'save -> connect',
  ])
})

test('a local variable hides an import with the same name', async () => {
  const model = await read({
    'a.js': "import { go } from './b'\nfunction one() {\n  const go = () => { return 0 }\n  return go()\n}\nfunction two() {\n  return go()\n}",
    'b.js': 'export function go() { return 1 }',
  })
  const target = [...model.unitsById.values()].find((u) => u.name === 'go' && u.file === 'b.js')
  assert.deepEqual(connections(model, target).usedBy.map((u) => u.name), ['two'])
})

test('methods matched by name alone are marked as uncertain, and common names are skipped', async () => {
  const model = await read({
    'cart.js': 'class Cart {\n  checkoutNow() {\n    return this.sum()\n  }\n  sum() {\n    return 1\n  }\n  get() {\n    return 2\n  }\n}',
    'page.js': 'function click(cart) {\n  cart.checkoutNow()\n  cart.get()\n}',
  })
  assert.deepEqual(links(model), ['Cart.checkoutNow -> Cart.sum', 'click ~> Cart.checkoutNow'])
})

test('reach counts callers of callers, without tests', async () => {
  const model = await read({
    'a.js': 'export function base() { return 1 }',
    'b.js': "import { base } from './a'\nexport function middle() { return base() }",
    'c.js': "import { middle } from './b'\nexport function top() { return middle() }\ntop()",
    'test/a.test.js': "import { base } from '../a'\ntest('x', () => { base() })",
  })
  const result = connections(model, unit(model, 'base'))
  assert.deepEqual(result.usedBy.map((u) => u.name), ['middle'])
  assert.equal(result.tests.length, 1)
  assert.deepEqual(result.reach, { functions: 2, files: 2, capped: false })
})

test('a call path line is confirmed only when the code shows the call', async () => {
  const model = await read({ 'a.js': 'function one() {\n  return two()\n}\nfunction two() {\n  return 2\n}\nfunction three() {\n  return 3\n}' })
  const node = (id, line) => ({ id, label: id, type: 'function', file: 'a.js', startLine: line, endLine: line })
  const flow = { nodes: [node('a', 1), node('b', 4), node('c', 7), { id: 'd', label: 'Reader clicks', type: 'user_action' }], edges: [{ source: 'a', target: 'b' }, { source: 'b', target: 'c' }, { source: 'd', target: 'a' }] }
  assert.deepEqual(confirmFlow(model, flow, findUnit).edges.map((e) => e.confirmed), [true, false, null])
})

test('functions kept in an exported object keep their links', async () => {
  const model = await read({
    'api/index.js': "export { authApi } from './auth.js'\nimport http from './http.js'\nconst api = { ping() { return http.ask() } }\nexport default api",
    'api/http.js': 'const http = { ask() { return 1 } }\nexport default http',
    'api/auth.js': 'export const authApi = {\n  login: () => { return 1 },\n}',
    'page.js': "import api, { authApi } from './api'\nfunction submit() {\n  authApi.login()\n}\nfunction check() {\n  return api.ping()\n}\nfunction later() {\n  return { run: authApi.login }\n}",
  })
  assert.deepEqual(links(model), ['api.ping -> http.ask', 'check -> api.ping', 'later -> authApi.login', 'submit -> authApi.login'])
})

const requests = (model) => [...model.graph.calls].flatMap(([from, to]) => [...to].filter(([, e]) => e.via)
  .map(([id, e]) => `${model.unitsById.get(from)?.name || from} | ${e.via.label} | ${model.unitsById.get(id)?.name || id}`)).sort()

test('a request from the site leads to the server function that handles it', async () => {
  const model = await read({
    'client/api.js': "import axios from 'axios'\nconst api = axios.create()\nexport const users = {\n  one: (id) => api.get(`/users/${id}`),\n  add: (data) => api.post('/users', data),\n}\nexport async function health() {\n  return fetch(`${API_URL}/api/health?x=1`)\n}\nexport function drop(id) {\n  return fetch('/api/users/' + id, { method: 'DELETE' })\n}",
    'server/app.js': "const express = require('express')\nconst app = express()\napp.use('/api/users', limit, require('./users.routes'))\napp.get('/api/health', (req, res) => {\n  res.json({ ok: true })\n})",
    'server/users.routes.js': "const { Router } = require('express')\nconst users = require('./users')\nconst routes = Router()\nroutes.get('/:id', check, users.find)\nroutes.route('/').get(users.list).post(guard(users.create))\nroutes.delete('/:id', users.remove)\nmodule.exports = routes",
    'server/users.js': 'exports.find = () => { return 1 }\nexports.list = () => { return 2 }\nexports.create = () => { return 3 }\nexports.remove = () => { return 4 }',
  })
  assert.deepEqual(requests(model), [
    "drop | DELETE /api/users/:id | exports.remove", "health | GET /api/health | app.get('/api/health')",
    'users.add | POST /api/users | exports.create', 'users.one | GET /api/users/:id | exports.find',
  ])
})

test('requests reach Python and Next.js servers, and unknown addresses link to nothing', async () => {
  const model = await read({
    'web/page.tsx': "export async function score() {\n  await fetch('http://localhost:8001/ml/score', { method: 'POST' })\n  await fetch('/logo.svg')\n  return new Map().get('/ml/score')\n}",
    'ml/main.py': 'router = APIRouter(prefix="/ml")\n\n@router.post("/score")\ndef predict(data):\n    return 1\n',
    'shop/src/app/api/cart/[id]/route.ts': 'export async function GET() { return 1 }\nexport async function POST() { return 2 }',
    'shop/src/components/Cart.tsx': 'export function Cart({ id }) {\n  fetch(`/api/cart/${id}`)\n}',
    'other/Cart.tsx': 'export function Other({ id }) {\n  fetch(`/api/cart/${id}`)\n}',
  })
  assert.deepEqual(requests(model), ['Cart | GET /api/cart/:id | GET', 'score | POST /ml/score | predict'])
})

test('two routes that fit equally well are not guessed between', async () => {
  const route = "const router = require('express').Router()\nrouter.get('/items', (req, res) => {\n  res.send('x')\n})"
  const model = await read({ 'site.js': "function load() {\n  return fetch('/items')\n}", 'a/r.js': route, 'b/r.js': route })
  assert.deepEqual(requests(model), [])
})

test('there is always a call path, even when the AI gives no steps', async () => {
  const model = await read({
    'index.js': "import { boot } from './boot.js'\nboot()\n",
    'boot.js': "import { connect } from './db.js'\nexport function boot() { return connect() }",
    'db.js': 'export function connect() { return open() }\nfunction open() { return 1 }',
  })
  const nothing = { nodes: [], edges: [] }
  const sources = [{ file: 'boot.js', name: 'boot', startLine: 2, endLine: 2 }, { file: 'README.md', name: 'Readme', startLine: 1, endLine: 3 }]

  const cited = flowFor(model, { flow: nothing, text: 'It boots [1:2].', sources }, findUnit)
  assert.deepEqual([cited.from, cited.about], ['code', 'functions'])
  assert.deepEqual(cited.nodes.map((n) => n.label).sort(), ['boot', 'connect', 'index.js', 'open'])
  assert.ok(cited.edges.every((e) => e.confirmed))

  const broad = flowFor(model, { flow: nothing, text: 'It is a tool [2:1].', sources }, findUnit)
  assert.equal(broad.about, 'parts')
  assert.deepEqual(broad.edges.map((e) => `${e.source} -> ${e.target}`).sort(), ['boot.js -> db.js', 'index.js -> boot.js'])
})

test('the flow from the AI always comes first, whatever the question', async () => {
  const model = await read({ 'index.js': "import './a.js'\nimport './b.js'", 'a.js': 'export function a() { return 1 }', 'b.js': 'export function b() { return 1 }' })
  const step = (id) => ({ id, label: id, detail: 'What happens.', type: 'user_action' })
  const flow = { nodes: [step('Open the page'), step('See the result')], edges: [{ source: 'Open the page', target: 'See the result', label: '' }] }
  const shown = flowFor(model, { flow, text: 'It is a tool [1:1].', sources: [{ file: 'index.js', startLine: 1, endLine: 2 }] }, findUnit)
  assert.equal(shown.from, 'answer')
  assert.deepEqual(shown.nodes, flow.nodes, 'the words the AI chose are kept')
  assert.equal(shown.edges[0].confirmed, null, 'a link between two people-steps has nothing to check')
})

test('two flows are joined where the story brings them together', () => {
  const n = (id, type = 'function') => ({ id, type })
  const e = (source, target) => ({ source, target, label: '' })
  const joined = (nodes, edges) => joinIslands(nodes, edges).slice(edges.length).map((l) => `${l.source}>${l.target}`)
  // A person opens the page; meanwhile a timer saves results that the page shows.
  assert.deepEqual(joined([n('open', 'user_action'), n('fetch'), n('timer', 'background_process'), n('save'), n('show', 'output')], [e('open', 'fetch'), e('fetch', 'show'), e('timer', 'save')]), ['save>show'])
  // A side effect follows from the step before it.
  assert.deepEqual(joined([n('a', 'user_action'), n('b'), n('c'), n('mail'), n('log')], [e('a', 'b'), e('b', 'c'), e('mail', 'log')]), ['c>mail'])
  assert.deepEqual(joined([n('a'), n('b')], [e('a', 'b')]), [])
})

test('steps the AI left unconnected are joined in order', async () => {
  const model = await read({ 'a.js': 'function one() {\n  return two()\n}\nfunction two() {\n  return 2\n}' })
  const node = (id, line) => ({ id, label: id, type: 'function', file: 'a.js', startLine: line, endLine: line })
  const flow = confirmFlow(model, { nodes: [node('a', 1), node('b', 4)], edges: [] }, findUnit)
  assert.deepEqual(flow.edges.map((e) => [e.source, e.target, e.confirmed]), [['a', 'b', true]])
})

test('code outside functions has links too', async () => {
  const model = await read({
    'routes.js': "import { login } from './auth.js'\nimport settings from './settings.js'\nconst router = Router()\nrouter.post('/login', login)\nexport default router",
    'auth.js': 'export function login() { return 1 }',
    'settings.js': 'export default { a: 1 }',
    'app.js': "import router from './routes.js'\napp.use(router)",
  })
  const result = fileConnections(model, 'routes.js')
  assert.deepEqual(result.uses.map((u) => u.name || u.file).sort(), ['login', 'settings.js'])
  assert.deepEqual(result.usedBy.map((u) => u.file), ['app.js'])
  assert.equal(result.reach.files, 1)
  assert.equal(fileConnections(model, 'settings.js').reach.files, 2, 'routes.js, and app.js through it')
})

test('other languages are read too', async () => {
  const model = await read({
    'app.py': '@app.get("/items")\ndef items():\n    """Lists every item."""\n    return load()\n\ndef load():\n    return []\n\nclass Store:\n    def save(self):\n        return self.check()\n    def check(self):\n        return 1\n',
    'main.go': 'package main\n\n// Start runs it.\nfunc (s *Server) Start() {\n\tprepare()\n}\n\nfunc prepare() {\n}\n',
    'Cart.java': 'class Cart {\n  int total() {\n    return subtotal();\n  }\n  int subtotal() {\n    return 1;\n  }\n}',
    'lib.rs': 'impl Tree {\n    fn grow(&self) {\n        water()\n    }\n}\n\nfn water() {\n}\n',
    'shop.rb': 'class Shop\n  def open\n    greet\n  end\nend\n',
    'a.php': '<?php\nclass User {\n  function login() {\n    return 1;\n  }\n}',
    'b.cs': 'class Box {\n  void Fill() {\n    return;\n  }\n}',
    'c.c': 'int add(int a, int b) {\n  return a + b;\n}\n',
    'd.kt': 'class Dog {\n  fun bark() {\n    println()\n  }\n}',
    'e.swift': 'class Cat {\n  func purr() {\n    return\n  }\n}',
  })
  const expected = {
    'app.py': ['items', 'load', 'Store', 'Store.save', 'Store.check'], 'main.go': ['Server.Start', 'prepare'],
    'Cart.java': ['Cart', 'Cart.total', 'Cart.subtotal'], 'lib.rs': ['Tree.grow', 'water'], 'shop.rb': ['Shop', 'Shop.open'],
    'a.php': ['User', 'User.login'], 'b.cs': ['Box', 'Box.Fill'], 'c.c': ['add'], 'd.kt': ['Dog', 'Dog.bark'], 'e.swift': ['Cat', 'Cat.purr'],
  }
  for (const [file, list] of Object.entries(expected)) assert.deepEqual(names(model, file), list, file)
  assert.equal(unit(model, 'items').startLine, 1, 'the route decorator is part of the function')
  assert.match(unit(model, 'items').doc, /Lists every item/)
  for (const link of ['items -> load', 'Store.save -> Store.check', 'Server.Start -> prepare', 'Tree.grow -> water', 'Cart.total -> Cart.subtotal']) {
    assert.ok(links(model).includes(link), `${link} in ${links(model)}`)
  }
})

test('broken and generated files do not stop the rest', async () => {
  const model = await read({
    'broken.js': 'function ( { ]]] nope',
    'jquery.min.js': 'function a(){}',
    'types.d.ts': 'export function declared(): void',
    'good.js': 'function good() { return 1 }',
  })
  assert.deepEqual([...model.unitsById.values()].map((u) => u.name), ['good'])
})
