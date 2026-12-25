import { useEffect, useRef, useState } from 'react'
import SourceSheet from '../SourceSheet'
import { samples } from '../../data/expressSample'
import { expressLines } from '../../data/expressLines'
import { lineRange } from '../../lib/repo'

function WithCode({ text }) {
  return text.split('`').map((part, i) =>
    i % 2 ? <code key={i} className="font-mono text-[0.95em] font-medium break-words">{part}</code> : part
  )
}

// Three recorded questions over one file. Picking a question feeds the paper
// to the lines that answer came from.
export default function Demo() {
  const [selected, setSelected] = useState(samples[0].id)
  const paper = useRef(null)
  const first = useRef(true)
  const sample = samples.find((s) => s.id === selected)

  useEffect(() => {
    const box = paper.current
    const line = box?.querySelector(`[data-line="${sample.cite.startLine}"]`)
    if (!line) return
    const top = line.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop
    const still = first.current || window.matchMedia('(prefers-reduced-motion: reduce)').matches
    box.scrollTo({ top: Math.max(0, top - 68), behavior: still ? 'auto' : 'smooth' })
    first.current = false
  }, [sample])

  return (
    <div className="grid gap-8 lg:gap-14 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] items-start">
      <div>
        {samples.map((s) => {
          const open = s.id === selected
          return (
            <div key={s.id} className="border-t border-rule last:border-b">
              <h3>
                <button
                  type="button"
                  aria-expanded={open}
                  onClick={() => setSelected(s.id)}
                  className={`w-full text-left py-4 text-[1.375rem] sm:text-2xl leading-snug font-semibold transition-colors duration-150 ${
                    open ? 'text-ink' : 'text-ink-faint hover:text-ink'
                  }`}
                >
                  {s.question}
                </button>
              </h3>
              {open && (
                <div className="pb-6 text-[1.0625rem] leading-relaxed text-ink-soft space-y-3 max-w-[56ch]">
                  {s.answer.map((p) => (
                    <p key={p}><WithCode text={p} /></p>
                  ))}
                  <p className="text-ink">
                    <span className="font-mono font-semibold bg-marker px-1.5 py-0.5">{s.cite.name}</span>{' '}
                    {lineRange(s.cite.startLine, s.cite.endLine)}
                  </p>
                </div>
              )}
            </div>
          )
        })}
      </div>

      <figure className="border border-rule min-w-0">
        <figcaption className="px-4 py-3 border-b border-rule font-mono font-medium">lib/application.js</figcaption>
        <div
          ref={paper}
          tabIndex={0}
          role="region"
          aria-label="Source of lib/application.js"
          className="relative h-[380px] sm:h-[520px] overflow-auto overscroll-contain text-[0.875rem] sm:text-[0.9375rem] leading-[1.625rem] [--gutter:3.75rem]"
        >
          <SourceSheet lines={expressLines} marked={sample.cite} />
        </div>
      </figure>
    </div>
  )
}
