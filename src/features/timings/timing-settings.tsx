"use client";

import { useTranslations } from "next-intl";
import { useState, type FormEvent } from "react";
import { timingsSchema, type TimingSettingsInput } from "../../contract/timing.ts";
import { DAY_ENDS, isEarlySlot, OFFSETS, SLOTS, toClockTime, type DayEnd } from "../../domain/timing.ts";
import { accountParent } from "../account/account-groups.ts";
import { useSession } from "../account/session-gate.tsx";
import { callApi, useAction, useResource } from "../api.ts";
import { Button, ErrorMessage, LoadingState, SelectField } from "../ui/controls.tsx";
import { PageHeader } from "../ui/page-header.tsx";
import { OwnTimings } from "./own-timings.tsx";
import { TimeField } from "./time-field.tsx";
import { TimeTable } from "./time-table.tsx";
import { RELATION_ICONS, TimingIcon } from "./timing-icon.tsx";
import { useOffsetText, useTimeFormat } from "./timing-text.ts";

/** 間隔として選べる値（分）。 */
const OFFSET_CHOICES = [0, 5, 10, 15, 20, 30, 45, 60, 90, 120, 150, 180, 240];

/** 幅に入るだけの列に並べるクラス。 */
const FIELDS = "grid grid-cols-[repeat(auto-fit,minmax(8.75rem,1fr))] gap-3";

/** 生活の時刻と間隔のフォーム。変えると、下の表の時刻もすぐに変わる。保存するまでは反映しない。 */
function SettingsForm({ saved, onSaved }: { saved: TimingSettingsInput; onSaved: () => void }) {
  const t = useTranslations("Timings");
  const offsetText = useOffsetText();
  const format = useTimeFormat();
  const { pending, error, run } = useAction();
  const [settings, setSettings] = useState(saved);
  const [done, setDone] = useState(false);
  const change = (changes: Partial<TimingSettingsInput>) => {
    setSettings({ ...settings, ...changes });
    setDone(false);
  };

  function submit(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      await callApi("PUT", "/account/timings", settings);
      setDone(true);
      onSaved();
    });
  }

  return (
    <form className="flex flex-col gap-6" onSubmit={submit}>
      <section className="flex flex-col gap-3">
        <h2 className="heading text-xl">{t("times")}</h2>
        <div className={FIELDS}>
          {SLOTS.map((slot) => (
            <TimeField
              dayEnd={isEarlySlot(slot) ? undefined : settings.dayEnd}
              icon={<TimingIcon className="size-6" icon={slot} />}
              key={slot}
              label={t(`timeNames.${slot}`)}
              onChange={(time) => change({ times: { ...settings.times, [slot]: time } })}
              value={settings.times[slot]}
            />
          ))}
        </div>
        <SelectField
          label={t("dayEnd")}
          onChange={(event) => change({ dayEnd: event.target.value as DayEnd })}
          value={settings.dayEnd}
        >
          {DAY_ENDS.map((time) => (
            <option key={time} value={time}>
              {t("dayEndChoice", { time, clock: format(toClockTime(time)) })}
            </option>
          ))}
        </SelectField>
        <p className="text-sm text-sub">{t("dayEndHelp")}</p>
      </section>
      <section className="flex flex-col gap-3">
        <h2 className="heading text-xl">{t("offsets")}</h2>
        <div className={FIELDS}>
          {OFFSETS.map((offset) => (
            <SelectField
              icon={<TimingIcon className="size-6" icon={RELATION_ICONS[offset]} />}
              key={offset}
              label={t(`offsetNames.${offset}`)}
              onChange={(event) => change({ offsets: { ...settings.offsets, [offset]: Number(event.target.value) } })}
              value={settings.offsets[offset]}
            >
              {/* 一覧にない値が保存されていても、そのまま選ばれているように足す。 */}
              {[...new Set([...OFFSET_CHOICES, settings.offsets[offset]])]
                .sort((a, b) => a - b)
                .map((minutes) => (
                  <option key={minutes} value={minutes}>
                    {offsetText(offset, minutes)}
                  </option>
                ))}
            </SelectField>
          ))}
        </div>
      </section>
      <TimeTable onChange={(overrides) => change({ overrides })} settings={settings} />
      <ErrorMessage code={error} />
      {done && <p role="status">{t("saved")}</p>}
      <Button disabled={pending} primary type="submit">
        {t("save")}
      </Button>
    </form>
  );
}

/** 服用の時刻の設定の画面（R-11）。 */
export function TimingSettings() {
  const t = useTranslations("Timings");
  const { accountLayout } = useSession().user.display;
  const { data, error, reload } = useResource("/timings", timingsSchema);
  return (
    <>
      <PageHeader backTo={accountParent(accountLayout, "time")} title={t("title")} />
      <p>{t("help")}</p>
      {(!data || error) && <LoadingState error={error} reload={reload} />}
      {data && (
        <>
          <SettingsForm onSaved={reload} saved={data.settings} />
          <OwnTimings dayEnd={data.settings.dayEnd} onChanged={reload} timings={data.own} />
        </>
      )}
    </>
  );
}
