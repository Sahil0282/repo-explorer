// Reads every language that isn't JavaScript, using tree-sitter grammars.
//
// Each entry says which syntax nodes are functions, containers (classes and the
// like) and calls. The rest of the app never needs to know the language.

const { leadingDoc, cleanComment } = require('./text')
const { pythonRoutes } = require('./webAddresses')

const field = (name) => (node) => node.childForFieldName(name)
const firstOfType = (...types) => (node) => node.namedChildren.find((c) => types.includes(c.type)) || null

// C and C++ bury the name inside nested declarators.
function declaratorName(node) {
  let current = node.childForFieldName('declarator')
  while (current?.childForFieldName('declarator')) current = current.childForFieldName('declarator')
  return current
}

const LANGUAGES = {
  python: {
    exts: ['.py'],
    functions: ['function_definition'], containers: ['class_definition'], calls: { call: field('function') },
  },
  go: {
    exts: ['.go'],
    functions: ['function_declaration', 'method_declaration'], containers: ['type_spec'],
    calls: { call_expression: field('function') },
  },
  java: {
    exts: ['.java'],
    functions: ['method_declaration', 'constructor_declaration'],
    containers: ['class_declaration', 'interface_declaration', 'enum_declaration', 'record_declaration'],
    calls: { method_invocation: field('name'), object_creation_expression: field('type') },
  },
  ruby: {
    exts: ['.rb'],
    functions: ['method', 'singleton_method'], containers: ['class', 'module'], calls: { call: field('method') },
  },
  rust: {
    exts: ['.rs'],
    functions: ['function_item'], containers: ['impl_item', 'trait_item', 'struct_item', 'enum_item'],
    containerName: (node) => node.childForFieldName('name') || node.childForFieldName('type'),
    calls: { call_expression: field('function') },
  },
  php: {
    exts: ['.php'],
    functions: ['function_definition', 'method_declaration'],
    containers: ['class_declaration', 'interface_declaration', 'trait_declaration'],
    calls: { function_call_expression: field('function'), member_call_expression: field('name'), scoped_call_expression: field('name') },
  },
  c_sharp: {
    exts: ['.cs'],
    functions: ['method_declaration', 'constructor_declaration', 'local_function_statement'],
    containers: ['class_declaration', 'interface_declaration', 'struct_declaration', 'record_declaration'],
    calls: { invocation_expression: field('function'), object_creation_expression: field('type') },
  },
  c: {
    exts: ['.c', '.h'],
    functions: ['function_definition'], functionName: declaratorName, containers: ['struct_specifier'],
    calls: { call_expression: field('function') },
  },
  cpp: {
    exts: ['.cpp', '.cc', '.cxx', '.hpp', '.hh'],
    functions: ['function_definition'], functionName: declaratorName,
    containers: ['class_specifier', 'struct_specifier'], calls: { call_expression: field('function') },
  },
  kotlin: {
    exts: ['.kt', '.kts'],
    functions: ['function_declaration'], functionName: firstOfType('simple_identifier'),
    containers: ['class_declaration', 'object_declaration'], containerName: firstOfType('type_identifier', 'simple_identifier'),
    calls: { call_expression: (node) => node.firstNamedChild },
  },
  swift: {
    exts: ['.swift'],
    functions: ['function_declaration'], containers: ['class_declaration', 'protocol_declaration'],
    calls: { call_expression: (node) => node.firstNamedChild },
  },
}

const BY_EXT = new Map(Object.entries(LANGUAGES).flatMap(([id, l]) => l.exts.map((e) => [e, id])))

let engine
const grammars = new Map()

async function parserFor(id) {
  engine ??= (async () => {
    const treeSitter = require('web-tree-sitter')
    await treeSitter.Parser.init()
    return treeSitter
  })()
  const { Parser, Language } = await engine
  if (!grammars.has(id)) grammars.set(id, Language.load(require.resolve(`tree-sitter-wasms/out/tree-sitter-${id}.wasm`)))
  const parser = new Parser()
  parser.setLanguage(await grammars.get(id))
  return parser
}

// "self.store.save" -> "store.save", "Foo::bar" -> "Foo.bar", generics dropped
const tidy = (text) => text.replace(/<[^<>]*>/g, '').replace(/::|->|\?\./g, '.').replace(/^(self|this|\$this)\./, 'this.').replace(/[\s&*$]/g, '')

function pythonDocstring(node) {
  const first = node.childForFieldName('body')?.firstNamedChild
  const text = first?.type === 'expression_statement' ? first.firstNamedChild : null
  return text?.type === 'string' ? cleanComment(text.text.replace(/^[rubf]*("""|'''|"|')|("""|'''|"|')$/gi, '')) : ''
}

async function readOther(filePath, code) {
  const id = BY_EXT.get(filePath.slice(filePath.lastIndexOf('.')))
  const lang = LANGUAGES[id]
  const parser = await parserFor(id)
  const tree = parser.parse(code)
  const lines = code.split('\n')
  const units = []
  const refs = []

  const visit = (node, container) => {
    let inside = container
    if (lang.functions.includes(node.type)) {
      const own = (lang.functionName || field('name'))(node)
      if (own) {
        let owner = container
        // Go puts the type in the receiver: func (s *Server) Start()
        const receiver = id === 'go' && node.childForFieldName('receiver')
        if (receiver) owner = tidy(receiver.text.replace(/[()]/g, '').trim().split(/\s+/).pop())
        // Decorators carry the route in Flask and FastAPI, so include them.
        const shown = node.parent?.type === 'decorated_definition' ? node.parent : node
        const startLine = shown.startPosition.row + 1
        units.push({
          name: owner ? `${owner}.${tidy(own.text)}` : tidy(own.text),
          type: owner ? 'method' : 'function',
          startLine,
          endLine: shown.endPosition.row + 1,
          doc: [leadingDoc(lines, startLine), id === 'python' ? pythonDocstring(node) : ''].filter(Boolean).join('\n'),
        })
      }
    } else if (lang.containers.includes(node.type)) {
      const own = (lang.containerName || field('name'))(node)
      // A C struct used as a type has no body and isn't a definition.
      if (own && (node.childForFieldName('body') || !['c', 'cpp'].includes(id))) {
        inside = tidy(own.text)
        const startLine = node.startPosition.row + 1
        if (node.type !== 'impl_item') {
          units.push({
            name: inside, type: 'class', startLine, endLine: node.endPosition.row + 1,
            doc: [leadingDoc(lines, startLine), id === 'python' ? pythonDocstring(node) : ''].filter(Boolean).join('\n'),
          })
        }
      }
    } else if (lang.calls[node.type]) {
      const callee = lang.calls[node.type](node)
      if (callee && callee.text.length < 120) refs.push({ line: node.startPosition.row + 1, member: tidy(callee.text), called: true })
    }
    for (const child of node.namedChildren) if (child) visit(child, inside)
  }

  try {
    visit(tree.rootNode, null)
  } finally {
    tree.delete()
    parser.delete()
  }
  const web = { routes: id === 'python' ? pythonRoutes(code, units) : [], mounts: [], requests: [] }
  return { units, imports: [], exports: { default: null, names: {}, from: [] }, refs, web }
}

module.exports = { EXTENSIONS: new Set(BY_EXT.keys()), readOther }
