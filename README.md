# medoteh

セルフホストで使う、家族のための薬手帳アプリ。病院の処方薬も市販薬も記録し、飲む時刻と残りの数を知らせる。記録は自分のサーバーだけに置く。

> [!IMPORTANT]
>
> medoteh は、診断や治療のためのものではない。薬の飲み方は、必ず医師と薬剤師の指示に従う。通知は、サーバーや回線の都合で届かないことがある。お薬手帳の QR や AI から入れた内容は、紙の手帳や薬の袋と見比べてから登録する。

## できること

- **記録**: 処方薬と市販薬、病院と薬局、病名、金額を残す。お薬手帳の QR コード（JAHIS）を、カメラか画像から読み取る。
- **服薬と残量**: 飲む時刻に合わせて残りの数を計算し、飲んだ記録を付ける。海外へ行ったときの時差にも合わせる。
- **通知**: 飲む時刻と、薬が少なくなったことをメールで知らせる。
- **家族との共有**: 相手、記録の範囲、項目、期限を選んで、見せるか、直してもらう。
- **印刷**: 記録を薬手帳の形で印刷する。
- **安全**: HTTPS を内蔵する。2 要素認証とパスキーでログインを守れる。管理者でも、ほかの人の記録は画面から見られない。

画面はスマホを優先し、PC でも使える。言語は日本語だけである。

## 始め方

Linux のサーバーと、Docker（Compose 2.24.4 以降）が要る。CPU は x64 とする。arm64 のイメージもあるが、実機では確かめていない。

```bash
mkdir medoteh && cd medoteh
curl -fsSLO https://raw.githubusercontent.com/heognito/medoteh/main/compose.yaml
curl -fsSL -o .env https://raw.githubusercontent.com/heognito/medoteh/main/.env.example
mkdir -m 700 medoteh-data
# .env の MEDOTEH_TLS_HOSTS を、サーバーの IP アドレスに書き換えてから起動する
docker compose up -d --wait
docker compose logs medoteh | grep コード
```

`https://<IP アドレス>:3443` を開き、ログに出たコードで管理者を作る。最初はブラウザが警告を出す。警告の消し方、外から使う方法、自分でイメージを作る方法、うまく動かないときの対処は[導入の手順](docs/operations/install.md)にある。

## 使い続けるために

| 知りたいこと                           | 読む文書                                         |
| -------------------------------------- | ------------------------------------------------ |
| サーバーへの入れ方と、公開のしかた     | [導入の手順](docs/operations/install.md)         |
| 環境変数で変えられること               | [設定の一覧](docs/operations/settings.md)        |
| 新しい版にする方法と、戻し方           | [更新の手順](docs/operations/update.md)          |
| 記録を失わないための備え               | [バックアップと復元](docs/operations/backup.md)  |
| 状態やログの見方、停止した管理者の解除 | [コンテナの保守](docs/operations/maintenance.md) |

更新の前には、必ずバックアップを取る。

## 開発

[開発の手順](docs/development/setup.md)と[文書の一覧](docs/README.md)から読む。変更の送り方は[コントリビューター向けの説明](docs/development/git-workflow.md#コントリビューター向け)にある。

## ライセンス

[Apache License 2.0](LICENSE)。一緒に配るものとそのライセンスは、「アカウント」の「システム」で見られる。イメージからは、起動やログインをせずに、名前と全文の一覧を取り出せる。

```bash
id=$(docker create ghcr.io/heognito/medoteh)
docker cp "$id:/app/THIRD_PARTY_NOTICES.txt" .
docker rm -v "$id"
```

GPL や LGPL のソフトウェアのソースコードは、[ソースコードの入手方法](SOURCE_CODE.md)のとおりに手に入る。注意することは[ライセンスの文書](docs/architecture/licenses.md)にまとめている。

「QR コード」は、株式会社デンソーウェーブの登録商標である。

## 脆弱性を見つけたら

公開の Issue には書かず、[脆弱性の知らせ方](SECURITY.md)に従って知らせてほしい。
