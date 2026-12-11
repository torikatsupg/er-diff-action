---
id: DESIGN-0001
title: Rewrite in TypeScript and module structure
status: accepted
pair: standalone
pair_reason: The only behavior visible from outside is the revised list of risky changes, and its spec is in Issues #2 and #5
---

# Rewrite in TypeScript and module structure

## 1. Purpose and scope

`src/` is written in TypeScript and split into a directory per concern, following `docs/coding-standards.md` (Issue #5).

## 2. Dependency directions

Dependencies run in one direction: `index.ts → run.ts → github, git, comment, diagram → diff → schema → utils`. `.dependency-cruiser.cjs` holds the detailed rules.

- `src/schema` runs the migrations on a database and reads the result into a common shape (`src/schema/type.ts`). `createNameRules` in `src/schema/name.ts` says how a dialect compares names. A module that compares names creates the rules from the schema's dialect and passes them to the helpers that need them; nothing keeps the dialect in module state.
- `src/diff` compares two schemas and finds the changes and the risky changes. A `TableDiff` and a `ColumnDiff` hold both versions of what they compare, so their users do not look the tables and columns up again. A column changes only with its own definition (type, NULL, default, name); its keys are compared as foreign keys, indexes and the primary key of the table. It knows nothing about how keys or relationships are drawn.
  - `diffRelations` in `src/diff/diff.ts` pairs the foreign keys of a table on both sides, in this order: unchanged; the same constraint changed (same name, or unnamed with the same columns, to the same table); the only one on each side to a table. Anything left is a key removed and one added, unless it is a move.
  - The only key removed and the only key added are a move (`relations.moved`) when all of these hold:
    - the new key holds all the old key's columns, and every column it adds is NOT NULL in the head;
    - the new parent's own foreign key takes the old columns, with the same referenced columns, on to the old parent;
    - both the new key and that key of the new parent have the old key's ON DELETE and ON UPDATE.
  - A move keeps every row reaching the old parent, with the same delete and update behaviour, so the diagram draws one amber line to the new parent, labelled "moved from" the old one.
  - `compareMigrations` in `src/diff/compare.ts` is the whole comparison: it applies each side's migrations, matches renamed tables and columns, diffs the schemas and finds the risks. A migration that fails to apply comes back as a `COMPARISON.FAILED` result with its side instead of being thrown. `src/run.ts` and `scripts/renderLocal.ts` both use it.
- `src/diagram` chooses what the diagram covers, builds the DOT, and renders it to PNG. It owns everything about how the diagram looks, including the crow's foot arrow shapes (`SYMBOL`) and the key markers in the boxes (`KEY_LABEL`, `buildKeyLabels`).
  - `planDiagram` in `src/diagram/diagram.ts` returns the DOT, or why the diagram is left out (no table to draw, more than `max-tables`). `renderDiagram` returns the PNG with its size, or why it is left out.
  - `renderDiagram` draws at zoom `MAX_SCALE` (1.5). When the PNG would have more than `MAX_PIXELS` pixels, it lowers the zoom in steps of `SCALE_STEP` down to `MIN_SCALE` (1.0), and leaves the diagram out only when it does not fit at `MIN_SCALE` or after `MAX_RENDER_ATTEMPTS` renders.
  - The zoom comes from the SVG size, and the returned size is the one of the PNG drawn. Each result carries a `kind` from `DIAGRAM`.
- `src/comment` builds the comment body and the marker. It does not write to GitHub. `FORMAT` in `src/comment/const.ts` is part of the marker's key, so raising it redraws existing comments.
- `src/git` lists and reads files with git (`readMigrations` reads both sides). It does not read SQL.
- `src/utils` holds helpers and constants without domain knowledge, such as `escapeHtml` and `SHORT_SHA_LENGTH`.
- `src/github` is the GitHub-facing side: the event and the inputs (`readPullRequest`), finding and writing the comment, and storing the image under its image ref (`storeDiagram`, DESIGN-0002). Only `src/github`, `src/run.ts`, and `src/index.ts` may import `@actions/*`.
  - `src/github/publish.ts` writes the comment, the job summary and the outputs for each way a run ends: skipped, failed migration, no changes, changes.

`src/run.ts` reads as the list of steps of a run: read the pull request, list the migrations and stop if the comment already shows them, compare them, plan, render and store the diagram, and publish. Each step is a call into the modules above; only `listMigrations`, which joins git, the comment format and the job log, is a helper below `run`.

A failed migration is one branch: it publishes the error comment and then fails the job.

`src/run.ts` and `src/index.ts` only wire up I/O, so they have no unit tests. They are checked by running the built `dist/` end to end.

## 3. List of risky changes

`findRisks` in `src/diff/risk.ts` returns the list of risky changes, one `Risk` per object with its kind (`RISK_KIND`) and the object as the comment names it. The comment writes a nested list: each kind is an item with the count of objects, with its objects as items under it, in the order of `RISK_KIND`, which is the order of severity: data loss (dropped tables and columns), then changes that can fail on existing rows (new NOT NULL columns without a default, columns made NOT NULL, type changes, primary key changes, new foreign keys, new or changed unique keys, new or changed CHECK constraints), then the rest (renames, ON DELETE changed to CASCADE, dropped unique keys, and views, triggers and other objects). The `risky-changes` output is the number of objects, which is the sum of the counts of the kinds. It reports:

- A change that makes an existing column NOT NULL is reported even when it has a default value. A default value does not fill the NULLs in existing rows.
- A change of the primary key (the set of columns changes) is reported.
- A renamed table or column is reported, because code that uses the old name breaks. A rename is not a removal, so it is not reported as one.
- A foreign key whose columns changed is reported as an added foreign key, even when the diagram draws it as one changed line or as a moved one. Existing rows may not satisfy the new columns.
- A removed unique key and an added one on the same table are reported as one change ("unique changed") when the pairing is unique: the same kind (partial or not), at least one key column or expression in common, and no other such candidate on either side. Otherwise they stay separate.
- A new unique key whose columns hold every primary key column of the table after the change is not reported: the primary key already makes those rows unique, so it cannot fail. A unique key changed into such a key is reported as a dropped unique key. Only plain columns count, so an expression index is always reported. A dropped unique key is always reported, because a foreign key may reference it.
- Non-unique indexes are not reported, whether added, dropped or changed: they cannot fail on existing rows.
- How long a change locks a table is not judged, so creating an index in PostgreSQL without `CONCURRENTLY` is not reported.
- A new or changed CHECK constraint can fail on existing rows, so it is its own kind. A change to the definition of other things the diagram does not draw, such as views and triggers, is reported in the rest.

## 4. Out of scope

- Importing `tooling/conventions` from torioki-yoyaku (its own checks that verify conventions through the AST). Biome, GritQL, dependency-cruiser, and knip are enough at this size.
- Splitting into a monorepo (turbo, workspaces). This is one Action, so it is one package.

## 脅威モデル (Threat model)

This design reads SQL that comes from a PR, runs it on a database, and writes the result to a PR comment. It touches the input path, the output destination, and permissions, so it has a threat model. The project principles are in the "Security principles" section of `docs/constitution.project.md`. They are not repeated here, and each TM refers to them.

### Assets

| Asset | Property to protect | Location |
| --- | --- | --- |
| The runner's file system and environment variables (including `GITHUB_TOKEN`) | Confidentiality, integrity | The GitHub Actions runner |
| The permissions of `GITHUB_TOKEN` | Integrity | `permissions` of the job |
| The PR comment area | Integrity | GitHub |
| Job run time | Availability | The runner |

### Trust boundaries

| ID | Boundary | Data that crosses | Direction |
| --- | --- | --- | --- |
| B1 | PR (repository files, branch) → the Action on the runner | Migration SQL, file names, commit SHAs | Inbound |
| B2 | Action → database engine | Migration SQL | Inbound |
| B3 | Action → PR comment and image ref | Names such as table names, PNG, error text | Outbound |
| B4 | GitHub comment area → Action | Body and author of existing comments | Inbound |

SQL, file names, and SHAs from a PR are not trusted even on the runner. Beyond B1, everything is either validated or handled in a place that has no privileges.

### Threats and mitigations

| ID | Boundary | Class | Threat | Mitigation | Principle | Remaining risk |
| --- | --- | --- | --- | --- | --- | --- |
| TM1 | B2 | T | `ATTACH` or `VACUUM ... INTO` in SQLite rewrites any file on the runner | The DB is in memory. `runStatements` in `src/schema/sqlite.ts` rejects them per statement, split by SQLite's own `sourceSQL`, so quoting tricks cannot hide them. Loading and rename detection both use it | P3, P4, P8 | Splitting relies on `sourceSQL` in `node:sqlite`; a Node update that changes it could bypass the rejection. `src/schema/load.test.ts` keeps checking. SQL without `ATTACH` or `VACUUM` runs uninspected |
| TM2 | B2 | E | SQL for PostgreSQL reaches files or processes on the runner | `loadPostgres` in `src/schema/postgres.ts` runs PostgreSQL SQL on PGlite (WASM, a virtual FS inside the process). It cannot reach the runner's file system or network | P1, P3 | This relies on the virtual FS and has no rejection on the SQL side. It breaks if PGlite adds a feature that touches real files |
| TM3 | B1 | E | A crafted file name or SHA is run as a git argument or a shell command | `runGit` in `src/git/git.ts` passes an argument array to `execFile`, with no shell. `assertObjectId` lets only full object IDs through as SHAs. Principle: item 1 of `docs/constitution.project.md` | P5, P8 | None |
| TM4 | B3 | T | A crafted table or column name breaks the structure of DOT, HTML, or Markdown and puts a fake link or mention in the comment | Names are escaped for DOT (`escapeDotString`, `escapeLabel`) and the comment (`escapeMarkdown`, `escapeCode`), sharing `escapeHtml`. Principle: item 2 of the Security principles in `docs/constitution.project.md` | P3, P8 | None |
| TM5 | B3 | I | SVG or internal text leaves the diagram, which lets scripts in or leaks information | Graphviz and resvg are WASM and stay inside the process. `src/diagram/render.ts` outputs PNG only. SVG never leaves the process | P5, P3 | None |
| TM6 | B3 | I | Error text carries information about the runner's internals into the comment | Only the migration file name and the engine's error text are included. `src/comment/body.ts` cuts the length at `MAX_ERROR_DETAIL` and escapes HTML | P5 | The engine's error text is included as it is, so strings written in the PR's SQL can be read. The PR author wrote that SQL, so this is accepted |
| TM7 | B3 | E | The Action's permissions allow writing to the repository or acting on other PRs | Only `contents: write` and `pull-requests: write`, and refs only under `refs/er-diff-action/` (TM1 to TM3 of DESIGN-0002). No PAT input, no `pull_request_target`. Principle: item 3 of `docs/constitution.project.md` | P1, P2 | `pull-requests: write` can write comments on the same PR, so protection against rewriting comments relies on the mitigation of TM8 |
| TM8 | B4 | S | A person writes a comment that contains the marker, impersonates the bot's comment, stops the diagram from updating, or makes the Action rewrite someone else's comment | `src/github/comment.ts` treats a comment as its own only when its author is a bot and its body has the marker. `MARKER_COMMENT` takes values with no space or `=`, so a body that echoes user text cannot make the match backtrack (a 64 KB body is tested to finish in under 100 ms) | P6, P8 | Another bot that writes the same marker is mistaken for it. The marker ID is separate for each Action, so this is accepted |
| TM9 | B2 | D | SQL that never ends (a recursive CTE, for example) or huge SQL uses up the job's time or memory | `max-tables` and `MAX_PIXELS` (`src/diagram/const.ts`) limit the diagram size, and `MAX_BUFFER` in `src/git/const.ts` limits git output. Running the SQL has no time or memory limit (`node:sqlite` cannot set one) | P5 | Accepted. The effect is limited to the job of the person who opened the PR getting slow or failing, and the runner is discarded when the job ends. The job timeout is set in the user's workflow |

These classes did not apply.

- S, R, I of B1: The input is the repository contents, and GitHub does the authentication. Operations are recorded on the PR and comments.
- S, R, I of B2: It is an in-process call, and it handles only the SQL of the PR.
- S, R, D of B3: The destination is the comment on the same PR, and the Action's writes are recorded in GitHub's history.
- T, R, I, D of B4: It only reads and does not rewrite.
