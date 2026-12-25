import { codeToTokens, createCssVariablesTheme } from 'shiki'

// Colours come from the --code-* variables in index.css.
const theme = createCssVariablesTheme({
  name: 'printout',
  variablePrefix: '--code-',
  variableDefaults: {},
  fontStyle: false,
})

export function plainLines(code) {
  return code.split('\n').map((text, i) => [i + 1, [[text]]])
}

// Returns lines in the shape SourceSheet prints. Languages Shiki does not
// know come back as plain text.
export async function highlightLines(code, lang = 'text') {
  try {
    const { tokens } = await codeToTokens(code, { lang, theme })
    return tokens.map((line, i) => [i + 1, line.map((t) => [t.content, t.color])])
  } catch {
    return plainLines(code)
  }
}
