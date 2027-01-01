# ADR-0005: 整形と `openapi/` の生成は、コミットのフックに任せる

使い方は[コミットのフック](../../development/git-workflow.md#コミットのフック)に、AI エージェントの規則と例外は[フックに任せること](../../development/git-workflow.md#フックに任せること)にある。

## 決定

- **`pre-commit` フックが、コミットする変更だけを lint-staged で整形し、同じコミットに入れる。** 人と AI のどちらがコミットしても、同じ形になる。
- コード、JSON、CSS、Markdown は Prettier、Markdown の中の Mermaid は `@mermaid-lint/prettier-plugin`、Python は uv の環境の Ruff で整形する。Dockerfile、SQL、シェルスクリプト、TOML は整形しない。
- **続けて、コミットに入る内容から `openapi/` を作り直す。** 結果を変えうるファイルが入るときだけ動かし、作れなければコミットを止める。
- フックは `.githooks/` に置き、`npm install` の `prepare` が `core.hooksPath` を設定する。
- 文書の図は Mermaid で書く。

## 受け入れること

- `npm install` をしていない clone と、`--no-verify` を付けたコミットでは動かない。整形の漏れは `npm run format:check` で見つける。
- `git merge` では動かない。両方のブランチで API の定義を変えたら、次に定義を変えるコミットで `openapi/` が一致する。
- Python のファイルをコミットするには uv が要る。

## 採らなかった案

- Claude Code のフック: 人のコミットに効かない。
- husky: 1 行の `prepare` で足りる。
- mermaid-formatter: 空白だけでなく、矢印の前後や空行も変える。
- 表の列を常にそろえる: 長い表では、1 行の修正で全体の差分が出る。幅に収まる表だけをそろえる。
- `openapi/` を lint-staged の中で作る: 整形の途中のファイルを読むおそれがあり、新しいファイルもコミットに入らない。
- `openapi/` を作業ツリーから作る: コミットに入れない変更まで混ざる。
- `openapi/` を git に入れない: API の変更を差分で見られなくなる。
