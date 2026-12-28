// 視点（カメラの位置・向き・レンズ）を、外の人も読める値と1行の文字列にする。
//
// 同じ文字列を3か所で使う（2026-11-08 作者）。
//   - 画面の右下の表示。動画の1コマからも値が読める。
//   - 視点の一覧の「定点」の入力欄。貼れば、その場（読み直さずに）でその構図になる。
//   - 動画のショット表（scripts/film-capture.mjs）。
// 写真に合わせた視点も、この文字列で data/photo-viewpoints.json に残す。
//
// 位置は緯度・経度（JGD2011）と標高（東京湾平均海面からの高さ。PLATEAU と同じ）。
// 作品の座標（tamaden-local-enu-v1、平面直角座標 IX系の東・北）からの変換は
// geospatialTransform.ts の式を逆に解く。方位は真北から時計回り。平面直角座標の北は
// この辺りで真北から約0.08°ずれるので、その分を直す。
// three.js に依存しない（描画ループとテストの両方から使う）。
import {
  TAMADEN_LOCAL_ORIGIN,
  plateauToRuntime,
  type GeodeticPosition,
  type RuntimePosition,
} from "./geospatialTransform.ts";

export type ViewpointEdition = "1969" | "2025";

export type Viewpoint = {
  edition: ViewpointEdition;
  latitudeDeg: number;
  longitudeDeg: number;
  /** 標高 [m]（東京湾平均海面から）。 */
  elevationM: number;
  /** 真北から時計回り [°]、0〜360。 */
  headingDeg: number;
  /** 水平から上が正 [°]。 */
  pitchDeg: number;
  /** 視線の周りの傾き。カメラを時計回りに回して、画面の上が右へ倒れるのが正 [°]。 */
  rollDeg: number;
  /** 35 mm 判換算の焦点距離 [mm]（縦 24 mm で画角を決める。cameraControls.ts と同じ）。 */
  focalLengthMm: number;
};

type Vector3Like = { x: number; y: number; z: number };

const DEG = Math.PI / 180;

/** 作品の座標から緯度・経度・標高へ。plateauToRuntime を Newton 法で逆に解く（誤差 1 mm 未満）。 */
export function runtimeToGeodetic(position: RuntimePosition): GeodeticPosition {
  let latitudeDeg = TAMADEN_LOCAL_ORIGIN.latitudeDeg - position.z / 111_000;
  let longitudeDeg = TAMADEN_LOCAL_ORIGIN.longitudeDeg + position.x / 90_500;
  const elevationM = position.y + TAMADEN_LOCAL_ORIGIN.elevationM;
  for (let i = 0; i < 6; i += 1) {
    const at = plateauToRuntime({ latitudeDeg, longitudeDeg, elevationM });
    const dLat = 1e-6;
    const dLon = 1e-6;
    const byLat = plateauToRuntime({ latitudeDeg: latitudeDeg + dLat, longitudeDeg, elevationM });
    const byLon = plateauToRuntime({ latitudeDeg, longitudeDeg: longitudeDeg + dLon, elevationM });
    // ヤコビ行列 [∂x/∂φ ∂x/∂λ; ∂z/∂φ ∂z/∂λ]
    const a = (byLat.x - at.x) / dLat;
    const b = (byLon.x - at.x) / dLon;
    const c = (byLat.z - at.z) / dLat;
    const d = (byLon.z - at.z) / dLon;
    const ex = position.x - at.x;
    const ez = position.z - at.z;
    const det = a * d - b * c;
    latitudeDeg += (d * ex - b * ez) / det;
    longitudeDeg += (-c * ex + a * ez) / det;
  }
  return { latitudeDeg, longitudeDeg, elevationM };
}

export function geodeticToRuntime(position: GeodeticPosition): RuntimePosition {
  return plateauToRuntime(position);
}

/** その場所で、平面直角座標の北（作品の -Z）が真北から時計回りに何度か。 */
function gridNorthTrueAzimuthDeg(position: RuntimePosition) {
  const here = runtimeToGeodetic(position);
  const north = runtimeToGeodetic({ x: position.x, y: position.y, z: position.z - 100 });
  const latitudeRad = here.latitudeDeg * DEG;
  // 東西・南北の 1° あたりの長さの比（GRS80）。100 m の差なのでこれで十分。
  const e2 = 0.00669438002290;
  const w = Math.sqrt(1 - e2 * Math.sin(latitudeRad) ** 2);
  const meridian = (1 - e2) / (w * w * w);
  const prime = 1 / w;
  const east = (north.longitudeDeg - here.longitudeDeg) * prime * Math.cos(latitudeRad);
  const northward = (north.latitudeDeg - here.latitudeDeg) * meridian;
  return Math.atan2(east, northward) / DEG;
}

const wrap360 = (deg: number) => ((deg % 360) + 360) % 360;

/**
 * 描くカメラから視点を作る。`direction` は視線の単位ベクトル、`up` はカメラの画面の上
 * （camera.matrixWorld の Y 軸）。
 */
export function viewpointFromCamera(
  edition: ViewpointEdition,
  position: Vector3Like,
  direction: Vector3Like,
  up: Vector3Like,
  focalLengthMm: number,
): Viewpoint {
  const geodetic = runtimeToGeodetic(position);
  const horizontal = Math.hypot(direction.x, direction.z);
  const gridHeadingDeg = Math.atan2(direction.x, -direction.z) / DEG;
  const pitchDeg = Math.atan2(direction.y, horizontal) / DEG;
  // 傾き：視線に垂直で、鉛直面の中にある「水平な画面の上」と、実際の画面の上との角。
  const level = levelUp(direction);
  const right = cross(direction, level);
  const rollDeg = Math.atan2(dot(up, right), dot(up, level)) / DEG;
  return {
    edition,
    latitudeDeg: geodetic.latitudeDeg,
    longitudeDeg: geodetic.longitudeDeg,
    elevationM: geodetic.elevationM,
    headingDeg: wrap360(gridHeadingDeg + gridNorthTrueAzimuthDeg(position)),
    pitchDeg,
    rollDeg,
    focalLengthMm,
  };
}

/** 視点から、作品の座標の位置・視線・画面の上を作る（viewpointFromCamera の逆）。 */
export function cameraFromViewpoint(viewpoint: Viewpoint) {
  const position = geodeticToRuntime(viewpoint);
  const gridHeadingRad = (viewpoint.headingDeg - gridNorthTrueAzimuthDeg(position)) * DEG;
  const pitchRad = viewpoint.pitchDeg * DEG;
  const direction = {
    x: Math.sin(gridHeadingRad) * Math.cos(pitchRad),
    y: Math.sin(pitchRad),
    z: -Math.cos(gridHeadingRad) * Math.cos(pitchRad),
  };
  const level = levelUp(direction);
  const right = cross(direction, level);
  const rollRad = viewpoint.rollDeg * DEG;
  const up = {
    x: level.x * Math.cos(rollRad) + right.x * Math.sin(rollRad),
    y: level.y * Math.cos(rollRad) + right.y * Math.sin(rollRad),
    z: level.z * Math.cos(rollRad) + right.z * Math.sin(rollRad),
  };
  return { position, direction, up, focalLengthMm: viewpoint.focalLengthMm };
}

/** 縦の画角 [°] から、35 mm 判換算の焦点距離 [mm]（縦 24 mm の判。cameraFovForFocalLength の逆）。 */
export function focalLengthForFov(verticalFovDeg: number) {
  return 12 / Math.tan((verticalFovDeg * DEG) / 2);
}

/** 1行の文字列。貼り戻せる（parseViewpoint）。マイナスは半角の "-"。 */
export function formatViewpoint(viewpoint: Viewpoint) {
  return [
    viewpoint.edition,
    `${viewpoint.latitudeDeg.toFixed(7)}, ${viewpoint.longitudeDeg.toFixed(7)}`,
    `標高 ${viewpoint.elevationM.toFixed(2)} m`,
    `方位 ${viewpoint.headingDeg.toFixed(2)}° 俯仰 ${viewpoint.pitchDeg.toFixed(2)}° 傾き ${viewpoint.rollDeg.toFixed(2)}°`,
    `${viewpoint.focalLengthMm.toFixed(1)} mm`,
  ].join(" · ");
}

const NUMBER = String.raw`[-−]?\d+(?:\.\d+)?`;
const numberOf = (text: string) => Number(text.replace("−", "-"));

/** 文字列から視点を読む。読めなければ、足りない項目を書いた文を返す。 */
export function parseViewpoint(text: string): Viewpoint | { error: string } {
  const edition = /\b(1969|2025)\b/.exec(text)?.[1] as ViewpointEdition | undefined;
  const latLon = new RegExp(String.raw`(${NUMBER})\s*,\s*(${NUMBER})`).exec(text);
  const labelled = (label: string) => {
    const m = new RegExp(`${label}\\s*(${NUMBER})`).exec(text);
    return m ? numberOf(m[1]) : null;
  };
  const focal = new RegExp(String.raw`(${NUMBER})\s*mm`).exec(text);
  const elevationM = labelled("標高");
  const headingDeg = labelled("方位");
  const pitchDeg = labelled("俯仰");
  const rollDeg = labelled("傾き") ?? 0;
  const missing = [
    !edition && "年代（1969 か 2025）",
    !latLon && "緯度, 経度",
    elevationM === null && "標高",
    headingDeg === null && "方位",
    pitchDeg === null && "俯仰",
    !focal && "焦点距離（mm）",
  ].filter(Boolean);
  if (missing.length) return { error: `読めない項目：${missing.join("・")}` };
  const latitudeDeg = numberOf(latLon![1]);
  const longitudeDeg = numberOf(latLon![2]);
  if (Math.abs(latitudeDeg - TAMADEN_LOCAL_ORIGIN.latitudeDeg) > 0.2 || Math.abs(longitudeDeg - TAMADEN_LOCAL_ORIGIN.longitudeDeg) > 0.2) {
    return { error: "緯度・経度が渋谷—三軒茶屋の辺りではない" };
  }
  return {
    edition: edition!,
    latitudeDeg,
    longitudeDeg,
    elevationM: elevationM!,
    headingDeg: wrap360(headingDeg!),
    pitchDeg: Math.max(-89.9, Math.min(89.9, pitchDeg!)),
    rollDeg,
    focalLengthMm: numberOf(focal![1]),
  };
}

function levelUp(direction: Vector3Like) {
  // 鉛直面の中で視線に垂直な上向き。真上・真下を向いたときは北を上にする。
  const horizontal = Math.hypot(direction.x, direction.z);
  if (horizontal < 1e-6) return { x: 0, y: 0, z: direction.y > 0 ? 1 : -1 };
  const hx = direction.x / horizontal;
  const hz = direction.z / horizontal;
  return { x: -hx * direction.y, y: horizontal, z: -hz * direction.y };
}

function cross(a: Vector3Like, b: Vector3Like) {
  return { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x };
}

function dot(a: Vector3Like, b: Vector3Like) {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

/** 定点をスティックで動かす速さ（倒しきり）。歩くより少し速く、街の角まで数秒で寄れる。 */
export const FIXED_MOVE_M_PER_S = 6;
export const FIXED_TURN_DEG_PER_S = 45;
export const FIXED_RISE_M_PER_S = 2.5;

/**
 * 定点をスティックと高さのボタンで動かす（2026-11-11 作者「定点も客席のようにスティックで」）。
 * `forward` は向いている方位へ水平に進む（見下ろしていても高さは変えない）、`turn` は右回り、
 * `rise` は上。どれも −1〜1。俯仰・傾き・レンズはそのまま。方位は真北から測るので、
 * 作品の座標（平面直角座標の北が -Z）へは、その場の北のずれを引いてから進める。
 */
export function stepViewpoint(
  view: Viewpoint,
  input: { forward: number; turn: number; rise: number },
  dtS: number,
): Viewpoint {
  const headingDeg = (((view.headingDeg + input.turn * FIXED_TURN_DEG_PER_S * dtS) % 360) + 360) % 360;
  const at = geodeticToRuntime(view);
  const step = input.forward * FIXED_MOVE_M_PER_S * dtS;
  const gridHeading = (headingDeg - gridNorthTrueAzimuthDeg(at)) * DEG;
  const moved = runtimeToGeodetic({
    x: at.x + Math.sin(gridHeading) * step,
    y: at.y + input.rise * FIXED_RISE_M_PER_S * dtS,
    // 作品の座標の z は南が正。
    z: at.z - Math.cos(gridHeading) * step,
  });
  return { ...view, ...moved, headingDeg };
}
