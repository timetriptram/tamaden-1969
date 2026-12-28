// 5 秒戻す（同日 10 秒から 5 秒へ）。
//
// 右上の再生ボタンの左のボタンを1回押すと 5 秒、2回で 10 秒、3回で 15 秒前の運転の状態へ戻る。
// 記録が足りなくて戻れないときは、何もしない（端まで戻ったりしない）。
//
// 何秒を戻すか：見ていた時間（走っている間の実時間）。時間倍率 ×8 で走っていれば、模擬時計では
// 40 秒ぶん戻る。一時停止の間は時計が進まないので、止めて話してから押しても、止める前の 5 秒へ戻る。
//
// 何を戻すか：運転の状態（位置・速度・向き・戸・非常・追突の記録）、運動（tractionModel）、運転整理と
// 対向列車（simulationStep の snapshot）、主幹制御器とブレーキ弁。道路の車は運転の時計の関数なので、
// 時計が戻れば一緒に戻る。戻さないのは、一時停止か走っているか・時間倍率・視点とカメラ（乗る人が今
// 選んでいる物）。電車に付いた視点は電車と一緒に戻る。
//
// メモリ：0.5 秒おきに1つ、60 秒ぶん（121 個）までしか持たない。1つは数 KB で、古い物から捨てる。
// 戻したら、その先の記録は捨てる（もう一度押すと、さらに 5 秒前へ）。
import type { SimulationState, SimulationStepperSnapshot } from "./simulationStep.ts";
import type { TractionState } from "./tractionModel.ts";

/** 1回押して戻る時間（s）。 */
export const REWIND_STEP_S = 5;
/** 何秒おきに残すか（s）。戻る時間はこの分だけ長くなることがある（5〜5.5 秒）。 */
export const REWIND_SAMPLE_S = 0.5;
/** どこまで戻れるか（s）。12 回ぶん。 */
export const REWIND_KEEP_S = 60;

export type RewindPoint = {
  /** 見ていた時間の時計（s）。 */
  playS: number;
  sim: SimulationState;
  traction: TractionState;
  stepper: SimulationStepperSnapshot;
  powerNotch: number;
  brakeCommand: number;
};

export type RewindCapture = () => Omit<RewindPoint, "playS">;

const EPSILON_S = 1e-6;

export function createRewindHistory({ sampleS = REWIND_SAMPLE_S, keepS = REWIND_KEEP_S } = {}) {
  const capacity = Math.ceil(keepS / sampleS) + 1;
  const points: RewindPoint[] = [];
  let playS = 0;

  return {
    /**
     * 描画ループ：運転を進めたあとに毎 frame 呼ぶ。`playedS` は、この frame で走っていた実時間
     * （一時停止の間は 0）。前に残してから `sampleS` 経っていれば、`capture` で今の状態を残す。
     */
    note(playedS: number, capture: RewindCapture) {
      if (Number.isFinite(playedS) && playedS > 0) playS += playedS;
      const last = points.at(-1);
      if (last && playS - last.playS < sampleS - EPSILON_S) return;
      points.push({ playS, ...capture() });
      if (points.length > capacity) points.shift();
    },
    /** `stepS` 秒前へ戻れるか。 */
    canRewind(stepS = REWIND_STEP_S) {
      return points.length > 0 && points[0].playS <= playS - stepS + EPSILON_S;
    },
    /**
     * `stepS` 秒前（か、その少し前）の状態を返し、その先の記録を捨てる。戻れなければ null で、
     * 記録も時計も変えない。返す値は写しなので、呼ぶ側がそのまま運転の状態に入れてよい。
     */
    rewind(stepS = REWIND_STEP_S): RewindPoint | null {
      const target = playS - stepS + EPSILON_S;
      let index = -1;
      for (let i = points.length - 1; i >= 0; i -= 1) {
        if (points[i].playS <= target) { index = i; break; }
      }
      if (index < 0) return null;
      const point = points[index];
      points.length = index + 1;
      playS = point.playS;
      return structuredClone(point);
    },
    get size() { return points.length; },
    get playS() { return playS; },
  };
}

export type RewindHistory = ReturnType<typeof createRewindHistory>;
