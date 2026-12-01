---
id: DESIGN-0002
title: ER 図の PNG を独自の ref に置いてコメントに埋め込む
status: accepted
---

# ER 図の PNG を独自の ref に置いてコメントに埋め込む

## 1. 目的とスコープ

PR のコメントの中に ER 図を画像として表示する（Issue #8）。PNG をリポジトリの独自の ref に置き、コメントでは `<img>` として載せる。

利用者のワークフローには `contents: write` が要る。この権限で増える脅威と対策は「脅威モデル」節に書く。

## 2. 置き方

画像 1 枚に ref を 1 つ作る。ref は `refs/er-diff-action/<名前>` である。接頭辞は `src/action/const.ts` の `IMAGE_REF_PREFIX` に固定する。refs/heads と refs/tags の外にあるので、ブランチの一覧にも通常の clone にも出ない。

名前は `<期限>-pr<PR の番号>-<id>-r<run の ID>-<attempt>` である。例えば `20261208T100000Z-pr12-sqlite-r123456-1` になる。形は `IMAGE_REF_NAME` が決める。

- 期限は目印（`src/comment/marker.ts`）の `expires` と同じ時刻を、記号を除いて書いたものである。
- run の ID と attempt は、同じ PR と id の画像のうち、どれが先に書かれたかを決める。run の ID は後に作った run ほど大きい。

ref が指すのは、PNG 1 枚だけを持つ親の無い commit である。ファイル名は `pr<PR の番号>-<id>.png` にする。

## 3. 書く手順と掃除

`src/action/imageRef.ts` の `publishImage` が次の順で書く。

1. blob、tree、親の無い commit を作り、`createRef` で ref を作る。
2. `listMatchingRefs` で `refs/er-diff-action/` の ref を並べ、次のどちらかに当たる ref を消す。消すときの 404 と 422 は、ほかのジョブが先に消したものとして無視する。
   - 名前の期限を過ぎている。
   - PR と id が自分と同じで、run の ID と attempt が自分より小さい。
3. `<server>/<owner>/<repo>/raw/<commit の SHA>/<ファイル名>` を URL として返す。

消す ref は、名前の形に合い、上の 2 条件のどちらかに当たるものだけである。自分より後の run の ref は、そのコメントが既にその画像を指している場合があるので残す。

並んで走るジョブ（同じ PR の SQLite と PostgreSQL、別の PR）は別の名前の ref を作るので、排他なしで並んで走れる。ref は作るだけで更新しないので、既にある ref は上書きされない。

一覧と削除が HTTP のエラーで失敗したら、警告を出して掃除をやめ、画像の URL は返す。古い画像が残るだけで、コメントは表示できるからである。

## 4. URL

- commit の SHA で指す。run ごとに commit が変わるので、push し直すと URL も変わり、ブラウザに残った古い図は出ない。
- `github.com` の `raw` の URL は、GitHub が camo を通さずそのまま `<img src>` にするので、閲覧者自身の権限で読める。

## 5. 書けないとき

画像を置けないときは、`publishImage` が `core.warning` で詳しい理由をログに出す。URL の代わりに、理由（`src/comment/const.ts` の `IMAGE_FAILURE`）を返す。コメントは図の無いものになり、ジョブは成功のまま終わる。

| 理由 | 当たる場合 |
| --- | --- |
| `NO_PERMISSION` | GitHub API が 403 か 404 を返した。fork からの PR の読み取り専用の token と、`contents: write` の無い token |
| `ERROR` | GitHub API がそのほかの HTTP のエラーを返した |

目印の状態は `STATE.NO_IMAGE` にする。`isUpToDate` はこの状態を古いとみなすので、権限を直して再実行すれば、migration が同じでも図を描き直す。

HTTP のエラーでない例外はコードの誤りなので、投げ直してジョブを失敗させる。

## 6. コメントの本文

- 画像を置けたら、`<a href="URL"><img src="URL" alt="ER diagram" width="W" height="H"></a>` を 1 行だけ載せる。
- 書けなかったら、図の位置に、直し方を書いた 1 行を載せる（`src/comment/body.ts` の `describeImageFailure`）。`NO_PERMISSION` なら、workflow に `contents: write` が要ることを書く。
- 埋め込む図は、縦横比を保って `IMAGE_BOX`（800 × 360 の箱。`src/comment/const.ts`）に収まる大きさで表示し、拡大しない。リンクを開くと原寸の PNG が見える。
- 図の位置に載せるのは画像の 1 行だけで、図の読み方は README の「The diagram」節にある。
- 期限を過ぎた画像は、次の push か再実行で描き直される。それまでは画像が表示されず、alt の「ER diagram」が出る。

## 7. モジュール

依存の向きは DESIGN-0001（`typescript-port.md`）の §2 に従う。

- 画像の書き込みと掃除は `src/action/imageRef.ts` に置く。GitHub API を触るのは `src/action` だけである。
- `src/comment/body.ts` が受け取るのは、画像の URL と大きさ、または書けなかった理由だけである。置き方は `src/action/imageRef.ts` に閉じる。
- `src/run.ts` は `publishImage` の結果をコメントに渡す。

## 8. やらないこと

- git CLI での push は採らない。ランナーの git の設定に token を置かずに済むため。
- `refs/er-diff-action/` の外の ref への書き込みと、ref の更新は採らない。書くのは画像の ref の作成と削除だけにして、ほかの ref を壊す経路を作らないため。
- 専用のブランチに画像をまとめる置き方は採らない。ブランチの一覧と clone に出て、並んで走るジョブの書き込みに排他が要るため。
- 描画と書き込みのジョブの分離は採らない。利用者のワークフローに 2 つのジョブと、その間の PNG の受け渡しが要るため（残るリスクは TM1 で受け入れる）。
- `raw.githubusercontent.com` の URL は採らない。private リポジトリの画像がコメントで表示されないため。
- 画像を書かない設定は採らない。`contents: write` を渡さなければ、図の無いコメントになるため。
- 図の見た目の変更と、図への凡例と画像の期限の文の追加は採らない。この設計は置き場と埋め込みだけを決めるため。

## 脅威モデル

この設計は、Action の token に `contents: write` を持たせ、リポジトリに ref を作って消す。権限、出力先、入力経路（既にある ref の名前）が変わるので、脅威モデルを置く。PR の SQL を読んでデータベースに流す部分の脅威は DESIGN-0001 の脅威モデルにあり、ここでは重ねない。

### 資産

| 資産 | 守る性質 | 置き場所 |
| --- | --- | --- |
| `GITHUB_TOKEN` の `contents: write` | 完全性 | ジョブの `permissions`、Action のプロセス |
| リポジトリの ref（ブランチ、タグ、ほかのツールの ref） | 完全性 | GitHub |
| コメントが指す画像 | 可用性 | `refs/er-diff-action/` の ref |
| 図の画像 | 機密性 | `refs/er-diff-action/` の ref |

### 信頼境界

| ID | 境界 | 越えるデータ | 向き |
| --- | --- | --- | --- |
| B1 | PR → Action のプロセス | migration の SQL（書き込みの token と同じプロセスで流れる） | 内向き |
| B2 | Action → GitHub の Git Data API | PNG、tree、commit、ref の作成と削除 | 外向き |
| B3 | GitHub の ref の一覧 → Action | `refs/er-diff-action/` の ref の名前 | 内向き |
| B4 | 画像の ref → 閲覧者のブラウザ | PNG | 外向き |

### 脅威と対策

| ID | 境界 | 分類 | 脅威 | 対策 | 原則 | 残るリスク |
| --- | --- | --- | --- | --- | --- | --- |
| TM1 | B1 | E | PR の SQL から、同じプロセスにある書き込みの token を読み、default branch などを書き換える | SQL はファイル・ネットワーク・環境変数に届かない所で流す（DESIGN-0001 の TM1・TM2）。fork の PR は読み取り専用の token になる。`pull_request` のイベントだけで動かす | P1, P3 | エンジンの穴で抜けられると token が渡る。同じリポジトリから PR を出せる人は書き込み権を既に持つので受け入れる。default branch の保護は利用者に任せる |
| TM2 | B2 | T | 画像の ref 以外の ref を書き換えるか消す | ref の名前は `imageRef.ts` の `buildImageRef` の 1 か所で、`IMAGE_REF_PREFIX` の下に組み立てる。ref の操作は作成と削除の 2 通りだけである | P1, P5 | token 自体はほかの ref も書ける。GitHub の権限は ref ごとに絞れない |
| TM3 | B2 | T | id や PR の番号に細工をして、ref の名前や tree のパスを別の場所に向ける | id は `MARKER_ID` で検証済み（`..` を含む id は入力の時点で拒む）で、PR の番号と run の ID は整数である。組み立てた名前を `IMAGE_REF_NAME` で確かめ、合ったときだけ書く | P8 | なし |
| TM4 | B3 | T | 書き込み権を持つ人が `refs/er-diff-action/` に ref を置き、Action に消させる | 消すのは名前の形に合う ref だけである | P4, P8 | 形に合う名前の ref は、期限か古い run として消える。そう作れる人は書き込み権を既に持つ |
| TM5 | B2 | D | ほかのジョブの掃除で、コメントが指す画像が消える | 消すのは、期限切れと、同じ PR と id で先の run の画像に限る。並んで走るジョブは別の ref に書く | P4 | 先の run が後の run より後にコメントを書くと、そのコメントの画像は後の run が消している。`concurrency` の `cancel-in-progress` でまず起きず、次の push で直るので受け入れる |
| TM6 | B2 | D | ref と画像が溜まり、リポジトリが伸び続ける | 書くたびに期限切れと古い run の画像を消す | P2 | `listMatchingRefs` が使えないと消えずに残る（警告を出す）。期限内の ref の数は run の数に比例する |
| TM7 | B4 | I | public リポジトリの画像が、ログインしていない人にも見える | 受け入れる | — | 図は PR の migration から作り、PR を読める人には既に見えている |
| TM8 | B2 | I | 画像が見えない所に残る | 受け入れる | — | ref は UI に出ないので気づきにくく、手で消すには API か `git push --delete` が要る。`git clone --mirror` では取得される。消した画像は、GitHub が消すまで SHA で読める |

当たらなかった分類は次の通りである。

- B1 の S・T・R・I・D: DESIGN-0001 の脅威モデルで扱う。
- B2 の S・R: 書き込みは GitHub が token で認証し、ref の作成と削除は run のログに残る。
- B3 の S・R・I・D・E: 読んだ名前を使うのは、形に合った ref の削除だけである。
- B4 の S・T・R・D・E: 画像は GitHub が閲覧者の権限で配信する。
