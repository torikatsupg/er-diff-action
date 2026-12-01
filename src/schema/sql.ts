import {
  BALANCED_DEPTH,
  IDENTIFIER_PART,
  IDENTIFIER_START,
  QUOTE_CHARS,
  SQL_CHAR,
  SQL_KEYWORD,
  SQL_TOKEN,
  WHITESPACE,
  WHITESPACE_RUN,
} from './const.ts'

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
