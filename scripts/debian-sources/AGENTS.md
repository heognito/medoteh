# scripts/debian-sources/ の規則

配布するイメージに入っている Debian のソースコードを、手元に残すイメージと、公開するイメージを作る。目的と方針は[ソースコードの渡し方](../../docs/architecture/licenses.md#ソースコードの渡し方)に書く。

- イメージの名前は `medoteh-debian-sources` で固定する。タグは `from-<medoteh の版>-debian-<Debian の版>` とし、その版から使い始めた Debian を表す。Debian の中身が変わらなければ、次の版でも同じイメージを使う。
- 作ったイメージを上書きしたり、消したりしない。配っている版のソースコードを、いつでも渡せるようにするためである。同じ版で中身が変わったら、タグに `-r2` のように付ける。
- 一覧を手で書かない。配布するイメージの `dpkg` から調べ、別のソースを取り込んで作られたもの（Built-Using、Static-Built-Using）も含める。
- 1 件でも取れなければ失敗させる。足りないまま残ると、求められたときまで気づけない。
- `medoteh-debian-sources` は手元だけに置く。土台の Debian の分のソースコードまで渡すことになるので、公開しない。
- 公開するのは、`public.Dockerfile` で作る `ghcr.io/heognito/medoteh-debian-sources:<medoteh の版>` だけとする。`scratch` の上に、Debian が配っているままのソースだけを入れる。プログラムを足さない。
- `published.ts` は、前の版と一緒に公開したイメージのラベル（入っているソースの一覧）を読み、同じ中身なら、作り直さずに使わせる。調べられないときは作る。
- 公開するイメージの中身を `public.Dockerfile` や `fetch.sh` で変えたら、`sources.ts` の `LABEL` の名前も変える。一覧が同じだと、前の中身のものが使われ続ける。
- この道具は送信しない。送るのは `release` のワークフローだけとする（[ADR-0007](../../docs/adr/delivery/0007-publish-on-github.md)）。
