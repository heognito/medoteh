#!/bin/sh
# コミットに入る内容から `openapi/` を作り直し、同じコミットに入れる（ADR-0005）。
# pre-commit フックが、整形の後に、リポジトリのルートで動かす。
set -eu

# 生成の結果を変えうるものが入っていなければ、何もしない。
# `src/domain/` の一覧も列挙の値になる。`openapi/` は、手で直されたときに元へ戻すために見る。
if git diff --cached --quiet -- \
  src/contract src/domain scripts/openapi openapi package-lock.json prettier.config.mjs ':!*.md'; then
  exit 0
fi

root=$PWD
staged=$(mktemp -d)
trap 'rm -rf "$staged"' EXIT

# 作業ツリーから作ると、コミットに入れない変更まで混ざる。入る内容だけを別の場所に取り出して使う。
git checkout-index --all --prefix="$staged/"
ln -s "$root/node_modules" "$staged/node_modules"
if ! (cd "$staged" && node scripts/openapi/generate.ts); then
  echo "openapi/ を作れないので、コミットを止めました。src/contract/ と scripts/openapi/ を確かめてください。" >&2
  exit 1
fi

# `git commit <ファイル>` は一時的なインデックスを使うので、git が渡した場所をそのまま使う。
# 作業ツリーを切り替えても同じ場所を指すよう、絶対パスにする。
index=$(git rev-parse --path-format=absolute --git-path index)
GIT_DIR=$(git rev-parse --absolute-git-dir) GIT_INDEX_FILE=$index GIT_WORK_TREE=$staged \
  git add --all -- openapi

# 手元のファイルもコミットと同じにする。`openapi/AGENTS.md` には触らない。
rm -rf openapi/paths openapi/schemas
cp -R "$staged/openapi/paths" "$staged/openapi/schemas" "$staged/openapi/openapi.json" openapi/
git update-index -q --refresh || true
