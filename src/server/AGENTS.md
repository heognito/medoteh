# src/server/ の規則

サーバー側の処理を置く。依存の向きは `services → repositories → db` とする。

- `server.ts` は、ビルドを通さず Node.js が直接実行する。ここから読み込むファイルでは、相対パスに `.ts` を付け、enum のような変換の要る構文を使わない。
- 環境変数は `config.ts` だけで読む。
- `main` に入ったマイグレーション（`drizzle/`）は書き換えない。書き方は[版とデータの更新](../../docs/development/versioning.md)に従う。
- API は、`http.ts` の `requireLogin`、`requireVerifiedLogin`、`requireAdministrator` のどれかで必ず始める。重要な操作には、本人確認を求めるものを使う。
- パスワード、コード、トークンはハッシュで保存する。元の値が要る秘密だけを `secret-box.ts` で暗号化する。
- 起動中の失敗は `server.ts` の `start()` から投げる。Next.js は捕まえられなかった例外でプロセスを止めない。
