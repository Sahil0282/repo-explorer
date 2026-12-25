// Conversations are kept in this browser only, one per repo, newest first.

const KEY = 'repoExplorer:sessions'
const OLD_KEY = 'repoExplorer:session' // a single session, before December 2026
const KEEP = 6

// Sessions from the old app: rename the fields, keep the conversation.
function upgrade(old) {
  const messages = (old.messages || []).map((m) => {
    if (m.role === 'user') return { role: 'user', text: m.text }
    if (!m.executionFlow) return { role: 'ai', status: 'failed', text: m.text }
    const sources = (m.sourceFunctions || [])
      .filter((f) => f.startLine)
      .map((f, i) => ({ n: i + 1, kind: 'function', file: f.file, name: f.name === 'anonymous' ? '' : f.name, startLine: f.startLine, endLine: f.endLine }))
    return { role: 'ai', status: 'done', text: m.text, sources, flow: m.executionFlow, next: [] }
  })
  const first = messages.findIndex((m) => m.role === 'user')
  return { repository: old.repository, messages: first < 0 ? [] : messages.slice(first), viewer: null, at: old.timestamp || 0 }
}

function readAll() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || 'null')
    if (Array.isArray(saved?.sessions)) return saved.sessions.filter((s) => s?.repository?.repoName && Array.isArray(s.messages))
    const old = JSON.parse(localStorage.getItem(OLD_KEY) || 'null')
    if (old?.repository?.repoName) return [upgrade(old)]
  } catch {
    // Storage is blocked or damaged. Start fresh.
  }
  return []
}

function writeAll(sessions) {
  // When the browser's storage is full, let go of the oldest conversations.
  for (let keep = Math.min(sessions.length, KEEP); keep > 0; keep -= 1) {
    try {
      localStorage.setItem(KEY, JSON.stringify({ sessions: sessions.slice(0, keep) }))
      localStorage.removeItem(OLD_KEY)
      return
    } catch { /* try with fewer */ }
  }
}

const same = (a, b) => a.toLowerCase() === b.toLowerCase()

export const loadSession = (repoName) => readAll().find((s) => same(s.repository.repoName, repoName)) || null

export const recentRepos = () => readAll().map((s) => ({ repoName: s.repository.repoName, questions: s.messages.filter((m) => m.role === 'user').length }))

export function saveSession({ repository, messages, viewer }) {
  const others = readAll().filter((s) => !same(s.repository.repoName, repository.repoName))
  writeAll([{ repository, messages, viewer, at: Date.now() }, ...others])
}
