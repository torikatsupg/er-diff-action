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
- `src/action` は GitHub Actions の入力・コメントの読み書き・画像の ref（DESIGN-0002）を受け持つ。`@actions/*` を import してよいのは `src/action`・`src/run.ts`・`src/index.ts` だけである。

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

## 脅威モデル

この設計は、PR 由来の SQL を読み、データベースに流し、結果を PR のコメントに書く。入力経路、出力先、権限のどれにも触れるので、脅威モデルを置く。プロジェクトの原則は `docs/constitution.project.md` の「セキュリティ原則」節にあり、ここでは重ねて書かず、TM ごとの対策から参照する。

### 資産

| 資産 | 守る性質 | 置き場所 |
| --- | --- | --- |
| ランナーのファイルシステムと環境変数（`GITHUB_TOKEN` を含む） | 機密性・完全性 | GitHub Actions のランナー |
| `GITHUB_TOKEN` の権限 | 完全性 | ジョブの `permissions` |
| PR のコメント欄 | 完全性 | GitHub |
| ジョブの実行時間 | 可用性 | ランナー |

### 信頼境界

| ID | 境界 | 越えるデータ | 向き |
| --- | --- | --- | --- |
| B1 | PR（リポジトリのファイル、ブランチ） → ランナー上の Action | migration の SQL、ファイル名、コミット SHA | 内向き |
| B2 | Action → データベースエンジン | migration の SQL | 内向き |
| B3 | Action → PR のコメント・画像の ref | テーブル名などの名前、PNG、エラーの文面 | 外向き |
| B4 | GitHub のコメント欄 → Action | 既存のコメントの本文と投稿者 | 内向き |

PR の SQL、ファイル名、SHA は、ランナー上でも信頼しない。B1 から先は、すべて検証するか、権限の無い場所で扱う。

### 脅威と対策

| ID | 境界 | 分類 | 脅威 | 対策 | 原則 | 残るリスク |
| --- | --- | --- | --- | --- | --- | --- |
| TM1 | B2 | T | SQLite の `ATTACH` や `VACUUM ... INTO` で、ランナー上の任意のファイルを書き換えられる | DB をインメモリにする。`src/schema/sqlite.ts` の `applySql` が文ごとに `ATTACH` と `VACUUM ... INTO` を拒否する。文の切れ目は SQLite 自身の `sourceSQL` で求めるので、引用符の細工で隠せない | P3, P4, P8 | 文の切れ目を `node:sqlite` の `sourceSQL` の挙動に頼る。Node が更新されて挙動が変わると拒否が抜ける。`src/schema/load.test.ts` のテストで確かめ続ける。`ATTACH` と `VACUUM` を綴らない SQL は検査せずに流す |
| TM2 | B2 | E | PostgreSQL の SQL でランナーのファイルやプロセスに触れられる | PostgreSQL の SQL は `src/schema/postgres.ts` の `loadPostgres` が PGlite（WASM、プロセス内の仮想 FS）で流す。ランナーのファイルシステムとネットワークに届かない | P1, P3 | 仮想 FS が前提であり、SQL 側の拒否は持たない。PGlite が実ファイルに触れる機能を足したときに崩れる |
| TM3 | B1 | E | ファイル名や SHA に細工をして、git の引数やシェルのコマンドとして実行される | `src/git/git.ts` の `runGit` は `execFile` に引数の配列で渡し、シェルを使わない。SHA は `assertObjectId` で完全なオブジェクト ID だけを通し、オプションや ref にならないようにする。原則は `docs/constitution.project.md` の 1 | P5, P8 | なし |
| TM4 | B3 | T | テーブル名やカラム名に細工をして、DOT・HTML・Markdown の構造を壊し、コメントに偽のリンクやメンションを入れる | `src/diagram/dot.ts` の `escapeDotString` と `escapeHtml` で DOT に入れる前に、`src/comment/body.ts` の `escapeMarkdown`・`escapeHtml`・`escapeCode` でコメントに入れる前に名前をエスケープする。原則は `docs/constitution.project.md` の 2 | P3, P8 | なし |
| TM5 | B3 | I | 図から SVG や内部の文面が外に出て、スクリプトの混入や情報の漏えいにつながる | Graphviz と resvg は WASM でプロセス内に閉じ、`src/diagram/render.ts` が PNG だけを出す。SVG はプロセスの外に出ない | P5, P3 | なし |
| TM6 | B3 | I | エラーの文面にランナーの内部の情報が混ざり、コメントに載る | 載せるのは migration のファイル名とエンジンのエラーの文面だけにし、`src/comment/body.ts` が長さを `MAX_ERROR_DETAIL` で切り、HTML をエスケープする | P5 | エンジンのエラーの文面はそのまま載るので、PR の SQL に書かれた文字列は読める。SQL は PR の作者自身が書いたものなので受け入れる |
| TM7 | B3 | E | Action の権限で、リポジトリの書き込みやほかの PR への操作ができてしまう | 権限は `contents: write` と `pull-requests: write` だけにし、書く ref は `refs/er-diff-action/` の下だけにする（DESIGN-0002 の TM1〜TM3）。PAT の入力を作らず、`pull_request_target` を使わない。原則は `docs/constitution.project.md` の 3 | P1, P2 | `pull-requests: write` で同じ PR のコメントは書けるので、コメントの書き換えは TM8 の対策に頼る |
| TM8 | B4 | S | 人が目印を含むコメントを書いて、bot のコメントになりすまし、図の更新を止めたり、他人のコメントを書き換えさせたりする | `src/action/comment.ts` が、投稿者が bot のコメントで、本文に目印があるものだけを自分のコメントとして扱う | P6, P8 | 別の bot が同じ目印を書くと誤認する。目印の ID は Action ごとに分けているので受け入れる |
| TM9 | B2 | D | 終わらない SQL（再帰 CTE など）や巨大な SQL で、ジョブの時間やメモリを使い切る | 入力は `max-tables` と `max-pixels` で図の大きさを抑え、`src/git/const.ts` の `MAX_BUFFER` で git の出力を抑える。SQL の実行そのものには、時間やメモリの上限を持たない（`node:sqlite` が上限を設定する手段を持たない） | P5 | 受け入れる。影響は PR を出した本人のジョブが遅くなるか落ちることに限られ、ランナーはジョブの終了で捨てられる。ジョブのタイムアウトは利用側のワークフローで決める |

当たらなかった分類は次の通りである。

- B1 の S・R・I: 入力はリポジトリの内容で、認証は GitHub が行う。操作は PR とコメントに残る。
- B2 の S・R・I: プロセス内の呼び出しで、扱うのは PR の SQL だけである。
- B3 の S・R・D: 書き先は同じ PR のコメントで、Action の書き込みは GitHub の履歴に残る。
- B4 の T・R・I・D: 読むだけで、書き換えない。
