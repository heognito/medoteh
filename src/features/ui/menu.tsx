import Link from "next/link";
import { Icon } from "./icons.tsx";

/** ほかの画面を開く行。 */
export interface MenuLink {
  readonly href: string;
  readonly label: string;
  /** 名前の下に小さく添える文。長ければ 2 行までにする。 */
  readonly detail?: string;
}

/** 階層をたどるときの一覧。行の全体を押せるようにする。 */
export function Menu({ links }: { links: readonly MenuLink[] }) {
  return (
    <ul className="flex flex-col">
      {links.map(({ href, label, detail }) => (
        <li className="border-b border-line" key={href}>
          {/* 数百行になる一覧もあるので、見えただけの行の先を読みに行かない。 */}
          <Link className="flex min-h-14 items-center justify-between gap-3 py-3" href={href} prefetch={false}>
            <span className="flex min-w-0 flex-col break-words">
              <span className="text-lg font-bold">{label}</span>
              {detail && <span className="line-clamp-2 text-sm text-sub">{detail}</span>}
            </span>
            <Icon name="forward" />
          </Link>
        </li>
      ))}
    </ul>
  );
}
