"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { PickerField, TextField } from "../ui/controls.tsx";
import { Dialog } from "../ui/dialog.tsx";

/** 一覧に出すタイムゾーン。 */
interface Zone {
  /** 保存する名前。例: `Asia/Tokyo` */
  readonly name: string;
  /** 地域の呼び名と、今の時差。例: 日本標準時 GMT+9 */
  readonly description: string;
}

/** 名前の `_` を空白にして、読みやすくする。 */
const readable = (name: string) => name.replaceAll("_", " ");

/** 検索で、全角と半角、大文字と小文字、`_` と空白の違いをなくす。 */
const fold = (text: string) => readable(text.normalize("NFKC").toLowerCase());

/** 地域の呼び名と時差を求める。夏時間で変わるので、今の時点で計算する。 */
function describe(name: string, locale: string): Zone {
  const now = new Date();
  const part = (timeZoneName: "long" | "shortOffset") =>
    new Intl.DateTimeFormat(locale, { timeZone: name, timeZoneName })
      .formatToParts(now)
      .find(({ type }) => type === "timeZoneName")?.value ?? "";
  const [title, offset] = [part("long"), part("shortOffset")];
  // 呼び名のない地域では、long も時差になる。
  return { name, description: /^(GMT|UTC)[+-]/.test(title) ? offset : `${title} ${offset}` };
}

/** 選択肢に書くための、短い呼び名を返す。保存する名前まで書くと、スマホの幅では途中で切れる。例: 日本標準時 GMT+9 */
export const nameOfZone = (name: string, locale: string): string => describe(name, locale).description;

/** タイムゾーンの名前と、その説明。 */
function ZoneText({ zone }: { zone: Zone }) {
  return (
    <span className="flex min-w-0 flex-1 flex-col">
      <span className="font-bold break-words">{readable(zone.name)}</span>
      <span className="text-sm break-words">{zone.description}</span>
    </span>
  );
}

/** タイムゾーンの名前と、その説明を見せる。 */
export function TimeZoneText({ name }: { name: string }) {
  return <ZoneText zone={describe(name, useLocale())} />;
}

/** 検索できる一覧。400 以上あり計算に時間がかかるので、開いたときに 1 回だけ作る。 */
function ZoneList({ value, onSelect }: { value: string; onSelect: (name: string) => void }) {
  const t = useTranslations("TimeZone");
  const locale = useLocale();
  const [query, setQuery] = useState("");
  // 今の値は、このブラウザーの一覧にない別名のことがあるので、必ず入れる。
  const [zones] = useState(() =>
    [...new Set([value, ...Intl.supportedValuesOf("timeZone")])].map((name) => describe(name, locale)),
  );
  const found = zones.filter(({ name, description }) => fold(`${name} ${description}`).includes(fold(query.trim())));
  return (
    <>
      <TextField
        label={t("search")}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={t("searchExample")}
        type="search"
        value={query}
      />
      {found.length === 0 && <p role="status">{t("notFound")}</p>}
      <ul className="flex flex-col">
        {found.map((zone) => (
          <li className="flex border-t border-line" key={zone.name}>
            <button
              aria-current={zone.name === value}
              className="flex min-h-14 min-w-0 flex-1 items-center px-3 py-2 text-left aria-[current=true]:bg-extra aria-[current=true]:text-on-extra"
              onClick={() => onSelect(zone.name)}
              type="button"
            >
              <ZoneText zone={zone} />
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

/** タイムゾーンを、ダイアログの一覧から選ぶ欄。 */
export function TimeZoneField({ value, onChange }: { value: string; onChange: (name: string) => void }) {
  const t = useTranslations("TimeZone");
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <>
      <PickerField label={t("title")} onClick={() => setOpen(true)}>
        <TimeZoneText name={value} />
      </PickerField>
      {open && (
        <Dialog onClose={close} title={t("title")}>
          <ZoneList
            onSelect={(name) => {
              onChange(name);
              close();
            }}
            value={value}
          />
        </Dialog>
      )}
    </>
  );
}
