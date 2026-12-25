const fs = require('fs')
const path = require('path')

const IGNORE = new Set([
  'node_modules', '.git', '.next', '.nuxt', '.svelte-kit', '.turbo', '.cache', '.vscode', '.idea',
  'dist', 'build', 'out', 'coverage', 'vendor', 'target',
  '__pycache__', '.venv', 'venv', '.mypy_cache', '.pytest_cache', '.gradle', 'Pods', '.DS_Store',
])

function buildFileTree(dirPath, relativePath = '') {
  const result = []
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    // A symlink could point anywhere on the server, so it is never followed.
    if (IGNORE.has(entry.name) || entry.isSymbolicLink()) continue

    const relPath = relativePath ? `${relativePath}/${entry.name}` : entry.name
    if (entry.isDirectory()) {
      const children = buildFileTree(path.join(dirPath, entry.name), relPath)
      if (children.length) result.push({ type: 'folder', name: entry.name, path: relPath, children })
    } else if (entry.isFile()) {
      result.push({ type: 'file', name: entry.name, path: relPath })
    }
  }
  return result
}

function listFiles(tree) {
  return tree.flatMap((node) => (node.type === 'file' ? [node.path] : listFiles(node.children)))
}

const countFiles = (tree) => listFiles(tree).length

module.exports = { buildFileTree, listFiles, countFiles }
