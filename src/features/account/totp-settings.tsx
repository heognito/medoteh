"use client";

import { useTranslations } from "next-intl";
import { useState, type FormEvent } from "react";
import { encode } from "uqr";
import type { z } from "zod";
import { issuedCodesSchema, totpSetupSchema } from "../../contract/account.ts";
import { callApi, useAction } from "../api.ts";
import { Button, ErrorMessage, TextField } from "../ui/controls.tsx";
import { IssuedCodes } from "./issued-codes.tsx";
import { useSession } from "./session-gate.tsx";

/** 文字列を QR にする。鍵を外へ送らないよう、端末の中で作る。 */
function QrImage({ text, label }: { text: string; label: string }) {
  const { data, size } = encode(text, { border: 2, ecc: "M" });
  const path = data.flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : ""))).join("");
  return (
    <svg aria-label={label} className="size-56 self-center bg-white" role="img" viewBox={`0 0 ${size} ${size}`}>
      <path d={path} />
    </svg>
  );
}

/** 2 要素認証（TOTP）を有効にしたり、やめたりする部品（S-08）。 */
export function TotpSettings() {
  const t = useTranslations("Account");
  const { user, reload } = useSession();
  const { pending, error, run } = useAction();
  const [setup, setSetup] = useState<z.infer<typeof totpSetupSchema>>();
  const [codes, setCodes] = useState<readonly string[]>();

  function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = Object.fromEntries(new FormData(event.currentTarget));
    void run(async () => {
      setCodes(issuedCodesSchema.parse(await callApi("PUT", "/account/totp", input)).codes);
      setSetup(undefined);
      reload();
    });
  }

  if (codes) {
    return (
      <>
        <h4 className="font-bold">{t("backupCodes")}</h4>
        <p>{t("backupHelp")}</p>
        <IssuedCodes codes={codes} onSaved={() => setCodes(undefined)} />
      </>
    );
  }
  if (setup) {
    return (
      <form className="flex flex-col gap-4" onSubmit={confirm}>
        <p>{t("totpHelp")}</p>
        <QrImage label={t("totpQr")} text={setup.uri} />
        <p>
          {t("totpSecret")}: <code className="break-all">{setup.secret}</code>
        </p>
        <TextField autoComplete="one-time-code" inputMode="numeric" label={t("code")} name="code" required />
        <ErrorMessage code={error} />
        <Button disabled={pending} primary type="submit">
          {t("totpConfirm")}
        </Button>
      </form>
    );
  }
  return (
    <>
      <p>{t(user.totpEnabled ? "totpOn" : "totpOff")}</p>
      <ErrorMessage code={error} />
      {user.totpEnabled ? (
        <>
          <Button
            disabled={pending}
            onClick={() =>
              run(async () => setCodes(issuedCodesSchema.parse(await callApi("POST", "/account/backup-codes")).codes))
            }
          >
            {t("backupRenew")}
          </Button>
          <Button
            disabled={pending}
            onClick={() =>
              run(async () => {
                await callApi("DELETE", "/account/totp");
                reload();
              })
            }
          >
            {t("totpDisable")}
          </Button>
        </>
      ) : (
        <Button
          disabled={pending}
          onClick={() => run(async () => setSetup(totpSetupSchema.parse(await callApi("POST", "/account/totp"))))}
        >
          {t("totpStart")}
        </Button>
      )}
    </>
  );
}
