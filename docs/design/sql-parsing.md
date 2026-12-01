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

SQLite prepares a statement only on the schema that the statements before it built. So `loadSqlite` finds the renames while it loads the pull request side, and each migration runs once. `loadMigrations` passes it the names of the touched migrations, and it splits only the touched ones that spell RENAME. The others run whole.

SQL keywords cannot be escaped, so a statement that does not spell RENAME renames nothing. `loadSqlite` reads the columns of every table only before and after each statement that does.

If exactly one table is gone and one is new, the statement renamed a table. If the tables are the same and one column of one table has another name in the same place, it renamed a column. Adding, dropping or rebuilding changes more than that. A ROLLBACK that brings back a dropped table or column is not read, so it is not taken for a rename.

## 4. Applying renames

`joinRenames` joins the renames of both dialects in order. A table or column renamed twice is one rename from its first to its last name. A column rename keeps the name its table had in the base, also when the table is renamed later. Renames are never guessed from similar names or types.

`filterEffectiveRenames` keeps a rename only when the two schemas explain it: the old name exists only in the base and the new name only in the head. A column renamed in a table that the pull request created, such as the copy in SQLite's create, copy, drop and rename of a table, is not a rename of a base column.

The column renames kept start from a base column and end on a name the base does not have, and two renames from or to one name of a table are both dropped. So they can run on the base in any order.

`compareMigrations` loads the pull request side first, so its renames are known when the base loads. `loadRenamed` reads the base after its migrations, runs on the same database the column renames that this schema and the head explain (`filterEffectiveRenames`), and reads it again.

The database itself then rewrites the keys, foreign keys, indexes, views, triggers and CHECK constraints that use each column, so they compare equal to the head. Nothing is rewritten as text. The base migrations run once, and the second read happens only when a column rename took effect.

When the pull request side fails, the base still loads, alone, so a base that fails is reported first, as when the base loaded first.

Renaming on a copy of the migrated base (`dumpDataDir` in PGlite) was measured on 300 tables with 3 column renames (Issue #59). The dump holds 80 MB and takes about 0.2 s, and starting from it about 0.65 s, so it saved 0.5 to 0.7 s where renaming on the open database saves about 1.5 s.

Each rename runs as one statement. PostgreSQL builds it with `format('%I')` and bound parameters, from the table found by its display name. A rename the database refuses on the base is left out, and the column stays a removed and an added one.

SQLite writes the new name into the views, triggers and CHECK constraints it rewrites quoted when the rename quoted it, in any quote style, and keeps it quoted after that. So `loadSqlite` records whether the rename statement quoted the new name (`isLastNameQuoted`), and a chain is quoted when any of its renames was.

On the base, SQLite gets the table and old names double-quoted with `"` doubled. The new name goes in quoted when the migrations quoted it, and bare only when it is also all identifier characters (`SQLITE_PLAIN_NAME`).

`applyRenames` in `src/diff/diff.ts` then renames the tables of the base, so each is compared with itself, and marks each renamed column with `renamedFrom`.

A rename inside a transaction that the migration rolls back is still found. Only `filterEffectiveRenames` stands in its way, as for table renames.

## 5. What stays hand-written

`src/schema/sql.ts` still reads CHECK expressions and index keys out of the CREATE statements the databases return. SQLite has no API that lists CHECK constraints or the text of index expressions, and `pg_get_indexdef` returns the whole definition as one string.

## 6. Out of scope

- Reading index definitions or CHECK expressions from the libpg-query parse tree. The tree has no source text for expressions, so the code would not get simpler.
- Limiting time or memory when parsing (TM9 of DESIGN-0001).

## 脅威モデル (Threat model)

The migrations are still untrusted input from the PR (B1 and B2 of DESIGN-0001). This design adds two places that use them. libpg-query parses the PostgreSQL migrations inside the Action's process. A column rename found in them is run as DDL on the base database, built from names the PR chose.

### Assets

| Asset | Property to protect | Location |
| --- | --- | --- |
| The runner's file system and environment variables (including `GITHUB_TOKEN`) | Confidentiality, integrity | The GitHub Actions runner |
| Job run time | Availability | The runner |

### Trust boundaries

| ID | Boundary | Data that crosses | Direction |
| --- | --- | --- | --- |
| B1 | Action → libpg-query (WebAssembly in the same process) | Migration SQL | Inbound |
| B2 | Action → base database (rename DDL, `renameColumn` in `src/schema/sqlite.ts` and `postgres.ts`) | Table and column names from the PR | Inbound |

### Threats and mitigations

| ID | Boundary | Class | Threat | Mitigation | Principle | Remaining risk |
| --- | --- | --- | --- | --- | --- | --- |
| TM1 | B1 | E | SQL crafted against a bug in libpg-query reaches the runner's files or network | The parser runs as WebAssembly. Its loader opens no file or socket for it; its reads and writes go to Emscripten's in-memory streams | P3, P5 | A bug in the JavaScript loader is outside the sandbox. The version is pinned in `package.json` and the lockfile |
| TM2 | B1 | D | Deeply nested or huge SQL crashes the parser or runs it out of memory | `parseStatements` in `src/schema/postgres.ts` treats any parse failure as SQL that does not parse, and the migration runs whole on PGlite | P4, P8 | Time spent parsing has no limit. The effect is the same as TM9 of DESIGN-0001 |
| TM3 | B2 | T, E | A crafted name ends the rename statement and runs other SQL on the base, such as ATTACH writing a file | SQLite: names double-quoted with `"` doubled (`quoteName`); a bare new name must match `SQLITE_PLAIN_NAME`. PostgreSQL: `format('%I')` with bound parameters | P3, P8 | None known. The names only reach the in-memory database of the base |
| TM4 | B2 | D | Column renames make the base read a second time, and a failing base makes the pull request side load for nothing | The base migrations run once, and the renames run on the same database (`loadRenamed`). The schema is read again only when a column rename took effect. A failing base costs one load of the pull request side, as a passing run does | P5 | No time limit, as TM9 of DESIGN-0001. Accepted for the same reason |

These classes did not apply.

- S, R of B1: It is an in-process call that only receives the PR's SQL.
- T, I of B1: The parser returns a parse tree and nothing else. Statement positions from it only cut the same SQL text.
- S, R, I of B2: The statement runs on the Action's own in-memory database, which the PR's migrations already ran on, and returns nothing but the schema.
