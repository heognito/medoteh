import commonPasswords from "./common-passwords.json" with { type: "json" };

/** 漏えいした一覧にある、15 文字以上のパスワード。出典は SecLists。ライセンスは common-passwords.LICENSE.txt にある。 */
const COMMON: ReadonlySet<string> = new Set(commonPasswords);

/** 文字の種類がこれより少なければ、長くても推測されやすいとみなす。 */
const MIN_DISTINCT_CHARACTERS = 6;

/** 比べるときに、全角と半角、大文字と小文字の違いをなくす。 */
const fold = (text: string) => text.normalize("NFKC").toLowerCase();

/** 短い語の繰り返し（`passwordpassword` など）か。同じ語が 2 回以上並ぶ文字列は、自分を 2 つつなげた中にずれて現れる。 */
const isRepetition = (text: string) => (text + text).indexOf(text, 1) < text.length;

/** キーボードや文字コードの順に、1 文字ずつ増えるか減るだけの文字列か。 */
function isSequence(text: string): boolean {
  const codes = [...text].map((character) => character.codePointAt(0)!);
  // `0` の次に `1` へ戻る並びも、同じ連番とみなす。
  const follows = (step: number) =>
    codes.every((code, i) => i === 0 || code - codes[i - 1]! === step || Math.abs(code - codes[i - 1]!) === 9);
  return follows(1) || follows(-1);
}

/**
 * 推測されやすいパスワードかを調べる（S-06）。長さは `src/contract/account.ts` で調べる。
 * @param password 新しいパスワード
 * @param loginName 使う人のログイン名
 * @returns 使わせないほうがよければ `true`
 */
export function isWeakPassword(password: string, loginName: string): boolean {
  const text = fold(password);
  const name = fold(loginName);
  return (
    COMMON.has(text) ||
    new Set(text).size < MIN_DISTINCT_CHARACTERS ||
    isRepetition(text) ||
    isSequence(text) ||
    // 1、2 文字の名前は偶然含まれやすいので、調べない。
    (name.length >= 3 && text.includes(name))
  );
}
