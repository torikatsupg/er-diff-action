// Draws the diff of two local migration directories, for development:
//   pnpm run render-local [--dialect sqlite|postgres] [--scope related|all] <before-dir> <after-dir> <out-dir>
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { DIAGRAM, SCOPE } from '../src/diagram/const.ts'
import { renderDiagram } from '../src/diagram/diagram.ts'
import { buildDot } from '../src/diagram/dot.ts'
import { selectTables } from '../src/diagram/select.ts'
import { compareMigrations } from '../src/diff/compare.ts'
import { COMPARISON } from '../src/diff/const.ts'
import { orderFiles } from '../src/git/order.ts'
import { pickChoice } from '../src/github/inputs.ts'
import { DIALECT } from '../src/schema/const.ts'

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    dialect: { type: 'string', default: DIALECT.SQLITE },
    scope: { type: 'string', default: SCOPE.RELATED },
  },
})
const [beforeDir, afterDir, outDir] = positionals
if (!beforeDir || !afterDir || !outDir) {
  throw new Error(
    'Usage: pnpm run render-local [--dialect <dialect>] [--scope <scope>] <before-dir> <after-dir> <out-dir>',
  )
}

const dialect = pickChoice('dialect', DIALECT, values.dialect)
const scope = pickChoice('scope', SCOPE, values.scope)
const root = path.resolve(import.meta.dirname, '..')

const listSqlNames = async (dir: string) =>
  existsSync(dir) ? (await readdir(dir)).filter((name) => name.endsWith('.sql')) : []

const readMigrations = async (dir: string) =>
  Promise.all(
    orderFiles((await listSqlNames(dir)).map((name) => ({ path: name }))).map(async (file) => ({
      name: file.path,
      sql: await readFile(path.join(dir, file.path), 'utf8'),
    })),
  )

const comparison = await compareMigrations(
  {
    base: await readMigrations(beforeDir),
    head: await readMigrations(afterDir),
  },
  dialect,
)
if (comparison.kind === COMPARISON.FAILED) {
  throw comparison.error
}

const { before, after, diff, risks } = comparison
// Unlike the action, draw even with no table to show or more tables than max-tables.
const dot = buildDot({
  before,
  after,
  diff,
  selected: selectTables(before, after, diff, scope),
  title: `${dialect}: ${path.basename(beforeDir)} → ${path.basename(afterDir)}`,
  collapse: true,
})
await mkdir(outDir, { recursive: true })
await writeFile(path.join(outDir, 'er-diff.dot'), dot)
const pngPath = path.join(outDir, 'er-diff.png')
const rendered = await renderDiagram(
  {
    kind: DIAGRAM.PLANNED,
    dot,
  },
  {
    wasmPath: path.join(
      path.dirname(createRequire(import.meta.url).resolve('@resvg/resvg-wasm')),
      'index_bg.wasm',
    ),
    fontPaths: [
      path.join(root, 'fonts/LiberationSans-Regular.ttf'),
      path.join(root, 'fonts/LiberationSans-Bold.ttf'),
    ],
  },
)
if (rendered.kind === DIAGRAM.OMITTED) {
  // An earlier run's PNG would look like this run's result.
  await rm(pngPath, { force: true })
  console.info(`No PNG: ${rendered.reason}`)
} else {
  console.info('size', {
    width: rendered.width,
    height: rendered.height,
  })
  await writeFile(pngPath, rendered.png)
}

for (const table of diff.tables.values()) {
  console.info(`${table.name} [${table.status}]: ${table.notes.join(' | ')}`)
}

for (const [kind, objects] of Object.entries(diff.others)) {
  for (const object of objects) {
    console.info(`other ${kind}: ${object.kind} ${object.name}`)
  }
}

for (const risk of risks) {
  console.info('RISK', `${risk.kind}: ${risk.object}`)
}
