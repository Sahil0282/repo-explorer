// Progress of the repos being read right now. Kept in memory: a restart ends
// the work too, and the page then offers to start again.

const crypto = require('crypto')

const KEEP_FINISHED_MS = 10 * 60 * 1000
const jobs = new Map()

function createJob(repoName) {
  const job = {
    id: crypto.randomUUID(), repoName,
    status: 'running', // running | done | failed
    step: 'clone', message: '', progress: null,
    result: null, error: null, finishedAt: null,
    listeners: new Set(),
  }
  jobs.set(job.id, job)
  return job
}

const publicView = ({ id, repoName, status, step, message, progress, error, result }) =>
  ({ id, repoName, status, step, message, progress, error, result })

function emit(job, patch) {
  Object.assign(job, patch)
  const line = `data: ${JSON.stringify(publicView(job))}\n\n`
  for (const res of job.listeners) res.write(line)
}

function finish(job, patch) {
  emit(job, { ...patch, finishedAt: Date.now() })
  for (const res of job.listeners) res.end()
  job.listeners.clear()
}

const findRunningJobForRepo = (repoName) =>
  [...jobs.values()].find((job) => job.repoName === repoName && job.status === 'running') || null

setInterval(() => {
  for (const [id, job] of jobs) if (job.finishedAt && Date.now() - job.finishedAt > KEEP_FINISHED_MS) jobs.delete(id)
}, 60 * 1000).unref()

module.exports = { jobs, createJob, emit, finish, publicView, findRunningJobForRepo }
