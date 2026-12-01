# Project Constitution (Project-specific)

> このファイルはプロジェクト固有の不変原則を書く場所である。共通の原則は claude-dev-framework（cdf）の plugin が注入する。

<!-- BEGIN resident -->
<!-- END resident -->

## 5. コード構成の不変ルール

1. この Action は 1 つのパッケージにする。依存の向きは `docs/design/typescript-port.md` の §2 に従い、`.dependency-cruiser.cjs` が落とす。
2. 図と危ない変更の一覧は、データベースが返すスキーマを正とする。名前からの推定と設定ファイルでの宣言は作らない。例外は migration に書かれた `ALTER TABLE ... RENAME TO` だけである。
3. まとめて re-export するファイル（バレル）を作らない。

## 6. セキュリティ原則

1. PR の中身（ファイル名・テーブル名・SQL）をシェルに渡さない。git は引数の配列で呼ぶ。
2. 名前は、図とコメントへ入れる前にエスケープする。画像は PNG だけを出し、SVG を外に出さない。
3. 権限は `contents: write` と `pull-requests: write` だけにする。`contents: write` は `refs/er-diff-action/` の ref に画像を書くためだけに使う（`docs/design/image-ref.md`）。ほかの ref に書く経路は作らない。token は入力 `github-token` で受け取り、既定は `github.token` とする。
4. torioki-yoyaku のスキーマやテーブルの名前を、このリポジトリに入れない。

## 7. 品質ゲート

1. 変更を出す前に `pnpm run check` を通す。中身は lint（Biome・dependency-cruiser・knip・textlint）、型検査、テスト、ビルドである。CI も同じものを走らせ、`dist/` がビルドの結果と一致することを確かめる。

## 8. プロジェクト固有の運用ルール

1. コミットメッセージは日本語の conventional 形式（`feat:`・`fix:`・`refactor:`・`chore:` など）で書く。
2. README と PR に書くコメントの本文は英語にする。
