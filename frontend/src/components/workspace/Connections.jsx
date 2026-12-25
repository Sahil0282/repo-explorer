import { useState } from 'react'
import Notice from './Notice'
import { useRequest } from './useRequest'
import { getConnections } from '../../lib/api'
import { count, fileName, lineRange } from '../../lib/repo'

const FEW = 6

function List({ title, empty, items, onGo }) {
  const [all, setAll] = useState(false)
  const shown = all ? items : items.slice(0, FEW)
  const unsure = items.filter((item) => !item.certain).length
  const allUnsure = unsure > 1 && unsure === items.length
  return (
    <section>
      <h3 className="font-semibold text-[1.25rem]">{title}{items.length > 0 && <span className="text-ink-faint"> {items.length}</span>}</h3>
      {allUnsure && <p className="mt-1 text-ink-soft">Matched by name only, so check them.</p>}
      {items.length === 0 && <p className="mt-2 text-ink-soft">{empty}</p>}
      {items.length > 0 && (
        <ul className="mt-2 border-y border-rule divide-y divide-rule">
          {shown.map((item) => (
            <li key={`${item.file}:${item.name}:${item.startLine}:${item.line}`}>
              <button type="button" onClick={() => onGo(item)} className="w-full text-left py-2.5 px-2 -mx-2 box-content hover:bg-bar">
                <span className="font-mono font-medium text-[0.9375rem] break-all">{item.name || fileName(item.file)}</span>
                <span className="block text-ink-soft text-[0.9375rem] break-all">
                  {item.file}{item.name ? `, ${lineRange(item.startLine, item.endLine)}` : item.line ? `, line ${item.line}` : ''}
                  {item.via && <span className="block">Through {item.via}</span>}
                  {!item.certain && !allUnsure && <span className="block">Matched by name only, so check it</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {items.length > FEW && (
        <button type="button" onClick={() => setAll(!all)} className="link py-2 mt-1">{all ? 'Show fewer' : `Show all ${items.length}`}</button>
      )}
    </section>
  )
}

function reachSentence({ function: here, usedBy, reach }) {
  if (!usedBy.length && !here.name) return 'Nothing in this repo imports this file. It may be where the program starts.'
  if (!usedBy.length) return 'Nothing in this repo uses it by name. It may be called from outside, or by the framework.'
  const functions = `${count(reach.functions)}${reach.capped ? ' or more' : ''} ${reach.functions === 1 ? 'function' : 'functions'}`
  const files = `${reach.files} ${reach.files === 1 ? 'file' : 'files'}`
  if (!reach.functions) return `A change here could reach code in ${files}.`
  return `A change here could reach ${functions} in ${files}, directly or through others.`
}

// The real links between functions, read from the code. Picking one moves
// there, so a reader can walk through the program.
export default function Connections({ repoName, place, onPick, onShowCode }) {
  const [trail, setTrail] = useState([])
  const key = place ? `${repoName}:${place.file}:${place.name || ''}:${place.startLine || ''}` : null
  const { data, loading, failed, status, retry } = useRequest(key, (signal) => getConnections(repoName, place, signal))

  if (!place || status === 404) {
    return (
      <Notice title={place ? `${fileName(place.file)} has no links to show` : 'No code open'}>
        {place
          ? 'It isn’t code that other files can use. Open a code file and come back here.'
          : 'Open some code first. This page then shows what uses it, and what it uses.'}
      </Notice>
    )
  }
  if (failed) {
    return (
      <Notice tone="error" title="The links didn’t load" action={<button type="button" className="btn" onClick={retry}>Try again</button>}>
        The server can’t be reached or couldn’t read this repo.
      </Notice>
    )
  }
  if (loading) return <p className="p-6 text-ink-soft" role="status">Finding what uses it…</p>

  const here = data.function
  const go = (item) => {
    setTrail([...trail, here])
    onPick({ file: item.file, name: item.name || undefined, startLine: item.startLine, endLine: item.endLine })
  }
  const back = () => {
    onPick(trail.at(-1))
    setTrail(trail.slice(0, -1))
  }

  return (
    <div className="h-full overflow-y-auto overscroll-contain">
      <div className="p-5 sm:p-8 max-w-[62rem]">
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <div className="min-w-0">
            <h2 className="font-mono font-medium tracking-tight text-[1.5rem] sm:text-[1.875rem] leading-tight break-all">{here.name || fileName(here.file)}</h2>
            <p className="mt-1 text-ink-soft break-all">{here.file}{here.startLine ? `, ${lineRange(here.startLine, here.endLine)}` : ', the whole file'}</p>
          </div>
          <div className="flex gap-2">
            {trail.length > 0 && <button type="button" onClick={back} className="btn-quiet">Back to {trail.at(-1).name || fileName(trail.at(-1).file)}</button>}
            <button type="button" onClick={onShowCode} className="btn-quiet">Show code</button>
          </div>
        </div>
        <p className="mt-5 text-[1.125rem] leading-relaxed max-w-[52ch]">{reachSentence(data)}</p>

        <div key={key} className="mt-8 grid gap-10 lg:grid-cols-2 lg:gap-12">
          <List title="Used by" items={data.usedBy} onGo={go} empty="No callers found." />
          <List title="Uses" items={data.uses} onGo={go} empty="It doesn’t use other code in this repo." />
          {data.tests.length > 0 && <List title="In the tests" items={data.tests} onGo={(item) => onPick({ file: item.file, startLine: item.line, endLine: item.line }, true)} />}
        </div>
      </div>
    </div>
  )
}
