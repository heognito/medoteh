# 更新の手順

medoteh を新しい版にする。データは、起動したときに自動で更新される。直接更新できる版の範囲は[版とデータの更新](../development/versioning.md#更新できる範囲)にある。

コマンドは、`compose.yaml` のあるフォルダーで実行する。

## 更新する

1. バックアップを取る。`medoteh-admin` がまだなければ、先に[取り出す](maintenance.md)。

   ```bash
   ./medoteh-admin backup /path/to/backups
   ```

2. 今の版を控えておく。問題があれば、すぐに戻せる。

   - 公開されたイメージを使っているとき: `./medoteh-admin status` に出る版を、書き留める。
   - 自分でイメージを作っているとき: 今のイメージに名前を付ける。

     ```bash
     docker tag medoteh medoteh:previous
     ```

3. 新しい版にして起動する。用意ができるまでは、前の版が動き続ける。

   - 公開されたイメージを使っているとき: `.env` に `MEDOTEH_VERSION` を書いていれば、先に新しい版に書き換える。

     ```bash
     docker compose pull
     docker compose up -d --wait
     ```

   - 自分でイメージを作っているとき:

     ```bash
     git pull
     docker compose build --pull
     docker compose up -d --wait
     ```

4. 保守の道具も新しくし、版と状態を確かめる。

   ```bash
   docker cp medoteh:/app/medoteh-admin .
   ./medoteh-admin status
   ```

5. 画面を開き、自分の記録と残量を確かめる。

止まっていた間の服薬は、起動したときに残量へ反映される。古い通知は送られない。

使わなくなった古いイメージは、`docker image prune` で消せる。`medoteh:previous` は残る。

## 起動しないとき

`docker compose logs --tail 50` で理由を見る。更新に失敗したときは、データを元に戻してから止まるので、記録は壊れていない。次の手順で、前の版に戻す。

## 前の版に戻す

まず、データはそのままで、前の版を起動する。

- 公開されたイメージを使っているとき: `.env` に `MEDOTEH_VERSION=<書き留めた版>` と書き、`docker compose up -d --wait` を実行する。次に更新するときは、この行を消すか書き換える。
- 自分でイメージを作っているとき:

  ```bash
  docker tag medoteh:previous medoteh
  docker compose up -d --wait
  ```

起動すれば、ここで終わりである。記録は失われない。

`unhealthy` と出て、ログに「データは、これより新しい版で使われている」とあるときは、更新の前に取ったバックアップにも戻す。**更新の後に登録した記録は失われる。**

```bash
./medoteh-admin restore /path/to/backups/medoteh-backup-<日時>.sqlite.gz
```

戻した後は、[確かめること](backup.md#戻した後に確かめること)を見る。自分でイメージを作っているときは、戻した後に `docker compose build` を実行すると、また新しい版になる。

### バックアップを取っていなかったとき

データの形が変わる更新では、medoteh が、更新の前に控えを自動で取っている。

1. `docker compose stop` で止める。
2. `medoteh-data/` にある `medoteh.sqlite`、`medoteh.sqlite-wal`、`medoteh.sqlite-shm` を、別のフォルダーへ移す。`-wal` を残すと、控えに新しい変更が混ざって壊れる。
3. `medoteh-data/backups/medoteh-v<前の版>-<UTC の日時>.sqlite` を、`medoteh-data/medoteh.sqlite` という名前でコピーする。所有者は UID 1000 とする。
4. `docker compose up -d --wait` で起動する。

控えは新しい 3 つまで、30 日だけ残る。
