# medoteh の文書

medoteh は、セルフホスト型の薬手帳アプリである。この文書群は、何を作るか、どう作るか、なぜそう決めたかを記録する。

| 知りたいこと | 読む文書 |
| --- | --- |
| 何ができるアプリか | [要件](requirements/requirements.md) |
| 全体の構成と起動のしかた | [全体構成](architecture/overview.md) |
| SQLite の表 | [データモデル](architecture/data-model.md) |
| 服薬時刻と残量の計算 | [服薬と残量](architecture/dose-engine.md) |
| QR コードの読み取りと拡張 | [QR の取り込み](architecture/qr-import.md) |
| 用法の文から候補を作る方法 | [用法の候補](architecture/usage-guess.md) |
| AI で候補を作る方法とプロンプト | [用法の AI 自動判別](architecture/ai-usage-guess.md) |
| ライセンスで注意すること | [ライセンス](architecture/licenses.md) |
| 何を、誰から守るか | [セキュリティモデル](architecture/security-model.md) |
| ログイン、共有、秘密情報 | [権限と安全](architecture/security-and-sharing.md) |
| テストの分担 | [テスト方針](testing/strategy.md) |
| 開発環境での動かし方 | [開発の手順](development/setup.md) |
| 版の付け方と、データの更新の規則 | [版とデータの更新](development/versioning.md) |
| サーバーへの入れ方と、公開のしかた | [導入の手順](operations/install.md) |
| 環境変数で変えられること | [設定の一覧](operations/settings.md) |
| 新しい版にする方法と、戻し方 | [更新の手順](operations/update.md) |
| 状態やログの見方、アカウントの解除 | [コンテナの保守](operations/maintenance.md) |
| バックアップの取り方と戻し方 | [バックアップと復元](operations/backup.md) |
| 変更の送り方（コントリビューター） | [git の運用](development/git-workflow.md#コントリビューター向け) |
| ブランチ、コミット、push の規則（AI エージェント） | [git の運用](development/git-workflow.md#ai-エージェント向け) |
| 決定の理由 | [ADR の一覧](adr/README.md) |

要件を変えたら要件の文書を、設計の判断を変えたら ADR を、同じ変更の中で更新する。
