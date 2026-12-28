// 扉を開けているあいだだけ、外から見せる（2026-12-26 作者「運転席からドアを開けると、ドアを開けたところが見えて、
// 閉じたら元になる方があった方がいい」）。運転席からは自分の車の扉が見えないので、開ける側の斜め上の追尾へ移り、
// 閉まり切ったら、元の向きとレンズの運転席へ戻す。ボタンもモードも足さない。ほかの視点で開けたときは動かさない。
import { CAB_VIEWPOINT, DEFAULT_CAMERA_FOCAL_LENGTH_MM, type CameraMode } from "./cameraControls.ts";
import { doorsClosed, type DoorPhase, type DoorState } from "./doorControl.ts";
import { smootherstep, wrapAngle } from "./cameraSwing.ts";

/**
 * 扉を見る追尾の構図。yaw は電車のまわりの角度で、正の側が進行方向の左（扉が開くのは左。frameLoop.ts）。
 * 左後ろの低い所に置き、2両とも・2つの戸口・ステップ・安全地帯を入れる（2026-12-29 作者「もうすこしカメラを下げて回り込む、
 * にりょううつすがうしろから」。隣の車線のバスや車が前を通るのはかまわない、同日「バスは過ぎてく」）。
 * 横の画面は横まで回り込む（同日「今の横は良い」）。縦の画面は、作者が iPhone で合わせた構図（同日「こんなかんじとかでもよき」。
 * 画面の数字は上通の停止位置で方位 217.89°・上向き 1.15°・高さ 36.39 m・27 mm）で、後ろ寄りから近く低く見る。
 * `acrossDeg` は水平に写す角度で、画面の縦横比が違っても2両が切れないよう、レンズをここから決める（縦の画面では約25 mm）。
 * 採らなかった案：縦も横の画面と同じ位置で、レンズだけ広くする（2両を入れると 8.5 mm になり、電車が小さくてステップが見えない）。
 * 縦で離れて横まで回る（上通で沿道の家の中へ入る）。扉のそばまで寄せる（両端が切れる）。
 */
const DOOR_VIEW = {
  wide: { yaw: 0.85, pitch: -0.15, zoom: 0.95, acrossDeg: 71 },
  tall: { yaw: 0.58, pitch: -0.23, zoom: 1.1, acrossDeg: 25 },
} as const;
/** 2両とも入る構図とレンズ（2026-12-28 作者「2両全部見えるぐらいの角度で」）。幅の足りる画面では、追尾のふだんのレンズのまま。 */
export function doorViewFor(width: number, height: number) {
  const { acrossDeg, ...view } = width < height ? DOOR_VIEW.tall : DOOR_VIEW.wide;
  // 焦点距離は高さ 24 mm の画面で数える（cameraControls.ts の cameraFovForFocalLength）ので、半分は 12 mm。
  const focalLengthMm = 12 * (width / height) / Math.tan(acrossDeg * Math.PI / 360);
  return { ...view, focalLengthMm: Math.min(DEFAULT_CAMERA_FOCAL_LENGTH_MM.follow, focalLengthMm) };
}

/**
 * 運転席から外へ回り込む時間と、戻る時間 [s]。ふだんの視点の切り替え（0.45 秒）では、どこを回ったか分からないほど
 * 速い（2026-12-26 作者「シュッて回る時に少し早すぎる」）。動かし方は、ほかの回り込みと同じ、ゆっくり始めて
 * ゆっくり終わる曲線（cameraSwing.ts）。
 */
export const DOOR_GLIDE_S = { outside: 4, back: 3 } as const;
/**
 * 運転席で押してから、扉の弁を切り替えるまで待つ時間 [s]（作者「押してから開くまで多少回り込んでから開く」）。
 * 弁を切り替えると先にステップが約 1 秒で出て、それから戸が開くので、カメラが着くころに戸が動き出す。
 * 見せ方のための間で、実物の操作に基づく値ではない。
 */
export const DOOR_HOLD_S = 2.5;

/**
 * 扉のボタンを押したとき、弁を切り替えるまで待つ時間（模擬時間 [s]）。待つのは運転席から、閉まり切った扉を開ける
 * ときだけ。閉まりかけを開け直すときに待つと、戸が途中で止まって見える。扉は模擬時間で、カメラは実時間で動くので、
 * 早送りの倍率を掛けて、実時間で同じだけ待たせる。
 */
export function doorHoldFor(doors: DoorState, mode: CameraMode, timeScale: number) {
  return mode === "cab" && doorsClosed(doors) ? DOOR_HOLD_S * timeScale : 0;
}

/** 扉を見せる回り込み。`outside` は運転席から外へ、`back` は外から運転席へ。 */
export type DoorGlide = keyof typeof DOOR_GLIDE_S;

export interface Vec3 { x: number; y: number; z: number }
/**
 * 弧の引っぱり [m]：運転台の脇からすぐ出て（cab）、横へふくらみながら後ろへ回る（outside）。
 * 前の窓から出ると、三軒茶屋の安全地帯の先に立つ鉄の柱が、目の 1 m 前を横切って画面をふさいだ（2026-12-26）。
 * `aside` は電車の中心線からの横。外で見回して右側や真後ろに居たときも、車体の上や中を通らないだけ離す。
 */
const ARC = { cab: { ahead: 1, aside: 4.1, up: 0.5 }, outside: { ahead: 9, aside: 6, clearM: 1.5 }, fullM: 19 } as const;

/**
 * 回り込みの途中のカメラの位置。始めと終わりの点を結ぶ3次のベジェで、まっすぐ結ぶと車体の中を長く通るので、
 * 運転台の脇からすぐ出て（戻るときはそこから入って）車体の外を回る。回るのは、外の点のある側。`progress` は
 * 緩めたあとの進み（0〜1）。
 */
export function doorGlidePoint(glide: DoorGlide, from: Vec3, to: Vec3, forward: Vec3, left: Vec3, progress: number): Vec3 {
  const [cab, outside, t] = glide === "outside" ? [from, to, progress] : [to, from, 1 - progress];
  const reach = Math.min(1, Math.hypot(cab.x - outside.x, cab.y - outside.y, cab.z - outside.z) / ARC.fullM);
  // 運転士の目は中心線の左 0.58 m（どちらの向きに走っても進行方向の左）。
  const cabAside = -CAB_VIEWPOINT.x;
  const outsideAside = cabAside + (outside.x - cab.x) * left.x + (outside.y - cab.y) * left.y + (outside.z - cab.z) * left.z;
  const side = outsideAside < 0 ? -1 : 1;
  const cabPull = side * ARC.cab.aside - cabAside;
  const outsidePull = side * Math.max(ARC.outside.aside, Math.abs(outsideAside) + ARC.outside.clearM) - outsideAside;
  const u = 1 - t;
  const at = (axis: "x" | "y" | "z") => {
    const nearCab = cab[axis] + reach * (forward[axis] * ARC.cab.ahead + left[axis] * cabPull + (axis === "y" ? ARC.cab.up : 0));
    const nearOutside = outside[axis] + reach * (forward[axis] * ARC.outside.ahead + left[axis] * outsidePull);
    return u * u * u * cab[axis] + 3 * u * u * t * nearCab + 3 * u * t * t * nearOutside + t * t * t * outside[axis];
  };
  return { x: at("x"), y: at("y"), z: at("z") };
}

/**
 * 回り込みの途中の視線の向き。注視点を直線で動かすと、横や後ろを見ていたときに点が目のすぐそばを通り、画面が
 * 振り回される。水平の角度と俯仰を、近い向きに回す。
 */
export function doorGlideLook(from: Vec3, to: Vec3, progress: number): Vec3 {
  const pitchOf = (v: Vec3) => Math.atan2(v.y, Math.hypot(v.x, v.z));
  const yawFrom = Math.atan2(from.x, from.z);
  const yaw = yawFrom + wrapAngle(Math.atan2(to.x, to.z) - yawFrom) * progress;
  const pitch = pitchOf(from) + (pitchOf(to) - pitchOf(from)) * progress;
  return { x: Math.sin(yaw) * Math.cos(pitch), y: Math.sin(pitch), z: Math.cos(yaw) * Math.cos(pitch) };
}

/** これより離れていたら回り込まずに据える [m]。電車がよそへ移ったとき（ワープなど）に、街の中を長く飛ばさない。 */
export const DOOR_GLIDE_MAX_M = 100;

export const doorGlideProgress = (glide: DoorGlide, elapsedS: number) => smootherstep(elapsedS / DOOR_GLIDE_S[glide]);

export type DoorViewMove = "outside" | "back" | "forget" | null;

/**
 * 扉の動きと今の視点から、カメラをどうするか。`outside`：この仕組みで外へ出ている途中か。
 * 外に居るあいだに乗る人が視点を替えたら、戻す約束は忘れる（選んだ視点を勝手に替えない）。
 */
export function doorViewMove({ before, doors, mode, outside }: { before: DoorPhase; doors: DoorPhase; mode: CameraMode; outside: boolean }): DoorViewMove {
  if (outside && mode !== "follow") return "forget";
  if (outside) return doors === "closed" ? "back" : null;
  return mode === "cab" && before !== "opening" && before !== "open" && doors === "opening" ? "outside" : null;
}

/** 乗る人が選んだ視点。扉を見せるために外へ出ているあいだは、運転席のまま。 */
export const chosenCameraMode = (mode: CameraMode, doorReturn: unknown): CameraMode => (doorReturn ? "cab" : mode);
