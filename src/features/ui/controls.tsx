"use client";

import { useTranslations } from "next-intl";
import { useId, useState, type ComponentProps, type ReactNode } from "react";
import type { ApiError } from "../api.ts";
import { Dialog } from "./dialog.tsx";
import { Icon } from "./icons.tsx";
import { BUTTON, INPUT, NOTICE, PRIMARY, SECONDARY } from "./styles.ts";

const CONTROL = `${INPUT} w-full`;

/** 選択肢を開く欄の、右端の印。欄の中で押す場所だと分かるように、色の付いた枠にする。 */
const OPENER =
  "absolute inset-y-px right-px flex w-11 items-center justify-center rounded-r-[calc(var(--field-radius)-1px)] border-l border-field-line bg-extra text-on-extra";

/** 入力欄に見出しを付ける。押せる範囲を広げるため、全体を label にする。 */
function Labeled({ label, icon, children }: { label: string; icon?: ReactNode; children: ReactNode }) {
  return (
    <label className="flex min-w-0 flex-1 flex-col gap-1">
      <span className="flex items-center gap-1 text-sm font-bold">
        {icon}
        {label}
      </span>
      {children}
    </label>
  );
}

/** 見出しの付いた 1 行の入力欄。`icon` は見出しの前に置く絵で、ほかは `input` の属性と同じ。 */
export function TextField({ label, icon, ...input }: { label: string; icon?: ReactNode } & ComponentProps<"input">) {
  return (
    <Labeled icon={icon} label={label}>
      {/* iPhone の日付と時刻の欄は、OS の見た目のままだと、決めた幅より広がって隣の欄に重なる。 */}
      <input className={`${CONTROL} min-w-0 appearance-none`} {...input} />
    </Labeled>
  );
}

/**
 * パスワードや API キーの入力欄。初めは伏せ字にし、右端の目のボタンで、入れた文字を見せる。
 * 属性は {@link TextField} と同じ。
 */
export function PasswordField(input: { label: string } & Omit<ComponentProps<"input">, "type" | "className">) {
  const t = useTranslations("App");
  const [shown, setShown] = useState(false);
  return (
    <div className="relative flex min-w-0 flex-1">
      <TextField
        autoCapitalize="none"
        spellCheck={false}
        {...input}
        className={`${CONTROL} min-w-0 appearance-none pr-13`}
        type={shown ? "text" : "password"}
      />
      <button
        aria-label={t("showInput")}
        aria-pressed={shown}
        className="absolute right-0 bottom-0 flex size-12 items-center justify-center"
        onClick={() => setShown(!shown)}
        title={t("showInput")}
        type="button"
      >
        <Icon name={shown ? "hide" : "show"} />
      </button>
    </div>
  );
}

/**
 * 押すとダイアログが開き、その中で値を決める欄。
 * @param props.children 今の値
 */
export function PickerField({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  const id = useId();
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <span className="text-sm font-bold" id={`${id}-label`}>
        {label}
      </span>
      <button
        aria-haspopup="dialog"
        // 見出しと今の値を続けて読ませる。
        aria-labelledby={`${id}-label ${id}-value`}
        className={`relative flex items-center gap-1 text-left ${CONTROL} pr-13 pl-2`}
        onClick={onClick}
        type="button"
      >
        <span className="flex min-w-0 flex-1 items-center gap-1" id={`${id}-value`}>
          {children}
        </span>
        <span className={OPENER}>
          <Icon name="open" />
        </span>
      </button>
    </div>
  );
}

/**
 * 候補のある 1 行の入力欄。右端のボタンで候補をすべて開き、押して選べる。候補にない値も入れられる。
 * 入力の途中では、合う候補をブラウザが出す。候補がなければ、普通の入力欄になる。
 * @param props.options 候補
 * @param props.onChange 入力したときと、候補を選んだときに呼ばれる
 */
export function SuggestField({
  options,
  onChange,
  ...input
}: { label: string; options: readonly string[]; onChange: (event: { target: { value: string } }) => void } & Omit<
  ComponentProps<"input">,
  "onChange" | "list"
>) {
  const t = useTranslations("App");
  const id = useId();
  const [open, setOpen] = useState(false);
  // 候補が後から届いても、入力中の欄を作り直さないよう、同じ部品のまま印だけを足す。
  const filled = options.length > 0;
  return (
    <div className="relative flex min-w-0 flex-1">
      <TextField
        {...input}
        className={`${CONTROL} min-w-0 appearance-none ${filled ? "pr-13" : ""}`}
        list={id}
        onChange={onChange}
      />
      <datalist id={id}>
        {options.map((option) => (
          <option key={option} value={option} />
        ))}
      </datalist>
      {filled && (
        <button
          aria-haspopup="dialog"
          aria-label={t("suggestions")}
          // 欄の高さは 3rem なので、見出しの下の、欄だけに重ねる。
          className={`${OPENER} top-auto h-[calc(3rem-2px)]`}
          onClick={() => setOpen(true)}
          title={input.label}
          type="button"
        >
          <Icon name="open" />
        </button>
      )}
      {open && (
        <Dialog onClose={() => setOpen(false)} title={input.label}>
          <ul className="flex flex-col gap-2">
            {options.map((option) => (
              <li className="flex" key={option}>
                <button
                  aria-current={option === input.value}
                  className="min-h-12 min-w-0 flex-1 rounded-field border border-field-line bg-field px-3 py-2 text-left font-bold break-words aria-[current=true]:border-ink aria-[current=true]:bg-extra aria-[current=true]:text-on-extra aria-[current=true]:inset-ring-1 aria-[current=true]:inset-ring-ink"
                  onClick={() => {
                    onChange({ target: { value: option } });
                    setOpen(false);
                  }}
                  type="button"
                >
                  {option}
                </button>
              </li>
            ))}
          </ul>
        </Dialog>
      )}
    </div>
  );
}

/** 見出しの付いた複数行の入力欄。 */
export function TextArea({ label, ...textarea }: { label: string } & ComponentProps<"textarea">) {
  return (
    <Labeled label={label}>
      <textarea className={CONTROL} rows={3} {...textarea} />
    </Labeled>
  );
}

/** 選択欄。OS の見た目では印が小さいので、選択肢が開くことを示す印を自分で描く。 */
export function Select(select: Omit<ComponentProps<"select">, "className">) {
  return (
    <span className="relative flex min-w-0 flex-1">
      <select className={`${CONTROL} min-w-0 appearance-none pr-13`} {...select} />
      {/* 押すと、下にある選択欄が開く。 */}
      <span className={`pointer-events-none ${OPENER}`}>
        <Icon name="open" />
      </span>
    </span>
  );
}

/** 見出しの付いた選択欄。`icon` は見出しの前に置く絵。 */
export function SelectField({
  label,
  icon,
  ...select
}: { label: string; icon?: ReactNode } & ComponentProps<"select">) {
  return (
    <Labeled icon={icon} label={label}>
      <Select {...select} />
    </Labeled>
  );
}

/** 並べて見せる選択肢。`sample` は、名前の上に出す見本。 */
interface Option<Value extends string> {
  readonly value: Value;
  readonly label: ReactNode;
  readonly sample?: ReactNode;
}

/** 選択肢をすべて並べる欄。1 つだけ選ぶ欄と、いくつでも選べる欄で、見た目をそろえる。 */
function Tiles<Value extends string>({
  label,
  options,
  type,
  isSelected,
  onSelect,
  disabled,
  required,
  columns = options.length === 3 ? "grid-cols-3" : "grid-cols-2",
}: {
  label: string;
  options: readonly Option<Value>[];
  type: "radio" | "checkbox";
  isSelected: (value: Value) => boolean;
  onSelect: (value: Value) => void;
  disabled?: boolean;
  required?: boolean;
  columns?: string;
}) {
  const name = useId();
  return (
    <fieldset className="flex min-w-0 flex-col gap-1" disabled={disabled}>
      <legend className="mb-1 text-sm font-bold">{label}</legend>
      <div className={`grid gap-2 ${columns}`}>
        {options.map((option) => (
          <label
            className="relative flex min-h-12 min-w-0 cursor-pointer flex-col items-center justify-center gap-2 rounded-field border border-field-line bg-field px-1 py-2 text-center font-bold outline-ink has-checked:border-ink has-checked:bg-extra has-checked:text-on-extra has-checked:inset-ring-1 has-checked:inset-ring-ink has-focus-visible:outline-3 has-focus-visible:outline-offset-2"
            key={option.value}
          >
            <input
              checked={isSelected(option.value)}
              // 印は見せないが、押せる範囲を枠と同じにするため、枠いっぱいに重ねる。
              className="absolute inset-0 size-full cursor-pointer appearance-none rounded-field opacity-0"
              name={name}
              onChange={() => onSelect(option.value)}
              required={required}
              type={type}
              value={option.value}
            />
            {option.sample}
            {option.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/**
 * 少ない選択肢を、すべて並べて 1 つを選ばせる欄。
 * @param props.label 欄の見出し
 * @param props.columns 列の数を決めるクラス。省略すると、選択肢の数に合わせて 2 列か 3 列にする
 * @param props.onChange 選んだときに、その値を受け取って呼ばれる
 */
export function ChoiceField<Value extends string>({
  value,
  onChange,
  ...tiles
}: {
  label: string;
  options: readonly Option<Value>[];
  value: Value;
  onChange: (value: Value) => void;
  disabled?: boolean;
  columns?: string;
}) {
  return <Tiles {...tiles} isSelected={(item) => item === value} onSelect={onChange} type="radio" />;
}

/**
 * 選択肢をすべて並べ、いくつでも選ばせる欄。
 * @param props.values 選んでいる値
 * @param props.required 1 つも選ばないまま、フォームを送信させないか
 * @param props.onChange 選んだか外したときに、新しい一覧を受け取って呼ばれる
 */
export function MultiChoiceField<Value extends string>({
  values,
  onChange,
  required = false,
  ...tiles
}: {
  label: string;
  options: readonly Option<Value>[];
  values: readonly Value[];
  onChange: (values: Value[]) => void;
  required?: boolean;
  columns?: string;
}) {
  return (
    <Tiles
      {...tiles}
      isSelected={(item) => values.includes(item)}
      onSelect={(item) =>
        onChange(values.includes(item) ? values.filter((value) => value !== item) : [...values, item])
      }
      // 1 つを選べば足りるので、選んだ後は、残りの欄を必須にしない。
      required={required && values.length === 0}
      type="checkbox"
    />
  );
}

/** 見出しの付いた、確認の印を付ける欄。 */
export function CheckField({ label, ...input }: { label: string } & Omit<ComponentProps<"input">, "type">) {
  return (
    <label className="flex min-h-12 items-center gap-3">
      <input className="size-6 shrink-0 accent-primary" type="checkbox" {...input} />
      <span className="min-w-0 break-words">{label}</span>
    </label>
  );
}

/**
 * 入と切を切り替えるスイッチ。
 * @param props.label 今の状態の説明。スイッチの前に表示する
 */
export function SwitchField({ label, ...input }: { label: string } & Omit<ComponentProps<"input">, "type">) {
  return (
    <label className="flex min-h-12 items-center justify-between gap-3 font-bold">
      {label}
      <input
        className="relative h-8 w-14 shrink-0 cursor-pointer appearance-none rounded-full bg-field-line before:absolute before:top-1 before:left-1 before:size-6 before:rounded-full before:bg-ground before:transition-transform checked:bg-primary checked:before:translate-x-6 checked:before:bg-on-primary disabled:opacity-50 motion-reduce:before:transition-none"
        role="switch"
        type="checkbox"
        {...input}
      />
    </label>
  );
}

/** ボタン。`primary` は、画面で最も主要な操作だけに使う。 */
export function Button({ primary = false, ...button }: { primary?: boolean } & ComponentProps<"button">) {
  return (
    <button className={`${BUTTON} disabled:opacity-50 ${primary ? PRIMARY : SECONDARY}`} type="button" {...button} />
  );
}

/** 消す操作のボタン。押し間違えにくいよう、ほかのボタンより目立たせない。 */
export function DangerButton(button: ComponentProps<"button">) {
  return <button className={`${BUTTON} text-danger disabled:opacity-50`} type="button" {...button} />;
}

/** 失敗の説明。失敗がなければ何も表示しない。 */
export function ErrorMessage({ code }: { code: ApiError["code"] | undefined }) {
  const t = useTranslations("Errors");
  return code ? (
    <p className={NOTICE} role="alert">
      {t(code)}
    </p>
  ) : null;
}

/** 読み込み中か、読み込みの失敗を表示する。ないものは、読み直しても出てこないので、試すボタンを出さない。 */
export function LoadingState({ error, reload }: { error: ApiError["code"] | undefined; reload: () => void }) {
  const t = useTranslations("App");
  if (!error) return <p>{t("loading")}</p>;
  return (
    <>
      <ErrorMessage code={error} />
      {error !== "not_found" && <Button onClick={reload}>{t("retry")}</Button>}
    </>
  );
}
