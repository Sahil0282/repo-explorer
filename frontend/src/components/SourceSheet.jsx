// Code printed on striped paper, with cited lines marked in pen.
//
// `lines` is [[lineNumber, tokens], ...] and each token is [text, style?].
// `style` is either a short token kind ("k", "s", ...) or a CSS colour.
// A jump in line numbers prints a gap row, so excerpts stay honest.

function Token({ text, style }) {
  if (!style) return text
  return style.length === 1
    ? <span className={`tok-${style}`}>{text}</span>
    : <span style={{ color: style }}>{text}</span>
}

// Split off the indentation so the pen starts at the first character.
function splitIndent(tokens) {
  const rest = [...tokens]
  let indent = ''
  while (rest.length) {
    const [text, style] = rest[0]
    const trimmed = text.trimStart()
    indent += text.slice(0, text.length - trimmed.length)
    if (trimmed) {
      rest[0] = [trimmed, style]
      break
    }
    rest.shift()
  }
  return [indent, rest]
}

function Line({ n, tokens, stroke, picked }) {
  const on = stroke != null
  const [indent, rest] = splitIndent(tokens)
  return (
    <div
      data-line={n}
      className={`sheet-line ${(n - 1) % 6 >= 3 ? 'bar' : ''} ${on ? 'marked' : ''} ${picked ? 'picked' : ''}`}
      style={on ? { '--stroke': stroke } : undefined}
    >
      <span className="sheet-no">{n}</span>
      <span className="sheet-code">
        {indent}
        {rest.length > 0 && (
          <span className="pen">
            {rest.map(([text, style], i) => <Token key={i} text={text} style={style} />)}
          </span>
        )}
      </span>
    </div>
  )
}

// `marked` lines are cited by an answer and get the pen. `picked` lines were
// chosen by the reader and only get a bar beside them.
export default function SourceSheet({ lines, marked, picked }) {
  return (
    <div className="sheet-lines">
      {lines.map(([n, tokens], i) => {
        const previous = i > 0 ? lines[i - 1][0] : n - 1
        const within = (range) => Boolean(range) && n >= range.startLine && n <= range.endLine
        const on = within(marked)
        return (
          <div key={n}>
            {n > previous + 1 && (
              <p className="sheet-gap">Lines {previous + 1}–{n - 1} left out</p>
            )}
            <Line n={n} tokens={tokens} stroke={on ? Math.min(n - marked.startLine, 24) : null} picked={within(picked)} />
          </div>
        )
      })}
    </div>
  )
}
