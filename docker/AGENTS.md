# docker/ の規則

配布するイメージの定義を置く。

- BuildKit のない環境でもビルドできるようにする。
- 使わないものをイメージに入れない（[ADR-0006](../docs/adr/delivery/0006-minimal-image.md)）。依存を足すか版を上げたら、依存の依存として増えたものも確かめる。ビルドだけに使うものは、ビルドの後で消す。
- 配るイメージにシェルや道具を足さない（[ADR-0006](../docs/adr/delivery/0006-minimal-image.md)）。調べるための機能は、コンテナの外で動く `medoteh-admin` に足す。
- `medoteh-admin` は、docker と POSIX の sh だけで動くようにする。データを変えられる操作は、読むだけの操作と分ける。
- Node.js の版を変えるときは、CPU ごとのチェックサムも公式の `SHASUMS256.txt` の値に変える。
