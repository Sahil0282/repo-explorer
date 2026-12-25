const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const path = require('path')
const { CLONE_BASE, resolveRepoDir, resolveRepoFile } = require('../utils/repoPaths')
const { validateGitHubUrl } = require('../utils/github')
const { buildFileTree, listFiles } = require('../utils/fileTree')
const app = require('../server')

const REPO = 'zz-test_security'
const dir = path.join(CLONE_BASE, REPO)
let server, base

before(async () => {
  fs.mkdirSync(path.join(dir, '.git'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'ok.js'), 'export const fine = 1\n')
  fs.writeFileSync(path.join(dir, '.git', 'config'), 'secret')
  fs.symlinkSync(path.resolve(__dirname, '..', 'package.json'), path.join(dir, 'link.json'))
  server = app.listen(0)
  await new Promise((resolve) => server.once('listening', resolve))
  base = `http://localhost:${server.address().port}/api/repo`
})
after(() => {
  server.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

test('repo names cannot leave the folder for copies', () => {
  for (const name of ['..', '.', '../..', '/etc', 'a/b', 'a_b/..', '', null, undefined, 42, 'x'.repeat(300), 'a..b']) {
    assert.equal(resolveRepoDir(name), null, String(name))
  }
  assert.equal(resolveRepoDir('expressjs_express'), path.join(CLONE_BASE, 'expressjs_express'))
})

test('files outside the repo, in .git or behind a symlink are refused', () => {
  assert.equal(resolveRepoFile(REPO, 'ok.js').ok, true)
  for (const file of ['../../package.json', '/etc/hosts', '.git/config', './.git/config', 'link.json', '', 'ok.js\0.png']) {
    assert.equal(resolveRepoFile(REPO, file).status, 403, file)
  }
  assert.equal(resolveRepoFile(REPO, 'nope.js').status, 404)
  assert.equal(resolveRepoFile(REPO, '.git').status, 403)
})

test('symlinks are left out of the file tree', () => {
  assert.deepEqual(listFiles(buildFileTree(dir)), ['ok.js'])
})

test('the file endpoint does not hand out server files', async () => {
  for (const query of ['repoName=..&filePath=package.json', 'repoName=../..&filePath=package.json', 'repoName=/etc&filePath=hosts']) {
    const res = await fetch(`${base}/file?${query}`)
    assert.equal(res.status, 404)
    assert.doesNotMatch(await res.text(), /"content"/)
  }
})

test('only real GitHub links are accepted', () => {
  for (const url of ['https://github.com@evil.com/a/b', 'https://github.com.evil.com/a/b', 'http://github.com/a/b', 'https://gitlab.com/a/b', 'https://github.com/a', 'file:///etc/passwd', 'https://github.com/../..', '', null]) {
    assert.equal(validateGitHubUrl(url).valid, false, String(url))
  }
  for (const url of ['https://github.com/expressjs/express', 'https://github.com/expressjs/express.git', 'https://www.github.com/expressjs/express/', 'https://github.com/expressjs/express/tree/master/lib']) {
    assert.equal(validateGitHubUrl(url).repoName, 'expressjs_express', url)
  }
})
