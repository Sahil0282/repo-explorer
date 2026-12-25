const axios = require('axios')

// What the free-tier deployment can realistically process.
const MAX_FILES = 1500
const MAX_REPO_SIZE_KB = 150 * 1024

const GITHUB = {
  timeout: 8000,
  headers: {
    Accept: 'application/vnd.github+json',
    // Optional. Raises GitHub's limit from 60 to 5,000 checks an hour.
    ...(process.env.GITHUB_TOKEN ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}),
  },
}

/**
 * Parse a GitHub URL into the pieces the app needs. Uses real URL parsing, so
 * https://github.com@evil.com/x and github.com.evil.com are both refused.
 */
function validateGitHubUrl(url) {
  if (!url || typeof url !== 'string') return { valid: false, error: 'Paste a GitHub link first.' }

  let parsed
  try {
    parsed = new URL(url)
  } catch {
    return { valid: false, error: 'That isn’t a link. Paste one like github.com/owner/repo.' }
  }

  if (parsed.protocol !== 'https:') return { valid: false, error: 'The link has to start with https://.' }
  if (!/^(www\.)?github\.com$/i.test(parsed.hostname)) {
    return { valid: false, error: 'Only repos on github.com can be read.' }
  }

  // Extra segments are fine: people paste links to a folder or a file.
  const [owner, rawRepo] = parsed.pathname.split('/').filter(Boolean)
  const repo = rawRepo?.replace(/\.git$/, '')
  if (!owner || !repo) {
    return { valid: false, error: 'That link stops short of a repo. It needs an owner and a name, like github.com/owner/repo.' }
  }
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]*)$/.test(owner) || !/^[A-Za-z0-9._-]+$/.test(repo) || repo.includes('..')) {
    return { valid: false, error: 'That doesn’t look like a GitHub repo.' }
  }

  return {
    valid: true,
    owner,
    repo,
    repoName: `${owner}_${repo}`,
    cloneUrl: `https://github.com/${owner}/${repo}.git`,
  }
}

/**
 * Quick look at the repo through GitHub's API, so people learn in under a
 * second that something can't be read. If GitHub doesn't answer (its hourly
 * limit, a network problem) the check is skipped and the copy itself decides.
 */
async function preflightRepoCheck(owner, repo) {
  const base = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`

  let info
  try {
    info = (await axios.get(base, GITHUB)).data
  } catch (err) {
    if (err.response?.status === 404) {
      return { ok: false, error: 'GitHub has no public repo at that link. Check the spelling. Private repos can’t be read.' }
    }
    return { ok: true }
  }

  if (info.size > MAX_REPO_SIZE_KB) {
    return { ok: false, error: `That repo is about ${Math.round(info.size / 1024)} MB, which is more than this app can copy (150 MB). Try a smaller one.` }
  }
  if (info.size === 0) return { ok: false, error: 'That repo is empty.' }

  return { ok: true }
}

module.exports = { MAX_FILES, validateGitHubUrl, preflightRepoCheck }
