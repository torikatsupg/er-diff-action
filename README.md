# er-diff-action

Comment colored before/after ER diagrams of migration changes on pull requests.

When a pull request changes SQL migrations, this action builds the schema before
and after the change, draws both as ER diagrams with Graphviz, and links the two
PNG images from a single pull request comment.

- **Before**: removed tables, columns and relationships in red; changed ones in yellow.
- **After**: added tables, columns and relationships in green; changed ones in yellow.
- "Changed" means the column's type, nullability, default or keys (primary key,
  unique, foreign key target) changed, or a relationship's target or cardinality changed.
- Relationships use crow's foot notation on both ends (exactly one, zero or one,
  one or more, zero or more), derived from the foreign key's NOT NULL and
  uniqueness constraints.
- Each diagram has a legend.

Only what the pull request brings in is shown: the action compares the first
parent of the pull request's merge commit (the latest base) with the merge commit.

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
  contents: read
  pull-requests: write

jobs:
  er-diff:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 2           # the merge commit and its first parent
          persist-credentials: false
      - uses: torikatsupg/er-diff-action@<commit SHA>
        with:
          migrations-dir: db/migrations
```

Refer to the action by a full commit SHA (or a release tag once there is one).

## Inputs

| Name | Default | Description |
| --- | --- | --- |
| `migrations-dir` | (required) | Directory, relative to the repository root. Its `.sql` files (not subdirectories) are applied in file name order to an empty SQLite database. |
| `github-token` | `${{ github.token }}` | Token used to read and write the comment. |
| `scope` | `related` | `related`: the changed tables and the tables directly linked to them by foreign keys. `all`: every table. |
| `max-tables` | `40` | Maximum number of tables per diagram. Changed tables are kept first; the rest are cut in name order, and the diagram and comment say how many were left out. |
| `retention-days` | `7` | Days to keep the PNG artifacts. |
| `id` | `default` | Set a different value for each step when the action runs more than once in a pull request (for example, for two migration directories). Each `id` gets its own comment and artifact names. |

## Outputs

| Name | Description |
| --- | --- |
| `changed` | `true` when the pull request changes the schema. |
| `skipped` | `true` when the migrations are the same as for the existing comment, so nothing was drawn. |
| `before-url` | URL of the "before" PNG artifact. |
| `after-url` | URL of the "after" PNG artifact. |
| `comment-url` | URL of the comment, when one was written. |

## The comment

The action keeps one comment per pull request (per `id`). It finds its comment by a
hidden marker, updates it when it exists, and creates it otherwise. The comment
is in English.

- When the pull request changes the schema, the comment links the "before" and
  "after" images and lists the changes.
- When a later push removes the schema changes, the comment is replaced with
  "No schema changes". If there is no comment yet, none is created.
- The marker records the git tree SHAs of the migrations directory at the two
  commits compared, and when the images expire. When a run finds the same pair
  as the existing comment and the images have not expired, it ends without
  drawing anything. Together with `on.pull_request.paths` and
  `concurrency` (see the example above), this avoids needless work.

Only comments written by a bot account are considered, so a marker pasted by a
person cannot take over or suppress the comment.

## Where the images are stored

The images are uploaded as artifacts of the workflow run, without a zip archive
(the same way as `actions/upload-artifact` with `archive: false`), so the links
open the PNG directly. Nothing is pushed to the repository, and no branch is
created.

- Artifacts are kept for `retention-days` days (default 7), or less if the
  repository's artifact retention setting is lower. After that GitHub deletes
  them, and the links in the comment stop working. The next run for the pull
  request (a push, or re-running the workflow) draws them again.
- Viewing an artifact requires signing in to GitHub with read access to the
  repository, so images of a private repository stay private.

PNG is the only output format. SVG is not used, because names taken from the
migrations would end up inside a document that browsers can run scripts from.

## Permissions

```yaml
permissions:
  contents: read        # read the migrations
  pull-requests: write  # write the comment
```

Artifact uploads use the runner's own token and need no extra permission.

**Pull requests from forks**: GitHub gives these runs a read-only token, so the
comment cannot be written. The action then logs a warning and puts the links in
the job summary instead. Do not switch to `pull_request_target` to work around
this: it runs with the base branch's commit, so it would not compare the
pull request's changes, and it would run migrations from the fork with a
write token.

The action never passes pull request content (file names, table names, SQL) to a
shell. Git is called with argument lists, and names are escaped before they are
put into the diagram or the comment.

## Requirements and limitations

- Event: `pull_request` only. Other events fail with a message.
- Database: SQLite only. The migrations run in `node:sqlite` with an in-memory
  database, foreign key enforcement off and double-quoted string literals on,
  like the `sqlite3` shell. A migration that fails makes the step fail with the
  file name.
- The diagrams show tables, columns (type, NOT NULL, primary key, default),
  foreign keys (including composite ones) and unique indexes. Partial unique
  indexes and expression indexes are not treated as unique. Views, triggers and
  check constraints are not shown.
- Tables and columns are matched by name (case-insensitive). A renamed table or
  column appears as removed and added.
- Text is rendered with the bundled Liberation Sans font. Characters it does not
  cover (for example CJK) are not drawn correctly.
- The migrations run inside the job, like any other code in the pull request.
  `pull_request` runs from forks already run the fork's code with a read-only
  token.

## How it works

1. Find the merge commit's first parent with git (fetching it if the checkout is
   too shallow) and the tree SHAs of the migrations directory at both commits.
2. If the existing comment's marker has the same tree SHAs, stop.
3. Apply each side's `.sql` files to an empty SQLite database and read the
   schema from `PRAGMA table_info`, `foreign_key_list`, `index_list` and
   `index_info`.
4. Diff the two schemas, choose the tables to draw, and build Graphviz DOT with
   HTML-like labels.
5. Lay out with [`@viz-js/viz`](https://github.com/mdaines/viz-js) (Graphviz
   compiled to WebAssembly) and rasterize with
   [`@resvg/resvg-wasm`](https://github.com/thx/resvg-js). Everything runs inside
   Node; no system Graphviz or fonts are used.
6. Upload both PNGs with [`@actions/artifact`](https://github.com/actions/toolkit/tree/main/packages/artifact)
   (the version `actions/upload-artifact` v7.0.2 uses, with `skipArchive`), then
   write the comment.

## Development

```sh
npm ci
npm test                 # unit tests (node:test)
npm run build            # bundle into dist/ with esbuild; commit dist/
npm run render-local -- demo/migrations path/to/other/migrations out/   # draw two local directories
```

Requires Node.js 22.13 or later (`node:sqlite`). The action itself runs on the
`node24` runtime.

`dist/` contains the bundle, the resvg WebAssembly file and the fonts.

`npm audit` reports moderate advisories for `glob` and `minimatch` through
`@actions/artifact` → `archiver`. `actions/upload-artifact` ships the same
dependencies. This action does not create zip archives, and it never passes
user input to those packages.

## Demo

[`demo/migrations`](demo/migrations) holds the schema of a fictional lending
library, and [`.github/workflows/demo.yml`](.github/workflows/demo.yml) runs the
action on it for pull requests to this repository.

## License

MIT. The bundled Liberation Sans fonts are under the SIL Open Font License 1.1
([`fonts/OFL.txt`](fonts/OFL.txt)). The bundled npm packages keep their own
licenses (MIT, Apache-2.0 and similar); the license comments esbuild extracted
are in [`dist/index.js.LEGAL.txt`](dist/index.js.LEGAL.txt).
