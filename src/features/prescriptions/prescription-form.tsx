"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  choicesSchema,
  overlapsSchema,
  prescriptionSchema,
  type Choices,
  type Editable,
  type Overlaps,
  type Prescription,
  type PrescriptionInput,
} from "../../contract/prescription.ts";
import type { Handbook } from "../../contract/share.ts";
import { calculateTotal, DOSAGE_FORMS, formatAmount } from "../../domain/amount.ts";
import { resolveDose } from "../../domain/dosage.ts";
import { MEDICATION_KINDS, RECORD_KINDS } from "../../domain/kind.ts";
import type { AiResult } from "../ai/use-ai-suggestions.ts";
import { callApi, useAction, useResource } from "../api.ts";
import { DosageField } from "../dosages/dosage-field.tsx";
import { DosageSuggestions } from "../dosages/dosage-suggestion.tsx";
import { handbookPath, HandbookView, ownerName, recordsPath } from "../sharing/handbooks.tsx";
import { FirstDoseField, isAutomatic } from "../stock/first-dose-field.tsx";
import { OverlapDialog } from "../stopping/overlap-dialog.tsx";
import {
  Button,
  CheckField,
  ChoiceField,
  ErrorMessage,
  LoadingState,
  SelectField,
  SuggestField,
  TextArea,
  TextField,
} from "../ui/controls.tsx";
import { Icon } from "../ui/icons.tsx";
import { PageHeader, PageTitle } from "../ui/page-header.tsx";
import { PinnedHeader } from "../ui/pinned-header.tsx";
import { BUTTON, PANEL, SECONDARY } from "../ui/styles.ts";
import { UnitField } from "../units/unit-field.tsx";
import { UnitIcon } from "../units/unit-icon.tsx";
import { useUnitName } from "../units/unit-name.ts";
import { doseLabel } from "./prescription-detail.tsx";
import {
  addMedication,
  changeDosage,
  changeForm,
  FULL,
  hasTotal,
  isCalculated,
  isTracked,
  showsDose,
  suggestionsOf,
  toDraft,
  toInput,
  WITHOUT_SUGGESTIONS,
  type Draft,
  type MedicationDraft,
} from "./record-draft.ts";

/** 1 つの欄の `value` と `onChange` を作る関数を返す。 */
const bindTo =
  (draft: Draft, onChange: (changes: Partial<Draft>) => void) =>
  (field: Exclude<keyof Draft, "kind" | "conditions" | "medications">) => ({
    value: draft[field],
    onChange: (event: { target: { value: string } }) => onChange({ [field]: event.target.value }),
  });

/** 金額の入力欄に共通の属性。上限は src/contract/prescription.ts と合わせる。 */
const YEN = { inputMode: "numeric", max: 100_000_000, min: 0, type: "number" } as const;

/** 用法と日数から計算した、用量と総量。保存する前に、入れ間違いに気づけるように見せる。 */
function CalculatedAmounts({ draft, unitName }: { draft: MedicationDraft; unitName: string }) {
  const t = useTranslations("Prescriptions");
  const days = Number(draft.days);
  const dose = resolveDose(draft.dosageForm, draft.dosage, null);
  // 日数の書きかけや、直接決めた総量があるときは、計算した値を見せない。
  if (!isCalculated(draft) || dose === null || !Number.isInteger(days) || days < 1 || draft.totalOverride) return null;
  const total = calculateTotal(draft.dosageForm, dose, days);
  if (total === null || !Number.isSafeInteger(total)) return null;
  return (
    <p className="text-sm font-bold">
      {t("calculated", {
        label: t(doseLabel(draft.dosageForm)),
        dose: formatAmount(dose),
        total: formatAmount(total),
        unit: unitName,
      })}
    </p>
  );
}

/** 残量を数えるかと、初めて飲む回の欄。 */
function TrackingFields({
  record,
  draft,
  onChange,
}: {
  record: Draft;
  draft: MedicationDraft;
  onChange: (changes: Partial<MedicationDraft>) => void;
}) {
  const t = useTranslations("Stock");
  const tracked = isTracked(record, draft);
  return (
    <>
      <CheckField
        checked={tracked}
        label={t("track")}
        onChange={(event) => onChange({ tracks: event.target.checked })}
      />
      <p className="text-sm text-sub">{t(tracked && !hasTotal(draft) ? "needsTotal" : "trackHelp")}</p>
      {tracked && isAutomatic(draft.dosage) && (
        <>
          <FirstDoseField
            dosage={draft.dosage}
            label={t("firstDose")}
            onChange={(firstDoseAt) => onChange({ firstDoseAt })}
            value={draft.firstDoseAt}
            withTaken
          />
          <p className="text-sm text-sub">{t("firstDoseHelp")}</p>
        </>
      )}
    </>
  );
}

/** QR の薬の番号ごとの、AI の答え。QR から登録するときだけにある。 */
type AiResults = ReadonlyMap<number, AiResult> | undefined;

/** 薬 1 つ分の入力欄。 */
function MedicationFields({
  record,
  draft,
  number,
  can,
  choices,
  aiResults,
  onChange,
  onRemove,
}: {
  record: Draft;
  draft: MedicationDraft;
  number: number;
  can: Editable;
  choices: Choices | undefined;
  aiResults: AiResults;
  onChange: (changes: Partial<MedicationDraft>) => void;
  /** まだ保存していない薬だけに渡す。保存した薬は、履歴を残すために消せない。 */
  onRemove: (() => void) | undefined;
}) {
  const recordKind = record.kind;
  const paysEditable = can.edit.includes("payments");
  const t = useTranslations("Prescriptions");
  const unitName = useUnitName()(draft.unit);
  // 形式の規則は src/contract/dosage.ts と合わせる。
  const amount = { inputMode: "decimal", pattern: "\\d{1,6}(\\.\\d{1,5})?", title: t("amountHint") } as const;
  return (
    <fieldset className={`min-w-0 ${PANEL}`}>
      <legend className="px-1 text-lg font-bold">{t("medication", { number })}</legend>
      {recordKind === "visit" && (draft.id === null || paysEditable) && (
        // 自己購入には市販薬しか入れられないので、選ばせない（R-06）。
        // 登録済みの薬の種類を変えると金額が消えるので、金額を編集できない人にも選ばせない。
        <ChoiceField
          label={t("medicationKind")}
          onChange={(kind) => onChange({ kind })}
          options={MEDICATION_KINDS.map((kind) => ({ value: kind, label: t(`medicationKinds.${kind}`) }))}
          value={draft.kind}
        />
      )}
      <TextField
        label={t("name")}
        maxLength={200}
        onChange={(event) => onChange({ name: event.target.value })}
        required
        value={draft.name}
      />
      <SelectField
        label={t("dosageForm")}
        onChange={(event) => onChange(changeForm(draft, event.target.value as MedicationDraft["dosageForm"]))}
        value={draft.dosageForm}
      >
        {DOSAGE_FORMS.map((form) => (
          <option key={form} value={form}>
            {t(`dosageForms.${form}`)}
          </option>
        ))}
      </SelectField>
      {/* 単位のアイコンと名前が 1 行に入らない幅では、列を減らす。 */}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))] gap-3">
        {showsDose(draft) && (
          <TextField
            {...amount}
            label={t(doseLabel(draft.dosageForm))}
            // 候補の量は元の用量から計算したものなので、直した後は勧めない。
            onChange={(event) => onChange({ doseAmount: event.target.value, ...WITHOUT_SUGGESTIONS })}
            value={draft.doseAmount}
          />
        )}
        <UnitField onChange={(unit) => onChange({ unit })} unit={draft.unit} />
        <TextField
          inputMode="numeric"
          label={t(draft.dosageForm === "as_needed" ? "times" : "days")}
          max={999}
          min={1}
          onChange={(event) => onChange({ days: event.target.value })}
          type="number"
          value={draft.days}
        />
      </div>
      <DosageField
        form={draft.dosageForm}
        onChange={(usage) => onChange(changeDosage(draft, usage))}
        unitName={unitName}
        value={draft}
      />
      <DosageSuggestions
        {...suggestionsOf(draft, aiResults)}
        // 元の文は補足に残し、薬局の書いた文と見比べられるようにする。
        onUse={(dosage) => onChange(changeDosage(draft, { dosage, usage: draft.usage }))}
        unitName={unitName}
      />
      <CalculatedAmounts draft={draft} unitName={unitName} />
      <TextField
        {...amount}
        label={t("totalOverride")}
        onChange={(event) => onChange({ totalOverride: event.target.value })}
        value={draft.totalOverride}
      />
      {(recordKind === "self_purchase" || draft.kind === "otc") && (
        <>
          <SuggestField
            label={t("shop")}
            options={choices?.pharmacies ?? []}
            maxLength={200}
            onChange={(event) => onChange({ shop: event.target.value })}
            value={draft.shop}
          />
          <div className="flex gap-3">
            <TextField
              label={t("purchasedOn")}
              onChange={(event) => onChange({ purchasedOn: event.target.value })}
              type="date"
              value={draft.purchasedOn}
            />
            {paysEditable && (
              <TextField
                {...YEN}
                label={t("otcPaid")}
                onChange={(event) => onChange({ paidYen: event.target.value })}
                value={draft.paidYen}
              />
            )}
          </div>
          {recordKind === "visit" && paysEditable && <p className="text-sm text-sub">{t("otcHint")}</p>}
        </>
      )}
      {can.manage ? (
        <CheckField
          checked={draft.acquired}
          label={t("acquired")}
          onChange={(event) => onChange({ acquired: event.target.checked })}
        />
      ) : (
        draft.id === null && <p className="text-sm text-sub">{t("acquiredByOwner")}</p>
      )}
      {can.manage && draft.acquired && draft.startsStock && (
        <TrackingFields draft={draft} onChange={onChange} record={record} />
      )}
      {onRemove && <Button onClick={onRemove}>{t("remove")}</Button>}
    </fieldset>
  );
}

/**
 * 手順の一覧。開いたことのある手順には、押して移れる。
 * @param props.reached 開いてよい最後の手順の番号
 */
function StepList({
  labels,
  current,
  reached,
  onSelect,
}: {
  labels: readonly string[];
  current: number;
  reached: number;
  onSelect: (step: number) => void;
}) {
  const t = useTranslations("Prescriptions");
  return (
    <ol aria-label={t("stepsLabel")} className="grid auto-cols-fr grid-flow-col gap-2">
      {labels.map((label, index) => (
        <li key={label}>
          <button
            aria-current={index === current ? "step" : undefined}
            className="flex min-h-12 w-full flex-col gap-2 pt-2 text-left text-sm font-bold text-sub aria-[current=step]:text-ink"
            disabled={index > reached}
            onClick={() => onSelect(index)}
            type="button"
          >
            <span className={`h-2 w-full rounded-full ${index <= current ? "bg-primary" : "bg-line"}`} />
            {label}
          </button>
        </li>
      ))}
    </ol>
  );
}

/** 受診か自己購入かと、その日付や場所の欄。 */
function RecordFields({
  draft,
  can,
  isNew,
  choices,
  onChange,
}: {
  draft: Draft;
  can: Editable;
  isNew: boolean;
  choices: Choices | undefined;
  onChange: (changes: Partial<Draft>) => void;
}) {
  const t = useTranslations("Prescriptions");
  const bind = bindTo(draft, onChange);
  return (
    <>
      {/* 登録済みの記録の種類を変えると金額が消えるので、金額を編集できない人には選ばせない。 */}
      {(isNew || can.edit.includes("payments")) && (
        <>
          <ChoiceField
            label={t("kind")}
            onChange={(kind) => onChange({ kind })}
            options={RECORD_KINDS.map((kind) => ({ value: kind, label: t(`kinds.${kind}`) }))}
            value={draft.kind}
          />
          <p className="text-sm text-sub">{t("kindHint")}</p>
        </>
      )}
      {draft.kind === "visit" && (
        <>
          <div className="flex flex-wrap gap-3">
            {/* 受診には、受診日か調剤日のどちらかが必要になる。 */}
            <TextField label={t("visitedOn")} required={!draft.dispensedOn} type="date" {...bind("visitedOn")} />
            <TextField label={t("dispensedOn")} type="date" {...bind("dispensedOn")} />
          </div>
          <SuggestField
            label={t("hospital")}
            options={choices?.hospitals ?? []}
            maxLength={200}
            {...bind("hospital")}
          />
          <SuggestField
            label={t("pharmacy")}
            options={choices?.pharmacies ?? []}
            maxLength={200}
            {...bind("pharmacy")}
          />
        </>
      )}
      {can.edit.includes("conditions") && (
        <ConditionFields choices={choices} conditions={draft.conditions} onChange={onChange} />
      )}
    </>
  );
}

/** 病気・症状の欄。 */
function ConditionFields({
  conditions,
  choices,
  onChange,
}: {
  conditions: Draft["conditions"];
  choices: Choices | undefined;
  onChange: (changes: Pick<Draft, "conditions">) => void;
}) {
  const t = useTranslations("Prescriptions");
  return (
    <>
      {conditions.map((condition, index) => (
        <SuggestField
          // 欄は末尾に足すだけで並べ替えないので、番号を key にしてよい。
          key={index}
          label={t("condition", { number: index + 1 })}
          options={choices?.conditions ?? []}
          maxLength={200}
          onChange={(event) => onChange({ conditions: conditions.with(index, event.target.value) })}
          value={condition}
        />
      ))}
      {conditions.length < 20 && (
        <Button onClick={() => onChange({ conditions: [...conditions, ""] })}>
          <Icon name="add" />
          {t("addCondition")}
        </Button>
      )}
    </>
  );
}

/**
 * 薬の欄。長くならないように、1 つだけを開き、ほかは名前だけにする。
 * @param props.isValid 今開いている薬の入力を調べ、直すところがあれば示す関数
 */
function MedicationList({
  draft,
  can,
  choices,
  aiResults,
  onChange,
  isValid,
}: {
  draft: Draft;
  can: Editable;
  choices: Choices | undefined;
  aiResults: AiResults;
  onChange: (changes: Partial<Draft>) => void;
  isValid: () => boolean;
}) {
  const t = useTranslations("Prescriptions");
  const { medications } = draft;
  // 新しい記録と、薬が 1 つだけの記録では、押さなくても入力を始められるようにする。
  const [openKey, setOpenKey] = useState(medications.length === 1 ? medications[0]?.key : undefined);

  /** 名前の下に出す、候補の状況。開かなくても、どの薬に候補があるかが分かるようにする。 */
  const statusOf = (medication: MedicationDraft) => {
    const { rule, ai } = suggestionsOf(medication, aiResults);
    if (rule || (typeof ai === "object" && ai.dosage)) return t("suggested");
    return ai === "waiting" ? t("suggesting") : null;
  };

  /** 別の薬を開く。閉じた薬の誤りは見えなくなるので、先に直してもらう。 */
  const open = (key: string | undefined) => {
    if (isValid()) setOpenKey(key);
  };

  return (
    <>
      {medications.map((medication, index) =>
        medication.key === openKey ? (
          <MedicationFields
            aiResults={aiResults}
            can={can}
            choices={choices}
            draft={medication}
            key={medication.key}
            number={index + 1}
            onChange={(changes) =>
              onChange({
                medications: medications.map((item) => (item.key === openKey ? { ...item, ...changes } : item)),
              })
            }
            onRemove={
              medication.id === null && medications.length > 1
                ? () => {
                    onChange({ medications: medications.filter(({ key }) => key !== medication.key) });
                    setOpenKey(undefined);
                  }
                : undefined
            }
            record={draft}
          />
        ) : (
          <button
            aria-describedby={statusOf(medication) ? `suggested-${medication.key}` : undefined}
            aria-label={t("editMedication", { name: medication.name })}
            className="flex min-h-14 items-center gap-3 rounded-field bg-morning px-4 py-2 text-left font-bold text-on-morning"
            key={medication.key}
            onClick={() => open(medication.key)}
            type="button"
          >
            <UnitIcon icon={medication.unit.icon} />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="break-words">{medication.name}</span>
              {statusOf(medication) && (
                <span className="text-sm" id={`suggested-${medication.key}`}>
                  {statusOf(medication)}
                </span>
              )}
            </span>
            {t("edit")}
          </button>
        ),
      )}
      <Button
        onClick={() => {
          if (!isValid()) return;
          const added = addMedication(draft);
          onChange({ medications: added });
          setOpenKey(added.at(-1)?.key);
        }}
      >
        <Icon name="add" />
        {t("addMedication")}
      </Button>
    </>
  );
}

/** QR から読んだ内容を確かめて登録するときの、普通の登録との違い。 */
interface ImportedRecord {
  readonly title: string;
  readonly draft: Draft;
  readonly aiResults: AiResults;
  /** 登録する API を呼び、応答をそのまま返す。 */
  readonly save: (input: PrescriptionInput) => Promise<unknown>;
  /** 登録が済み、画面を離れるときに呼ばれる。 */
  readonly onSaved: (id: number) => void;
  readonly onBack: () => void;
}

/**
 * 記録を登録、または修正するフォーム。
 * @param props.record 修正する記録。省略すると、新しく登録する
 * @param props.imported QR から読んだ内容。初めから入れておき、確かめてもらう
 * @param props.handbook ほかの人の手帳に書くときの、その手帳。書けない項目の欄は出さない
 */
export function PrescriptionForm({
  record,
  imported,
  handbook = null,
}: {
  record?: Prescription;
  imported?: ImportedRecord;
  handbook?: Handbook | null;
}) {
  const t = useTranslations("Prescriptions");
  const tSharing = useTranslations("Sharing");
  const router = useRouter();
  const owner = handbook?.id ?? null;
  const can = record?.can ?? handbook?.newRecord ?? FULL;
  const { data: choices } = useResource(handbookPath(owner, "/choices"), choicesSchema);
  const { pending, error, run } = useAction();
  const [draft, setDraft] = useState(() => imported?.draft ?? toDraft(record));
  const [step, setStep] = useState(0);
  // 修正では、直したいところだけを開いて保存できるように、最初からすべての手順へ移れる。
  const [reached, setReached] = useState(record ? 2 : 0);
  // 保存した後に、ほかの記録で見つかった同じ薬。
  const [overlaps, setOverlaps] = useState<{ recordId: number } & Overlaps>();
  const form = useRef<HTMLFormElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const shownStep = useRef(step);

  const visit = draft.kind === "visit";
  // 自己購入の金額は薬ごとに入れるので、最後の手順にはメモだけが残る。
  const paysHere = visit && can.edit.includes("payments");
  const notable = can.edit.includes("note");
  // 1 つの画面に出す欄を減らし、順番に入れてもらう。書ける欄がない手順は、初めから出さない。
  const labels = [t("steps.record"), t("steps.medications")];
  if (paysHere || notable) labels.push(t(paysHere ? "steps.payments" : "steps.note"));
  const last = step === labels.length - 1;
  const change = (changes: Partial<Draft>) => setDraft((current) => ({ ...current, ...changes }));
  const bind = bindTo(draft, change);
  const isValid = () => form.current?.reportValidity() ?? false;

  // 手順を移ったら、画面の上に戻し、読み上げの位置も新しい見出しに移す。
  useEffect(() => {
    if (shownStep.current === step) return;
    shownStep.current = step;
    window.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, [step]);

  /** 別の手順に移る。画面から消える欄に誤りを残したまま、保存できないようにする。 */
  function moveTo(target: number) {
    if (target > step || record) {
      if (!isValid()) return;
      setReached(Math.max(reached, target));
    } else if (!form.current?.checkValidity()) {
      // 書きかけでも前には戻れるが、この手順を飛ばして先へは進めない。
      setReached(step);
    }
    setStep(target);
  }

  /** 保存した記録の画面に移る。「戻る」で、送信済みのフォームに戻らないようにする。 */
  const leave = (id: number) => (imported ? imported.onSaved(id) : router.replace(`/prescriptions/${id}`));

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!last && !record) {
      moveTo(step + 1);
      return;
    }
    void run(async () => {
      const path = record ? `/prescriptions/${record.id}` : handbookPath(owner, "/prescriptions");
      const input = toInput(draft, can);
      const response = imported ? imported.save(input) : callApi(record ? "PUT" : "POST", path, input);
      const saved = prescriptionSchema.parse(await response);
      if (!record) {
        // 保存は済んでいる。ここの失敗を見せると、もう一度保存されてしまう。
        const found = await callApi("GET", `/prescriptions/${saved.id}/overlaps`)
          .then((value) => overlapsSchema.parse(value).medications)
          .catch(() => []);
        if (found.length > 0) {
          setOverlaps({ recordId: saved.id, medications: found });
          return;
        }
      }
      leave(saved.id);
    });
  }

  return (
    <form className="flex flex-1 flex-col gap-5" onSubmit={submit} ref={form}>
      <PinnedHeader className="flex flex-col gap-3 bg-ground pb-2">
        {imported ? (
          <PageTitle onBack={imported.onBack} title={imported.title} />
        ) : (
          <PageTitle
            backTo={record ? `/prescriptions/${record.id}` : recordsPath(owner)}
            title={t(record ? "editTitle" : "add")}
          />
        )}
        {/* 自分の記録のつもりで書かないように、誰の手帳かを、いつも見えるところに出す。 */}
        {handbook && <p className="font-bold break-words">{tSharing("of", { name: ownerName(handbook) })}</p>}
        <StepList current={step} labels={labels} onSelect={moveTo} reached={reached} />
      </PinnedHeader>
      <h2 className="heading text-xl outline-none" ref={heading} tabIndex={-1}>
        {labels[step]}
      </h2>
      {step === 0 && !record && !imported && !handbook && (
        <Link className={`${BUTTON} ${SECONDARY}`} href="/prescriptions/import">
          <Icon name="code" />
          {t("fromCode")}
        </Link>
      )}
      {/* フォームは画面の高さまで広がる。余った高さで欄が伸びると、欄に重ねたボタンがずれるので、伸びない枠に入れる。 */}
      <div className="flex flex-col gap-5">
        {step === 0 && <RecordFields can={can} choices={choices} draft={draft} isNew={!record} onChange={change} />}
        {step === 1 && (
          <MedicationList
            aiResults={imported?.aiResults}
            can={can}
            choices={choices}
            draft={draft}
            isValid={isValid}
            onChange={change}
          />
        )}
        {step === 2 && (
          <>
            {paysHere && (
              <div className="flex gap-3">
                <TextField {...YEN} label={t("hospitalPaid")} {...bind("hospitalPaidYen")} />
                <TextField {...YEN} label={t("pharmacyPaid")} {...bind("pharmacyPaidYen")} />
              </div>
            )}
            {notable && <TextArea label={t("note")} maxLength={2000} {...bind("note")} />}
          </>
        )}
      </div>
      <ErrorMessage code={error} />
      <div className="mt-auto flex gap-3 *:flex-1">
        {step > 0 && !record && <Button onClick={() => moveTo(step - 1)}>{t("previous")}</Button>}
        <Button disabled={pending || overlaps !== undefined} primary type="submit">
          {last || record ? t("save") : t("next", { step: labels[step + 1] ?? "" })}
        </Button>
      </div>
      {overlaps && <OverlapDialog {...overlaps} onClose={() => leave(overlaps.recordId)} />}
    </form>
  );
}

/** 登録済みの記録を読んでから、修正のフォームを出す。 */
export function PrescriptionEditor({ id }: { id: string }) {
  const { data, error, reload } = useResource(`/prescriptions/${id}`, prescriptionSchema);
  const title = useTranslations("Prescriptions")("editTitle");
  const heading = <PageHeader backTo={`/prescriptions/${id}`} title={title} />;
  if (!data?.can.edit.includes("content")) {
    return (
      <>
        {heading}
        {data ? <ErrorMessage code="forbidden" /> : <LoadingState error={error} reload={reload} />}
      </>
    );
  }
  return (
    <HandbookView heading={heading} owner={data.owner}>
      {(_, current) => <PrescriptionForm handbook={current} record={data} />}
    </HandbookView>
  );
}

/**
 * ほかの人の手帳に、記録を登録するフォーム。登録できない手帳では、その理由だけを出す。
 * @param props.owner 手帳の持ち主の ID
 */
export function SharedPrescriptionForm({ owner }: { owner: number }) {
  const title = useTranslations("Prescriptions")("add");
  const heading = <PageHeader backTo={recordsPath(owner)} title={title} />;
  return (
    <HandbookView heading={heading} owner={owner}>
      {(_, current) =>
        current?.newRecord ? (
          <PrescriptionForm handbook={current} />
        ) : (
          <>
            {heading}
            <ErrorMessage code="forbidden" />
          </>
        )
      }
    </HandbookView>
  );
}
