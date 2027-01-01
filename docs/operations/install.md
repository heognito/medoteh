# 導入の手順

medoteh をセルフホストし、スマホから開くまでの手順。上から順に進める。

## 必要なもの

- いつも動かしておける Linux のサーバー。CPU は x64 とする。arm64（Raspberry Pi 4、5 など）は、エミュレーターで動くことを確かめたが、実機では確かめていない。
- [Docker Engine](https://docs.docker.com/engine/install/) と、Docker Compose 2.24.4 以降。版は `docker compose version` で分かる。
- インターネットへの接続。自分でイメージを作るなら、git も要る。
- サーバーの、LAN での IP アドレス。変わらないように、ルーターで固定しておく。

## 1. 起動する

イメージの用意のしかたは 2 つある。どちらでも、使い方とデータは同じである。

| 用意のしかた | 使うファイル | 向いている場合 |
| --- | --- | --- |
| [公開されたイメージを使う](#公開されたイメージを使う) | `compose.yaml` | ふつうはこちら。すぐに起動できる |
| [自分でイメージを作る](#自分でイメージを作る) | `compose.build.yaml` | ソースコードを確かめたいか、手を加えたいとき |

### 公開されたイメージを使う

```bash
mkdir medoteh && cd medoteh
curl -fsSLO https://raw.githubusercontent.com/heognito/medoteh/main/compose.yaml
curl -fsSL -o .env https://raw.githubusercontent.com/heognito/medoteh/main/.env.example
mkdir -m 700 medoteh-data
```

`.env` を開き、`MEDOTEH_TLS_HOSTS` をサーバーの IP アドレスに書き換える。

```bash
docker compose up -d --wait
```

### 自分でイメージを作る

```bash
git clone https://github.com/heognito/medoteh.git
cd medoteh
mkdir -m 700 medoteh-data
cp .env.example .env
```

`.env` を開き、`COMPOSE_FILE=compose.build.yaml` の行の先頭の `#` を消して、`MEDOTEH_TLS_HOSTS` をサーバーの IP アドレスに書き換える。

```bash
docker compose up -d --build --wait
```

最初は、イメージを作るのに数分かかる。

この後の手順で `compose.override.yaml` を作ったら、`.env` の行を `COMPOSE_FILE=compose.build.yaml:compose.override.yaml` に変える。書かないと、作ったファイルが読まれない。

### どちらの場合も

`Healthy` と出れば起動している。以後の `docker compose` も、このフォルダーで実行する。

`id -u` の結果が `1000` でなければ、起動の前に `sudo chown 1000:1000 medoteh-data` を実行する。medoteh は、UID 1000 の利用者として動くためである。

全員の記録と鍵は `medoteh-data/` に入る。コンテナを作り直しても残る。**このフォルダーを消すと、すべて消える。**

## 2. 管理者を作る

1. ログに出たコードを見る。

   ```bash
   docker compose logs medoteh | grep コード
   ```

2. スマホか PC で `https://<IP アドレス>:3443` を開く。同じ家のネットワークにつないでおく。
3. 「保護されていない」などの警告が出る。自己署名証明書を使っているためである。家の中では、詳細を開いて、このサイトへ進んでよい。
4. コードと、管理者のログイン名、パスワードを入れる。

コードは、起動するたびに変わる。違うと言われたら、最後に出たものを使う。

## 3. 家族のアカウントを作る

「アカウント」の「利用者の管理」で、1 人ずつ作る。決めたパスワードは、本人が最初のログインで変える。

管理者にも、ほかの人の記録は見えない。家族の記録を見るには、本人に「共有」で許可してもらう。

## 4. 公開のしかたを決める

| 使い方 | すること |
| --- | --- |
| 家の中だけ | このままでよい。毎回の警告を消すには、[証明書を端末に登録する](#証明書を端末に登録する) |
| 外からも、VPN（Tailscale など）を通して | 家の中と同じ。インターネットには公開しないので、公開するより安全である。VPN でのアドレスも `MEDOTEH_TLS_HOSTS` に足す |
| インターネットに公開し、証明書は自分で用意する | [正式な証明書を使う](#正式な証明書を使う) |
| インターネットに公開し、証明書もリバースプロキシに任せる | [リバースプロキシを使う](#リバースプロキシを使う) |

パスキーは、正式な証明書とドメイン名で開いたときに使える。IP アドレスで開いたときは使えない。

### 証明書を端末に登録する

自己署名のままでも、証明書を端末に登録すると警告が消え、偽のサーバーにつながったときに気づける。**必ず家の中のネットワークで行う。**

1. `.env` の `MEDOTEH_TLS_HOSTS` に、開くときの IP アドレスか名前があることを確かめる。直したら `docker compose up -d` を実行する。
2. サーバーで、証明書のファイルを作る。鍵は入らない。

   ```bash
   docker exec medoteh node -p "JSON.parse(fs.readFileSync('/data/self-signed.json')).cert" > medoteh.crt
   ```

3. `medoteh.crt` を端末に送り、登録する。

   | 端末 | 登録のしかた |
   | --- | --- |
   | iPhone、iPad | ファイルを開いてから、「設定」の「一般」、「VPN とデバイス管理」でインストールする。次に、「一般」、「情報」、「[証明書信頼設定](https://support.apple.com/ja-jp/102390)」で medoteh をオンにする |
   | Android | 「設定」の「セキュリティとプライバシー」、「セキュリティの詳細設定」、「暗号化と認証情報」、「証明書のインストール」で、「CA 証明書」を選ぶ。項目の名前は、機種と版で違う |
   | PC | ブラウザか OS の証明書の設定で、信頼する認証局として読み込む |

- Firefox は、端末に登録した証明書を使わないことがある。使えなければ、別のブラウザで開く。
- 証明書は 2 年あまりで切れる。`MEDOTEH_TLS_HOSTS` を増やしたときにも変わる。そのたびに登録し直す。
- 登録した端末は、`medoteh-data/self-signed.json` にある鍵で作られた、ほかのサイトの証明書も信じる。**このファイルは、だれにも渡さない。** 盗まれたか、medoteh を使うのをやめたら、端末から証明書を消す。

### 正式な証明書を使う

ドメイン名と、その証明書を持っているときに使う。

1. 証明書を置くフォルダーを作り、`fullchain.pem` と `privkey.pem` を入れる。UID 1000 の利用者が読めるようにする。

   ```bash
   mkdir -m 700 medoteh-certs
   sudo install -o 1000 -g 1000 -m 600 /path/to/fullchain.pem /path/to/privkey.pem medoteh-certs/
   ```

   使えるほかの名前と形式は[権限と安全](../architecture/security-and-sharing.md#正式な証明書)にある。

2. `compose.override.yaml` というファイルを作る。

   ```yaml
   services:
     medoteh:
       volumes:
         - ./medoteh-certs:/certs:ro
   ```

3. `.env` に `MEDOTEH_PORT=443` を足し、`docker compose up -d` を実行する。ルーターでは、443 番だけをサーバーに転送する。
4. `https://<ドメイン名>` を開き、警告が出ないことを確かめる。

証明書を更新したら、同じ場所のファイルを置き換える。medoteh は 10 秒ごとに調べ、再起動せずに読み直す。certbot の `live/` にあるのはリンクなので、フォルダーごとつながず、更新のたびに上の `install` を実行する。

### リバースプロキシを使う

証明書の取得と更新を、[Caddy](https://caddyserver.com/) に任せる例。ドメイン名をサーバーに向け、ルーターで 80 番と 443 番をサーバーに転送しておく。

1. `Caddyfile` というファイルを作る。`medoteh.example.com` は、自分のドメイン名に変える。

   ```caddyfile
   medoteh.example.com {
     header Strict-Transport-Security max-age=31536000
     reverse_proxy medoteh:3000
   }
   ```

2. `compose.override.yaml` というファイルを作る。

   ```yaml
   services:
     medoteh:
       # medoteh には、Caddy からだけつながるようにする。
       ports: !reset []
       environment:
         MEDOTEH_TLS: "off"
         MEDOTEH_TRUST_PROXY: "true"
     caddy:
       image: caddy:2
       restart: unless-stopped
       ports:
         - "80:80"
         - "443:443"
         - "443:443/udp"
       volumes:
         - ./Caddyfile:/etc/caddy/Caddyfile:ro
         - ./medoteh-caddy:/data
   ```

3. `docker compose up -d` を実行し、`https://<ドメイン名>` を開く。

ほかのリバースプロキシを使うときは、次を守る。

- medoteh と同じ Docker のネットワークにつなぎ、`http://medoteh:3000` に転送する。**`ports: !reset []` を外さない。** 3000 番をほかから届くようにすると、接続元を偽られる。
- `X-Forwarded-For`、`X-Forwarded-Host`、`X-Forwarded-Proto` を渡す。利用者が送ってきた値は、そのまま通さずに置き換える。`X-Forwarded-For` は、最後の値だけを接続元とみなす。

## インターネットに公開する前に

- [ ] 正式な証明書を使っている。**自己署名のままでは、偽のサーバーを見分けられず、パスワードを盗まれうる。**
- [ ] ルーターで転送しているのは、443 番だけ（Caddy の例では 80 番も）である。
- [ ] 管理者が 2 要素認証を有効にし、家族全員にも勧めた。任意なので、有効にするまでは、パスワードだけで守られる。だれが使っているかは「利用者の管理」で分かる。
- [ ] [バックアップ](backup.md)を定期的に取り、別の機器にも置いている。
- [ ] [更新](update.md)と、サーバーの OS の更新を続けられる。

ufw などのファイアウォールは、Docker が開けたポートを止めないことがある。`docker compose ps` で、開いているポートを確かめる。

## 記録を守る

medoteh は、DB を暗号化しない。サーバーのディスクを盗まれると、全員の記録を読まれる。**OS を入れるときに、LUKS などでディスクを暗号化しておく**ことを勧める。サーバーを操作できる人は、暗号化していても、すべての記録を読める。

ほかに残る危険は[受け入れるリスク](../architecture/security-model.md#受け入れるリスク)にある。

## うまく動かないとき

`docker compose logs --tail 50` で、理由を見る。

| 起きたこと | すること |
| --- | --- |
| `bind source path does not exist` と出る | `medoteh-data` を作っていない。`mkdir -m 700 medoteh-data` を実行する |
| `EACCES` や `permission denied` とログに出る | フォルダーかファイルの所有者が違う。`sudo chown -R 1000:1000 medoteh-data` を実行する。証明書のフォルダーも同じ |
| `port is already allocated` か `address already in use` と出る | ほかのものが同じポートを使っている。`.env` の `MEDOTEH_PORT` を変える |
| `The container name "/medoteh" is already in use` と出る | 前に `docker run` で作ったコンテナが残っている。データが `medoteh-data/` にあることを確かめ、`docker rm -f medoteh` で消してから起動し直す |
| サーバーからは開けるが、スマホから開けない | スマホが同じネットワークにあるか、アドレスが `https://` で始まるか、番号が合っているかを確かめる |
| ログインや保存で「このアドレスからは操作できません」と出る | リバースプロキシが `X-Forwarded-Host` を渡していない |
| カメラが使えない | アドレスを `https://` で開き、ブラウザにカメラを許可する |
| 設定を変えたのに反映されない | `docker compose restart` ではなく、`docker compose up -d` を実行する |
| `compose.override.yaml` の内容が効かない | 自分でイメージを作るときは、`.env` の `COMPOSE_FILE` にも書く（[自分でイメージを作る](#自分でイメージを作る)） |
| `ghcr.io` から取れず、`denied` か `not found` と出る | `MEDOTEH_VERSION` に書いた版がない。自分でイメージを作るなら、`.env` に `COMPOSE_FILE=compose.build.yaml` を書く |

## 次にすること

- [設定の一覧](settings.md): 変えられるものをすべて見る。
- [バックアップと復元](backup.md): **最初に 1 回取り、定期的に取るようにしておく。**
- [更新の手順](update.md)
- [コンテナの保守](maintenance.md): 状態やログを見る。停止した管理者を戻す。
