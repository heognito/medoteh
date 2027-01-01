# ソースコードの入手方法

medoteh のイメージには、GPL、LGPL などのライセンスで配られているソフトウェアが入っている。そのソースコードを手に入れる方法を書く。

An English version follows the Japanese text.

## medoteh のソースコード

<https://github.com/heognito/medoteh> にある（Apache License 2.0）。

## Debian のパッケージのソースコード

イメージには、glibc や gcc のライブラリなど、Debian のパッケージが入っている。medoteh は中身を変えていない。

対応するソースコードは、medoteh のイメージと同じ GitHub の Container Registry で、`ghcr.io/heognito/medoteh-debian-sources` として公開している。タグは medoteh の版と同じである。無料で、誰でも取れる。

```bash
id=$(docker create --platform linux/amd64 ghcr.io/heognito/medoteh-debian-sources:<medoteh の版> -)
docker cp "$id:/sources" medoteh-debian-sources
docker rm "$id"
```

`original/` に、Debian が配っているままのソースコードが、パッケージごとに入っている。中身は CPU の種類によらないので、arm64 でも同じコマンドを使う。

同じものは、Debian の保管先 <https://snapshot.debian.org/> からも取れる。版ごとのページは、medoteh のイメージに入っている `/app/THIRD_PARTY_NOTICES.txt` に、パッケージの名前と一緒に書いてある。

うまく取れないときは、<https://github.com/heognito/medoteh/issues> で知らせてほしい。

## English

medoteh itself is available under the Apache License 2.0 at <https://github.com/heognito/medoteh>.

The medoteh container image includes unmodified Debian packages, some of which are licensed under the GPL or the LGPL. The corresponding source code is published free of charge in the same registry as `ghcr.io/heognito/medoteh-debian-sources`, tagged with the same version as medoteh. Use the commands above to copy it out; the original Debian source packages are in `original/`.

The same source code is also available from <https://snapshot.debian.org/>. The page for each package is listed in `/app/THIRD_PARTY_NOTICES.txt` inside the medoteh image.

If you have trouble obtaining it, please open an issue at <https://github.com/heognito/medoteh/issues>.
