"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { codeReadingSchema, type CodeReading } from "../../contract/code.ts";
import type { PrescriptionInput } from "../../contract/prescription.ts";
import { useAiSuggestions } from "../ai/use-ai-suggestions.ts";
import { callApi, errorCodeOf, useAction } from "../api.ts";
import { PrescriptionForm } from "../prescriptions/prescription-form.tsx";
import { toCodeDraft } from "../prescriptions/record-draft.ts";
import { ErrorMessage } from "../ui/controls.tsx";
import { Icon } from "../ui/icons.tsx";
import { PageHeader } from "../ui/page-header.tsx";
import { BUTTON, COLUMNS, SECONDARY } from "../ui/styles.ts";
import { CodeRecordCard } from "./code-record-card.tsx";
import { CodeCamera } from "./code-camera.tsx";
import { addSymbols, EMPTY_CODE_SET, keyOf, progressOf, type CodeSymbol } from "./code-set.ts";
import { CodeProgressHelp, CodeProgressStatus } from "./code-progress.tsx";
import { useCodeTexts } from "./code-texts.ts";
import { PatientNotices } from "./holder.tsx";
import { readImage, readPixels } from "./read-image.ts";

/** 画像を選ぶボタン。スマホでは、その場で撮ることも選べる。 */
function ImageButton({
  label,
  disabled,
  onSelect,
}: {
  label: string;
  disabled: boolean;
  onSelect: (image: File) => void;
}) {
  return (
    <label
      className={`${BUTTON} ${SECONDARY} cursor-pointer has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-disabled:opacity-50`}
    >
      <input
        accept="image/*"
        className="sr-only"
        disabled={disabled}
        onChange={(event) => {
          const [image] = event.target.files ?? [];
          // 同じ画像を続けて選んでも、もう一度読めるようにする。
          event.target.value = "";
          if (image) onSelect(image);
        }}
        type="file"
      />
      <Icon name="code" />
      {label}
    </label>
  );
}

/** 読み取った記録 1 件を、確かめて登録するフォーム。開いている間に、AI の候補も作る（R-28）。 */
function CodeCheck({
  read,
  index,
  onBack,
  onSaved,
}: {
  read: { readonly codes: readonly string[] } & CodeReading;
  /** 確かめる記録の番号。 */
  index: number;
  onBack: () => void;
  onSaved: (id: number) => void;
}) {
  const t = useTranslations("Codes");
  const { usageOf, noteOf } = useCodeTexts();
  const record = read.records[index]!;
  const aiResults = useAiSuggestions(read.codes, index, record.medications);
  return (
    <PrescriptionForm
      imported={{
        title: t("checkTitle"),
        draft: toCodeDraft(record, { usageOf, note: noteOf(record) }),
        aiResults,
        save: (prescription: PrescriptionInput) =>
          callApi("POST", "/code-imports", { codes: read.codes, record: index, prescription }),
        onBack,
        onSaved,
      }}
    />
  );
}

/**
 * お薬手帳の QR から記録を登録する画面（R-22 から R-25）。
 * 読み取った内容は、確かめて登録するまでこの画面の中だけに持つ。画面を閉じると残らない。
 */
export function CodeImport() {
  const t = useTranslations("Codes");
  const router = useRouter();
  const { pending, error, run } = useAction();
  const [read, setRead] = useState<{ codes: string[] } & CodeReading>();
  // 分かれた QR を、揃うまで集めておくところ。
  const [codeSet, setCodeSet] = useState(EMPTY_CODE_SET);
  const progress = progressOf(codeSet);
  // 前に読んだコマに映っていた QR。
  const lastFrame = useRef("");
  // 確かめている記録が、何番目か。
  const [checking, setChecking] = useState<number>();

  /** サーバーに中身を読ませる。 */
  const interpret = async (codes: readonly string[]) =>
    codeReadingSchema.parse(await callApi("POST", "/code-readings", { codes }));

  /** 読んだ結果を読み直す。登録した後と、持ち主を覚えた後に、印を付けるために呼ぶ。 */
  const refresh = async (codes: string[]) => setRead({ codes, ...(await interpret(codes)) });

  /** 前に読んだものを捨てて、初めから読む。 */
  const reset = () => {
    setRead(undefined);
    setCodeSet(EMPTY_CODE_SET);
    lastFrame.current = "";
  };

  /**
   * 読んだ QR を足す。揃ったら結果を見せ、次に読むものは新しい組にする。
   * @returns 揃ったか
   */
  const add = async (symbols: readonly CodeSymbol[]) => {
    const { set, reading } = await addSymbols(codeSet, symbols, interpret);
    setCodeSet(reading ? EMPTY_CODE_SET : set);
    if (reading) setRead({ codes: [...set.codes], ...reading });
    return reading !== null;
  };

  /**
   * カメラの 1 コマを読む。別の QR が映っただけなら、知らせて読み続ける。
   * @returns カメラを止めてよいか
   */
  const scan = async (pixels: ImageData): Promise<boolean> => {
    // 画像を読んでいる間のコマは飛ばす。
    if (pending) return false;
    let symbols: CodeSymbol[];
    try {
      symbols = (await readPixels(pixels)).filter((symbol) => !codeSet.known.has(keyOf(symbol)));
    } catch (reason) {
      await run(() => Promise.reject(reason));
      return true;
    }
    // 同じものが映っている間に、何度もサーバーへ送らない。知らせも、次の QR が映るまで残す。
    const frame = symbols.map(keyOf).sort().join();
    if (frame === "" || frame === lastFrame.current) return false;
    lastFrame.current = frame;
    let isFinished = false;
    await run(async () => {
      try {
        isFinished = await add(symbols);
      } catch (reason) {
        // 通信の失敗などは、読み続けても直らない。
        isFinished = !["unknown_code", "mixed_codes"].includes(errorCodeOf(reason));
        throw reason;
      }
    });
    if (isFinished) window.scrollTo(0, 0);
    return isFinished;
  };

  const select = (image: File) =>
    void run(async () => {
      // 失敗したときに、前の画像の内容を、選んだ画像のものと間違えさせない。
      setRead(undefined);
      await add(await readImage(image));
    });

  if (read && checking !== undefined) {
    return (
      <CodeCheck
        index={checking}
        onBack={() => setChecking(undefined)}
        onSaved={(id) => {
          const rest = read.records.filter((one, index) => {
            return index !== checking && !one.registered && one.medications.length > 0;
          });
          if (rest.length === 0) router.replace(`/prescriptions/${id}`);
          else {
            setChecking(undefined);
            window.scrollTo(0, 0);
            void run(() => refresh(read.codes));
          }
        }}
        read={read}
      />
    );
  }

  return (
    <>
      <PageHeader backTo="/prescriptions/new" title={t("title")} />
      {!read && <p>{t("help")}</p>}
      <ErrorMessage code={error} />
      {pending && <p role="status">{t("reading")}</p>}
      {progress.length > 0 && <CodeProgressStatus progress={progress} />}
      {read && (
        <section className="flex flex-col gap-4">
          <h2 className="heading text-xl">{t("found", { count: read.records.length })}</h2>
          <p>{t("foundHelp")}</p>
          <PatientNotices onRemembered={() => void run(() => refresh(read.codes))} records={read.records} />
          <ul className={COLUMNS} data-columns>
            {read.records.map((one, index) => (
              // 同じ画像の間は、並びが変わらない。
              <CodeRecordCard key={index} onCheck={() => setChecking(index)} record={one} />
            ))}
          </ul>
        </section>
      )}
      <CodeCamera
        disabled={pending}
        onFrame={scan}
        onOpen={() => {
          lastFrame.current = "";
          // 前の知らせを消す。結果が出ていれば、次の QR を読むために捨てる。
          void run(async () => {
            if (read) reset();
          });
        }}
        primary={!read}
      />
      <ImageButton
        disabled={pending}
        label={t(read ? "chooseAnother" : progress.length > 0 ? "chooseNext" : "choose")}
        onSelect={select}
      />
      {progress.length > 0 && <CodeProgressHelp onReset={() => void run(async () => reset())} />}
    </>
  );
}
