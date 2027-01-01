/**
 * 確認用のデータを作る。確認専用のコンテナの中で、`start.ts` が 1 回だけ実行する。
 *
 * 何日も待たないと起きない状態を、本物の処理に過去の時刻を渡して作る。
 * 普段の環境で実行しないよう、利用者が 1 人でもいれば、何もせずに失敗する。
 */
import { mock } from "node:test";
import type { DosageInput } from "../../src/contract/dosage.ts";
import type { PrescriptionInput } from "../../src/contract/prescription.ts";
import { localTime } from "../../src/domain/schedule.ts";
import { DEFAULT_TIME_ZONE } from "../../src/domain/time-zone.ts";
import { createOneTimeCode } from "../../src/server/codes.ts";
import { getDatabase } from "../../src/server/db/client.ts";
import { findUserByLoginName, hasUsers, updateUser } from "../../src/server/repositories/users.ts";
import { issueSetupCode } from "../../src/server/setup-code.ts";
import { setUpAdministrator } from "../../src/server/services/accounts.ts";
import { createAccount } from "../../src/server/services/administration.ts";
import { importCodeRecord } from "../../src/server/services/codes.ts";
import { createPrescription, setStock } from "../../src/server/services/prescriptions.ts";
import { authenticate, startSession } from "../../src/server/services/sessions.ts";
import { createShare } from "../../src/server/services/shares.ts";
import { settleEveryone, settleUser, startManualStock } from "../../src/server/services/stock.ts";
import { setMedicationStatus } from "../../src/server/services/stopping.ts";
import { createOwnTiming } from "../../src/server/services/timings.ts";
import { originalCode } from "./codes.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const LOGIN_NAME = "preview";
/** 共有の相手になる、2 人目のログイン名。 */
const FAMILY_NAME = "preview-family";

const db = getDatabase();
if (hasUsers(db)) throw new Error("すでに使われている環境には、確認用のデータを入れない");

const now = Date.now();
mock.timers.enable({ apis: ["Date"], now });

/** 今より `ago` ミリ秒前にいるものとして、本物の処理を動かす。 */
function at<Result>(ago: number, action: () => Result): Result {
  mock.timers.setTime(now - ago);
  try {
    return action();
  } finally {
    mock.timers.setTime(now);
  }
}

/** 記録と時刻を足す先の利用者。 */
let ownerId: number;

/** 今より `ago` ミリ秒前の時刻を、自分の時刻として足す。 */
const timingAt = (ago: number, name: string) =>
  createOwnTiming(ownerId, { name, icon: "mug", time: localTime(new Date(now - ago), DEFAULT_TIME_ZONE) });

/** 1 回に 1 錠ずつ飲む用法。 */
const dosageOf = (
  doses: readonly Pick<Extract<DosageInput, { kind: "scheduled" }>["doses"][number], "slot" | "timing">[],
  dayRule: "daily" | "every_other_day" = "daily",
): DosageInput => ({
  kind: "scheduled",
  mealRelation: "after_meal",
  doses: doses.map((dose) => ({ ...dose, amount: "1" })),
  dayRule,
  weekdays: [],
});

/**
 * 記録を足し、最初の薬を返す。
 * @param steps 確かめる手順。メモに書く
 * @param others 同じ記録に入れる、ほかの薬の名前。用法と量は最初の薬と同じにする
 * @param code QR から登録した記録にするときの、QR の中身
 */
function add(
  name: string,
  dosage: DosageInput,
  steps: string,
  others: readonly string[] = [],
  code?: readonly number[],
) {
  const today = new Date().toISOString().slice(0, 10);
  const prescription: PrescriptionInput = {
    kind: "visit",
    visitedOn: today,
    dispensedOn: today,
    hospital: "確認用の病院",
    pharmacy: null,
    conditions: [],
    hospitalPaidYen: null,
    pharmacyPaidYen: null,
    note: steps,
    medications: [name, ...others].map((name) => ({
      id: null,
      kind: "prescription",
      name,
      dosageForm: "internal",
      doseAmount: null,
      unit: { code: "tablet", name: null },
      dosage,
      usage: "",
      days: 30,
      totalOverride: "60",
      acquired: true,
      shop: null,
      purchasedOn: null,
      paidYen: null,
      tracking: { firstDoseAt: null },
    })),
  };
  const record = code
    ? importCodeRecord(ownerId, { codes: [Buffer.from(code).toString("base64")], record: 0, prescription })
    : createPrescription(ownerId, prescription);
  console.log(`\n■ ${name}\n${steps}`);
  return record.medications[0]!;
}

// 決まりより短いと、開いた後にパスワードの変更を求められる。
const password = createOneTimeCode(4);
const origin = { address: "127.0.0.1", device: "?" };
await setUpAdministrator({ code: issueSetupCode(), loginName: LOGIN_NAME, password }, origin);
const userId = findUserByLoginName(db, LOGIN_NAME)!.id;
ownerId = userId;
console.log(`ログイン名: ${LOGIN_NAME}\nパスワード: ${password}`);

// 残量のずれの知らせ（R-14 から R-14d）。手動の管理を ON にしてから、何日か押さずに過ごした状態にする。
at(4 * DAY, () => {
  settleUser(db, userId, new Date());
  updateUser(db, userId, { manualStock: true });
  startManualStock(db, userId, new Date());
  add(
    "確認A 何回分もたまった薬",
    dosageOf([
      { slot: "morning", timing: null },
      { slot: "evening", timing: null },
    ]),
    "「今日」の上の知らせで、「すべて飲んだ」「すべて飲まなかった」「実数を入力」と、「1 回ずつ答える」を試す。" +
      "答えると、自動と手動の残量がそろう。記録の画面にも、同じ知らせが出る。",
  );
});

// 服用の中止（R-17、R-17a）。やめてから何日かたった状態にする。
const stopped = at(4 * DAY, () =>
  add(
    "確認E 2 日前にやめた薬",
    dosageOf([
      { slot: "morning", timing: null },
      { slot: "evening", timing: null },
    ]),
    "自動の残量は、やめる前の 2 日分だけ減って 56 錠になっている。「今日」の一覧にも、上の知らせにも出ない。" +
      "記録の画面で「再開する」を押しても、やめていた 2 日分は減らず、「次は」に次の回が出る。やめる前に押し忘れた 4 回分も、知らせに出る。",
  ),
);
at(2 * DAY, () =>
  setMedicationStatus(userId, stopped.id, { status: "stopped", reason: "recovered", switchedTo: null }),
);

// 処方の単位の中止と再開（R-17a）。1 つだけ先にやめておき、残りをまとめてやめられる状態にする。
const alone = add(
  "確認F 1 つ目の薬（先にやめた）",
  dosageOf([{ slot: "morning", timing: null }]),
  "記録の画面のいちばん下で「すべての薬をやめる」を押すと、2 つ目と 3 つ目もやめられる。" +
    "続けて「まとめてやめた 2 つの薬を再開する」を押すと、その 2 つだけが戻り、1 つ目は中止のまま残る。",
  ["確認F 2 つ目の薬", "確認F 3 つ目の薬"],
);
setMedicationStatus(userId, alone.id, { status: "stopped", reason: "doctor", switchedTo: null });

const threeHours = timingAt(3 * HOUR, "3 時間前");
const fortyMinutes = timingAt(40 * MINUTE, "40 分前");
// 昨日の同じ時刻の回が入らないよう、1 日より短く戻る。
at(20 * HOUR, () => {
  add(
    "確認B 今日の分を押し忘れた薬",
    dosageOf([{ slot: null, timing: { id: threeHours.id } }]),
    "知らせで「飲まなかった」を押すと、「今日」の一覧に「飲みませんでした」と出る。" +
      "そこから取り消すと、知らせに戻る。",
  );
  add(
    "確認C 待つ時間を短くすると出る薬",
    dosageOf([{ slot: null, timing: { id: fortyMinutes.id } }]),
    "初めは知らせに出ない。「アカウント」の「薬の残量」で、押し忘れを知らせるまでの時間を 30 分にすると出る。",
  );
});

// 移った後に近すぎる回（R-52d）。時差が 2 時間のバンコクへ移ると、40 分前に飲んだ回が、1 時間 20 分後にまた来る。
at(20 * HOUR, () =>
  add(
    "確認G 旅行先でまたすぐ来る薬",
    dosageOf([{ slot: null, timing: { id: fortyMinutes.id } }]),
    "この環境を作ってから 1 時間のうちに試す。「アカウント」の「時刻」で、タイムゾーンを「Asia/Bangkok」に変えると、" +
      "「今日」の上に、飲む時刻が変わった案内と、この薬を飲むかの確認が出る（時刻が同じ「確認C」も出る）。" +
      "「飲まない」を押すと一覧に「飲まないことにしました」と出て、そこから取り消せる。" +
      "記録の画面の「飲む時刻」で日本標準時を選ぶと、確認が消え、「次は」の下に元の場所の時刻が出る。",
  ),
);

// 残量だけを直しても、「1 日おき」の予定が変わらない（R-10）。次の回を 1 日後ろにずらし、次の朝を休みの日にする。
const resting = add(
  "確認D 1 日おきの薬",
  dosageOf([{ slot: "morning", timing: null }], "every_other_day"),
  "「残量を直す」で、次に飲む回を選ばずに残量だけを変えて保存する。「次は」の日時が変わらなければよい。",
);
const nextDose = new Date(resting.stock!.nextDoseAt!).getTime() + DAY;
setStock(userId, resting.id, { amount: "60", firstDoseAt: new Date(nextDose).toISOString() });

// メールの通知（R-35）。設定する間を空けて、すぐ後に 2 回の時刻が来る。1 回飲むと、残りが 4 日分から 3 日分になる。
const running = add(
  "確認I もうすぐ時刻が来て、残りも少なくなる薬",
  dosageOf(
    [15, 30].map((minutes) => ({ slot: null, timing: { id: timingAt(-minutes * MINUTE, `${minutes} 分後`).id } })),
  ),
  "「アカウント」の「通知」で、メールサーバーと受け取るアドレスを決め、テストメールが届いたら「メールで知らせる」を ON にする。" +
    "この環境を作ってから 15 分後と 30 分後に、薬の時間を知らせるメールが届く。最初の回のころに、残りが少ないことのメールも 1 通だけ届く。" +
    "ON にした後でログインし直すと、1 分ほどで、ログインを知らせるメールが届く。",
);
setStock(userId, running.id, { amount: "8", firstDoseAt: null });

// QR の原文（R-24a）。画面に欄がない項目と、見出しの分からない行を入れておく。
add(
  "確認H QR から登録した薬",
  dosageOf([{ slot: "morning", timing: null }]),
  "記録の画面の下のほうにある「QR の原文を見る」を押す。アレルギー歴と緊急連絡先が見出し付きで出て、知らない行は「その他」に出る。" +
    "「元の文字を表示」で、QR の文字がそのまま見られる。手で入力した「確認A」などには、このリンクが出ない。",
  [],
  originalCode(now),
);

// 閲覧の共有（R-42 から R-49）。2 人目の手帳を、押し忘れた回がある状態で、1 人目に見せる。
await createAccount(authenticate(startSession(db, userId, origin))!, { loginName: FAMILY_NAME, password }, origin);
const familyId = findUserByLoginName(db, FAMILY_NAME)!.id;
// すぐに相手の側も試せるように、最初のログインでのパスワードの変更を省く。
updateUser(db, familyId, { mustChangePassword: false });
console.log(`\n2 人目のログイン名: ${FAMILY_NAME}（パスワードは同じ）`);
ownerId = familyId;
at(20 * HOUR, () => {
  updateUser(db, familyId, { manualStock: true });
  startManualStock(db, familyId, new Date());
  add(
    "確認J 家族から共有された薬",
    dosageOf([{ slot: null, timing: { id: timingAt(3 * HOUR, "3 時間前").id } }]),
    `「今日」と「記録」の上で「${FAMILY_NAME} の手帳」に切り替える。飲んだかどうかと残量が見え、押すボタンや「修正」は出ない。` +
      "「アカウント」の「共有」の「受けた共有」で表示名を付けると、切り替えの名前が変わる。" +
      `「${FAMILY_NAME}」でログインして共有を直すかやめると、見えるものがすぐに変わる。` +
      "「処方の内容」「服薬の予定と記録」「残量」を「編集」に、「記録の削除も許す」を入にすると、最初の利用者の画面に、" +
      "押し忘れた回のボタン、「修正」、「ごみ箱に入れる」、「記録を追加」が出る。" +
      `変えた後は、「${FAMILY_NAME}」の「アカウント」の「操作の履歴」に、変えた人のログイン名が残る。`,
  );
});
// 共有された薬の知らせ（R-35c）。設定する間を空けて、すぐ後に時刻が来る。1 回飲むと、残りが 4 日分から 3 日分になる。
const mailed = add(
  "確認K 共有からメールで知らせる薬",
  dosageOf(
    [15, 30].map((minutes) => ({ slot: null, timing: { id: timingAt(-minutes * MINUTE, `${minutes} 分後`).id } })),
  ),
  "先に「確認I」の手順で、自分のメールの通知を ON にする。「アカウント」の「共有」の「受けた共有」で、" +
    `「${FAMILY_NAME} の薬の知らせをメールで受け取る」を ON にする。この環境を作ってから 15 分後と 30 分後に、` +
    "自分の薬とは別に、持ち主の名前の入ったメールが届く。最初の回のころに、残りが少ないことのメールも届く。" +
    "「通知」の「メールに薬の名前を入れる」を OFF にすると、数だけになる。" +
    `「${FAMILY_NAME}」でログインして、共有の「薬の時刻と残量のメール」を「許可しない」に変えると、` +
    "最初の利用者の「今日」に、知らせが止まったことが出て、1 分ほどでメールも届く。",
);
setStock(familyId, mailed.id, { amount: "8", firstDoseAt: null });
const permissions = { content: "view", conditions: "none", payments: "none", schedule: "view", stock: "view" } as const;
const whole = {
  ...{ whole: true, prescriptionIds: [], conditionIds: [], institutionIds: [] },
  ...{ fromDay: null, toDay: null, deletable: false, mail: "none" as const },
};
await createShare(
  findUserByLoginName(db, FAMILY_NAME)!,
  {
    ...whole,
    loginName: LOGIN_NAME,
    expiresOn: null,
    mail: "with_names",
    permissions: { ...permissions, note: "view" },
  },
  origin,
);
// 期限が過ぎた共有（R-44）。一覧に「期限切れ」と出て、相手には何も見えない。
await createShare(
  findUserByLoginName(db, LOGIN_NAME)!,
  {
    ...whole,
    loginName: FAMILY_NAME,
    expiresOn: new Date(now - 2 * DAY).toISOString().slice(0, 10),
    permissions: { ...permissions, note: "none" },
  },
  origin,
);

if (settleEveryone(db, new Date()) > 0) throw new Error("服薬を反映できない");
