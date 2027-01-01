"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { isAfterMidnight, toDayTime, type DayEnd } from "../../domain/timing.ts";
import { TextField } from "../ui/controls.tsx";
import { useTimeFormat } from "./timing-text.ts";

/**
 * 時刻の欄。0 時を過ぎた時刻が前の日の分になるときは、25:00 のような書き方で知らせる。
 * @param props.value 時計の時刻（`HH:MM`）
 * @param props.dayEnd 1 日の終わり。必ずその日の分とする、朝の時刻では省略する
 */
export function TimeField({
  label,
  icon,
  value,
  onChange,
  dayEnd,
}: {
  label: string;
  icon?: ReactNode;
  value: string;
  onChange: (time: string) => void;
  dayEnd?: DayEnd;
}) {
  const t = useTranslations("Timings");
  const format = useTimeFormat();
  const dayTime = dayEnd ? toDayTime(value, dayEnd) : value;
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <TextField
        icon={icon}
        label={label}
        onChange={(event) => onChange(event.target.value)}
        required
        type="time"
        value={value}
      />
      {isAfterMidnight(dayTime) && <p className="text-sm text-sub">{t("lateTime", { time: format(dayTime) })}</p>}
    </div>
  );
}
