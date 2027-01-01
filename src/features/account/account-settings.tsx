"use client";

import Link from "next/link";
import { notFound } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";
import { callApi, useAction } from "../api.ts";
import { HolderSettings } from "../codes/holder.tsx";
import { DisplaySettings } from "../display/display-settings.tsx";
import { LocaleSettings } from "../locale/locale-settings.tsx";
import { NotificationSettings } from "../notifications/notification-settings.tsx";
import { StockSettings } from "../stock/stock-settings.tsx";
import { CloseDosesSettings } from "../time-zone/close-doses-settings.tsx";
import { TimeZoneSettings } from "../time-zone/time-zone-settings.tsx";
import { Button, CheckField, DangerButton, ErrorMessage, PasswordField } from "../ui/controls.tsx";
import { Menu, type MenuLink } from "../ui/menu.tsx";
import { PageHeader } from "../ui/page-header.tsx";
import { TEXT_LINK } from "../ui/styles.ts";
import { DeviceList, HistoryList } from "./account-activity.tsx";
import {
  ACCOUNT_GROUPS,
  ACCOUNT_ITEMS,
  accountParent,
  ITEM_TITLES,
  type AccountGroup,
  type AccountItem,
} from "./account-groups.ts";
import { RecoveryCodeButton } from "./issued-codes.tsx";
import { ApiForm, NewPasswordField } from "./login-forms.tsx";
import { PasskeySettings } from "./passkey-settings.tsx";
import { useSession } from "./session-gate.tsx";
import { TotpSettings } from "./totp-settings.tsx";

/**
 * 見出しの付いた 1 区切り。
 * @param props.page 分類だけの画面に置くか。見出しの段を、画面の見出しの 1 つ下にする
 */
function Section({ title, page, children }: { title: string; page: boolean; children: ReactNode }) {
  const Heading = page ? "h2" : "h3";
  return (
    <section aria-label={title} className="flex flex-col gap-4">
      <Heading className="text-lg font-bold">{title}</Heading>
      {children}
    </section>
  );
}

/** 分類の中に置く、ほかの設定の画面へのリンク。分類だけの画面では {@link Menu} にする。 */
function SettingLinks({ links, page }: { links: readonly MenuLink[]; page: boolean }) {
  if (page) return <Menu links={links} />;
  return links.map(({ href, label }) => (
    <Link className={TEXT_LINK} href={href} key={href}>
      {label}
    </Link>
  ));
}

/** 自分のアカウントを削除する部品。誤って押さないよう、確認の欄に印を付けるまで押せない（R-47）。 */
function AccountDeletion() {
  const t = useTranslations("Account");
  const { reload } = useSession();
  const { pending, error, run } = useAction();
  const [confirmed, setConfirmed] = useState(false);
  return (
    <>
      <p>{t("deleteHelp")}</p>
      <CheckField
        checked={confirmed}
        label={t("deleteConfirm")}
        onChange={(event) => setConfirmed(event.target.checked)}
      />
      <ErrorMessage code={error} />
      <DangerButton
        disabled={pending || !confirmed}
        onClick={() =>
          run(async () => {
            await callApi("DELETE", "/account");
            reload();
          })
        }
      >
        {t("delete")}
      </DangerButton>
    </>
  );
}

/** 自分のパスワードを変える部品。 */
function PasswordChange() {
  const t = useTranslations("Account");
  const { user, reload } = useSession();
  const [changed, setChanged] = useState(false);
  return (
    <>
      <ApiForm
        onDone={() => {
          setChanged(true);
          reload();
        }}
        request={["PUT", "/account/password"]}
        submitLabel={t("changePassword")}
      >
        <PasswordField autoComplete="current-password" label={t("currentPassword")} name="currentPassword" required />
        <NewPasswordField label={t("newPassword")} name="newPassword" />
      </ApiForm>
      {changed && (
        <div role="status">
          <p>{t("passwordChanged")}</p>
          {/* 盗まれたパスワードでパスキーを足されていたら、パスワードを変えただけでは追い出せない。 */}
          {user.passkeyDomains.length > 0 && <p>{t("passkeysKept")}</p>}
        </div>
      )}
    </>
  );
}

/** 復旧コードを作り直す部品（S-15）。 */
function RecoveryRenewal() {
  const t = useTranslations("Account");
  return (
    <>
      <p>{t("recoveryRenewHelp")}</p>
      <RecoveryCodeButton label={t("recoveryRenew")} />
    </>
  );
}

/** ログイン中の名前と、ログアウトするボタン。どちらの見せ方でも、設定の最初の画面の上に置く。 */
function CurrentAccount() {
  const t = useTranslations("Account");
  const { user, reload } = useSession();
  const { pending, error, run } = useAction();
  return (
    <>
      <div className="flex items-center justify-between gap-3">
        <p className="min-w-0 text-lg font-bold break-words">{user.loginName}</p>
        <div className="shrink-0">
          <Button
            disabled={pending}
            onClick={() =>
              run(async () => {
                await callApi("DELETE", "/session");
                reload();
              })
            }
          >
            {t("logout")}
          </Button>
        </div>
      </div>
      <ErrorMessage code={error} />
    </>
  );
}

/** 「アカウント」の分類の項目ごとの、中身。 */
const ITEM_CONTENTS = {
  password: PasswordChange,
  totp: TotpSettings,
  passkeys: PasskeySettings,
  recovery: RecoveryRenewal,
  devices: DeviceList,
  history: HistoryList,
  delete: AccountDeletion,
} as const satisfies Record<AccountItem, unknown>;

/** この利用者が使える項目。復旧コードは、管理者が求めているときだけ使う。 */
function useItems(): readonly AccountItem[] {
  const { recoveryCodeRequired } = useSession().user;
  return ACCOUNT_ITEMS.filter((item) => item !== "recovery" || recoveryCodeRequired);
}

/** この利用者が使える分類。 */
function useGroups(): readonly AccountGroup[] {
  const { isAdmin } = useSession().user;
  return ACCOUNT_GROUPS.filter((group) => group !== "server" || isAdmin);
}

/**
 * 分類 1 つの中身。どちらの見せ方でも、同じ設定を同じ順に出す（ADR-0020）。
 * @param props.page 分類だけの画面に置くか
 */
function GroupContent({ group, page }: { group: AccountGroup; page: boolean }) {
  const t = useTranslations();
  const { version } = useSession();
  const items = useItems();
  switch (group) {
    case "display":
      return (
        <>
          <DisplaySettings />
          <LocaleSettings />
        </>
      );
    case "time":
      return (
        <>
          <TimeZoneSettings />
          <CloseDosesSettings />
          <SettingLinks links={[{ href: "/account/timings", label: t("Timings.title") }]} page={page} />
        </>
      );
    case "stock":
      return <StockSettings />;
    case "notifications":
      return (
        <NotificationSettings
          serverLink={
            <SettingLinks links={[{ href: "/account/smtp", label: t("Notifications.server") }]} page={page} />
          }
        />
      );
    case "sharing":
      return (
        <SettingLinks
          links={[
            { href: "/account/shares", label: t("Sharing.given") },
            { href: "/account/handbooks", label: t("Sharing.received") },
          ]}
          page={page}
        />
      );
    case "medicines":
      return (
        <>
          <SettingLinks
            links={[
              { href: "/account/units", label: t("Units.title") },
              { href: "/account/dosages", label: t("Dosage.presets") },
            ]}
            page={page}
          />
          <Section page={page} title={t("Codes.holder")}>
            <HolderSettings />
          </Section>
        </>
      );
    case "experimental":
      return <SettingLinks links={[{ href: "/account/ai", label: t("Ai.enabled") }]} page={page} />;
    case "account":
      if (page) {
        return (
          <Menu
            links={items.map((item) => ({
              href: `/account/account/${item}`,
              label: t(`Account.${ITEM_TITLES[item]}`),
            }))}
          />
        );
      }
      return items.map((item) => {
        const Content = ITEM_CONTENTS[item];
        return (
          <Section key={item} page={false} title={t(`Account.${ITEM_TITLES[item]}`)}>
            <Content />
          </Section>
        );
      });
    case "server":
      return <SettingLinks links={[{ href: "/users", label: t("App.users") }]} page={page} />;
    case "system":
      return (
        <>
          <p className="font-bold">{t("App.version", { version: version ?? "" })}</p>
          <SettingLinks links={[{ href: "/account/licenses", label: t("Licenses.title") }]} page={page} />
        </>
      );
  }
}

/** 設定の最初の画面。選んだ見せ方で、分類の一覧か、すべての設定を出す（R-53c）。 */
export function AccountSettings() {
  const t = useTranslations();
  const { accountLayout } = useSession().user.display;
  const groups = useGroups();
  return (
    <>
      <PageHeader title={t("App.account")} />
      <CurrentAccount />
      {accountLayout === "grouped" ? (
        <Menu links={groups.map((group) => ({ href: `/account/${group}`, label: t(`Account.groups.${group}`) }))} />
      ) : (
        groups.map((group) => (
          <div className="flex flex-col gap-6 border-t border-line pt-6" key={group}>
            <h2 className="heading text-2xl">{t(`Account.groups.${group}`)}</h2>
            <GroupContent group={group} page={false} />
          </div>
        ))
      )}
    </>
  );
}

/** 分類 1 つの画面。この利用者が使えない分類なら、ないものとして扱う。 */
export function AccountGroupScreen({ group }: { group: AccountGroup }) {
  const t = useTranslations("Account.groups");
  if (!useGroups().includes(group)) notFound();
  return (
    <>
      <PageHeader backTo="/account" title={t(group)} />
      {/* 欄は、並べる枠の余りまで広がる。画面の枠に直接置くと、縦に伸びてしまう。 */}
      <div className="flex flex-col gap-6">
        <GroupContent group={group} page />
      </div>
    </>
  );
}

/** 「アカウント」の分類の、項目 1 つの画面。この利用者が使えない項目なら、ないものとして扱う。 */
export function AccountItemScreen({ item }: { item: AccountItem }) {
  const t = useTranslations("Account");
  const { accountLayout } = useSession().user.display;
  if (!useItems().includes(item)) notFound();
  const Content = ITEM_CONTENTS[item];
  return (
    <>
      <PageHeader backTo={accountParent(accountLayout, "account")} title={t(ITEM_TITLES[item])} />
      <Content />
    </>
  );
}
