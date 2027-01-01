"use client";

import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import type { Dosage } from "../../contract/dosage.ts";
import { timingsSchema } from "../../contract/timing.ts";
import type { DosageForm } from "../../domain/amount.ts";
import { dosageKindOf } from "../../domain/dosage.ts";
import { useResource } from "../api.ts";
import { handbookPath, useHandbookOwner } from "../sharing/handbooks.tsx";
import { TimingForm } from "../timings/timing-form.tsx";
import { Button, LoadingState, PickerField, TextArea } from "../ui/controls.tsx";
import { Dialog } from "../ui/dialog.tsx";
import { keyOf, toDosage, toDosageDraft } from "./dosage-draft.ts";
import { DosageEditor } from "./dosage-editor.tsx";
import { DosageText } from "./dosage-text.tsx";
import { PresetForm } from "./preset-form.tsx";
import { PresetList } from "./preset-list.tsx";

/** 薬の用法。組み立てた用法と文のどちらも、ないことがある。 */
interface Usage {
  readonly dosage: Dosage | null;
  /** 文だけの用法か、組み立てた用法の補足。 */
  readonly usage: string;
}

/** 用法を組み立てるダイアログ。「決める」を押すまでは、薬に反映しない。 */
function DosageDialog({
  value,
  form,
  unitName,
  onDone,
  onClose,
}: {
  value: Usage;
  form: DosageForm;
  unitName: string;
  onDone: (value: Usage) => void;
  onClose: () => void;
}) {
  const t = useTranslations("Dosage");
  const tTimings = useTranslations("Timings");
  const owner = useHandbookOwner();
  const { data: timings, error, reload } = useResource(handbookPath(owner, "/timings"), timingsSchema);
  const kind = dosageKindOf(form);
  // 外用などでは 1 回の量を決めないことが多いので、初めの値を入れない。
  const [draft, setDraft] = useState(() => toDosageDraft(value.dosage, kind ?? "scheduled", kind ? "1" : ""));
  const [note, setNote] = useState(value.usage);
  /** 用法の代わりに見せるフォーム。用法に戻っても、選んだものは残る。 */
  const [view, setView] = useState<"timing" | "preset">();
  const editor = useRef<HTMLFormElement>(null);
  const back = <Button onClick={() => setView(undefined)}>{t("back")}</Button>;

  if (view === "preset" && timings) {
    return (
      <Dialog onClose={onClose} title={t("savePreset")}>
        <PresetForm dosage={toDosage(draft, timings)} onDone={() => setView(undefined)} />
        {back}
      </Dialog>
    );
  }
  if (view === "timing") {
    return (
      <Dialog onClose={onClose} title={tTimings("add")}>
        <TimingForm
          dayEnd={timings?.settings.dayEnd}
          onDone={(saved) => {
            if (saved) setDraft({ ...draft, times: [...draft.times, keyOf(saved)] });
            setView(undefined);
            reload();
          }}
        />
        {back}
      </Dialog>
    );
  }
  return (
    <Dialog onClose={onClose} title={t("title")}>
      {!timings ? (
        <LoadingState error={error} reload={reload} />
      ) : (
        <form
          className="flex flex-col gap-5"
          ref={editor}
          onSubmit={(event) => {
            event.preventDefault();
            onDone({ dosage: toDosage(draft, timings), usage: note.trim() });
          }}
        >
          <PresetList onSelect={(changes) => setDraft({ ...draft, ...changes })} />
          <DosageEditor
            draft={draft}
            // 時刻を足すことと用法の保存は、設定を変えるので、自分の手帳だけでできる。
            onAddTiming={owner === null ? () => setView("timing") : undefined}
            onChange={(changes) => setDraft({ ...draft, ...changes })}
            timings={timings}
            unitName={unitName}
          />
          {owner === null && toDosage(draft, timings) && (
            <Button
              onClick={() => {
                // 直すところがある用法は、保存もさせない。
                if (editor.current?.reportValidity()) setView("preset");
              }}
            >
              {t("savePreset")}
            </Button>
          )}
          <TextArea label={t("note")} maxLength={500} onChange={(event) => setNote(event.target.value)} value={note} />
          <p className="text-sm text-sub">{t("noteHelp")}</p>
          <Button primary type="submit">
            {t("decide")}
          </Button>
        </form>
      )}
    </Dialog>
  );
}

/**
 * 薬の用法を決める欄。押すとダイアログが開く（R-11b）。
 * @param props.form 薬の剤形。初めに見せる用法の種類が変わる
 * @param props.unitName 量に付ける単位の名前
 */
export function DosageField({
  value,
  form,
  unitName,
  onChange,
}: {
  value: Usage;
  form: DosageForm;
  unitName: string;
  onChange: (value: Usage) => void;
}) {
  const t = useTranslations("Dosage");
  const [open, setOpen] = useState(false);
  const { dosage, usage } = value;
  return (
    <>
      <PickerField label={t("title")} onClick={() => setOpen(true)}>
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          {dosage && <DosageText dosage={dosage} unitName={unitName} />}
          {usage && <span className="break-words whitespace-pre-wrap">{usage}</span>}
          {!dosage && !usage && <span className="text-sub">{t("empty")}</span>}
        </span>
      </PickerField>
      {open && (
        <DosageDialog
          form={form}
          onClose={() => setOpen(false)}
          onDone={(changed) => {
            onChange(changed);
            setOpen(false);
          }}
          unitName={unitName}
          value={value}
        />
      )}
    </>
  );
}
