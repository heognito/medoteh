# 開発の手順

Node.js 26、uv、Docker を使う。

```bash
npm ci
npx playwright install chromium
npm run dev
```

`http://localhost:3000` と `https://localhost:3443` で開く。`npm ci` は、[コミットのフック](git-workflow.md#コミットのフック)も有効にする。データは `./data` にできる。最初の起動でログに出るコードを使い、管理者を作る。

## 検査とテスト

| コマンド | 内容 |
| --- | --- |
| `npm run lint` | 層をまたぐ import も調べる |
| `npm run typecheck` | 型の検査 |
| `npm run format` | すべてのファイルを整形する。`npm run format:check` は、整形されていないファイルを調べるだけで変えない |
| `npm run test:e2e` | 画面のテスト。テスト用のビルドとダミーバックエンドは自動で起動する |
| `npm run test:api` | API のテスト。今のソースからイメージを作って起動する。`MEDOTEH_TEST_IMAGE` を指定すると、そのイメージを使う。Docker のネットワークを作れない環境では `MEDOTEH_TEST_HOST_NETWORK=1` を付ける |

時刻に関わる API のテストは、7 つの時刻で繰り返す。急ぐときは `MEDOTEH_TEST_NOW=2026-04-01T03:00:00Z` を付けると、1 つの時刻だけになる。ほかの時刻も試せる。

画面と API のテストは、同時に動かさない。API のテストがコンテナのネットワークを作ったり消したりすると、Chromium が通信を打ち切り（`ERR_NETWORK_CHANGED`）、画面のテストがまれに失敗する。

## 新しい機能を確かめる

```bash
npm run preview
```

今のソースからイメージを作り、確認用のデータが入った環境を `https://localhost:3453` で起動する。ログイン名、毎回変わるパスワード、スマホから開くアドレス、薬ごとの確かめ方が、端末に出る。確かめ方は、記録のメモにも書いてある。

- 普段の環境とは、名前、ポート、データを分けてあるので、同時に動かせる。普段の記録は変わらない。
- もう一度実行すると、データを作り直して最初から始まる。証明書も新しくなるので、警告をもう一度承認する。
- 終わったら `npm run preview:stop` で、データごと消す。
- ポートは `MEDOTEH_PREVIEW_PORT` で変えられる。
- パスキーは、このコンピューターで `http://medoteh.localhost:3454` を開いて試す。`https://` の側は自己署名なので、ブラウザがパスキーを使わせない。ポートは、いつも `MEDOTEH_PREVIEW_PORT` の次の番号になる。スマホで試すには、正式な証明書を置いた環境が要る。

お薬手帳の QR の画像は、`preview-qr/` にできる。それぞれの確かめ方は端末に出る。

入っているのは、予定の時刻や日数を待たないと確かめられない機能のデータだけである。足し方は[確認用のデータの規則](../../scripts/preview/AGENTS.md)に従う。

## 用法の文を試す

QR の用法の文からどんな[候補](../architecture/usage-guess.md)が出るかを、イメージを作らずに端末で試せる。

```bash
node scripts/guess-usage.ts --dose 2 "１日２回朝・夕食後にお飲み下さい"
node scripts/guess-usage.ts --dose 3 "分３ 毎食後|変更前：見本錠２００" "隔日 朝食後"
node scripts/guess-usage.ts --form as_needed --dose 1 "疼痛時"
```

文ごとに、候補の JSON か「候補なし」が出る。文はいくつでも並べられる。文の中の `|` は、用法と補足の区切りになる。

| 指定 | 内容 | 省いたとき |
| --- | --- | --- |
| `--form` | 剤形。内服は `internal`、屯服は `as_needed`。ほかの値は `src/domain/amount.ts` の `DOSAGE_FORMS` にある | `internal` |
| `--dose` | 用量。内服では 1 日量、屯服では 1 回量 | 用量が書かれていない薬とみなす |
| `--unit` | 単位の名前 | `錠` |

用量を省くと、1 回の量は空欄になり、「朝 1 錠、夕 2 錠」のように量が書かれた文には候補が出ない。1 日量と合うかを確かめられないためである。

### 読める文を足す

候補が出ない文を見つけたら、Claude Code で `/add-usage-phrase <用法の文>` を実行する。[スキル](../../.claude/skills/add-usage-phrase/SKILL.md)が、規則とテストの追加までを行う。手で足すときも、同じ手順に従う。

1. 上のコマンドで文を短くしていき、読めない言葉を突き止める。
2. `tests/python/tests/test_usage_guess.py` に、その文と、候補を出してはいけない似た文を足す。
3. `src/domain/usage-guess.ts` の合う場所に言葉を足し、上のコマンドとテストで確かめる。

氏名などの個人の情報と、本物の薬の名前は、テストや文書に書かない。

## 定義を変えたとき

- `src/server/db/schema.ts` を変えたら `npm run db:generate -- --name <英語の名前>` を実行し、できた SQL もコミットする。守ることは[版とデータの更新](versioning.md)にある。
- `openapi/` は、コミットのときに[フック](git-workflow.md#コミットのフック)が `src/contract/` から作り直す。API を足すときは、`scripts/openapi/` の合う領域のファイルに操作を書く。
- アプリのアイコンの形（`src/features/ui/app-icon-shape.ts`）か色（`src/app/themes.css` の `--icon-` で始まる変数）を変えたら、`npm run icons` で `public/icons/` を作り直し、一緒にコミットする。
- テーマの書体や太さを変えたら、`scripts/copy-fonts.ts` と `src/app/themes.css` の両方を直す。書体は `npm run dev` と `npm run build` が `public/fonts/` に用意する。QR を読む WebAssembly も、同じときに `public/zxing/` に用意する。

## コンテナで動かす

[導入の手順](../operations/install.md)のとおりに、リポジトリのルートで `.env` を作り、手元のソースコードから作るように `COMPOSE_FILE=compose.build.yaml` の `#` を外して、`docker compose up -d --build` を実行する。データはルートの `medoteh-data/` に残る。記録と秘密鍵が入るので、git とイメージには含めない。最初からやり直すときは、`docker compose down` で止め、このフォルダーを消す。

カメラを確かめるには、スマホで `https://<IP>:3443/prescriptions/import` を開き、警告を承認してログインしてから「カメラで読む」を押す。

`compose.yaml` か `compose.build.yaml`、手順書の例を変えたら、`tests/python/tests/test_compose.py` を動かす。
