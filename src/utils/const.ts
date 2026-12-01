export const HTML_SPECIAL_CHAR = /[&<>"'@]/g

/** "@" is escaped too, so a name or an error message cannot mention a user in a comment. */
export const HTML_ESCAPE = new Map([
  ['&', '&amp;'],
  ['<', '&lt;'],
  ['>', '&gt;'],
  ['"', '&quot;'],
  ["'", '&#39;'],
  ['@', '&#64;'],
])
