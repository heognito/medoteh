#!/bin/sh
# 指定した Debian のパッケージだけを写し、配布するイメージの土台を作る（ADR-0006）。
# 使い方: rootfs.sh <置き場所> <パッケージ>...
set -eu
out="$1"
shift

mkdir -p "$out/usr/lib" "$out/usr/lib64" "$out/etc" "$out/var/lib/dpkg/status.d"
# Debian は、これらを /usr の中へのリンクにしている。ライブラリを探す場所なので、同じ形にする。
ln -s usr/lib "$out/lib"
ln -s usr/lib64 "$out/lib64"

for package in "$@"; do
  dpkg -L "$package" | sed 's|^/||' | grep -v '^\.$' > /tmp/files
  tar -C / --no-recursion -cf - -T /tmp/files | tar -C "$out" -xpf -
  # dpkg は入れないが、入れたものの記録は残す。脆弱性の検査、ライセンスの一覧、ソースの収集に使う。
  dpkg-query -s "$package" > "$out/var/lib/dpkg/status.d/$package"
done

# 名前と UID の対応と、名前を引く順序。
printf 'root:x:0:0:root:/root:/usr/sbin/nologin\nmedoteh:x:1000:1000::/nonexistent:/usr/sbin/nologin\n' > "$out/etc/passwd"
printf 'root:x:0:\nmedoteh:x:1000:\n' > "$out/etc/group"
printf 'passwd: files\ngroup: files\nhosts: files dns\n' > "$out/etc/nsswitch.conf"
chmod 1777 "$out/tmp"
install -d -o 1000 -g 1000 -m 700 "$out/data"
