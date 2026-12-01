# Coding Standards

**Applies to** — `src/`・`scripts/` の TypeScript と、そのテスト。

## 1. この文書の読み方

**Informational** — torioki-yoyaku の `docs/coding-standards.md` を、この Action の規模に合わせて縮めたもの。規則の分類（Measured・Decision・Direction・Open・Informational）と記法は torioki-yoyaku の §1.1 に従う。レビューで指摘してよいのは Measured と Decision だけである。

## 2. 言語と型

**Applies to** — `src/`・`scripts/`。

### 2.1 型の書き方

**Decision** — 型は `type` で書き、`interface` を使わない。チェックは Biome の `style/useConsistentTypeDefinitions`。

**Decision** — 型は推論に任せる。戻り値の注釈は、推論で同じ型になるなら書かない。値を型に合わせるときは、左辺に注釈を付けず `satisfies` を使う。リテラルへの注釈（`const x: T = { ... }`）は、GritQL のプラグイン `tooling/biome/no-annotated-literal.grit` が落とす。

**Decision** — 空の配列に `push` で積み上げず、`map`・`flatMap`・`filter` で書く。

**Decision** — 文が 1 つでも中括弧を省かない（Biome の `style/useBlockStatements`）。`void` 演算子を書かない（`complexity/noVoid`）。

### 2.2 選べる値と比べ方

**Decision** — 選べる値（状態の種類・データベース・線の引き方など）は `as const` のオブジェクトで定義する。型は `src/utils/types.ts` の `ValueOf<typeof X>` で作り、`'a' | 'b'` と書かない。

**Decision** — 比べる相手と `case` に、文字・数・真偽のリテラルをじかに書かず、定数を書く（`td.status === STATUS.REMOVED`）。テストは除く。チェックは `tooling/biome/no-literal-comparison.grit`。

**Decision** — `typeof x === 'string'`、`null`・`undefined` との比べ、長さと `0` との比べ（`xs.length === 0`）は例外とする。長さを真偽で読ませない（Biome の `useExplicitLengthCheck`）。

## 3. モジュール

**Applies to** — `src/`・`scripts/`。

### 3.1 1 つのモジュールに 1 つの関心

**Decision** — 1 つのファイルが持つ関心は 1 つにする。関心ごとのディレクトリ（`src/schema`・`src/diff` など）に分け、依存の向きは `.dependency-cruiser.cjs` が落とす。

**Decision** — モジュールのトップの const（関数を入れたものを除く）は同じディレクトリの `const.ts` に、型は `type.ts` に置く。トップに const を置いてよいのは、複数の関数から使う・作るのが重い（正規表現など）・export する、のどれかに当たるときだけである。

**Decision** — ファイルの中は、import、export する関数、それが使う部品の関数の順に並べる。部品は、export する関数から読んで初めて出てくる順にする。

### 3.2 export とヘルパー

**Decision** — export するのは、ほかのモジュールが使うものだけにする。テストから呼ぶためだけに export せず、公開した関数を通してテストする。テストだけが使う export は knip の `--production` が報告する。

**Decision** — ヘルパーに切り出すのは、呼び出しが 3 か所以上あるか、単独でテストする価値のある判断のときだけにする。名前に `And` が要る関数は、責務が 2 つあるしるしなので分ける。

**Decision** — メソッドが 1 つのオブジェクトを作らず、関数にする。依存は引数で渡す。エラーの class（`Error` の派生）はこの限りでない。

### 3.3 import

**Decision** — バレル（まとめて re-export するファイル）を作らない（Biome の `performance/noBarrelFile`・`noReExportAll`）。相対パスで、拡張子 `.ts` まで書いて import する。型だけなら `import type` にする。

## 4. 名前

**Applies to** — `src/`・`scripts/`・テスト。

**Decision** — 関数は `export const name = (...) => ...` の形で書き、名前は動詞から始める（`buildDot`・`findRisks`・`listFiles`）。`For`・`Of` で終えない。値の形だけを変える純粋な変換（`toX`）はよい。

**Decision** — 真偽の値と真偽を返す関数は `is`・`has`・`should`・`can`・`was`・`will`・`needs` で始める。

**Decision** — 変数の名前は何の値かが分かる名詞にする。`Map` は `<中身>By<鍵>` と名付ける。

**Decision** — 選べる値の定数は大文字とアンダースコアで名付ける（`STATUS.REMOVED`）。

## 5. コメント

**Applies to** — `src/`・`scripts/`・テスト。

**Decision** — コードのコメントとテストの名前は英語で書く。公開リポジトリで、外の人も読むため（Issue #5）。何をしているかではなく、なぜそうしたかを書く。`biome-ignore` には理由を書く。

**Decision** — `docs/` の文書は日本語で、だ・である調で書く。textlint（`.textlintrc.json`）が落とす。README は英語のままにする。

## 6. 空行

**Applies to** — `src/`・`scripts/`・テスト。

**Decision** — ブロックを持つ文（`if`・`for`・`try`・関数の宣言など）の閉じる `}` の次に文が続くときは、空行を 1 つ置く。関数の本体が 2 文以上で最後が `return` なら、その前に空行を置く。

**Decision** — プロパティが 3 つ以上のオブジェクトのリテラルは、1 行に収まっても複数行で書く。

## 7. テスト

**Applies to** — `src/` のテスト。

**Decision** — テストは対象の隣に、対象と同じ名前で置く（`diff.ts` → `diff.test.ts`）。テストは vitest で書く。

**Decision** — テストは、静的解析で見られない振る舞い（差分の判定・危ない変更・数の関係・図の組み立て・目印）に絞る。実装を書き写すだけのテストは書かない。

**Decision** — テストは、想定していない `console.warn`・`console.error` で落とす（`src/testing.ts`）。

## 8. 品質ゲート

**Applies to** — リポジトリ全体。

**Decision** — 変更を出す前に `pnpm run check` を通す。中身は lint（Biome・dependency-cruiser・knip・textlint）、型検査、テスト、ビルドである。Biome は警告でも落とす（`--error-on-warnings`）。dependency-cruiser のルールはすべて `severity: 'error'` にする。

**Decision** — `dist/` はビルドの結果を commit する。CI が、ビルドし直した結果との差分が無いことを確かめる。

## 9. ツールの版

**Informational** — Node.js は `.tool-versions`（22.23.4）で、Action の実行は `node24` である。ほかの版は torioki-yoyaku とそろえる。

- pnpm 10.32.1
- TypeScript 6.0.3
- Biome 2.5.15
- knip 6.41.0
- textlint 15.8.0
- dependency-cruiser 18.6.0
- vitest 5.0.5
