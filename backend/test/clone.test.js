const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { execFileSync } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { syncClone } = require('../utils/clone')
const { CLONE_BASE } = require('../utils/repoPaths')

// Copies a repo made here, so it needs no network but does use the real Git.
const target = { repoName: 'zz-test_clone', cloneUrl: null }
const copy = path.join(CLONE_BASE, target.repoName)
let origin
const git = (...args) => execFileSync('git', ['-C', origin, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
const commit = (name, text) => {
  fs.writeFileSync(path.join(origin, name), text)
  git('add', '.')
  git('commit', '-qm', name)
  return git('rev-parse', 'HEAD')
}

before(() => {
  origin = fs.mkdtempSync(path.join(os.tmpdir(), 'origin-'))
  git('init', '-q')
  fs.symlinkSync('/etc/hosts', path.join(origin, 'link.txt'))
  target.cloneUrl = `file://${origin}`
  fs.rmSync(copy, { recursive: true, force: true })
})
after(() => {
  fs.rmSync(origin, { recursive: true, force: true })
  fs.rmSync(copy, { recursive: true, force: true })
})

test('a repo is copied, then brought up to date', async () => {
  const first = commit('a.js', '1')
  assert.equal((await syncClone(target)).commit, first)
  assert.equal(fs.lstatSync(path.join(copy, 'link.txt')).isSymbolicLink(), false, 'symlinks become plain files')

  const second = commit('b.js', '2')
  assert.equal((await syncClone(target)).commit, first, 'a copy checked just now is trusted')
  fs.utimesSync(path.join(copy, '.git', 'repoexplorer-checked'), 1, 1)
  assert.equal((await syncClone(target)).commit, second)
})

test('without a connection the saved copy still works', async () => {
  fs.renameSync(origin, `${origin}-gone`)
  fs.utimesSync(path.join(copy, '.git', 'repoexplorer-checked'), 1, 1)
  try {
    assert.ok((await syncClone(target)).commit)
  } finally {
    fs.renameSync(`${origin}-gone`, origin)
  }
})

test('a failed copy leaves nothing behind', async () => {
  const missing = { repoName: 'zz-test_missing', cloneUrl: 'file:///no/such/repo' }
  await assert.rejects(syncClone(missing))
  assert.equal(fs.existsSync(path.join(CLONE_BASE, missing.repoName)), false)
})
