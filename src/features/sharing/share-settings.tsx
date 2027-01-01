"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";
import { shareListSchema, type Share } from "../../contract/share.ts";
import { SHARE_ITEMS, type ShareChoice } from "../../domain/sharing.ts";
import { accountParent } from "../account/account-groups.ts";
import { useSession } from "../account/session-gate.tsx";
import { useResource } from "../api.ts";
import { Button, LoadingState } from "../ui/controls.tsx";
import { useDayFormat } from "../ui/dates.ts";
import { Dialog } from "../ui/dialog.tsx";
import { Icon } from "../ui/icons.tsx";
import { PageHeader } from "../ui/page-header.tsx";
import { PANEL } from "../ui/styles.ts";
import { ShareForm } from "./share-form.tsx";

/** 共有 1 件の、相手と内容。開かなくても、誰に何を見せているかが分かるようにする。 */
function ShareItem({ share, onEdit }: { share: Share; onEdit: () => void }) {
  const t = useTranslations("Sharing");
  const format = useFormatter();
  const day = useDayFormat();
  const { loginName, whole, fromDay, toDay, expiresOn, expired, permissions, deletable, mail } = share;
  const count = share.prescriptionIds.length + share.conditionIds.length + share.institutionIds.length;
  const days = [
    fromDay && t("fromSummary", { date: day.full(fromDay) }),
    toDay && t("toSummary", { date: day.full(toDay) }),
  ].filter((text) => text !== null);
  /** 許可した項目の名前を、1 つの文につなげる。 */
  const namesOf = (isIncluded: (level: ShareChoice) => boolean) =>
    format.list(
      SHARE_ITEMS.filter((item) => isIncluded(permissions[item])).map((item) => t(`itemNames.${item}`)),
      { type: "conjunction" },
    );
  const edited = namesOf((level) => level === "edit");
  return (
    <li className={PANEL}>
      <div className="flex items-start justify-between gap-3">
        <h2 className="min-w-0 text-lg font-bold break-words">{loginName}</h2>
        {expired && (
          <span className="shrink-0 rounded-field bg-notice px-2 text-sm font-bold text-on-notice">{t("expired")}</span>
        )}
      </div>
      <div className="flex flex-col gap-1">
        <p>{whole ? t("wholeSummary") : t("selectedSummary", { count })}</p>
        {days.length > 0 && <p>{t("rangeSummary", { range: days.join(" ") })}</p>}
        <p>{t("itemsSummary", { items: namesOf((level) => level !== "none") })}</p>
        {edited && <p>{t("editedSummary", { items: edited })}</p>}
        {deletable && <p>{t("deletableSummary")}</p>}
        {mail !== "none" && <p>{t("mailSummary", { choice: t(`mails.${mail}`) })}</p>}
        <p>{expiresOn ? t("until", { date: day.full(expiresOn) }) : t("unlimited")}</p>
      </div>
      <Button aria-label={t("editNamed", { name: loginName })} onClick={onEdit}>
        {t("edit")}
      </Button>
    </li>
  );
}

/** 自分の記録を、誰に見せるかを決める画面。 */
export function ShareSettings() {
  const t = useTranslations("Sharing");
  const { accountLayout } = useSession().user.display;
  const { data, error, reload } = useResource("/shares", shareListSchema);
  /** 開いているフォーム。`new` は新しい共有、`undefined` は開いていないことを表す。 */
  const [editing, setEditing] = useState<Share | "new">();
  return (
    <>
      <PageHeader backTo={accountParent(accountLayout, "sharing")} title={t("given")} />
      <p>{t("givenHelp")}</p>
      {data && (
        <Button onClick={() => setEditing("new")}>
          <Icon name="add" />
          {t("add")}
        </Button>
      )}
      {(!data || error) && <LoadingState error={error} reload={reload} />}
      {data?.shares.length === 0 && <p>{t("givenEmpty")}</p>}
      <ul className="flex flex-col gap-3">
        {data?.shares.map((share) => (
          <ShareItem key={share.id} onEdit={() => setEditing(share)} share={share} />
        ))}
      </ul>
      {data && editing && (
        <Dialog
          onClose={() => setEditing(undefined)}
          title={editing === "new" ? t("add") : t("editNamed", { name: editing.loginName })}
        >
          <ShareForm
            choices={data.choices}
            onDone={async () => {
              // 一覧が新しくなってから閉じる。先に閉じると、直す前の内容で開き直せてしまう。
              await reload();
              setEditing(undefined);
            }}
            {...(editing !== "new" && { share: editing })}
          />
        </Dialog>
      )}
    </>
  );
}
