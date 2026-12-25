const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { execFileSync } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { functionHistory } = require('../utils/history')

let dir
const git = (...args) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { stdio: ['ignore', 'pipe', 'ignore'] }).toString()
const commit = (code, message) => {
  fs.writeFileSync(path.join(dir, 'a.js'), code)
  git('add', '.')
  git('commit', '-qm', message)
}

before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'history-'))
  git('init', '-q')
  const target = (value) => `function target() {\n  return ${value}\n}\n`
  const other = (value) => `function other() {\n  return ${value}\n}\n`
  commit(other(1) + target(1), 'write both')
  commit(other(1) + target(2), 'change target (#12)')
  // Pushes target down by six lines, then edits lines where target used to be.
  commit(`${'// note\n'.repeat(6)}${other(1)}${target(2)}`, 'add notes on top')
  commit(`${'// note\n'.repeat(6)}${other(9)}${target(2)}`, 'change other')
})
after(() => fs.rmSync(dir, { recursive: true, force: true }))

test('a function is only credited with commits that touched it', async () => {
  // The old version compared old line numbers with today's and got this wrong.
  const history = await functionHistory(dir, 'a.js', 10, 12)
  assert.deepEqual(history.map((c) => c.subject), ['change target (#12)', 'write both'])
  assert.deepEqual([history[0].added, history[0].removed, history[0].created], [1, 1, false])
  assert.equal(history[1].created, true)
})

test('its neighbour keeps its own history', async () => {
  const history = await functionHistory(dir, 'a.js', 7, 9)
  assert.deepEqual(history.map((c) => c.subject), ['change other', 'write both'])
})
