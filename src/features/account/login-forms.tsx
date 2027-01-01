"use client";

import { useTranslations } from "next-intl";
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { LOGIN_NAME_PATTERN, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "../../contract/account.ts";
import { ApiError, callApi, useAction } from "../api.ts";
import { AppIcon } from "../ui/app-icon.tsx";
import { Button, ErrorMessage, PasswordField, TextField } from "../ui/controls.tsx";
import { PageHeader } from "../ui/page-header.tsx";
import { logInWithPasskey, passkeyObstacle } from "./passkey.ts";

/**
 * 入力を API へ送るフォーム。入力欄の `name` を、そのまま API の項目名として使う。
 * @param props.request 送り先
 * @param props.onDone 成功したときに、入力を受け取って呼ばれる
 */
export function ApiForm({
  request: [method, path],
  submitLabel,
  onDone,
  children,
}: {
  request: readonly [method: string, path: string];
  submitLabel: string;
  onDone: (input: Record<string, FormDataEntryValue>) => void;
  children: ReactNode;
}) {
  const { pending, error, run } = useAction();

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const input = Object.fromEntries(new FormData(form));
    void run(async () => {
      await callApi(method, path, input);
      // パスワードを画面に残さない。
      form.reset();
      onDone(input);
    });
  }

  return (
    <form className="flex flex-col gap-4" onSubmit={submit}>
      {children}
      <ErrorMessage code={error} />
      <Button disabled={pending} primary type="submit">
        {submitLabel}
      </Button>
    </form>
  );
}

/**
 * 新しいパスワードの入力欄。打ち間違いを防ぐため 2 回入れてもらい、同じでなければ送らせない（S-06）。
 * 2 回目の欄には `name` を付けない。比べるのは画面だけで、API には送らないためである。
 */
export function NewPasswordField({ label, name }: { label: string; name: string }) {
  const t = useTranslations("Account");
  const password = useRef<HTMLInputElement>(null);
  const repeated = useRef<HTMLInputElement>(null);
  /** 違っている間は、2 回目の欄を誤りにする。送ろうとすると、ブラウザが欄を示して理由を出す。 */
  const compare = () =>
    repeated.current!.setCustomValidity(
      repeated.current!.value === password.current!.value ? "" : t("passwordMismatch"),
    );
  return (
    <>
      <PasswordField
        autoComplete="new-password"
        label={`${label}（${t("passwordHint")}）`}
        maxLength={PASSWORD_MAX_LENGTH}
        minLength={PASSWORD_MIN_LENGTH}
        name={name}
        onChange={compare}
        ref={password}
        required
      />
      <PasswordField
        autoComplete="new-password"
        label={t("repeat", { label })}
        maxLength={PASSWORD_MAX_LENGTH}
        onChange={compare}
        ref={repeated}
        required
      />
    </>
  );
}

/**
 * ログイン名の入力欄に共通の属性。スマホで英字のキーボードを出させる。
 * 英数字だけのキーボードを直接選ぶ値はないので、日本語の入力にならない、メールアドレス用のものを使う。
 */
export const LOGIN_NAME = {
  autoCapitalize: "none",
  autoCorrect: "off",
  inputMode: "email",
  maxLength: 50,
  spellCheck: false,
} as const;

/** ログインに使う、ログイン名の入力欄。前の版で作った名前には日本語もあるので、文字の種類は調べない。 */
function LoginNameField() {
  const t = useTranslations("Account");
  return <TextField {...LOGIN_NAME} autoComplete="username" label={t("loginName")} name="loginName" required />;
}

/** 新しく決めるログイン名の入力欄。英数字と一部の記号だけを受け付ける。 */
export function NewLoginNameField() {
  const t = useTranslations("Account");
  return (
    <div className="flex flex-col gap-1">
      <TextField
        {...LOGIN_NAME}
        autoComplete="username"
        label={t("loginName")}
        name="loginName"
        // 前後の空白は、サーバーで取り除く。
        pattern={`\\s*${LOGIN_NAME_PATTERN}\\s*`}
        required
        title={t("loginNameRule")}
      />
      <p className="text-sm text-sub">{t("loginNameRule")}</p>
    </div>
  );
}

/** パスキーだけでログインするボタン。使えないアドレスとブラウザでは出さない。 */
function PasskeyLogin({ onDone }: { onDone: () => void }) {
  const t = useTranslations("Account");
  const { pending, error, run } = useAction();
  if (passkeyObstacle() !== undefined) return null;
  return (
    <div className="flex flex-col gap-4 border-t border-line pt-6">
      <Button
        disabled={pending}
        onClick={() =>
          run(async () => {
            await logInWithPasskey();
            onDone();
          })
        }
      >
        {t("passkeyLogin")}
      </Button>
      <ErrorMessage code={error} />
    </div>
  );
}

/** ログインの画面。2 要素認証を使う人には、パスワードを確かめた後でコードの欄を出す。 */
export function LoginForm({ onDone }: { onDone: () => void }) {
  const t = useTranslations();
  const { pending, error, run } = useAction();
  const [codeNeeded, setCodeNeeded] = useState(false);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = Object.fromEntries(new FormData(event.currentTarget));
    void run(async () => {
      try {
        await callApi("POST", "/session", input);
        onDone();
      } catch (reason) {
        // パスワードは合っているので、失敗ではなく次の段階として扱う。
        if (!(reason instanceof ApiError) || reason.code !== "second_factor_required") throw reason;
        setCodeNeeded(true);
      }
    });
  }

  return (
    <>
      <PageHeader icon={<AppIcon className="mr-2.5 size-16" />} title={t("App.title")} />
      <form className="flex flex-col gap-4" onSubmit={submit}>
        <LoginNameField />
        <PasswordField autoComplete="current-password" label={t("Account.password")} name="password" required />
        {codeNeeded && (
          <>
            <p>{t("Account.codeHelp")}</p>
            <TextField
              autoCapitalize="characters"
              autoComplete="one-time-code"
              autoFocus
              label={t("Account.code")}
              name="code"
              required
            />
          </>
        )}
        <ErrorMessage code={error} />
        <Button disabled={pending} primary type="submit">
          {t("Account.login")}
        </Button>
      </form>
      <PasskeyLogin onDone={onDone} />
    </>
  );
}

/** 最初の管理者を作る画面。 */
export function SetupForm({ onDone }: { onDone: () => void }) {
  const t = useTranslations("Account");
  return (
    <>
      <PageHeader title={t("setupTitle")} />
      <p>{t("setupHelp")}</p>
      <ApiForm onDone={onDone} request={["POST", "/setup"]} submitLabel={t("setupSubmit")}>
        <TextField autoCapitalize="none" autoComplete="off" label={t("setupCode")} name="code" required />
        <NewLoginNameField />
        <NewPasswordField label={t("password")} name="password" />
      </ApiForm>
    </>
  );
}
