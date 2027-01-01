/**
 * 用法の文から出る候補を、イメージを作らずに試す（docs/architecture/usage-guess.md）。
 *
 * 使い方: node scripts/guess-usage.ts [--form internal] [--dose 3] [--unit 錠] "用法|補足" …
 *
 * `|` の後ろは、用法とは別の項目の補足とする。`--dose` を省くと、用量が書かれていない薬になる。
 */
import { parseArgs } from "node:util";
import { DOSAGE_FORMS } from "../src/domain/amount.ts";
import { guessDosage } from "../src/domain/usage-guess.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    form: { type: "string", default: "internal" },
    dose: { type: "string" },
    unit: { type: "string", default: "錠" },
  },
});
const form = DOSAGE_FORMS.find((one) => one === values.form);
if (!form) throw new Error(`--form は次のどれかにする: ${DOSAGE_FORMS.join(", ")}`);

for (const text of positionals) {
  const guessed = guessDosage({ form, usage: text.split("|"), dose: values.dose ?? null, unit: values.unit });
  console.log(`${text}\n  → ${guessed ? JSON.stringify(guessed) : "候補なし"}`);
}
