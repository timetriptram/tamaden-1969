// 扉を開けているあいだだけ、外から見せる（2026-12-26 作者「運転席からドアを開けると、ドアを開けたところが見えて、
// 閉じたら元になる方があった方がいい」）。運転席からは自分の車の扉が見えないので、外の1カットを見せて追尾へ着き、
// 閉まり切ったら、元の向きとレンズの運転席へ戻す。ボタンもモードも足さない。ほかの視点で開けたときは動かさない。
import { CONFINED_FOLLOW, STREET_FOLLOW, followAimAt, type CameraMode } from "./cameraControls.ts";
import { doorsClosed, stepsUsedAt, type DoorPhase, type DoorState } from "./doorControl.ts";
import { islandSidesFor } from "./safetyZoneLayout.ts";
import { STOPS } from "./tamadenRoute.ts";
import type { RunDirection } from "./runDirection.ts";
import { smootherstep } from "./cameraSwing.ts";
import { smoothPath, type PathKey } from "./cameraPath.ts";

/** 扉を開ける所の種類：道の安全地帯、歩道から乗る所（安全地帯が無い）、玉電ビルの中の渋谷。カメラの通れる所が違う。 */
export type DoorPlace = "street" | "kerb" | "shibuya";
/** その位置（車体の中心）と向きで開ける扉の、所の種類。いちばん近い停留場で決める。 */
export function doorPlaceAt(trainCentreM: number, direction: RunDirection): DoorPlace {
  if (!stepsUsedAt(trainCentreM)) return "shibuya";
  const stop = STOPS.reduce((best, next) => (Math.abs(next.distance - trainCentreM) < Math.abs(best.distance - trainCentreM) ? next : best));
  return islandSidesFor(stop).includes(direction > 0 ? 1 : -1) ? "street" : "kerb";
}

/**
 * 着いた先の追尾の構図：カットの終わりの所を、その場所の追尾の置き方で言い直す。後ろの上から、2両とも・停留場・まわりの街を
 * 入れる（2026-12-30 作者「引きで全体が写る」）。縦の画面は、2両が切れないよう遠くから見る。
 */
export function doorViewFor(width: number, height: number, place: DoorPlace) {
  const id = doorShotFor(width < height, place);
  const { eye, focalLengthMm } = doorShotAt(id, doorShotSeconds(id));
  const { distanceM, liftM, lateralM } = place === "shibuya" ? CONFINED_FOLLOW : STREET_FOLLOW;
  return { ...followAimAt(eye[0], eye[1], eye[2], distanceM, liftM, lateralM), focalLengthMm };
}

/** 電車の中心から見た点 [m]：前・左・レールからの高さ。 */
export type TrainPoint = readonly [ahead: number, left: number, up: number];
/**
 * 扉を開けたときの1カット。先頭の戸口の脇から振り返った画へ切り替え → ステップが出て片開きの戸が開き始めるのを、ごくゆっくり
 * 進みながら見せ → 立った人の目の高さのまま真ん中の戸まで歩き、両開きが開くのを見せ → 車体を見たまま後ろの戸の側へ回り込み、
 * 上がりながら、これから走る向きの俯瞰で終わる（2026-12-30 作者「真ん中まで歩き、車体方向を見ながらくるっと回って前向きの俯瞰に」
 * 「動き始めに後ろに引くのは不要、シンプルな動きに」）。前後には後ろへ進むだけで、戻らない。途中の点で止めない。
 * 採らなかった案：後ろの戸を過ぎるまで同じ高さで進んでから回る（同日作者「最後まで後ろへ行くと遅い」）、前の位置のまま上がって
 * 回る（真ん中の戸が開く所が小さい）、真ん中の戸から俯瞰へ画を切り替える、前へ下がって3つの戸を全部入れてから、上がりながら横を
 * 回る（同日作者「ぐるってねじりながら」）、運転席から外へ回り込んでから開ける（ステップが出る所を見逃す）、扉から降りて歩く
 * （電車を透かすか、変に見える）、まわりを1周する（冗長）。
 * 渋谷は、上がらずに終える。玉電ビルの中のホームなので、高く引くとカメラが壁の中へ入り、電車が隠れる。ホームの柱（面は左 2.5 m）と車体の
 * あいだを、柱から 0.3 m 以上離れて通る。
 * 歩道から乗る所（三軒茶屋の上り）は、沿道の家と電柱が近い。車体と電柱（左 約4 m）のあいだを通り、家の壁より内で終える。
 * 並びは、時刻 [s]・目の位置（前・左・高さ）・見ている点（同じ）・レンズ [mm]。
 */
const DOOR_SHOT = {
  tall: [
    [0, 10.8, 2.6, 2.02, 5.7, -0.3, -0.15, 12.2],
    [1.9, 10.35, 2.72, 2.02, 5.5, -0.2, -0.05, 12.1],
    [2.8, 9.2, 3.05, 2.01, 4.7, 0, 0.35, 12],
    [4.3, 5.9, 3.85, 2, 2, 0.5, 1.05, 12],
    [5.2, 3.6, 4.6, 2.35, 0.6, 0.3, 1.2, 12],
    [6.2, -2.5, 6.3, 4.1, -1, 0.1, 1.4, 13.5],
    [7.4, -16, 5.6, 9.2, -0.9, 0, 1.5, 19],
    [9.2, -33.52, 7.04, 14.63, -0.5, 0, 1.55, 27],
  ],
  wide: [
    [0, 10.8, 2.5, 2.02, 5.55, 0.08, -0.22, 16.8],
    [1.9, 10.35, 2.65, 2.02, 5.4, 0.1, -0.1, 16.6],
    [2.8, 9.2, 3, 2.01, 4.6, 0.2, 0.4, 16.2],
    [4.3, 5.9, 3.85, 2, 1.9, 0.6, 1.2, 15.5],
    [5.2, 3.6, 4.8, 2.3, 0.6, 0.4, 1.3, 15.5],
    [6.3, -1.8, 6.9, 3.7, -0.8, 0.1, 1.5, 18],
    [7.4, -8.6, 8.4, 5.9, -0.7, 0, 1.55, 23],
    [8.9, -15.29, 9.11, 7.81, -0.5, 0, 1.55, 27],
  ],
  kerbTall: [
    [0, 10.8, 2.5, 2.02, 5.7, -0.3, -0.15, 12.2],
    [1.9, 10.35, 2.55, 2.02, 5.5, -0.2, -0.05, 12.1],
    [2.8, 9.2, 2.7, 2.01, 4.6, 0, 0.35, 11.8],
    [4.3, 5.9, 2.85, 2, 2, 0.5, 1.1, 11.5],
    [5.3, 2.8, 2.95, 2.2, 0, 0.2, 1.3, 11.5],
    [6.4, -3.2, 3.9, 3.9, -1, 0.1, 1.4, 13],
    [7.6, -13, 4.7, 7.8, -0.9, 0, 1.5, 16.5],
    [9.4, -23.5, 5.2, 11.6, -0.5, 0, 1.55, 20],
  ],
  kerbWide: [
    [0, 10.8, 2.5, 2.02, 5.55, 0.08, -0.22, 16.8],
    [1.9, 10.35, 2.55, 2.02, 5.4, 0.1, -0.1, 16.6],
    [2.8, 9.2, 2.7, 2.01, 4.6, 0.2, 0.4, 16],
    [4.3, 5.9, 2.85, 2, 1.9, 0.6, 1.2, 15],
    [5.3, 2.8, 2.95, 2.2, 0, 0.3, 1.35, 14.5],
    [6.4, -3.2, 3.5, 3.6, -0.9, 0.1, 1.5, 16],
    [7.6, -10, 3.7, 6.2, -0.8, 0, 1.55, 19],
    [9.2, -17, 4, 8.2, -0.5, 0, 1.55, 22],
  ],
  shibuyaTall: [
    [0, 10.8, 2.3, 2, 5.89, -0.31, -0.1, 12.6],
    [1.2, 10.3, 2.35, 2.02, 5.5, -0.2, 0.1, 12.2],
    [2.1, 8.8, 2.4, 2.03, 4.4, 0, 0.5, 12],
    [3.6, 5.4, 2.25, 2.05, 1.6, 0.3, 1.1, 11.5],
    [4.8, 2.2, 2.1, 2.1, -0.8, 0.2, 1.3, 11],
    [6.2, -3, 2.1, 2.25, -0.9, 0.1, 1.4, 10.5],
    [7.7, -9.5, 2.08, 2.55, -0.5, 0, 1.4, 10.5],
    [9.2, -14, 2.05, 2.9, 0, 0, 1.4, 10.5],
  ],
  shibuyaWide: [
    [0, 10.8, 2.3, 2, 5.68, 0.13, -0.15, 17],
    [1.2, 10.3, 2.35, 2.02, 5.4, 0.1, 0.05, 16.6],
    [2.1, 8.8, 2.4, 2.03, 4.4, 0.2, 0.6, 16],
    [3.6, 5.4, 2.25, 2.05, 1.6, 0.4, 1.2, 14.5],
    [4.8, 2.2, 2.1, 2.1, -0.8, 0.3, 1.35, 13],
    [6.2, -3, 2.1, 2.25, -0.9, 0.1, 1.4, 13],
    [7.7, -9.5, 2.08, 2.55, -0.5, 0, 1.4, 15],
    [9.2, -14, 2.05, 2.9, 0, 0, 1.4, 18],
  ],
} as const satisfies Record<string, readonly PathKey[]>;
/** 点の前後で速さをならす幅 [s]。 */
const DOOR_SHOT_SPREAD_S = 0.22;
export type DoorShotId = keyof typeof DOOR_SHOT;
const SHOT_IDS = { street: ["tall", "wide"], kerb: ["kerbTall", "kerbWide"], shibuya: ["shibuyaTall", "shibuyaWide"] } as const;
export const doorShotFor = (tall: boolean, place: DoorPlace): DoorShotId => SHOT_IDS[place][tall ? 0 : 1];
/** カットの長さ [s]。 */
export const doorShotSeconds = (id: DoorShotId): number => DOOR_SHOT[id][DOOR_SHOT[id].length - 1][0];
const shotOf = (id: DoorShotId) => {
  const path = smoothPath(DOOR_SHOT[id], DOOR_SHOT_SPREAD_S);
  return (t: number): { eye: TrainPoint; look: TrainPoint; focalLengthMm: number } => {
    const [ahead, left, up, lookAhead, lookLeft, lookUp, focalLengthMm] = path(t);
    return { eye: [ahead, left, up], look: [lookAhead, lookLeft, lookUp], focalLengthMm };
  };
};
const SHOTS: Record<DoorShotId, ReturnType<typeof shotOf>> = { tall: shotOf("tall"), wide: shotOf("wide"), kerbTall: shotOf("kerbTall"), kerbWide: shotOf("kerbWide"), shibuyaTall: shotOf("shibuyaTall"), shibuyaWide: shotOf("shibuyaWide") };
/** カットの `t` 秒の、目の位置・見ている点・レンズ。 */
export const doorShotAt = (id: DoorShotId, t: number) => SHOTS[id](t);
/** 実際の追尾の構図へ寄せる割合。曲がった線路では、追尾の構図が少しずれる（cameraRig.ts）。カットの後ろの半分で寄せる。 */
export const doorShotSettle = (id: DoorShotId, t: number) => { const s = doorShotSeconds(id); return smootherstep((2 * t) / s - 1); };
/** ステップのまわりを明るくする割合（doorStepLight.ts）。人の目の高さで戸を見せるあいだ点け、上がるにつれて消す：残したまま
 * 車の列の上へ出ると、すぐ下を通る淡い色の車が白く飛んだ。渋谷はステップが出ないので点けない。 */
export const doorShotLight = (id: DoorShotId, t: number) => {
  if (id === "shibuyaTall" || id === "shibuyaWide") return 0;
  const u = Math.min(1, Math.max(0, (doorShotAt(id, t).eye[2] - 2.05) / 0.9));
  return 1 - u * u * (3 - 2 * u);
};

/**
 * 運転席で押してから、扉の弁を切り替えるまで待つ時間 [s]。画が替わったと分かってから、ステップが動き出す。弁を切り替えると
 * 先にステップが約 1 秒で出て、それから戸が開く。見せ方のための間で、実物の操作に基づく値ではない。
 */
export const DOOR_HOLD_S = 0.6;

/**
 * 扉のボタンを押したとき、弁を切り替えるまで待つ時間（模擬時間 [s]）。待つのは運転席から、閉まり切った扉を開ける
 * ときだけ。閉まりかけを開け直すときに待つと、戸が途中で止まって見える。扉は模擬時間で、カメラは実時間で動くので、
 * 早送りの倍率を掛けて、実時間で同じだけ待たせる。
 */
export function doorHoldFor(doors: DoorState, mode: CameraMode, timeScale: number) {
  return mode === "cab" && doorsClosed(doors) ? DOOR_HOLD_S * timeScale : 0;
}

/**
 * 扉を見せる切り替え。所の種類なら外のカットへ、`back` は運転席へ。どちらも途中の移動を見せずに替える。前は運転席から外へ
 * 回り込み、同じ道を戻っていて、ステップが出る所と戻る途中の車体の脇が見どころにならなかった。
 */
export type DoorGlide = DoorPlace | "back";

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
