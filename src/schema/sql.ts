import {
  BALANCED_DEPTH,
  COLLATE_KEYWORD,
  DIGIT,
  IDENTIFIER_PART,
  IDENTIFIER_START,
  NOT_COLUMN_AFTER,
  NOT_COLUMN_BEFORE,
  QUOTE_CHARS,
  SQL_CHAR,
  SQL_KEYWORD,
  SQL_PIECE,
  SQL_TOKEN,
  WHITESPACE,
  WHITESPACE_RUN,
} from './const.ts'
import type { NameRules, Rename, SqlPiece } from './type.ts'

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

/**
 * SQL text a database wrote (an index definition) with the column `rename.from`
 * renamed. A name that calls a function, qualifies another name, follows "." or
 * "::" or names a collation is not that column and stays.
 */
export const renameColumnInSql = (sql: string, rename: Rename, names: NameRules, plain: RegExp) => {
  const pieces = [...scanPieces(sql)]

  return pieces
    .map((piece, i) =>
      isColumnName(pieces, i, rename.from, names) ? quoteIdentifier(rename.to, plain) : piece.text,
    )
    .join('')
}

/** A name as the dialect writes it: as it is when it matches `plain`, else double-quoted. */
export const quoteIdentifier = (name: string, plain: RegExp) =>
  plain.test(name)
    ? name
    : `${SQL_CHAR.DOUBLE_QUOTE}${name.replaceAll(SQL_CHAR.DOUBLE_QUOTE, '""')}${SQL_CHAR.DOUBLE_QUOTE}`

/** The items of a comma-separated list, split only at the commas outside parentheses and quotes. */
export const splitList = (sql: string) => {
  const commas = [...scanListCommas(sql)]
  const starts = [0, ...commas.map((comma) => comma + 1)]

  return starts.map((start, i) => sql.slice(start, commas[i] ?? sql.length).trim())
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

function* scanPieces(sql: string) {
  let i = 0

  while (i < sql.length) {
    const piece = readPiece(sql, i)
    yield piece
    i += piece.text.length
  }
}

const readPiece = (sql: string, start: number): SqlPiece => {
  const ch = sql.charAt(start)
  const toPiece = (kind: SqlPiece['kind'], end: number, name = '') => ({
    kind,
    text: sql.slice(start, end),
    name,
  })

  if (ch === SQL_CHAR.SINGLE_QUOTE || isCommentStart(sql, start)) {
    return toPiece(
      SQL_PIECE.OTHER,
      ch === SQL_CHAR.SINGLE_QUOTE ? skipQuoted(sql, start, ch) : skipComment(sql, start),
    )
  }
  if (QUOTE_CHARS.has(ch) || ch === SQL_CHAR.OPEN_BRACKET) {
    const end =
      ch === SQL_CHAR.OPEN_BRACKET ? skipBracketed(sql, start) : skipQuoted(sql, start, ch)
    const inner = sql.slice(start + 1, end - 1)

    return toPiece(
      SQL_PIECE.QUOTED,
      end,
      ch === SQL_CHAR.OPEN_BRACKET ? inner : inner.replaceAll(ch + ch, ch),
    )
  }
  if (WHITESPACE.test(ch)) {
    return toPiece(SQL_PIECE.SPACE, skipWhitespace(sql, start))
  }
  if (IDENTIFIER_START.test(ch)) {
    const end = skipWord(sql, start)

    return toPiece(SQL_PIECE.WORD, end, sql.slice(start, end))
  }

  // A number is one piece, so the "e5" of 1e5 is not taken for a name.
  return toPiece(SQL_PIECE.OTHER, DIGIT.test(ch) ? skipWord(sql, start) : start + 1)
}

const isColumnName = (pieces: readonly SqlPiece[], i: number, column: string, names: NameRules) => {
  const piece = pieces[i]
  if (!piece || !isName(piece) || !names.isSame(piece.name, column)) {
    return false
  }

  const before = pieces.slice(0, i).findLast(isSolid)
  const after = pieces.slice(i + 1).find(isSolid)
  const isCollation =
    before?.kind === SQL_PIECE.WORD && before.text.toUpperCase() === COLLATE_KEYWORD

  return (
    !NOT_COLUMN_BEFORE.has(before?.text ?? '') &&
    !NOT_COLUMN_AFTER.has(after?.text ?? '') &&
    !isCollation
  )
}

const isName = (piece: SqlPiece) => piece.kind === SQL_PIECE.WORD || piece.kind === SQL_PIECE.QUOTED

const isSolid = (piece: SqlPiece) => piece.kind !== SQL_PIECE.SPACE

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
