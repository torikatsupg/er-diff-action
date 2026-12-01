import { HTML_ESCAPE, HTML_SPECIAL_CHAR } from './const.ts'

export const escapeHtml = (text: string) =>
  text.replace(HTML_SPECIAL_CHAR, (char) => HTML_ESCAPE.get(char) ?? char)
