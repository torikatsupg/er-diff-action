import {
  BALANCED_DEPTH,
  EXPRESSION_KEYWORDS,
  IDENTIFIER_PART,
  IDENTIFIER_START,
  NAME_CLOSE_QUOTE,
  NAME_NEIGHBOR,
  NAME_QUOTES,
  PLAIN_NAME,
  QUOTE_CHARS,
  SQL_CHAR,
  SQL_KEYWORD,
  SQL_TOKEN,
  WHITESPACE,
  WHITESPACE_RUN,
} from './const.ts'
import type { Dialect } from './type.ts'

export const findChecks = (sql: string) => [...scanChecks(sql)]

/** The index of the ")" that closes the "(" at `open`, or the text length when it never closes. */
export const matchParen = (sql: string, open: number) => {
  let depth = 0
  let i = open

  while (i < sql.length) {
    const ch = sql.charAt(i)

    if (QUOTE_CHARS.has(ch)) {
      i = skipQuoted(sql, i, ch)
      continue
    }
    if (ch === SQL_CHAR.OPEN_PAREN) {
      depth += 1
    }
    if (ch === SQL_CHAR.CLOSE_PAREN) {
      depth -= 1
      if (depth === BALANCED_DEPTH) {
        return i
      }
    }
    i += 1
  }

  return sql.length
}

export const collapseWhitespace = (text: string) => text.replace(WHITESPACE_RUN, ' ').trim()

/** The items of a comma-separated list, split only at the commas outside parentheses and quotes. */
export const splitList = (sql: string) => {
  const commas = [...scanListCommas(sql)]
  const starts = [0, ...commas.map((comma) => comma + 1)]

  return starts.map((start, i) => sql.slice(start, commas[i] ?? sql.length).trim())
}

/**
 * Whether the last name of a statement is quoted ("b", `b`, [b] or 'b'). Spaces,
 * comments and ";" after it do not count.
 */
export const isLastNameQuoted = (sql: string) => {
  let i = 0
  let isQuoted = false

  while (i < sql.length) {
    const ch = sql.charAt(i)

    if (QUOTE_CHARS.has(ch)) {
      // SQLite takes a string in place of a name too, and writes it quoted.
      isQuoted = true
      i = skipQuoted(sql, i, ch)
    } else if (ch === SQL_CHAR.OPEN_BRACKET) {
      isQuoted = true
      i = skipBracketed(sql, i)
    } else if (isCommentStart(sql, i)) {
      i = skipComment(sql, i)
    } else if (WHITESPACE.test(ch) || ch === SQL_CHAR.SEMICOLON) {
      i += 1
    } else {
      isQuoted = false
      i = IDENTIFIER_START.test(ch) ? skipWord(sql, i) : i + 1
    }
  }

  return isQuoted
}

/**
 * SQL text for display, with the quotes taken off the names that read the same
 * without them: a name of identifier characters only, not spelled like a value
 * or an operator (EXPRESSION_KEYWORDS), and not touching the text next to it.
 * Any other name keeps its quotes, and string literals and comments stay as
 * written.
 */
export const unquoteNames = (sql: string, dialect: Dialect) =>
  [...scanDisplayParts(sql, NAME_QUOTES[dialect])].join('')

function* scanChecks(sql: string) {
  let i = 0

  while (i < sql.length) {
    const ch = sql.charAt(i)

    if (QUOTE_CHARS.has(ch)) {
      i = skipQuoted(sql, i, ch)
    } else if (ch === SQL_CHAR.OPEN_BRACKET) {
      i = skipBracketed(sql, i)
    } else if (isCommentStart(sql, i)) {
      i = skipComment(sql, i)
    } else if (IDENTIFIER_START.test(ch)) {
      const wordEnd = skipWord(sql, i)
      const word = sql.slice(i, wordEnd)
      const open = skipWhitespace(sql, wordEnd)

      if (word.toUpperCase() === SQL_KEYWORD.CHECK && sql.charAt(open) === SQL_CHAR.OPEN_PAREN) {
        const close = matchParen(sql, open)
        yield collapseWhitespace(sql.slice(open + 1, close))
        i = close + 1
      } else {
        i = wordEnd
      }
    } else {
      i += 1
    }
  }
}

const isCommentStart = (sql: string, i: number) =>
  sql.startsWith(SQL_TOKEN.LINE_COMMENT, i) || sql.startsWith(SQL_TOKEN.BLOCK_COMMENT_START, i)

const skipComment = (sql: string, start: number) => {
  if (sql.startsWith(SQL_TOKEN.LINE_COMMENT, start)) {
    const end = sql.indexOf('\n', start)
    return end < 0 ? sql.length : end + 1
  }
  const end = sql.indexOf(SQL_TOKEN.BLOCK_COMMENT_END, start + SQL_TOKEN.BLOCK_COMMENT_START.length)
  return end < 0 ? sql.length : end + SQL_TOKEN.BLOCK_COMMENT_END.length
}

/** The index after the string or quoted identifier that starts at `start`; "" and '' are escapes. */
const skipQuoted = (sql: string, start: number, quote: string) => {
  let i = start + 1

  while (i < sql.length) {
    if (sql.charAt(i) !== quote) {
      i += 1
    } else if (sql.charAt(i + 1) === quote) {
      i += 2
    } else {
      return i + 1
    }
  }

  return sql.length
}

const skipBracketed = (sql: string, start: number) => {
  const end = sql.indexOf(SQL_CHAR.CLOSE_BRACKET, start + 1)
  return end < 0 ? sql.length : end + 1
}

const skipWord = (sql: string, start: number) => {
  let i = start

  while (i < sql.length && IDENTIFIER_PART.test(sql.charAt(i))) {
    i += 1
  }

  return i
}

const skipWhitespace = (sql: string, start: number) => {
  let i = start

  while (i < sql.length && WHITESPACE.test(sql.charAt(i))) {
    i += 1
  }

  return i
}

function* scanListCommas(sql: string) {
  let i = 0

  while (i < sql.length) {
    const ch = sql.charAt(i)

    if (QUOTE_CHARS.has(ch)) {
      i = skipQuoted(sql, i, ch)
    } else if (ch === SQL_CHAR.OPEN_BRACKET) {
      i = skipBracketed(sql, i)
    } else if (ch === SQL_CHAR.OPEN_PAREN) {
      i = matchParen(sql, i) + 1
    } else {
      if (ch === SQL_CHAR.COMMA) {
        yield i
      }

      i += 1
    }
  }
}

function* scanDisplayParts(sql: string, quotes: ReadonlySet<string>) {
  let i = 0

  while (i < sql.length) {
    const ch = sql.charAt(i)
    const end = findVerbatimEnd(sql, i, quotes)

    if (end !== undefined) {
      yield sql.slice(i, end)
      i = end
    } else if (quotes.has(ch)) {
      const close = ch === SQL_CHAR.OPEN_BRACKET ? skipBracketed(sql, i) : skipQuoted(sql, i, ch)
      yield unquoteName(sql, i, close)
      i = close
    } else {
      yield ch
      i += 1
    }
  }
}

/** The end of a string literal, a comment, or a quote character this dialect does not quote names with. */
const findVerbatimEnd = (sql: string, i: number, quotes: ReadonlySet<string>) => {
  const ch = sql.charAt(i)
  if (isCommentStart(sql, i)) {
    return skipComment(sql, i)
  }

  return QUOTE_CHARS.has(ch) && !quotes.has(ch) ? skipQuoted(sql, i, ch) : undefined
}

const unquoteName = (sql: string, start: number, end: number) => {
  const quoted = sql.slice(start, end)
  const name = quoted.slice(1, -1)
  const isClosed =
    quoted.length > 1 && quoted.endsWith(NAME_CLOSE_QUOTE.get(quoted.charAt(0)) ?? '')
  const isAlone = !NAME_NEIGHBOR.test(sql.charAt(start - 1)) && !NAME_NEIGHBOR.test(sql.charAt(end))

  return isClosed &&
    isAlone &&
    PLAIN_NAME.test(name) &&
    !EXPRESSION_KEYWORDS.has(name.toUpperCase())
    ? name
    : quoted
}
