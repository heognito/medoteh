# 脆弱性の知らせ方

medoteh は薬と病気の記録を扱う。脆弱性を見つけたら、公開する前に知らせてほしい。

An English version follows the Japanese text.

## 知らせ方

**公開の Issue、PR、Discussions には書かない。** 直した版が出る前に、ほかの人に悪用されるおそれがある。

[GitHub の非公開の報告](https://github.com/heognito/medoteh/security/advisories/new)から送る。GitHub のアカウントが要る。内容は、報告した人と medoteh の作者だけが読める。

次のことを書く。分かる範囲でよい。

- medoteh の版と、動かし方（直接公開か、リバースプロキシ経由か、LAN だけか）
- 何ができてしまうか
- 再現する手順

**本物の薬の記録、QR の中身、パスワード、鍵、サーバーのアドレスを入れない。** 再現には、作り物のデータを使う。ログや画面の写真を付けるときも、これらが写っていないかを確かめる。

確かめるときは、自分で動かしている medoteh だけを使う。ほかの人のサーバーを試さない。

## 受け取った後

1. 再現するかを確かめ、同じ報告の中で返事をする。個人で作っているので、時間がかかることがある。
2. 直した版を出す。直すのは最新の版だけなので、古い版を使っている人には更新してもらう。
3. 直した版が出てから、内容を GitHub で公開する。報告した人の名前は、望まれたときだけ載せる。

報奨金はない。

## 脆弱性に当たらないもの

[セキュリティモデル](docs/architecture/security-model.md)に、何を、誰から守るかを書いた。サーバーを操作できる人が DB のファイルを直接読めることのように、防がないと決めたものもある。迷ったら、非公開の報告で知らせてほしい。

使っているライブラリの脆弱性は、medoteh で悪用できると分かっているときに知らせてほしい。ライブラリそのものの脆弱性は、その作者に知らせる。

## English

Please do not report vulnerabilities in public issues, pull requests or discussions. Use [GitHub's private vulnerability reporting](https://github.com/heognito/medoteh/security/advisories/new) instead.

Include the medoteh version, how it is exposed (directly, behind a reverse proxy, or LAN only), the impact, and steps to reproduce. Never include real medical records, QR code contents, passwords, keys or server addresses. Test only against your own installation.

This is a personal project, so a reply may take some time. Only the latest version receives fixes. Details are published after a fixed version is released, and reporters are credited only if they wish. There is no bug bounty.
