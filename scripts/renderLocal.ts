// Draws the diff of two local migration directories, for development:
//   node scripts/renderLocal.ts <dialect> <before-dir> <after-dir> <out-dir> [ortho|curved] [vertical|horizontal] [related|all]
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { DIRECTION, EDGE_STYLE, SCOPE } from '../src/diagram/const.ts'
import { buildDot } from '../src/diagram/dot.ts'
import { createRenderer } from '../src/diagram/render.ts'
import { selectTables } from '../src/diagram/select.ts'
import { applyRenames, diffSchemas } from '../src/diff/diff.ts'
import { findRisks } from '../src/diff/risk.ts'
import { ORDER } from '../src/git/const.ts'
import { orderFiles } from '../src/git/order.ts'
import { DIALECT } from '../src/schema/const.ts'
import { loadSchema } from '../src/schema/load.ts'
import { filterEffectiveRenames, findRenames } from '../src/schema/renames.ts'
import { createEmptySchema } from '../src/schema/schema.ts'

const [dialectArg, beforeDir, afterDir, outDir, edgeStyleArg, directionArg, scopeArg] =
  process.argv.slice(2)
const root = path.resolve(import.meta.dirname, '..')

/** The value of a const object that the argument names; an unknown name fails with the choices. */
const pickChoice = <T extends string>(
  name: string,
  choices: Record<string, T>,
  arg: string | undefined,
  fallback: T,
) => {
  const value = arg ?? fallback
  const choice = Object.values(choices).find((candidate) => candidate === value)
  if (choice === undefined) {
    throw new Error(`${name} must be one of ${Object.values(choices).join(', ')} (got "${value}").`)
  }

  return choice
}

const dialect = pickChoice('dialect', DIALECT, dialectArg, DIALECT.SQLITE)
const edgeStyle = pickChoice('edge style', EDGE_STYLE, edgeStyleArg, EDGE_STYLE.ORTHO)
const direction = pickChoice('direction', DIRECTION, directionArg, DIRECTION.VERTICAL)
const scope = pickChoice('scope', SCOPE, scopeArg, SCOPE.RELATED)
if (!beforeDir || !afterDir || !outDir) {
  throw new Error('Usage: node scripts/renderLocal.ts <dialect> <before-dir> <after-dir> <out-dir>')
}

const listSqlNames = async (dir: string) =>
  existsSync(dir) ? (await readdir(dir)).filter((name) => name.endsWith('.sql')) : []

const readMigrations = async (dir: string) =>
  Promise.all(
    orderFiles(
      (await listSqlNames(dir)).map((name) => ({ path: name })),
      ORDER.NUMERIC,
    ).map(async (file) => ({
      name: file.path,
      sql: await readFile(path.join(dir, file.path), 'utf8'),
    })),
  )

const loadDir = async (dir: string) =>
  existsSync(dir) ? loadSchema(dialect, await readMigrations(dir)) : createEmptySchema(dialect)

const original = await loadDir(beforeDir)
const after = await loadDir(afterDir)
// Renames written in files that are new or changed in the after directory.
const beforeFiles = await readMigrations(beforeDir)
const afterFiles = await readMigrations(afterDir)
const touched = afterFiles.filter(
  (file) => beforeFiles.find((old) => old.name === file.name)?.sql !== file.sql,
)
const before = applyRenames(
  original,
  filterEffectiveRenames(
    await findRenames(afterFiles, new Set(touched.map((file) => file.name)), dialect),
    original,
    after,
  ),
)
const diff = diffSchemas(before, after)
const renderer = await createRenderer({
  wasmPath: path.join(
    path.dirname(createRequire(import.meta.url).resolve('@resvg/resvg-wasm')),
    'index_bg.wasm',
  ),
  fontPaths: [
    path.join(root, 'fonts/LiberationSans-Regular.ttf'),
    path.join(root, 'fonts/LiberationSans-Bold.ttf'),
  ],
})
const dot = buildDot({
  before,
  after,
  diff,
  selected: selectTables(before, after, diff, scope),
  title: `${dialect}: ${path.basename(beforeDir)} → ${path.basename(afterDir)}`,
  edgeStyle,
  direction,
  collapse: true,
})
await mkdir(outDir, { recursive: true })
await writeFile(path.join(outDir, 'er-diff.dot'), dot)
const svg = renderer.renderSvg(dot)
console.info('size', renderer.measurePng(svg))
await writeFile(path.join(outDir, 'er-diff.png'), renderer.renderPng(svg))
for (const table of diff.tables.values()) {
  console.info(`${table.name} [${table.status}]: ${table.notes.join(' | ')}`)
}
for (const [kind, objects] of Object.entries(diff.others)) {
  for (const object of objects) {
    console.info(`other ${kind}: ${object.kind} ${object.name}`)
  }
}
for (const risk of findRisks(before, after, diff)) {
  console.info('RISK', risk.text)
}
