// A short message where content would be: what belongs here and how to get it.
export default function Notice({ title, children, action, tone = 'plain' }) {
  return (
    <div className="p-6 sm:p-8 max-w-[34rem]">
      <p className={`font-display font-semibold text-[1.375rem] leading-snug ${tone === 'error' ? 'text-removed' : ''}`}>{title}</p>
      {children && <div className="mt-2 text-ink-soft leading-relaxed">{children}</div>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  )
}
