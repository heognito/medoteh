"use client";

import { useTranslations } from "next-intl";
import { useSession } from "../account/session-gate.tsx";
import { callApi, useAction } from "../api.ts";
import { ErrorMessage, SwitchField } from "../ui/controls.tsx";

/** 移った後に、前の回と近すぎる回を確かめるか（R-52d）。変えるとすぐに保存し、次に移ったときから使う。 */
export function CloseDosesSettings() {
  const t = useTranslations("Travel");
  const {
    user: { closeDoses },
    reload,
  } = useSession();
  const { pending, error, run } = useAction();
  return (
    <>
      <SwitchField
        checked={closeDoses.confirm}
        disabled={pending}
        label={t("confirm")}
        onChange={(event) => {
          const confirm = event.target.checked;
          void run(async () => {
            await callApi("PUT", "/account/close-doses", { confirm });
            reload();
          });
        }}
      />
      <p className="text-sm text-sub">{t("confirmHelp")}</p>
      <ErrorMessage code={error} />
    </>
  );
}
