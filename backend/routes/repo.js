const express = require('express')
const rateLimit = require('express-rate-limit')
const repo = require('../controllers/repoController')

const router = express.Router()

const limit = (minutes, max, error) =>
  rateLimit({ windowMs: minutes * 60 * 1000, max, standardHeaders: true, legacyHeaders: false, message: { error } })

// The expensive work is one job per repo, so this mostly stops one visitor
// from queueing dozens of repos.
const reading = limit(15, 20, 'You have opened a lot of repos. Wait a few minutes and try again.')
// Everything that costs an AI call.
const asking = limit(1, 15, 'That’s a lot of questions at once. Wait a minute and ask again.')
const summarising = limit(1, 15, 'That’s a lot of summaries at once. Wait a minute and try again.')

router.post('/analyze', reading, repo.startAnalysis)
router.get('/analyze/status/:jobId', repo.analysisStatus)
router.get('/index-status', repo.indexStatus)
router.post('/ask', asking, repo.askRepo)
router.get('/file', repo.getFileContent)
router.get('/connections', repo.getConnections)
router.get('/map', repo.getMap)
router.get('/intro', asking, repo.getIntro)
router.get('/history', repo.getHistory)
router.post('/history/summary', summarising, repo.summarizeHistory)

module.exports = router
