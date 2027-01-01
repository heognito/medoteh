# src/app/ の規則

画面と Route Handler を置く。

- 画面は薄く保ち、部品は `src/features/` に置く。
- 画面ごとに `titled` でタブの名前を付ける。薬、病院、利用者の名前は入れない。
- `api/` の Route Handler は、入力の検証と HTTP への変換だけを行い、処理は `src/server/services/` に任せる。
- 応答の形は `src/contract/` で定義する。
