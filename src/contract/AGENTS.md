# src/contract/ の規則

API の入力と応答を Zod で定義する。画面とサーバーの両方が import するので、Zod と `src/domain/` 以外に依存しない。

- 2 か所以上で使う定義は 1 つにまとめ、`〜Schema` の名前で export する。
- [openapi/](../../openapi/AGENTS.md) は、コミットのときにフックが作り直す。`npm run openapi` を実行しない。
