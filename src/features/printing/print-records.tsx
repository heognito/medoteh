"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useState } from "react";
import { codeOriginalSchema } from "../../contract/code.ts";
import { prescriptionListSchema, type Prescription } from "../../contract/prescription.ts";
import type { Handbook } from "../../contract/share.ts";
import type { Slip } from "../../contract/slip.ts";
import { PERSONAL_KINDS } from "../../domain/personal.ts";
import { useSession } from "../account/session-gate.tsx";
import { callApi, errorCodeOf, useResource, type ApiError } from "../api.ts";
import { handbookPath, HandbookView, ownerName, recordsPath } from "../sharing/handbooks.tsx";
import { Button, ChoiceField, LoadingState, MultiChoiceField, TextField } from "../ui/controls.tsx";
import { PageHeader } from "../ui/page-header.tsx";
import { NOTICE } from "../ui/styles.ts";
import { RecordSelection } from "./record-selection.tsx";
import { useRecordSlip } from "./record-slip.ts";
import { BINDINGS, PAPERS, Sheets, type PrintSettings } from "./sheets.tsx";
import { personalKindsOf } from "./slip-parts.ts";

/**
 * 記録を選び、薬手帳の形で印刷する画面（R-60）。
 * @param props.owner 手帳の持ち主の ID。自分の手帳なら `null`
 */
export function PrintRecords({ owner }: { owner: number | null }) {
  const title = useTranslations("Print")("title");
  return (
    <HandbookView heading={<PageHeader backTo={recordsPath(owner)} title={title} />} owner={owner}>
      {(_, current) => <Steps current={current} />}
    </HandbookView>
  );
}

/** 記録を選ぶ画面と、設定と見本の画面を切り替える。戻っても、選んだ記録は残る。 */
function Steps({ current }: { current: Handbook | null }) {
  const t = useTranslations("Print");
  const owner = current?.id ?? null;
  const { data, error, reload } = useResource(handbookPath(owner, "/prescriptions"), prescriptionListSchema);
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const [chosen, setChosen] = useState<readonly Prescription[]>();
  const title = current ? t("sharedTitle", { name: ownerName(current) }) : t("title");
  if (chosen) return <Preview current={current} onBack={() => setChosen(undefined)} records={chosen} />;
  return (
    <>
      <PageHeader backTo={recordsPath(owner)} title={title} />
      {!data && <LoadingState error={error} reload={reload} />}
      {data && (
        <RecordSelection
          onChange={setSelected}
          onNext={() => {
            // 手帳は古い順に貼る。日付のない記録は、最後にまとめる。
            const dateOf = ({ recordedOn }: Prescription) => recordedOn ?? "9999";
            const records = data.prescriptions.filter(({ id }) => selected.has(id));
            setChosen(records.toSorted((a, b) => dateOf(a).localeCompare(dateOf(b)) || a.id - b.id));
            window.scrollTo(0, 0);
          }}
          records={data.prescriptions}
          selected={selected}
        />
      )}
    </>
  );
}

/** QR から登録した記録の、原文のシールを読む。共有を受けた記録では、原文があるかも分からないので読まない。 */
function useOriginalSlips(records: readonly Prescription[]) {
  const [slips, setSlips] = useState<ReadonlyMap<number, Slip>>();
  const [error, setError] = useState<ApiError["code"]>();
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let current = true;
    const originals = records.filter(({ hasOriginal }) => hasOriginal);
    Promise.all(
      originals.map(async ({ id }) => {
        const { slip } = codeOriginalSchema.parse(await callApi("GET", `/prescriptions/${id}/original`));
        return [id, slip] as const;
      }),
    )
      .then((entries) => {
        if (current) setSlips(new Map(entries));
      })
      .catch((reason: unknown) => {
        // 一部だけを記録の内容に差し替えると、原文だと思わせてしまうので、全部をやり直してもらう。
        if (current) setError(errorCodeOf(reason));
      });
    return () => {
      current = false;
    };
  }, [records, version]);
  const reload = () => {
    setError(undefined);
    setVersion(version + 1);
  };
  return { slips, error, reload };
}

/** 印刷の設定と、できあがりの見本。 */
function Preview({
  records,
  current,
  onBack,
}: {
  records: readonly Prescription[];
  current: Handbook | null;
  onBack: () => void;
}) {
  const t = useTranslations("Print");
  const { user } = useSession();
  const { fromRecord, addConditions } = useRecordSlip();
  const { slips: originals, error, reload } = useOriginalSlips(records);
  const [settings, setSettings] = useState<PrintSettings>({
    paper: "a5",
    binding: "booklet",
    redacted: [],
    name: current ? (current.name ?? "") : (user.holder.name ?? ""),
  });
  const change = (changes: Partial<PrintSettings>) => setSettings({ ...settings, ...changes });
  const [sides, setSides] = useState(0);
  const onReady = useCallback((count: number) => setSides(count), []);
  const name = settings.name.trim();
  const slips = useMemo(
    () =>
      originals &&
      records.map((record) => {
        const original = originals.get(record.id);
        return {
          id: record.id,
          original: original !== undefined,
          slip: original ? addConditions(original, record) : fromRecord(record, name),
        };
      }),
    // 文言の関数は描くたびに変わるが、言語は画面を読み直すまで変わらない。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [originals, records, name],
  );
  // 氏名は、書かれていなくても空欄を出すので、いつも選べるようにする。
  const present = new Set(["name", ...(slips ?? []).flatMap(({ slip }) => personalKindsOf(slip))]);
  const kinds = PERSONAL_KINDS.filter((kind) => present.has(kind));
  const booklet = settings.binding === "booklet";

  return (
    <>
      <PageHeader onBack={onBack} title={t("settings")} />
      {!slips && <LoadingState error={error} reload={reload} />}
      {slips && (
        <>
          <TextField
            label={t("holder")}
            maxLength={100}
            onChange={(event) => change({ name: event.target.value })}
            value={settings.name}
          />
          <p className="-mt-4 text-sm text-sub">{t("holderHelp")}</p>
          <ChoiceField
            columns="grid-cols-4"
            label={t("paper")}
            onChange={(paper) => change({ paper })}
            options={PAPERS.map((value) => ({ value, label: t(`papers.${value}`) }))}
            value={settings.paper}
          />
          <div className="flex flex-col gap-2">
            <ChoiceField
              label={t("binding")}
              onChange={(binding) => change({ binding })}
              options={BINDINGS.map((value) => ({ value, label: t(`bindings.${value}`) }))}
              value={settings.binding}
            />
            <p className="text-sm">{t(booklet ? "bookletHelp" : "flatHelp")}</p>
          </div>
          <div className="flex flex-col gap-2">
            <MultiChoiceField
              columns="grid-cols-2 side:grid-cols-3"
              label={t("redact")}
              onChange={(redacted) => change({ redacted })}
              options={kinds.map((value) => ({ value, label: t(`personal.${value}`) }))}
              values={settings.redacted}
            />
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => change({ redacted: kinds })}>{t("redactAll")}</Button>
              <Button onClick={() => change({ redacted: [] })}>{t("redactNone")}</Button>
            </div>
            <p className={NOTICE}>{t("redactHelp")}</p>
          </div>
          <div className="flex flex-col gap-2">
            <ul className="list-disc pl-5 text-sm">
              <li>{t("printPaper", { paper: t(`papers.${settings.paper}`) })}</li>
              {booklet && <li>{t("printDuplex")}</li>}
              <li>{t("printHelp")}</li>
            </ul>
            <Button disabled={sides === 0} onClick={() => void document.fonts.ready.then(() => window.print())} primary>
              {t("print")}
            </Button>
          </div>
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="heading text-xl">{t("preview")}</h2>
            {sides > 0 && <p>{booklet ? t("sheetCount", { count: sides / 2 }) : t("pageCount", { count: sides })}</p>}
          </div>
          <Sheets onReady={onReady} settings={settings} slips={slips} theme={user.display.theme} />
        </>
      )}
    </>
  );
}
