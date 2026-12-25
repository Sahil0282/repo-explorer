import { useEffect, useId, useRef } from 'react'
import { Link } from 'react-router-dom'
import ReadingProgress from './ReadingProgress'
import { READY_REPOS } from '../lib/repo'

// The one main action. The landing page shows it at the top and at the end;
// `active` says which of the two the visitor used, so messages appear there.
export default function RepoForm({ analysis, active, onUse, inputRef }) {
  const { url, setUrl, running, job, error, start, stop } = analysis
  const id = useId()
  const ownRef = useRef(null)
  const field = inputRef || ownRef
  const wasRunning = useRef(false)

  // After a failed or cancelled run the form comes back, so put focus back too.
  useEffect(() => {
    if (wasRunning.current && !running && active) field.current?.focus()
    wasRunning.current = running
  }, [running, active, field])

  if (running && active) {
    const name = url.replace(/^https?:\/\/(www\.)?github\.com\//, '')
    return <ReadingProgress job={job} name={name} onStop={stop} />
  }

  const submit = (e) => {
    e.preventDefault()
    onUse()
    start(url)
  }

  const message = active ? error : ''

  return (
    <form onSubmit={submit} noValidate>
      <label htmlFor={id} className="block font-semibold mb-2">
        GitHub repo
      </label>
      <div className="flex flex-col sm:flex-row gap-2">
        <input
          id={id}
          ref={field}
          type="url"
          inputMode="url"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck="false"
          placeholder="github.com/owner/repo"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          disabled={running}
          aria-invalid={Boolean(message)}
          aria-describedby={message ? `${id}-error` : undefined}
          className="shrink-0 sm:shrink sm:flex-1 w-full sm:w-auto min-w-0 h-[52px] px-4 rounded-md bg-paper text-[1.0625rem] border-2 border-ink placeholder:text-ink-faint disabled:bg-bar"
        />
        <button type="submit" disabled={running} className="btn h-[52px] px-6 text-[1.0625rem] shrink-0">
          Read this repo
        </button>
      </div>
      {message && (
        <p id={`${id}-error`} role="alert" className="mt-3 bg-paper rounded-md px-4 py-3 font-medium text-removed">
          {message}
        </p>
      )}
      <p className="mt-4 text-ink-soft leading-loose">
        Or open one that’s ready:{' '}
        {READY_REPOS.map((repo, i) => (
          <span key={repo.slug}>
            {i > 0 && ', '}
            <Link to={`/r/${repo.slug}`} title={repo.about} className="link text-ink py-1.5 whitespace-nowrap">{repo.slug}</Link>
          </span>
        ))}
      </p>
    </form>
  )
}
