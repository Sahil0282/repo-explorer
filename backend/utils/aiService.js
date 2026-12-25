const axios = require('axios')

// In production set AI_SERVICE_URL, and set the same AI_SERVICE_TOKEN on both
// services so nobody else can use the AI service directly.
const aiService = axios.create({
  baseURL: process.env.AI_SERVICE_URL || 'http://127.0.0.1:8001',
  headers: process.env.AI_SERVICE_TOKEN ? { 'X-Service-Token': process.env.AI_SERVICE_TOKEN } : {},
  // Source code can be larger than axios's default body limit.
  maxBodyLength: 64 * 1024 * 1024,
})

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function isAwake(timeout = 10000) {
  try {
    await aiService.get('/health', { timeout })
    return true
  } catch {
    return false
  }
}

// Free hosting puts the service to sleep, and waking it takes about a minute.
async function waitUntilAwake(onWaiting = () => {}, limitMs = 4 * 60 * 1000) {
  if (await isAwake()) return true
  onWaiting()
  const deadline = Date.now() + limitMs
  while (Date.now() < deadline) {
    await wait(4000)
    if (await isAwake()) return true
  }
  return false
}

module.exports = { aiService, isAwake, waitUntilAwake, wait }
