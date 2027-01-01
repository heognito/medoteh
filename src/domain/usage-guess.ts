import { formatAmount, parseAmount, type DosageForm } from "./amount.ts";
import { dosageKindOf, SITUATIONS } from "./dosage.ts";
import { isMealSlot, MEAL_SLOTS, SLOTS, type MealRelation, type Slot } from "./timing.ts";

type Situation = (typeof SITUATIONS)[number];

/** 用法の文から作った候補。形は、組み立てた用法（ADR-0009）と同じにする。 */
export type GuessedDosage =
  | {
      kind: "scheduled";
      mealRelation: MealRelation | null;
      doses: { slot: Slot; timing: null; amount: string | null }[];
      dayRule: "daily";
      weekdays: [];
    }
  | {
      kind: "as_needed";
      situations: Situation[];
      otherSituation: null;
      amount: string | null;
      dailyLimit: number | null;
      intervalHours: number | null;
    };

/** 候補を作る材料。 */
export interface UsageSource {
  readonly form: DosageForm;
  /** 用法の文と、その補足。 */
  readonly usage: readonly string[];
  /** 用量（10 進の文字列）。内服などでは 1 日量、屯服では 1 回量になる。 */
  readonly dose: string | null;
  /** 単位の名前。 */
  readonly unit: string | null;
}

/** 飲み方を変えない言葉と区切り。範囲、分数、言い換えを読み違えないように、「〜」、「/」、丸括弧は入れない。 */
const SKIPPED =
  /[\s、。・,【】「」]+|服用(?:して(?:ください|下さい))?|お飲み(?:ください|下さい)|内服|毎日|一包化|に|と/y;

/**
 * 薬の名前だけを伝える注記。例: `変更前:見本錠200 200mg(2錠)`、`一般:見本塩酸塩錠 60mg`
 * 項目の終わりまでを飛ばす。飲み方に関わる字があれば飛ばさず、候補を出さない。
 * 「」の中は会社の名前（例: 「日医工」）なので、その字を調べない。
 */
const NAME_NOTE = /(?:変更前|一般)\s*:(?:「[^」\n]*」|(?!服用|ずつ)[^「\n毎隔週曜日時回朝昼夕食寝眠頓屯飲])*(?=\n|$)/y;

/** 食事との関係を表す言葉。 */
const RELATIONS: Readonly<Record<string, MealRelation>> = {
  直前: "just_before_meal",
  直後: "just_after_meal",
  前: "before_meal",
  後: "after_meal",
  間: "between_meals",
};

/** 食事のある時間帯を表す字。 */
const MEALS: Readonly<Record<string, Slot>> = { 朝: "morning", 昼: "noon", 夕: "evening" };

/**
 * 薬局が使う、単位の略した書き方。
 * 単位は外から来た任意の文字なので、`constructor` などが Object.prototype の項目に当たらないように Map で引く。
 */
const UNIT_SPELLINGS: ReadonlyMap<string, readonly string[]> = new Map([
  ["錠", ["錠", "tab", "t"]],
  ["カプセル", ["カプセル", "cap", "c"]],
]);

/** 頓服の場面を表す言葉。「腰痛時」のように場面を狭めるものは、広い意味に変えないように入れない。 */
const SITUATION_WORDS: readonly (readonly [Situation, RegExp])[] = [
  ["pain", /疼痛(時?)|痛(?:い|む)(時|とき)/y],
  ["fever", /発熱(時?)|熱が出た(時|とき)/y],
  ["insomnia", /不眠(時?)|眠れない(時|とき)/y],
  ["cough", /咳嗽(時?)|(?:せき|咳)が出る(時|とき)/y],
  ["nausea", /(?:嘔気|悪心|吐き気)(時?)|吐き気がする(時|とき)/y],
  ["itch", /(?:掻痒|そう痒)(時?)|かゆい(時|とき)/y],
];

/** 文を先頭から順に読むもの。 */
class Scanner {
  #position = 0;
  readonly #text: string;
  readonly #units: readonly string[];

  constructor({ usage, unit }: UsageSource) {
    const normalize = (text: string) => text.normalize("NFKC").toLowerCase();
    // 項目の中に改行はないので、切れ目の印に使える。
    this.#text = usage.map(normalize).join("\n");
    this.#units = unit ? (UNIT_SPELLINGS.get(unit) ?? [normalize(unit)]) : [];
  }

  /** 飲み方を変えない部分を飛ばし、まだ続きがあるかを返す。 */
  hasMore(): boolean {
    while (this.take(SKIPPED) ?? this.take(NAME_NOTE));
    return this.#position < this.#text.length;
  }

  /** 今の位置が `pattern` に合えば読み進める。合わなければ動かない。`pattern` には `y` を付ける。 */
  take(pattern: RegExp): RegExpExecArray | null {
    pattern.lastIndex = this.#position;
    const match = pattern.exec(this.#text);
    if (match) this.#position = pattern.lastIndex;
    return match;
  }

  /**
   * 薬の単位が付いた量を読む。ほかの単位の数（例: 錠剤での「5mg」）は、量とみなさない。
   * @param before 量の前に付く言葉
   * @param after 量の後に付く言葉
   * @returns 10 万倍した整数。読めなければ動かずに `null`
   */
  amount(before: RegExp, after: RegExp): number | null {
    const start = this.#position;
    if (this.take(before)) {
      const number = this.take(/\d{1,6}(?:\.\d{1,5})?/y);
      this.take(/\s+/y);
      const unit = this.#units.find((spelling) => this.#text.startsWith(spelling, this.#position));
      if (number && unit) {
        this.#position += unit.length;
        if (this.take(after)) return parseAmount(number[0]);
      }
    }
    this.#position = start;
    return null;
  }
}

/** 値が 1 つに決まるときだけ、その値を返す。何もなければ `null`、食い違えば `undefined`。 */
function only<T>(values: readonly T[]): T | null | undefined {
  const [first = null, ...rest] = new Set(values);
  return rest.length > 0 ? undefined : first;
}

/** 「1 回 1 錠」か「1 錠ずつ」を読む。 */
const takeEach = (scanner: Scanner) => scanner.amount(/1回\s*/y, /(?:ずつ)?/y) ?? scanner.amount(/(?=\d)/y, /ずつ/y);

/** 文に書かれた、飲む時点の 1 つ。 */
interface Mention {
  readonly slot: Slot;
  readonly relation: MealRelation | null;
  /** その時点だけの量。 */
  readonly amount: number | null;
}

/** 飲む時点を読む。「毎食後」は 3 つになる。合わなければ `null`。 */
function takeMentions(scanner: Scanner): Mention[] | null {
  const every = scanner.take(/毎食(直前|直後|前|後|間)/y);
  if (every) return MEAL_SLOTS.map((slot) => ({ slot, relation: RELATIONS[every[1]!]!, amount: null }));
  const meal = scanner.take(/([朝昼夕])(?:食(直前|直後|前|後)|(?!食))/y);
  const slot = meal
    ? MEALS[meal[1]!]!
    : scanner.take(/起床時/y)
      ? "wake"
      : scanner.take(/就寝前|就眠前|寝る前|眠前/y)
        ? "bedtime"
        : null;
  if (!slot) return null;
  const relation = meal?.[2] ? RELATIONS[meal[2]]! : null;
  // 「朝 1 錠ずつ」は、朝だけの量か、どの時点でも同じ量かが分からない。
  return [{ slot, relation, amount: scanner.amount(/\s*:?\s*/y, /(?!ずつ)/y) }];
}

/** 決まった時に飲む用法を読む。 */
function guessScheduled(source: UsageSource): GuessedDosage | null {
  const scanner = new Scanner(source);
  const counts: number[] = [];
  const each: number[] = [];
  const times: Mention[] = [];
  // 「朝：3 錠、昼：2 錠」のように、量の付いた時点。飲む時点とは別に、もう一度書かれることが多い。
  const measured: Mention[] = [];
  while (scanner.hasMore()) {
    const count = scanner.take(/分\s*(\d{1,2})|1日\s*(\d{1,2})\s*回(?!まで)/y);
    if (count) {
      counts.push(Number(count[1] ?? count[2]));
      continue;
    }
    const amount = takeEach(scanner);
    if (amount !== null) {
      each.push(amount);
      continue;
    }
    const mentions = takeMentions(scanner);
    // 読めない言葉が 1 つでもあれば、「隔日」のように飲み方を変えるものかもしれない。
    if (!mentions) return null;
    for (const mention of mentions) (mention.amount === null ? times : measured).push(mention);
  }

  const chosen = times.length > 0 ? times : measured;
  const slots = new Set(chosen.map(({ slot }) => slot));
  const count = only(counts);
  if (slots.size === 0 || slots.size < chosen.length || (count !== null && count !== slots.size)) return null;
  // 量の付いた時点は、飲む時点と過不足なく合わなければならない。
  if (measured.length > 0 && (measured.length !== slots.size || !measured.every(({ slot }) => slots.has(slot)))) {
    return null;
  }

  const relation = only([...times, ...measured].flatMap((mention) => mention.relation ?? []));
  if (relation === undefined) return null;
  // 「朝夕食後」の朝のように、後ろの言葉に掛かるものはよい。「朝食後、夕」の夕は、食後かが分からない。
  const unrelated = (mention: Mention | undefined) => mention !== undefined && mention.relation === null;
  const meals = chosen.filter(({ slot }) => isMealSlot(slot));
  const isUnclear = chosen === times ? unrelated(meals.at(-1)) : meals.some(unrelated);
  if (relation !== null && isUnclear) return null;

  const amounts = amountsOf(source.dose, slots, measured, only(each));
  if (amounts === null) return null;
  return {
    kind: "scheduled",
    mealRelation: relation,
    doses: SLOTS.filter((slot) => slots.has(slot)).map((slot) => ({ slot, timing: null, amount: amounts(slot) })),
    dayRule: "daily",
    weekdays: [],
  };
}

/**
 * 時点ごとの量を決める（docs/architecture/usage-guess.md の「1 回の量」）。
 * @param each どの時点でも同じ量。なければ `null`、食い違えば `undefined`
 * @returns 時点から量を求める関数。書かれた量が 1 日量と合わなければ `null`
 */
function amountsOf(
  dose: string | null,
  slots: ReadonlySet<Slot>,
  measured: readonly Mention[],
  each: number | null | undefined,
): ((slot: Slot) => string | null) | null {
  const total = dose === null ? null : parseAmount(dose);
  if (measured.length > 0 || each !== null) {
    const written = new Map(measured.map(({ slot, amount }) => [slot, amount ?? 0]));
    const amountOf = (slot: Slot) => written.get(slot) ?? each ?? 0;
    const values = [...slots].map(amountOf);
    const isConsistent = each === null || (each !== undefined && values.every((value) => value === each));
    // 0 錠の時点があれば、その時点に飲むのかが分からない。
    if (!isConsistent || values.includes(0) || values.reduce((sum, value) => sum + value, 0) !== total) return null;
    return (slot) => formatAmount(amountOf(slot));
  }
  // 割り切れない量を分けると、処方にない飲み方を作ってしまう。
  const amount = total === null || total % slots.size !== 0 ? null : formatAmount(total / slots.size);
  return () => amount;
}

/** 頓服の用法を読む。 */
function guessAsNeeded(source: UsageSource): GuessedDosage | null {
  const scanner = new Scanner(source);
  const situations = new Set<Situation>();
  const limits: number[] = [];
  const intervals: number[] = [];
  const each: number[] = [];
  // 「疼痛・発熱時」のように、最後だけに「時」が付くことがある。
  let isClosed = false;
  while (scanner.hasMore()) {
    if (scanner.take(/頓服|屯服|頓用|屯用/y)) continue;
    const limit = scanner.take(/1日\s*(\d{1,2})\s*回まで/y);
    if (limit) {
      limits.push(Number(limit[1]));
      continue;
    }
    const interval = scanner.take(/(\d{1,2})\s*時間以上\s*(?:の?間隔を)?(?:あけて|あける|空けて|空ける)/y);
    if (interval) {
      intervals.push(Number(interval[1]));
      continue;
    }
    const amount = takeEach(scanner);
    if (amount !== null) {
      each.push(amount);
      continue;
    }
    let match: RegExpExecArray | null = null;
    const found = SITUATION_WORDS.find(([, pattern]) => (match = scanner.take(pattern)));
    if (!found) return null;
    situations.add(found[0]);
    isClosed = match!.slice(1).some(Boolean);
  }

  const dailyLimit = only(limits);
  const intervalHours = only(intervals);
  const written = only(each);
  if (situations.size === 0 || !isClosed) return null;
  if (dailyLimit === undefined || intervalHours === undefined || written === undefined) return null;
  // 上限は src/contract/dosage.ts と合わせる。
  if (dailyLimit !== null && (dailyLimit < 1 || dailyLimit > 24)) return null;
  if (intervalHours !== null && (intervalHours < 1 || intervalHours > 72)) return null;
  if (written !== null && (source.dose === null || parseAmount(source.dose) !== written)) return null;
  return {
    kind: "as_needed",
    situations: SITUATIONS.filter((code) => situations.has(code)),
    otherSituation: null,
    amount: source.dose,
    dailyLimit,
    intervalHours,
  };
}

/**
 * 用法の文から、組み立てた用法の候補を作る（R-27、ADR-0011）。
 * 文のすべてを迷わず読めたときだけ作る。読めない言葉を無視すると、「隔日」などを落として、違う飲み方を勧めてしまう。
 * @returns 候補。少しでも迷えば `null`
 */
export function guessDosage(source: UsageSource): GuessedDosage | null {
  const kind = dosageKindOf(source.form);
  if (kind === null) return null;
  return kind === "scheduled" ? guessScheduled(source) : guessAsNeeded(source);
}
