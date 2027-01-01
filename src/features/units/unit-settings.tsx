"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { unitListSchema, type Unit } from "../../contract/unit.ts";
import { accountParent } from "../account/account-groups.ts";
import { useSession } from "../account/session-gate.tsx";
import { useResource } from "../api.ts";
import { Button, LoadingState } from "../ui/controls.tsx";
import { Dialog } from "../ui/dialog.tsx";
import { Icon } from "../ui/icons.tsx";
import { PageHeader } from "../ui/page-header.tsx";
import { UnitForm } from "./unit-form.tsx";
import { UnitIcon } from "./unit-icon.tsx";
import { useUnitName } from "./unit-name.ts";

/** 分類を並べる順。直せる自分の単位を先に置く。 */
const GROUPS = ["own", "common", "other"] as const;

/** 一覧の 1 行。自分の単位だけに、修正のボタンを付ける。 */
function UnitItem({ unit, onEdit }: { unit: Unit; onEdit: () => void }) {
  const t = useTranslations("Units");
  const name = useUnitName()(unit);
  return (
    <li className="flex min-h-14 items-center gap-3 border-t border-line font-bold">
      <UnitIcon icon={unit.icon} />
      <span className="min-w-0 flex-1 break-words">{name}</span>
      {unit.group === "own" && (
        <button
          aria-label={t("editNamed", { name })}
          className="min-h-12 shrink-0 px-3 underline underline-offset-4"
          onClick={onEdit}
          type="button"
        >
          {t("edit")}
        </button>
      )}
    </li>
  );
}

/** 単位の設定の画面。自分の単位を先に、初めからある単位を後に並べる。 */
export function UnitSettings() {
  const t = useTranslations("Units");
  const { accountLayout } = useSession().user.display;
  const { data, error, reload } = useResource("/units", unitListSchema);
  /** 開いているフォーム。`new` は新しい単位、`undefined` は開いていないことを表す。 */
  const [editing, setEditing] = useState<Unit | "new">();
  return (
    <>
      <PageHeader backTo={accountParent(accountLayout, "medicines")} title={t("title")} />
      <p>{t("help")}</p>
      <Button onClick={() => setEditing("new")}>
        <Icon name="add" />
        {t("add")}
      </Button>
      {(!data || error) && <LoadingState error={error} reload={reload} />}
      {data &&
        GROUPS.map((group) => {
          const units = data.units.filter((unit) => unit.group === group);
          return (
            units.length > 0 && (
              <section className="flex flex-col gap-2" key={group}>
                <h2 className="text-lg font-bold">{t(`groups.${group}`)}</h2>
                <ul>
                  {units.map((unit) => (
                    <UnitItem key={unit.id} onEdit={() => setEditing(unit)} unit={unit} />
                  ))}
                </ul>
              </section>
            )
          );
        })}
      {editing && (
        <Dialog onClose={() => setEditing(undefined)} title={t(editing === "new" ? "add" : "editTitle")}>
          <UnitForm
            onDone={async () => {
              // 一覧が新しくなってから閉じる。先に閉じると、直す前の内容で開き直せてしまう。
              await reload();
              setEditing(undefined);
            }}
            unit={editing === "new" ? undefined : editing}
          />
        </Dialog>
      )}
    </>
  );
}
