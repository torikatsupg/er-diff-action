import {
  BALANCED_DEPTH,
  DIALECT,
  DOLLAR_TAG,
  IDENTIFIER_PART,
  IDENTIFIER_START,
  QUOTE_CHARS,
  SQL_CHAR,
  SQL_KEYWORD,
  SQL_TOKEN,
  WHITESPACE,
  WHITESPACE_RUN,
} from './const.ts'
import type { Dialect, Statement } from './type.ts'

/**
 * Splits SQL into statements, leaving out comments and keeping string
 * literals and quoted identifiers intact. Dollar-quoted bodies (PostgreSQL
 * functions) are skipped as a whole, so a ";" inside one does not split.
 * Square brackets quote identifiers only in SQLite.
 */
export const splitStatements = (sql: string, dialect: Dialect) => [...scanStatements(sql, dialect)]

/**
 * Finds the expressions of CHECK constraints in a CREATE TABLE statement,
 * skipping string literals, quoted identifiers and comments.
 */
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

/** Turns every run of whitespace into one space and trims the ends. */
export const collapseWhitespace = (text: string) => text.replace(WHITESPACE_RUN, ' ').trim()

function* scanStatements(sql: string, dialect: Dialect): Generator<Statement> {
  let current = ''
  let start = 0
  let i = 0

  while (i < sql.length) {
    const ch = sql.charAt(i)
    const dollarTag = ch === SQL_CHAR.DOLLAR ? findDollarTag(sql, i) : undefined

    if (isCommentStart(sql, i)) {
      i = skipComment(sql, i)
      current += ' '
    } else if (QUOTE_CHARS.has(ch)) {
      const end = skipQuoted(sql, i, ch)
      current += sql.slice(i, end)
      i = end
    } else if (ch === SQL_CHAR.OPEN_BRACKET && dialect === DIALECT.SQLITE) {
      const end = skipBracketed(sql, i)
      current += sql.slice(i, end)
      i = end
    } else if (dollarTag !== undefined) {
      i = skipDollarQuoted(sql, i, dollarTag)
      current += ' '
    } else if (ch === SQL_CHAR.SEMICOLON) {
      if (current.trim()) {
        yield { text: current.trim(), start, end: i }
      }
      current = ''
      i += 1
      start = i
    } else {
      current += ch
      i += 1
    }
  }

  if (current.trim()) {
    yield { text: current.trim(), start, end: sql.length }
  }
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

/** The index after the comment that starts at `start`. */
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

/** The index after the "[name]" identifier that starts at `start`. */
const skipBracketed = (sql: string, start: number) => {
  const end = sql.indexOf(SQL_CHAR.CLOSE_BRACKET, start + 1)
  return end < 0 ? sql.length : end + 1
}

const findDollarTag = (sql: string, i: number) => DOLLAR_TAG.exec(sql.slice(i))?.[0]

/** The index after the closing tag; the whole rest when it is never closed. */
const skipDollarQuoted = (sql: string, start: number, tag: string) => {
  const end = sql.indexOf(tag, start + tag.length)
  return end < 0 ? sql.length : end + tag.length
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
