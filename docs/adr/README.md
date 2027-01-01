# ADR の一覧

設計の判断と、その理由を残す。**全部は読まず、触る分野のものだけを読む。** コードの `ADR-0015` のような番号は、`docs/adr/*/0015-*.md` を指す。

## 構成、データの更新とバックアップ、開発のしくみ（`platform/`）

- [0001](platform/0001-single-process-and-http-api.md): 1 つのプロセスにまとめ、画面は HTTP API だけを使う
- [0002](platform/0002-language-independent-data.md): 用意した選択肢はコードで持ち、言語はアカウントごとに選ぶ
- [0003](platform/0003-versioning-and-migrations.md): 2 つ前のメジャーから直接更新でき、マイグレーションは自作の処理で適用する
- [0004](platform/0004-backup-from-the-server.md): バックアップはサーバーの上で取り、1 つのファイルだけで戻せるようにする
- [0005](platform/0005-commit-hooks.md): 整形と `openapi/` の生成は、コミットのフックに任せる

## イメージと公開（`delivery/`）

- [0006](delivery/0006-minimal-image.md): 配布するイメージには、動かすのに要るものだけを入れる
- [0007](delivery/0007-publish-on-github.md): GitHub で公開し、イメージは GitHub Actions で作って GHCR に置く

## 記録、用法、QR、印刷（`records/`）

- [0008](records/0008-visits-and-self-purchases.md): 記録の種類（受診、自己購入）と、薬の種類（処方薬、市販薬）を分ける
- [0009](records/0009-structured-usage-and-units.md): 用法を部品の組み合わせで持ち、単位にアイコンを付ける
- [0010](records/0010-qr-import-and-originals.md): QR の規格を差し替えられる形にし、原文は記録ごとに分けて持ち主だけに見せる
- [0011](records/0011-usage-suggestions.md): 用法の候補は押すまで使わず、AI は本人が選んだときだけ使う
- [0012](records/0012-print-as-a-handbook.md): 記録を薬手帳のシールの形にし、ブラウザの印刷で紙と PDF にする

## 服薬と残量（`doses/`）

- [0013](doses/0013-dual-stock-ledgers.md): 残量を自動と手動の 2 つの台帳で持ち、押し忘れた回を 1 回ずつ見つける
- [0014](doses/0014-stopping-pauses-the-schedule.md): 服用をやめたら、予定を終わらせずに止める
- [0015](doses/0015-time-zones.md): タイムゾーンはアカウントに持ち、変わったら現地の同じ時刻に飲む

## 守り、共有、通知（`accounts/`）

- [0016](accounts/0016-internet-facing-security.md): インターネットへの公開を前提に守り、HTTPS を内蔵する
- [0017](accounts/0017-passkeys.md): パスキーだけでログインでき、開いているアドレスのドメイン名に結び付ける
- [0018](accounts/0018-sharing.md): 共有は項目ごとの権限で管理し、相手の承認なしで始める
- [0019](accounts/0019-email-notifications.md): メールは受ける人の SMTP で送り、共有された薬は手帳ごとに分けて知らせる

## 画面とアイコン（`ui/`）

- [0020](ui/0020-themes-and-screen-structure.md): テーマは CSS の変数で切り替え、見出しを固定し、設定は分類から選ぶ
- [0021](ui/0021-app-icon.md): アプリのアイコンは見開きの手帳に書いた m とし、1 つの形から描く

## 書き方

- **今も有効な決定だけを置く。** 決定を変えたら、その ADR を書き直す。前の案は、同じ失敗を繰り返さないために要るなら「採らなかった案」に理由を残す。経緯は git の履歴に任せる。
- 1 つの関心事は 1 件にまとめる。新しい決定は、まず今の ADR に足せないかを考える。
- 見出しは「決定、受け入れること、採らなかった案」とする。理由は決定に添える。動作の細かい説明は `architecture/` に、手順は `operations/` に書き、リンクする。
- ファイル名は `<分野>/NNNN-英語の短い名前.md` とする。番号は分野をまたいで続け、使い回さない。次は 0022 とする。
