// 視点の名前と絵。上の段のボタン・視点の一覧・「乗り方」（HowToRide.tsx）が、同じ物を使う。
import type { CameraMode } from "./cameraControls.ts";
import type { HudIconName } from "./HudIcon.tsx";
import type { Locale } from "./locale.ts";

/** 乗る人が選ぶ6つの視点。一覧の並び順。 */
export const RIDER_VIEWS = ["cab", "passenger", "follow", "map", "fixed", "sights"] as const;
export type RiderView = (typeof RIDER_VIEWS)[number];

/** 視点の名前。上の段のボタンには出さず（絵で出す。字の長さで部品の幅が変わらないように）、読み上げと title に使う。 */
export const CAMERA_MODE_LABELS: Readonly<Record<Locale, Readonly<Record<CameraMode, string>>>> = {
  ja: { cab: "運転席", passenger: "客席", follow: "追尾", map: "俯瞰", review: "レビュー", fixed: "定点", sights: "見どころ" },
  en: { cab: "Driver’s seat", passenger: "Passenger", follow: "Chase", map: "Bird’s eye", review: "Review", fixed: "Fixed", sights: "Sights" },
};
/** 視点の一覧で、絵の下に添える短い名前（2026-12-25 作者）。升の幅に収まる長さにする。 */
export const CAMERA_MODE_SHORT: Readonly<Record<Locale, Readonly<Record<CameraMode, string>>>> = {
  ja: CAMERA_MODE_LABELS.ja,
  en: { cab: "Cab", passenger: "Seat", follow: "Chase", map: "Above", review: "Review", fixed: "Fixed", sights: "Sights" },
};
/** 視点の絵（HudIcon.tsx）。レビューに入っている間は、視点のボタンが金色の虫眼鏡になる。 */
export const CAMERA_MODE_ICONS: Readonly<Record<CameraMode, HudIconName>> = {
  cab: "view-cab",
  passenger: "view-passenger",
  follow: "view-follow",
  map: "view-map",
  review: "review",
  fixed: "view-fixed",
  sights: "view-sights",
};
