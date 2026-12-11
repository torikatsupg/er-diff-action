# er-diff-action

Comment a colored ER diagram of migration changes on pull requests.

When a pull request changes SQL migrations, this action applies the migrations
of the base and of the pull request to two empty databases, compares the
schemas, and keeps one pull request comment with:

1. a list of **changes to review**: changes that lose data, can fail on existing
   rows, or break code that uses the old schema, grouped by kind,
2. **one ER diagram (PNG)**, shown in the comment, that overlays the schema
   before and after the change,
3. a list of all changes.

Supported databases: **SQLite** and **PostgreSQL**. Everything runs inside
Node: SQLite through `node:sqlite`, PostgreSQL through
[PGlite](https://github.com/electric-sql/pglite), and Graphviz through
WebAssembly. No database server, Graphviz or fonts are needed on the runner.

## Example

A small SQLite schema has `users`, `products` and `orders`. A migration moves
`orders.product_id` to a new `order_items` table, so an order can hold several
products. Red is removed, green is added, and amber is changed.

<img src="docs/images/demo-minimal.png" alt="ER diagram of the small demo schema: the added table order_items in green, the removed columns orders.product_id and users.phone in red, the changed type of orders.total and the changed ON DELETE of orders.user_id in amber" width="420">

The comment on the [demo pull request](https://github.com/torikatsupg/er-diff-action/pull/80) lists these changes to
review:

- Drops columns (2)
  - orders.product_id
  - users.phone
- Changes column types (1)
  - orders.total: INTEGER → NUMERIC(10, 2)
- Changes ON DELETE to CASCADE (1)
  - orders(user_id) to users (was NO ACTION)

[Demo pull request #4](https://github.com/torikatsupg/er-diff-action/pull/4)
shows a larger change: 12 tables of a fictional lending library and 15 changes
to review.

## The diagram

The diagram uses crow's foot notation and has no legend.

- A line connects two tables and shows the cardinality at both ends (exactly
  one, zero or one, one or more, zero or more), derived from the foreign key's
  NOT NULL and uniqueness. Which columns take part is shown by the markers in
  the boxes: `PK`, `FK`, `UQ` (unique index or constraint) and `IX` (index).
  `UQ*` / `IX*` mark a partial index (with a WHERE clause). An expression
  index marks no column; when it is added, removed or changed, its row under
  the columns shows its keys, as a partial index's row shows its WHERE clause.
  Keys are not numbered: a column shows each marker once, even when it takes
  part in two foreign keys. Which columns a key spans is written under the
  columns and on its line, by column name.
- The rows about keys, indexes and constraints that were added, removed or
  changed sit under the columns, separated from them by a thicker line. A
  foreign key or index that did not change has no row, and a table without
  such rows has no line.
- `?` after a type means the column allows NULL. `→` always means old → new,
  and the text before it says what changed. Defaults are shown after the type only on added, removed and changed columns, cut to 20 characters with `...` (the notes keep the full text of a changed default).
- A primary key that was added, dropped or moved to other columns is written
  under the columns too: `+ PK (store_id, id)`, `- PK (id)`,
  `~ PK: columns (id) → (store_id, id)`. An unchanged primary key has no row.
- The row of an added or removed foreign key names its referential actions
  other than `NO ACTION` (`+ FK (member_id) to members ON DELETE CASCADE`). An
  added or removed table lists only the foreign keys that have them, and no
  indexes.
- **Red**: removed tables, columns and indexes. **Green**: added ones. A removed
  or added table has its header in the same color.
- **Amber**: columns whose type, NULL or default changed, and renamed tables
  and columns. A column whose only change is the keys it takes part in is not
  amber: the rows under the columns and the lines already say which keys
  changed, and its table still counts as changed.
  The row shows a type or default change as `old → new`, e.g.
  `INTEGER → NUMERIC(10, 2)`. A NULL change is a bold `?` after the type, in
  dark red when the column became NOT NULL and dark green when it became
  nullable. With a type change it follows `old → new`: `INTEGER → TEXT` and the
  red `?`. A renamed column reads `author_id (renamed from author)`. The key
  cell always shows the column's current markers, in the same style as the rest
  of the row; a removed column keeps its old ones.
- A relationship that now points at **another table** is drawn twice: the old
  line dashed red and the new line green.
- A foreign key that **moved** to a parent that leads back to the old one is
  **one amber line** to the new parent, with the old parent named under the
  columns: `~ FK (organization_id, store_id) to stores: moved from organizations`.
  It moved when it is the
  only foreign key the table lost and the only one it gained, the new key holds
  all the old key's columns, every column the new key adds is NOT NULL, the new
  parent's own foreign key takes the old columns on to the old parent (so every
  row still reaches the old parent), and both the new key and that key of the
  new parent keep the old key's ON DELETE and ON UPDATE. Otherwise it is drawn
  twice, red and green.
- A relationship that still connects **the same two tables** but changed in any
  way (its columns, the referenced columns, ON DELETE / ON UPDATE, or the
  cardinality at either end) is **one amber line**. Column type changes do not
  affect lines; they show on the amber column rows.
- A red, green or amber line is labeled with the columns of its foreign key,
  in the line's color: `category_id`, or `(store_id, category_id)` for
  several; a removed line has its old columns. Lines are curves, and the
  layout leaves room for each label next to its line. Gray lines have no label. What a
  changed line means is written under the columns of the referencing table, in
  the line's color: `- FK (pub_id) to publishers`, `+ FK (pub_id) to imprints`,
  `~ FK (store_id, category_id) to categories: columns (category_id) → (store_id, category_id)`,
  `~ FK (author_id) to authors: authors(id) → authors(code)`,
  `~ FK (organization_id, store_id) to stores: moved from organizations`,
  `~ FK (publisher_id) to publishers: to publishers 0..1 → 1` (multiplicities
  `1`, `0..1`, `1..*`, `0..*`),
  `~ FK (member_id) to members: ON DELETE NO ACTION → CASCADE`.
- An index that took the place of a removed one of the same kind, sharing a
  column with it, is one amber row: `~ IX: columns (organization_id) → (organization_id, store_id)`,
  `~ UQ: columns (organization_id, name) → (store_id, name)`, or
  `~ IX* (deleted_at): WHERE old → new` when only its WHERE clause changed.
  Other indexes are listed by their columns: `+ UQ (store_id, id)`,
  `- IX (published_on)`. Names in index rows, and in the notes and changes
  to review, lose the quotes the database wrote them with (`` `store_id` ``,
  `"storeId"`, `[id]`), except where a name needs them to read as one name
  (`"first name"`, or `"user"`, which bare would be the current user). String
  literals stay as written. Only the text changes; indexes are still compared
  as the database wrote them.
- A row under the columns that says more than one thing, or is too long for
  one line, puts each part on a line of its own under the key's name, e.g. a
  foreign key whose columns and ON DELETE changed:
  `~ FK (store_id, category_id) to categories`, then
  `columns (category_id) → (store_id, category_id)` and
  `ON DELETE SET NULL → NO ACTION`. A part still too long breaks before its
  `→`. Only text longer than 160 characters on a line is cut with `...`.
- Everything that did not change is drawn in muted gray.
- Tables without changes show only their key columns (`PK`, `FK`, `UQ`), and
  changed tables with more than 8 columns show only changed and key columns.
  The rest is a count (`+12 unchanged columns`), unless `collapse-columns: false`.
  A table keeps all its columns when only one would be hidden.

## Usage

```yaml
name: ER diff

on:
  pull_request:
    paths:
      - db/migrations/**   # run only when migrations change

concurrency:
  # A new push cancels the run for the previous one.
  group: er-diff-${{ github.event.pull_request.number }}
  cancel-in-progress: true

permissions:
  contents: write        # store the diagram image (see Permissions)
  pull-requests: write

jobs:
  er-diff:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 2           # the merge commit and its first parent
          persist-credentials: false
      - uses: torikatsupg/er-diff-action@v0
        with:
          dialect: postgres
          migrations: db/migrations/*.sql
          exclude: '*.down.sql'
```

`@v0` follows the latest `v0.x.y` release. For a more secure setup, pin the
action to a full commit SHA of a release, with the tag in a comment:

```yaml
      - uses: torikatsupg/er-diff-action@<full commit SHA> # v0.1.0
```

A tag can be moved, a commit SHA cannot. Dependabot can keep a pinned SHA up to date.

The action compares the first parent of the pull request's merge commit (the
latest base) with the merge commit, so only what the pull request brings in is
shown.

## Inputs

| Name | Default | Description |
| --- | --- | --- |
| `migrations` | (required) | File patterns, one per line or comma-separated, relative to the repository root. `*`, `**`, `?`, `[...]` and `{a,b}` are supported, as in Node's `path.matchesGlob`: `*` does not match names that start with `.`, and an unclosed `{` matches nothing. |
| `exclude` | | Patterns to leave out, e.g. `*.down.sql`. A pattern without `/` also matches the file name alone. `*` does not match names that start with `.`, so `*.down.sql` does not leave out `.x.down.sql`; write `.*` to match such names. |
| `dialect` | `sqlite` | `sqlite` or `postgres`. |
| `scope` | `related` | `related`: changed tables and the tables directly linked to them by foreign keys. `all`: every table. |
| `max-tables` | `40` | Leave the diagram out when it would have more tables. The comment keeps the lists. |
| `retention-days` | `7` | Days to keep the PNG. The first run after that removes it. |
| `collapse-columns` | `true` | Show only key columns (`PK`, `FK`, `UQ`) of tables without changes, and only changed and key columns of changed tables with more than 8 columns. A table keeps all its columns when only one would be hidden. |
| `id` | `default` | Set a different value for each step when the action runs more than once in a pull request (for example, for two databases). Each `id` gets its own comment and image. |
| `github-token` | `${{ github.token }}` | Token used to write the comment and to store the image. |

Patterns use `/` as the separator, and `\` is an escape character. Files are applied in file name order, with numbers compared as numbers (`2_x.sql` before `10_x.sql`); ties are broken by the full path.

## Outputs

| Name | Description |
| --- | --- |
| `changed` | `true` when the pull request changes the schema. |
| `skipped` | `true` when the comment already showed these migrations, so nothing was done. |
| `risky-changes` | Number of objects listed in the changes to review: the sum of the counts of its kinds, not the number of kinds. `0` when nothing is listed. |
| `image-url` | URL of the PNG, when the diagram was drawn and stored. |
| `comment-url` | URL of the comment, when one was written. |

## The comment

The action keeps one comment per pull request (per `id`), in English. It finds
its comment by a hidden marker, updates it when it exists, and creates it
otherwise. Only comments written by a bot account are considered, so a marker
pasted by a person cannot take over or suppress the comment.

- **Changes**: the [changes to review](#changes-to-review) (when there are any), the
  diagram (scaled down to fit 800 × 360 pixels; click it for the full size),
  and all changes in a collapsed section. Very long lists are cut with
  "and N more" to stay under GitHub's size limit. A column is listed there only
  for its own changes (`books: column isbn: NULL → NOT NULL`). The keys it takes
  part in are listed as foreign keys, indexes and the primary key of the table:
  `books: foreign key (imprint_id): now references imprints`,
  `authors: unique index (name) added`,
  `orders: primary key: columns (id) → (store_id, id)`.
- **No changes**: when a later push removes the schema changes, the comment is
  replaced with "No schema changes". If there is no comment yet, none is created.
- **A migration fails**: the comment names the file and shows the database's
  error, and the job fails.
- **Conflicts**: GitHub does not run `pull_request` workflows while the pull
  request has conflicts, so the comment keeps the last result until they are
  resolved.
- **Too large**: when the diagram would have more than `max-tables` tables, it
  is left out and the comment keeps the lists. A diagram of more than 40
  million pixels at the default 1.5x zoom is drawn at a lower zoom, down to
  1.0x; it is left out only when it is over 40 million pixels even at 1.0x.

The marker records a fingerprint of the migration files compared (paths and
contents on both sides) and of the inputs, whether the schema changed, and
when the image expires. When a run finds the same fingerprint and the image
has not expired, it ends without doing anything and reads the `changed`
output from the marker. A comment that reports a failed migration or an image
that could not be stored has no fingerprint, so the next run draws it again.
Together with `on.pull_request.paths` and `concurrency` (see the example
above), this avoids needless work.

### Changes to review

The changes to review are a nested list. Each kind of change is a top-level
item with what the change does and the number of objects in parentheses, and
each object is an item under it:

```
- Adds NOT NULL columns without a default (2)
  - loans.branch_id
  - loans.copy_no
```

Only tables that exist on both sides count, besides dropped tables, because a
new table holds no rows. The kinds come in this order:

1. Data loss: dropped tables and dropped columns.
2. Changes that can fail on existing rows: new NOT NULL columns without a
   default, columns made NOT NULL (a default does not fill the NULLs a column
   already holds), type changes, primary key changes, new foreign keys, new or
   changed unique keys, and new or changed CHECK constraints.
3. The rest: table and column renames (code that uses the old name breaks),
   ON DELETE changed to CASCADE, dropped unique keys (a foreign key may
   reference them), and added, removed or changed views, triggers and other
   objects the diagram does not draw.

A foreign key is written as `table(columns) to target`, and a change as
`old → new`. When the comment would be too long, the last kinds lose their
objects first, from the end, and end with an item "and N more"; every kind
keeps its line and its count.

These changes cannot fail on existing data, so they are not listed. They stay
in the diagram and in all changes:

- non-unique indexes that are added, dropped or changed,
- a new unique key or constraint that holds every primary key column of the
  table after the change, because the primary key already makes those rows
  unique. A unique key changed into such a key is listed as a dropped unique key.

How long a change locks a table is not judged. For example, creating an index
in PostgreSQL without `CONCURRENTLY` blocks writes to the table while it is
built, and it is not listed.

## Where the image is stored

Each PNG is stored through GitHub's Git Data API as a commit with no parents,
holding only that file, under its own ref in `refs/er-diff-action/` (for
example `refs/er-diff-action/20261208T100000Z-pr12-sqlite-r123456-1`: expiry,
pull request, `id`, run and attempt). The comment shows it with a
`https://github.com/<owner>/<repo>/raw/<commit SHA>/<file>` URL. The browser of
each reader loads it with the reader's own access, so the image of a private
repository is shown only to people who can read the repository. In a public
repository, anyone can open the image.

- These refs are not branches or tags: they do not appear in the branch list,
  and `git clone` does not fetch them. `git clone --mirror` does.
- Every run gets a new commit, so its URL is new and the browser never shows
  an image cached for an older push.
- After storing its image, a run deletes the refs that expired and the refs
  of earlier runs for the same pull request and `id`. It never deletes the
  image of a later run, whose comment may already show it. Jobs that run at
  the same time write different refs, so they do not get in each other's way.
- Each image is kept for `retention-days` days (default 7). After that a later
  run of any pull request removes it, and the comment shows no image until the
  next push (or re-running the workflow) draws it again. A removed image can
  stay readable by its commit SHA until GitHub garbage-collects it.
- To remove the images by hand, delete the refs with the API
  (`DELETE /repos/{owner}/{repo}/git/refs/er-diff-action/...`) or with
  `git push origin --delete refs/er-diff-action/...`.

When the image cannot be stored, the action logs a warning, the job still
succeeds, and the comment has one line in place of the diagram. Without
`contents: write` it says that the workflow needs that permission; for other
errors it asks to re-run the workflow. The next run draws the diagram again
even if the migrations did not change.

PNG is the only output format. SVG is not used, because names taken from the
migrations would end up inside a document that browsers can run scripts from.

## Permissions

```yaml
permissions:
  contents: write       # store the image; the migrations are read from the checkout
  pull-requests: write  # write the comment
```

`contents: write` lets the token push to any branch that has no protection.
The action writes and deletes only refs under `refs/er-diff-action/`. The
migrations of the pull request are applied in the same process, inside an
in-memory SQLite database or PGlite, which cannot reach files, the network or
environment variables. Protect the default branch with a branch protection
rule, as for any workflow with write access.

**Pull requests from forks**: GitHub gives these runs a read-only token, so
neither the image nor the comment can be written. The action then logs
warnings, and the result, without the diagram, is still in the job summary,
which every run writes. Do not switch to `pull_request_target` to work around this:
it runs with the base branch's commit, so it would not compare the pull
request's changes, and it would run migrations from the fork with a write
token.

The action never passes pull request content (file names, table names, SQL) to a
shell. Git is called with argument lists, and names are escaped before they are
put into the diagram or the comment.

## Limitations

- Event: `pull_request` only. Other events fail with a message.
- Relationships come only from foreign keys that exist in the schema. A
  reference without a foreign key constraint (for example, a `user_id` column
  with no `REFERENCES`) is not drawn. Relationships are not guessed from names
  and cannot be declared in a configuration file.
- Tables are matched by name (case-insensitively in SQLite, exactly in
  PostgreSQL). A table renamed with
  `ALTER TABLE old RENAME TO new` in a migration the pull request adds or
  changes is shown as one table with an amber header `new (renamed from old)`,
  and listed for
  review. Any other way of renaming (for example SQLite's create, copy, drop and
  rename of a new table) is what it is in the database: a removed table and an
  added table. In the same way, a column renamed with
  `ALTER TABLE t RENAME COLUMN old TO new` is shown as one amber row
  `new (renamed from old)`, its keys, foreign keys, indexes, views and CHECK constraints
  follow it, and it is listed for review. A column that a rebuilt table copies
  under another name is a removed and an added column.
- Views, materialized views, triggers, CHECK constraints, generated columns and
  virtual tables are not drawn in this version. Their additions, removals and
  changes are listed in the changes to review.
- Text is drawn with the bundled Liberation Sans font only; no CJK or other
  fonts are bundled. Names in other scripts (for example Japanese) may be drawn
  as boxes or garbled.
- The schema is taken as the database reports it. Types are compared as the
  database spells them (SQLite keeps most declared types as written; PostgreSQL
  returns its canonical names). Names are compared case-insensitively in SQLite
  and exactly in PostgreSQL, where `"Users"` and `users` are different tables.
- SQLite: migrations run in an in-memory database with foreign key enforcement
  off and double-quoted string literals on, like the `sqlite3` shell. Primary
  key columns are NOT NULL only where SQLite guarantees it (`INTEGER PRIMARY
  KEY` and `WITHOUT ROWID` tables); other primary keys of ordinary tables accept
  NULL in SQLite and are shown with `?`.
- A foreign key is the same constraint on both sides when it has the same name
  (PostgreSQL) or, unnamed (SQLite), the same columns, and points at the same
  table; then a change is one amber line. Of the rest, a foreign key that is
  the only one on each side pointing at its table is also one amber line, so a
  key that gained or lost columns stays one line even when the name changed
  with them. Then the only key lost and the only key gained are one amber
  line (moved) when the new key holds the old key's columns, the columns it
  adds are NOT NULL, the new parent's own foreign key takes the old columns on
  to the old parent, and the new key and that key both keep the old key's ON
  DELETE and ON UPDATE. Otherwise it is a constraint removed and one added. Indexes are
  compared by what they do (method, keys, order, collation, INCLUDE, WHERE),
  not by name.
- PostgreSQL: migrations run in PGlite (PostgreSQL compiled to WebAssembly) with
  no extensions loaded, so `CREATE EXTENSION` fails. Tables in the `public`
  schema are shown without the schema name; others as `schema.table`.
- The migrations run inside the job, like any other code in the pull request.
  `pull_request` runs from forks already run the fork's code with a read-only
  token.

## How it works

1. Find the merge commit's parents with git (the checkout needs
   `fetch-depth: 2`, and the job fails when the checked-out commit is not a
   merge commit) and pick the migration files of both commits with
   `migrations` and `exclude`.
2. If the existing comment's marker has the same fingerprint, stop.
3. Apply each side's files to an empty database and read the schema
   (`PRAGMA` functions for SQLite; `information_schema` and `pg_catalog` for
   PostgreSQL) into a common shape (`src/schema/type.ts`). Adding a database
   means adding a reader in `src/schema/` and listing it in `src/schema/load.ts`.
4. Diff the two schemas, find the changes to review, choose the tables to draw,
   and build one Graphviz DOT graph with HTML-like labels.
5. Lay out with [`@viz-js/viz`](https://github.com/mdaines/viz-js) (Graphviz in
   WebAssembly) and rasterize with [`@resvg/resvg-wasm`](https://github.com/thx/resvg-js)
   using the bundled font. Text is drawn slightly smaller than Graphviz
   measured it, so it is never cut off. The pixels are written as an RGB PNG
   with `node:zlib` (`src/diagram/png.ts`).
6. Store the PNG as a commit under `refs/er-diff-action/` with the Git Data API,
   delete expired and superseded images, then write the comment.

## Development

```sh
pnpm install
pnpm test                 # unit tests (vitest)
pnpm run check            # lint, type check, tests and build; CI runs this
pnpm run build            # bundle into dist/ with esbuild; commit dist/
pnpm run render-local [--dialect sqlite|postgres] [--scope related|all] path/to/before path/to/after out/
```

The source is TypeScript and runs on Node.js without a compile step (type
stripping), so it needs Node.js 22.18 or later. The action itself runs on the
`node24` runtime. `dist/` contains the bundle, the WebAssembly files of resvg,
PGlite and libpg-query, and the font. The coding standards are in
[`docs/coding-standards.md`](docs/coding-standards.md).

## Demo

[`.github/workflows/demo.yml`](.github/workflows/demo.yml) runs the action on
pull requests to this repository, once for each demo schema:

- [`demo/minimal/migrations`](demo/minimal/migrations): the small SQLite schema
  of the README example. The [demo pull request](https://github.com/torikatsupg/er-diff-action/pull/80) adds
  `002_add_order_items.sql` on the branch `demo/minimal`.
- [`demo/sqlite/migrations`](demo/sqlite/migrations) and
  [`demo/postgres/migrations`](demo/postgres/migrations): a fictional lending
  library. [Pull request #4](https://github.com/torikatsupg/er-diff-action/pull/4)
  adds `003_branches_and_copies.sql` on the branch `claude/er-diff-action-demo`.

Both demo pull requests are kept open and never merged, so their comments stay
as live examples.

To redraw the image in this README, check out the branch `demo/minimal`, copy
the migrations without and with `002` into two directories, and run:

```sh
pnpm run render-local [--dialect sqlite|postgres] <before dir> <after dir> <output dir>
```

## Contributing

Bug reports, feature requests and pull requests are welcome. See
[CONTRIBUTING.md](CONTRIBUTING.md) for how to get started, and
[CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) for how we work together. Report
security vulnerabilities privately as described in [SECURITY.md](SECURITY.md).

## License

MIT. The bundled Liberation Sans font is under the SIL Open Font License 1.1
([`fonts/OFL.txt`](fonts/OFL.txt)). The bundled npm packages keep their own
licenses (MIT, Apache-2.0 and similar); the license comments esbuild extracted
are in [`dist/index.js.LEGAL.txt`](dist/index.js.LEGAL.txt). The licenses of the
WebAssembly and font files (PGlite and PostgreSQL, libpg-query and pg_query,
resvg, Liberation Sans) are in
[`dist/THIRD_PARTY_NOTICES.txt`](dist/THIRD_PARTY_NOTICES.txt); the texts that
the npm packages lack are stored in [`licenses/`](licenses/).
