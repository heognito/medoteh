---
name: create-branch
description: base ブランチと目的を受け取り、規則に合う名前を決めて、ローカルに git のブランチを作る。足りない情報は利用者にインタビュー形式で聞く。「ブランチを作って」「〜用のブランチを切って」と言われたときに使う。
argument-hint: "[base ブランチ] [目的]"
allowed-tools: Bash(git status:*), Bash(git branch:*), Bash(git rev-parse:*), Bash(git show-ref:*), Bash(git check-ref-format:*), Read, AskUserQuestion
---

# ブランチを作る

名前の規則と運用は [git の運用の「AI エージェント向け」](../../../docs/development/git-workflow.md#ai-エージェント向け)にある。先にこの節を読む。利用者への質問と報告は、利用者の言語で行う。

## 1. 今の状態を確かめる

```bash
git rev-parse --is-inside-work-tree
git branch --show-current
git status --short
git branch --format='%(refname:short)'
```

- git のリポジトリでないか、コミットが 1 つもなければ、そのことを伝えて止める。勝手に `git init` やコミットをしない。

## 2. パラメータを読む

受け取った内容: `$ARGUMENTS`

- 最初の語が、あるブランチの名前と一致すれば、それを base、残りを目的とする。
- 一致しなければ、全体を目的とみなす。ただし、最初の語がブランチ名のつもりに見えるとき（例: `develop ログインの修正`）は、そのブランチがないことを伝えて base を聞く。
- 依頼の文に base や目的が書かれていれば、それも使う。

## 3. 足りないものを聞く

両方そろっていれば、何も聞かずに手順 4 へ進む。足りないものだけを聞き、推測で埋めない。

- **base がない**: AskUserQuestion で聞く。候補は、`main`、今いるブランチ、最近更新したブランチの順に、重複を除いて最大 4 つ。1 つ目に「(Recommended)」を付ける。候補が 1 つしかなければ、質問せずにそれを使い、報告で伝える。
- **目的がない**: 「何のためのブランチですか？（例: JAHIS の QR を読み取れるようにする）」と普通の文で聞き、答えを待つ。
- **目的があいまいで type を選べない**（例: 「いろいろ直す」）: 何を変えるのかを 1 回だけ聞き直す。

コミットしていない変更があり、base が今いるブランチと違うときは、変更が新しいブランチに持っていかれることを伝え、続けるかを聞く。勝手に stash やコミットをしない。

## 4. 名前を決める

[ブランチの名前](../../../docs/development/git-workflow.md#ブランチの名前)に従って 1 つに決める。同じ名前があれば、末尾に `-2`、`-3` と付ける。`git check-ref-format --branch <名前>` で、使える名前かを確かめる。

## 5. 作る

```bash
git switch --no-track -c <名前> <base>
```

失敗したら、エラーを伝えて止める。`--force` や `--discard-changes` で押し通さない。

## 6. 報告する

ブランチの名前、base とそのコミットの短いハッシュ、持っていったコミットしていない変更を短く伝える。**push はしない。push するかも聞かない。**
