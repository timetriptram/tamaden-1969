// ガイドで初めて運転席へ行くときの、引いた街から渋谷のホームへ降りて乗るムービー（2026-12-30 作者「引きの画からホームまで
// ズームして、そこから歩いていくみたいに連続的に」「線路の真ん中をなんとなく通る感じで改札口に降りていく」「右回りで回り込む」
// 「車体の方を見ながら」）。視点のボタンで運転席を選ぶと、いまの画から2本の線路の真ん中に沿って改札口の前まで降り、電車の後ろを
// 右回りに回ってホームへ出て、車体を見ながら歩き、開いた前の1枚戸から乗って運転台に着く。乗る人が選んだ行き先へ連れて行くだけで、
// 勝手には始まらない。画面を触るかキーを押すと、すぐ運転席へ移る。ガイドの外と2度目からは、ふだんの切り替えのまま。
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { smoothPath, type PathKey } from "./cameraPath.ts";
import type { TrainPoint } from "./doorView.ts";
import { shutDoorsAtOnce } from "./doorControl.ts";
import type { RuntimeControls } from "./runtimeControls.ts";

/** 引きの画とは違う所を見ていた人に、画を替える前に暗くなる長さと、明るくなる長さ [s]。 */
const FADE_OUT_S = 0.3;
const FADE_IN_S = 0.45;
/**
 * 道の点：時刻 [s]・前・左・レールからの目の高さ [m]・向き（左が正）・上下 [°]・レンズ [mm]。電車の中心が原点。始まりは、ガイドが
 * 1969年の街を見せる構図（guideOpening.ts）で、実際には押したときの画に置き換える。2本の線路の真ん中は、駅のまわりで左 −1.4 m。
 * 車体の脇だけは、当たらないように少し離れる。改札の台（いちばん近い南の列で前 −20 m、線路の正面の列で −23 m あたり）の手前を、電車の後ろの中心に寄せた半円で回る。
 * 向きは、止めずに右へ回り切る（−171° → −388°）。車体の脇からは線路の真ん中より右へふくらみ、電車のほうを向いたまま頭（渋谷の側の端）を
 * 回る。ホームの南の柱（面は左 2.5 m）からは 0.3 m 以上離れる（2026-12-30 作者「壁を向かずに電車の頭を見ながら回れないか」「電車が視界に入る時間をながく」）。前は進む先を向いていて、回るあいだの
 * 約2.5秒、改札の柵と壁だけが写った。1枚戸（中心は前 8.77 m）の前で電車を向いてから入り、中で前へ向き直る。
 * 終わりは運転席の視点（CAB_VIEWPOINT と、その既定の俯きとレンズ）そのもの。
 */
const WALK: readonly PathKey[] = [
  [0, 244.4, 37.6, 97.2, -171.3, -21.3, 27],
  [0.95, 165, 12.5, 44, -170, -17, 28],
  [1.7, 92, 0.8, 16, -174.5, -10.5, 26],
  [2.4, 50, -1.5, 7.6, -178.5, -7.5, 21],
  [3.1, 26, -1.8, 4.5, -181, -7, 17.5],
  [4, 12, -2.3, 3.3, -186, -7, 15],
  [5.2, 0.5, -2.7, 2.7, -197, -6, 14],
  [6.3, -6.4, -3, 2.4, -223, -5.5, 13],
  [7.1, -10, -3, 2.25, -263, -5.5, 12.4],
  [7.8, -12.7, -2.65, 2.12, -308, -5, 12],
  [8.5, -14.7, -1.65, 2.05, -339, -4.5, 12],
  [9.2, -15.45, -0.2, 2.03, -359, -4, 12],
  [9.9, -14.85, 1.3, 2.03, -373.5, -3.5, 12],
  [10.7, -13, 2.1, 2.03, -381, -3, 12.8],
  [11.8, -8, 2.1, 2.03, -385, -3, 13.6],
  [13.9, 5.2, 2.12, 2.03, -388, -4, 14.4],
  [14.8, 8.3, 2.3, 2.03, -420, -10, 14],
  [15.5, 8.8, 1.7, 2.05, -446, -14, 13],
  [16.3, 8.8, 0.7, 2.13, -438, -12, 13],
  [17.2, 9.1, 0.5, 2.13, -390, -14, 12],
  [18.1, 9.5, 0.58, 2.12, -360, -18, 12],
];
/** 点の前後で速さをならす幅 [s]。 */
const WALK_SPREAD_S = 0.3;
export const WALK_S = WALK[WALK.length - 1][0];
/** 引きの画とは違う所を見ていた人が、暗転のあとに入る時刻 [s]。駅が目の前に見える、線路の上。 */
const WALK_ENTRY_S = 2.4;
/** 前の扉を開け始める時刻と、車内に入ったあとで閉める時刻 [s]。 */
export const WALK_OPEN_S = 11.1;
export const WALK_SHUT_S = 16.9;

/** 押したときの画。`WALK` の点と同じ並びで、時刻は 0。 */
export type WalkStart = readonly [t: 0, ahead: number, left: number, up: number, yaw: number, pitch: number, focalLengthMm: number];
/** 押したときの画から、暗くせずにそのまま降りていけるか。ガイドが見せた構図の近くにいる人だけ：ほかの向きからだと建物の中を通る。 */
export function walkDivesFrom([, ahead, left, up, yaw]: WalkStart) {
  const [, atAhead, atLeft, atUp, atYaw] = WALK[0];
  return Math.hypot(ahead - atAhead, left - atLeft, up - atUp) < 60 && Math.abs(yaw - atYaw) < 20;
}

/** 道が電車の屋根より低い範囲の両端（電車の中心から前と後ろ [m]）に、隣の電車の長さの半分を足した、隣が空いていてほしい範囲。 */
const NEIGHBOUR_AHEAD_M = 40;
const NEIGHBOUR_BEHIND_M = 27;
/** 隣の線に電車が居て、道をふさいでいるか。行き先を上りにして戻した人の隣には、別の編成が停まる（trainService.ts の rephaseAround）。 */
export const walkBlocked = (others: readonly { distanceM: number; lateralM: number }[], centreM: number, lateralM: number) =>
  others.some((other) => other.lateralM !== lateralM && other.distanceM - centreM < NEIGHBOUR_AHEAD_M && centreM - other.distanceM < NEIGHBOUR_BEHIND_M);

export interface WalkShot { eye: TrainPoint; yaw: number; pitch: number; focalLengthMm: number }
/** 始めから `t` 秒の、目の位置・向き [rad]・レンズを返す道。`start` は押したときの画（暗転から入る人は無し）。 */
export function guideWalkPath(start: WalkStart | null): (t: number) => WalkShot {
  const path = smoothPath(start ? [start, ...WALK.slice(1)] : WALK, WALK_SPREAD_S);
  return (t) => {
    const [ahead, left, up, yaw, pitch, focalLengthMm] = path(t);
    return { eye: [ahead, left, up], yaw: (yaw * Math.PI) / 180, pitch: (pitch * Math.PI) / 180, focalLengthMm };
  };
}

/** 道の途中。時計はカメラ（cameraRig.ts）が進める。`dives` は、押したときの画から暗転せずに降りる途中か（カメラが始めのコマで決める）。 */
export interface GuideWalk { elapsedS: number; dives: boolean | null }
/** カメラが始めのコマで決めた後の時計。暗転する人は、負の時刻のあいだ、押したときの画のまま暗くなる。 */
export const walkClockFrom = (dives: boolean): GuideWalk => ({ elapsedS: dives ? 0 : -FADE_OUT_S, dives });
/** 時計を進める。暗転し切ったら、道の途中から入る。 */
export function stepWalk(walk: GuideWalk, deltaS: number) {
  const wasDark = walk.elapsedS < 0;
  walk.elapsedS += deltaS;
  if (wasDark && walk.elapsedS >= 0) walk.elapsedS = WALK_ENTRY_S;
}

/** 幕の濃さ（0〜1）。 */
export function walkCurtain({ elapsedS, dives }: GuideWalk) {
  if (dives !== false) return 0;
  return Math.min(1, Math.max(0, elapsedS < 0 ? 1 + elapsedS / FADE_OUT_S : 1 - (elapsedS - WALK_ENTRY_S) / FADE_IN_S));
}

/** 歩くムービーを始める・飛ばす・終える。時計はカメラ（cameraRig.ts）が進め、着いたら `controls.walk` を消す。 */
export function useGuideWalk(controlsRef: RefObject<RuntimeControls>) {
  const [walking, setWalking] = useState(false);
  const curtainRef = useRef<HTMLDivElement>(null);
  /** 1度見せたら、もう出さない。 */
  const walked = useRef(false);
  const start = useCallback(() => {
    const controls = controlsRef.current;
    walked.current = true;
    controls.walk = { elapsedS: 0, dives: null };
    setWalking(true);
  }, [controlsRef]);
  useEffect(() => {
    if (!walking) return;
    const controls = controlsRef.current;
    let frame = 0;
    const watch = () => {
      if (!controls.walk) { setWalking(false); return; }
      if (curtainRef.current) curtainRef.current.style.opacity = String(walkCurtain(controls.walk));
      const { elapsedS } = controls.walk;
      if (elapsedS >= WALK_OPEN_S) Object.assign(controls.sim.doors, elapsedS < WALK_SHUT_S ? { command: "open", holdS: 0 } : { command: "closed" });
      frame = window.requestAnimationFrame(watch);
    };
    const skip = (event: Event) => {
      if ((event as KeyboardEvent).repeat) return;
      controls.walk = null;
      shutDoorsAtOnce(controls.sim.doors);
    };
    watch();
    window.addEventListener("pointerdown", skip, true);
    window.addEventListener("keydown", skip, true);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("pointerdown", skip, true);
      window.removeEventListener("keydown", skip, true);
      controls.walk = null;
      controls.sim.doors.command = "closed";
    };
  }, [walking, controlsRef]);
  return { walking, walked, start, curtainRef };
}
