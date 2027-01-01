"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import type { OwnTiming } from "../../contract/timing.ts";
import { toDayTime, type DayEnd } from "../../domain/timing.ts";
import { Button } from "../ui/controls.tsx";
import { Dialog } from "../ui/dialog.tsx";
import { Icon } from "../ui/icons.tsx";
import { TimingForm } from "./timing-form.tsx";
import { TimingIcon } from "./timing-icon.tsx";
import { useTimeFormat } from "./timing-text.ts";

/**
 * 自分の時刻の一覧。足したり直したりすると、すぐに保存する。
 * @param props.onChanged 変わった後に呼ばれ、一覧が新しくなるまで待たせる
 */
export function OwnTimings({
  timings,
  dayEnd,
  onChanged,
}: {
  timings: readonly OwnTiming[];
  dayEnd: DayEnd;
  onChanged: () => Promise<void>;
}) {
  const t = useTranslations("Timings");
  const format = useTimeFormat();
  /** 開いているフォーム。`new` は新しい時刻、`undefined` は開いていないことを表す。 */
  const [editing, setEditing] = useState<OwnTiming | "new">();
  return (
    <section className="flex flex-col gap-3 border-t border-line pt-6">
      <h2 className="heading text-xl">{t("own")}</h2>
      <p className="text-sm text-sub">{t("ownHelp")}</p>
      {timings.length > 0 && (
        <ul>
          {timings.map((timing) => (
            <li className="flex min-h-14 items-center gap-3 border-t border-line font-bold" key={timing.id}>
              <TimingIcon icon={timing.icon} />
              <span className="min-w-0 flex-1 break-words">{timing.name}</span>
              {format(toDayTime(timing.time, dayEnd))}
              <button
                aria-label={t("editNamed", { name: timing.name })}
                className="min-h-12 shrink-0 px-3 underline underline-offset-4"
                onClick={() => setEditing(timing)}
                type="button"
              >
                {t("edit")}
              </button>
            </li>
          ))}
        </ul>
      )}
      <Button onClick={() => setEditing("new")}>
        <Icon name="add" />
        {t("add")}
      </Button>
      {editing && (
        <Dialog onClose={() => setEditing(undefined)} title={t(editing === "new" ? "add" : "editTitle")}>
          <TimingForm
            dayEnd={dayEnd}
            onDone={async () => {
              // 一覧が新しくなってから閉じる。先に閉じると、直す前の内容で開き直せてしまう。
              await onChanged();
              setEditing(undefined);
            }}
            timing={editing === "new" ? undefined : editing}
          />
        </Dialog>
      )}
    </section>
  );
}
