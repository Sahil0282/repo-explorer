require('dotenv').config({ quiet: true })
const express = require('express')
const cors = require('cors')
const rateLimit = require('express-rate-limit')

const repoRoutes = require('./routes/repo')
const { wake } = require('./controllers/repoController')

const app = express()
app.set('trust proxy', 1)
app.disable('x-powered-by')

// Only the site itself may call this from a browser.
const allowedOrigins = (process.env.CORS_ORIGIN || 'http://localhost:5173').split(',').map((origin) => origin.trim())
app.use(cors({
  // No origin means it isn't a browser page: curl, health checks.
  origin: (origin, callback) => callback(null, !origin || allowedOrigins.includes(origin)),
  methods: ['GET', 'POST'],
}))

app.use(express.json({ limit: '100kb' }))
app.use(rateLimit({
  windowMs: 60 * 1000,
  max: 240,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Wait a minute and try again.' },
}))

app.get('/api/health', (req, res) => res.json({ ok: true }))
app.get('/api/wake', wake)
app.use('/api/repo', repoRoutes)

// Express passes errors from async handlers here. Details stay in the log.
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err)
  if (err.type === 'entity.too.large' || err instanceof SyntaxError) return res.status(400).json({ error: 'That request could not be read.' })
  console.error(err)
  return res.status(500).json({ error: 'Something broke on the server. Try again.' })
})

if (require.main === module) {
  const port = process.env.PORT || 8000
  app.listen(port, () => console.log(`Server running on port ${port}`))
}

module.exports = app
