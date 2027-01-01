"use client";

import { useTranslations } from "next-intl";
import { useState, type FormEvent } from "react";
import { AI_SERVICES, AI_TIMEOUT_SECONDS, type AiModels, type AiService, type AiSettings } from "../../contract/ai.ts";
import { callApi, useAction } from "../api.ts";
import {
  Button,
  CheckField,
  ChoiceField,
  ErrorMessage,
  PasswordField,
  SuggestField,
  TextField,
} from "../ui/controls.tsx";
import { NOTICE } from "../ui/styles.ts";
import { listModels } from "./relay.ts";

/** サービスを選んだときに入れておく接続先。Ollama の場所は、家ごとに違うので決められない。 */
const INITIAL_URLS: Readonly<Record<AiService, string>> = { openai: "https://api.openai.com/v1", ollama: "" };

/** 暗号化されない通信についての注意。`http://` は使えるが、途中で読まれるおそれを必ず伝える（ADR-0011）。 */
function PlainHttpNotice({ url, access }: { url: string; access: AiSettings["access"] }) {
  const t = useTranslations("Ai");
  if (!/^\s*http:\/\//i.test(url)) return null;
  // HTTPS の画面からは、自分の端末のほかの http:// を、ブラウザが止める。
  const isBlocked =
    access === "browser" && location.protocol === "https:" && !/^\s*http:\/\/(localhost|127\.|\[::1\])/i.test(url);
  return (
    <div className={NOTICE} role="note">
      <p>{t("plainHttp")}</p>
      {isBlocked && <p>{t("mixedContent")}</p>}
    </div>
  );
}

/**
 * AI の接続先を決めるフォーム。
 * @param props.onSaved 保存したときに呼ばれる
 */
export function ConnectionForm({ settings, onSaved }: { settings: AiSettings; onSaved: () => void }) {
  const t = useTranslations("Ai");
  const { connection, access } = settings;
  const { pending, error, run } = useAction();
  const [service, setService] = useState<AiService>(connection?.service ?? "openai");
  const [baseUrl, setBaseUrl] = useState(connection?.baseUrl ?? INITIAL_URLS.openai);
  const [usesKey, setUsesKey] = useState(connection?.hasApiKey ?? false);
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState(connection?.model ?? "");
  const [organization, setOrganization] = useState(connection?.organization ?? "");
  const [project, setProject] = useState(connection?.project ?? "");
  const [timeoutSeconds, setTimeoutSeconds] = useState(
    String(connection?.timeoutSeconds ?? AI_TIMEOUT_SECONDS.initial),
  );
  const [found, setFound] = useState<AiModels>();

  const needsKey = service === "openai" || usesKey;
  // 接続先を変えたら、保存したキーは使えない（S-28）。末尾の「/」の違いは、保存するとなくなる。
  const isSameTarget = connection?.service === service && connection.baseUrl === baseUrl.trim().replace(/\/+$/, "");
  const canKeepKey = isSameTarget && connection.hasApiKey;

  function choose(next: AiService) {
    setService(next);
    setBaseUrl(connection?.service === next ? connection.baseUrl : INITIAL_URLS[next]);
    setModel(connection?.service === next ? connection.model : "");
    setApiKey("");
    setFound(undefined);
  }

  /** モデルのほかの入力。キーを入れなければ、登録済みのものを使わせる。 */
  const input = () => ({
    service,
    baseUrl,
    organization: organization.trim() || null,
    project: project.trim() || null,
    timeoutSeconds: Number(timeoutSeconds),
    ...(needsKey ? apiKey && { apiKey } : { apiKey: null }),
  });

  function save(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      await callApi("PUT", "/account/ai/connection", { ...input(), model });
      setApiKey("");
      onSaved();
    });
  }

  return (
    <form className="flex flex-col gap-4" onSubmit={save}>
      <ChoiceField
        label={t("service")}
        onChange={choose}
        options={AI_SERVICES.map((value) => ({ value, label: t(`services.${value}`) }))}
        value={service}
      />
      <TextField
        autoCapitalize="none"
        autoComplete="off"
        inputMode="url"
        label={t("baseUrl")}
        maxLength={500}
        onChange={(event) => setBaseUrl(event.target.value)}
        placeholder={service === "ollama" ? "http://192.168.1.20:11434" : undefined}
        required
        spellCheck={false}
        value={baseUrl}
      />
      <PlainHttpNotice access={access} url={baseUrl} />
      {service === "ollama" && (
        <CheckField checked={usesKey} label={t("usesKey")} onChange={(event) => setUsesKey(event.target.checked)} />
      )}
      {needsKey && (
        <PasswordField
          autoComplete="off"
          label={t("apiKey")}
          maxLength={500}
          onChange={(event) => setApiKey(event.target.value)}
          placeholder={canKeepKey ? t("keySaved") : undefined}
          required={!canKeepKey}
          value={apiKey}
        />
      )}
      <SuggestField
        autoCapitalize="none"
        autoComplete="off"
        label={t("model")}
        options={found?.models ?? []}
        maxLength={200}
        onChange={(event) => setModel(event.target.value)}
        required
        spellCheck={false}
        value={model}
      />
      <Button
        disabled={pending || baseUrl.trim() === ""}
        onClick={() => run(async () => setFound(await listModels(input())))}
      >
        {t("findModels")}
      </Button>
      {found && (
        <p role="status">
          {found.failure ? t(`failures.${found.failure}`) : t("found", { count: found.models.length })}
        </p>
      )}
      {service === "openai" && (
        <>
          <TextField
            autoComplete="off"
            label={t("organization")}
            maxLength={500}
            onChange={(event) => setOrganization(event.target.value)}
            value={organization}
          />
          <TextField
            autoComplete="off"
            label={t("project")}
            maxLength={500}
            onChange={(event) => setProject(event.target.value)}
            value={project}
          />
        </>
      )}
      <TextField
        label={t("timeout")}
        max={AI_TIMEOUT_SECONDS.max}
        min={AI_TIMEOUT_SECONDS.min}
        onChange={(event) => setTimeoutSeconds(event.target.value)}
        required
        type="number"
        value={timeoutSeconds}
      />
      <ErrorMessage code={error} />
      <Button disabled={pending} primary type="submit">
        {t("save")}
      </Button>
    </form>
  );
}
