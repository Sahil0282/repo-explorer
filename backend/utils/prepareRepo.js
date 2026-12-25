// Gets a repo ready to be asked about: a copy on disk, read, and indexed.
//
// Used when someone pastes a link, and again when a question arrives after the
// host has restarted and lost its files. Steps already done take no time.

const zlib = require('zlib')
const { syncClone, pruneClones, inUse } = require('./clone')
const { aiService, waitUntilAwake, wait } = require('./aiService')
const { MAX_FILES } = require('./github')
const { resolveRepoDir } = require('./repoPaths')
const { buildFileTree, countFiles } = require('./fileTree')
const { READER, getRepoModel } = require('../analysis/repoModel')

// An error whose message is written for the reader.
class ReaderError extends Error {}

const running = new Map() // repoName -> promise, so two visitors share one run

async function indexRepo(repoName, model) {
  const payload = zlib.gzipSync(JSON.stringify({ overview: model.overview.text, chunks: model.chunks })).toString('base64')
  let { data } = await aiService.post('/index', { repo_name: repoName, commit: model.commit, reader: READER, payload_b64: payload }, { timeout: 60000 })

  // Searchable comes within seconds. Vectors carry on in the background.
  const deadline = Date.now() + 3 * 60 * 1000
  while (data.status === 'building' && Date.now() < deadline) {
    await wait(400)
    data = (await aiService.get(`/index-status/${encodeURIComponent(repoName)}`, { timeout: 15000 })).data
  }
  if (!['searchable', 'ready'].includes(data.status)) throw new ReaderError('The search index could not be built. Try again.')
  return data
}

async function prepare({ repoName, cloneUrl }, onStep) {
  inUse.add(repoName)
  try {
    onStep({ step: 'clone', message: 'Copying the repo' })
    let dir
    try {
      ({ dir } = await syncClone({ repoName, cloneUrl }, (progress) => onStep({ step: 'clone', progress })))
    } catch (err) {
      console.error(`Copying ${repoName} failed:`, err.message)
      throw new ReaderError(/not found|authentication|could not read username/i.test(err.message)
        ? 'GitHub has no public repo at that link. Check the spelling. Private repos can’t be read.'
        : 'The repo could not be copied from GitHub. Try again in a minute.')
    }
    pruneClones(repoName)

    onStep({ step: 'parse', message: 'Reading the code', progress: null })
    const fileCount = countFiles(buildFileTree(dir))
    if (fileCount > MAX_FILES) {
      throw new ReaderError(`That repo has ${fileCount.toLocaleString('en')} files, and the limit is ${MAX_FILES.toLocaleString('en')}. Try a smaller one.`)
    }
    const model = await getRepoModel(repoName)
    if (!model.chunks.some((c) => ['function', 'class', 'module'].includes(c.kind))) {
      throw new ReaderError('There is no code here that can be read. JavaScript, TypeScript, Python, Go, Java, Kotlin, Ruby, Rust, PHP, C#, Swift, C and C++ work.')
    }

    onStep({ step: 'index', message: 'Building the search index' })
    const awake = await waitUntilAwake(() => onStep({ step: 'index', message: 'Waking the AI service, which takes about a minute' }))
    if (!awake) throw new ReaderError('The AI service did not wake up in time. Try again in a minute.')
    const index = await indexRepo(repoName, model)

    return { model, index }
  } finally {
    inUse.delete(repoName)
  }
}

function prepareRepo(target, onStep = () => {}) {
  const current = running.get(target.repoName)
  if (current) return current
  const run = prepare(target, onStep).finally(() => running.delete(target.repoName))
  running.set(target.repoName, run)
  return run
}

// "owner_repo" back to its address. Owners never contain an underscore.
function targetFromName(repoName) {
  if (!resolveRepoDir(repoName)) return null
  const at = repoName.indexOf('_')
  if (at < 1 || at === repoName.length - 1) return null
  const slug = `${repoName.slice(0, at)}/${repoName.slice(at + 1).replace(/\.git$/, '')}`
  return { repoName, cloneUrl: `https://github.com/${slug}.git` }
}

const summary = (repoName, model) => ({
  repoName, commit: model.commit, fileCount: model.stats.files, totalFunctions: model.stats.functions, tree: model.tree,
})

module.exports = { prepareRepo, targetFromName, summary, ReaderError }
