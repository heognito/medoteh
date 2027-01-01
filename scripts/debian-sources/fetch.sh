#!/bin/sh
# 一覧（1 行に「名前=版」）のソースを取ってきて、展開する。1 件でも取れなければ、失敗で終わる。
# 使い方: fetch.sh <一覧> <置き場所>
set -eu
list="$1"
export OUT="$2"

# 今の Debian で配られている分は、署名を確かめられる apt で取る。
sed -i 's/^Types: deb$/Types: deb-src/' /etc/apt/sources.list.d/debian.sources
apt-get update
mkdir -p "$OUT/original" "$OUT/unpacked"

cat > /tmp/one.sh <<'ONE'
set -eu
name="${1%%=*}"
version="${1#*=}"
folder="$OUT/original/${name}_${version}"
mkdir -p "$folder"
cd "$folder"
if ! apt-get source --download-only --only-source "$1" >/tmp/"$name".log 2>&1; then
  # 新しい版に置き換わったものは、過去の版が残る snapshot から取る。
  rm -f ./*
  site=https://snapshot.debian.org
  escaped="$(printf %s "$version" | jq -sRr @uri)"
  curl -fsSL --retry 5 --retry-all-errors "$site/mr/package/$name/$escaped/srcfiles?fileinfo=1" |
    jq -r '.fileinfo | to_entries[] | "\(.key) \(.value[0].name)"' > /tmp/"$name".files
  while read -r hash file; do
    curl -fsSL --retry 5 --retry-all-errors -o "$file" "$site/file/$hash"
    echo "$hash  $file" | sha1sum -c --quiet
  done < /tmp/"$name".files
fi
# 展開のときに、.dsc に書かれたチェックサムも確かめられる。
dpkg-source --no-copy -x ./*.dsc "$OUT/unpacked/${name}_${version}" >/tmp/"$name".log 2>&1 || { cat /tmp/"$name".log >&2; exit 1; }
# gcc のように、元のソースを圧縮したまま入れているものも、読めるように展開する。
cd "$OUT/unpacked/${name}_${version}"
for archive in ./*.tar.*; do
  case "$archive" in *.tar.gz | *.tar.xz | *.tar.bz2) tar -xf "$archive" ;; esac
done
ONE
# 取得先に負担をかけないよう、同時に取る数を抑える。
xargs -P 4 -I{} sh /tmp/one.sh {} < "$list"

# 作者の変更の履歴は要らない。ソースの中に紛れていても残さない。
find "$OUT/unpacked" -name .git -prune -exec rm -rf {} +
test "$(find "$OUT/original" -name '*.dsc' | wc -l)" -eq "$(wc -l < "$list")"
chmod -R a+rX "$OUT"
