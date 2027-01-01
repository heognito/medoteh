"use client";

import { useFormatter, useTimeZone, useTranslations } from "next-intl";
import { useState } from "react";
import type { Dosage } from "../../contract/dosage.ts";
import { timingsSchema } from "../../contract/timing.ts";
import {
  automaticDailyAmount,
  dosesBetween,
  localDay,
  upcomingDoses,
  type PlannedDose,
} from "../../domain/schedule.ts";
import { DEFAULT_TIME_ZONE } from "../../domain/time-zone.ts";
import { useResource } from "../api.ts";
import { handbookPath, useHandbookOwner } from "../sharing/handbooks.tsx";
import { useSlotName } from "../timings/timing-text.ts";
import { ErrorMessage, SelectField } from "../ui/controls.tsx";

const DAY_MS = 24 * 60 * 60 * 1000;

/** 選択肢に出す、これからの回の数。 */
const CHOICES = 8;

/** 日付と時刻を、短く見せる書式。例: 4月1日(水) 8:00 */
export const DOSE_TIME = {
  month: "long",
  day: "numeric",
  weekday: "short",
  hour: "numeric",
  minute: "2-digit",
} as const;

/** 時刻と量がすべて決まっていて、自動で減らせる用法か。 */
export const isAutomatic = (dosage: Dosage | null): boolean => automaticDailyAmount(dosage) !== null;

/**
 * 残量を数え始める回を選ぶ欄。自動で減らない薬では、何も出さない。
 * @param props.value 選んだ回の時点。`null` なら、今から次の回とする
 * @param props.fixedTimeZone 薬を「元の場所の時刻のまま」飲むなら、その場所
 * @param props.withTaken 今日の、もう過ぎた回も選べるようにするか
 */
export function FirstDoseField({
  label,
  dosage,
  value,
  onChange,
  fixedTimeZone,
  withTaken = false,
}: {
  label: string;
  dosage: Dosage | null;
  value: string | null;
  onChange: (value: string) => void;
  fixedTimeZone?: string | null | undefined;
  withTaken?: boolean;
}) {
  const t = useTranslations("Stock");
  const format = useFormatter();
  const slotName = useSlotName();
  const local = useTimeZone() ?? DEFAULT_TIME_ZONE;
  const timeZone = fixedTimeZone ?? local;
  const { data: timings, error } = useResource(handbookPath(useHandbookOwner(), "/timings"), timingsSchema);
  // 選んでいる間に選択肢が動かないよう、開いたときの時刻で決める。
  const [now] = useState(() => new Date());
  if (!isAutomatic(dosage) || dosage?.kind !== "scheduled") return null;
  if (!timings) return <ErrorMessage code={error} />;

  const clock = { timeZone, settings: timings.settings, own: timings.own };
  const today = localDay(now, timeZone);
  // 0 時を過ぎた回まで含めるため、1 日より少し長く戻る。
  const taken = withTaken
    ? dosesBetween(dosage, clock, null, new Date(now.getTime() - 1.25 * DAY_MS), now).filter(({ day }) => day === today)
    : [];
  const upcoming = upcomingDoses(dosage, clock, null, now).slice(0, CHOICES);
  const nameOf = ({ key }: PlannedDose) => {
    const slot = dosage.doses.find((dose) => key === `slot:${dose.slot}`)?.slot;
    return slot ? slotName(slot, dosage.mealRelation) : timings.own.find(({ id }) => key === `timing:${id}`)?.name;
  };
  return (
    <SelectField
      label={label}
      onChange={(event) => onChange(event.target.value)}
      value={value ?? upcoming[0]?.at.toISOString()}
    >
      {[...taken, ...upcoming].map((dose) => (
        // 2 つの回が同じ時刻に重なることがあるので、時点だけでは区別できない。
        <option key={`${dose.key} ${dose.at.toISOString()}`} value={dose.at.toISOString()}>
          {t(dose.at <= now ? "takenDose" : "dose", {
            time: format.dateTime(dose.at, DOSE_TIME),
            name: nameOf(dose) ?? "",
          })}
        </option>
      ))}
    </SelectField>
  );
}
