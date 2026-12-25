import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import Brand from '../components/ui/Brand'
import RepoForm from '../components/RepoForm'
import HeroSheet from '../components/landing/HeroSheet'
import Demo from '../components/landing/Demo'
import { flowSample, historySample, usesSample } from '../data/expressSample'
import { wake } from '../lib/api'
import { recentRepos } from '../lib/chatStorage'
import { useAnalysis } from '../lib/useAnalysis'
import { repoLabel, repoPath, SOURCE_URL } from '../lib/repo'

const wrap = 'mx-auto w-full max-w-[1360px] px-5 sm:px-8 lg:px-12'
const heading = 'font-semibold tracking-[-0.015em] leading-[1.04] text-[2.25rem] sm:text-[3rem] lg:text-[3.5rem]'
const lead = 'text-[1.125rem] sm:text-[1.25rem] leading-relaxed text-ink-soft max-w-[52ch]'

// One square for each question.
function Score({ label, found, of }) {
  return (
    <div>
      <p className="flex items-baseline justify-between gap-4 text-[1.125rem]">
        <span className="font-semibold">{label}</span>
        <span className="shrink-0">{found} of {of}</span>
      </p>
      <div className="mt-3 grid grid-cols-8 sm:grid-cols-[repeat(16,minmax(0,1fr))] gap-1 sm:gap-1.5" aria-hidden="true">
        {Array.from({ length: of }, (_, i) => (
          <span key={i} className={`aspect-square ${i < found ? 'bg-ink' : 'bg-bar'}`} />
        ))}
      </div>
    </div>
  )
}

// One side of the call map: a list of names, joined to the middle by lines.
function Names({ title, names, left = false }) {
  return (
    <>
      <p className={`font-semibold text-[1.125rem] lg:row-start-1 ${left ? 'lg:col-start-1' : 'lg:col-start-3 lg:text-right mt-6 lg:mt-0'}`}>{title}</p>
      <ul className={`min-w-0 space-y-2 lg:row-start-2 lg:self-center ${left ? 'lg:col-start-1' : 'lg:col-start-3'}`}>
        {names.map((name) => (
          <li key={name} className={`flex items-center ${left ? 'lg:flex-row-reverse' : ''}`}>
            <span className="hidden lg:block h-0.5 flex-1 min-w-6 bg-ink" aria-hidden="true" />
            <span className="font-mono text-[1.0625rem] sm:text-[1.25rem] border-2 border-ink px-3 py-1.5">{name}</span>
          </li>
        ))}
      </ul>
    </>
  )
}

export default function LandingPage() {
  const navigate = useNavigate()
  const analysis = useAnalysis((repository) => navigate(repoPath(repository.repoName), { state: repository }))
  const [usedForm, setUsedForm] = useState('top')
  const [last] = useState(() => recentRepos()[0]?.repoName || '')
  const topField = useRef(null)

  useEffect(wake, [])

  return (
    <div className="overflow-x-clip">
      {/* Opening */}
      <div className="bg-mint">
        <div className={`${wrap} lg:grid lg:grid-cols-[minmax(0,6fr)_minmax(0,6fr)] lg:gap-14 lg:min-h-[min(100svh,900px)]`}>
          <div className="flex flex-col pb-12 lg:pb-16">
            <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 py-5 lg:py-7">
              <Brand />
              <nav className="flex items-center gap-6">
                {last && (
                  <Link to={repoPath(last)} className="link py-2 max-w-[16rem] truncate">
                    Back to {repoLabel(last)}
                  </Link>
                )}
                <a href={SOURCE_URL} target="_blank" rel="noreferrer" className="link py-2">
                  Source code
                </a>
              </nav>
            </header>

            <div className="my-auto pt-10 lg:pt-6">
              <h1 className="font-bold tracking-[-0.025em] leading-[0.94] text-[clamp(3.25rem,14vw,5rem)] lg:text-[clamp(4.5rem,7.4vw,7rem)]">
                Ask a repo how it works
              </h1>
              <p className="mt-6 lg:mt-8 text-[1.1875rem] sm:text-[1.3125rem] leading-snug max-w-[38ch]">
                Paste a public GitHub link. You get answers in plain English, with the lines behind them marked in the code.
              </p>
              <div className="mt-8 max-w-[36rem]">
                <RepoForm
                  analysis={analysis}
                  active={usedForm === 'top'}
                  onUse={() => setUsedForm('top')}
                  inputRef={topField}
                />
              </div>
            </div>
          </div>

          <HeroSheet className="-mr-5 sm:-mr-8 lg:mr-[calc(-1*(3rem+max(0px,(100vw-1360px)/2)))]" />
        </div>
      </div>

      {/* Working example */}
      <section className={`${wrap} py-20 lg:py-32`}>
        <div className="grid gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-14 lg:items-end mb-10 lg:mb-16">
          <h2 className={heading}>Three questions about Express</h2>
          <p className={lead}>
            Pick one, and the paper moves to the lines its answer came from. These are recorded answers, shortened.
          </p>
        </div>
        <Demo />
      </section>

      {/* Flow */}
      <section className="on-dark bg-forest text-white">
        <div className={`${wrap} py-20 lg:py-32`}>
          <h2 className={heading}>Follow what happens, step by step</h2>
          <p className="mt-5 text-[1.125rem] sm:text-[1.25rem] leading-relaxed text-mint max-w-[52ch]">
            Every answer comes with a flow in plain words, from what sets it off to what the visitor sees. Click a step to open its code. This one was drawn for “What happens when a visitor opens a page built with Express?”
          </p>
          <ol className="mt-12">
            {flowSample.map((step, i) => (
              <li key={step.title} className="relative lg:pl-[calc(var(--i)*8.5rem)]" style={{ '--i': i }}>
                <div className="max-w-[36rem] bg-paper text-ink px-5 py-4">
                  <p className="font-display font-semibold text-[1.375rem] sm:text-[1.625rem] leading-snug">{step.title}</p>
                  <p className="mt-1.5 leading-relaxed">
                    {step.detail.split('`').map((part, n) => (n % 2 ? <code key={n} className="font-mono text-[0.9375em] font-medium">{part}</code> : part))}
                  </p>
                  <p className="mt-1.5 text-ink-soft">{step.where}</p>
                </div>
                {i < flowSample.length - 1 && <span className="block ml-6 lg:ml-[10rem] h-8 w-0.5 bg-mint/70" aria-hidden="true" />}
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* Call map */}
      <section className={`${wrap} py-20 lg:py-32`}>
        <div className="grid gap-5 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:gap-14 lg:items-end">
          <h2 className={heading}>Know what a change will touch</h2>
          <p className={lead}>
            Pick any function to see what uses it, even from the site to the server. These links are read from the code itself, not guessed by AI.
          </p>
        </div>
        {/* The middle is as tall as the longer list, so every line meets it. */}
        <div className="mt-12 lg:mt-16 grid gap-3 lg:gap-x-0 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
          <Names title="Used by" names={usesSample.usedBy} left />
          <div className="bg-ink text-white mt-6 lg:mt-0 px-6 sm:px-10 py-7 justify-self-start flex flex-col justify-center lg:col-start-2 lg:row-start-2">
            <p className="font-mono font-medium text-[1.75rem] sm:text-[2.5rem] leading-none">{usesSample.name}</p>
            <p className="mt-3 text-mint">In Express, tested in {usesSample.tests} places</p>
          </div>
          <Names title="Uses" names={usesSample.uses} />
        </div>
      </section>

      {/* History */}
      <section className="bg-bar">
        <div className={`${wrap} py-20 lg:py-32`}>
          <div className="max-w-[60rem]">
            <h2 className={heading}>See why a function changed</h2>
            <p className={`${lead} mt-5`}>
              On {historySample.date}, one check in <code className="font-mono font-medium text-ink">{historySample.name}</code> in Express was rewritten.
            </p>
          </div>
          <dl className="mt-10 lg:mt-14 grid gap-6">
            {[
              ['Before', historySample.before],
              ['After', historySample.after],
            ].map(([label, [start, added, end]]) => (
              <div key={label} className="grid gap-2 lg:grid-cols-[7rem_minmax(0,1fr)] lg:items-center">
                <dt className="font-semibold">{label}</dt>
                <dd className="bg-paper font-mono px-4 sm:px-6 py-4 text-[0.9375rem] sm:text-[1.25rem] lg:text-[1.5rem] leading-relaxed break-words">
                  {start}{added && <span className="bg-marker py-0.5 box-decoration-clone">{added}</span>}{end}
                </dd>
              </div>
            ))}
          </dl>
          <div className="mt-8 lg:ml-[7.5rem] max-w-[60ch]">
            <p className="text-[1.125rem] sm:text-[1.25rem] leading-relaxed">{historySample.summary}</p>
            <p className="mt-3 text-ink-soft">
              Summary written by RepoExplorer from commit {historySample.commit}. It follows a function back through the last 200 commits.
            </p>
          </div>
        </div>
      </section>

      {/* Search quality */}
      <section className={`${wrap} py-20 lg:py-32`}>
        <div className="grid gap-10 lg:gap-14 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          <div>
            <h2 className={heading}>Does it find the right code?</h2>
            <p className={`${lead} mt-5`}>
              In a test of 16 plain questions about Requests, a Python library, the right code was in the top five results every time.
            </p>
          </div>
          <div className="space-y-9 lg:pt-2">
            <Score label="Once a repo is fully indexed" found={16} of={16} />
            <Score label="In a new repo’s first minutes" found={15} of={16} />
            <Score label="Plain keyword search, for comparison" found={7} of={16} />
            <p className="text-ink-soft max-w-[58ch]">
              No question named the function, and search was never tuned on that repo. It can still miss, so check the marked lines.{' '}
              <a className="link text-ink" href={`${SOURCE_URL}#retrieval-benchmark`} target="_blank" rel="noreferrer">
                How it was measured
              </a>
            </p>
          </div>
        </div>
      </section>

      {/* What happens, and what fits */}
      <section className={`${wrap} pb-20 lg:pb-32 grid gap-16 lg:gap-14 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]`}>
        <div>
          <h2 className="font-semibold text-[1.875rem] sm:text-[2.25rem] leading-tight">After you paste a link</h2>
          <ol className="mt-6 border-b border-rule">
            {[
              ['It copies the repo', 'The main branch, with its latest 200 commits.'],
              ['It reads the code', 'Functions, classes, docs and settings. Tests are kept apart, so they don’t crowd out the real code.'],
              ['It links the functions', 'Who calls what, followed through imports.'],
              ['You can ask', 'Express took 7 seconds in our test. Search keeps getting better for a few minutes on a new repo.'],
            ].map(([title, text]) => (
              <li key={title} className="border-t border-rule py-4 grid gap-1 sm:grid-cols-[15rem_minmax(0,1fr)] sm:gap-6 text-[1.0625rem]">
                <span className="font-semibold">{title}</span>
                <span className="text-ink-soft">{text}</span>
              </li>
            ))}
          </ol>
        </div>
        <div>
          <h2 className="font-semibold text-[1.875rem] sm:text-[2.25rem] leading-tight">What it can read</h2>
          <div className="mt-6 text-[1.0625rem] leading-relaxed space-y-4">
            <p>Public GitHub repos with up to 1,500 files.</p>
            <p>JavaScript, TypeScript, Python, Go, Java, Kotlin, Ruby, Rust, PHP, C#, Swift, C and C++. Links between functions are most complete in JavaScript and TypeScript.</p>
            <p>It can’t read private repos.</p>
            <p>To build the index and write answers, it sends the repo’s code to Google’s Gemini.</p>
          </div>
        </div>
      </section>

      {/* Close */}
      <section className="bg-mint">
        <div className={`${wrap} py-20 lg:py-28 grid gap-8 lg:gap-14 lg:grid-cols-[minmax(0,6fr)_minmax(0,6fr)] lg:items-end`}>
          <h2 className="font-bold tracking-[-0.02em] leading-[0.98] text-[2.75rem] sm:text-[4rem] lg:text-[5rem]">
            Which repo do you want to read?
          </h2>
          <RepoForm analysis={analysis} active={usedForm === 'end'} onUse={() => setUsedForm('end')} />
        </div>
        <footer className={`${wrap} pb-8 flex flex-wrap gap-x-8 gap-y-2 text-ink-soft`}>
          <a className="link py-1.5" href={SOURCE_URL} target="_blank" rel="noreferrer">RepoExplorer on GitHub</a>
          <a className="link py-1.5" href="https://github.com/expressjs/express/blob/master/LICENSE" target="_blank" rel="noreferrer">
            Code samples from Express, MIT licence
          </a>
        </footer>
      </section>
    </div>
  )
}
