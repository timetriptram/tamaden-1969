/**
 * `review` は運転のための視点ではない。街として何が生成されたかを上から点検
 * するためのもので、電車から離れて回廊全体をパン・ズームできる。
 * `map` は電車に追従する半径12mの視点なので、街の点検には使えない。
 *
 * `passenger` は客席（2026-10-24）。車内を歩き、座席に座れる（passengerView.ts）。
 *
 * `fixed` は定点（2026-11-08）。カメラを1か所に据え、電車と街が動く。位置と向きは
 * 視点の文字列（viewpoint.ts）で読み書きする。写真と同じ構図や、動画の定点のショットに使う。
 */
export type CameraMode = "cab" | "passenger" | "follow" | "map" | "review" | "fixed" | "sights";

type FocalLengthLimits = Readonly<{ min: number; max: number }>;

export const CAMERA_FOCAL_LENGTH_STEP_MM = 4;
export const CAMERA_FOLLOW_RESPONSE_PER_SECOND = 8;
export const CAMERA_MAP_RESPONSE_PER_SECOND = 5.5;
export const CAMERA_MAX_LAG_M = 8;
export const CAMERA_MODE_TRANSITION_SECONDS = 0.45;

export const DEFAULT_CAMERA_FOCAL_LENGTH_MM: Readonly<Record<CameraMode, number>> = {
  // 俯仰は CAB_DEFAULT_PITCH、位置は CAB_VIEWPOINT。
  cab: 12,
  // 車内は狭いので運転席より少し広く。
  passenger: 22,
  follow: 27,
  map: 28,
  // 広めの標準。高さでズームするので、レンズは画角を決めるだけ。
  review: 35,
  // 入ったときは、その直前の視点のレンズを引き継ぐ（useCameraControls.ts）。これは控え。
  fixed: 35,
  // 見どころは構図ごとに画角を決める（data/sights.json）。レンズの値は使わない。
  sights: 35,
};

/**
 * 運転席に入ったときの構図（2026-10-29、「窓枠とマスコン、ブレーキも入っていて欲しい」）。
 *
 * 運転士の目（D-VEH-EYE、x -0.48・車端から0.95 m）からは、主幹制御器の握りが約60°下に
 * ある。窓枠と一緒に入れると縦の画角が100°近くになり、窓の縁が大きく歪む。そこで
 * カメラは運転士の目ではなく、運転士の肩越しに少し後ろ・右に立つ人の目に置く：
 * - 位置は CAB_VIEWPOINT。仕切の柱（x -0.4、車端から1.03 m）の前に立ち、左の前面窓の
 *   中心（x -0.48）を少し右から見る。柱は画面に入らない。
 * - 12 mm（縦の画角約90°）で18°下向き。窓枠が左右と下から景色を囲み、窓の下の縁と
 *   計器盤、主幹制御器の握りが入る。主幹制御器とブレーキ弁は2Dの操作盤と重なってよい
 *   （「制御器が操作盤に被るのは良い」作者）。画面の縦横で変えない。
 * 2026-10-29に横長1280×800と縦長375×812で描き比べ、目の位置のまま広角にする案
 * （11 mm）、柱の後ろへ下がる案（18 mm）、横長14 mm・12°を経て、縦長で描いた
 * 12 mm・18°を両方に使うことにした（「スマホ縦の画角でコミット」作者）。
 * D-VEH-EYE は見通しの監査の基準で、このカメラ位置とは別に動かさない。
 */
export const CAB_VIEWPOINT = { x: -0.58, y: 2.12, z: -9.5 } as const;

const CAB_DEFAULT_DOWN_DEGREES = 18;

/** 運転席の目標点は36 m先で、俯仰は30 m先の高さで効く。真の下向き角をそれに直す。 */
export const CAB_DEFAULT_PITCH = -Math.atan(Math.tan((CAB_DEFAULT_DOWN_DEGREES * Math.PI) / 180) * 36 / 30);

// 2026-10-20、望遠側を広げた（運転席60→85 mm、追尾・俯瞰85→135 mm）。
// 路面電車を道の先から望遠で撮る、当時の写真によくある圧縮した絵のため。
const FOCAL_LENGTH_LIMITS: Readonly<Record<CameraMode, FocalLengthLimits>> = {
  // 下限8 mmは運転士の目の位置から主幹制御器まで入る広さ。
  cab: { min: 8, max: 85 },
  passenger: { min: 10, max: 85 },
  follow: { min: 10, max: 135 },
  map: { min: 10, max: 135 },
  review: { min: 18, max: 60 },
  // 写真に合わせるので広く取る。スマホの超広角（縦の画角約100°）から、当時の写真の望遠まで。
  fixed: { min: 5, max: 300 },
  sights: { min: 10, max: 135 },
};

function clamp(min: number, max: number, value: number) {
  return Math.max(min, Math.min(max, value));
}

/** その視点で選べるレンズの幅（左下のレンズのスライダの両端）。 */
export function cameraFocalLengthLimits(mode: CameraMode): FocalLengthLimits {
  return FOCAL_LENGTH_LIMITS[mode];
}

export function clampCameraFocalLength(mode: CameraMode, valueMm: number) {
  const limits = FOCAL_LENGTH_LIMITS[mode];
  return clamp(limits.min, limits.max, valueMm);
}

/** Positive steps use a longer lens (narrower field of view). */
export function cameraFocalLengthBySteps(mode: CameraMode, currentMm: number, steps: number) {
  return clampCameraFocalLength(mode, currentMm + steps * CAMERA_FOCAL_LENGTH_STEP_MM);
}

export function cameraFocalLengthFromWheel(mode: CameraMode, currentMm: number, deltaY: number) {
  const normalizedDelta = clamp(-120, 120, deltaY);
  return clampCameraFocalLength(mode, currentMm - normalizedDelta * 0.035);
}

export function cameraFocalLengthFromPinch(
  mode: CameraMode,
  startFocalLengthMm: number,
  startDistance: number,
  currentDistance: number,
) {
  if (startDistance <= 0 || currentDistance <= 0) {
    return clampCameraFocalLength(mode, startFocalLengthMm);
  }
  // Spreading two fingers uses a longer lens. The ratio is device-size independent.
  return clampCameraFocalLength(mode, startFocalLengthMm * currentDistance / startDistance);
}

/** 35 mm-equivalent focal length using a 24 mm full-frame sensor height. */
export function cameraFovForFocalLength(focalLengthMm: number) {
  const safeFocalLength = Math.max(1, focalLengthMm);
  return Math.atan(12 / safeFocalLength) * 2 * 180 / Math.PI;
}

export function cameraTransitionProgress(
  elapsedSeconds: number,
  durationSeconds = CAMERA_MODE_TRANSITION_SECONDS,
) {
  if (durationSeconds <= 0) return 1;
  const progress = clamp(0, 1, elapsedSeconds / durationSeconds);
  return progress < 0.5
    ? 4 * progress * progress * progress
    : 1 - Math.pow(-2 * progress + 2, 3) / 2;
}

/** Exponential smoothing with the same response over equal real time at any FPS. */
export function cameraSmoothingAlpha(realDeltaSeconds: number, responsePerSecond: number) {
  const safeDelta = clamp(0, 0.1, realDeltaSeconds);
  return 1 - Math.exp(-Math.max(0, responsePerSecond) * safeDelta);
}

export function shouldSnapCamera(distanceM: number, maxLagM = CAMERA_MAX_LAG_M) {
  return !Number.isFinite(distanceM) || distanceM > maxLagM;
}

/** レビュー視点の高さの範囲。回廊は1,691.7 mあるので上限は全体が入る高さ。 */
/**
 * レビュー視点の高さの範囲。
 *
 * 上限は「回廊の全体が1画面へ入るか」で決めてある。1,400 mでは
 * 入らなかった：35mm判換算35mmの垂直画角は約37.8°で、高さhから見える縦の
 * 範囲は 2h·tan(18.9°) ≒ 0.684h。回廊は延長1,691.7 mに帯250 mが付くので
 * 約1,900 m要り、h ≒ 2,780 m になる。3,000 mはその上に少し余裕を見た値。
 * camera.far は3,500 mなので収まる。
 */
// 上限は渋谷—三軒茶屋の回廊（南北約1,740 m＋帯250 m×2）が真上から入る高さ。
export const REVIEW_HEIGHT_LIMITS = Object.freeze({ min: 40, max: 3600 });
export const REVIEW_DEFAULT_HEIGHT_M = 260;

export function clampReviewHeight(valueM: number) {
  return clamp(REVIEW_HEIGHT_LIMITS.min, REVIEW_HEIGHT_LIMITS.max, valueM);
}

/** ホイール1目盛りで約12%。高さなので線形でなく比率で動かす。 */
export function reviewHeightFromWheel(currentM: number, deltaY: number) {
  return clampReviewHeight(currentM * Math.exp(clamp(-120, 120, deltaY) * 0.0011));
}

/** 1 px動かすと地面が何m動くか。引いているときほど速い。 */
export function reviewPanPerPixelM(heightM: number, viewportHeightPx: number) {
  return heightM / Math.max(240, viewportHeightPx);
}

/**
 * ドラッグで注視点を動かす。
 *
 * **地面が指について来る**向きにする。地図と同じで、掴んで引っぱる操作である。
 * そのためには注視点（＝カメラ）は指と**逆**へ動かなければならない。
 *
 * 符号は画面軸から決まる。レビューのカメラは注視点の少し北から見下ろすので、
 * 実測すると**画面右が −X（西）、画面上が +Z（南）**である（`lookAt` の基底を
 * 直接読んで確かめた）。したがって指を右（画面右＝−X）へ動かしたら注視点は
 * +X へ動かす。z も同様に、画面上＝+Z なので指を下（−画面上＝−Z…ではなく
 * 画面下＝−Z）へ動かしたら注視点は +Z… ——ここは取り違えやすいので、
 * `camera-controls.test.mjs` が実際のカメラ基底に対して向きを固定している。
 */
export function reviewFocusFromDrag(
  focus: { x: number; z: number },
  deltaXPx: number,
  deltaYPx: number,
  perPixelM: number,
) {
  return {
    x: focus.x + deltaXPx * perPixelM,
    z: focus.z + deltaYPx * perPixelM,
  };
}

// ---- 俯瞰（周回カメラ） ----
//
// 2026-10-04、「VIEWのズームアウトをさらに大きく」「全体が見える、より自然で
// 自由度のあるカメラアングル」。以前の俯瞰は電車から半径12 m・高さ33–56 mに
// 固定で、引けるのはレンズ（画角）だけだった——10 mmまで広げても歪むだけで
// 遠くは見えない。注視点のまわりを回る周回カメラにして、**距離**で引く。
//
// 方位はワールド固定（電車が曲がっても視点は回らない。地図と同じ）。入った
// ときだけ電車の後ろへ向ける。

/**
 * 距離は12 m（車体1両が画面に収まる）から3,800 m（全線＋帯が収まる。
 * F03-4で渋谷—三軒茶屋になりbboxは約2,700×1,750 m。`mapOverviewFraming`
 * は28 mm判の垂直画角約46°でこれに約3,500 mを要する。旧値2,200 mは渋谷—大橋の
 * 1,382×847 m用で、全線ボタンが途中までしか引けなかった）。
 * 仰角は10°（ほぼ真横）から89°（真上。90°はupと視線が並んで向きが定まらない）。
 */
export const MAP_ORBIT_LIMITS = Object.freeze({
  minDistanceM: 12,
  maxDistanceM: 3800,
  minElevation: (10 * Math.PI) / 180,
  maxElevation: (89 * Math.PI) / 180,
});
export const MAP_ORBIT_DEFAULT = Object.freeze({ distanceM: 70, elevation: (55 * Math.PI) / 180 });
/** これより引いたら霧を切る。`FogExp2` は1,000 mで約40%が霧になる。 */
export const MAP_FOG_OFF_DISTANCE_M = 250;
/**
 * これより引いたら1棟ずつのLOD2を外す。帯の中の棟は遠景用のタイル（layers/landmarksFar2025.ts）、ほかはLOD1で描く。LOD2を読むのは引いた距離によらず注視点の距離程±200 m
 * なので、引いても棟は増えない。描く量は300 mまで寄ったときと同じで、渋谷の付近では267棟・draw call
 * 約1,900本ぶんになる（2026-11-06、headless の WebGPU）。1,600 mではまだ写真の差が見え、3,800 mでは
 * 見分けがつかないので、ここで切る。前の400 mは、引くと全棟を読むと見越した守りで、測った値ではなかった。
 */
export const MAP_LOD2_MAX_REACH_M = 1600;

/** タイル1枚の長さ。街の層の索引はどれも 250 m（tileLengthM）。 */
const TILE_LENGTH_M = 250;
export interface HeldReach { tile: number; reachM: number }
/**
 * 街を読む範囲。視点を替えて狭まっても、電車が次のタイルへ進むまでは狭めない（2026-12-28）。
 *
 * 追尾は 23 m 後ろから見るので、窓が運転席より前後に1枚ずつ広い。前は替えるたびに窓が動き、街路と、それに付く
 * 電柱・街灯・架線を全部組み直して、CPU を3倍遅くした計測で行きも帰りも約0.6秒止まっていた。次のタイルへ進めば
 * どのみち組み直すので、そこで狭める。俯瞰で1枚より大きく引いた分は持ち越さない。
 */
export function heldReach(held: HeldReach | null, distanceM: number, reachM: number): HeldReach {
  const tile = Math.floor(distanceM / TILE_LENGTH_M);
  const keeps = held !== null && held.tile === tile && held.reachM > reachM && held.reachM <= TILE_LENGTH_M;
  return keeps ? held : { tile, reachM };
}

/**
 * 描くカメラの far。俯瞰・レビューで引ける上限（3,800 m）より外に置く。渋谷—三軒茶屋の
 * 全線を見たときに奥の端が切れないこと。
 */
export const CAMERA_FAR_M = 5000;

/**
 * 霧を切る視点。点検とレビューは点検の視点なので切る。当時の `FogExp2` 密度0.00072
 * では1,000 mで約40%、2,800 mでは98%が霧になり、引くほど何も見えなくなっていた。
 * 俯瞰と追尾も、引いたときは同じ理由で切る（追尾は2026-10-16）。運転中の見え方は変えない。
 */
export function worldFogOff({ mode, inspecting, mapDistanceM, followZoom, sightsDistanceM = 0 }: {
  mode: CameraMode; inspecting: boolean; mapDistanceM: number; followZoom: number;
  /** 見どころで、カメラから電車までの距離（手で引いたとき。sightsView.ts の SightNudge）。 */
  sightsDistanceM?: number;
}) {
  if (inspecting || mode === "review") return true;
  if (mode === "map") return mapDistanceM > MAP_FOG_OFF_DISTANCE_M;
  // 追尾の後ろへの距離は 23 m × 寄り引き（cameraRig.ts）。
  if (mode === "follow") return 23 * followZoom > MAP_FOG_OFF_DISTANCE_M;
  if (mode === "sights") return sightsDistanceM > MAP_FOG_OFF_DISTANCE_M;
  return false;
}

export function clampMapDistance(valueM: number) {
  return clamp(MAP_ORBIT_LIMITS.minDistanceM, MAP_ORBIT_LIMITS.maxDistanceM, valueM);
}

export function clampMapElevation(radians: number) {
  return clamp(MAP_ORBIT_LIMITS.minElevation, MAP_ORBIT_LIMITS.maxElevation, radians);
}

/** ホイール1目盛りで約13%。距離なので比率で動かす。 */
export function mapDistanceFromWheel(currentM: number, deltaY: number) {
  return clampMapDistance(currentM * Math.exp(clamp(-120, 120, deltaY) * 0.0012));
}

/** 2本指で広げると寄る。 */
export function mapDistanceFromPinch(startM: number, startPx: number, currentPx: number) {
  if (startPx <= 0 || currentPx <= 0) return clampMapDistance(startM);
  return clampMapDistance(startM * (startPx / currentPx));
}

/** 注視点からカメラへのずれ。方位0でカメラは注視点の +Z 側（南）に居る。 */
export function mapOrbitOffset(yaw: number, elevation: number, distanceM: number) {
  const horizontal = Math.cos(elevation) * distanceM;
  return { x: Math.sin(yaw) * horizontal, y: Math.sin(elevation) * distanceM, z: Math.cos(yaw) * horizontal };
}

/** 進行方向 `forward` の後ろから見る方位。 */
export function mapYawBehind(forwardX: number, forwardZ: number) {
  return Math.atan2(-forwardX, -forwardZ);
}

/** 1 px動かすと、注視点のあたりの地面が何m動くか。 */
export function mapPanPerPixelM(distanceM: number, fovDeg: number, viewportHeightPx: number) {
  return (2 * distanceM * Math.tan((fovDeg * Math.PI) / 360)) / Math.max(240, viewportHeightPx);
}

/**
 * ドラッグで注視点を動かす。**地面が指について来る**向き（レビューのドラッグと同じ）。
 *
 * 画面の右は地面の (cos yaw, −sin yaw)、画面の上（奥）は (−sin yaw, −cos yaw)。
 * 指を右へ動かせば地面は右へ来る＝注視点は左へ、指を下へ動かせば地面は手前へ
 * 来る＝注視点は奥へ動く。
 */
export function mapFocusFromDrag(
  focus: { x: number; z: number },
  yaw: number,
  deltaXPx: number,
  deltaYPx: number,
  perPixelM: number,
) {
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  return {
    x: focus.x - cos * deltaXPx * perPixelM - sin * deltaYPx * perPixelM,
    z: focus.z + sin * deltaXPx * perPixelM - cos * deltaYPx * perPixelM,
  };
}

/**
 * 「全線」：点列のbboxが画面に収まる注視点と距離。斜め上から見るので、奥行きは
 * 仰角ぶん縮んで見えるが、方位によって縦横が入れ替わるので大きいほうで取る。
 */
export function mapOverviewFraming(points: ReadonlyArray<{ x: number; z: number }>, fovDeg: number, aspect: number) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const { x, z } of points) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  const extent = Math.max(maxX - minX, maxZ - minZ);
  const visibleHeight = extent / Math.min(1, Math.max(0.3, aspect));
  const distanceM = clampMapDistance((visibleHeight / (2 * Math.tan((fovDeg * Math.PI) / 360))) * 1.1);
  return { x: (minX + maxX) / 2, z: (minZ + maxZ) / 2, distanceM };
}

/** 視線の筒の半径。引くほど電車のまわりを広く抜くが、30 mで止める。 */
export function mapSightRadiusM(distanceM: number) {
  return clamp(9, 30, 6 + distanceM * 0.1);
}

// ---- 追尾の寄り引き ----
//
// 2026-10-16、「追尾でも俯瞰のように、より遠くまでズームアウトしたい」。追尾は
// 電車の斜め後ろ23 m（専用軌道の切通しでは16 m）に固定で、引けるのはレンズ
// だけだった。俯瞰と同じく**距離**で引く：後ろ・横・高さのずれをまとめて
// 倍率で伸ばすので、見下ろす角度は変わらずに遠ざかる。
// 上限60倍は既定の23 mで約1,400 m、全線の大半が入る距離。

//
// 2026-10-20、範囲を広げた。寄りは0.6倍（後ろ約14 m）から0.25倍（約6 m。
// 車体の脇から台車やレールが見える）へ。引きは60倍（約1.4 km）から150倍
// （約3.5 km後ろ、カメラまで約3.9 km。俯瞰の上限3,800 mとほぼ同じで、全線が
// 入る）へ。寄ったときに車体へ入らないよう、呼び出し側で車体の脇へ押し出す
// （`followCameraClearOfBody`）。
export const FOLLOW_ZOOM_LIMITS = Object.freeze({ min: 0.25, max: 150 });

/**
 * 視線の上下（運転席・客席）。客席は運転席と同じ幅。足元の線路と頭上の架線まで見られる幅。
 */
export const ORBIT_PITCH_LIMITS: Readonly<Record<"cab", { min: number; max: number }>> = Object.freeze({
  cab: { min: -0.9, max: 0.8 },
});

export function clampOrbitPitch(mode: CameraMode, radians: number) {
  if (mode === "follow") return radians;
  return clamp(ORBIT_PITCH_LIMITS.cab.min, ORBIT_PITCH_LIMITS.cab.max, radians);
}

/**
 * 追尾の上下は見下ろす角度で、1°（ほぼ真横）から90°（真上）まで（2026-10-31）。
 * 以前は高さを `(7.2 + pitch × 10) × 倍率` で動かしていて、上限は約38°、しかも
 * 寄ると一緒に縮んだ。pitch は既定の角度（区間で違う）からの差で持つ。
 */
export const FOLLOW_ELEVATION_LIMITS = Object.freeze({ min: (1 * Math.PI) / 180, max: Math.PI / 2 });

export function followElevation(baseElevation: number, pitch: number) {
  return clamp(FOLLOW_ELEVATION_LIMITS.min, FOLLOW_ELEVATION_LIMITS.max, baseElevation + pitch);
}

/** ドラッグで足した pitch を、いまの区間の既定角で1°〜90°に収まる幅へ切る（端で余りを溜めない）。 */
export function clampFollowPitch(baseElevation: number, pitch: number) {
  return followElevation(baseElevation, pitch) - baseElevation;
}

/**
 * 追尾カメラの画面の上。仰角 `elevation` で、`outward` は電車からカメラへの水平の向き
 * （単位ベクトル）。縦の面の中で視線に直交する向きを返すので、90°未満では
 * 世界の上と同じ画になり、真上では画面の上が電車の前（カメラの反対側）になる。
 */
export function followCameraUp(outwardX: number, outwardZ: number, elevation: number) {
  const s = Math.sin(elevation);
  return { x: -outwardX * s, y: Math.cos(elevation), z: -outwardZ * s };
}

/**
 * 実際のカメラの位置から見た、追尾の画面の上。`viewX/Y/Z` は注視点からカメラへの向き。
 * 位置は目標へ遅れて追いつくので、目標の位置で決めた上（`followCameraUp`）を使うと、
 * 方位を回しているあいだ上の向きだけが先へ行き、画面が傾いて追いつくと戻った
 * （2026-12-01 作者「水平線が傾いて弾性的に戻る、やや酔う」）。実際の視線から決めれば
 * 傾かない。真上でカメラの水平の向きが無いときだけ `fallback`（目標の位置の上）を使う。
 */
export function followCameraUpForView(
  viewX: number,
  viewY: number,
  viewZ: number,
  fallback: { x: number; y: number; z: number },
) {
  const horizontal = Math.hypot(viewX, viewZ);
  if (horizontal <= 1e-4 * Math.hypot(horizontal, viewY)) return { x: fallback.x, y: fallback.y, z: fallback.z };
  return followCameraUp(viewX / horizontal, viewZ / horizontal, Math.atan2(viewY, horizontal));
}

/**
 * 大きく引いたときの見下ろす角度。追尾は倍率で後ろ・横・高さを同じだけ
 * 伸ばすので、角度は既定の約17°のまま遠ざかる。数km引くとその浅い角度では
 * 地形の外（何も無い所）まで画面に入り、白い霞だけになった（2026-10-20、
 * 150倍で確認）。20倍から上限までのあいだで、仰角を俯瞰の既定（55°）へ
 * なめらかに寄せる。カメラまでの距離は変えない。
 */
export function followElevationForZoom(zoom: number, baseElevation: number) {
  const t = clamp(0, 1, (zoom - 20) / (FOLLOW_ZOOM_LIMITS.max - 20));
  const eased = t * t * (3 - 2 * t);
  return Math.max(baseElevation, baseElevation + (MAP_ORBIT_DEFAULT.elevation - baseElevation) * eased);
}

/** 追尾カメラの1倍の置き方 [m]：電車の後ろ・横・高さと、見ている点の前・高さ。 */
export interface FollowSeat { distanceM: number; lateralM: number; liftM: number; aheadM: number; aimYM: number }
/** 道の上での置き方。 */
export const STREET_FOLLOW: FollowSeat = { distanceM: 23, lateralM: -9, liftM: 7.2, aheadM: -0.5, aimYM: 1.55 };
/**
 * 渋谷の構内と専用軌道の追尾の置き方（2026-11-11 作者「少し引いて、電車は真ん中で鼻を見せ、
 * 坂の上を見せる方向で」）。後ろ（yaw 0、既定）では電車の右（進む向きに右、負の lateral）の
 * 後ろから、電車の中ほどの少し先を見る。後ろの端の顔が真ん中に入り、その奥に道玄坂の上へ
 * 向かう線路が見える。前（yaw π、`FOLLOW_PRESETS`）では前の右から前の端の顔を見る。
 * それまでは後ろの左上 8.1 m から見ていて、1969年版ではカメラが玉電ビルの屋根の骨組みの
 * 中に入り、電車の鼻は右下の把手に重なっていた。
 */
export const CONFINED_FOLLOW: FollowSeat = { distanceM: 28, lateralM: -4.5, liftM: 5, aheadM: 2, aimYM: 1 };
/**
 * 電車の中心から前後・横・高さだけ離れた所に、追尾のカメラが来る構図（寄りの側だけ。20倍より引いた所は扱わない）。
 * 後ろ `distanceM`・横 `baseLateralM`・高さ `liftM` は、その場所の1倍の置き方（cameraRig.ts）。
 */
export function followAimAt(alongM: number, lateralM: number, upM: number, distanceM: number, liftM: number, baseLateralM: number) {
  const level = Math.max(1e-6, Math.hypot(alongM, lateralM));
  const [along, lateral] = [alongM / level, lateralM / level];
  // 1倍のカメラは、横へ baseLateral ずれた半径 distance の円の上。電車から見て同じ向きの点を選ぶ。
  const reach = baseLateralM * lateral + Math.sqrt(Math.max(0, distanceM ** 2 - (baseLateralM * along) ** 2));
  return {
    yaw: Math.atan2(reach * lateral - baseLateralM, -reach * along),
    pitch: Math.atan2(upM, level) - Math.atan2(liftM, Math.hypot(distanceM, baseLateralM)),
    zoom: Math.hypot(level, upM) / Math.hypot(reach, liftM),
  };
}

/** 追尾カメラの高さの下限（カメラの真下の地面から）。路面へ潜らない。 */
export const FOLLOW_MIN_LIFT_M = 0.5;

/**
 * 追尾カメラを車体の外へ出す。`alongM`・`lateralM` は編成の中心から見た
 * カメラの位置（前後・左右）。編成の長さ `halfLengthM` の内側で、車体の脇から
 * `clearanceM` 以内に入っていれば、近いほうの脇へ押し出した横位置を返す。
 */
export function followCameraClearOfBody(alongM: number, lateralM: number, halfLengthM: number, clearanceM: number) {
  if (Math.abs(alongM) >= halfLengthM || Math.abs(lateralM) >= clearanceM) return lateralM;
  return (lateralM < 0 ? -1 : 1) * clearanceM;
}

export function clampFollowZoom(value: number) {
  return clamp(FOLLOW_ZOOM_LIMITS.min, FOLLOW_ZOOM_LIMITS.max, value);
}

/** ホイール1目盛りで約13%（俯瞰と同じ）。 */
export function followZoomFromWheel(current: number, deltaY: number) {
  return clampFollowZoom(current * Math.exp(clamp(-120, 120, deltaY) * 0.0012));
}

/** 2本指で広げると寄る。 */
export function followZoomFromPinch(start: number, startPx: number, currentPx: number) {
  if (startPx <= 0 || currentPx <= 0) return clampFollowZoom(start);
  return clampFollowZoom(start * (startPx / currentPx));
}
