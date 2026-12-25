import axios from 'axios'

// VITE_API_URL is read when the site is built (set it in Vercel or .env).
export const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:8000'
const api = axios.create({ baseURL: `${API_URL}/api/repo`, timeout: 30000 })

const get = (path, params, signal) => api.get(path, { params, signal }).then((res) => res.data)

// The free host puts the AI service to sleep. Asking for it as soon as the
// page opens hides most of the minute it takes to wake.
export const wake = () => { axios.get(`${API_URL}/api/wake`).catch(() => {}) }

export const startAnalysis = (repoUrl) => api.post('/analyze', { repoUrl }).then((res) => res.data)
export const getIndexStatus = (repoName) => get('/index-status', { repoName })
export const getFile = (repoName, filePath, signal) => get('/file', { repoName, filePath }, signal)

// A place is { file, name?, startLine }. The server finds the function there.
const at = (repoName, { file, name, startLine }) => ({ repoName, filePath: file, name: name || undefined, line: startLine })
export const getConnections = (repoName, place, signal) => get('/connections', at(repoName, place), signal)
export const getIntro = (repoName, signal) => api.get('/intro', { params: { repoName }, signal, timeout: 110000 }).then((res) => res.data)
export const getMap = (repoName, signal) => get('/map', { repoName }, signal)
export const getHistory = (repoName, place, signal) => get('/history', at(repoName, place), signal)
export const getHistorySummary = (repoName, place) =>
  api.post('/history/summary', at(repoName, place), { timeout: 60000 }).then((res) => res.data.summary)

// Progress of one analysis. Returns the EventSource so the caller can close it.
export function subscribeAnalysis(jobId, { onUpdate, onDone, onFail, onLost }) {
  const events = new EventSource(`${API_URL}/api/repo/analyze/status/${jobId}`)
  events.onmessage = (e) => {
    const job = JSON.parse(e.data)
    if (job.status === 'done') { events.close(); onDone(job.result) }
    else if (job.status === 'failed') { events.close(); onFail(job.error) }
    else onUpdate(job)
  }
  events.onerror = () => { events.close(); onLost() }
  return events
}

// Asks a question and calls onEvent for each piece of the answer as it comes:
// waiting, sources, text, restart (drop the text so far), done or error.
export async function ask({ repoName, question, history, signal, onEvent }) {
  const res = await fetch(`${API_URL}/api/repo/ask`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ repoName, question, history }),
    signal,
  })
  if (!res.ok) {
    const { error } = await res.json().catch(() => ({}))
    return onEvent({ type: 'error', message: error || 'The server could not take the question. Try again.' })
  }

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  let ended = false
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += value
    const lines = buffer.split('\n')
    buffer = lines.pop()
    for (const line of lines) {
      if (!line.trim()) continue
      const event = JSON.parse(line)
      ended ||= event.type === 'done' || event.type === 'error'
      onEvent(event)
    }
  }
  if (!ended) onEvent({ type: 'error', message: 'The connection dropped before the answer was finished.' })
}
