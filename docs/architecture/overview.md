# 全体構成

## 構成

コンテナの中で動くのは、Node.js のプロセス 1 つだけである。

```mermaid
flowchart LR
    browser[ブラウザ]
    proxy[リバースプロキシ]
    smtp[各利用者の SMTP]
    ai["各利用者の AI<br>OpenAI か Ollama"]
    subgraph server["server.ts（Node.js 1 プロセス）"]
        subgraph next[Next.js]
            ui[画面]
            api["/api/v1/*"]
            tick["/api/internal/tick"]
            services[services]
            repositories[repositories]
        end
        scheduler[スケジューラー]
    end
    db[(SQLite)]
    browser -->|HTTPS 3443| next
    proxy -->|HTTP 3000| next
    ui --> api
    scheduler -->|POST| tick
    api --> services
    tick --> services
    services --> repositories --> db
    services -->|通知| smtp
    services -.->|用法の候補（任意）| ai
```

- 画面はデータを必ず `/api/v1/*` から取る。Server Component や Server Action から SQLite を直接読まない（[ADR-0001](../adr/platform/0001-single-process-and-http-api.md)）。
- スケジューラーは時間を計って API を呼ぶだけで、業務の判断は持たない（[ADR-0001](../adr/platform/0001-single-process-and-http-api.md)）。

## 技術

版は 2026-12-26 に確認したもの。導入時に固定する。TypeScript だけは最新の 7 系ではなく、npm が ESLint などの依存の条件に合わせて選んだ 6 系を使う。

| 用途                         | 採用                                | 確認した版      |
| ---------------------------- | ----------------------------------- | --------------- |
| 言語                         | TypeScript                          | 6.0.3           |
| 実行環境                     | Node.js LTS（公式バイナリ）         | 26.15.1         |
| 画面と API                   | Next.js（App Router）、React        | 16.5.3、19.3.1  |
| DB                           | Drizzle ORM、better-sqlite3         | 0.45.4、13.2.0  |
| QR                           | zxing-wasm                          | 3.1.9           |
| JAHIS のデータの解析         | jahis-techo-codec                   | 1.0.0           |
| メール                       | Nodemailer                          | 11.4.1          |
| 入力の検証                   | Zod                                 | 4.6.7           |
| 文言                         | next-intl                           | 4.17.5          |
| 見た目                       | Tailwind CSS                        | 4.3.5           |
| 書体                         | Fontsource（SIL Open Font License） | 5.3 系          |
| 位置からタイムゾーンへの変換 | @photostructure/tz-lookup（CC0）    | 11.8.0          |
| 自己署名証明書               | selfsigned                          | 5.5.0           |
| PKCS#12 の読み取り           | node-forge                          | 1.6.0           |
| QR の表示（2 要素認証）      | uqr                                 | 0.1.3           |
| パスキー                     | @simplewebauthn/server / browser    | 14.2.1 / 14.2.0 |

Debian 13 の `nodejs` パッケージは 20 系で、better-sqlite3 13 が求める 22 以上を満たさない。そのため、Node.js は公式バイナリをチェックサムで検証して入れる。このバイナリは `libatomic1` を必要とするが、`debian:latest` には入っていないので apt で入れる。配るイメージには、これらのライブラリだけを写す（[ADR-0006](../adr/delivery/0006-minimal-image.md)）。better-sqlite3 は同梱のバイナリで動くので、イメージの中でコンパイルしない。

## フォルダー

```text
src/app/            画面と Route Handler
src/features/       画面の部品（機能ごと）
src/contract/       API の応答の定義（Zod）。画面とサーバーの両方が使う
src/server/         services、repositories、db、ai、mail、auth
src/domain/         服薬と残量の計算（DB にも HTTP にも依存しない）
src/codecs/         QR の規格ごとの読み取り
src/i18n/           文言の設定
messages/           画面の文言。言語ごとに 1 つのファイルを置く
drizzle/            マイグレーションの SQL
public/fonts/       テーマの書体。npm run assets で作り、git には入れない
public/icons/       アプリのアイコンの画像。npm run icons で作り、git に入れる
public/zxing/       QR を読む WebAssembly。書体と同じように作る
.licenses/          配るもののライセンス。上と同じように作り、イメージのビルドで Debian の分を足す
openapi/            src/contract から作る API の定義
server.ts           起動、HTTPS、スケジューラー
tests/e2e/          Playwright
tests/python/       ダミーバックエンドと API のテスト（uv）
docker/             Dockerfile と、管理者がサーバーで使う道具
scripts/debian-sources/ 配った版の Debian のソースコードを残し、公開するイメージを作る道具
```

依存の向きは `app → server → domain` とする。`domain` と `codecs` は、互いを含めて、ほかの層を import しない。`contract` は Zod と `domain` だけに依存する。

## 環境変数

`src/server/config.ts` で読み、起動のときに検証する。値が誤っていれば、起動を止める。名前と意味は[設定の一覧](../operations/settings.md)にある。足すか変えたら、一緒に直す。

## 起動の順番

1. データの置き場所と鍵を用意する。
2. DB のマイグレーションを実行する。形が変わるときは、先に控えを取る。失敗したら起動を止める（[版とデータの更新](../development/versioning.md)）。
3. 証明書を用意する。置かれた証明書を使えなければ、起動を止める。
4. HTTP と HTTPS で待ち受ける。
5. 期限を過ぎたアカウントと履歴を消す。
6. スケジューラーを始め、すぐに 1 回実行して、停止中の服薬を反映する。
