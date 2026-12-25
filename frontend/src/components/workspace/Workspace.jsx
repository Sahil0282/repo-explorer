import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import Brand from '../ui/Brand'
import Conversation from './Conversation'
import CodeView from './CodeView'
import CallPath from './CallPath'
import Connections from './Connections'
import History from './History'
import FileList from './FileList'
import { ask as askServer, getIndexStatus, getIntro } from '../../lib/api'
import { useRequest } from './useRequest'
import { readCitations } from '../../lib/citations'
import { saveSession } from '../../lib/chatStorage'
import { useMediaQuery } from '../../lib/useMediaQuery'
import { count, repoLabel, repoPath } from '../../lib/repo'

const VIEWS = [
  { id: 'code', label: 'Code' },
  { id: 'path', label: 'Flow' },
  { id: 'uses', label: 'Uses' },
  { id: 'history', label: 'History' },
]

// Pair each question with its answer. A turn's id is the position of its
// question in `messages`, which stays the same across a refresh.
function toTurns(messages) {
  const turns = []
  messages.forEach((message, i) => {
    if (message.role === 'user') turns.push({ id: i, question: message.text, answer: null })
    else if (turns.length) turns.at(-1).answer = message
  })
  return turns
}

// A reload can catch an answer halfway. Keep what was written.
function settle(messages) {
  const list = messages.filter((m, i) => m.role !== 'user' || messages[i + 1]?.role === 'ai')
  return list.map((m) => (m.status === 'writing'
    ? { ...m, status: m.text ? 'stopped' : 'failed', text: m.text || 'The page was closed before the answer came.' }
    : m))
}

// While vectors are still being made, search leans on keywords.
function useIndexProgress(repoName) {
  const [progress, setProgress] = useState(null)
  useEffect(() => {
    let timer
    let live = true
    const check = async () => {
      try {
        const now = await getIndexStatus(repoName)
        if (!live) return
        const building = now.working && now.embedded < now.total
        setProgress(building ? Math.round((100 * now.embedded) / now.total) : null)
        if (building) timer = setTimeout(check, 6000)
      } catch { /* only a progress note, so nothing to report */ }
    }
    check()
    return () => { live = false; clearTimeout(timer) }
  }, [repoName])
  return progress
}

export default function Workspace({ repository, session, firstQuestion }) {
  const { repoName, fileCount, totalFunctions, tree } = repository
  const navigate = useNavigate()

  const [messages, setMessages] = useState(() => settle(session?.messages || []))
  const [busy, setBusy] = useState(false)
  const [view, setView] = useState(session?.viewer?.view || 'code')
  // The code being looked at: { file, startLine?, endLine?, name?, cited? }
  const [place, setPlace] = useState(session?.viewer?.place || null)
  const [turnId, setTurnId] = useState(session?.viewer?.turnId ?? null)
  const [stepId, setStepId] = useState(null) // the call path step last opened
  const [pane, setPane] = useState('answers') // phones show one side at a time
  const [filesOpen, setFilesOpen] = useState(false)
  const wide = useMediaQuery('(min-width: 768px)')
  const filesButton = useRef(null)
  const filesPanel = useRef(null)
  const running = useRef(null)
  const indexing = useIndexProgress(repoName)
  // What the repo is and how it runs, for anyone who hasn't asked anything yet.
  const intro = useRequest(messages.length ? null : repoName, (signal) => getIntro(repoName, signal))

  const turns = useMemo(() => toTurns(messages), [messages])
  const answered = turns.filter((t) => t.answer?.text && t.answer.status !== 'failed')
  const activeTurn = answered.find((t) => t.id === turnId) || answered.at(-1) || null
  const cited = useMemo(() => {
    if (!activeTurn) return new Set()
    const { notes } = readCitations(activeTurn.answer.text, activeTurn.answer.sources)
    return new Set((notes.length ? notes : activeTurn.answer.sources || []).map((n) => n.file))
  }, [activeTurn])
  // The newest answer knows which version of the repo the server has.
  const commit = answered.findLast((t) => t.answer.commit)?.answer.commit || repository.commit

  // Debounced so a burst of changes is written once.
  useEffect(() => {
    const id = setTimeout(() => saveSession({ repository, messages, viewer: { view, place, turnId } }), 400)
    return () => clearTimeout(id)
  }, [repository, messages, view, place, turnId])

  useEffect(() => {
    document.title = `${repoLabel(repoName)} | RepoExplorer`
    return () => { document.title = 'RepoExplorer: ask a repo how it works' }
  }, [repoName])

  useEffect(() => {
    if (filesOpen) filesPanel.current?.querySelector('input')?.focus()
  }, [filesOpen])

  useEffect(() => () => running.current?.abort(), [])

  const closeFiles = () => {
    setFilesOpen(false)
    filesButton.current?.focus()
  }

  // Code an answer points at. It gets the marker.
  const openCited = useCallback((source, fromTurn, { quiet = false } = {}) => {
    setPlace({ file: source.file, name: source.kind === 'module' ? undefined : source.name, startLine: source.startLine, endLine: source.endLine, cited: Boolean(source.startLine) })
    setView('code')
    setStepId(null)
    if (fromTurn != null) setTurnId(fromTurn)
    if (!quiet) {
      setPane('evidence')
      setFilesOpen(false)
    }
  }, [])

  // Code the reader chose. It gets a bar beside it.
  const pick = useCallback((next) => setPlace({ ...next, cited: false }), [])

  const openStep = useCallback((step, { cited: fromAnswer }) => {
    const place = { file: step.file, name: step.functionName, startLine: step.startLine, endLine: step.endLine }
    if (fromAnswer) openCited(place)
    else { pick(place); setView('code'); setPane('evidence') }
    setStepId(step.id)
  }, [openCited, pick])

  async function ask(question, before = messages) {
    if (running.current) return
    const id = before.length
    const control = new AbortController()
    running.current = control
    const history = toTurns(before)
      .filter((t) => t.answer?.text && t.answer.status !== 'failed')
      .slice(-3)
      .map((t) => ({ question: t.question, answer: t.answer.text }))

    let answer = { role: 'ai', status: 'writing', text: '', sources: [] }
    const update = (patch) => {
      answer = { ...answer, ...patch }
      setMessages([...before, { role: 'user', text: question }, answer])
    }
    update({})
    setBusy(true)
    setPane('answers')

    // Open the first cited code as soon as it appears in the text. A cited
    // README only opens if the finished answer points at no code at all.
    let shown = false
    const showFirst = (writing) => {
      if (shown) return
      const { notes } = readCitations(answer.text, answer.sources, { writing })
      const note = notes.find((n) => !['doc', 'config'].includes(n.kind)) || (writing ? null : notes[0])
      if (!note) return
      shown = true
      openCited(note, id, { quiet: true })
    }

    try {
      await askServer({
        repoName, question, history, signal: control.signal,
        onEvent: (event) => {
          if (event.type === 'waiting') update({ note: event.message })
          else if (event.type === 'sources') update({ sources: event.sources })
          else if (event.type === 'restart') update({ text: '' })
          else if (event.type === 'text') { update({ text: answer.text + event.text }); showFirst(true) }
          else if (event.type === 'done') { update({ status: 'done', flow: event.flow, next: event.next, commit: event.commit }); showFirst(false) }
          else if (event.type === 'error') update({ status: 'failed', text: event.message })
        },
      })
    } catch {
      if (control.signal.aborted) update(answer.text ? { status: 'stopped' } : { status: 'failed', text: 'You stopped it before the answer started.' })
      else update({ status: 'failed', text: 'The server can’t be reached. Check that you’re online and ask again.' })
    }
    if (!shown && answer.status === 'done') setTurnId(id)
    running.current = null
    setBusy(false)
  }

  // A shared link carries its question. Ask it once, then drop it from the
  // address so a refresh doesn't ask again.
  useEffect(() => {
    if (!firstQuestion) return
    const id = setTimeout(() => {
      navigate(repoPath(repoName), { replace: true })
      if (toTurns(messages).at(-1)?.question !== firstQuestion) ask(firstQuestion)
    })
    return () => clearTimeout(id)
    // Once, when the workspace opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Ask a failed question again in place of the failed attempt.
  const retry = (turn) => ask(turn.question, messages.filter((_, i) => i !== turn.id && i !== turn.id + 1))

  const show = (id) => {
    setView(id)
    setPane('evidence')
  }

  const fileList = (
    <FileList
      tree={tree || []}
      selected={place?.file}
      cited={cited}
      onOpen={(file) => { pick({ file }); show('code'); setFilesOpen(false) }}
    />
  )

  return (
    <div className="h-[100dvh] flex flex-col overflow-clip bg-paper">
      <header className="shrink-0 bg-mint flex items-center justify-between gap-4 px-4 sm:px-6 h-[60px]">
        <div className="flex items-baseline gap-x-6 min-w-0">
          <Brand className="hidden md:block" />
          <p className="min-w-0 flex items-baseline gap-x-3">
            <a href={`https://github.com/${repoLabel(repoName)}`} target="_blank" rel="noreferrer" className="link truncate text-[1.0625rem]">
              {repoLabel(repoName)}
            </a>
            <span className="hidden lg:inline whitespace-nowrap" role="status">
              {indexing == null
                ? `${count(fileCount)} files, ${count(totalFunctions)} functions`
                : `Still learning this repo, ${indexing}% done. You can ask already.`}
            </span>
          </p>
        </div>
        <div className="flex gap-2 shrink-0">
          {turns.length > 0 && !busy && (
            <button type="button" onClick={() => { setMessages([]); setTurnId(null) }} className="btn-quiet hidden sm:inline-flex">Clear questions</button>
          )}
          <Link to="/" className="btn-quiet">Read another repo</Link>
        </div>
      </header>

      <main className="flex-1 min-h-0 md:grid md:grid-cols-[minmax(20rem,2fr)_minmax(0,3fr)] xl:grid-cols-[minmax(24rem,30rem)_minmax(0,1fr)]">
        <section aria-label="Questions and answers" className={`h-full min-h-0 md:block md:border-r border-rule ${pane === 'answers' ? '' : 'hidden'}`}>
          <Conversation
            repository={repository}
            intro={intro}
            turns={turns}
            busy={busy}
            place={place}
            commit={commit}
            onAsk={ask}
            onRetry={retry}
            onStop={() => running.current?.abort()}
            onOpen={openCited}
            onShowPath={(id) => { setTurnId(id); show('path') }}
            onShowFlow={() => show('path')}
          />
        </section>

        <section
          aria-label="Code and evidence"
          className={`h-full min-h-0 min-w-0 md:grid xl:grid-cols-[15.5rem_minmax(0,1fr)] ${pane === 'evidence' ? '' : 'hidden'}`}
        >
          <div className="hidden xl:block min-h-0 border-r border-rule">{fileList}</div>

          <div className="relative h-full min-h-0 min-w-0 flex flex-col">
            <div className="shrink-0 h-[52px] flex items-stretch justify-between border-b border-rule px-2 sm:px-3">
              <div className="hidden md:flex" role="group" aria-label="View">
                {VIEWS.map(({ id, label }) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={view === id}
                    onClick={() => setView(id)}
                    className={`px-3 font-semibold border-b-[3px] border-t-[3px] border-t-transparent transition-colors duration-150 ${
                      view === id ? 'border-b-ink' : 'border-b-transparent text-ink-faint hover:text-ink'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <p className="md:hidden self-center px-2 font-semibold">{VIEWS.find((v) => v.id === view)?.label}</p>
              <button
                type="button"
                ref={filesButton}
                aria-expanded={filesOpen}
                onClick={() => (filesOpen ? closeFiles() : setFilesOpen(true))}
                className="btn-quiet self-center xl:hidden"
              >
                {filesOpen ? 'Close files' : 'Files'}
              </button>
            </div>

            <div className="relative flex-1 min-h-0">
              {view === 'code' && <CodeView repoName={repoName} place={place} onPick={pick} onOpenFiles={() => setFilesOpen(true)} />}
              {/* The diagram measures its box when it mounts, so it has to be visible. */}
              {view === 'path' && (wide || pane === 'evidence') && (
                <CallPath
                  key={activeTurn?.id ?? 'intro'}
                  repoName={repoName}
                  question={activeTurn ? activeTurn.question : `How ${repoLabel(repoName)} runs`}
                  flow={activeTurn ? activeTurn.answer.flow : intro.data?.flow}
                  waiting={activeTurn ? activeTurn.answer.status === 'writing' : intro.loading}
                  activeStep={stepId}
                  onOpen={openStep}
                />
              )}
              {view === 'uses' && (
                <Connections
                  repoName={repoName}
                  place={place}
                  onPick={(next, showCode) => { pick(next); if (showCode) setView('code') }}
                  onShowCode={() => setView('code')}
                />
              )}
              {view === 'history' && <History repoName={repoName} place={place} />}

              {filesOpen && (
                <div ref={filesPanel} onKeyDown={(e) => e.key === 'Escape' && closeFiles()} className="xl:hidden absolute inset-0 z-20 bg-paper">
                  {fileList}
                </div>
              )}
            </div>
          </div>
        </section>
      </main>

      {/* Phones: one side at a time */}
      <nav aria-label="Panels" className="md:hidden shrink-0 grid grid-cols-5 border-t border-rule bg-paper pb-[env(safe-area-inset-bottom)]">
        {[{ id: 'answers', label: 'Answers' }, ...VIEWS].map(({ id, label, short }) => {
          const on = id === 'answers' ? pane === 'answers' : pane === 'evidence' && view === id
          return (
            <button
              key={id}
              type="button"
              aria-pressed={on}
              onClick={() => (id === 'answers' ? setPane('answers') : (setFilesOpen(false), show(id)))}
              className={`h-[52px] text-[0.9375rem] font-semibold border-t-[3px] ${on ? 'border-ink' : 'border-transparent text-ink-faint'}`}
            >
              {short || label}
            </button>
          )
        })}
      </nav>
    </div>
  )
}
