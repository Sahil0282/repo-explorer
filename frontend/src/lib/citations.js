// Answers arrive with marks such as [2:14-18]: source 2, lines 14 to 18.
// This turns them into numbered notes and says which lines each one points at.

const MARK = /[ \t]*\[(\d+(?::\d+(?:\s*[-–]\s*\d+)?)?(?:\s*[,;]\s*(?:\d+:)?\d+(?:\s*[-–]\s*\d+)?)*)\](?!\()([.,;:](?=\s|$))?/g
// [src/app.js] or [src/app.js:12-14], which the model writes now and then.
const PATH_MARK = /[ \t]*\[((?:[\w@.-]+\/)+[\w.-]+\.\w+)(?::(\d+)(?:-(\d+))?)?\](?!\()([.,;:](?=\s|$))?/g
// The reader never sees numbered sources, only code.
const BACKSTAGE = /\b([Tt])he (?:provided |given |numbered )?(?:sources|snippets|context) (do|don’t|don't|doesn’t|doesn't|does|give|show|contain|cover|only|say|provide|include)s?\b/g
const VERB = { do: 'does', 'don’t': 'doesn’t', "don't": "doesn't", 'doesn’t': 'doesn’t', "doesn't": "doesn't", does: 'does', only: 'only' }
const offstage = (_, t, verb) => `${t}he code ${VERB[verb] || `${verb}s`}`
const HALF_WRITTEN = /[ \t]*\[[\d:,;\s–-]*$/
const CODE = /(```[\s\S]*?(?:```|$)|`[^`\n]*`)/

// Lines outside the source mean the model slipped. Point at all of it instead.
function locate(source, from, to) {
  if (from >= source.startLine && to <= source.endLine && from <= to) return [from, to]
  return [source.startLine, source.endLine]
}

/**
 * @returns {{ markdown: string, notes: {number, file, name, kind, startLine, endLine}[] }}
 * Each mark becomes a link to #note-N, which Answer.jsx draws as a button.
 */
export function readCitations(text = '', sources = [], { writing = false } = {}) {
  const notes = []
  const byKey = new Map()

  const note = (source, from, to) => {
    const [startLine, endLine] = locate(source, from, to)
    const key = `${source.file}:${startLine}-${endLine}`
    if (!byKey.has(key)) {
      notes.push({ number: notes.length + 1, file: source.file, name: source.name, kind: source.kind, startLine, endLine })
      byKey.set(key, notes.length)
    }
    return byKey.get(key)
  }

  const replace = (whole, inside, stop = '') => {
    const numbers = []
    let source = null
    for (const part of inside.split(/[,;]/)) {
      const [, own, from, to] = /^\s*(?:(\d+):)?(\d+)(?:\s*[-–]\s*(\d+))?\s*$/.exec(part) || []
      if (from == null) return whole
      if (own != null) source = sources[own - 1]
      else if (source == null) {
        // A bare [2] means all of source 2.
        const all = sources[from - 1]
        if (!all) return whole
        numbers.push(note(all, all.startLine, all.endLine))
        continue
      }
      if (!source) return whole
      numbers.push(note(source, Number(from), Number(to || from)))
    }
    // As in print, the mark goes after the full stop. It also stops the full
    // stop from ending up alone on the next line.
    return stop + [...new Set(numbers)].map((n) => `[${n}](#note-${n})`).join('')
  }

  const replacePath = (whole, path, from, to, stop = '') => {
    const inFile = sources.filter((s) => s.file === path)
    const source = inFile.find((s) => !from || (Number(from) >= s.startLine && Number(from) <= s.endLine)) || inFile[0]
    if (!source) return stop // points at nothing the reader could open
    const n = from ? note(source, Number(from), Number(to || from)) : note(source, source.startLine, source.endLine)
    return `${stop}[${n}](#note-${n})`
  }

  // A heading at the very end leads nowhere: either its text is still coming, or
  // the model started a section and stopped.
  const visible = (writing ? text.replace(HALF_WRITTEN, '') : text).replace(/(^|\n)\s*#{1,6}[^\n]*\s*$/, '')
  const markdown = visible.split(CODE).map((part, i) => (i % 2 ? part : part.replace(BACKSTAGE, offstage).replace(PATH_MARK, replacePath).replace(MARK, replace))).join('')
  return { markdown, notes }
}
