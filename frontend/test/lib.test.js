import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { BASE, baseOf } from '../src/lib/base.js'
import { readCitations } from '../src/lib/citations.js'
import { normalizeRepoUrl, repoLabel, repoPath, repoUrlProblem } from '../src/lib/repo.js'

const box = new Map()
globalThis.localStorage = {
  limit: Infinity,
  getItem: (k) => box.get(k) ?? null,
  setItem(k, v) { if (v.length > this.limit) throw new Error('QuotaExceededError'); box.set(k, v) },
  removeItem: (k) => box.delete(k),
}
const { loadSession, recentRepos, saveSession } = await import('../src/lib/chatStorage.js')
beforeEach(() => { box.clear(); localStorage.limit = Infinity })

const sources = [
  { file: 'a.js', name: 'one', kind: 'function', startLine: 10, endLine: 30 },
  { file: 'b.js', name: 'two', kind: 'function', startLine: 1, endLine: 5 },
]
const lines = (text) => readCitations(text, sources).notes.map((n) => `${n.file}:${n.startLine}-${n.endLine}`)

test('routes start after the path the site was opened at', () => {
  for (const path of ['/repo-explorer', '/repo-explorer/', '/repo-explorer/r/expressjs/express']) assert.equal(baseOf(path), '/repo-explorer')
  for (const path of ['/', '/r/expressjs/express', '/repo-explorers', '/r/repo-explorer/x']) assert.equal(baseOf(path), '')
  assert.equal(BASE, '')
})

test('marks become numbered notes, and repeats share a number', () => {
  const { markdown, notes } = readCitations('First [1:12-14]. Again [1:12-14, 2:3].', sources)
  assert.equal(markdown, 'First.[1](#note-1) Again.[1](#note-1)[2](#note-2)')
  assert.equal(notes.length, 2)
})

test('every way the model writes a mark is understood', () => {
  assert.deepEqual(lines('x [1:12]'), ['a.js:12-12'])
  assert.deepEqual(lines('x [1:12–14; 1:20]'), ['a.js:12-14', 'a.js:20-20'])
  assert.deepEqual(lines('x [1:12-13, 20]'), ['a.js:12-13', 'a.js:20-20'])
  assert.deepEqual(lines('x [2]'), ['b.js:1-5'])
})

test('lines that are not in the source fall back to the whole source', () => {
  assert.deepEqual(lines('x [1:99-120]'), ['a.js:10-30'])
})

test('a mark written as a path still opens the code, or disappears', () => {
  assert.deepEqual(lines('x [src/none.js] y'), [])
  const own = [{ file: 'src/app.js', name: 'app', kind: 'module', startLine: 1, endLine: 40 }]
  assert.deepEqual(readCitations('It starts here [src/app.js:3-5].', own).notes.map((n) => [n.startLine, n.endLine]), [[3, 5]])
  assert.equal(readCitations('Built with React [web/main.jsx], and more.', own).markdown, 'Built with React, and more.')
  assert.equal(readCitations('See [the guide](docs/a.md).', own).markdown, 'See [the guide](docs/a.md).')
})

test('words from behind the scenes are not shown', () => {
  assert.equal(readCitations("The sources give no reason. It reads the context menu and the sources of data.", []).markdown, "The code give no reason. It reads the context menu and the sources of data.".replace('code give', 'code gives'))
})

test('code and unknown numbers are left alone', () => {
  const text = 'Use `list[1:2]` and [7] and\n```\na[1:2]\n```'
  assert.equal(readCitations(text, sources).markdown, text)
})

test('a half-written mark is hidden while the answer is coming in', () => {
  assert.equal(readCitations('So it does [1:1', sources, { writing: true }).markdown, 'So it does')
  assert.equal(readCitations('So it does [1:1', sources).markdown, 'So it does [1:1')
})

test('a heading with nothing under it is not shown', () => {
  assert.equal(readCitations('It works.\n\n### \n', sources).markdown, 'It works.')
  assert.equal(readCitations('It works.\n\n### Next part', sources, { writing: true }).markdown, 'It works.')
  assert.equal(readCitations('### Parts\nTwo of them.', sources).markdown, '### Parts\nTwo of them.')
})

test('links people paste are understood, and problems are explained', () => {
  for (const text of ['expressjs/express', 'github.com/expressjs/express', 'https://github.com/expressjs/express']) {
    assert.equal(normalizeRepoUrl(text), 'https://github.com/expressjs/express')
    assert.equal(repoUrlProblem(normalizeRepoUrl(text)), '')
  }
  for (const text of ['', 'not a repo', 'https://gitlab.com/a/b', 'https://github.com/a']) assert.notEqual(repoUrlProblem(normalizeRepoUrl(text)), '')
  assert.equal(repoLabel('Sahil0282_my_repo'), 'Sahil0282/my_repo')
  assert.equal(repoPath('a_b', 'Why & how?'), '/r/a/b?q=Why%20%26%20how%3F')
})

const session = (repoName) => ({ repository: { repoName }, messages: [{ role: 'user', text: 'q' }], viewer: null })

test('each repo keeps its own conversation, newest first', () => {
  saveSession(session('a_one'))
  saveSession(session('a_two'))
  saveSession(session('A_One'))
  assert.deepEqual(recentRepos().map((r) => r.repoName), ['A_One', 'a_two'])
  assert.equal(loadSession('a_ONE').repository.repoName, 'A_One')
})

test('a full browser drops the oldest conversations, not the current one', () => {
  for (const name of ['a_1', 'a_2', 'a_3']) saveSession(session(name))
  localStorage.limit = 200
  saveSession(session('a_4'))
  assert.equal(recentRepos()[0].repoName, 'a_4')
  assert.ok(recentRepos().length < 4)
})

test('conversations from the old version are kept', () => {
  box.set('repoExplorer:session', JSON.stringify({
    version: 1, repository: { repoName: 'a_old' },
    messages: [
      { role: 'ai', text: 'Hello! Ask me anything.' },
      { role: 'user', text: 'what is this' },
      { role: 'ai', text: 'A thing', sourceFunctions: [{ name: 'anonymous', file: 'a.js', startLine: 3, endLine: 9 }, { name: '__file_summary__', file: 'a.js', startLine: 0, endLine: 0 }], executionFlow: { nodes: [], edges: [] } },
      { role: 'user', text: 'and this' },
      { role: 'ai', text: 'Failed' },
    ],
  }))
  const { messages } = loadSession('a_old')
  assert.deepEqual(messages.map((m) => m.status || m.role), ['user', 'done', 'user', 'failed'])
  assert.equal(messages[1].sources.length, 1)
})
