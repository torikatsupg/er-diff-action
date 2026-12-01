---
id: DESIGN-0002
title: ER 図の PNG を専用ブランチに置いてコメントに埋め込む
status: accepted
pair: standalone
pair_reason: 外から見える振る舞いの変更は Issue #8 にあり、利用者向けの説明は README に書く
---

# ER 図の PNG を専用ブランチに置いてコメントに埋め込む

## 1. 目的とスコープ

PR のコメントの中に ER 図を画像として表示する（Issue #8）。workflow の artifact へのリンクは、クリックしないと見えず、ログインが要り、画像として埋め込めない。そこで PNG をリポジトリの専用ブランチに置き、コメントでは `<img>` として載せる。ブランチの名前は入力の `image-branch` で決め、既定は `er-diff-images` とする。

利用者のワークフローには `contents: write` が要る。この権限で増える脅威と対策は「脅威モデル」節に書く。

## 2. ブランチの中身

ブランチの tip は親を持たない 1 つの commit で、tree の直下に PNG だけを並べる。ディレクトリは作らない。ファイル名は `<期限>-pr<PR の番号>-<id>-<key の先頭 16 文字>.png` である。`src/action/imageBranch.ts` の `buildImageFileName` が組み立て、`IMAGE_FILE_NAME`（`src/action/const.ts`）で確かめる。

- 期限は、目印（`src/comment/marker.ts`）の `expires` と同じ時刻を、記号を除いて書いたものである（`20261208T100000Z`）。画像を消すかどうかは、ファイル名の期限だけで決める。ジョブごとに `retention-days` が違っても、ほかのジョブの画像を早く消さない。
- key は `buildFingerprint` の値で、migration・入力・`FORMAT` のどれかが変わると変わる。push し直して図が変われば、ファイル名も変わる。
- 同じ PR と id の古い版も、期限まで消さない。並んで走った古い run が後からコメントを書き戻すと、そのコメントは古い版を指すからである。

commit のメッセージは `IMAGE_COMMIT_MESSAGE` に固定する。tip がこのメッセージを持ち、親が 1 つ以下で、tree がこの形の名前の blob だけからなるとき、ブランチを Action のものとみなす。それ以外のブランチには書かない。

## 3. 更新の手順

GitHub の REST API は、fast-forward でない ref の更新に、更新前の値を条件として付けられない。`force: true` は無条件に上書きする。条件付きで書けるのは、fast-forward の更新（`force: false`）と、ref の作成（すでにあれば失敗する）だけである。

そこで、親を持つ tip を「更新中」のしるし（ロック）にする。ロックは fast-forward で取るので、取れるのは 1 つのジョブだけである。ロックの間はほかのジョブが書かないので、続けて親の無い commit へ `force: true` で上書きしても、ほかのジョブの画像を落とさない。

`publishImage` は次の手順で書く。

1. ref を読む。無ければ手順 5 へ進む。
2. tip の commit と tree を読む。Action のものでなければ書かず、artifact を使う（§5）。
3. tip が親を持ち、commit の時刻から `LOCK_TTL_MS` が経っていなければ、ほかのジョブが更新中である。待ってから手順 1 に戻る。`LOCK_TTL_MS` を過ぎたロックは、途中で止まったジョブが残したものとみなし、手順 4 へ進む。
4. 期限を過ぎたファイルを除き、新しい PNG を足した tree を作る。この tree で、tip を親にした commit（ロック）と、親の無い commit を作る。ref をロックへ fast-forward で動かし、続けて親の無い commit へ `force: true` で動かす。fast-forward が失敗したら、ほかのジョブが先に動かしたので、待ってから手順 1 に戻る。
5. ref が無ければ、新しい PNG だけの tree で親の無い commit を作り、ref を作る。作成が失敗したら、ほかのジョブが先に作ったので、待ってから手順 1 に戻る。
6. ref を読み直し、tip の tree に自分のファイルがあることを確かめる。無ければ待ってから手順 1 に戻る。

手順 1 からやり直す回数は `MAX_PUBLISH_ATTEMPTS` で打ち切る。待つ時間は `RETRY_DELAY_MS` に乱数を足したもので、同時に再開したジョブがまたぶつかるのを避ける。

この手順で、ブランチには期限内の画像だけが残り、履歴は 1 つの commit に保たれる。画像は書くたびに blob として送るので、ブランチの大きさは期限内の画像の合計になる。

## 4. URL

画像の URL は `<server>/<owner>/<repo>/raw/<branch>/<ファイル名>` である。`src/action/imageBranch.ts` の `buildImageUrl` が組み立てる。

- commit の SHA ではなくブランチ名で指す。tip は書くたびに別の commit に替わるが、ファイルは期限まで tree に残るので、URL は期限まで読める。
- `raw.githubusercontent.com` の URL は使わない。private リポジトリの画像がコメントで表示されない。`github.com` の URL は、GitHub が camo を通さずそのまま `<img src>` にするので、閲覧者自身の権限で読める。
- ファイル名に key が入るので、図が変われば URL も変わる。ブラウザに残った古い図は出ない。

## 5. artifact に戻る条件

次のどれかに当たると、`publishImage` は `core.warning` で理由を出して `null` を返し、`src/run.ts` が今までどおり artifact に置いてリンクする。ジョブは失敗させない。

- GitHub API が HTTP のエラーを返した。fork からの PR の読み取り専用の token、`contents: write` の無い token、force push を禁じるブランチ保護、API の障害がこれに当たる。
- 既にあるブランチが Action のものでない（§2）。
- 競合とロックの待ちで、`MAX_PUBLISH_ATTEMPTS` に達した。

HTTP のエラーでない例外はコードの誤りなので、投げ直してジョブを失敗させる。

`image-branch` が名前の規則に合わないか、default branch・PR の base と同じなら、`assertImageBranch` が書く前にジョブを失敗させる。書けない状況ではなく設定の誤りであり、黙って artifact を使うと気づかれないからである。

名前の規則は `src/action/const.ts` の `BRANCH_NAME` が持ち、英数字・`.`・`_`・`-` からなる区切りを `/` でつないだ名前だけを通す。`..` を含む名前、`refs/` から始まる名前、`.lock` か `.` が末尾に付く区切り、`HEAD` は通さない。

## 6. コメントの本文

- 画像をブランチに置けたら、`<a href="URL"><img src="URL" alt="ER diagram" width="W" height="H"></a>` を 1 行だけ載せる。
- artifact に戻ったら、`[ER diagram](URL)` のリンクを 1 行だけ載せる。種類は `src/comment/const.ts` の `IMAGE_KIND` で渡す。
- 埋め込む図は、縦横比を保って `IMAGE_BOX`（幅 800、高さ 360）に収まる大きさで表示し、小さい図は拡大しない。GitHub はコメントの `style` 属性を消すので、大きさは `width` と `height` の属性で指定する。リンクを開くと原寸の PNG が見える。
- 幅の上限は、PR のサイドバーの横にあるコメント欄の幅（約 850px）より小さくする。GitHub が画像に付ける `max-width: 100%` で幅だけが縮むと、高さが固定のまま縦横比が崩れるからである。
- 色の凡例の段落と、画像の期限の文は載せない。図の読み方は README の「The diagram」節にある。
- 期限を過ぎた画像は、次の push か再実行で描き直される。それまでは画像が表示されず、alt の「ER diagram」が出る。
- 振る舞いが変わるので、`src/comment/const.ts` の `FORMAT` を上げ、既存のコメントを描き直させる。

## 7. モジュール

依存の向きは DESIGN-0001（`typescript-port.md`）の §2 に従う。

- ブランチへの書き込みは `src/action/imageBranch.ts` に置く。GitHub API を触るのは `src/action` だけである。
- `src/comment/body.ts` は、画像の種類と URL だけを受け取り、置き場所を知らない。
- `src/run.ts` は `assertImageBranch` で入力を確かめる。`publishImage` が `null` を返したら、`src/action/artifact.ts` の `uploadImage` を呼ぶ。

## 8. やらないこと

- git CLI での push。ランナーの git の設定に token を置かずに済む。
- 画像のブランチ以外の ref への書き込み。
- 描画と書き込みのジョブの分離。PR の SQL を流すジョブに書き込みの token を渡さずに済むが、利用者のワークフローに 2 つのジョブと artifact の受け渡しが要る。TM1 で受け入れる。
- 画像を書かない設定（常に artifact にする入力）。`contents: write` を渡さなければ、警告を出して artifact に戻る。
- 図の見た目の変更と、図への凡例の追加。

## 脅威モデル

この設計は、Action の token に `contents: write` を持たせ、リポジトリのブランチに書く。権限、出力先、入力経路（`image-branch` と既存のブランチの中身）が変わるので、脅威モデルを置く。PR の SQL を読んでデータベースに流す部分の脅威は DESIGN-0001 の脅威モデルにあり、ここでは重ねない。

### 資産

| 資産 | 守る性質 | 置き場所 |
| --- | --- | --- |
| `GITHUB_TOKEN` の `contents: write` | 完全性 | ジョブの `permissions`、Action のプロセス |
| リポジトリのブランチ（default branch と PR のブランチ） | 完全性 | GitHub |
| 画像のブランチの中身 | 完全性・可用性 | GitHub |
| 図の画像 | 機密性 | 画像のブランチ |

### 信頼境界

| ID | 境界 | 越えるデータ | 向き |
| --- | --- | --- | --- |
| B1 | PR → Action のプロセス | migration の SQL（書き込みの token と同じプロセスで流れる） | 内向き |
| B2 | ワークフローの入力 → Action | `image-branch` の名前 | 内向き |
| B3 | 画像のブランチ → Action | tip の commit、tree のファイル名 | 内向き |
| B4 | Action → GitHub の Git Data API | PNG、tree、commit、ref の更新 | 外向き |
| B5 | 画像のブランチ → 閲覧者のブラウザ | PNG | 外向き |

### 脅威と対策

| ID | 境界 | 分類 | 脅威 | 対策 | 原則 | 残るリスク |
| --- | --- | --- | --- | --- | --- | --- |
| TM1 | B1 | E | PR の SQL から、同じプロセスにある書き込みの token を読み、default branch などを書き換える | SQL はファイル・ネットワーク・環境変数に届かない所で流す（DESIGN-0001 の TM1・TM2）。fork の PR は読み取り専用の token になる。`pull_request_target` を勧めない | P1, P3 | エンジンの穴で抜けられると token が渡る。同じリポジトリから PR を出せる人は書き込み権を既に持つので受け入れる。default branch の保護は利用者に任せる |
| TM2 | B2 | T | `image-branch` に既存のブランチを指定させ、その履歴を親の無い commit で消させる | `assertImageBranch` が名前の規則と、default branch・PR の base・`HEAD` との一致を拒む。Action のものでないブランチには書かない（§2） | P4, P8 | Action のものに見せかけたブランチは上書きする。そう作れる人は書き込み権を既に持つ |
| TM3 | B4 | E | 画像のブランチ以外の ref を書き換える | ref の名前は `imageBranch.ts` で `image-branch` からだけ組み立て、使う API は blobs・trees・commits・refs に限る | P1, P5 | token 自体はほかの ref も書ける。GitHub の権限は ref ごとに絞れない |
| TM4 | B4 | T | 並んで走るジョブが、互いの画像を消すか上書きする | §3 の手順。ロックを fast-forward で取り、競合したら読み直す。最後に自分のファイルを確かめる | P4, P6 | 止まったジョブのロックを `LOCK_TTL_MS` 後に引き継いだ直後に、止まっていたジョブの `force: true` が届くと画像が消える。API の応答がそれだけ遅れたときに限るので受け入れる |
| TM5 | B3 | T | ファイル名や PR の番号・id に細工をして、tree の別の場所に書かせる | ファイル名は検証済みの id・整数の PR 番号・16 進の key・期限だけから作り、`IMAGE_FILE_NAME` で確かめる。`/` を含まない | P8 | なし |
| TM6 | B3 | T | 書き込み権を持つ人が、画像のブランチに PNG 以外のファイルや別の履歴を置く | Action のものでないブランチには書かず、artifact に戻る | P4, P8 | 書き込み権を持つ人はブランチを消せるので、画像を表示させないことはできる。受け入れる |
| TM7 | B4 | D | 画像と履歴が溜まり、ブランチとリポジトリが伸び続ける | 期限を過ぎた画像を消し、履歴を 1 commit に作り直す（§3） | P2 | 期限内の画像の数は run の数に比例する。期限は `retention-days` で縮められる |
| TM8 | B5 | I | 画像が、artifact より広い範囲に見える | 受け入れる | — | public リポジトリでは、ログインしなくても誰でも画像を読める。図は PR の migration から作り、PR を読める人には既に見えている |
| TM9 | B4 | I | 期限で消した画像が読める | 受け入れる | — | tree から消した画像と捨てた commit は、GitHub が消すまで SHA で読める。読めるのはリポジトリを読める人だけである |
| TM10 | B4 | R | 履歴を作り直すので、誰がいつ画像を書いたかがブランチに残らない | 受け入れる | — | 書いた run はコメントの run の URL と Actions のログで追える |

当たらなかった分類は次の通りである。

- B1 の S・T・R・I・D: DESIGN-0001 の脅威モデルで扱う。
- B2 の S・R・I・D・E: 入力はワークフローのファイルにあり、書けるのはリポジトリの書き込み権を持つ人だけである。
- B3 の S・R・I・D・E: 読んだ内容から書くのは、自分の画像と期限内の画像のファイル名だけである。
- B4 の S: 書き込みの認証は GitHub が token で行う。
- B5 の S・T・R・D・E: 画像の配信は GitHub が閲覧者の権限で行う。

## File Structure Plan

| ファイル | 変更 |
| --- | --- |
| `src/action/imageBranch.ts` | 新規。`assertImageBranch`・`publishImage` |
| `src/action/imageBranch.test.ts` | 新規。Octokit を差し替えたテスト |
| `src/action/const.ts`・`src/action/type.ts` | ブランチ名の規則、ファイル名の形、ロックと再試行の定数、型 |
| `src/action/inputs.ts`・`src/action/inputs.test.ts` | 入力 `image-branch` |
| `src/comment/body.ts`・`src/comment/body.test.ts`・`src/comment/const.ts`・`src/comment/type.ts` | 画像の埋め込み、凡例と期限の文の削除、`FORMAT` |
| `src/run.ts` | ブランチへの書き込みと artifact への戻り |
| `action.yml`・`README.md`・`.github/workflows/demo.yml` | 入力、権限、fork の PR のときの挙動 |
| `docs/constitution.project.md`・`docs/design/typescript-port.md` | 権限の原則と DESIGN-0001 の TM7 |
| `dist/` | ビルドし直す |
