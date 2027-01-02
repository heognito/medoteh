/** 薬の剤形。ほかの層に依存しないよう、`src/domain/` と `src/contract/` にもある値を、ここにも書く。ずれると、使う側の型の検査で失敗する。 */
export type DecodedForm =
  | "internal"
  | "internal_drops"
  | "as_needed"
  | "injection"
  | "external"
  | "decoction"
  | "hot_water"
  | "material"
  | "other";

/**
 * 読み取りで気づいた、利用者に確かめてほしいこと。
 * - `other_version`: まだ対応していない新しい版なので、読み落としがあるかもしれない
 * - `unreadable_text`: 読めない文字がある
 * - `bad_value`: 日付、量、日数のどれかが読めず、空にした
 * - `missing_form`: 剤形がなく、内服とみなした
 * - `missing_unit`: 単位がない
 * - `kept_in_original`: 画面に出さず、原文にだけ残す項目がある（例: アレルギー歴、同じ薬への 2 つ目の用法）
 */
export type CodeWarning =
  "other_version" | "unreadable_text" | "bad_value" | "missing_form" | "missing_unit" | "kept_in_original";

/** 専用の欄がないので、メモに入れる項目。見出しの文言は画面で付ける（ADR-0002）。 */
export interface DecodedRemark {
  readonly kind: "doctor" | "pharmacist" | "caution" | "information" | "leftover" | "remark" | "patient_note";
  /** 特定の薬についての項目なら、その薬の名前。 */
  readonly medications: readonly string[];
  readonly text: string;
}

/** 読み取った薬。 */
export interface DecodedMedication {
  readonly kind: "prescription" | "otc";
  readonly name: string;
  readonly dosageForm: DecodedForm;
  /** 用量（10 進の文字列）。意味は剤形ごとに違う。読めなければ `null`。 */
  readonly doseAmount: string | null;
  /** 単位の名前。なければ `null`。 */
  readonly unit: string | null;
  /** 文の用法と、その補足。どこまでが 1 つの文かが分かるように、原文の項目ごとに分ける。 */
  readonly usage: readonly string[];
  /** 日数。屯服では回数。 */
  readonly days: number | null;
  /** 市販薬を飲んでいた期間（`YYYY-MM-DD`）。 */
  readonly takenFrom: string | null;
  readonly takenUntil: string | null;
}

/** 読み取った記録 1 件。1 つの QR に、複数の調剤日が入ることがある。 */
export interface DecodedRecord {
  readonly kind: "visit" | "self_purchase";
  readonly visitedOn: string | null;
  readonly dispensedOn: string | null;
  readonly hospital: string | null;
  readonly pharmacy: string | null;
  readonly medications: readonly DecodedMedication[];
  readonly remarks: readonly DecodedRemark[];
  readonly warnings: readonly CodeWarning[];
  /**
   * 原文のうち、この記録に関わる部分。同じ codec でもう一度読むと、この記録だけになる。
   * 記録ごとに分けるのは、1 件を完全に消したときに、その内容をほかの記録の原文に残さないためである（ADR-0010）。
   */
  readonly payload: Uint8Array;
}

/** 読み取った QR。 */
export interface DecodedCode {
  /** 患者の氏名とそのカナ。書かれていなければ `null`。 */
  readonly patient: { readonly name: string; readonly kana: string } | null;
  readonly records: readonly DecodedRecord[];
}

/** 原文の項目 1 つ。 */
export interface OriginalItem {
  /** 規格が決めた項目の名前。分からない項目では `null`。 */
  readonly label: string | null;
  /** 値。コードなら、その意味に直す。日付では、書かれたままの文字とする。 */
  readonly text: string;
  /** 日付なら `YYYY-MM-DD`。日付ではないか、読めなければ `null`。 */
  readonly day: string | null;
}

/** 原文のひとまとまり。 */
export interface OriginalSection {
  /** 規格が決めたまとまりの名前。分からなければ `null`。 */
  readonly title: string | null;
  readonly items: readonly OriginalItem[];
}

/** 利用者に見せる形の原文。 */
export interface DescribedOriginal {
  readonly sections: readonly OriginalSection[];
  /** 文字コードだけを直した、元の文字。 */
  readonly text: string;
}

/** 印刷するときに黒塗りにできる項目の種類。{@link DecodedForm} と同じく、`src/domain/personal.ts` の値をここにも書く。 */
export type OriginalPersonal =
  | "name"
  | "birthday"
  | "sex"
  | "address"
  | "phone"
  | "emergency"
  | "body"
  | "history"
  | "hospital"
  | "doctor"
  | "pharmacy"
  | "pharmacist"
  | "note";

/** シールの項目 1 つ。`personal` は、個人に関わる項目の種類で、そうでなければ `null`。 */
export interface LaidOutItem extends OriginalItem {
  readonly personal: OriginalPersonal | null;
}

/** 同じ用法で飲む薬のまとまり。項目の意味は `src/contract/slip.ts` に書く。 */
export interface LaidOutGroup {
  readonly form: DecodedForm | null;
  readonly medicines: readonly {
    readonly name: string;
    readonly amount: string | null;
    readonly notes: readonly LaidOutItem[];
  }[];
  readonly usage: readonly string[];
  readonly quantity: string | null;
  readonly notes: readonly LaidOutItem[];
}

/** お薬手帳のシールの形に並べた原文。 */
export interface LaidOutOriginal {
  readonly day: string | null;
  readonly patient: readonly LaidOutItem[];
  readonly prescriber: readonly LaidOutItem[];
  readonly groups: readonly LaidOutGroup[];
  readonly notes: readonly LaidOutItem[];
  readonly dispenser: readonly LaidOutItem[];
}

/** 分割されたデータの一部が、どの組の何番目か。 */
export interface CodePart {
  /** 組の ID。同じ組の部分は、同じ値を持つ。 */
  readonly id: string;
  /** いくつに分かれているか。 */
  readonly total: number;
  /** 何番目か。1 から数える。 */
  readonly number: number;
}

/** 1 つの規格の読み取り。 */
export interface MedicationCodeCodec {
  /** 規格の識別子。原文と一緒に保存するので、変えない。 */
  readonly id: string;
  /** このデータを扱えるか。 */
  detect(payload: Uint8Array): boolean;
  /**
   * 分割されたデータの一部なら、その位置を返す。全体が揃っていれば `null`。
   * 値が壊れていれば `NaN` や範囲の外の数になるので、使う側で確かめる。
   */
  partOf(payload: Uint8Array): CodePart | null;
  /**
   * 分割されたデータを 1 つにつなぐ。薬の途中で切れることもあるので、つないでから {@link decode} で読む。
   * @param payloads 1 つの組のすべての部分。番号の順に並べる
   */
  join(payloads: readonly Uint8Array[]): Uint8Array;
  /**
   * 全体が揃ったデータを読む。
   * @returns 読み取った内容。同じ内容の繰り返しが多く、小さなデータから巨大な結果ができるなら、読まずに `null`（S-23）
   */
  decode(payload: Uint8Array): DecodedCode | null;
  /**
   * 保存した原文を、見出しを付けて利用者に見せる形に直す（R-24a）。
   * {@link decode} が使わない項目と、知らない項目も落とさない。見出しは規格の用語なので、翻訳しない（ADR-0010）。
   */
  describe(payload: Uint8Array): DescribedOriginal;
  /**
   * 保存した原文を、お薬手帳のシールの形に並べる（R-24b）。
   * 番号とコードは省くが、知らない項目は落とさず、個人に関わるものとして扱う（ADR-0012）。
   */
  layOut(payload: Uint8Array): LaidOutOriginal;
}
