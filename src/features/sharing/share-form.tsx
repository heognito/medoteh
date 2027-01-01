"use client";

import { useTranslations } from "next-intl";
import { useState, type FormEvent } from "react";
import { prescriptionListSchema } from "../../contract/prescription.ts";
import type { Share, ShareInput, ShareList, ShareUpdate } from "../../contract/share.ts";
import {
  canAllowMail,
  OPTIONAL_ITEMS,
  SHARE_LEVELS,
  SHARE_MAILS,
  usableChoices,
  withContent,
  type ShareChoice,
  type ShareMail,
} from "../../domain/sharing.ts";
import { LOGIN_NAME } from "../account/login-forms.tsx";
import { callApi, useAction, useResource } from "../api.ts";
import {
  Button,
  CheckField,
  ChoiceField,
  DangerButton,
  ErrorMessage,
  LoadingState,
  SelectField,
  TextField,
} from "../ui/controls.tsx";
import { useDayFormat } from "../ui/dates.ts";
import { NOTICE, SUMMARY } from "../ui/styles.ts";

type Permissions = ShareUpdate["permissions"];

/** 初めの権限。処方の内容だけを見せる。 */
const CONTENT_ONLY: Permissions = {
  content: "view",
  conditions: "none",
  payments: "none",
  schedule: "none",
  stock: "none",
  note: "none",
};

/** 範囲に選ぶものの一覧。長くなるので、開くまで畳んでおき、選んだ数だけを見せる。 */
function TargetList({
  label,
  options,
  selected,
  onChange,
}: {
  label: string;
  options: readonly { readonly id: number; readonly label: string }[];
  selected: readonly number[];
  onChange: (ids: number[]) => void;
}) {
  const t = useTranslations("Sharing");
  if (options.length === 0) return null;
  return (
    <details className="border-t border-line">
      <summary className={`${SUMMARY} font-bold`}>{t("selectedCount", { label, count: selected.length })}</summary>
      <fieldset aria-label={label} className="flex flex-col pb-2">
        {options.map((option) => (
          <CheckField
            checked={selected.includes(option.id)}
            key={option.id}
            label={option.label}
            onChange={(event) =>
              onChange(event.target.checked ? [...selected, option.id] : selected.filter((id) => id !== option.id))
            }
          />
        ))}
      </fieldset>
    </details>
  );
}

/** 記録を範囲に選ぶ欄。 */
function RecordTargets({ selected, onChange }: { selected: readonly number[]; onChange: (ids: number[]) => void }) {
  const t = useTranslations();
  const day = useDayFormat();
  const { data, error, reload } = useResource("/prescriptions", prescriptionListSchema);
  if (!data) return <LoadingState error={error} reload={reload} />;
  const options = data.prescriptions.map(({ id, recordedOn, medications }) => ({
    id,
    label: t("Sharing.record", {
      date: recordedOn ? day.full(recordedOn) : t("Prescriptions.noDate"),
      names: medications.map(({ name }) => name).join("、"),
    }),
  }));
  return <TargetList label={t("Sharing.records")} onChange={onChange} options={options} selected={selected} />;
}

/**
 * 共有を足すか、直すフォーム（R-42 から R-44）。
 * @param props.share 直す共有。省略すると新しく足す
 * @param props.choices 範囲に選べる病気・症状と医療機関
 * @param props.onDone 保存したか、共有をやめた後に呼ばれる。終わるまで、フォームを押せないままにする
 */
export function ShareForm({
  share,
  choices,
  onDone,
}: {
  share?: Share;
  choices: ShareList["choices"];
  onDone: () => Promise<void>;
}) {
  const t = useTranslations("Sharing");
  const { pending, error, run } = useAction();
  const [loginName, setLoginName] = useState("");
  const [range, setRange] = useState<"whole" | "selected">(share && !share.whole ? "selected" : "whole");
  const [targets, setTargets] = useState({
    prescriptionIds: share?.prescriptionIds ?? [],
    conditionIds: share?.conditionIds ?? [],
    institutionIds: share?.institutionIds ?? [],
  });
  const [days, setDays] = useState({
    fromDay: share?.fromDay ?? "",
    toDay: share?.toDay ?? "",
    expiresOn: share?.expiresOn ?? "",
  });
  const [permissions, setPermissions] = useState(share?.permissions ?? CONTENT_ONLY);
  const [deletable, setDeletable] = useState(share?.deletable ?? false);
  const [mail, setMail] = useState<ShareMail>(share?.mail ?? "none");
  const [empty, setEmpty] = useState(false);

  const whole = range === "whole";
  const editable = permissions.content === "edit";
  const mailable = canAllowMail(permissions);
  // 記録を足せる条件は src/server/services/access.ts と合わせる。
  const addable = editable && whole && !days.fromDay && !days.toDay;
  const toOptions = <Level extends ShareChoice>(levels: readonly Level[]) =>
    levels.map((value) => ({ value, label: t(`levels.${value satisfies ShareChoice as ShareChoice}`) }));
  const change = (changes: Partial<typeof targets>) => {
    setTargets({ ...targets, ...changes });
    setEmpty(false);
  };
  const dayField = (name: keyof typeof days, label: string, limits: { min?: string; max?: string } = {}) => (
    <TextField
      {...limits}
      label={label}
      onChange={(event) => setDays({ ...days, [name]: event.target.value })}
      type="date"
      value={days[name]}
    />
  );

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!whole && Object.values(targets).every((ids) => ids.length === 0)) {
      setEmpty(true);
      return;
    }
    const input: ShareUpdate = {
      whole,
      ...(whole ? { prescriptionIds: [], conditionIds: [], institutionIds: [] } : targets),
      fromDay: days.fromDay || null,
      toDay: days.toDay || null,
      expiresOn: days.expiresOn || null,
      permissions,
      deletable,
      // 予定を見せるのをやめたら、知らせも許さない。
      mail: mailable ? mail : "none",
    };
    void run(async () => {
      if (share) await callApi("PUT", `/shares/${share.id}`, input);
      else await callApi("POST", "/shares", { ...input, loginName } satisfies ShareInput);
      await onDone();
    });
  }

  return (
    <form className="flex flex-col gap-4" onSubmit={submit}>
      {!share && (
        <div className="flex flex-col gap-1">
          <TextField
            {...LOGIN_NAME}
            autoComplete="off"
            label={t("loginName")}
            onChange={(event) => setLoginName(event.target.value)}
            required
            value={loginName}
          />
          <p className="text-sm text-sub">{t("loginNameHelp")}</p>
        </div>
      )}
      <ChoiceField
        label={t("range")}
        onChange={(value) => {
          setRange(value);
          setEmpty(false);
        }}
        options={(["whole", "selected"] as const).map((value) => ({ value, label: t(`ranges.${value}`) }))}
        value={range}
      />
      {!whole && (
        <div>
          <p className="pb-2 text-sm text-sub">{t("rangeHelp")}</p>
          <TargetList
            label={t("conditions")}
            onChange={(conditionIds) => change({ conditionIds })}
            options={choices.conditions.map(({ id, name }) => ({ id, label: name }))}
            selected={targets.conditionIds}
          />
          <TargetList
            label={t("institutions")}
            onChange={(institutionIds) => change({ institutionIds })}
            options={choices.institutions.map(({ id, name }) => ({ id, label: name }))}
            selected={targets.institutionIds}
          />
          <RecordTargets
            onChange={(prescriptionIds) => change({ prescriptionIds })}
            selected={targets.prescriptionIds}
          />
        </div>
      )}
      <fieldset className="flex min-w-0 flex-col gap-1">
        <legend className="mb-1 text-sm font-bold">{t("days")}</legend>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] gap-3">
          {dayField("fromDay", t("fromDay"), days.toDay ? { max: days.toDay } : {})}
          {dayField("toDay", t("toDay"), days.fromDay ? { min: days.fromDay } : {})}
        </div>
        <p className="text-sm text-sub">{t("daysHelp")}</p>
      </fieldset>
      <section className="flex flex-col gap-3">
        <h3 className="font-bold">{t("items")}</h3>
        <div className="flex flex-col gap-1">
          <ChoiceField
            label={t("itemNames.content")}
            onChange={(content) => setPermissions(withContent(permissions, content))}
            options={toOptions(SHARE_LEVELS)}
            value={permissions.content}
          />
          <p className="text-sm text-sub">{t("itemsHelp")}</p>
          {editable && <p className="text-sm text-sub">{t(addable ? "addHelp" : "noAddHelp")}</p>}
        </div>
        {OPTIONAL_ITEMS.map((item) => (
          <div className="flex flex-col gap-1" key={item}>
            <ChoiceField
              label={t(`itemNames.${item}`)}
              onChange={(level) => setPermissions({ ...permissions, [item]: level })}
              options={toOptions(usableChoices(permissions.content, item))}
              value={permissions[item]}
            />
            {item === "schedule" && permissions.schedule !== "none" && (
              <p className="text-sm text-sub">{t(editable ? "scheduleNeeded" : "scheduleHelp")}</p>
            )}
          </div>
        ))}
        <p className="text-sm text-sub">{t(editable ? "manageHelp" : "togetherHelp")}</p>
        <div>
          <CheckField
            checked={deletable}
            label={t("deletable")}
            onChange={(event) => setDeletable(event.target.checked)}
          />
          <p className="text-sm text-sub">{t("deletableHelp")}</p>
        </div>
        <div className="flex flex-col gap-1">
          <SelectField
            disabled={!mailable}
            label={t("mail")}
            onChange={(event) => setMail(SHARE_MAILS.find((value) => value === event.target.value) ?? "none")}
            value={mailable ? mail : "none"}
          >
            {SHARE_MAILS.map((value) => (
              <option key={value} value={value}>
                {t(`mails.${value}`)}
              </option>
            ))}
          </SelectField>
          <p className="text-sm text-sub">{t(mailable ? "mailHelp" : "mailNeedsSchedule")}</p>
        </div>
      </section>
      {dayField("expiresOn", t("expiresOn"))}
      {empty && (
        <p className={NOTICE} role="alert">
          {t("selectRequired")}
        </p>
      )}
      <ErrorMessage code={error} />
      <Button disabled={pending} primary type="submit">
        {t("save")}
      </Button>
      {share && (
        <DangerButton
          disabled={pending}
          onClick={() =>
            run(async () => {
              await callApi("DELETE", `/shares/${share.id}`);
              await onDone();
            })
          }
        >
          {t("delete")}
        </DangerButton>
      )}
    </form>
  );
}
