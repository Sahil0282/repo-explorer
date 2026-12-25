// Small line-based helpers shared by every language.

const COMMENT = /^\s*(\/\/|\/\*|\*|#(?!\[|include|define|if|endif|pragma)|--|"""|''')/

// The comment block directly above a line, without its comment marks.
function leadingDoc(lines, startLine) {
  let i = startLine - 2
  const block = []
  while (i >= 0 && block.length < 40 && COMMENT.test(lines[i])) block.unshift(lines[i--])
  return cleanComment(block.join('\n'))
}

function cleanComment(text) {
  return text
    .split('\n')
    .map((line) => line.replace(/^\s*(\/\*+|\*+\/|\*|\/\/+!?|#+|--|"""|''')\s?/, '').replace(/\s*\*\/\s*$/, '').trimEnd())
    .filter((line) => line.trim() && !/^\s*(eslint|prettier|istanbul|@ts-|noqa|pylint|c8 )/.test(line))
    .join('\n')
    .trim()
    .slice(0, 1500)
}

const sliceLines = (lines, start, end) => lines.slice(start - 1, end).join('\n')

// Minified or generated code: huge, or a few enormous lines.
function looksGenerated(code) {
  if (code.length > 400_000) return true
  const lines = code.split('\n')
  return code.length > 5000 && code.length / lines.length > 250
}

module.exports = { leadingDoc, cleanComment, sliceLines, looksGenerated }
