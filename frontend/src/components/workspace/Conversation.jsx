import { useEffect, useRef, useState } from 'react'
import Answer from './Answer'
import Composer from './Composer'
import { BASE } from '../../lib/base'
import { fileName, repoLabel, repoPath } from '../../lib/repo'

// Shown until the introduction has questions about this very repo.
const STARTERS = [
  'What does this project do, and who is it for?',
  'How do all the parts of this project work together?',
  'How does data travel through the system, from start to finish?',
  'What should I know before changing something?',
]

// Where a suggested question leads, so the mix is easy to see.
const ABOUT = { deeper: 'More on this', elsewhere: 'Another part', system: 'The whole system', change: 'Before you change it' }

function Questions({ items, disabled, onAsk, className = '' }) {
  return (
    <ul className={`border-y border-rule divide-y divide-rule ${className}`}>
      {items.map(({ question, about }) => (
        <li key={question}>
          <button
            type="button"
            disabled={disabled}
            onClick={() => onAsk(question)}
            className="w-full text-left px-2 -mx-2 box-content py-3 hover:bg-bar disabled:text-ink-faint disabled:hover:bg-transparent"
          >
            <span className="block font-semibold">{question}</span>
            {ABOUT[about] && <span className="block text-[0.9375rem] text-ink-soft">{ABOUT[about]}</span>}
          </button>
        </li>
      ))}
    </ul>
  )
}

function Welcome({ repoName, intro, busy, onAsk, onShowFlow }) {
  const questions = intro.data?.questions?.length ? intro.data.questions : STARTERS
  return (
    <div className="p-5 sm:p-7">
      <h1 className="font-bold tracking-[-0.015em] leading-[1.06] text-[2rem] sm:text-[2.375rem] break-words">{repoLabel(repoName)}</h1>
      {intro.loading && (
        <div role="status" className="mt-5">
          <p className="text-ink-soft">Reading the main parts to introduce it…</p>
          <span className="pen-wait block h-1.5 mt-3 bg-ink" aria-hidden="true" />
        </div>
      )}
      {intro.data?.summary && <p className="mt-5 text-[1.125rem] leading-relaxed">{intro.data.summary}</p>}
      {intro.data?.flow && <button type="button" onClick={onShowFlow} className="btn-quiet mt-5">See how it runs</button>}
      <h2 className="mt-8 font-sans font-semibold">What do you want to know?</h2>
      <Questions items={questions.map((question) => ({ question }))} disabled={busy} onAsk={onAsk} className="mt-2 text-[1.0625rem]" />
    </div>
  )
}

// Suggestions saved before they came with a label are plain text.
const suggestions = (next) => (next || []).map((item) => (typeof item === 'string' ? { question: item } : item))

function ShareButton({ repoName, question }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(window.location.origin + BASE + repoPath(repoName, question))
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch { /* the clipboard is blocked: nothing to report but no change */ }
  }
  return (
    <button type="button" onClick={copy} className="btn-quiet">
      <span aria-live="polite">{copied ? 'Link copied' : 'Copy link'}</span>
    </button>
  )
}

function Waiting({ message }) {
  const files = [...new Set((message.sources || []).map((s) => fileName(s.file)))].slice(0, 3)
  return (
    <div role="status">
      <p className="text-ink-soft">
        {files.length ? `Reading ${files.join(', ')}…` : `${message.note || 'Searching the code'}…`}
      </p>
      <span className="pen-wait block h-1.5 mt-3 bg-ink" aria-hidden="true" />
    </div>
  )
}

// Questions and answers read as one document: each question is a heading.
export default function Conversation({ repository, intro, turns, busy, place, commit, onAsk, onRetry, onStop, onOpen, onShowPath, onShowFlow }) {
  const box = useRef(null)
  const latest = useRef(null)
  const opened = useRef(false)
  const last = turns.length - 1

  // Put the newest question at the top, so its answer reads downwards from it.
  // A restored conversation opens there directly; new questions scroll to it.
  useEffect(() => {
    const first = !opened.current
    opened.current = true
    if (last < 0) return
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    box.current.scrollTo({ top: latest.current.offsetTop, behavior: first || still ? 'auto' : 'smooth' })
  }, [last])

  return (
    <div className="h-full flex flex-col min-h-0">
      <div ref={box} className="relative flex-1 min-h-0 overflow-y-auto overscroll-contain">
        {turns.length === 0 && (
          <Welcome repoName={repository.repoName} intro={intro} busy={busy} onAsk={onAsk} onShowFlow={onShowFlow} />
        )}

        {turns.map((turn, i) => {
          const message = turn.answer
          const failed = message?.status === 'failed'
          return (
            <article key={turn.id} ref={i === last ? latest : undefined} className={`p-5 sm:p-7 ${i > 0 ? 'border-t border-rule' : ''} ${i === last ? 'min-h-full' : ''}`}>
              <h2 className="font-semibold tracking-[-0.01em] text-[1.5rem] sm:text-[1.75rem] leading-[1.15] mb-4 break-words whitespace-pre-wrap">
                {turn.question}
              </h2>

              {message?.text && !failed && (
                <Answer
                  message={message}
                  place={place}
                  outdated={Boolean(message.commit && commit && message.commit !== commit)}
                  onOpen={(source) => onOpen(source, turn.id)}
                />
              )}
              {message && !message.text && message.status === 'writing' && <Waiting message={message} />}
              {failed && (
                <div role="alert">
                  <p className="font-semibold text-removed">No answer this time</p>
                  <p className="mt-1 text-ink-soft">{message.text}</p>
                  <button type="button" disabled={busy} onClick={() => onRetry(turn)} className="btn mt-4">Ask again</button>
                </div>
              )}

              {['done', 'stopped'].includes(message?.status) && message.text && (
                <>
                  <div className="mt-5 flex flex-wrap gap-2">
                    <button type="button" onClick={() => onShowPath(turn.id)} className="btn-quiet">Show the flow</button>
                    <ShareButton repoName={repository.repoName} question={turn.question} />
                  </div>
                  {i === last && message.next?.length > 0 && (
                    <div className="mt-8">
                      <h3 className="font-sans font-semibold">You could ask next</h3>
                      <Questions items={suggestions(message.next)} disabled={busy} onAsk={onAsk} className="mt-2" />
                    </div>
                  )}
                </>
              )}
            </article>
          )
        })}
      </div>
      <Composer busy={busy} followUp={turns.length > 0} onAsk={onAsk} onStop={onStop} />
    </div>
  )
}
