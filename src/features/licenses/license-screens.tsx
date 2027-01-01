"use client";

import { useTranslations } from "next-intl";
import { LICENSE_KINDS, licenseListSchema, licenseSchema } from "../../contract/license.ts";
import { accountParent } from "../account/account-groups.ts";
import { useSession } from "../account/session-gate.tsx";
import { useResource } from "../api.ts";
import { LoadingState } from "../ui/controls.tsx";
import { Menu } from "../ui/menu.tsx";
import { PageHeader } from "../ui/page-header.tsx";
import { TEXT_LINK } from "../ui/styles.ts";

/** ライセンスの一覧。このアプリを先頭に置き、残りは種類ごとに分ける（R-55）。 */
export function LicenseScreen() {
  const t = useTranslations("Licenses");
  const { accountLayout } = useSession().user.display;
  const { data, error, reload } = useResource("/licenses", licenseListSchema);
  return (
    <>
      <PageHeader backTo={accountParent(accountLayout, "system")} title={t("title")} />
      <p>{t("help")}</p>
      {!data && <LoadingState error={error} reload={reload} />}
      {LICENSE_KINDS.map((kind) => {
        const items = data?.licenses.filter((item) => item.kind === kind) ?? [];
        return (
          items.length > 0 && (
            <section aria-label={t(`kinds.${kind}`)} className="flex flex-col gap-2" key={kind}>
              <h2 className="heading text-xl">{t(`kinds.${kind}`)}</h2>
              <Menu
                links={items.map(({ id, name, version, license }) => ({
                  href: `/account/licenses/${id}`,
                  label: name,
                  detail: [version, license ?? t("undeclared")].filter(Boolean).join(" ・ "),
                }))}
              />
            </section>
          )
        );
      })}
    </>
  );
}

/** ライセンスの文を 1 件読む画面。文は元の言語のまま見せる。 */
export function LicenseTextScreen({ id }: { id: string }) {
  const t = useTranslations("Licenses");
  const { data, error, reload } = useResource(`/licenses/${id}`, licenseSchema);
  return (
    <>
      <PageHeader backTo="/account/licenses" title={data?.name ?? t("title")} />
      {!data && <LoadingState error={error} reload={reload} />}
      {data && (
        <>
          <p className="break-words">{[data.version, data.license ?? t("undeclared")].filter(Boolean).join(" ・ ")}</p>
          {data.url && (
            <a className={TEXT_LINK} href={data.url} rel="noreferrer" target="_blank">
              {t("source")}
            </a>
          )}
          {data.isStandardText && <p>{t("standardText")}</p>}
          {data.texts.length === 0 && <p>{t("noText")}</p>}
          {data.texts.map(({ title, body }) => (
            <section aria-label={title} className="flex flex-col gap-2 border-t border-line pt-4" key={title}>
              <h2 className="font-bold break-words">{title}</h2>
              <p className="text-sm break-words whitespace-pre-wrap">{body}</p>
            </section>
          ))}
        </>
      )}
    </>
  );
}
