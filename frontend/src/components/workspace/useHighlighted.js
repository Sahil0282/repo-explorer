import { useEffect, useMemo, useState } from 'react'
import { highlightLines, plainLines } from '../../lib/highlight'

// Plain lines straight away, coloured ones as soon as they are ready. Line
// numbers are the same in both, so scrolling to a line never has to wait.
export function useHighlighted(code, lang) {
  const plain = useMemo(() => plainLines(code), [code])
  const [ready, setReady] = useState(null)

  useEffect(() => {
    let live = true
    highlightLines(code, lang).then((lines) => live && setReady({ code, lang, lines }))
    return () => { live = false }
  }, [code, lang])

  return ready && ready.code === code && ready.lang === lang ? ready.lines : plain
}
