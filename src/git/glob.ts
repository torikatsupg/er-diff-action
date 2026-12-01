import {
  BACKSLASH,
  GLOB_CHAR,
  LEADING_DOT_SLASH,
  LEADING_SLASH,
  NEGATED_CLASS,
  REGEXP_SPECIAL_CHAR,
} from './const.ts'
import type { GlobToken } from './type.ts'

/**
 * Turns a glob pattern into a regular expression matched against paths
 * relative to the repository root. Supports `*`, `**`, `?`, `[...]` and `{a,b}`.
 */
export const globToRegExp = (pattern: string) => {
  const normalized = pattern
    .trim()
    .replace(BACKSLASH, '/')
    .replace(LEADING_DOT_SLASH, '')
    .replace(LEADING_SLASH, '')
  let source = ''
  let position = 0
  let braces = 0
  while (position < normalized.length) {
    const token = readToken(normalized, position, braces)
    source += token.source
    position += token.width
    braces = token.braces
  }
  if (braces > 0) {
    throw new Error(`Unbalanced "{" in pattern: ${pattern}`)
  }

  return new RegExp(`^${source}$`)
}

const readToken = (pattern: string, position: number, braces: number): GlobToken => {
  const char = pattern.charAt(position)
  if (char === GLOB_CHAR.STAR) {
    return readStar(pattern, position, braces)
  }
  if (char === GLOB_CHAR.QUESTION) {
    return {
      source: '[^/]',
      width: 1,
      braces,
    }
  }
  if (char === GLOB_CHAR.OPEN_BRACKET) {
    return readCharacterClass(pattern, position, braces)
  }
  if (char === GLOB_CHAR.OPEN_BRACE) {
    return {
      source: '(?:',
      width: 1,
      braces: braces + 1,
    }
  }
  if (char === GLOB_CHAR.CLOSE_BRACE && braces > 0) {
    return {
      source: ')',
      width: 1,
      braces: braces - 1,
    }
  }
  if (char === GLOB_CHAR.COMMA && braces > 0) {
    return {
      source: '|',
      width: 1,
      braces,
    }
  }

  return {
    source: char.replace(REGEXP_SPECIAL_CHAR, '\\$&'),
    width: 1,
    braces,
  }
}

const readStar = (pattern: string, position: number, braces: number): GlobToken => {
  if (pattern.charAt(position + 1) !== GLOB_CHAR.STAR) {
    return {
      source: '[^/]*',
      width: 1,
      braces,
    }
  }
  // "**/" also matches no directory at all, so "db/**/*.sql" finds "db/a.sql".
  const hasSlash = pattern.charAt(position + 2) === GLOB_CHAR.SLASH

  return {
    source: hasSlash ? '(?:.*/)?' : '.*',
    width: hasSlash ? 3 : 2,
    braces,
  }
}

const readCharacterClass = (pattern: string, position: number, braces: number): GlobToken => {
  const end = pattern.indexOf(GLOB_CHAR.CLOSE_BRACKET, position + 1)
  if (end < 0) {
    return {
      source: '\\[',
      width: 1,
      braces,
    }
  }
  const body = pattern
    .slice(position + 1, end)
    .replace(NEGATED_CLASS, '^')
    .replace(BACKSLASH, '\\\\')

  return {
    source: `[${body}]`,
    width: end + 1 - position,
    braces,
  }
}
