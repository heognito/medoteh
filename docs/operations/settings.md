# 設定の一覧

サーバー全体の設定は、環境変数で決める。**何も書かなくても動く**ので、変えたいものだけを `.env` に書く。

```bash
cp .env.example .env     # 最初の 1 回だけ
docker compose up -d     # 書き換えた後に、毎回実行する
```

- 1 行に 1 つ、`名前=値` と書く。`#` で始まる行は無視される。値を空にすると、初期値になる。
- `docker compose restart` では反映されない。必ず `docker compose up -d` を使う。
- 選べない値を書くと、medoteh は起動せず、理由をログに出す。名前を書き間違えたときは、何も知らせずに初期値で動く。

## よく使うもの

| 名前                                                | 初期値   | 選べる値                 |
| --------------------------------------------------- | -------- | ------------------------ |
| [`MEDOTEH_TLS_HOSTS`](#medoteh_tls_hosts)           | なし     | IP アドレスと名前        |
| [`MEDOTEH_PORT`](#medoteh_port)                     | `3443`   | ポート番号               |
| [`MEDOTEH_VERSION`](#medoteh_version)               | `latest` | 公開されている版         |
| [`MEDOTEH_PASSWORD_RESET`](#medoteh_password_reset) | `admin`  | `admin`、`recovery-code` |
| [`MEDOTEH_AI_ACCESS`](#medoteh_ai_access)           | `server` | `server`、`browser`      |

### `MEDOTEH_TLS_HOSTS`

自己署名証明書に載せる、サーバーの IP アドレスと名前。スマホや PC で開くアドレスに使うものを、カンマで区切ってすべて書く。

```dotenv
MEDOTEH_TLS_HOSTS=192.168.1.10,medoteh.local
```

- 書かなくても、警告を承認すれば開ける。[証明書を端末に登録して](install.md#証明書を端末に登録する)警告を消すには、必ず要る。
- 名前か IP アドレスを足すと、次の起動で証明書を作り直す。端末への登録も、やり直しになる。
- 正式な証明書を置いたときと、リバースプロキシを使うときは、使われない。

### `MEDOTEH_PORT`

スマホや PC から開くポート。`compose.yaml` だけが使う。`443` にすると、`https://192.168.1.10` のように番号を省いて開ける。

`127.0.0.1:3443` と書くと、サーバー自身からだけ開ける。

### `MEDOTEH_VERSION`

公開されたイメージの、使う版。`compose.yaml` だけが使う。`1.0.0` のように書くと、その版のまま変わらない。`latest` は最新の正式版を表す。前の版に戻すときにも使う（[更新の手順](update.md#前の版に戻す)）。

自分でイメージを作るとき（`compose.build.yaml`）は、使われない。

### `MEDOTEH_PASSWORD_RESET`

パスワードを忘れた人のために、管理者が再設定するときの条件。

| 値 | 動き | 向いている場合 |
| --- | --- | --- |
| `admin` | 管理者だけで再設定できる。したことは本人に知らせる | 管理者を信用できる家族 |
| `recovery-code` | 本人だけが持つ復旧コードも要る。2 要素認証を外すときも同じ | 管理者にも、記録を見られないようにしたいとき |

- `recovery-code` に変えると、すでに使っている人にも、次に開いたときに復旧コードを渡す。それまでは、その人のパスワードを再設定できない。
- `recovery-code` では、パスワードと復旧コードの両方をなくすと、**その人の記録を画面から開けなくなる**。
- どちらの値でも、サーバーを操作できる人は、データのファイルから記録を読める。

### `MEDOTEH_AI_ACCESS`

実験的な機能の「用法の AI 自動判別」で、だれが AI とやり取りするか。この機能は、本人が画面で ON にするまで動かない。

| 値        | 動き                                                                                 |
| --------- | ------------------------------------------------------------------------------------ |
| `server`  | サーバーがやり取りする。API キーは、サーバーの外に出ない                             |
| `browser` | 本人のブラウザがやり取りする。サーバーからつながらない、手元の PC の Ollama も使える |

`browser` では、API キーがブラウザに渡り、画面の守りも弱くなる。必要なときだけ選ぶ。AI の側にも、ほかのサイトからの通信（CORS）を許す設定が要る。違いは[やり取りする側](../architecture/ai-usage-guess.md#やり取りする側)にある。

## 公開のしかたで決めるもの

[導入の手順](install.md)の、選んだ公開のしかたに従って書く。1 つだけを変えない。

| 名前 | 初期値 | 意味 |
| --- | --- | --- |
| `MEDOTEH_TLS` | `auto` | `auto`: medoteh が HTTPS を提供する。`off`: しない。リバースプロキシに任せるときだけ `off` にする |
| `MEDOTEH_TRUST_PROXY` | `false` | `true`: リバースプロキシが送る `X-Forwarded-For`、`X-Forwarded-Host`、`X-Forwarded-Proto` を信用し、3000 番の HTTP をコンテナの外からも受け付ける |
| `MEDOTEH_CERTS_DIR` | `/certs` | [正式な証明書](install.md#正式な証明書を使う)を探す、コンテナの中のフォルダー。ふつうは変えず、`/certs` につなぐ |

**リバースプロキシがないのに `MEDOTEH_TRUST_PROXY=true` にしない。** 接続元を偽られ、ログインの失敗の制限をすり抜けられる。`MEDOTEH_TLS=off` だけにすると、パスワードと記録が暗号化されずに流れる。

## 秘密の鍵

| 名前 | 初期値 | 意味 |
| --- | --- | --- |
| `MEDOTEH_SECRET_KEY_FILE` | なし | 2 要素認証の鍵、SMTP のパスワード、AI の API キーを暗号化する鍵のファイル。コンテナの中の場所で書く |

指定しなければ、最初の起動で `medoteh-data/secret.key` を作る。ふつうはこれでよい。`medoteh-data/` だけを盗まれたときに備え、鍵を別の場所に置きたいときに使う。

薬の記録そのものは、この鍵では暗号化されない。記録も守るには、[ディスクを暗号化する](install.md#記録を守る)。

### 鍵を別の場所に置く

1. 鍵を用意する。使い始める前なら新しく作り、使い始めた後なら今の鍵を写す。

   ```bash
   mkdir -m 700 medoteh-key
   (umask 077 && openssl rand -base64 32 > medoteh-key/secret.key)   # 使い始める前
   cp -p medoteh-data/secret.key medoteh-key/                        # 使い始めた後
   ```

   鍵は、UID 1000 の利用者が読めるようにする。**使い始めた後に別の鍵へ変えない。** 2 要素認証、SMTP、AI の設定が読めなくなる。

2. `compose.override.yaml` に書く。すでにあれば、同じ見出しの下に足す。盗難に備えるなら、`./medoteh-key` の代わりに、別のディスクの場所を書く。

   ```yaml
   services:
     medoteh:
       environment:
         MEDOTEH_SECRET_KEY_FILE: /run/medoteh-key/secret.key
       volumes:
         - ./medoteh-key:/run/medoteh-key:ro
   ```

3. `docker compose up -d` を実行する。2 要素認証でログインできることを確かめてから、`medoteh-data/secret.key` を消す。

指定したファイルがなければ、medoteh は起動しない。[バックアップ](backup.md)には、この鍵も入る。

## ふつうは変えないもの

`compose.yaml` では、初期値のままで動くようにしてある。変えると、起動しないか、データが残らないことがある。

| 名前 | 初期値 | 意味 |
| --- | --- | --- |
| `MEDOTEH_TICK_INTERVAL_SECONDS` | `60` | 残量を減らし、通知を送る処理の間隔（秒）。1 から 3600 まで。長くすると、通知がその分だけ遅れる |
| `MEDOTEH_DATA_DIR` | `/data` | 記録、鍵、自己署名証明書を置く、コンテナの中のフォルダー。変えると、コンテナを作り直したときに記録が消えることがある。イメージの外で動かすときの初期値は `./data` |
| `MEDOTEH_HTTPS_PORT` | `3443` | コンテナの中の、HTTPS のポート。開くポートを変えるには、代わりに `MEDOTEH_PORT` を使う |
| `MEDOTEH_HTTP_PORT` | `3000` | コンテナの中の、HTTP のポート。ふつうは、コンテナの中の動作の確認だけに使う |

`TZ` を変えても、medoteh の動きは変わらない。時間帯は、利用者ごとに画面で選ぶ。

## `medoteh-admin` の設定

[保守の道具](maintenance.md)が使う。`.env` ではなく、実行するときに前に付ける。例: `MEDOTEH_CONTAINER=medoteh-2 ./medoteh-admin status`

| 名前                  | 初期値          | 意味                                   |
| --------------------- | --------------- | -------------------------------------- |
| `MEDOTEH_CONTAINER`   | `medoteh`       | 操作するコンテナの名前                 |
| `MEDOTEH_TOOLS_IMAGE` | `debian:latest` | 中を調べるときに、一時的に使うイメージ |

## 画面で決めるもの

次のものに、環境変数はない。利用者ごとに「アカウント」の画面で決める。

- 服用の時刻、時間帯、テーマ
- メールの通知と、送信に使う SMTP サーバー
- AI の接続先、API キー、モデル
- 2 要素認証、パスキー、共有
