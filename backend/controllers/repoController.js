const fs = require('fs')
const readline = require('readline')

const { createJob, emit, finish, publicView, findRunningJobForRepo, jobs } = require('../jobs')
const { validateGitHubUrl, preflightRepoCheck } = require('../utils/github')
const { resolveRepoDir, resolveRepoFile } = require('../utils/repoPaths')
const { prepareRepo, targetFromName, summary, ReaderError } = require('../utils/prepareRepo')
const { functionHistory, historyStart } = require('../utils/history')
const { connections, fileConnections, confirmFlow, flowFor, repoMap } = require('../utils/connections')
const { aiService, isAwake } = require('../utils/aiService')
const { getRepoModel, findUnit } = require('../analysis/repoModel')

const MAX_FILE_BYTES = 1024 * 1024

const oops = (err, fallback) => (err instanceof ReaderError ? err.message : fallback)

// ---------------------------------------------------------------- reading a repo

/**
 * POST /analyze. Checks the link, starts the work in the background and returns
 * a job id at once, because hosting proxies cut off long requests.
 */
async function startAnalysis(req, res) {
  const target = validateGitHubUrl(req.body?.repoUrl)
  if (!target.valid) return res.status(400).json({ error: target.error })

  const existing = findRunningJobForRepo(target.repoName)
  if (existing) return res.status(202).json({ jobId: existing.id })

  const check = await preflightRepoCheck(target.owner, target.repo)
  if (!check.ok) return res.status(400).json({ error: check.error })

  const job = createJob(target.repoName)
  aiService.get('/health', { timeout: 120000 }).catch(() => {}) // start waking it now
  prepareRepo(target, (step) => emit(job, step))
    .then(({ model }) => finish(job, { status: 'done', result: summary(target.repoName, model) }))
    .catch((err) => {
      if (!(err instanceof ReaderError)) console.error(`Reading ${target.repoName} failed:`, err)
      finish(job, { status: 'failed', error: oops(err, 'Something broke while reading the repo. Try again.') })
    })

  return res.status(202).json({ jobId: job.id })
}

// GET /analyze/status/:jobId. A stream of progress, or one snapshot with ?poll=1.
function analysisStatus(req, res) {
  const job = jobs.get(req.params.jobId)
  if (!job) return res.status(404).json({ error: 'That job is gone. Start again.' })
  if (req.query.poll === '1') return res.json(publicView(job))

  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' })
  res.flushHeaders()
  res.write(`data: ${JSON.stringify(publicView(job))}\n\n`)
  if (job.status !== 'running') return res.end()
  job.listeners.add(res)
  const heartbeat = setInterval(() => res.write(': ping\n\n'), 15000)
  req.on('close', () => { clearInterval(heartbeat); job.listeners.delete(res) })
}

// GET /index-status. How much of the meaning index is built so far.
async function indexStatus(req, res) {
  if (!resolveRepoDir(req.query.repoName)) return res.status(400).json({ error: 'Which repo?' })
  try {
    const { data } = await aiService.get(`/index-status/${encodeURIComponent(req.query.repoName)}`, { timeout: 15000 })
    return res.json({ status: data.status, working: data.working, embedded: data.embedded, total: data.total })
  } catch {
    return res.status(502).json({ error: 'The AI service can’t be reached.' })
  }
}

// GET /wake. Called when the page opens, so the AI service is up by the time
// someone has pasted a link.
async function wake(req, res) {
  res.json({ awake: await isAwake(2500) })
}

// ---------------------------------------------------------------- answers

// Sends one event per line. See service/main.py for the events.
async function relayAnswer(body, res, isOpen) {
  const upstream = await aiService.post('/ask', body, { responseType: 'stream', timeout: 90000 })
  res.on('close', () => upstream.data.destroy())
  let missing = false
  let text = ''
  let sources = []

  for await (const line of readline.createInterface({ input: upstream.data, crlfDelay: Infinity })) {
    if (!isOpen()) break
    if (!line.trim()) continue
    const event = JSON.parse(line)
    if (event.type === 'error' && event.code === 'not_indexed') { missing = true; break }
    if (event.type === 'text') text += event.text
    if (event.type === 'restart') text = ''
    if (event.type === 'sources') sources = event.sources
    if (event.type === 'done') {
      const model = await getRepoModel(body.repo_name).catch(() => null)
      if (model) event.flow = flowFor(model, { flow: event.flow, text, sources }, findUnit)
    }
    res.write(`${JSON.stringify(event)}\n`)
  }
  return !missing
}

async function askRepo(req, res) {
  const { repoName, question, history } = req.body || {}
  const target = targetFromName(repoName)
  if (!target || typeof question !== 'string' || !question.trim()) return res.status(400).json({ error: 'Ask a question about a repo.' })
  if (question.length > 2000) return res.status(400).json({ error: 'That question is too long. Keep it under 2,000 characters.' })

  const body = {
    repo_name: repoName,
    question: question.trim(),
    history: (Array.isArray(history) ? history : []).slice(-3)
      .filter((t) => typeof t?.question === 'string' && typeof t?.answer === 'string')
      .map((t) => ({ question: t.question.slice(0, 2000), answer: t.answer.slice(0, 1500) })),
  }

  res.set({ 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' })
  res.flushHeaders()
  const isOpen = () => !res.destroyed && !res.writableEnded
  const send = (event) => isOpen() && res.write(`${JSON.stringify(event)}\n`)

  try {
    let answered = false
    try {
      answered = await relayAnswer(body, res, isOpen)
    } catch (err) {
      // Asleep or restarting. Anything else is a real failure.
      const status = err.response?.status
      if (status && ![502, 503, 504].includes(status)) throw err
    }
    if (!answered && isOpen()) {
      send({ type: 'waiting', message: 'Getting this repo ready again' })
      await prepareRepo(target, (step) => step.message && send({ type: 'waiting', message: step.message }))
      if (isOpen()) answered = await relayAnswer(body, res, isOpen)
      if (!answered) send({ type: 'error', code: 'failed', message: 'This repo could not be made ready. Open it again from the home page.' })
    }
  } catch (err) {
    if (!(err instanceof ReaderError)) console.error('Answer failed:', err.message)
    send({ type: 'error', code: 'failed', message: oops(err, 'The answer could not be finished. Ask again.') })
  }
  if (isOpen()) res.end()
}

// ---------------------------------------------------------------- files and functions

// The copy can be gone after a restart. Bring it back instead of failing.
async function modelFor(repoName) {
  const model = await getRepoModel(repoName)
  if (model) return model
  const target = targetFromName(repoName)
  if (!target) return null
  return (await prepareRepo(target)).model
}

const outline = (model, filePath) => (model.files.get(filePath)?.units || [])
  .filter((u) => u.id && u.name)
  .map(({ name, type, startLine, endLine }) => ({ name, type, startLine, endLine }))

async function getFileContent(req, res) {
  const { repoName, filePath } = req.query
  try {
    const model = await modelFor(repoName)
    if (!model) return res.status(404).json({ error: 'That repo isn’t open.' })

    const file = resolveRepoFile(repoName, filePath)
    if (!file.ok) return res.status(file.status).json({ error: file.error })
    if (fs.statSync(file.fullPath).size > MAX_FILE_BYTES) return res.status(413).json({ error: 'This file is too big to show here.' })

    const content = fs.readFileSync(file.fullPath)
    if (content.includes(0)) return res.status(415).json({ error: 'This file isn’t text, so it can’t be shown.' })
    return res.json({ filePath: file.relativePath, content: content.toString('utf8'), functions: outline(model, file.relativePath) })
  } catch (err) {
    console.error('File read failed:', err.message)
    return res.status(500).json({ error: oops(err, 'The file could not be read.') })
  }
}

// Shared by the endpoints that are about one function.
async function findFunction(req, res) {
  const { repoName, filePath, name, line } = { ...req.query, ...req.body }
  const file = resolveRepoFile(repoName, filePath)
  const model = file.ok ? await modelFor(repoName) : null
  const unit = model && findUnit(model, file.relativePath, name, Number(line) || 0)
  if (!unit) {
    res.status(404).json({ error: 'That function isn’t in this version of the repo.' })
    return null
  }
  return { model, unit, dir: resolveRepoDir(repoName), repoName }
}

// For a function, or for the whole file when the lines are outside one.
async function getConnections(req, res) {
  const { repoName, filePath, name, line } = req.query
  const file = resolveRepoFile(repoName, filePath)
  const model = file.ok ? await modelFor(repoName) : null
  if (!model?.files.has(file.relativePath)) return res.status(404).json({ error: 'This file has no code that can be linked.' })
  const unit = findUnit(model, file.relativePath, name, Number(line) || 0)
  return res.json(unit ? connections(model, unit) : fileConnections(model, file.relativePath))
}

// The parts of the repo and how they connect, before any question is asked.
async function getMap(req, res) {
  const model = await modelFor(req.query.repoName)
  if (!model) return res.status(404).json({ error: 'That repo isn’t open.' })
  return res.json(repoMap(model))
}

// What a newcomer sees first: what the repo is for, how it runs, what to ask.
async function getIntro(req, res) {
  const { repoName } = req.query
  const model = await modelFor(repoName)
  if (!model) return res.status(404).json({ error: 'That repo isn’t open.' })
  try {
    const { data } = await aiService.get(`/intro/${encodeURIComponent(repoName)}`, { timeout: 100000 })
    return res.json({ ...data, flow: data.flow.nodes.length > 1 ? { ...confirmFlow(model, data.flow, findUnit), from: 'answer' } : null })
  } catch (err) {
    return res.status(err.response?.status || 502).json({ error: err.response?.data?.detail || 'The introduction could not be written.' })
  }
}

async function getHistory(req, res) {
  const found = await findFunction(req, res)
  if (!found) return
  const { dir, unit } = found
  const [commits, reach] = await Promise.all([functionHistory(dir, unit.file, unit.startLine, unit.endLine), historyStart(dir)])
  res.json({ name: unit.name, file: unit.file, commits, since: reach.since, partial: reach.partial })
}

// A summary costs an AI call, so each one is written once per commit.
const summaries = new Map()

async function summarizeHistory(req, res) {
  const found = await findFunction(req, res)
  if (!found) return
  const { dir, unit, model, repoName } = found
  const key = `${repoName}@${model.commit}:${unit.id}`
  if (!summaries.has(key)) {
    // The promise is stored, so two requests at once still make one AI call.
    summaries.set(key, functionHistory(dir, unit.file, unit.startLine, unit.endLine)
      .then((commits) => aiService.post('/history-summary', { name: unit.name || '', file: unit.file, commits }, { timeout: 45000 }))
      .then(({ data }) => data.summary))
    if (summaries.size > 300) summaries.delete(summaries.keys().next().value)
  }
  try {
    return res.json({ summary: await summaries.get(key) })
  } catch (err) {
    summaries.delete(key)
    return res.status(err.response?.status || 502).json({ error: err.response?.data?.detail || 'No summary could be written.' })
  }
}

module.exports = {
  startAnalysis, analysisStatus, indexStatus, wake, askRepo, getFileContent, getConnections, getMap, getIntro, getHistory, summarizeHistory,
}
