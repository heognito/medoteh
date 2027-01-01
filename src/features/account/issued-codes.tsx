"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { issuedCodesSchema } from "../../contract/account.ts";
import { callApi, useAction } from "../api.ts";
import { Button, ErrorMessage } from "../ui/controls.tsx";
import { NOTICE } from "../ui/styles.ts";

/**
 * 1 回だけ表示するコードの一覧。閉じる前に、保存したことを確かめる。
 * @param props.codes 表示するコード
 * @param props.onSaved 「保存しました」を押したときに呼ばれる
 */
export function IssuedCodes({ codes, onSaved }: { codes: readonly string[]; onSaved: () => void }) {
  const t = useTranslations("Account");
  return (
    <section className={NOTICE}>
      <p>{t("codesOnce")}</p>
      <ul className="grid grid-cols-1 gap-2 font-mono text-lg sm:grid-cols-2">
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
      <Button onClick={onSaved} primary>
        {t("codesSaved")}
      </Button>
    </section>
  );
}

/**
 * 復旧コードを作り、その場で 1 回だけ表示するボタン。
 * @param props.label ボタンの名前
 * @param props.onSaved 利用者が保存したと答えたときに呼ばれる
 */
export function RecoveryCodeButton({ label, onSaved }: { label: string; onSaved?: () => void }) {
  const { pending, error, run } = useAction();
  const [codes, setCodes] = useState<readonly string[]>();

  function finish() {
    setCodes(undefined);
    onSaved?.();
  }

  if (codes) return <IssuedCodes codes={codes} onSaved={finish} />;
  return (
    <>
      <ErrorMessage code={error} />
      <Button
        disabled={pending}
        onClick={() =>
          run(async () => setCodes(issuedCodesSchema.parse(await callApi("POST", "/account/recovery-code")).codes))
        }
        primary
      >
        {label}
      </Button>
    </>
  );
}
