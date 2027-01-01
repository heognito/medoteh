# src/codecs/ の規則

QR の規格ごとの読み取りを置く。バイト列を受け取り、規格によらない形（`codec.ts` の `DecodedCode`）に直す。

- 規格に固有の処理は、規格ごとのフォルダーの外に出さない。規格を足すときは、`MedicationCodeCodec` を実装して `index.ts` の一覧に足す（[ADR-0010](../../docs/adr/records/0010-qr-import-and-originals.md)）。
- `src/domain/` を含めて、ほかの層を import しない。
- JAHIS の解析はライブラリの [jahis-techo-codec](https://github.com/heognito/jahis-techo-codec) に任せ、`jahis/` では結果を共通の形に直すだけにする。読み方の不具合は、ライブラリの側で直して版を上げる。
- ライブラリの型と名前を、`jahis/` の外に出さない。警告などの名前は API の応答に使うので、対応表で直す。
- 中身は、誰が作ったか分からない入力として扱う。読めない項目で例外を投げず、空にして警告を付ける。
- 薬の量は 10 進の文字列のまま渡し、数値に直さない。
- 規格にない推定をしない。推定が要るものは、利用者が確認画面で決める。
- 患者の情報と原文を、例外の文やログに入れない。
