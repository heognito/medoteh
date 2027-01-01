# openapi/ の規則

API の定義（OpenAPI 3.1）。ダミーと本物の応答を、同じ定義で検証するために使う（[テスト方針](../docs/testing/strategy.md)）。

- JSON はすべて生成物なので、手で直さない。元を直してコミットすると、`pre-commit` フックが作り直し、同じコミットに入れる。
- **エージェントは `npm run openapi` を実行しない。** 例外は[フックに任せること](../docs/development/git-workflow.md#フックに任せること)に書く。
- `paths/` と `schemas/` は、作り直すたびにフォルダーごと消える。手で書いたファイルを置かない。

```mermaid
flowchart LR
    contract["src/contract/<br/>入力と応答の形"] --> generate["pre-commit フック<br/>scripts/openapi/generate.ts"]
    operations["scripts/openapi/<br/>パスと操作"] --> generate
    generate --> root["openapi.json<br/>パスの一覧"]
    root -->|$ref| paths["paths/<br/>領域ごとの操作"]
    paths -->|$ref| schemas["schemas/<br/>名前の付いた定義"]
```

## どこを直すか

| 変えたいもの                         | 直す場所                                         |
| ------------------------------------ | ------------------------------------------------ |
| 入力と応答の形（`schemas/`）         | [src/contract/](../src/contract/AGENTS.md)       |
| パス、操作、ステータス（`paths/`）   | [scripts/openapi/](../scripts/openapi/AGENTS.md) |
| すべての操作に共通の部品と書き出し方 | `scripts/openapi/generate.ts` と `schemas.ts`    |

## 読み方

- `paths/` のファイルは `scripts/openapi/` の、`schemas/` のファイルは `src/contract/` の、同じ名前のファイルから作る。`paths/common.json` と `paths/health.json` だけは `generate.ts` に書く。
- 定義の名前は、`src/contract/` の名前から `Schema` を除いたもの。例: `medicationStockSchema` → `MedicationStock`
- 応答の定義は、知らない項目を断る。そのため、入力にも使う定義は応答と形が変わり、入力の側に `Input` を付けて分ける。例: `Acquisition` と `AcquisitionInput`
- `$ref` は、それを書いたファイルの場所を起点にたどる。
