import { useTranslations } from "next-intl";
import { SelectField } from "../ui/controls.tsx";
import type { useCamera } from "./use-camera.ts";

/** 使うカメラの選択欄。カメラが 1 つなら何も出さない。 */
export function CameraSelect({ camera }: { camera: Omit<ReturnType<typeof useCamera>, "video"> }) {
  const t = useTranslations("Camera");
  const { cameras, selectedId, state, open } = camera;
  if (cameras.length < 2) return null;
  return (
    <SelectField
      disabled={state.kind === "opening"}
      label={t("select")}
      onChange={(event) => open(event.target.value)}
      value={selectedId}
    >
      <option disabled hidden value="" />
      {cameras.map((one, index) => (
        <option key={one.deviceId} value={one.deviceId}>
          {one.label || t("unnamed", { number: index + 1 })}
        </option>
      ))}
    </SelectField>
  );
}
