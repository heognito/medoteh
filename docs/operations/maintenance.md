# コンテナの保守

イメージにシェルは入っていない（[ADR-0006](../adr/delivery/0006-minimal-image.md)）。サーバーに入り、`medoteh-admin` を使う。最初に 1 回、コンテナから取り出す。medoteh を更新したら、取り出し直す。

```bash
docker cp medoteh:/app/medoteh-admin .
./medoteh-admin status              # 状態、版、メモリーと容量
./medoteh-admin logs --since 1h     # ログを見る。--follow で流し続ける
./medoteh-admin save-logs           # ログをファイルに保存する
./medoteh-admin backup              # 記録と鍵のバックアップを取る
./medoteh-admin restore <ファイル>  # バックアップに戻す
./medoteh-admin shell               # 中を調べる。データは読むだけ
```

- コンテナの名前が `medoteh` でなければ、`MEDOTEH_CONTAINER=<名前>` を付ける。すべての操作は `./medoteh-admin help` で分かる。
- `shell` では、`/data` に記録が、`/proc/1/root/app` にアプリが見える。コンテナが止まっていても、データは調べられる。
- データを変えるか、`apt` で道具を足すときだけ `root-shell` を使う。DB のファイルを変える前には、[バックアップ](backup.md)を取ってから medoteh を止める。
- `/data` には全員の記録と鍵が入っている。取り出したファイルと保存したログは、ほかの人に渡さない。
- ログは、コンテナを作り直すと消える。残すには、先に `save-logs` で保存する。`compose.yaml` では、合わせて 50 MB を超えると、古いものから消える。

## 停止した管理者を戻す

ログインの失敗が続いて管理者が停止し、ほかに管理者がいなければ、サーバーで実行する。

```bash
./medoteh-admin unlock <ログイン名>
```
