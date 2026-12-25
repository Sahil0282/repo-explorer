import { useEffect, useRef, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import SourceSheet from '../SourceSheet'
import Notice from './Notice'
import { useHighlighted } from './useHighlighted'
import { useRequest } from './useRequest'
import { getFile } from '../../lib/api'
import { lineRange } from '../../lib/repo'

function Printed({ content, place }) {
  const box = useRef(null)
  const lines = useHighlighted(content, place.file.split('.').pop().toLowerCase())
  const range = place.startLine ? place : null

  // Bring the lines into view, a little below the top edge. On a phone the file
  // often loads while the answer is showing, so wait until this pane has a
  // size: a hidden one cannot scroll.
  useEffect(() => {
    const el = box.current
    const reveal = () => {
      const target = place.startLine ? el.querySelector(`[data-line="${place.startLine}"]`) : null
      const top = target
        ? target.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - 72
        : 0
      // Glide between nearby lines. Anything further is a jump: scrolling
      // through hundreds of lines only delays the reader.
      const near = Math.abs(top - el.scrollTop) < el.clientHeight * 1.5
      const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      el.scrollTo({ top: Math.max(0, top), left: 0, behavior: near && !still ? 'smooth' : 'auto' })
    }

    if (el.clientHeight > 0) {
      reveal()
      return
    }
    const watcher = new ResizeObserver(() => {
      if (el.clientHeight === 0) return
      watcher.disconnect()
      reveal()
    })
    watcher.observe(el)
    return () => watcher.disconnect()
  }, [place, content])

  return (
    <div
      ref={box}
      tabIndex={0}
      role="region"
      aria-label={`Source of ${place.file}`}
      className="flex-1 min-h-0 overflow-auto overscroll-contain text-[0.875rem] leading-[1.5rem] [--gutter:4rem] pb-24"
    >
      <SourceSheet lines={lines} marked={place.cited ? range : null} picked={place.cited ? null : range} />
    </div>
  )
}

const enclosing = (functions, line) =>
  functions.filter((f) => f.startLine <= line && f.endLine >= line).sort((a, b) => (a.endLine - a.startLine) - (b.endLine - b.startLine))[0]

export default function CodeView({ repoName, place, onPick, onOpenFiles }) {
  const [copied, setCopied] = useState(false)
  const key = place ? `${repoName}:${place.file}` : null
  const { data, loading, failed, status, message, retry } = useRequest(key, (signal) => getFile(repoName, place.file, signal))

  if (!place) {
    return (
      <Notice
        title="No file open"
        action={<button type="button" className="btn-quiet xl:hidden" onClick={onOpenFiles}>Show files</button>}
      >
        Ask a question and the code behind the answer opens here, or pick a file from the list.
      </Notice>
    )
  }

  const functions = data?.functions || []
  const inside = place.startLine ? enclosing(functions, place.startLine) : null
  const at = inside ? functions.indexOf(inside) : -1

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(data.content)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopied(false)
    }
  }

  return (
    <div className="h-full flex flex-col min-h-0">
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 sm:px-5 py-2.5 border-b border-rule">
        <div className="min-w-0">
          <p className="font-mono font-medium text-[0.9375rem] break-all">{place.file}</p>
          {place.startLine > 0 && (
            <p className="text-ink-soft text-[0.9375rem]">
              {inside && `${inside.name}, `}{lineRange(place.startLine, place.endLine)}{place.cited && ' marked'}
            </p>
          )}
        </div>
        <div className="flex items-center gap-2 min-w-0">
          {functions.length > 0 && (
            <label className="min-w-0">
              <span className="sr-only">Go to a function in this file</span>
              <select
                value={at}
                onChange={(e) => onPick({ file: place.file, ...functions[e.target.value] })}
                className="btn-quiet text-[0.9375rem] max-w-[13rem] truncate"
              >
                <option value={-1} disabled>Go to a function</option>
                {functions.map((f, i) => <option key={`${f.name}${f.startLine}`} value={i}>{f.name}</option>)}
              </select>
            </label>
          )}
          {data?.content && (
            <button type="button" onClick={copy} className="btn-quiet text-[0.9375rem] shrink-0">
              {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
              <span aria-live="polite">{copied ? 'Copied' : 'Copy file'}</span>
            </button>
          )}
        </div>
      </div>

      {loading && <p className="p-6 text-ink-soft" role="status">Opening the file…</p>}
      {failed && (
        <Notice
          tone="error"
          title="This file didn’t open"
          action={![413, 415].includes(status) && <button type="button" className="btn" onClick={retry}>Try again</button>}
        >
          {message || 'The server can’t be reached.'}
        </Notice>
      )}
      {data && (data.content.trim()
        ? <Printed key={place.file} content={data.content} place={place} />
        : <Notice title="This file is empty" />)}
    </div>
  )
}
