import { useMemo, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import { useHighlighted } from './useHighlighted'
import { readCitations } from '../../lib/citations'
import { fileName, lineRange } from '../../lib/repo'

const FEW = 6

function plainText(children) {
  if (children == null) return ''
  if (typeof children === 'string') return children
  if (Array.isArray(children)) return children.map(plainText).join('')
  return String(children)
}

// Match an inline code word to a file or function this answer was built from.
function findSource(word, sources) {
  const text = word.trim().replace(/\(\s*\)$/, '')
  if (!text) return null
  const named = sources.find((s) => s.name === text)
  if (named) return named
  const inFile = sources.find((s) => s.file === text || s.file.endsWith(`/${text}`))
  return inFile ? { file: inFile.file } : null
}

function Snippet({ code, language }) {
  const lines = useHighlighted(code, language)
  return (
    <pre className="my-4 border border-rule bg-paper font-mono text-[0.875rem] leading-[1.5rem] overflow-x-auto p-3">
      <code>
        {lines.map(([n, tokens]) => (
          <span key={n} className="block min-h-[1.5rem]">
            {tokens.map(([text, color], i) => <span key={i} style={color ? { color } : undefined}>{text}</span>)}
          </span>
        ))}
      </code>
    </pre>
  )
}

const isOpen = (note, place) =>
  place?.cited && note.file === place.file && note.startLine === place.startLine && note.endLine === place.endLine

const describe = (note) => {
  const lines = lineRange(note.startLine, note.endLine)
  return note.kind === 'function' || note.kind === 'class' ? `${note.name || 'Unnamed function'}, ${lines}` : lines
}

export default function Answer({ message, place, outdated, onOpen }) {
  const { text, sources = [], status } = message
  const writing = status === 'writing'
  const [all, setAll] = useState(false)
  const { markdown, notes } = useMemo(() => readCitations(text, sources, { writing }), [text, sources, writing])

  // Without citations, the pieces the answer was written from are the evidence.
  const evidence = notes.length || writing
    ? notes
    : sources.filter((s) => s.startLine).slice(0, 4).map((s, i) => ({ ...s, number: i + 1 }))
  const shown = all ? evidence : evidence.slice(0, FEW)

  const components = useMemo(() => {
    const Heading = ({ children }) => <h3 className="mt-5 mb-2 font-semibold text-[1.125rem]">{children}</h3>
    return {
      p: ({ children }) => <p className="my-3 first:mt-0">{children}</p>,
      h1: Heading, h2: Heading, h3: Heading, h4: Heading,
      ul: ({ children }) => <ul className="my-3 pl-5 list-disc space-y-1.5">{children}</ul>,
      ol: ({ children }) => <ol className="my-3 pl-5 list-decimal space-y-1.5">{children}</ol>,
      strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
      a: ({ href, children }) => {
        const number = /^#note-(\d+)$/.exec(href || '')?.[1]
        const note = number && notes[number - 1]
        if (!note) return <a href={href} target="_blank" rel="noreferrer" className="link">{children}</a>
        return (
          <button
            type="button"
            onClick={() => onOpen(note)}
            title={`${note.file}, ${lineRange(note.startLine, note.endLine)}`}
            aria-label={`Show ${lineRange(note.startLine, note.endLine)} of ${note.file}`}
            className={`cite ${isOpen(note, place) ? 'cite-open' : ''}`}
          >
            {children}
          </button>
        )
      },
      pre: ({ children }) => {
        const language = /language-(\w+)/.exec(children?.props?.className || '')?.[1] || 'text'
        return <Snippet code={plainText(children?.props?.children).replace(/\n$/, '')} language={language} />
      },
      code: ({ children }) => {
        const source = findSource(plainText(children), sources)
        if (!source) return <code className="font-mono text-[0.9375em] font-medium break-words">{children}</code>
        return (
          <button
            type="button"
            onClick={() => onOpen(source)}
            className="inline font-mono text-[0.9375em] font-medium text-left break-words underline decoration-ink/40 underline-offset-[3px] hover:decoration-ink"
          >
            {children}
          </button>
        )
      },
    }
  }, [notes, sources, place, onOpen])

  return (
    <div>
      <div className="leading-relaxed"><ReactMarkdown components={components}>{markdown}</ReactMarkdown></div>
      {status === 'stopped' && <p className="mt-3 text-ink-soft">Stopped before the end.</p>}
      {outdated && <p className="mt-3 text-ink-soft">The repo has changed since this answer, so its lines may have moved.</p>}

      {!writing && evidence.length > 0 && (
        <div className="mt-6">
          <h3 className="font-sans font-semibold">Code behind this answer</h3>
          <ol className="mt-2 border-y border-rule divide-y divide-rule">
            {shown.map((note) => {
              const open = isOpen(note, place)
              return (
                <li key={note.number}>
                  <button
                    type="button"
                    onClick={() => onOpen(note)}
                    aria-current={open ? 'true' : undefined}
                    className="w-full text-left flex items-baseline gap-3 py-2 px-2 -mx-2 box-content hover:bg-bar"
                  >
                    <span className={`cite shrink-0 !align-baseline ${open ? 'cite-open' : ''}`} aria-hidden="true">{note.number}</span>
                    <span className="min-w-0">
                      <span className="block font-medium break-words">{describe(note)}</span>
                      <span className="block text-ink-soft text-[0.9375rem] break-all" title={note.file}>
                        {note.file.length > 44 ? `…/${note.file.split('/').slice(-2, -1)}/${fileName(note.file)}` : note.file}
                      </span>
                    </span>
                  </button>
                </li>
              )
            })}
          </ol>
          {evidence.length > FEW && (
            <button type="button" onClick={() => setAll(!all)} className="link py-2">{all ? 'Show fewer' : `Show all ${evidence.length}`}</button>
          )}
        </div>
      )}
    </div>
  )
}
