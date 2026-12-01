---
id: DESIGN-0001
title: TypeScript への書き換えとモジュールの構成
status: accepted
pair: standalone
pair_reason: 外から見える振る舞いは危ない変更の一覧の見直しだけで、仕様は Issue #2・#5 にある
---

# TypeScript への書き換えとモジュールの構成

## 1. 目的とスコープ

`src/` の JavaScript を TypeScript に書き換える（Issue #5）。あわせて、torioki-yoyaku の規約（`docs/coding-standards.md`）に合わせて関心ごとのディレクトリに分ける。振る舞いは JS 版と同じにする。例外は §5 の危ない変更の一覧の見直しだけである。

## 2. 依存の向き

依存の向きは `index.ts → run.ts → action・git・comment・diagram → diff → schema → utils` の一方向にする。細かいルールは `.dependency-cruiser.cjs` が持つ。

- `src/schema` はデータベースに migration を流し、共通の形（`src/schema/type.ts`）に読む。
- `src/diff` は 2 つのスキーマを比べ、変更と危ない変更を求める。
- `src/diagram` は図の対象を選び、DOT を組み立て、PNG に描く。
- `src/comment` はコメントの本文と目印を作る。GitHub には書かない。
- `src/git` は git でファイルを並べて読む。SQL は読まない。
- `src/action` は GitHub Actions の入力・コメントの読み書き・artifact を受け持つ。`@actions/*` を import してよいのは `src/action`・`src/run.ts`・`src/index.ts` だけである。

## 3. 契約

並列に書くため、モジュールの間で使う型と公開の関数を先に決める。型は各ディレクトリの `type.ts` にあり、ここには関数の形だけを書く。

### 3.1 src/schema（作業 A）

- `load.ts`: `loadSchema(dialect: Dialect, files: readonly MigrationFile[]): Promise<Schema>`。流せないファイルがあれば `MigrationError`（`migrationError.ts`）を投げる。
- `sqlite.ts`: `loadSqlite(files)`。`postgres.ts`: `loadPostgres(files)`。どちらも `load.ts` だけが使う。
- `sql.ts`: SQL の字句の読み取り（文への分割・CHECK の式・対応する括弧）。`sqlite.ts`・`renames.ts` が使う。
- `renames.ts`: 次の 2 つ。
  - `findRenames(files, dialect): Rename[]`
  - `filterEffectiveRenames(renames, before, after): Rename[]`
- 契約として先に置いたもの: `type.ts`・`const.ts`・`name.ts`・`schema.ts`・`migrationError.ts`。

### 3.2 src/diff（作業 B）

- `cardinality.ts`: `deriveRelationEnds(table, fk): RelationEnds`。
- `keys.ts`: `buildKeyLabels(table): KeyLabels`。
- `diff.ts`: 次の 3 つ。
  - `diffSchemas(before, after): SchemaDiff`
  - `applyRenames(before, renames): Schema`
  - `describeIndex(index): string`
- `risk.ts`: `findRisks(before, after, diff): Risk[]`。
- 契約として先に置いたもの: `type.ts`・`const.ts`。

### 3.3 src/diagram（作業 C）

`const.ts`（`SCOPE`・`EDGE_STYLE`・`DIRECTION`）と `type.ts` は、D の入力の読み取りも使うので契約として先に置いた。

- `select.ts`: `selectTables(before, after, diff, scope): Set<string>`（`nameKey` の名前）。
- `dot.ts`: `buildDot(options): string`。options は `before`・`after`・`diff`・`selected`・`title`・`edgeStyle`・`direction`・`collapse` と、内部用の `lineLabels`。
- `render.ts`: `createRenderer(assets): Promise<Renderer>`。`Renderer` は `renderSvg(dot)`・`measurePng(svg)`・`renderPng(svg)` を持つ。
- 色などの描画の定数は `const.ts` に足した。`dot.ts` の内部で使う型（`Row`・`TableNode`・`EdgePlan`）は `type.ts` に足した。
- DOT は JS 版と同じ文字列になる。デモの migration で、向き・線の引き方・折りたたみ・線の名前の組み合わせを JS 版と突き合わせて確かめた。

### 3.4 src/git・src/comment・src/action（作業 D）と入口（作業 C）

- `git/git.ts`: `runGit(cwd, args)`・`listParents(cwd, commit)`。
- `git/files.ts`: `listFiles`・`selectFiles`・`readFiles`・`buildFingerprint`・`isSameFileList`。glob と並べ方は別のモジュールに置く。
- `comment/marker.ts`: `formatMarker`・`parseMarker`・`isUpToDate`・`buildExpiry`。
- `comment/body.ts`: `buildChangesBody`・`buildNoChangesBody`・`buildConflictBody`・`buildErrorBody`。
- `action/inputs.ts`: `readInputs()`。`action/comment.ts`: `findComment`・`writeComment`。`action/artifact.ts`: `uploadImage`。
- 作業 C が書く入口: `run.ts` の `run(assets)`、dist の入口の `index.ts`、`scripts/build.ts`・`scripts/renderLocal.ts`。スクリプトは型の除去だけで動くので、`node scripts/build.ts` のように直接実行する。`run.ts` と `index.ts` は I/O のつなぎなので、単体のテストを置かず、ビルドした dist での通しで確かめる。

## 4. 進め方

作業の間の依存に合わせて、次の順に進める。各作業は自分の Boundary の外を編集しない。

1. 作業 A（`src/schema`）。B・C・D のテストは、SQL からスキーマを作るので A に依存する。
2. 作業 B（`src/diff`）と作業 D（`src/git`・`src/comment`・`src/action`）を並列に進める。D のテストは、差分の値を手で組み立てて B に依存しない。
3. 作業 C（`src/diagram` と `src/run.ts`・`src/index.ts`・`scripts/`）。図の組み立ては B の関数を使い、`run.ts` は全部をつなぐ。
4. 統合はメインのセッションが行う。古い JS の削除・`package.json` の scripts・dist・CI である。

## 5. 危ない変更の一覧の見直し

作業 B が `risk.ts` に入れる。

- 既存のカラムを NOT NULL にする変更は、既定値があっても出す。既定値は既存の行の NULL を埋めないため。
- 主キーの変更（カラムの組が変わる）を出す。
- CHECK 制約・ビュー・トリガーなど図に描かないものの、定義の変更を出す。

## 6. File Structure Plan

| ファイル | 操作 | 作業 |
| --- | --- | --- |
| `src/utils/types.ts` | 新規（済み） | 契約 |
| `src/schema/{type,const,name,schema,migrationError}.ts` | 新規（済み） | 契約 |
| `src/schema/{load,sqlite,postgres,sql,renames}.ts` とテスト | 新規 | A |
| `src/diff/{type,const}.ts` | 新規（済み） | 契約 |
| `src/diff/{cardinality,keys,diff,risk}.ts` とテスト | 新規 | B |
| `src/diagram/*.ts` とテスト | 新規 | C |
| `src/git/*.ts`・`src/comment/*.ts`・`src/action/*.ts` とテスト | 新規 | D |
| `src/diagram/{const,type}.ts`・`src/testing.ts` | 新規（済み） | 契約 |
| `src/run.ts`・`src/index.ts` | 新規 | C |
| `scripts/build.ts`・`scripts/renderLocal.ts` | 新規 | C |
| `src/*.js`・`src/dialects/*.js`・`test/*.js`・`scripts/*.mjs` | 削除 | 統合 |
| `package.json`・`.github/workflows/*`・`dist/`・`README.md` | 更新 | 統合 |

## 7. やらないこと

- 振る舞いの変更（§5 を除く）。図の見た目と目印の形式は変えない。目印の版（`FORMAT`）だけを上げ、既存のコメントを描き直させる。
- torioki-yoyaku の `tooling/conventions`（AST で規約を確かめる自前のチェック）の取り込み。この規模では Biome・GritQL・dependency-cruiser・knip で足りる。
- モノレポ（turbo・ワークスペース）への分割。1 つの Action なので 1 つのパッケージにする。
