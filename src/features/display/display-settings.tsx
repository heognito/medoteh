"use client";

import { usePathname, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { ACCOUNT_LAYOUTS, APPEARANCES, THEMES, type Display } from "../../domain/display.ts";
import { useSession } from "../account/session-gate.tsx";
import { callApi, useAction } from "../api.ts";
import { ChoiceField, ErrorMessage } from "../ui/controls.tsx";

/** テーマの色の見本。色だけの飾りなので、読み上げからは外す。 */
function ThemeSample({ theme }: Pick<Display, "theme">) {
  return (
    <span aria-hidden className="flex w-full overflow-hidden rounded-tile border border-line" data-theme={theme}>
      {["bg-ground", "bg-morning", "bg-evening", "bg-extra", "bg-primary"].map((color) => (
        <span className={`h-8 flex-1 ${color}`} key={color} />
      ))}
    </span>
  );
}

/** 画面のテーマ、明るさ、設定の見せ方を選ぶ部品。選ぶとすぐに変わり、アカウントに保存する。 */
export function DisplaySettings() {
  const t = useTranslations("Display");
  const {
    user: { display },
    reload,
  } = useSession();
  const { pending, error, run } = useAction();
  const router = useRouter();
  const pathname = usePathname();
  const save = (changes: Partial<Display>) =>
    run(async () => {
      await callApi("PUT", "/account/display", { ...display, ...changes });
      // 新しい値が届くまで、欄を押せないままにする。先に次を選べると、古い値で上書きしてしまう。
      await reload();
      // 1 つの画面から階層に変えると、今の画面は分類の一覧になる。操作していた欄を見失わせない。
      // 移った先の欄は新しく作られ、すぐに押せるので、値が届いてから移る。
      if (changes.accountLayout === "grouped" && pathname === "/account") router.push("/account/display");
    });
  return (
    <>
      <ChoiceField
        disabled={pending}
        label={t("theme")}
        onChange={(theme) => save({ theme })}
        options={THEMES.map((theme) => ({
          value: theme,
          label: t(`themes.${theme}`),
          sample: <ThemeSample theme={theme} />,
        }))}
        value={display.theme}
      />
      <ChoiceField
        disabled={pending}
        label={t("appearance")}
        onChange={(appearance) => save({ appearance })}
        options={APPEARANCES.map((value) => ({ value, label: t(`appearances.${value}`) }))}
        value={display.appearance}
      />
      <ChoiceField
        disabled={pending}
        label={t("accountLayout")}
        onChange={(accountLayout) => save({ accountLayout })}
        options={ACCOUNT_LAYOUTS.map((value) => ({ value, label: t(`accountLayouts.${value}`) }))}
        value={display.accountLayout}
      />
      <ErrorMessage code={error} />
    </>
  );
}
