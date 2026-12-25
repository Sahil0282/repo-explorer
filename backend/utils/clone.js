const fs = require('fs')
const path = require('path')
const { simpleGit } = require('simple-git')
const { CLONE_BASE, resolveRepoDir } = require('./repoPaths')

// Enough commits for a useful history. For Express, 200 commits is two years
// and takes no longer to copy than 25 does.
const DEPTH = 200

// How many copies stay on disk, and how long one is trusted before checking
// GitHub for newer commits.
const MAX_REPOS = 6
const FRESH_MS = 10 * 60 * 1000

const inUse = new Set()

// Git gets only what it needs, not the server's whole environment with its keys.
const PASSED_ON = ['PATH', 'HOME', 'LANG', 'TMPDIR', 'TEMP', 'SystemRoot', 'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy', 'SSL_CERT_FILE', 'SSL_CERT_DIR']

// Never wait on a login prompt, and give up on a connection that has stalled.
const gitEnv = () => ({
  ...Object.fromEntries(PASSED_ON.filter((name) => process.env[name]).map((name) => [name, process.env[name]])),
  GIT_TERMINAL_PROMPT: '0',
  GIT_LFS_SKIP_SMUDGE: '1',
  GIT_HTTP_LOW_SPEED_LIMIT: '1000',
  GIT_HTTP_LOW_SPEED_TIME: '30',
})
// Values this file sets on purpose; anything else unusual is still refused.
const OWN = ['GIT_TERMINAL_PROMPT', 'GIT_LFS_SKIP_SMUDGE', 'GIT_HTTP_LOW_SPEED_LIMIT', 'GIT_HTTP_LOW_SPEED_TIME']
const gitIn = (options) => simpleGit({ ...options, allowEnvironment: OWN, allowConfig: ['core.symlinks'] }).env(gitEnv())

const stamp = (dir) => path.join(dir, '.git', 'repoexplorer-checked')

async function headCommit(dir) {
  return (await gitIn({ baseDir: dir }).revparse(['HEAD'])).trim()
}

// Copy a repo, or bring an existing copy up to date.
async function syncClone({ repoName, cloneUrl }, onProgress = () => {}) {
  const dir = resolveRepoDir(repoName)

  if (fs.existsSync(path.join(dir, '.git'))) {
    let checked = 0
    try { checked = fs.statSync(stamp(dir)).mtimeMs } catch { /* never checked */ }
    if (Date.now() - checked > FRESH_MS) {
      try {
        const git = gitIn({ baseDir: dir })
        await git.raw(['-c', 'core.symlinks=false', 'fetch', '--depth', String(DEPTH), 'origin', 'HEAD'])
        await git.raw(['-c', 'core.symlinks=false', 'reset', '--hard', 'FETCH_HEAD'])
        fs.writeFileSync(stamp(dir), '')
      } catch (err) {
        // Offline or renamed: the copy on disk still works.
        console.warn(`Could not refresh ${repoName}, using the saved copy: ${err.message}`)
      }
    }
  } else {
    fs.rmSync(dir, { recursive: true, force: true })
    fs.mkdirSync(CLONE_BASE, { recursive: true })
    try {
      await gitIn({ progress: ({ progress }) => onProgress(progress) })
        // Symlinks are written as plain text files, so none can point outside.
        .clone(cloneUrl, dir, ['--depth', String(DEPTH), '--config', 'core.symlinks=false'])
      fs.writeFileSync(stamp(dir), '')
    } catch (err) {
      fs.rmSync(dir, { recursive: true, force: true }) // never keep half a copy
      throw err
    }
  }

  return { dir, commit: await headCommit(dir) }
}

// Keep the newest copies and drop the rest. Never touches one being read.
function pruneClones(keep) {
  try {
    const others = fs.readdirSync(CLONE_BASE, { withFileTypes: true })
      .filter((e) => e.isDirectory() && e.name !== keep && !inUse.has(e.name))
      .map((e) => ({ dir: path.join(CLONE_BASE, e.name), at: fs.statSync(path.join(CLONE_BASE, e.name)).mtimeMs }))
      .sort((a, b) => b.at - a.at)
    for (const { dir } of others.slice(MAX_REPOS - 1)) fs.rmSync(dir, { recursive: true, force: true })
  } catch (err) {
    console.error('Could not tidy old copies:', err.message)
  }
}

module.exports = { syncClone, pruneClones, headCommit, inUse }
