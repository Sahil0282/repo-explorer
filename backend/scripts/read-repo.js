// Reads a repo at an exact commit and writes what would be sent to the index.
// Used to measure search quality and to prepare the ready-made repos.
//
//   node scripts/read-repo.js expressjs/express 43fca52 out.json

const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync } = require('child_process')
const { readRepo } = require('../analysis/repoModel')

// This project as it is on disk now, limited to what Git tracks or would add.
async function readThisProject(out) {
  const root = path.resolve(__dirname, '..', '..')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'repoexplorer-'))
  try {
    const files = execFileSync('git', ['-C', root, 'ls-files', '-co', '--exclude-standard']).toString().trim().split('\n')
    for (const file of files) {
      const from = path.join(root, file)
      if (!fs.existsSync(from) || !fs.statSync(from).isFile()) continue
      fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
      fs.copyFileSync(from, path.join(dir, file))
    }
    const model = await readRepo(dir, 'Sahil0282_repo-explorer')
    fs.writeFileSync(out, JSON.stringify({ repo: 'Sahil0282_repo-explorer', commit: 'working-copy', overview: model.overview.text, chunks: model.chunks, stats: model.stats }))
    console.log(`this project: ${model.stats.functions} functions, ${model.chunks.length} pieces`)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

async function main([repo, commit = 'HEAD', out]) {
  if (repo === '.' && out) return readThisProject(out)
  if (!/^[\w-]+\/[\w.-]+$/.test(repo || '') || !out) throw new Error('Usage: node scripts/read-repo.js owner/repo commit out.json')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'repoexplorer-'))
  const git = (...args) => execFileSync('git', ['-C', dir, '-c', 'http.lowSpeedLimit=1000', '-c', 'http.lowSpeedTime=20', ...args], {
    stdio: ['ignore', 'pipe', 'ignore'], timeout: 90_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  }).toString().trim()
  try {
    git('init', '-q')
    git('config', 'core.symlinks', 'false')
    git('fetch', '-q', '--depth', '1', `https://github.com/${repo}.git`, commit)
    git('checkout', '-q', 'FETCH_HEAD')
    const model = await readRepo(dir, repo.replace('/', '_'))
    const sha = git('rev-parse', 'HEAD')
    fs.writeFileSync(out, JSON.stringify({ repo: repo.replace('/', '_'), commit: sha, overview: model.overview.text, chunks: model.chunks, stats: model.stats }))
    console.log(`${repo}@${sha.slice(0, 7)}: ${model.stats.functions} functions, ${model.chunks.length} pieces`)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

main(process.argv.slice(2)).catch((err) => { console.error(err.message); process.exit(1) })
