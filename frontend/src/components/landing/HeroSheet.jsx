import SourceSheet from '../SourceSheet'
import { expressLines } from '../../data/expressLines'

const lines = expressLines.filter(([n]) => n >= 590)

// A close view of the paper: one question, and the lines that answer it.
export default function HeroSheet({ className = '' }) {
  return (
    <figure className={`overflow-hidden ${className}`}>
      {/* Taller than its frame, so the frame stays full while the paper feeds. */}
      <div className="paper-feed flex lg:min-h-[calc(100%+9rem)]">
        <div className="feed-holes w-9 shrink-0" aria-hidden="true" />
        <div className="flex-1 min-w-0 bg-paper overflow-hidden">
          <figcaption className="px-5 sm:px-7 pt-8 lg:pt-28 pb-6">
            <p className="font-display font-semibold text-[1.5rem] sm:text-[1.875rem] leading-tight">
              How does app.listen start the server?
            </p>
            <p className="mt-2 text-ink-soft">Express, lib/application.js, lines 598–606</p>
          </figcaption>
          <div className="text-[1rem] sm:text-[1.1875rem] leading-[34px] [--gutter:4.25rem] pb-6 lg:pb-0">
            <SourceSheet lines={lines} marked={{ startLine: 598, endLine: 606 }} />
          </div>
        </div>
      </div>
    </figure>
  )
}
