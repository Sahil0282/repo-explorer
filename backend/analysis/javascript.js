// Reads JavaScript and TypeScript, including .vue and .svelte files.
//
// For each file it returns the functions and classes worth indexing, plus what
// callGraph.js needs to work out who uses what: imports, exports, references.

const parser = require('@babel/parser')
const traverse = require('@babel/traverse').default
const { leadingDoc } = require('./text')
const { readWebCall } = require('./webAddresses')

const EXTENSIONS = new Set(['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.mts', '.cts', '.vue', '.svelte'])

// Vue and Svelte: blank out everything but the script, so lines still match.
function scriptOnly(code) {
  let out = code.replace(/[^\n]/g, ' ')
  for (const match of code.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
    const start = match.index + match[0].indexOf('>') + 1
    out = out.slice(0, start) + match[1] + out.slice(start + match[1].length)
  }
  return out
}

function parse(code, ext) {
  const common = ['decorators-legacy', 'explicitResourceManagement']
  const attempts = ['.ts', '.mts', '.cts'].includes(ext)
    ? [['typescript', ...common]]
    : ['.tsx', '.vue', '.svelte'].includes(ext)
      ? [['typescript', 'jsx', ...common], ['typescript', ...common]]
      : [['jsx', 'flow', ...common], ['typescript', 'jsx', ...common]]

  for (const plugins of attempts) {
    try {
      return parser.parse(code, { sourceType: 'unambiguous', plugins, errorRecovery: true, allowReturnOutsideFunction: true })
    } catch { /* try the next set of plugins */ }
  }
  return null
}

const keyName = (key) => key?.name ?? key?.value ?? key?.id?.name ?? null
const literal = (node) =>
  node?.type === 'StringLiteral' ? node.value
    : node?.type === 'TemplateLiteral' && node.quasis.length === 1 ? node.quasis[0].value.cooked
      : null

function dotted(node) {
  if (!node) return null
  if (node.type === 'Identifier') return node.name
  if (node.type === 'ThisExpression') return 'this'
  if (node.type === 'MemberExpression' || node.type === 'OptionalMemberExpression') {
    const object = dotted(node.object)
    const property = node.computed ? literal(node.property) : keyName(node.property)
    return object && property != null ? `${object}.${property}` : null
  }
  return null
}

const ownerClass = (path) => {
  const cls = path.findParent((p) => p.isClass())
  return cls?.node.id?.name || (cls?.parentPath?.isVariableDeclarator() ? cls.parent.id.name : null)
}

// Work out what a person would call this function, and which lines to show.
// Returns { name, node } where node covers the whole statement when that adds
// something, such as the route in app.get('/users', auth, handler).
function describe(path, fileStem) {
  const { node, parentPath: parent } = path
  if (path.isFunctionDeclaration() && node.id && !parent.isExportDefaultDeclaration()) return { name: node.id.name, node }

  if (path.isClassMethod() || path.isClassPrivateMethod()) {
    const cls = ownerClass(path)
    const own = keyName(node.key) || 'method'
    return { name: cls ? `${cls}.${own}` : own, node }
  }
  if (path.isObjectMethod()) return { name: objectMember(path, keyName(node.key)), node }
  if (parent.isObjectProperty()) return { name: objectMember(parent, keyName(parent.node.key)), node: parent.node }
  if (parent.isClassProperty() || parent.isClassPrivateProperty()) {
    const cls = ownerClass(path)
    const own = keyName(parent.node.key)
    return { name: cls ? `${cls}.${own}` : own, node: parent.node }
  }
  if (parent.isVariableDeclarator() && parent.node.id.name) return { name: parent.node.id.name, node: parent.parent }
  if (parent.isAssignmentExpression()) {
    const target = dotted(parent.node.left)
    const isDefault = target === 'module.exports'
    return { name: isDefault ? fileStem : target?.replace(/^module\.exports\./, 'exports.') || null, node: parent.node }
  }
  if (parent.isExportDefaultDeclaration()) return { name: node.id?.name || fileStem, node: parent.node }
  if (node.id?.name) return { name: node.id.name, node }

  if (parent.isCallExpression() && path.listKey === 'arguments') {
    const callee = dotted(parent.node.callee)
    const holder = parent.parentPath
    // const Button = forwardRef(() => ...), but not const x = list.map(() => ...)
    if ((parent.node.callee.type === 'Identifier' || callee?.startsWith('React.')) && callee !== 'require') {
      if (holder.isVariableDeclarator() && holder.node.id.name) return { name: holder.node.id.name, node: holder.parent }
      if (holder.isExportDefaultDeclaration()) return { name: fileStem, node: holder.node }
    }
    // app.get('/users', ...), emitter.on('close', ...), describe('...', ...)
    const first = parent.node.arguments.slice(0, path.key).map(literal).find((text) => text != null)
    if (callee && first != null && first.length <= 80) {
      return { name: `${callee}('${first}')`, node: holder.isExpressionStatement() ? holder.node : parent.node }
    }
  }
  // export default isSupported && function () { ... }
  if (!path.getFunctionParent() && path.findParent((p) => p.isExportDefaultDeclaration())) return { name: fileStem, node }
  return { name: null, node }
}

// { save() {} } inside "const store = { ... }" becomes store.save
function objectMember(memberPath, own) {
  const holder = memberPath.parentPath?.parentPath
  if (!own) return null
  if (holder?.isVariableDeclarator() && holder.node.id.name) return `${holder.node.id.name}.${own}`
  if (holder?.isAssignmentExpression()) {
    const target = dotted(holder.node.left)
    if (target && target !== 'module.exports') return `${target}.${own}`
  }
  return own
}

const isRequire = (node) => node?.type === 'CallExpression' && node.callee.name === 'require' && literal(node.arguments[0])

function readJavaScript(filePath, source) {
  const ext = filePath.slice(filePath.lastIndexOf('.'))
  const code = ext === '.vue' || ext === '.svelte' ? scriptOnly(source) : source
  const ast = parse(code, ext)
  if (!ast) return null

  const lines = source.split('\n')
  const base = filePath.split('/').pop().replace(/\.[^.]+$/, '')
  const fileStem = base === 'index' ? filePath.split('/').slice(-2, -1)[0] || 'index' : base

  const units = []
  const byNode = new Map() // AST node of a function or class -> its unit
  const imports = []       // { from, imported, local }; imported "*" is the whole module
  const exported = { default: null, names: {}, from: [] }
  const refs = []          // { line, at, unit } | { from, imported, member } | { member, called }
  const web = { routes: [], mounts: [], requests: [] }

  const add = (path, name, node, type) => {
    const unit = {
      name, type,
      startLine: node.loc.start.line,
      endLine: node.loc.end.line,
      doc: leadingDoc(lines, node.loc.start.line),
    }
    units.push(unit)
    byNode.set(path.node, unit)
    return unit
  }

  try {
    // First pass: what exists in this file.
    traverse(ast, {
      Function(path) {
        const { name, node } = describe(path, fileStem)
        add(path, name, node, path.isClassMethod() || path.isObjectMethod() ? 'method' : 'function')
      },
      Class(path) {
        const name = path.node.id?.name ||
          (path.parentPath.isVariableDeclarator() ? path.parent.id.name : path.parentPath.isExportDefaultDeclaration() ? fileStem : null)
        if (name) add(path, name, path.node, 'class')
      },
      ImportDeclaration({ node }) {
        for (const s of node.specifiers) {
          imports.push({
            from: node.source.value,
            local: s.local.name,
            imported: s.type === 'ImportDefaultSpecifier' ? 'default' : s.type === 'ImportNamespaceSpecifier' ? '*' : keyName(s.imported),
          })
        }
        if (!node.specifiers.length) imports.push({ from: node.source.value, local: null, imported: null })
      },
      ExportAllDeclaration({ node }) { exported.from.push({ name: '*', from: node.source.value, imported: '*' }) },
      ExportNamedDeclaration({ node }) {
        for (const s of node.specifiers) {
          const name = keyName(s.exported)
          if (node.source) exported.from.push({ name, from: node.source.value, imported: s.local?.name || '*' })
          else if (name === 'default') exported.default = s.local.name
          else exported.names[name] = s.local.name
        }
      },
      ExportDefaultDeclaration({ node }) {
        exported.default = node.declaration.id?.name || node.declaration.name || fileStem
      },
      VariableDeclarator({ node }) {
        const from = isRequire(node.init) || (node.init?.type === 'MemberExpression' && isRequire(node.init.object))
        if (!from) return
        if (node.init.type === 'MemberExpression' && node.id.type === 'Identifier') {
          imports.push({ from, local: node.id.name, imported: keyName(node.init.property) })
        } else if (node.id.type === 'Identifier') {
          imports.push({ from, local: node.id.name, imported: '*' })
        } else if (node.id.type === 'ObjectPattern') {
          for (const p of node.id.properties) {
            if (p.type === 'ObjectProperty') imports.push({ from, local: p.value.name || p.value.left?.name, imported: keyName(p.key) })
          }
        }
      },
      AssignmentExpression({ node }) {
        const target = dotted(node.left)
        if (target === 'module.exports') {
          if (node.right.type === 'Identifier') exported.default = node.right.name
          else if (node.right.type === 'ObjectExpression') {
            for (const p of node.right.properties) if (p.type === 'ObjectProperty' && p.value.name) exported.names[keyName(p.key)] = p.value.name
          } else exported.default = fileStem
        } else {
          const m = /^(?:module\.)?exports\.([\w$]+)$/.exec(target || '')
          if (m) exported.names[m[1]] = node.right.name || `exports.${m[1]}`
        }
      },
    })

    // Second pass: who uses what. Babel's scopes sort out shadowed names.
    const importByLocal = new Map(imports.filter((i) => i.local).map((i) => [i.local, i]))
    traverse(ast, {
      ReferencedIdentifier(path) {
        const { name } = path.node
        const binding = path.scope.getBinding(name)
        if (!binding) return
        const line = path.node.loc.start.line
        const at = path.node.start

        const imported = importByLocal.get(name)
        if (imported && binding.scope.path.isProgram()) {
          const parent = path.parentPath
          const viaMember = parent.isMemberExpression() && path.key === 'object' && !parent.node.computed
            ? keyName(parent.node.property)
            : parent.isJSXMemberExpression() && path.key === 'object' ? parent.node.property.name : null
          refs.push({ line, at, from: imported.from, imported: imported.imported, member: viaMember })
          return
        }

        let target = binding.path.node
        if (binding.path.isVariableDeclarator()) {
          target = target.init
          if (target?.type === 'CallExpression') target = target.arguments.find((a) => byNode.has(a))
        }
        const unit = byNode.get(target)
        if (unit) refs.push({ line, at, unit })
        // const { login } = useAuth(); login(): only the name is known.
        else if (binding.path.isVariableDeclarator() && binding.path.node.id.type === 'ObjectPattern' && path.key === 'callee') {
          refs.push({ line, at, member: name, called: true, loose: true })
        }
      },
      CallExpression(path) {
        readWebCall(path, web)
        // module.exports = require('./x') and import('./page')
        const { callee, arguments: args } = path.node
        const from = (callee.name === 'require' || callee.type === 'Import') && literal(args[0])
        if (from && !imports.some((i) => i.from === from)) imports.push({ from, local: null, imported: null })
      },
      'MemberExpression|OptionalMemberExpression'(path) {
        const parent = path.parentPath
        const called = (parent.isCallExpression() || parent.isOptionalCallExpression()) && path.key === 'callee'
        const full = dotted(path.node)
        if (!full || full.split('.').length > 3) return
        const root = full.split('.')[0]
        if (importByLocal.has(root)) return // handled above
        if (called || root === 'this') refs.push({ line: path.node.loc.start.line, at: path.node.start, member: full, called })
      },
    })
  } catch {
    // Badly broken file: keep whatever was found before the failure.
  }

  return { units, imports, exports: exported, refs, web }
}

module.exports = { EXTENSIONS, readJavaScript }
