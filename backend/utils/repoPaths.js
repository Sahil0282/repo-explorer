// The only place that turns user input into paths on disk.
//
// Every endpoint that reads a repo goes through here, so a crafted repo name,
// a "../" path or a symlink committed to a repo cannot reach other files.

const fs = require('fs')
const path = require('path')

const CLONE_BASE = path.resolve(__dirname, '..', 'temp_repos')

// Names are "owner_repo", built only from characters GitHub allows.
const REPO_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

const isInside = (parent, child) => child.startsWith(parent + path.sep)

// Absolute folder for a repo, or null when the name is not one we would create.
function resolveRepoDir(repoName) {
  if (typeof repoName !== 'string' || repoName.length > 200) return null
  if (!REPO_NAME.test(repoName) || repoName.includes('..')) return null
  const dir = path.join(CLONE_BASE, repoName)
  return isInside(CLONE_BASE, dir) ? dir : null
}

/**
 * Resolve a file inside a repo.
 * @returns {{ ok: true, fullPath: string, relativePath: string } | { ok: false, status: number, error: string }}
 */
function resolveRepoFile(repoName, filePath) {
  const denied = { ok: false, status: 403, error: 'That path is outside the repo.' }
  const missing = { ok: false, status: 404, error: 'File not found.' }

  const dir = resolveRepoDir(repoName)
  if (!dir || typeof filePath !== 'string' || !filePath || filePath.includes('\0')) return denied

  const wanted = path.resolve(dir, filePath)
  if (!isInside(dir, wanted)) return denied
  const relativePath = path.relative(dir, wanted).split(path.sep).join('/')
  if (relativePath === '.git' || relativePath.startsWith('.git/')) return denied

  let realDir, realFile
  try {
    realDir = fs.realpathSync(dir)
    realFile = fs.realpathSync(wanted)
  } catch {
    return missing
  }
  // Compare real locations, so a symlink cannot lead out of the repo.
  if (!isInside(realDir, realFile)) return denied
  if (!fs.statSync(realFile).isFile()) return missing

  return { ok: true, fullPath: realFile, relativePath }
}

module.exports = { CLONE_BASE, resolveRepoDir, resolveRepoFile }
