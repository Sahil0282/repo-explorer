// Small helpers for showing repo, function and line names the way people write them.

export const SOURCE_URL = 'https://github.com/Sahil0282/repo-explorer'

// Open at once with full search. Keep in step with REPOS in service/prebuild.py.
export const READY_REPOS = [
  { slug: 'expressjs/express', about: 'the Node web framework' },
  { slug: 'psf/requests', about: 'HTTP for Python' },
  { slug: 'Sahil0282/repo-explorer', about: 'this app’s own code' },
]

// Where a repo lives in this app. A question makes it a link worth sharing.
export function repoPath(repoName, question) {
  const path = `/r/${repoLabel(repoName)}`
  return question ? `${path}?q=${encodeURIComponent(question)}` : path
}

// The backend names a repo "owner_repo". GitHub owners cannot contain an
// underscore, so the first one is always the separator.
export function repoLabel(repoName = '') {
  return repoName.replace('_', '/').replace(/\.git$/, '')
}

// Accept what people actually paste: a full URL, github.com/owner/repo,
// or just owner/repo.
export function normalizeRepoUrl(input = '') {
  const text = input.trim()
  if (!text || /^[a-z]+:\/\//i.test(text)) return text
  if (/^(www\.)?github\.com\//i.test(text)) return `https://${text.replace(/^www\./i, '')}`
  if (/^[\w.-]+\/[\w.-]+$/.test(text)) return `https://github.com/${text}`
  return text
}

// Link problems the visitor can fix, caught before asking the server.
// Returns a message, or '' when the link points at a GitHub repo.
export function repoUrlProblem(url) {
  if (!url) return 'Paste a GitHub link first, such as github.com/owner/repo.'
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    return 'That isn’t a link. Paste one like github.com/owner/repo.'
  }
  if (!/^(www\.)?github\.com$/i.test(parsed.hostname)) return 'Only repos on github.com can be read.'
  if (parsed.pathname.split('/').filter(Boolean).length < 2) {
    return 'That link stops short of a repo. It needs an owner and a name, like github.com/owner/repo.'
  }
  return ''
}

export function functionLabel(name) {
  return !name || name === 'anonymous' ? 'Unnamed function' : name
}

export function fileName(path = '') {
  return path.split('/').pop()
}

export function lineRange(start, end) {
  if (!start) return ''
  return !end || end === start ? `line ${start}` : `lines ${start}–${end}`
}

export const count = (n) => Number(n || 0).toLocaleString('en')
