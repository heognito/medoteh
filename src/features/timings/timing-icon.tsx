import type { MealRelation, Slot, TimingIcon as OwnIcon } from "../../domain/timing.ts";
import { ColorIcon, type Drawing } from "../ui/color-icon.tsx";

/** 用意した絵の種類。食事との関係の絵は、利用者には選ばせない。 */
type IconName = OwnIcon | Slot | "before_meal" | "after_meal" | "clock";

const BOWL = "M5 23h38c0 8-5 15-12 18H17C10 38 5 31 5 23z";

const DRAWINGS: Record<IconName, Drawing> = {
  wake: {
    shape: <path className="icon-b" d="M11 33a13 13 0 0 1 26 0z" />,
    rim: "M5 39h38M24 7v7M7 18l5 4M41 18l-5 4",
    face: [24, 27],
  },
  morning: {
    shape: <circle className="icon-b" cx="24" cy="24" r="11" />,
    rim: "M24 4v4M24 40v4M4 24h4M40 24h4M10 10l3 3M35 35l3 3M10 38l3-3M35 13l3-3",
    face: [24, 23],
  },
  noon: {
    shape: <circle className="icon-b" cx="24" cy="19" r="13" />,
    rim: "M8 41h32M15 36h18",
    face: [24, 18],
  },
  evening: {
    shape: <path className="icon-a" d="M10 29a14 14 0 0 1 28 0z" />,
    rim: "M5 29h38M11 36h26M18 43h12",
    face: [24, 23],
  },
  bedtime: { shape: <path className="icon-a" d="M31 6a18 18 0 1 0 11 25A16 16 0 0 1 31 6z" />, face: [18, 28] },
  as_needed: {
    shape: <path className="icon-a" d="M24 41C10 32 6 25 6 18a9 9 0 0 1 18-3 9 9 0 0 1 18 3c0 7-4 14-18 23z" />,
    detail: "M24 19v11M18.5 24.5h11",
    face: [24, 22],
  },
  mug: {
    shape: <path className="icon-a" d="M8 17h26v14a9 9 0 0 1-9 9h-8a9 9 0 0 1-9-9z" />,
    rim: "M34 21h3a5 5 0 0 1 0 11h-3M17 5v6M25 5v6",
    face: [21, 25],
  },
  bag: {
    shape: <rect className="icon-a" height="25" rx="4" width="36" x="6" y="16" />,
    rim: "M17 16v-5a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v5",
    face: [24, 27],
  },
  before_meal: {
    shape: (
      <>
        <path className="icon-a" d={BOWL} />
        <path className="icon-b" d="M10 23c0-7 6-12 14-12s14 5 14 12z" />
      </>
    ),
    face: [24, 29],
  },
  after_meal: { shape: <path className="icon-a" d={BOWL} />, rim: "M4 17l40-6M4 12l40-4", face: [24, 29] },
  clock: { shape: <circle className="icon-a" cx="24" cy="24" r="17" />, detail: "M24 14v10l7 5" },
};

/**
 * 飲む時刻のアイコン。
 * @param props.icon 時間帯か、利用者が選んだアイコンの種類
 * @param props.className 大きさのクラス
 */
export function TimingIcon({ icon, className }: { icon: IconName; className?: string }) {
  return <ColorIcon className={className} drawing={DRAWINGS[icon]} name={icon} />;
}

/** 食事との関係に付けるアイコン。直前と直後は、前と後の絵を使う。 */
export const RELATION_ICONS: Record<MealRelation | "before_bedtime", IconName> = {
  before_meal: "before_meal",
  just_before_meal: "before_meal",
  just_after_meal: "after_meal",
  after_meal: "after_meal",
  between_meals: "clock",
  before_bedtime: "bedtime",
};
