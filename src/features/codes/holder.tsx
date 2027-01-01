import { useTranslations } from "next-intl";
import { useState } from "react";
import type { CodeRecord } from "../../contract/code.ts";
import { useSession } from "../account/session-gate.tsx";
import { callApi, useAction } from "../api.ts";
import { Button, ErrorMessage, TextField } from "../ui/controls.tsx";
import { ANSWER, ANSWERS, NOTICE } from "../ui/styles.ts";

/** 手帳の持ち主として覚えるかを聞く（R-26）。答えなくても登録できる。 */
function HolderQuestion({ name, onRemembered }: { name: string; onRemembered: () => void }) {
  const t = useTranslations("Codes");
  const { reload } = useSession();
  const { pending, error, run } = useAction();
  const [dismissed, setDismissed] = useState(false);
  if (dismissed) return null;
  return (
    <section aria-label={t("holder")} className={NOTICE}>
      <p className="font-bold break-words">{t("holderQuestion", { name })}</p>
      <p className="text-sm">{t("holderHelp")}</p>
      <div className={ANSWERS}>
        <button
          className={ANSWER}
          disabled={pending}
          onClick={() =>
            void run(async () => {
              await callApi("PUT", "/account/holder", { name });
              reload();
              onRemembered();
            })
          }
          type="button"
        >
          {t("remember")}
        </button>
        <button className={ANSWER} disabled={pending} onClick={() => setDismissed(true)} type="button">
          {t("notRemember")}
        </button>
      </div>
      <ErrorMessage code={error} />
    </section>
  );
}

/**
 * 読み取った QR の患者についての知らせ。違う人の QR を、自分の手帳に登録する間違いを防ぐ。
 * @param props.onRemembered 持ち主を覚えた後に呼ばれる
 */
export function PatientNotices({
  records,
  onRemembered,
}: {
  records: readonly CodeRecord[];
  onRemembered: () => void;
}) {
  const t = useTranslations("Codes");
  const { user } = useSession();
  const patients = new Map(
    records.flatMap(({ patient }) => (patient ? [[patient.name, patient.isHolder] as const] : [])),
  );
  return [...patients].map(([name, isHolder]) => {
    if (isHolder === null) return <HolderQuestion key={name} name={name} onRemembered={onRemembered} />;
    return isHolder ? null : (
      <p className={`${NOTICE} font-bold break-words`} key={name} role="alert">
        {t("otherPerson", { name, holder: user.holder.name ?? "" })}
      </p>
    );
  });
}

/** 手帳の持ち主の氏名を変えるか、忘れる欄。 */
export function HolderSettings() {
  const t = useTranslations("Codes");
  const { user, reload } = useSession();
  const { pending, error, run } = useAction();
  const [name, setName] = useState(user.holder.name ?? "");
  const [saved, setSaved] = useState(false);
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await callApi("PUT", "/account/holder", { name: name.trim() || null });
          setSaved(true);
          reload();
        });
      }}
    >
      <TextField
        autoComplete="off"
        label={t("holderName")}
        maxLength={100}
        onChange={(event) => {
          setName(event.target.value);
          setSaved(false);
        }}
        value={name}
      />
      <p className="text-sm text-sub">{t("holderSettingHelp")}</p>
      <ErrorMessage code={error} />
      <Button disabled={pending} type="submit">
        {t("holderSave")}
      </Button>
      {saved && <p role="status">{t("holderSaved")}</p>}
    </form>
  );
}
