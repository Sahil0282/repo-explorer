import { useMemo, useState } from 'react'
import { ChevronRight, Search } from 'lucide-react'

function filterTree(nodes, needle) {
  return nodes.flatMap((node) => {
    if (node.type === 'file') return node.path.toLowerCase().includes(needle) ? [node] : []
    const children = filterTree(node.children || [], needle)
    return children.length ? [{ ...node, children }] : []
  })
}

// Folders first, then files, each in name order.
const inOrder = (nodes) =>
  [...nodes].sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'file' ? 1 : -1))

function Row({ node, path, depth, state }) {
  const pad = { paddingLeft: `${0.75 + depth * 0.875}rem` }

  if (node.type === 'file') {
    const open = node.path === state.selected
    const cited = state.cited.has(node.path)
    return (
      <li>
        <button
          type="button"
          onClick={() => state.onOpen(node.path)}
          aria-current={open ? 'true' : undefined}
          title={node.path}
          style={pad}
          className={`w-full min-h-[34px] pr-3 flex items-center gap-2 text-left text-[0.9375rem] ${
            open ? 'bg-ink text-white' : 'hover:bg-bar'
          }`}
        >
          <span className="w-4 shrink-0" aria-hidden="true" />
          <span className={`truncate ${cited && !open ? 'bg-marker px-1 -mx-1' : ''}`}>{node.name}</span>
          {cited && <span className="sr-only">(cited in the open answer)</span>}
        </button>
      </li>
    )
  }

  const open = state.filtering || (state.toggled[path] ?? state.ancestors.has(path))
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => state.onToggle(path, !open)}
        style={pad}
        className="w-full min-h-[34px] pr-3 flex items-center gap-2 text-left text-[0.9375rem] font-semibold hover:bg-bar"
      >
        <ChevronRight size={16} strokeWidth={2.25} aria-hidden="true" className={`shrink-0 transition-transform duration-150 ${open ? 'rotate-90' : ''}`} />
        <span className="truncate">{node.name}</span>
      </button>
      {open && (
        <ul>
          {inOrder(node.children || []).map((child) => (
            <Row key={child.name} node={child} path={`${path}/${child.name}`} depth={depth + 1} state={state} />
          ))}
        </ul>
      )}
    </li>
  )
}

// Folders start closed. The ones holding the open file or a cited file open
// themselves, and a manual open or close always wins.
export default function FileList({ tree, selected, cited, onOpen }) {
  const [query, setQuery] = useState('')
  const [toggled, setToggled] = useState({})
  const needle = query.trim().toLowerCase()

  const ancestors = useMemo(() => {
    const set = new Set()
    for (const file of [selected, ...cited]) {
      const parts = (file || '').split('/').slice(0, -1)
      parts.forEach((_, i) => set.add(`/${parts.slice(0, i + 1).join('/')}`))
    }
    return set
  }, [selected, cited])

  const shown = useMemo(() => (needle ? filterTree(tree, needle) : tree), [tree, needle])
  const state = {
    selected, cited, ancestors, toggled, onOpen,
    filtering: Boolean(needle),
    onToggle: (path, open) => setToggled((t) => ({ ...t, [path]: open })),
  }

  return (
    <div className="h-full flex flex-col min-h-0">
      <label className="shrink-0 flex items-center gap-2 px-3 h-[52px] border-b border-rule focus-within:bg-bar">
        <Search size={17} aria-hidden="true" className="shrink-0 text-ink-faint" />
        <span className="sr-only">Find a file</span>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Find a file"
          className="w-full min-w-0 h-full bg-transparent text-[1rem] placeholder:text-ink-faint outline-none"
        />
      </label>
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain py-2">
        {shown.length > 0 ? (
          <ul>
            {inOrder(shown).map((node) => (
              <Row key={node.name} node={node} path={`/${node.name}`} depth={0} state={state} />
            ))}
          </ul>
        ) : (
          <p className="px-4 py-3 text-ink-soft">
            {needle ? `No file name contains “${query.trim()}”.` : 'This repo has no files to show.'}
          </p>
        )}
      </div>
    </div>
  )
}
