---
name: release
description: medoteh の新しい版をリリースする（版の書き換え、CHANGELOG の追記、リリースのコミット、タグ）。利用者が「リリースして」「v1.2.0 を出して」のように、リリースを明示的に頼んだときだけ使う。機能の実装、バグの修正、PR の作成などの作業の途中では、自分から使わない。
argument-hint: "[stable | unstable]"
allowed-tools: Bash(git status:*), Bash(git branch:*), Bash(git log:*), Bash(git diff:*), Bash(git describe:*), Bash(git tag --list:*), Bash(git rev-parse:*), Bash(git rev-list:*), Bash(git symbolic-ref:*), Bash(git remote:*), Bash(git fetch:*), Read, AskUserQuestion
---

# リリースする

版は [Semantic Versioning](https://semver.org/lang/ja/) と[版とデータの更新](../../../docs/development/versioning.md)に従う。**この文書の手順を、上から順に守る。**

- このスキルは、**利用者がこの会話でリリースを明示的に頼んだときだけ**使う。頼まれていないのに呼ばれたと分かったら、何も変えずに止める。
- 利用者への質問と報告は、利用者の言語で行う。CHANGELOG、コミットメッセージ、タグのメッセージは英語で書く。
- 途中で止めるときは、それまでに変えたファイルを元に戻す（コミットは手順 7、タグは手順 8 まで作らない）。

## 1. 前提を確かめる

```bash
git symbolic-ref --short refs/remotes/origin/HEAD   # 既定のブランチ（なければ main）
git rev-parse --abbrev-ref HEAD
git status --short
git fetch --quiet origin
git rev-list --left-right --count HEAD...origin/<既定のブランチ>
```

次のどれかに当てはまれば、理由を伝えて止める。

- 既定のブランチにいない（リリースは既定のブランチで行う）。
- コミットしていない変更がある（追跡していないファイルだけなら、伝えて続けてよい）。
- リモートの既定のブランチと位置が違う（先に pull か push が要る）。
- `package.json` にある検査（`lint`、`typecheck`、`test:api`、`test:e2e`）を実行して失敗した（実行には利用者の許可が要る）。リリースのワークフローはテストをしないので、ここで必ず全部を通す。API と画面のテストは、同時に動かさない。

## 2. 前の版と、今までの変更を読む

```bash
git describe --tags --abbrev=0 --match 'v*'          # 前のタグ（なければ初めてのリリース）
git log --reverse --no-merges --format='--- %h%n%B' <前のタグ>..HEAD   # タグがなければ全部
```

- 各コミットのヘッダーを Conventional Commits として読み、`!` / `BREAKING CHANGE:`、`feat`、`fix`、`perf`、それ以外に分ける。形式に合わないヘッダーは「それ以外」に入れ、報告で伝える。
- `git diff --stat <前のタグ>..HEAD` も見て、次のものを探す:
  - SQLite のマイグレーションが増えた（→ CHANGELOG の `Data migrations` に書く。自動で移行できるなら、それだけでは互換性のない変更にしない）
  - 環境変数、ポート、データの置き場所を消した、または意味を変えた（→ 互換性のない変更として扱う）
- 前のタグから変更が 1 つもなければ、そう伝えて止める。

## 3. 正式版か不安定版かを選んでもらう

- **最初のリリース（タグがないとき）は `1.0.0` とする**（[ADR-0007](../../../docs/adr/delivery/0007-publish-on-github.md)）。聞かずに決め、報告で伝える。
- 引数（`$ARGUMENTS`）が `stable` なら正式版、`unstable` なら不安定版として、選び終えたものとする。
- 指定がなければ、最初のリリースを除き、**必ず AskUserQuestion で聞く**。それぞれを選んだときの版を下の規則で計算し、選択肢の説明に書く。

| 変更の種類              | 1.x 以降で上げる桁 | 0.x で上げる桁 |
| ----------------------- | ------------------ | -------------- |
| 互換性のない変更        | MAJOR              | MINOR          |
| `feat`                  | MINOR              | PATCH          |
| `fix`、`perf`           | PATCH              | PATCH          |
| それ以外（`docs` など） | 上げない           | 上げない       |

複数の種類があれば、いちばん大きい桁を上げる。

| 今の版       | 正式版を選んだとき       | 不安定版を選んだとき                                     |
| ------------ | ------------------------ | -------------------------------------------------------- |
| 0.x          | `1.0.0`                  | 0.x の規則で上げた版（破壊的 → MINOR、それ以外 → PATCH） |
| 1.0.0 以降   | 1.x 以降の規則で上げた版 | 上げた版に `-rc.1`（同じ版の rc があれば次の番号）       |
| `X.Y.Z-rc.N` | `X.Y.Z`（rc を外す）     | `X.Y.Z-rc.<N+1>`                                         |

- `docs`、`chore` などだけで、上げる桁がないときは、そのことを伝え、PATCH を上げてリリースするかを聞く。
- MAJOR を上げるときは、直接更新できなくなる版（3 つ以上前のメジャー）を伝え、CHANGELOG の `Breaking changes` にも書く。
- 0.x から `1.0.0` にするときは、「正式版にすると、互換性のない変更で MAJOR を上げる必要がある」ことを添える。

## 4. 下書きを見せて、確かめてもらう

次をまとめて見せ、AskUserQuestion で「この内容でリリースする / 版を変える / やめる」を聞く。「版を変える」なら、利用者が言う版（SemVer の形で、前の版より大きいこと）にする。

- 前の版 → 次の版と、その理由（どのコミットで、どの桁を上げたか）
- CHANGELOG に足す内容（手順 5 の形）
- 書き換えるファイルの一覧（手順 6）

## 5. CHANGELOG を書く

`CHANGELOG.md`（リポジトリのルート）の、先頭の見出しのすぐ後ろに足す。ファイルがなければ、次の見出しで作る。

```markdown
# Changelog

All notable changes to this project are documented in this file. This project follows [Semantic Versioning](https://semver.org/).
```

版ごとの形（書くことがない小見出しは書かない）:

```markdown
## [1.2.0] - 2027-01-15

### Breaking changes

- Rename the `EXAMPLE_OLD` environment variable to `EXAMPLE_NEW`

### Features

- Add support for split JAHIS QR codes (codecs)

### Fixes

### Performance

### Data migrations

- Add a table for custom units. Migrated automatically on startup.

### Other
```

- 1 つのコミットを 1 行にし、ヘッダーの subject を文頭だけ大文字にして書く。scope があれば、末尾に括弧で書く。
- `chore(release)`、`fixup!`、`squash!`、互いに取り消し合ったコミットは書かない。
- 最初のリリースでは、コミットを並べず、`### Features` に、README の「できること」を短い英語でまとめる。
- **見出しは `## [<版>] - <日付>` の形を変えない。** ワークフローが、この見出しを探して下書きの説明を作る。
- `Data migrations` は、前のタグより後に足されたマイグレーションのファイルを読んで書く。

## 6. 版を書き換える

ルートの `package.json` と `package-lock.json` を、次のコマンドで次の版に書き換える（コミットとタグはまだ作らない）。

```bash
npm version <版> --no-git-tag-version
```

- 書き換えたら `git diff` を見せる。

## 7. リリースの PR を作る

ここで初めてコミットする。`main` は保護されているので、PR で入れる。**push と PR の作成は、必ず利用者に確かめてから行う。**

```bash
git switch -c release/v<版>
git add CHANGELOG.md package.json package-lock.json
git commit -m "chore(release): v<版>"
git push -u origin release/v<版>
gh pr create --base main --title "chore(release): v<版>" --body-file <一時ファイル>
```

- ブランチの名前は、ほかの作業と見分けられるように `release/v<版>` とする。`create-branch` スキルは使わない。
- PR の本文は[テンプレート](../../../.github/pull_request_template.md)に沿って書く。
- コミットと PR の末尾に付ける署名の行は、環境の指示（system-reminder など）に従う。
- マージは、利用者が頼んだときだけ行う（`gh pr merge --merge`）。

## 8. タグを打って送る

PR がマージされたら、`main` を最新にし、`package.json` が次の版になっていることを確かめてからタグを打つ。

```bash
git switch main && git pull --ff-only
git tag -a v<版> -m "v<版>"
```

**タグを送ると、その版のイメージを誰でも取れるようになり、同じ版は作り直せない。** AskUserQuestion で「タグを送る / 送らない」を聞き、送ると答えたときだけ `git push origin v<版>` を実行する。

## 9. 下書きができるまで見届ける

`release` のワークフローが、イメージを送り、リリースの下書きを作る。テストはしない。

- `gh run list --workflow release.yml --limit 1` で実行を探し、`gh run watch <ID> --exit-status` で終わりまで待つ。
- 失敗したら、`gh run view <ID> --log-failed` で理由を調べて伝える。一時的な失敗なら、利用者に確かめて `gh run rerun <ID> --failed` でやり直す。中身を直すときは、イメージを送る前ならタグの打ち直しを、送った後なら版を上げることを提案する。送ったタグを勝手に消さない。
- **下書きを公開しない。** `gh release view v<版> --json url,isDraft` で URL を調べて渡し、GitHub の画面で内容を確かめて公開してもらう。正式版なら、公開すると `latest` が付く。

## 10. ソースコードの控えを残す

利用者が公開した後に、Debian のソースコードを手元にも残す（[ソースコードの渡し方](../../../docs/architecture/licenses.md#ソースコードの渡し方)）。

```bash
docker pull ghcr.io/heognito/medoteh:<版>
npm run debian-sources -- ghcr.io/heognito/medoteh:<版>
```

最後に、版、タグ、リリースの URL、CHANGELOG に足した内容、残したソースコードのタグを短く報告する。
