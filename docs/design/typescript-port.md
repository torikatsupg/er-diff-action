---
id: DESIGN-0001
title: TypeScript への書き換えとモジュールの構成
status: accepted
pair: standalone
pair_reason: 外から見える振る舞いは危ない変更の一覧の見直しだけで、仕様は Issue #2・#5 にある
---

# TypeScript への書き換えとモジュールの構成

## 1. 目的とスコープ

`src/` は TypeScript で書き、`docs/coding-standards.md` に合わせて関心ごとのディレクトリに分ける（Issue #5）。振る舞いは書き換え前の JavaScript 版と同じにする。例外は §3 の危ない変更の一覧だけである。

## 2. 依存の向き

依存の向きは `index.ts → run.ts → action・git・comment・diagram → diff → schema → utils` の一方向にする。細かいルールは `.dependency-cruiser.cjs` が持つ。

- `src/schema` はデータベースに migration を流し、共通の形（`src/schema/type.ts`）に読む。
- `src/diff` は 2 つのスキーマを比べ、変更と危ない変更を求める。
- `src/diagram` は図の対象を選び、DOT を組み立て、PNG に描く。
- `src/comment` はコメントの本文と目印を作る。GitHub には書かない。
- `src/git` は git でファイルを並べて読む。SQL は読まない。
- `src/action` は GitHub Actions の入力・コメントの読み書き・artifact を受け持つ。`@actions/*` を import してよいのは `src/action`・`src/run.ts`・`src/index.ts` だけである。

`src/run.ts` と `src/index.ts` は I/O のつなぎなので、単体のテストを置かない。ビルドした `dist/` を通しで動かして確かめる。

## 3. 危ない変更の一覧

`src/diff/risk.ts` の `findRisks` が返す。書き換え前の JavaScript 版から、次の 3 点を変えた。

- 既存のカラムを NOT NULL にする変更は、既定値があっても出す。既定値は既存の行の NULL を埋めないため。
- 主キーの変更（カラムの組が変わる）を出す。
- CHECK 制約・ビュー・トリガーなど図に描かないものの、定義の変更を出す。

## 4. やらないこと

- 振る舞いの変更（§3 を除く）。図の見た目と目印の形式は変えない。目印の版（`src/comment/const.ts` の `FORMAT`）だけを上げ、既存のコメントを描き直させる。
- torioki-yoyaku の `tooling/conventions`（AST で規約を確かめる自前のチェック）の取り込み。この規模では Biome・GritQL・dependency-cruiser・knip で足りる。
- モノレポ（turbo・ワークスペース）への分割。1 つの Action なので 1 つのパッケージにする。
