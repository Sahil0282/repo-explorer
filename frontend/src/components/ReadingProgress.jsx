import { Check } from 'lucide-react'

const STEPS = [
  { id: 'clone', label: 'Copy the repo' },
  { id: 'parse', label: 'Read the code' },
  { id: 'index', label: 'Build the search index' },
]

export default function ReadingProgress({ job, name, onStop }) {
  const at = Math.max(STEPS.findIndex((s) => s.id === job?.step), 0)
  const detail = job?.progress ? `${job.progress}%` : /waking/i.test(job?.message || '') ? job.message : ''

  return (
    <div className="bg-paper rounded-lg p-5 sm:p-6">
      <p className="font-semibold break-words">Reading {name}</p>
      <ol className="mt-4 space-y-2.5">
        {STEPS.map((step, i) => {
          const done = i < at
          const now = i === at
          return (
            <li key={step.id} className={`flex items-start gap-3 ${done || now ? 'text-ink' : 'text-ink-faint'}`}>
              <span className="w-5 h-6 grid place-items-center shrink-0" aria-hidden="true">
                {done ? <Check size={18} strokeWidth={2.5} /> : <span className={`w-2 h-2 rounded-full ${now ? 'bg-ink' : 'bg-rule'}`} />}
              </span>
              <span className="flex-1">
                <span className={now ? 'font-semibold' : ''}>{step.label}</span>
                {done && <span className="sr-only"> (done)</span>}
                {now && detail && <span className="block text-ink-soft text-[0.9375rem]">{detail}</span>}
                {now && <span className="pen-wait block h-1 mt-1.5 bg-ink" aria-hidden="true" />}
              </span>
            </li>
          )
        })}
      </ol>
      <p className="sr-only" role="status">Step {at + 1} of {STEPS.length}: {STEPS[at].label}. {detail}</p>
      <button type="button" onClick={onStop} className="link min-h-[40px] mt-4">Choose another repo</button>
    </div>
  )
}
