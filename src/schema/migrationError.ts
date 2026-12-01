/** A migration file could not be applied; the comment shows the file and the error. */
export class MigrationError extends Error {
  readonly file: string
  readonly detail: string

  constructor(file: string, detail: string) {
    super(`Failed to apply migration ${file}: ${detail}`)
    this.name = 'MigrationError'
    this.file = file
    this.detail = detail
  }
}
