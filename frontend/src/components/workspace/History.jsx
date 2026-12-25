import ReactMarkdown from 'react-markdown'
import Notice from './Notice'
import { useRequest } from './useRequest'
import { getHistory, getHistorySummary } from '../../lib/api'
import { functionLabel, repoLabel } from '../../lib/repo'

const longDate = (value) => new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
const prose = 'leading-relaxed [&_code]:font-mono [&_code]:text-[0.9375em] [&_code]:font-medium [&_p+p]:mt-3'

// "fix: something (#123)" becomes a title and a link to the pull request.
function Subject({ subject, repo }) {
  const pull = /\s*\(#(\d+)\)\s*$/.exec(subject)
  return (
    <>
      {pull ? subject.slice(0, pull.index) : subject}
      {pull && (
        <>
          {' '}
          <a className="link font-sans font-semibold text-[1rem] whitespace-nowrap" href={`https://github.com/${repo}/pull/${pull[1]}`} target="_blank" rel="noreferrer">
            Pull request {pull[1]}
          </a>
        </>
      )}
    </>
  )
}

function Commit({ commit, repo }) {
  return (
    <section>
      <h3 className="font-semibold text-[1.25rem] leading-snug"><Subject subject={commit.subject} repo={repo} /></h3>
      <p className="mt-1 text-ink-soft">
        {longDate(commit.date)}. {commit.created ? 'Written here' : `${commit.added} added, ${commit.removed} removed`}.{' '}
        <a className="link" href={`https://github.com/${repo}/commit/${commit.hash}`} target="_blank" rel="noreferrer">Commit {commit.hash.slice(0, 7)}</a>
      </p>
      <div className="mt-3 border border-rule font-mono text-[0.875rem] leading-[1.5rem] overflow-x-auto">
        <ul className="min-w-max">
          {commit.lines.map((line, i) => {
            if (line.type === 'gap') return <li key={i} className="border-y border-rule h-2 bg-bar" aria-hidden="true" />
            const sign = { add: '+', remove: '−', same: ' ' }[line.type]
            return (
              <li key={i} className={{ add: 'bg-mint flex', remove: 'bg-paper text-removed flex', same: 'text-ink-soft flex' }[line.type]}>
                <span className="w-10 shrink-0 text-center font-bold select-none" aria-hidden="true">{sign}</span>
                {line.type !== 'same' && <span className="sr-only">{line.type === 'add' ? 'Added: ' : 'Removed: '}</span>}
                <span className="whitespace-pre pr-5">{line.text || ' '}</span>
              </li>
            )
          })}
        </ul>
      </div>
    </section>
  )
}

export default function History({ repoName, place }) {
  const key = place?.startLine ? `${repoName}:${place.file}:${place.name || ''}:${place.startLine}` : null
  const { data, loading, failed, status, retry } = useRequest(key, (signal) => getHistory(repoName, place, signal))
  const commits = data?.commits || []
  // The changes show at once. The summary needs the AI, so it follows.
  const summary = useRequest(commits.length ? key : null, () => getHistorySummary(repoName, place))
  const repo = repoLabel(repoName)

  if (!place?.startLine || status === 404) {
    return (
      <Notice title={place?.startLine ? 'These lines aren’t inside a function' : 'No function chosen'}>
        {place?.startLine
          ? 'Pick a function from the list above the code, then come back here.'
          : 'Open some code first, then come back here to see how it changed.'}
      </Notice>
    )
  }
  if (failed) {
    return (
      <Notice tone="error" title="The history didn’t load" action={<button type="button" className="btn" onClick={retry}>Try again</button>}>
        The server can’t be reached or couldn’t read this repo’s commits.
      </Notice>
    )
  }
  if (loading) return <p className="p-6 text-ink-soft" role="status">Reading the commits…</p>

  return (
    <div className="h-full overflow-y-auto overscroll-contain">
      <div className="p-5 sm:p-8 max-w-[62rem]">
        <h2 className="font-mono font-medium tracking-tight text-[1.5rem] sm:text-[1.875rem] leading-tight break-all">{functionLabel(data.name)}</h2>
        <p className="mt-1 text-ink-soft break-all">{data.file}</p>

        {commits.length === 0 ? (
          <p className="mt-6 text-[1.125rem] leading-relaxed max-w-[52ch]">
            {data.partial ? `No changes since ${longDate(data.since)}, which is as far back as this copy goes.` : 'It hasn’t changed since it was written.'}
          </p>
        ) : (
          <>
            <div className={`mt-5 text-[1.125rem] max-w-[60ch] min-h-[3.5rem] ${prose}`} aria-live="polite">
              {summary.loading && <p className="text-ink-soft">Writing a summary of {commits.length === 1 ? 'the change' : `these ${commits.length} changes`}…</p>}
              {summary.data && <ReactMarkdown>{summary.data}</ReactMarkdown>}
              {summary.failed && (
                <p className="text-ink-soft">{summary.message || 'No summary could be written.'} <button type="button" onClick={summary.retry} className="link">Try again</button></p>
              )}
            </div>
            <div className="mt-9 space-y-10">
              {commits.map((commit) => <Commit key={commit.hash} commit={commit} repo={repo} />)}
            </div>
            {data.partial && <p className="mt-8 text-ink-soft">This copy goes back to {longDate(data.since)}.</p>}
          </>
        )}
      </div>
    </div>
  )
}
