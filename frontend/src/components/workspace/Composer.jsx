import { useLayoutEffect, useRef, useState } from 'react'

export default function Composer({ busy, followUp, onAsk, onStop }) {
  const [text, setText] = useState('')
  const field = useRef(null)

  // Grow with the question, up to about six lines.
  useLayoutEffect(() => {
    const el = field.current
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 168)}px`
  }, [text])

  const send = () => {
    if (!text.trim() || busy) return
    onAsk(text.trim())
    setText('')
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); send() }} className="shrink-0 border-t border-rule bg-paper p-3 sm:p-4">
      <div className="flex items-end gap-2 border-2 border-ink rounded-lg p-1.5 has-[textarea:focus-visible]:shadow-[0_0_0_2px_#12241A]">
        <label htmlFor="question" className="sr-only">Question about this repo</label>
        <textarea
          id="question"
          ref={field}
          rows={1}
          maxLength={2000}
          value={text}
          placeholder={followUp ? 'Ask a follow-up' : 'Ask about the code'}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              send()
            }
          }}
          className="flex-1 min-w-0 resize-none bg-transparent px-2.5 py-2.5 text-[1rem] leading-6 placeholder:text-ink-faint outline-none"
        />
        {busy
          ? <button type="button" onClick={onStop} className="btn shrink-0">Stop</button>
          : <button type="submit" disabled={!text.trim()} className="btn shrink-0">Ask</button>}
      </div>
    </form>
  )
}
