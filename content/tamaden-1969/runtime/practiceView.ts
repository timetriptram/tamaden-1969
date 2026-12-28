// ガイドの出だし（guideOpening.ts）のカメラを動かす。動きは追尾の前後の切り替えと同じ（cameraSwing.ts）で、乗る人がなぞったら、そこで
// 手に渡す。回すのは、渋谷で止まって札の操作を待つあいだだけ。視点も向きも、乗る人が替えるまで替えない（2026-12-28 作者「視点は明示的に
// ボタンのガイドを出して作者に」「勝手に操作しないで」）。前は、1969年へ替わると運転席へ移し、見回したあとは正面へ戻し、
// 道玄坂上のカーブでは外からのカメラを寄せていた。
import { useEffect, useRef, useState, type RefObject } from "react";
import { wrapAngle } from "./cameraSwing.ts";
import type { Beat, FollowAim, OpeningPart } from "./guideOpening.ts";
import { MARK_CITY_EAST_M, OHASHI_DEPOT_YARD } from "./practiceRoute.ts";
import { DOWN } from "./runDirection.ts";
import type { RuntimeControls } from "./runtimeControls.ts";

/** 出だしを見せるのは、渋谷のホームで止まって、電車を後ろから追う視点にいるときだけ。1969 を押す前と後で分かれる。 */
export function openingPart(now: { step: string | null; praise: boolean; again: boolean; following: boolean; standing: boolean; trainCentreM: number; direction: number }): OpeningPart | null {
  const waiting = (now.step === "year" || (now.step === "cab" && !now.praise)) && now.following && now.standing && now.direction === DOWN && now.trainCentreM < MARK_CITY_EAST_M;
  return !waiting ? null : now.step === "cab" ? "ready" : now.praise ? "after" : now.again ? "again" : "before";
}

/**
 * 場面の構図へ、今の向きから回る先。着いた向きは ±π に畳まれる（cameraRig.ts）ので、街まで回った人（正の側にいる）は、近い側から回して
 * 1周させない。
 */
export const beatAim = ({ aim }: Pick<Beat, "aim">, yaw: number): FollowAim | null =>
  !aim ? null : { yaw: yaw > Math.PI / 2 ? yaw + wrapAngle(aim.yaw - yaw) : aim.yaw, pitch: aim.pitch, zoom: aim.zoom };

/** 乗る人がなぞって、回り込みを手に取ったか。 */
const taken = ({ followSwing, followZoom, orbit }: RuntimeControls, aim: FollowAim) =>
  followSwing === null && (Math.abs(followZoom - aim.zoom) > 0.01 || Math.abs(wrapAngle(orbit.yaw - aim.yaw)) > 0.01);

/** 前の場面の回り込みが着いたかを見る間隔 [ms]。 */
const ARRIVE_CHECK_MS = 100;

/** 場面の構図へ回す。乗る人が手に取っていて、引いた画にならなかったら真を返す。 */
export function usePracticeView(controlsRef: RefObject<RuntimeControls>, beat: Beat | null, rear: boolean, swingFollow: (aim: FollowAim, seconds: number) => void) {
  const aimed = useRef<FollowAim | null>(null);
  const [missed, setMissed] = useState(false);
  useEffect(() => {
    const controls = controlsRef.current;
    const last = aimed.current;
    if (beat?.id === "town") setMissed(last === null || taken(controls, last));
    if (!beat) {
      // 札を離れたら、ガイドが回していた分だけを止める。
      if (last && controls.followSwing?.to === last) controls.followSwing = null;
      aimed.current = null;
      return;
    }
    // 乗る人が選んだ向きへ回っている途中には、割り込まない。
    if (!last && controls.followSwing) return;
    // 札を待たずに押した人でも、街が替わる所ではカメラを止める。止めた構図から、次の場面へ回る。
    if (beat.id === "hush" && controls.followSwing) {
      controls.followSwing = null;
      aimed.current = { yaw: controls.orbit.yaw, pitch: controls.orbit.pitch, zoom: controls.followZoom };
      return;
    }
    // 手に取った人の構図は動かさない。
    const aim = beatAim(beat, controls.orbit.yaw);
    if (!beat.aim || !aim || (last && taken(controls, last))) return;
    // 札が替わっても行き先が同じなら、回っている途中のまま続ける。
    const same = last && controls.followSwing && last.zoom === aim.zoom && Math.abs(wrapAngle(last.yaw - aim.yaw)) < 1e-6;
    if (same) return;
    const { seconds } = beat.aim;
    const go = () => {
      // 着いた向きは ±π に畳まれるので、回し始めるときの向きから決める。
      const to = beatAim(beat, controls.orbit.yaw) ?? aim;
      aimed.current = to;
      // 前から見る向きへ替えた人は、その回り込み（changeFollowPreset）に任せる。後ろへ戻すと、ボタンの言う向きと逆になる。
      if (controls.cameraMode === "follow" && rear) swingFollow(to, seconds);
    };
    // 重い端末では、回り込みが場面の時間より遅れる。引き終わらないうちに、ゆっくり回る場面へ替えない。
    if (beat.id !== "town" || !last || !controls.followSwing) { go(); return; }
    const timer = window.setInterval(() => {
      if (controls.followSwing) return;
      window.clearInterval(timer);
      if (!taken(controls, last)) go();
    }, ARRIVE_CHECK_MS);
    return () => window.clearInterval(timer);
  }, [beat, rear, controlsRef, swingFollow]);
  return missed && beat?.id === "town";
}

/** これより背の低い画面（横向きのスマホ）では、奥の車庫が上のボタンに隠れるので、もっと上から遠く見る [px]。 */
const SHORT_SCREEN_PX = 501;
/** 車庫の正面からさらに回る角度 [rad]。正面からだと、沿道の家が線路の扇を隠す。 */
const PAST_YARD_YAW = 0.35;
/**
 * 大橋の車庫を外から見る構図。電車をはさんで車庫の反対の側へ回り、見下ろす。同じ構図のまま2025年へ替えると、車庫の所に大橋ジャンクションの
 * 輪が見える（2026-12-28 に2025年と1969年で撮り比べた。車庫の側からは、手前の輪の壁と家並みに隠れる。運転席からは、左を向いても窓枠と
 * 沿道の家に隠れる）。止まった所で車庫の向きが違うので、向きはそこから決める。
 */
export const depotAim = (trainCentreM: number, screenHeightPx: number): FollowAim => ({
  yaw: -Math.atan2(OHASHI_DEPOT_YARD.leftM, OHASHI_DEPOT_YARD.routeM - trainCentreM) - PAST_YARD_YAW,
  ...(screenHeightPx < SHORT_SCREEN_PX ? { pitch: 0.5, zoom: 8 } : { pitch: 0.3, zoom: 6 }),
});
const DEPOT_SWING_S = 3;

/** 乗る人が追尾を選んだら、そこから車庫の見える所まで1度だけ引く。そのあとは、年代を替えても動かさない（同じ構図で見比べる）。 */
export function useDepotView(showing: boolean, trainCentreM: number, swingFollow: (aim: FollowAim, seconds: number) => void) {
  const at = useRef(trainCentreM);
  useEffect(() => { at.current = trainCentreM; });
  useEffect(() => { if (showing) swingFollow(depotAim(at.current, window.innerHeight), DEPOT_SWING_S); }, [showing, swingFollow]);
}
