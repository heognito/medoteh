/** 確認用の、お薬手帳の QR の中身。患者も医療機関も架空のものとする。 */
import { jahisBytes } from "./qr-image.ts";

const DAY = 24 * 60 * 60 * 1000;

/** 確認用の QR 1 つ。 */
export interface PreviewCode {
  /** 画像のファイル名。何を確かめるかが分かる名前にする。 */
  readonly file: string;
  /** 確かめる手順。 */
  readonly steps: string;
  /** 1 枚の画像に写す QR の中身。 */
  readonly contents: readonly (readonly number[])[];
}

/** 今日から `ago` 日前の日付。JAHIS の西暦 8 桁で書く。 */
const dateOf = (now: number, ago: number) =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(now - ago * DAY).replaceAll("-", "");

const PHARMACY = "11,見本薬局 駅前店,13,4,1234567,,,,1";
const HOSPITAL = "51,医療法人 見本病院,13,1,1234567,1";
const patient = (name: string) => ["JAHISTC08,1", `1,${name},1,19800101,,,,,,,`];

/** 原文を見る画面を確かめるための QR の中身。画面に欄がない項目と、仕様書にない行を入れる。 */
export const originalCode = (now: number): number[] =>
  jahisBytes([
    "JAHISTC08,1",
    "1,見本 太郎,1,S550101,,見本県見本市 1-2-3,03-0000-0000,見本 花子 03-0000-0001,Ａ＋,,ミホン タロウ",
    "2,1,乳製品,1",
    "2,2,見本の薬（発熱）,2",
    `5,${dateOf(now, 0)},1`,
    PHARMACY,
    HOSPITAL,
    "201,1,確認H QR から登録した薬,1,錠,1,,1,,,",
    "301,1,【分１ 朝食後服用】,30,日分,1,1,,1",
    "999,仕様書にない行,1",
  ]);

/** 規格の機能で分かれた QR の中身（レコード 911）。薬と用法の間でも分ける。 */
function dividedCodes(now: number): number[][] {
  const names = ["見本錠Ａ", "見本錠Ｂ", "見本錠Ｃ", "見本錠Ｄ"];
  const [version, person] = patient("見本 太郎");
  const drugs = names.flatMap((name, index) => [
    `201,${index + 1},${name},${index + 1},錠,1,,1,,,`,
    `301,${index + 1},【分１ 朝食後服用】,14,日分,1,1,,1`,
  ]);
  const parts = [
    [person!, `5,${dateOf(now, 2)},1`, PHARMACY, HOSPITAL, ...drugs.slice(0, 3)],
    drugs.slice(3, 5),
    drugs.slice(5),
  ];
  return parts.map((lines, index) => jahisBytes([version!, ...lines, `911,10000000000001,3,${index + 1}`]));
}

/**
 * 用法の候補を確かめるための薬。レコード 201 と 301 になる。
 * @param form 剤形コード（別表 4）。1 は内服、3 は屯服
 */
const usageDrug = (rp: number, name: string, dose: number, usage: string, form: 1 | 3 = 1) => [
  `201,${rp},${name},${dose},錠,1,,1,,,`,
  `301,${rp},${usage},7,${form === 1 ? "日分" : "回分"},${form},1,,1`,
];

/**
 * 確認用の QR を作る。
 * @param now 今の時点。調剤日を今日や数か月前にするために使う
 */
export const previewCodes = (now: number): PreviewCode[] => [
  {
    file: "1-受診.png",
    steps:
      "初めに「手帳の持ち主として覚えますか？」に「覚える」と答える。内服、屯服、外用の 3 つの薬が、紙と同じ量で出る。" +
      "登録した後に同じ画像を選ぶと、「登録済みです」と出る。ごみ箱に入れてから選ぶと、元に戻せる。",
    contents: [
      jahisBytes([
        ...patient("見本 太郎"),
        `5,${dateOf(now, 0)},1`,
        PHARMACY,
        "15,見本 三郎,,1",
        HOSPITAL,
        "55,見本 次郎,内科,1",
        "201,1,ﾐﾎﾝｶﾌﾟｾﾙ5mg,6,Ｃ,1,,1,,,",
        "281,1,朝：３Ｃ、昼：２Ｃ、夕：１Ｃ,1",
        "291,1,眠くなることがあります。,1",
        "301,1,【分３ 毎食後服用】,14,日分,1,1,,1",
        "201,2,ﾐﾎﾝ錠60mg,1,錠,1,,1,,,",
        "301,2,【痛いとき】,10,回分,3,1,,1",
        "201,3,ﾐﾎﾝ軟膏0.12%,10,g,1,,1,,,",
        "301,3,【患部に塗布】,1,調剤,5,1,,1",
        "501,わからないことは薬局に聞いてください。,1",
      ]),
    ],
  },
  {
    file: "2-二日分と市販薬.png",
    steps:
      "3 件の記録に分かれて出る。1 件ずつ登録すると、残りの一覧に戻る。" +
      "昨日の薬は「残量を数える」に印が付き、90 日前の薬は、飲み終えているはずなので付かない。服用を終えた市販薬にも付かない。",
    contents: [
      jahisBytes([
        ...patient("見本 太郎"),
        `3,見本かぜ薬,${dateOf(now, 20)},${dateOf(now, 18)},2,1,`,
        ...[1, 90].flatMap((ago, index) => [
          `5,${dateOf(now, ago)},1`,
          PHARMACY,
          HOSPITAL,
          `201,1,見本錠${index + 1}0mg,2,錠,1,,1,,,`,
          "301,1,【分２ 朝夕食後服用】,28,日分,1,1,,1",
        ]),
      ]),
    ],
  },
  {
    file: "3-家族の薬.png",
    steps: "「1-受診」で持ち主を覚えた後に選ぶと、違う人の QR だと知らせる。登録は止められない。",
    contents: [
      jahisBytes([
        ...patient("見本 花子"),
        `5,${dateOf(now, 0)},1`,
        PHARMACY,
        HOSPITAL,
        "201,1,見本シロップ,15,ｍＬ,1,,1,,,",
        "301,1,【分３ 毎食後服用】,5,日分,1,1,,1",
      ]),
    ],
  },
  {
    file: "4-読めない項目.png",
    steps:
      "読めない日付、書かれていない単位と剤形、画面に出ないアレルギー歴について、知らせが出る。日付は確認の画面で入れる。" +
      "登録した後に、記録の「QR の原文を見る」で、アレルギー歴を確かめられる。",
    contents: [
      jahisBytes([
        ...patient("見本 太郎"),
        "2,1,乳製品,1",
        "5,20260231,1",
        PHARMACY,
        HOSPITAL,
        "201,1,見本の薬,3,,1,,1,,,",
      ]),
    ],
  },
  ...dividedCodes(now).map((content, index) => ({
    file: `5-三枚組-${index + 1}.png`,
    steps: [
      "この組の 3 枚を、好きな順に読む。「3 枚中 1 枚」と残りの番号が出て、揃うと、見本錠Ａ から Ｄ の 4 つの薬が 1 件の記録になる。" +
        "カメラでは、画像を次々に映すだけで続けて読める。",
      "途中で「1-受診」を読むと、別の QR だと知らせ、読み終えた分は残る。",
      "途中で「やめる」を押しても、読み終えた分は残る。「最初からやり直す」を押すと消える。",
    ][index]!,
    contents: [content],
  })),
  {
    file: "5-三枚組-全部.png",
    steps: "3 枚が 1 枚に写っている。1 度で全部を読む。",
    contents: dividedCodes(now),
  },
  {
    file: "6-用法の候補.png",
    steps:
      "「薬」の手順で、見本錠Ａ から Ｄ に「用法の候補あり」と出る。Ａ は 1 錠ずつ、Ｂ は朝 1 錠と夕 2 錠、Ｃ は 4 錠を 3 回に割れないので量が空欄、Ｄ は頓服になる。" +
      "見本錠Ｇ と Ｈ は、「お飲み下さい」と、前の薬や一般名の注記が付いていても候補が出る。" +
      "「この用法を使う」を押すと用法に入り、元の文も残る。押さなければ、文だけの用法で登録する。" +
      "見本錠Ｅ（隔日）と Ｆ（分３だけ）には、規則による候補が出ない。" +
      "「アカウント」の「実験的な機能」の「用法の AI 自動判別」に自分の AI を設定し、ON にしてから読むと、AI の答えも後から出る。Ｅ には「1 日おき」の候補が出て、Ｆ には出ないのが正しい。",
    contents: [
      jahisBytes([
        ...patient("見本 太郎"),
        `5,${dateOf(now, 0)},1`,
        PHARMACY,
        HOSPITAL,
        ...usageDrug(1, "見本錠Ａ", 3, "【分３ 毎食後服用】"),
        ...usageDrug(2, "見本錠Ｂ", 3, "【分２ 朝夕食後服用】朝１錠、夕２錠"),
        ...usageDrug(3, "見本錠Ｃ", 4, "【分３ 毎食後服用】"),
        ...usageDrug(4, "見本錠Ｄ", 1, "【疼痛時】1日3回まで", 3),
        ...usageDrug(5, "見本錠Ｅ", 1, "【隔日 朝食後服用】"),
        ...usageDrug(6, "見本錠Ｆ", 3, "【分３】"),
        ...usageDrug(7, "見本錠Ｇ", 2, "１日２回朝・夕食後にお飲み下さい"),
        "311,7,変更前：見本錠２００　２００ｍｇ(2錠),1",
        ...usageDrug(8, "見本錠Ｈ", 3, "１日３回　朝・昼・夕食後にお飲み下さい"),
        "311,8,一般：見本塩酸塩錠 １５ｍｇ,1",
      ]),
    ],
  },
  {
    file: "7-日付より前の薬.png",
    steps:
      "壊れた QR。見本錠Ａ は調剤日の行より前にあるので、薬の一覧には見本錠Ｂ だけが出て、画面に出ない項目があると知らせる。" +
      "登録した後に、記録の「QR の原文を見る」で、見本錠Ａ を確かめられる。",
    contents: [
      jahisBytes([
        ...patient("見本 太郎"),
        "201,1,見本錠Ａ,3,錠,1,,1,,,",
        `5,${dateOf(now, 0)},1`,
        PHARMACY,
        HOSPITAL,
        ...usageDrug(2, "見本錠Ｂ", 1, "【分１ 朝食後服用】"),
      ]),
    ],
  },
  {
    file: "8-二つ目の用法.png",
    steps:
      "見本錠Ａ に用法が 2 つ書かれている。用法には 1 つ目の「朝食後」だけが出て、画面に出ない項目があると知らせる。" +
      "登録した後に、記録の「QR の原文を見る」で、2 つ目の「夕食後」を確かめられる。",
    contents: [
      jahisBytes([
        ...patient("見本 太郎"),
        `5,${dateOf(now, 0)},1`,
        PHARMACY,
        HOSPITAL,
        ...usageDrug(1, "見本錠Ａ", 1, "【分１ 朝食後服用】"),
        "301,1,【分１ 夕食後服用】,14,日分,1,1,,1",
      ]),
    ],
  },
];
