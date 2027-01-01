# scripts/openapi/ の規則

`src/contract/` の定義から `openapi/` を作る。全体の流れと、できたファイルの読み方は [openapi/ の規則](../../openapi/AGENTS.md)に書く。

- `stage.sh` を `pre-commit` フックが動かし、コミットに入る内容から作り直す。エージェントが `npm run openapi` を実行する必要はない。
- 操作は、領域ごとのファイル（`accounts.ts`、`records.ts` など）に書く。ファイルの名前が、そのまま `openapi/paths/` のファイルになる。
- 領域を足したら、`generate.ts` の一覧にも加える。`src/contract/` のファイルを足したら、`schemas.ts` の一覧に加える。
- 入力と応答には、`src/contract/` が export した定義をそのまま渡す。ここで組み立てない。
