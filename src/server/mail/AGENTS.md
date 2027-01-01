# src/server/mail/ の規則

利用者が登録したメールサーバーでの送信と、メールの文を置く。何をいつ送るかは `services/notifications.ts` が決める（[通知](../../../docs/architecture/dose-engine.md#通知)）。

- DB を読み書きしない。
- 送信は、必ず `send.ts` を通す。Nodemailer を直接使うと、接続先の制限（S-29）を通らない。
- 失敗は `MailError` で伝える。相手の応答の文、宛先、本文を、例外にもログにも入れない。
- 件名に薬の名前を入れない（S-31）。
- 文は `messages/` の `Mail` に置く。
- 本文は、同じ内容をただの文字と HTML の両方で送る。HTML は `html.ts` だけで作り、値は必ずただの文字に直して入れる（S-32）。
- HTML に、リンク、スクリプト、外から読み込むファイルを入れない。画像は、`icon.ts` が読むアプリのアイコン 1 つだけを、メールの中に入れて送る（[ADR-0021](../../../docs/adr/ui/0021-app-icon.md)）。見た目は `style` 属性に書く。
- HTML の色は、受け取る人のテーマに合わせる。値は `colors.ts` に置き、`src/app/themes.css` を変えたら一緒に変える。
