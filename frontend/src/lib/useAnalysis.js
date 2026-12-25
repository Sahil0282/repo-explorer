import { useCallback, useEffect, useRef, useState } from 'react'
import { startAnalysis, subscribeAnalysis } from './api'
import { normalizeRepoUrl, repoUrlProblem } from './repo'

// Reads one repo at a time and calls onReady with it when it can be asked about.
export function useAnalysis(onReady) {
  const [url, setUrl] = useState('')
  const [running, setRunning] = useState(false)
  const [job, setJob] = useState(null)
  const [error, setError] = useState('')
  const stream = useRef(null)
  const attempt = useRef(0)
  const ready = useRef(onReady)
  useEffect(() => { ready.current = onReady })

  // Leaving the page only drops the progress stream. The work carries on, and
  // starting the same repo again joins it.
  useEffect(() => () => {
    attempt.current += 1
    stream.current?.close()
  }, [])

  const start = useCallback(async (value) => {
    const repoUrl = normalizeRepoUrl(value)
    const problem = repoUrlProblem(repoUrl)
    if (problem) {
      setError(problem)
      return
    }
    const mine = ++attempt.current
    const current = () => mine === attempt.current
    const fail = (message) => {
      if (!current()) return
      setError(message)
      setRunning(false)
    }

    setRunning(true)
    setError('')
    setJob(null)

    try {
      const { jobId } = await startAnalysis(repoUrl)
      if (!current()) return
      stream.current = subscribeAnalysis(jobId, {
        onUpdate: (next) => current() && setJob(next),
        onDone: (repository) => {
          if (!current()) return
          setRunning(false)
          ready.current(repository)
        },
        onFail: (message) => fail(message || 'This repo could not be read. Try again.'),
        onLost: () => fail('The connection to the server dropped. Try again.'),
      })
    } catch (err) {
      fail(err.response?.data?.error || 'The server can’t be reached. Check your connection and try again.')
    }
  }, [])

  const stop = useCallback(() => {
    attempt.current += 1
    stream.current?.close()
    setRunning(false)
    setJob(null)
  }, [])

  return { url, setUrl, running, job, error, start, stop }
}
