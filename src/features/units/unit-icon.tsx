import type { UnitIcon as UnitIconName } from "../../domain/unit.ts";
import { ColorIcon, type Drawing } from "../ui/color-icon.tsx";

const DRAWINGS: Record<UnitIconName, Drawing> = {
  tablet: { shape: <circle className="icon-a" cx="24" cy="24" r="16" />, detail: "M14 24h20", face: [24, 23] },
  capsule: {
    shape: (
      <g transform="rotate(35 24 24)">
        <rect className="icon-a" height="38" rx="10" width="20" x="14" y="5" />
        <path className="icon-b" d="M14 24V15a10 10 0 0 1 20 0v9z" />
      </g>
    ),
    face: [21, 29],
  },
  sachet: {
    shape: (
      <>
        <rect className="icon-a" height="36" rx="3" width="26" x="11" y="6" />
        <path className="icon-b" d="M11 15V9a3 3 0 0 1 3-3h20a3 3 0 0 1 3 3v6z" />
      </>
    ),
    detail: "M18 25h12M18 32h8",
    face: [24, 27],
  },
  powder: {
    shape: (
      <>
        <path className="icon-a" d="M24 7L43 26l-6 14H11L5 26z" />
        <path className="icon-b" d="M24 7L43 26H5z" />
      </>
    ),
    detail: "M17 33h14",
    face: [24, 31],
  },
  grain: {
    shape: (
      <>
        <ellipse className="icon-a" cx="15" cy="17" rx="6" ry="8" />
        <ellipse className="icon-b" cx="33" cy="17" rx="6" ry="8" />
        <ellipse className="icon-a" cx="24" cy="33" rx="6" ry="8" />
      </>
    ),
  },
  ball: {
    shape: (
      <>
        <circle className="icon-b" cx="24" cy="15" r="9" />
        <circle className="icon-a" cx="14" cy="32" r="9" />
        <circle className="icon-a" cx="34" cy="32" r="9" />
      </>
    ),
  },
  patch: {
    shape: (
      <>
        <rect className="icon-a" height="30" rx="7" width="34" x="7" y="9" />
        <rect className="icon-b" height="16" rx="3" width="18" x="15" y="16" />
      </>
    ),
    face: [24, 23],
  },
  tube: {
    shape: (
      <>
        <path className="icon-a" d="M12 6h24l-4 29H16z" />
        <rect className="icon-b" height="8" rx="2" width="14" x="17" y="35" />
      </>
    ),
    detail: "M17 13h14",
    face: [24, 20],
  },
  jar: {
    shape: (
      <>
        <rect className="icon-a" height="22" rx="5" width="30" x="9" y="19" />
        <rect className="icon-b" height="10" rx="3" width="34" x="7" y="9" />
      </>
    ),
    detail: "M17 30h14",
    face: [24, 28],
  },
  bottle: {
    shape: (
      <>
        <path className="icon-a" d="M19 13h10v4c5 2 8 5 8 10v12a4 4 0 0 1-4 4H15a4 4 0 0 1-4-4V27c0-5 3-8 8-10z" />
        <rect className="icon-b" height="8" rx="2" width="14" x="17" y="5" />
      </>
    ),
    detail: "M17 30h14",
    face: [24, 29],
  },
  piece: {
    shape: <path className="icon-a" d="M14 41V22C14 13 20 6 24 6s10 7 10 16v19z" />,
    detail: "M14 33h20",
    face: [24, 23],
  },
  drop: {
    shape: <path className="icon-a" d="M24 5c8 10 13 16 13 24a13 13 0 0 1-26 0C11 21 16 15 24 5z" />,
    detail: "M18 30a6 6 0 0 0 5 6",
    face: [24, 28],
  },
  spray: {
    shape: (
      <>
        <path className="icon-a" d="M13 15h16v13h11v12H17a4 4 0 0 1-4-4z" />
        <rect className="icon-b" height="10" rx="2" width="14" x="14" y="6" />
      </>
    ),
    face: [22, 29],
  },
  syringe: {
    shape: (
      <g transform="rotate(45 24 24)">
        <rect className="icon-a" height="22" rx="2" width="14" x="17" y="13" />
        <path className="icon-b" d="M17 25h14v8a2 2 0 0 1-2 2H19a2 2 0 0 1-2-2z" />
        <path className="icon-rim" d="M24 35v9M24 13V5M18 5h12" />
      </g>
    ),
  },
  spoon: {
    shape: (
      <>
        <ellipse className="icon-a" cx="16" cy="17" rx="10" ry="11" transform="rotate(-45 16 17)" />
        <path className="icon-handle" d="M23 25l18 17" />
      </>
    ),
    face: [16, 16],
  },
  cup: {
    shape: (
      <>
        <path className="icon-a" d="M9 9h30l-4 31a3 3 0 0 1-3 2H16a3 3 0 0 1-3-2z" />
        <path className="icon-b" d="M11.5 25h25L35 40a3 3 0 0 1-3 2H16a3 3 0 0 1-3-2z" />
      </>
    ),
    face: [24, 31],
  },
};

/**
 * 単位のアイコン。薬のアイコンとしても使う（R-04a）。
 * @param props.icon 単位が持つアイコンの種類
 * @param props.className 大きさのクラス
 */
export function UnitIcon({ icon, className }: { icon: UnitIconName; className?: string }) {
  return <ColorIcon className={className} drawing={DRAWINGS[icon]} name={icon} />;
}
