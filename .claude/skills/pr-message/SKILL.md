---
name: pr-message
description: 今のブランチの PR のタイトルと本文を書く。マージ先のブランチを利用者に確かめ、コミットメッセージを主な材料に、差分で確かめながら、.github/pull_request_template.md の形で英語で書く。PR の説明文やタイトルを作ってほしい、PR を出したい、と言われたときに使う。
argument-hint: "[マージ先のブランチ]"
allowed-tools: Bash(git status:*), Bash(git branch:*), Bash(git log:*), Bash(git diff:*), Bash(git merge-base:*), Bash(git rev-parse:*), Bash(git rev-list:*), Bash(git symbolic-ref:*), Bash(git remote:*), Bash(git fetch:*), Bash(gh pr view:*), Bash(gh repo view:*), Read, AskUserQuestion
---

# PR のタイトルと本文を書く

今のブランチを、利用者が選んだブランチにマージする PR のタイトルと本文を書く。**同じブランチと同じコミットからは、毎回同じ構成の PR になる**ように、下の手順と規則を順に守る。

- 出力の言語: タイトルと本文は**英語**。利用者への質問と報告は、利用者の言語で行う。
- テンプレート: [.github/pull_request_template.md](../../../.github/pull_request_template.md)（リポジトリのルートからの相対パス）。
- タイトルの書式: リポジトリのルートに `.copilot-commit-message-instructions.md` があれば、そのヘッダーの規則に従う。なければ下の「タイトル」の規則に従う。

## 1. 今の状態を確かめる

```bash
git rev-parse --abbrev-ref HEAD     # 今のブランチ
git status --short                  # コミットしていない変更
git remote                          # リモートの有無
git branch --all --format='%(refname:short)'
```

- detached HEAD のときや、コミットが 1 つもないときは、理由を伝えて止める。
- コミットしていない変更があれば、**PR には入らない**ことを利用者に伝える（止めはしない）。

## 2. マージ先のブランチを利用者に確かめる

- 引数（`$ARGUMENTS`）でブランチが指定されていて、それが存在すれば、それをマージ先にする（確認は済んだものとする）。存在しなければ、そのことを伝えて下の質問をする。
- 指定がなければ、**必ず AskUserQuestion で聞く**。推測で決めない。
  - 候補は、今のブランチ以外から最大 4 つ。順に: リモートの既定のブランチ（`git symbolic-ref --short refs/remotes/origin/HEAD`）、`main`、`master`、`develop`、そのほか最近更新されたブランチ。存在するものだけを並べる。
  - 1 つ目の候補（既定のブランチがあればそれ）に「(Recommended)」を付ける。
  - 質問の文には、今のブランチの名前を入れる（例: 「`feature/x` をどのブランチにマージしますか？」）。

## 3. 比べる範囲を決める

- マージ先がリモートにもあれば、`git fetch --quiet <remote> <base>` で最新にし、`<remote>/<base>` と比べる。取得に失敗したら、ローカルの `<base>` と比べ、そのことを報告に書く。
- 比べる起点は `git merge-base <base-ref> HEAD`（以下 `MB`）。
- `git rev-list --count MB..HEAD` が 0 なら、マージする変更がないことを伝えて止める。

## 4. 材料を読む

**コミットメッセージを主な材料にし、差分で確かめる。**

```bash
git log --reverse --no-merges --format='--- %h%n%B' MB..HEAD   # コミットメッセージ（古い順）
git diff --stat MB...HEAD
git diff --name-status MB...HEAD
```

- 差分の本体（`git diff MB...HEAD -- <path>`）は、ファイルごとに必要なだけ読む。ロックファイル、生成物、バイナリは中身を読まない（変わったことだけを書く）。
- 差分が大きいときは、コミットメッセージと `--stat` から主な変更を決め、それに関わるファイルを優先して読む。読んでいないファイルについて、中身を推測して書かない。
- コミットメッセージと差分が食い違っていたら、**差分を正**とする。食い違いは「Notes for reviewers」に書き、報告でも伝える。
- `fixup!` / `squash!` のコミットや、取り消し合ったコミット（`revert` と元のコミットの両方が範囲にあるもの）は、最終的な差分の説明に含めない。
- `gh` が使えれば、`gh pr view --json number,title,url` で、このブランチの PR がもうあるかを確かめる（あれば報告で伝える）。

## 5. タイトルを書く

- Conventional Commits のヘッダーの形にする: `<type>(<scope>)!: <subject>`。
- コミットが 1 つなら、そのヘッダーをそのまま使う（規則に合っていなければ直す）。
- 複数なら、PR 全体の主な目的で `type` を 1 つ選ぶ（`feat` > `fix` > `perf` > `refactor` > そのほか、の順で優先。ドキュメントだけなら `docs`）。`scope` は、変更が 1 つの領域にまとまっているときだけ付ける。
- どれかのコミットに `!` か `BREAKING CHANGE:` があれば、タイトルにも `!` を付ける。
- subject は命令形の動詞で始め、先頭は小文字、末尾にピリオドを付けない。72 文字以内。

## 6. 本文を書く

テンプレートを Read で読み、**見出しの文言と順序を変えずに**埋める。

- HTML コメント（`<!-- -->`）は、書き方の指示として読み、出力からは消す。
- 見出しを足したり、消したり、並べ替えたりしない。テンプレートにない内容を書きたいときは、いちばん近い見出しの中に書く。
- 書くことがない見出しには、コメントの指示どおりの決まった文（`None.` / `Not tested.`）を書く。空のままにしない。
- 各見出しの書き方:
  - **Summary**: 何をする PR か、なぜかを 1〜3 文で。
  - **Changes**: 箇条書き。領域（ディレクトリ、パッケージ）ごとにまとめ、動詞で始める。ファイルの一覧だけにしない。
  - **Motivation**: コミットメッセージの本文に書かれた理由を元に書く。理由が書かれていなければ、差分から明らかなことだけを書く。
  - **Testing**: **この会話の中で実際に実行して確かめたこと**と、コミットメッセージに書かれた確認だけを書く。実行していないテストを「通った」と書かない。何もなければ `Not tested.`。
  - **Breaking changes**: `!` や `BREAKING CHANGE:` の内容と、移行のしかた。
  - **Related issues**: コミットメッセージかブランチ名に書かれた issue の番号だけを書く。番号を作らない。
  - **Notes for reviewers**: 慎重に見てほしい箇所、既知の制限、残っている作業、コミットと差分の食い違い。
- 文体: 簡潔な英語。絵文字を使わない。識別子とパスはバッククォートで囲む。
- 署名の行（例: 生成したツールの名前）は、環境の指示（system-reminder など）にあるときだけ、本文の最後に付ける。テンプレートには入れない。

## 7. 見せて、次のことを確かめる

1. タイトルを 1 つのコードブロック（`text`）に、本文を 1 つのコードブロック（`markdown`）に入れて見せる。その後に、比べた範囲（`<base-ref>` と `MB` の短いハッシュ、コミット数）と、食い違いや読まなかったファイルがあればそれを、利用者の言語で短く書く。
2. **PR を作るかどうかは、必ず利用者に聞く。** 勝手に push したり PR を作ったりしない。
   - `gh` が使えて、リモートがあるときだけ、AskUserQuestion で「PR を作る / draft で作る / 作らない（本文だけ使う）」を聞く。
   - 作るときは、ブランチがリモートになければ `git push -u <remote> HEAD` してよいかを先に確かめる。PR は `gh pr create --base <base> --title "<title>" --body-file <一時ファイル>` で作る（本文はシェルの引数に直接入れない）。
   - `gh` がないか、リモートがなければ、そのことを伝えて、見せたタイトルと本文で終える。
