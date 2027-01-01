import { displaySchema } from "../../contract/account.ts";
import { APPEARANCES, THEMES, type Display } from "../../domain/display.ts";

/**
 * 最後に使った見た目を端末に残す Cookie の名前。
 * 利用者が分かる前のログイン画面と、最初の描画で、違うテーマが一瞬出るのを防ぐ。
 */
export const DISPLAY_COOKIE = "medoteh_display";

/** 端末に残す見た目。ログインの前と最初の描画に要るものだけにする。 */
type DeviceDisplay = Pick<Display, "theme" | "appearance">;
const deviceDisplaySchema = displaySchema.pick({ theme: true, appearance: true });

/** 選んだことがない人の見た目。 */
export const DEFAULT_DISPLAY: DeviceDisplay = { theme: THEMES[0], appearance: APPEARANCES[0] };

/**
 * Cookie の値を読む。
 * @param value Cookie の値。利用者が書き換えられるので、決まった値のほかは使わない
 */
export function parseDisplay(value: string | undefined): DeviceDisplay {
  const [theme, appearance] = value?.split(".") ?? [];
  const parsed = deviceDisplaySchema.safeParse({ theme, appearance });
  return parsed.success ? parsed.data : DEFAULT_DISPLAY;
}

/** Cookie に入れる値を作る。{@link parseDisplay} で読める。 */
export const formatDisplay = ({ theme, appearance }: DeviceDisplay) => `${theme}.${appearance}`;
