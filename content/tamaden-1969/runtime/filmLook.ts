// 開いた直後の画（openingFilm.ts）のあいだも、なぞって見回し、2本指やホイールで寄れる（2026-12-28 作者「ロード中からスクロールやズームを
// 受け付けても良い」）。画のカメラは止めず、その上に手のずれを重ねる。手を離して少しすると、画の構図へゆるやかに戻る。
import { cameraFovForFocalLength } from "./cameraControls.ts";

export interface FilmLook {
  /** 左右（右を向くと正）と上下（上を向くと正）のずれ [rad]、レンズの倍率。 */
  yaw: number;
  pitch: number;
  zoom: number;
  touching: boolean;
  /** 手を離してから [s]。 */
  idleS: number;
}
export const createFilmLook = (): FilmLook => ({ yaw: 0, pitch: 0, zoom: 1, touching: false, idleS: 0 });

const YAW_LIMIT = 1.4;
const PITCH_LIMIT = 0.6;
const ZOOM_RANGE = [0.6, 3] as const;
/** 離したあと、そのまま見ていられる長さ [s] と、戻る速さ。 */
const STAY_S = 1.2;
const RETURN_PER_S = 1.6;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** `dx`・`dy` [px] だけなぞった。景色が指に付いて来る。 */
export function dragFilmLook(look: FilmLook, dx: number, dy: number, fovDeg: number, heightPx: number) {
  const radPerPixel = (fovDeg * Math.PI) / 180 / Math.max(1, heightPx);
  look.yaw = clamp(look.yaw - dx * radPerPixel, -YAW_LIMIT, YAW_LIMIT);
  look.pitch = clamp(look.pitch + dy * radPerPixel, -PITCH_LIMIT, PITCH_LIMIT);
  look.idleS = 0;
}
export function zoomFilmLook(look: FilmLook, zoom: number) {
  if (Number.isFinite(zoom)) look.zoom = clamp(zoom, ...ZOOM_RANGE);
  look.idleS = 0;
}
export const wheelFilmLook = (look: FilmLook, deltaY: number) => zoomFilmLook(look, look.zoom * Math.exp(-clamp(deltaY, -120, 120) * 0.0015));

export function settleFilmLook(look: FilmLook, dtS: number) {
  if (look.touching) return;
  look.idleS += dtS;
  if (look.idleS < STAY_S) return;
  const left = Math.exp(-RETURN_PER_S * dtS);
  look.yaw *= left;
  look.pitch *= left;
  look.zoom = look.zoom ** left;
}

/**
 * 写した1枚（filmProps.ts）を見せているあいだの、同じずれの見せ方。CSS の `scale` と、画面の大きさを1とした `translate`。
 * 写した1枚の外は無いので、端が見える分までは動かさない。`pushed` は、寄る動きで既に大きくなっている分。
 */
export function filmLookOnPicture(look: FilmLook, focalMm: number, aspect: number, pushed: number) {
  const scale = Math.max(1, look.zoom);
  const room = (scale * pushed - 1) / 2;
  const halfHeight = Math.tan((cameraFovForFocalLength(focalMm) * Math.PI) / 360);
  const shift = (angle: number, half: number) => (Math.tan(angle) / (2 * half)) * scale * pushed;
  return { scale, x: clamp(-shift(look.yaw, halfHeight * aspect), -room, room), y: clamp(shift(look.pitch, halfHeight), -room, room) };
}
