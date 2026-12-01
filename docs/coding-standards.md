# Coding Standards

**Applies to** — TypeScript in `src/` and `scripts/`, and its tests.

## 1. How to read this document

**Informational** — This is the `docs/coding-standards.md` of torioki-yoyaku, cut down to the size of this Action. The classification of rules (Measured, Decision, Direction, Open, Informational) and the notation follow §1.1 of torioki-yoyaku. A review may only raise Measured and Decision rules.

## 2. Language and types

**Applies to** — `src/` and `scripts/`.

### 2.1 Writing types

**Decision** — Write types with `type` and do not use `interface`. Biome's `style/useConsistentTypeDefinitions` checks this.

**Decision** — Let types be inferred. Do not annotate a return type when inference gives the same type. To fit a value to a type, use `satisfies` instead of annotating the left-hand side. The GritQL plugin `tooling/biome/no-annotated-literal.grit` fails annotations on literals (`const x: T = { ... }`).

**Decision** — Do not build an array by starting empty and calling `push`. Write it with `map`, `flatMap`, or `filter`.

**Decision** — Do not omit braces even for a single statement (Biome's `style/useBlockStatements`). Do not write the `void` operator (`complexity/noVoid`).

### 2.2 Selectable values and comparisons

**Decision** — Define selectable values (kinds of status, databases, ways of drawing lines, and so on) as `as const` objects. Derive the type with `ValueOf<typeof X>` from `src/utils/types.ts`, and do not write `'a' | 'b'`.

**Decision** — Do not write string, number, or boolean literals directly on the right of a comparison or in a `case`. Write a constant (`td.status === STATUS.REMOVED`). Tests are excluded. `tooling/biome/no-literal-comparison.grit` checks this.

**Decision** — These are exceptions: `typeof x === 'string'`, comparisons with `null` and `undefined`, and comparisons of a length with `0` (`xs.length === 0`). Do not read a length as a boolean (Biome's `useExplicitLengthCheck`).

### 2.3 Identity and constant functions

**Decision** — Do not write a function that only returns its argument (`x => x`). Use `identity` from `src/utils/function.ts`. Do not write an arrow function with no parameters that only returns a literal, `null`, a negative number, or an UPPER_CASE constant (`() => true`, `() => null`, `() => -1`, `() => CONSTANT`). Use `always(value)` from the same file.

**Decision** — `tooling/biome/no-identity-arrow.grit` and `tooling/biome/no-constant-arrow.grit` check this in `src/` and `scripts/`, tests included. Only `src/utils/function.ts`, which defines the helpers, is excluded.

## 3. Modules

**Applies to** — `src/` and `scripts/`.

### 3.1 One concern per module

**Decision** — Give each file one concern. Split the code into a directory per concern (`src/schema`, `src/diff`, and so on). `.dependency-cruiser.cjs` fails the build when the dependency directions are broken.

**Decision** — Put a module's top-level consts (except those holding a function) in `const.ts` in the same directory, and its types in `type.ts`. A top-level const is allowed in another file only when it is used by several functions, is costly to build (a regular expression, for example), or is exported.

**Decision** — Order a file as: imports, exported functions, then the helper functions they use. Order the helpers by where they first appear when reading from the exported functions.

### 3.2 Exports and helpers

**Decision** — Export only what other modules use. Do not export something only to call it from a test. Test through the public function. knip's `--production` reports exports that only tests use.

**Decision** — Extract a helper only when it has three or more call sites, or when it holds a decision that is worth testing alone. A function that needs `And` in its name has two responsibilities, so split it.

**Decision** — Do not create an object that has a single method. Write a function and pass dependencies as arguments. Error classes (subclasses of `Error`) are an exception.

### 3.3 Imports

**Decision** — Do not create barrels (files that re-export everything). Biome's `performance/noBarrelFile` and `noReExportAll` check this. Import with relative paths that include the `.ts` extension. Use `import type` when only a type is needed.

## 4. Names

**Applies to** — `src/`, `scripts/`, and tests.

**Decision** — Write functions as `export const name = (...) => ...` and start the name with a verb (`buildDot`, `findRisks`, `listFiles`). Do not end a name with `For` or `Of`. A pure conversion that only changes the shape of a value (`toX`) is fine.

**Decision** — Start boolean values and functions that return a boolean with `is`, `has`, `should`, `can`, `was`, `will`, or `needs`.

**Decision** — Name a variable with a noun that shows what the value is. Name a `Map` as `<contents>By<key>`.

**Decision** — Name constants for selectable values in upper case with underscores (`STATUS.REMOVED`).

## 5. Comments and language

**Applies to** — `src/`, `scripts/`, tests, and documents.

**Decision** — Write everything in English: code comments, test names, documents under `docs/`, the README, commit messages, and PR text. This repository is public and people outside the project read it (Issues #5 and #11). In comments, write why the code does what it does, not what it does. Give a reason for every `biome-ignore`.

## 6. Blank lines

**Applies to** — `src/`, `scripts/`, and tests.

**Decision** — When a statement that has a block (`if`, `for`, `try`, a function declaration, and so on) is followed by another statement after its closing `}`, put one blank line between them. When a function body has two or more statements and ends with `return`, put a blank line before the `return`.

**Decision** — Write an object literal with three or more properties on multiple lines, even if it fits on one line.

## 7. Tests

**Applies to** — tests in `src/`.

**Decision** — Put a test next to its target with the same name (`diff.ts` → `diff.test.ts`). Write tests with vitest.

**Decision** — Limit tests to behavior that static analysis cannot see: deciding the diff, risky changes, the relationships between counts, building the diagram, and the marker. Do not write a test that only copies the implementation.

**Decision** — Fail a test on an unexpected `console.warn` or `console.error` (`src/testing.ts`).

## 8. Quality gate

**Applies to** — the whole repository.

**Decision** — Run `pnpm run check` before submitting a change. It runs lint (Biome, dependency-cruiser, knip), type checking, tests, and the build. Biome fails on warnings too (`--error-on-warnings`). Give every dependency-cruiser rule `severity: 'error'`.

**Decision** — Commit `dist/` as the result of the build. CI checks that rebuilding produces no difference.

## 9. Tool versions

**Informational** — Node.js is pinned in `.tool-versions` (22.23.4), and the Action runs on `node24`. The other versions match torioki-yoyaku.

- pnpm 10.32.1
- TypeScript 6.0.3
- Biome 2.5.15
- knip 6.41.0
- dependency-cruiser 18.6.0
- vitest 5.0.5
