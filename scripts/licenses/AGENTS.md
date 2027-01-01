# scripts/licenses/ の規則

配布するもののライセンスを集め、`.licenses/` に書く。画面は API からこれを読む（R-55）。

- `collect-app.ts` は `npm run assets` で動き、アプリと npm の依存を集める。`collect-system.ts` はイメージのビルドだけで動き、Node.js と Debian のパッケージを足す。
- `notices.ts` は、その後にイメージのビルドで動き、名前と全文を並べた `THIRD_PARTY_NOTICES.txt` を作る。イメージを受け取った人が、起動せずに取り出して読むためのものである。ソースコードの入手方法は、ルートの [SOURCE_CODE.md](../../SOURCE_CODE.md) から写すので、文はそちらだけで直す。
- 一覧を手で書かない。パッケージマネージャーが入れたものから集め、入れたのに一覧にないものを `tests/python/tests/test_licenses.py` で見つける。
- パッケージマネージャーが知らないもの（写したデータ、別のものに組み込まれたライブラリ）だけを、`extras.ts` に書く。
- `texts/` は、ライセンスの文が入っていないパッケージのために置く標準の文である。`texts/upstream/` には、パッケージに文がないときに、作者のリポジトリか、npm の配布物から写した文を、パッケージごとのフォルダーに置く。`babel-packages` のフォルダーは、Next.js の版を上げたら調べ直す。どちらも書き換えない。
- `compare.ts` は、依存を変える前と後の `.licenses/` を比べる。
- 依存を足すか、版を変えるか、外すときは、[maintain-dependencies スキル](../../.claude/skills/maintain-dependencies/SKILL.md)の手順に従い、[ライセンスで注意すること](../../docs/architecture/licenses.md)も直す。
