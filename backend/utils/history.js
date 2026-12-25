// How one function changed, using Git's own line tracking (git log -L).
//
// Git follows the lines back through every edit, so the history stays right
// even when code above the function was added or removed later.

const { execFile } = require('child_process')
const fs = require('fs')
const path = require('path')

const MAX_COMMITS = 30
const MAX_LINES_PER_COMMIT = 160
const CONTEXT = 2 // unchanged lines kept around each change

function git(dir, args) {
  return new Promise((resolve, reject) => {
    execFile('git', ['-C', dir, ...args], { maxBuffer: 24 * 1024 * 1024, timeout: 20000 }, (err, stdout) =>
      err ? reject(err) : resolve(stdout))
  })
}

// The oldest commit in a shallow copy looks as if it added every file.
function shallowCommits(dir) {
  try {
    return new Set(fs.readFileSync(path.join(dir, '.git', 'shallow'), 'utf8').trim().split('\n'))
  } catch {
    return new Set()
  }
}

// Long stretches of unchanged code hide the change, so keep only its edges.
function trimContext(lines) {
  const near = new Set()
  lines.forEach((line, i) => {
    if (line.type === 'same') return
    for (let n = i - CONTEXT; n <= i + CONTEXT; n += 1) near.add(n)
  })
  const kept = []
  let gap = false
  lines.forEach((line, i) => {
    if (near.has(i)) {
      if (gap && kept.length) kept.push({ type: 'gap', text: '' })
      gap = false
      kept.push(line)
    } else gap = true
  })
  return kept
}

function parseLog(output, skip) {
  const commits = []
  for (const block of output.split('\x1e').slice(1)) {
    const newline = block.indexOf('\n')
    const [hash, date, subject] = block.slice(0, newline).split('\x1f')
    if (skip.has(hash)) continue
    const lines = []
    let inHunk = false
    for (const line of block.slice(newline + 1).split('\n')) {
      if (line.startsWith('@@')) inHunk = true
      else if (line.startsWith('diff --git')) inHunk = false
      else if (inHunk && line && line[0] !== '\\') {
        lines.push({ type: line[0] === '+' ? 'add' : line[0] === '-' ? 'remove' : 'same', text: line.slice(1) })
      }
    }
    const changed = lines.filter((l) => l.type !== 'same')
    if (!changed.length) continue // the lines only moved
    commits.push({
      hash, date, subject,
      added: changed.filter((l) => l.type === 'add').length,
      removed: changed.filter((l) => l.type === 'remove').length,
      created: !lines.some((l) => l.type !== 'add'),
      lines: trimContext(lines).slice(0, MAX_LINES_PER_COMMIT),
    })
  }
  return commits
}

async function functionHistory(dir, filePath, startLine, endLine) {
  const output = await git(dir, [
    'log', `-L${startLine},${endLine}:${filePath}`, `-n${MAX_COMMITS + 1}`, '--no-color', '--no-ext-diff', '--format=%x1e%H%x1f%cI%x1f%s',
  ])
  return parseLog(output, shallowCommits(dir)).slice(0, MAX_COMMITS)
}

// How far back this copy goes, so "no changes" can say since when.
async function historyStart(dir) {
  const out = await git(dir, ['log', '--format=%cI'])
  const dates = out.trim().split('\n')
  return { since: dates.at(-1), commits: dates.length, partial: shallowCommits(dir).size > 0 }
}

module.exports = { functionHistory, historyStart, parseLog }
