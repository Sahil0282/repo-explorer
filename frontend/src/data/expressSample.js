// Real RepoExplorer output for expressjs/express, recorded on 25 December 2026
// and shortened. The history entry comes from commit 18e5985 in that repo.

export const samples = [
  {
    id: 'listen',
    question: 'How does app.listen start the server?',
    answer: [
      '`app.listen()` starts by calling `http.createServer(this)`, passing the Express application instance as the request listener handler.',
      'It checks whether a callback was provided as the final argument and wraps it with `once()`. Then it hands over to Node’s own `server.listen` to start accepting traffic.',
    ],
    cite: { name: 'app.listen', startLine: 598, endLine: 606 },
  },
  {
    id: 'mount',
    question: 'What happens when I mount a sub-app with app.use?',
    answer: [
      '`app.use()` checks whether the argument is a sub-application: an Express app with `.handle` and `.set` methods.',
      'If it is, `app.use()` sets `fn.mountpath` and `fn.parent`, wraps the sub-app in a middleware function, and emits a `mount` event on it.',
    ],
    cite: { name: 'app.use', startLine: 190, endLine: 244 },
  },
  {
    id: 'routing',
    question: 'How does routing work?',
    answer: [
      '`app.init()` sets the default configuration and defines a getter for `router` on the application.',
      'The router is only created the first time that property is read, with the `case sensitive routing` and `strict routing` settings applied.',
    ],
    cite: { name: 'app.init', startLine: 59, endLine: 83 },
  },
]

// The flow drawn for "What happens when a visitor opens a page built with Express?"
export const flowSample = [
  { title: 'Receive the request', detail: 'The server catches incoming requests through the main application function.', where: 'express.js, line 37' },
  { title: 'Configure headers and prototypes', detail: 'The app sets request and response prototypes and headers via `app.handle`.', where: 'application.js, line 160' },
  { title: 'Dispatch to router', detail: 'The request enters `this.router.handle` to match paths and execute middleware.', where: 'application.js, line 177' },
  { title: 'Render the view', detail: 'The app looks up the view, compiles settings, and renders it through `app.render`.', where: 'application.js, line 550' },
  { title: 'Send the page', detail: 'The rendered string is sent back as the response to the visitor.', where: 'response.js, line 916' },
]

// From the call map RepoExplorer reads out of Express's code, at 43fca52.
export const usesSample = {
  name: 'res.send',
  usedBy: ['res.json', 'res.jsonp', 'res.sendStatus'],
  uses: ['res.status', 'res.json', 'res.type', 'res.get', 'setCharset'],
  tests: 32,
}

export const historySample = {
  name: 'res.send',
  file: 'lib/response.js',
  commit: '18e5985',
  date: '16 June 2026',
  // [unchanged, added, unchanged]
  before: ['if (chunk !== undefined', '', ') {'],
  after: ['if (chunk !== undefined ', "&& !this.get('Transfer-Encoding')", ') {'],
  summary:
    'The function was updated to prevent protocol violations by ensuring that the Content-Length header is only added if a Transfer-Encoding header is not already present.',
}
