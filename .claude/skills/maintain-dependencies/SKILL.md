---
name: maintain-dependencies
description: 依存（npm、Python、書体、写したデータ、Debian のパッケージ）を足す、版を変える、外すときに、ライセンスの変化を調べ、一覧と文書を合わせる。使わなくなった依存も見つけて外す。依存を変える作業では、頼まれていなくても、変える前に必ず使う。「依存を追加して」「版を上げて」「脆弱性を直して」「使っていない依存を消して」と言われたときにも使う。
argument-hint: "[add | update | remove | check] [依存の名前…]"
allowed-tools: Bash(git status:*), Bash(git branch:*), Bash(git diff:*), Bash(npm ls:*), Bash(npm view:*), Bash(npm audit), Bash(npm run licenses), Bash(npm run licenses:compare:*), Read, Edit, AskUserQuestion
---

# 依存とライセンスを一緒に手入れする

受け取った内容: `$ARGUMENTS`

規則は[ライセンスで注意すること](../../../docs/architecture/licenses.md)と [scripts/licenses/ の規則](../../../scripts/licenses/AGENTS.md)にある。先に読む。利用者への質問と報告は、利用者の言語で行う。

**ライセンスを確かめ終えるまで、依存の変更をコミットしない。** 依存の変更、ライセンスの手入れ、文書は、同じコミットに入れる。

## 1. 変える前の状態を取っておく

[git の運用の「AI エージェント向け」](../../../docs/development/git-workflow.md#ai-エージェント向け)に従ってブランチを確かめる。次に、一覧を作り、スクラッチパッドに写す。

```bash
npm run licenses
cp -r .licenses <スクラッチパッド>/licenses-before
```

もう変えてしまった後なら、`git stash` で戻さない。変える前のコミットを `git worktree add` でスクラッチパッドに出し、そこで `npm ci --ignore-scripts` と `npm run licenses` を実行する。済んだら `git worktree remove` で消す。

## 2. 変える

### 足すとき

1. 今ある依存か、Node.js の標準の機能で足りないかを先に調べる。足りるなら足さない。
2. **入れる前に**、名前のつづり、配布元、最後の更新、ライセンスを確かめる。

   ```bash
   npm view <名前> name version license repository.url time.modified dependencies
   ```

3. 下の[止まって確かめるもの](#止まって確かめるもの)に当たれば、入れずに利用者に聞く。
4. 版は範囲にせず、1 つに決めて入れる。配布するイメージで使わないものは、開発用にする。
   - npm: `npm install --save-exact <名前>@<版>`。開発用なら `--save-dev` も付ける。
   - Python: `uv add --project tests/python <名前>`

### 版を変えるとき

1. 今の版と新しい版の、`npm view <名前>@<版> license` の結果を比べる。
2. 変更の記録で、互換性のない変更を確かめる。
3. 足すときと同じコマンドで入れる。

### 外すとき

1. 使っていないことを、次のすべてで確かめる。1 つでも残っていれば外さない。
   - `src/`、`server.ts`、`scripts/`、`tests/`、`docker/`、設定のファイルと `package.json` の `scripts` に、名前が出てこない。
   - コマンドとして使っていない。パッケージの名前とコマンドの名前は、違うことがある。
   - `npm ls <名前>` で、ほかの依存の peer として要らない。
2. `npm uninstall <名前>` か `uv remove --project tests/python <名前>` で外す。型だけの `@types/<名前>` も一緒に外す。

利用者に頼まれていない依存が使われていないと分かったら、勝手に外さず、報告で勧める。ただし、今の作業で使わなくなったものは、同じ作業の中で外す。

## 3. ライセンスの変化を見る

```bash
npm run licenses
npm run licenses:compare -- <スクラッチパッド>/licenses-before
```

依存の依存も、Next.js の中に写されたものも出る。**出た行を 1 つも飛ばさず**、次のとおりにする。

| 出たもの | すること |
| --- | --- |
| 追加 | ライセンスを[止まって確かめるもの](#止まって確かめるもの)と比べる |
| 【ライセンス】 | 同じように比べる。文書に前のライセンスの説明があれば直す |
| 【文】 | 前と後の `texts/` のファイルを読み比べる。年や著作権者だけの違いか、条件の違いかを見分ける |
| 版だけ | 何もしない |
| 削除 | 手順 4 で、残った記述を消す |
| `npm run licenses` が止まる | 出た文に従い、作者のリポジトリで文を確かめて `UPSTREAM` か `texts/` に足す。確かめずに標準の文で代えない |

この一覧に出ないものは、別に確かめる。

- **開発用の npm と Python の依存**: 配らないので一覧に入れない。使う許可があることだけを、`npm view` か PyPI のページで確かめる。
- **配布物に組み込まれた別の作者のもの**（WebAssembly、バイナリ、書体、データ）: 配布物の README と `NOTICE` を読み、`scripts/licenses/extras.ts` と比べる。`zxing-wasm`、`better-sqlite3`、`@photostructure/tz-lookup` の版を変えたら必ず見る。
- **Next.js の版**: `babel-packages` の中身と、`docker/Dockerfile` の `UNUSED`、`BUILD_ONLY` を調べ直す。
- **Debian の版とパッケージ**: イメージのビルドで集まる。手順 5 のテストで確かめる。

### 止まって確かめるもの

次に当たれば、**そのまま進めず、利用者に聞く**。何が、どのライセンスで、どんな義務が生じるかと、代わりの案を示す。

- GPL、AGPL、SSPL、BUSL
- 商用利用や改変を禁じるもの（CC BY-NC、CC BY-ND など）
- ライセンスの書かれていないもの、読んでも条件が分からないもの
- 前より条件が強くなったもの（例: MIT から LGPL）

LGPL、MPL、EPL、ODbL、CC BY-SA は、条件を読み、守れることを確かめてから文書に足す。迷ったら聞く。

「A か B から選べる」ものでは、条件の弱いほうを選び、選んだことを文書に書く。

## 4. 一覧と文書を合わせる

変わったところだけを直す。`.licenses/` は毎回作り直すので、手で直さない。

- [ライセンスで注意すること](../../../docs/architecture/licenses.md): 件数の表、条件の強いもの、確かめきれていないこと。件数は、手順 5 のイメージの一覧から数える。手元の `.licenses/` には、イメージで消すものも入っている。
- [技術と版の表](../../../docs/architecture/overview.md): 名前と版。
- `scripts/licenses/collect-app.ts` の `UPSTREAM`、`extras.ts`、`texts/`: 外した依存のものを消す。標準の文は、ほかに使うものがなければ消す。
- `docker/Dockerfile` の `UNUSED`、`BUILD_ONLY` と `tests/python/tests/test_licenses.py`: 配らないものが増えたか、なくなったとき。
- 依存を足したか外した理由が設計に関わるなら、[ADR](../../../docs/adr/README.md) に残す。

外した依存の名前で全体を検索し、残っていないことを確かめる。ADR の「採らなかった案」と CHANGELOG に残る名前は、そのままでよい。

## 5. 確かめる

イメージを 1 回作り、ライセンスのテストと、その依存を使う機能のテストを通す。

```bash
npm run typecheck && npm run lint
docker build -q -f docker/Dockerfile -t medoteh:test .
MEDOTEH_TEST_IMAGE=medoteh:test uv run --project tests/python pytest \
  tests/python/tests/test_licenses.py <関係するテスト>
npm audit
```

`test_licenses.py` の期待する一覧（標準の文で代えたものなど）を、通すためだけに変えない。増えたら、先に作者のリポジトリを調べる。

イメージの一覧の件数は、次で種類ごとに出る。

```bash
docker run --rm --entrypoint node medoteh:test -p \
  "JSON.stringify(Object.entries(Object.groupBy(JSON.parse(fs.readFileSync('/app/.licenses/index.json')),(e)=>e.kind)).map(([k,v])=>[k,v.length]))"
```

## 6. コミットして報告する

コミットの規則は [git の運用の「AI エージェント向け」](../../../docs/development/git-workflow.md#ai-エージェント向け)に従う。type は `build`、脆弱性を直すときも同じとする。push とマージはしない。報告には次を書く。

- 足した、版を変えた、外した依存と、その理由。
- `licenses:compare` に出たライセンスと文の変化。なければ「ライセンスの変化なし」と書く。
- 直した文書と、残っている `npm audit` の指摘。
