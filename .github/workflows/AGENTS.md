# .github/workflows/ の規則

GitHub Actions で動かすものを置く。理由は [ADR-0007](../../docs/adr/delivery/0007-publish-on-github.md) に書く。

- `release.yml` は、`v*` のタグを送ると動く。x64 と arm64 のイメージを GHCR に送り、リリースの下書きを作る。`latest.yml` は、人が下書きを公開すると動き、イメージに `latest` を付ける。テストのワークフローは置かず、テストはすべて手元で行う。
- **タグを送ると、その版のイメージを誰でも取れるようになる。** エージェントは、利用者に確かめずにタグを送らない。下書きの公開は利用者が行う。
- 権限は、初めは `contents: read` だけにし、要るジョブにだけ足す。ソースコードをビルドするジョブに、書き込む権限や秘密の値を渡さない。`pull_request_target` を使わない。
- アクションは、タグではなくコミットのハッシュで指定し、版をコメントに書く。タグは後から差し替えられる。
- GitHub のほかにも、このフォルダーを読むサービスがある（Gitea など）。どのジョブも、GitHub の外では動かないようにする。
- 変えたら `docker run --rm -v "$PWD:/repo:ro" -w /repo rhysd/actionlint` で調べる。
