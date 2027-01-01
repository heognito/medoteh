import Link from "next/link";
import { useTranslations } from "next-intl";
import type { CodeProgress } from "../../contract/code.ts";
import { Button } from "../ui/controls.tsx";
import { NOTICE, TEXT_LINK } from "../ui/styles.ts";

/** 分かれた QR を、どこまで読んだかを見せる（R-23）。カメラの映像と一緒に見えるよう、短くする。 */
export function CodeProgressStatus({ progress }: { progress: readonly CodeProgress[] }) {
  const t = useTranslations("Codes");
  return (
    <div className={NOTICE} role="status">
      {progress.map(({ total, read }, index) => {
        const missing = Array.from({ length: total }, (_, number) => number + 1).filter((one) => !read.includes(one));
        return (
          // 規格の分割、QR の連結の順で、入れ替わらない。
          <div key={index}>
            <p className="font-bold">{t("progress", { total, read: read.length })}</p>
            <p>{t("missing", { numbers: missing.join("、") })}</p>
          </div>
        );
      })}
    </div>
  );
}

/** 分かれた QR の続きの読み方と、揃わないときの進み方。 */
export function CodeProgressHelp({ onReset }: { onReset: () => void }) {
  const t = useTranslations("Codes");
  return (
    <>
      <p>{t("progressHelp")}</p>
      <Button onClick={onReset}>{t("startOver")}</Button>
      <Link className={TEXT_LINK} href="/prescriptions/new">
        {t("enterByHand")}
      </Link>
    </>
  );
}
