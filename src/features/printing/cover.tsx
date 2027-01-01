import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import type { Display } from "../../domain/display.ts";
import { AppIcon } from "../ui/app-icon.tsx";
import { useDayFormat } from "../ui/dates.ts";

/** 点を中心に、同じ形を等しい角度で並べる。 */
const around = (count: number, x: number, y: number, shape: ReactNode) =>
  Array.from({ length: count }, (_, index) => (
    <g key={index} transform={`rotate(${(360 / count) * index} ${x} ${y})`}>
      {shape}
    </g>
  ));

/** こんぺいとう 1 粒。丸い角を 8 つ付ける。 */
function Candy({ x, y, r, color }: { x: number; y: number; r: number; color: string }) {
  return (
    <g className={color}>
      <circle cx={x} cy={y} r={r} />
      {around(8, x, y, <circle cx={x} cy={y - r} r={r * 0.36} />)}
      <circle className="fill-white opacity-50" cx={x - r * 0.35} cy={y - r * 0.35} r={r * 0.2} />
    </g>
  );
}

/** ひだまりの花 1 輪。 */
function Flower({ x, y, r }: { x: number; y: number; r: number }) {
  return (
    <g>
      <path className="fill-none stroke-on-extra" d={`M${x} ${y}V70`} strokeWidth="1.2" />
      <path className="fill-extra" d={`M${x} 60q8 -8 13 -2q-6 6 -13 2zM${x} 64q-8 -8 -13 -2q6 6 13 2z`} />
      <g className="fill-morning">{around(12, x, y, <ellipse cx={x} cy={y - r} rx={r * 0.24} ry={r * 0.5} />)}</g>
      <circle className="fill-primary" cx={x} cy={y} r={r * 0.62} />
    </g>
  );
}

/** テーマごとの表紙の絵。枠の外に出た部分も見せ、幅の広い表紙でも左右が切れないよう、地面は枠より広く描く。 */
const ART: Readonly<Record<Display["theme"], ReactNode>> = {
  // 朝日が、重なる山の上に昇る。
  asayake: (
    <>
      <circle className="fill-white opacity-40" cx="50" cy="36" r="25" />
      <circle className="fill-evening" cx="50" cy="36" r="18" />
      <path
        className="fill-extra"
        d="M-140 46q17 -14 34 -4t34 -4t36 4t36 4q18 -14 34 -4t34 -4t32 2t34 4t34 -4t34 2t34 4v24H-140z"
      />
      <path className="fill-primary" d="M-140 58q35 -12 70 -2t70 0q22 -10 44 -2t56 -6t70 6t70 -4v16H-140z" />
    </>
  ),
  // 細い線と、1 か所だけの青。
  sumiiro: (
    <>
      <g className="fill-none stroke-ink" strokeWidth="0.35">
        {Array.from({ length: 9 }, (_, index) => (
          <circle cx="50" cy="64" key={index} r={8 + index * 7} />
        ))}
      </g>
      <circle className="fill-evening" cx="50" cy="64" r="15" />
    </>
  ),
  hidamari: (
    <>
      <circle className="fill-evening opacity-40" cx="78" cy="21" r="20" />
      <Flower r={9} x={22} y={36} />
      <Flower r={12} x={52} y={28} />
      <Flower r={8} x={80} y={42} />
      {/* 横いっぱいの表紙だけで見える。 */}
      <Flower r={8} x={-18} y={42} />
      <Flower r={10} x={118} y={34} />
      <path className="fill-extra" d="M-150 60q25 -7 50 0t50 -2t50 2t50 0t50 -2t50 2t50 0t50 0v6H-150z" />
    </>
  ),
  kompeito: (
    <>
      <Candy color="fill-extra" r={7} x={20} y={28} />
      <Candy color="fill-evening" r={9} x={45} y={18} />
      <Candy color="fill-morning" r={7} x={76} y={27} />
      <Candy color="fill-morning" r={9} x={31} y={48} />
      <Candy color="fill-primary" r={8} x={57} y={42} />
      <Candy color="fill-extra" r={10} x={82} y={52} />
      <Candy color="fill-evening" r={7} x={9} y={57} />
      <Candy color="fill-evening" r={5} x={62} y={60} />
      {/* 横いっぱいの表紙だけで見える。 */}
      <Candy color="fill-morning" r={8} x={-22} y={40} />
      <Candy color="fill-primary" r={6} x={-48} y={56} />
      <Candy color="fill-evening" r={8} x={122} y={38} />
      <Candy color="fill-morning" r={7} x={148} y={56} />
    </>
  ),
};

/** 表紙の地と文字の色。 */
const COLORS: Readonly<Record<Display["theme"], string>> = {
  asayake: "bg-morning text-on-morning",
  sumiiro: "bg-ground text-ink",
  hidamari: "bg-ground text-ink",
  kompeito: "bg-ground text-ink",
};

/** 表紙の絵。 */
const Art = ({ theme }: Pick<Display, "theme">) => (
  <svg aria-hidden className="cover-art" preserveAspectRatio="xMidYMax meet" viewBox="0 0 100 64">
    {ART[theme]}
  </svg>
);

/**
 * 表紙（R-60d）。題名の上に、アプリのアイコンを置く。
 * @param props.name 表紙に書くお名前。シールの氏名を黒塗りにしても、ここには書く。空なら、欄ごと出さない
 * @param props.issuedOn 発行日。`null` なら、欄ごと出さない
 */
export function FrontCover({
  theme,
  name,
  issuedOn,
}: Pick<Display, "theme"> & { name: string; issuedOn: string | null }) {
  const t = useTranslations("Print");
  const day = useDayFormat();
  return (
    <div className={`cover ${COLORS[theme]}`}>
      <Art theme={theme} />
      <AppIcon className="relative size-[4.6em]" />
      <p className="relative text-[3em] leading-tight">{t("coverTitle")}</p>
      {(name || issuedOn) && (
        <dl className="cover-label">
          {name && (
            <div className="flex items-baseline gap-[0.8em]">
              <dt className="shrink-0 text-[0.9em]">{t("coverName")}</dt>
              <dd className="flex min-w-0 flex-1 items-baseline justify-between gap-[0.5em] text-[1.4em]">
                <span className="min-w-0 break-words">{name}</span>
                <span className="shrink-0 text-[0.8em]">{t("honorific")}</span>
              </dd>
            </div>
          )}
          {issuedOn && (
            <div className="flex items-baseline gap-[0.8em]">
              <dt className="shrink-0 text-[0.9em]">{t("coverDate")}</dt>
              <dd>{day.full(issuedOn)}</dd>
            </div>
          )}
        </dl>
      )}
    </div>
  );
}

/** 裏表紙。冊子にするときだけ使う。 */
export function BackCover({ theme }: Pick<Display, "theme">) {
  const t = useTranslations("App");
  return (
    <div className={`cover justify-end! ${COLORS[theme]}`}>
      <p className="text-[1.1em]">{t("title")}</p>
    </div>
  );
}
