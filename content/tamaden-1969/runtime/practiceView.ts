// ガイドの出だし（guideOpening.ts）のカメラを動かす。動きは追尾の前後の切り替えと同じ（cameraSwing.ts）で、乗る人がなぞったら、そこで
// 手に渡す。回すのは、渋谷で止まって札の操作を待つあいだだけ。視点も向きも、乗る人が替えるまで替えない（2026-12-28 作者「視点は明示的に
// ボタンのガイドを出して作者に」「勝手に操作しないで」）。前は、1969年へ替わると運転席へ移し、見回したあとは正面へ戻し、
// 道玄坂上のカーブでは外からのカメラを寄せていた。
import { useEffect, useRef, useState, type RefObject } from "react";
import { wrapAngle } from "./cameraSwing.ts";
import type { Beat, FollowAim, OpeningPart } from "./guideOpening.ts";
import { MARK_CITY_EAST_M } from "./practiceRoute.ts";
import { DOWN } from "./runDirection.ts";
import type { RuntimeControls } from "./runtimeControls.ts";

/** 出だしを見せるのは、渋谷のホームで止まって、電車を後ろから追う視点にいるときだけ。見回す歩・玉電ビルの正面で 1969 を押す歩・押したあとで分かれる。 */
export function openingPart(now: { step: string | null; praise: boolean; again: boolean; following: boolean; standing: boolean; trainCentreM: number; direction: number }): OpeningPart | null {
  const waiting = (now.step === "turn" || now.step === "year" || (now.step === "cab" && !now.praise)) && now.following && now.standing && now.direction === DOWN && now.trainCentreM < MARK_CITY_EAST_M;
  if (!waiting) return null;
  if (now.step === "cab") return "ready";
  if (now.step === "turn") return now.praise ? "now" : "before";
  return now.praise ? "after" : now.again ? "again" : "now";
}

/** これより正の側か、1周の向こう（−π より負の側）を向いている人は、近い側から回す [rad]。自分で見回した人（2026-12-28 から、押す前に見回してもらう）を、大きく逆へ振り回さない。なぞった向きは畳まれずにたまる（pointerInput.ts）。 */
const NEAR_SIDE_YAW = 0.5;
/**
 * 場面の構図へ、今の向きから回る先。着いた向きは ±π に畳まれる（cameraRig.ts）ので、街まで回った人（正の側にいる）も、近い側から回して
 * 1周させない。
 */
export const beatAim = ({ aim }: Pick<Beat, "aim">, yaw: number): FollowAim | null =>
  !aim ? null : { yaw: yaw > NEAR_SIDE_YAW || yaw < -Math.PI ? yaw + wrapAngle(aim.yaw - yaw) : aim.yaw, pitch: aim.pitch, zoom: aim.zoom };

/** 乗る人がなぞって、回り込みを手に取ったか。 */
const taken = ({ followSwing, followZoom, orbit }: RuntimeControls, aim: FollowAim) =>
  followSwing === null && (Math.abs(followZoom - aim.zoom) > 0.01 || Math.abs(wrapAngle(orbit.yaw - aim.yaw)) > 0.01);

/** 前の場面の回り込みが着いたかを見る間隔 [ms]。 */
const ARRIVE_CHECK_MS = 100;

/** 場面の構図へ回す。`missed` は、乗る人が手に取っていて、引いた画にならなかった。`arriving` は、触っても止まらない動きの途中。 */
export function usePracticeView(controlsRef: RefObject<RuntimeControls>, beat: Beat | null, rear: boolean, swingFollow: (aim: FollowAim, seconds: number, held?: boolean) => void) {
  const aimed = useRef<FollowAim | null>(null);
  const [missed, setMissed] = useState(false);
  const [arriving, setArriving] = useState(false);
  useEffect(() => {
    if (!arriving) return;
    // 着いたかは、場面の時間でなくカメラで見る。重い端末では遅れる。
    const timer = window.setInterval(() => { if (!controlsRef.current.followSwing?.held) setArriving(false); }, ARRIVE_CHECK_MS);
    return () => window.clearInterval(timer);
  }, [arriving, controlsRef]);
  useEffect(() => {
    const controls = controlsRef.current;
    const last = aimed.current;
    if (beat?.id === "tower" || beat?.id === "town") setMissed(last === null || taken(controls, last));
    if (!beat) {
      // 札を離れたら、ガイドが回していた分だけを止める。
      if (last && controls.followSwing?.to === last) controls.followSwing = null;
      aimed.current = null;
      return;
    }
    // 乗る人が選んだ向きへ回っている途中には、割り込まない。
    if (!last && controls.followSwing) return;
    // 街が替わる所では、カメラを止める。押す前に見回した人も、その構図から次の場面へ回る（見回してもらったのはガイドなので、手に取ったとは見ない）。
    const looked = beat.id === "now" && last !== null;
    if (beat.id === "hush" || looked) {
      controls.followSwing = null;
      aimed.current = { yaw: controls.orbit.yaw, pitch: controls.orbit.pitch, zoom: controls.followZoom };
      if (!looked) return;
    }
    // 手に取った人の構図は動かさない。
    const aim = beatAim(beat, controls.orbit.yaw);
    if (!beat.aim || !aim || (!looked && last && taken(controls, last))) return;
    // 札が替わっても行き先が同じなら、回っている途中のまま続ける。
    const same = !looked && last && controls.followSwing && last.zoom === aim.zoom && Math.abs(wrapAngle(last.yaw - aim.yaw)) < 1e-6;
    if (same) return;
    const { seconds } = beat.aim;
    const go = () => {
      // 着いた向きは ±π に畳まれるので、回し始めるときの向きから決める。
      const to = beatAim(beat, controls.orbit.yaw) ?? aim;
      aimed.current = to;
      // 前から見る向きへ替えた人は、その回り込み（changeFollowPreset）に任せる。後ろへ戻すと、ボタンの言う向きと逆になる。
      if (controls.cameraMode !== "follow" || !rear) return;
      swingFollow(to, seconds, beat.held);
      if (beat.held) setArriving(true);
    };
    // 重い端末では、回り込みが場面の時間より遅れる。引き終わらないうちに、ゆっくり回る場面へ替えない。
    if ((beat.id !== "town" && beat.id !== "wait" && beat.id !== "drift") || !last || !controls.followSwing) { go(); return; }
    const timer = window.setInterval(() => {
      if (controls.followSwing) return;
      window.clearInterval(timer);
      if (!taken(controls, last)) go();
    }, ARRIVE_CHECK_MS);
    return () => window.clearInterval(timer);
  }, [beat, rear, controlsRef, swingFollow]);
  return { missed: missed && (beat?.id === "tower" || beat?.id === "town"), arriving };
}
