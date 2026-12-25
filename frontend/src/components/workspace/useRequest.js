import { useEffect, useState } from 'react'

// Loads something for a key and forgets answers that arrive too late.
// `load` gets an AbortSignal. A null key loads nothing.
export function useRequest(key, load) {
  const [result, setResult] = useState(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!key) return
    const stop = new AbortController()
    load(stop.signal)
      .then((data) => !stop.signal.aborted && setResult({ key, attempt, data }))
      .catch((err) => !stop.signal.aborted && setResult({
        key, attempt, failed: true, status: err.response?.status, message: err.response?.data?.error,
      }))
    return () => stop.abort()
    // `load` is rebuilt on every render; the key says when it really changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt])

  const current = result && result.key === key && result.attempt === attempt ? result : null
  return { ...current, loading: Boolean(key) && !current, retry: () => setAttempt((n) => n + 1) }
}
