---
id: DESIGN-0003
title: Split migrations with each database's own parser
status: accepted
pair: standalone
pair_reason: A refactor; the behavior visible from outside does not change, and Issue #17 holds the request
---

# Split migrations with each database's own parser

## 1. Purpose and scope

`src/schema` splits a migration into statements to run some statements on their own and to find table and column renames. It splits with each database's own parser, so that the split always agrees with the database that runs the SQL (Issue #17).

## 2. PostgreSQL

[libpg-query](https://github.com/constructive-io/libpg-query-node) is the parser of PostgreSQL compiled to WebAssembly. The pinned version has the PostgreSQL 18 grammar, the major version PGlite runs. It is MIT licensed and published per PostgreSQL major version.

- `loadPostgres` cuts the migration at the statements PostgreSQL refuses inside a transaction block (`PG_OUTSIDE_TRANSACTION` and any node with `concurrent` set). The cuts come from `stmt_location` and `stmt_len`, which count UTF-8 bytes.
- `findPostgresRenames` reads `RenameStmt` nodes of type `OBJECT_TABLE` (a table rename) and of type `OBJECT_COLUMN` on a relation of type `OBJECT_TABLE` (a column rename; `ALTER VIEW ... RENAME COLUMN` is left out). The parser has already removed quotes and folded case.
- A migration that libpg-query cannot parse runs whole, so PGlite reports the error. Parsing is never stricter than PostgreSQL.

The WebAssembly is loaded on first use, so a SQLite run does not compile it. `scripts/build.ts` copies `libpg-query.wasm` into `dist/` and gives the bundle a `__dirname`, which libpg-query reads the file from.

## 3. SQLite

`node:sqlite` prepares the rest of the migration, and `sourceSQL` tells where the first statement ends. `runStatements` in `src/schema/sqlite.ts` repeats this, checks each statement for ATTACH and VACUUM INTO (TM1 of DESIGN-0001), and runs it.

SQLite prepares a statement only on the schema that the statements before it built. So `findSqliteRenames` runs all migrations of the pull request side again, and splits only the touched ones that spell RENAME. `findRenames` takes all migrations and the names of the touched ones for this.

`findSqliteRenames` reads the columns of every table after each statement. If exactly one table is gone and one is new, the statement renamed a table. If the tables are the same and one column of one table has another name in the same place, it renamed a column. Adding, dropping or rebuilding changes more than that.

## 4. Applying renames

`findRenames` joins the renames of both dialects in order. A table or column renamed twice is one rename from its first to its last name. A column rename keeps the name its table had in the base, also when the table is renamed later. Renames are never guessed from similar names or types.

`filterEffectiveRenames` keeps a rename only when the two schemas explain it: the old name exists only in the base and the new name only in the head. A column renamed in a table that the pull request created, such as the copy in SQLite's create, copy, drop and rename of a table, is not a rename of a base column.

The column renames kept start from a base column and end on a name the base does not have, and two renames from or to one name of a table are both dropped. So they can run on the base in any order.

`compareMigrations` loads the base again and runs the column renames on that database (`loadSchema` with `renames`). The database itself then rewrites the keys, foreign keys, indexes, views, triggers and CHECK constraints that use each column, so they compare equal to the head. Nothing is rewritten as text.

Each rename runs as one statement. SQLite gets the names double-quoted, and the new name bare first when it is a plain name, because SQLite writes it into what it rewrites as the rename spells it. PostgreSQL builds the statement with `format('%I')` from the table found by its display name. A rename the database refuses on the base is left out, and the column stays a removed and an added one.

`applyRenames` in `src/diff/diff.ts` then renames the tables of the base, so each is compared with itself, and marks each renamed column with `renamedFrom`.

A rename inside a transaction that the migration rolls back is still found. Only `filterEffectiveRenames` stands in its way, as for table renames.

## 5. What stays hand-written

`src/schema/sql.ts` still reads CHECK expressions and index keys out of the CREATE statements the databases return. SQLite has no API that lists CHECK constraints or the text of index expressions, and `pg_get_indexdef` returns the whole definition as one string.

## 6. Out of scope

- Reading index definitions or CHECK expressions from the libpg-query parse tree. The tree has no source text for expressions, so the code would not get simpler.
- Limiting time or memory when parsing (TM9 of DESIGN-0001).

## 脅威モデル (Threat model)

The migrations are still untrusted input from the PR (B1 and B2 of DESIGN-0001). This design adds one place that reads them: libpg-query parses the PostgreSQL migrations inside the Action's process.

### Assets

| Asset | Property to protect | Location |
| --- | --- | --- |
| The runner's file system and environment variables (including `GITHUB_TOKEN`) | Confidentiality, integrity | The GitHub Actions runner |
| Job run time | Availability | The runner |

### Trust boundaries

| ID | Boundary | Data that crosses | Direction |
| --- | --- | --- | --- |
| B1 | Action → libpg-query (WebAssembly in the same process) | Migration SQL | Inbound |

### Threats and mitigations

| ID | Boundary | Class | Threat | Mitigation | Principle | Remaining risk |
| --- | --- | --- | --- | --- | --- | --- |
| TM1 | B1 | E | SQL crafted against a bug in libpg-query reaches the runner's files or network | The parser runs as WebAssembly. Its loader opens no file or socket for it; its reads and writes go to Emscripten's in-memory streams | P3, P5 | A bug in the JavaScript loader is outside the sandbox. The version is pinned in `package.json` and the lockfile |
| TM2 | B1 | D | Deeply nested or huge SQL crashes the parser or runs it out of memory | `parseStatements` in `src/schema/postgres.ts` treats any parse failure as SQL that does not parse, and the migration runs whole on PGlite | P4, P8 | Time spent parsing has no limit. The effect is the same as TM9 of DESIGN-0001 |

These classes did not apply.

- S, R of B1: It is an in-process call that only receives the PR's SQL.
- T, I of B1: The parser returns a parse tree and nothing else. Statement positions from it only cut the same SQL text.
