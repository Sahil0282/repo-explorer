// Prose and configuration: often the only place a repo says what it is for.

const { sliceLines } = require('./text')

const MAX_SECTION_LINES = 80
const SKIP_DOC = /(^|\/)(change-?(log|s)|history|news|releases?|license|licence|code_of_conduct|security|contributors|authors)[^/]*$/i
const CONFIG = /(^|\/)(package\.json|pyproject\.toml|requirements\.txt|go\.mod|cargo\.toml|gemfile|composer\.json|pom\.xml|build\.gradle(\.kts)?|dockerfile|docker-compose\.ya?ml|makefile|procfile|vercel\.json|render\.yaml|\.env\.example|schema\.prisma)$|\.(graphql|gql|sql)$|^\.github\/workflows\/[^/]+\.ya?ml$/i

const isDoc = (p) => /\.(md|mdx|rst)$/i.test(p) && !SKIP_DOC.test(p)
const isConfig = (p) => CONFIG.test(p)

const plain = (heading) => heading.replace(/[#*`_[\]]|\(.*?\)|<[^>]+>/g, '').trim()

// One chunk per heading, so an answer can point at the right part of a README.
function docChunks(filePath, code) {
  const lines = code.split('\n')
  const starts = [1]
  let fenced = false
  lines.forEach((line, i) => {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced
    // Small sections stay together. Splitting at every heading makes crumbs.
    const enough = i + 1 - starts.at(-1) >= 25
    if (!fenced && i > 0 && (/^##?\s/.test(line) ? i + 1 - starts.at(-1) >= 8 : enough && /^###\s/.test(line))) starts.push(i + 1)
  })

  const chunks = []
  starts.forEach((start, i) => {
    const last = (starts[i + 1] ?? lines.length + 1) - 1
    for (let from = start; from <= last; from += MAX_SECTION_LINES) {
      let to = Math.min(from + MAX_SECTION_LINES - 1, last)
      const text = sliceLines(lines, from, to)
      if (text.replace(/<[^>]+>|!?\[[^\]]*\]\([^)]*\)|[#\s*_-]/g, '').length < 40) continue // badges, blank parts
      while (to > from && !lines[to - 1].trim()) to -= 1
      const heading = /^#{1,3}\s/.test(lines[start - 1]) ? plain(lines[start - 1]) : ''
      chunks.push({ kind: 'doc', file: filePath, name: heading || filePath.split('/').pop(), startLine: from, endLine: to, code: sliceLines(lines, from, to) })
    }
  })
  return chunks
}

function configChunk(filePath, code) {
  const lines = code.replace(/\s+$/, '').split('\n')
  const endLine = Math.min(lines.length, 160)
  return { kind: 'config', file: filePath, name: filePath.split('/').pop(), startLine: 1, endLine, code: sliceLines(lines, 1, endLine) }
}

module.exports = { isDoc, isConfig, docChunks, configChunk }
