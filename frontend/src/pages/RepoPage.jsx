import { useEffect, useState } from 'react'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import Brand from '../components/ui/Brand'
import ReadingProgress from '../components/ReadingProgress'
import Workspace from '../components/workspace/Workspace'
import { loadSession } from '../lib/chatStorage'
import { useAnalysis } from '../lib/useAnalysis'

// /r/owner/repo. Opens straight away when this browser has seen the repo, and
// reads it first when it hasn't, so any link to a repo or a question works.
function OpenRepo({ owner, repo, fresh, question }) {
  const slug = `${owner}/${repo}`
  const [session] = useState(() => loadSession(`${owner}_${repo}`))
  const [repository, setRepository] = useState(fresh || session?.repository || null)
  const { running, job, error, start, stop } = useAnalysis(setRepository)
  const navigate = useNavigate()

  // Also when the repo was open before: the saved details show at once, and this
  // picks up new commits, or brings the repo back if the server lost it.
  const justRead = Boolean(fresh)
  useEffect(() => {
    if (justRead) return
    const id = setTimeout(() => start(slug))
    return () => clearTimeout(id)
  }, [justRead, slug, start])

  if (repository) return <Workspace repository={repository} session={session} firstQuestion={question} />

  return (
    <div className="min-h-[100dvh] bg-mint px-5 sm:px-8 flex flex-col">
      <header className="py-5"><Brand /></header>
      <main className="flex-1 w-full max-w-[34rem] mx-auto pt-[8vh] pb-16">
        <h1 className="font-bold tracking-[-0.02em] leading-[1] text-[2.5rem] sm:text-[3.25rem] break-words">
          {error ? `${slug} didn’t open` : question || `Opening ${slug}`}
        </h1>
        <div className="mt-8">
          {error && !running ? (
            <div role="alert">
              <p className="text-[1.125rem] leading-relaxed">{error}</p>
              <div className="mt-6 flex flex-wrap gap-3">
                <button type="button" className="btn" onClick={() => start(slug)}>Try again</button>
                <button type="button" className="btn-quiet min-h-[44px]" onClick={() => navigate('/')}>Choose another repo</button>
              </div>
            </div>
          ) : (
            <ReadingProgress job={job} name={slug} onStop={() => { stop(); navigate('/') }} />
          )}
        </div>
      </main>
    </div>
  )
}

export default function RepoPage() {
  const { owner, repo } = useParams()
  const { state } = useLocation()
  const [params] = useSearchParams()
  const fresh = state?.repoName?.toLowerCase() === `${owner}_${repo}`.toLowerCase() ? state : null
  // Kept from the first render: the question leaves the address once asked.
  const [question] = useState(() => params.get('q')?.trim().slice(0, 2000) || '')

  return <OpenRepo key={`${owner}/${repo}`} owner={owner} repo={repo} fresh={fresh} question={question} />
}
