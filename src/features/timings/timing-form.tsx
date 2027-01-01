"use client";

import { useTranslations } from "next-intl";
import { useState, type FormEvent } from "react";
import { ownTimingSchema, type OwnTiming } from "../../contract/timing.ts";
import { TIMING_ICONS, type DayEnd, type TimingIcon as IconName } from "../../domain/timing.ts";
import { callApi, useAction } from "../api.ts";
import { Button, ChoiceField, DangerButton, ErrorMessage, TextField } from "../ui/controls.tsx";
import { TimeField } from "./time-field.tsx";
import { TimingIcon } from "./timing-icon.tsx";

/** 時刻や用法に付けるアイコンを選ぶ欄。 */
export function TimingIconField({ value, onChange }: { value: IconName; onChange: (icon: IconName) => void }) {
  const t = useTranslations("Timings");
  return (
    <ChoiceField
      columns="grid-cols-4"
      label={t("icon")}
      onChange={onChange}
      options={TIMING_ICONS.map((icon) => ({
        value: icon,
        // 絵だけで選べるので名前は見せないが、読み上げでは伝える。
        label: <span className="sr-only">{t(`icons.${icon}`)}</span>,
        sample: <TimingIcon className="size-10" icon={icon} />,
      }))}
      value={value}
    />
  );
}

/**
 * 自分の時刻を足すか、直すフォーム。
 * @param props.timing 直す時刻。省略すると新しく足す
 * @param props.dayEnd 1 日の終わり。0 時を過ぎた時刻が、前の日の分になることを知らせるのに使う
 * @param props.onDone 保存したか、消した後に呼ばれる。保存したときは、その時刻を受け取る。終わるまで、フォームを押せないままにする
 */
export function TimingForm({
  timing,
  dayEnd,
  onDone,
}: {
  timing?: OwnTiming;
  dayEnd: DayEnd | undefined;
  onDone: (saved?: OwnTiming) => void | Promise<void>;
}) {
  const t = useTranslations("Timings");
  const { pending, error, run } = useAction();
  const [name, setName] = useState(timing?.name ?? "");
  const [icon, setIcon] = useState<IconName>(timing?.icon ?? "mug");
  const [time, setTime] = useState(timing?.time ?? "");

  function submit(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      const input = { name, icon, time };
      if (timing) {
        await callApi("PUT", `/timings/${timing.id}`, input);
        await onDone({ ...timing, ...input });
      } else {
        // 前後の空白を除いた、保存された名前を使う。
        await onDone(ownTimingSchema.parse(await callApi("POST", "/timings", input)));
      }
    });
  }

  return (
    <form className="flex flex-col gap-4" onSubmit={submit}>
      <TextField
        label={t("name")}
        maxLength={20}
        onChange={(event) => setName(event.target.value)}
        required
        value={name}
      />
      <TimeField dayEnd={dayEnd} label={t("time")} onChange={setTime} value={time} />
      <TimingIconField onChange={setIcon} value={icon} />
      <ErrorMessage code={error} />
      <Button disabled={pending} primary type="submit">
        {t("save")}
      </Button>
      {timing && (
        <DangerButton
          disabled={pending}
          onClick={() =>
            run(async () => {
              await callApi("DELETE", `/timings/${timing.id}`);
              await onDone();
            })
          }
        >
          {t("delete")}
        </DangerButton>
      )}
    </form>
  );
}
