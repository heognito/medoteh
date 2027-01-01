"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import type { TimeZone } from "../../contract/account.ts";
import { useSession } from "../account/session-gate.tsx";
import { callApi, useAction } from "../api.ts";
import { ChoiceField, ErrorMessage } from "../ui/controls.tsx";
import { detectTimeZone, type DetectedTimeZone } from "./detect-time-zone.ts";
import { TimeZoneField, TimeZoneText } from "./time-zone-field.tsx";

/** タイムゾーンの設定（R-52c）。自動で決めるか、一覧から選ぶ。どちらもすぐに保存し、画面の日時も変わる。 */
export function TimeZoneSettings() {
  const t = useTranslations("TimeZone");
  const {
    user: { timeZone },
    reload,
  } = useSession();
  const { pending, error, run } = useAction();
  /** 今「自動」を選んだときに、何から決めたか。 */
  const [source, setSource] = useState<DetectedTimeZone["source"]>();

  const save = async (changed: TimeZone) => {
    await callApi("PUT", "/account/time-zone", changed);
    reload();
  };
  const changeMode = (mode: "manual" | "auto") =>
    run(async () => {
      setSource(undefined);
      // 自分で選ぶときは、今の値から始める。
      if (mode === "manual") return save({ ...timeZone, auto: false });
      const detected = await detectTimeZone(true);
      await save({ name: detected.name, auto: true });
      setSource(detected.source);
    });

  return (
    <>
      <ChoiceField
        disabled={pending}
        label={t("mode")}
        onChange={changeMode}
        options={(["manual", "auto"] as const).map((value) => ({ value, label: t(`modes.${value}`) }))}
        value={timeZone.auto ? "auto" : "manual"}
      />
      <p className="text-sm text-sub">{t("autoHelp")}</p>
      {timeZone.auto ? (
        <p aria-label={t("title")} className="flex" role="group">
          <TimeZoneText name={timeZone.name} />
        </p>
      ) : (
        <TimeZoneField onChange={(name) => run(() => save({ name, auto: false }))} value={timeZone.name} />
      )}
      {(pending || source === "clock") && <p role="status">{t(pending ? "saving" : "usedClock")}</p>}
      <ErrorMessage code={error} />
    </>
  );
}
