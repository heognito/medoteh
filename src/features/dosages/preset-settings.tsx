"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { dosagePresetListSchema, type DosagePreset } from "../../contract/dosage.ts";
import { timingsSchema } from "../../contract/timing.ts";
import { accountParent } from "../account/account-groups.ts";
import { useSession } from "../account/session-gate.tsx";
import { useResource } from "../api.ts";
import { TimingIcon } from "../timings/timing-icon.tsx";
import { Button, LoadingState } from "../ui/controls.tsx";
import { Dialog } from "../ui/dialog.tsx";
import { Icon } from "../ui/icons.tsx";
import { PageHeader } from "../ui/page-header.tsx";
import { toDosage, toDosageDraft } from "./dosage-draft.ts";
import { DosageEditor } from "./dosage-editor.tsx";
import { DosageText } from "./dosage-text.tsx";
import { PresetForm } from "./preset-form.tsx";

/** 用法の名前、アイコン、内容を決めるダイアログ。自分の時刻は、服用の時刻の画面で足してもらう。 */
function PresetDialog({
  preset,
  onDone,
  onClose,
}: {
  preset?: DosagePreset;
  onDone: () => Promise<void>;
  onClose: () => void;
}) {
  const t = useTranslations("Dosage");
  const { data: timings, error, reload } = useResource("/timings", timingsSchema);
  const [draft, setDraft] = useState(() => toDosageDraft(preset?.dosage ?? null, "scheduled", "1"));
  return (
    <Dialog onClose={onClose} title={t(preset ? "editPreset" : "addPreset")}>
      {!timings ? (
        <LoadingState error={error} reload={reload} />
      ) : (
        <PresetForm dosage={toDosage(draft, timings)} onDone={onDone} preset={preset}>
          <DosageEditor
            draft={draft}
            onChange={(changes) => setDraft({ ...draft, ...changes })}
            timings={timings}
            unitName={null}
          />
          {preset && <p className="text-sm text-sub">{t("editPresetHelp")}</p>}
        </PresetForm>
      )}
    </Dialog>
  );
}

/** よく使う用法の画面（R-11c）。 */
export function PresetSettings() {
  const t = useTranslations("Dosage");
  const { accountLayout } = useSession().user.display;
  const { data, error, reload } = useResource("/dosage-presets", dosagePresetListSchema);
  /** 開いているダイアログ。`new` は新しい用法、`undefined` は開いていないことを表す。 */
  const [editing, setEditing] = useState<DosagePreset | "new">();
  return (
    <>
      <PageHeader backTo={accountParent(accountLayout, "medicines")} title={t("presets")} />
      <p>{t("presetsHelp")}</p>
      <Button onClick={() => setEditing("new")}>
        <Icon name="add" />
        {t("addPreset")}
      </Button>
      {(!data || error) && <LoadingState error={error} reload={reload} />}
      <ul>
        {data?.presets.map((preset) => (
          <li className="flex items-center gap-3 border-t border-line py-3" key={preset.id}>
            <TimingIcon icon={preset.icon} />
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <h2 className="font-bold break-words">{preset.name}</h2>
              <DosageText dosage={preset.dosage} unitName={null} />
            </div>
            <button
              aria-label={t("editNamed", { name: preset.name })}
              className="min-h-12 shrink-0 px-3 font-bold underline underline-offset-4"
              onClick={() => setEditing(preset)}
              type="button"
            >
              {t("edit")}
            </button>
          </li>
        ))}
      </ul>
      {editing && (
        <PresetDialog
          onClose={() => setEditing(undefined)}
          onDone={async () => {
            // 一覧が新しくなってから閉じる。先に閉じると、直す前の内容で開き直せてしまう。
            await reload();
            setEditing(undefined);
          }}
          preset={editing === "new" ? undefined : editing}
        />
      )}
    </>
  );
}
