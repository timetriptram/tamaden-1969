/*
 * 心皿まわりのすき間（2026-12-30、作者「心皿まわりとかはガタはあるのでは」）。three.js には依存しない。
 *
 * 車体を引く力も止める力も、台車のまくらばりと心皿を通る。そこにはすき間があり、すき間の中では
 * 力が伝わらない。だから、台車が動き出しても車体はその場に残り、すき間が詰まった時に当たって
 * 引かれる。止まる時は、車体だけが行き過ぎて反対側へ当たり、戻る。軸はりや牽引リンクで台車と
 * 車体をすき間なくつなぐ今のボルスタレス台車には、この動きは無い。
 *
 *   前の端台車 ─(すき間)─ 前の車体 ─(すき間・重い摩擦)─ 後ろの車体 ─(すき間)─ 後ろの端台車
 *
 * 端台車は電動機とブレーキを持ち、距離程のとおりに動くとする（運転のモデルの答えが正）。
 * 2つの車体が、そこからどれだけ前後へずれるかを積み上げる。端台車では、車体の重さは枕ばねが
 * 受け、心皿は前後の力だけを受けるので、軽く滑ってすき間の端まで動く。連接台車の心皿は、
 * 両車体の重さを直に受けて摩擦が大きい。だから連接台車は車体と一緒に動くと見て、重さは車体に
 * 含め、前後の車体は、その摩擦を越えた分だけ離れたり寄ったりする。
 * すき間が詰まった先は、軸箱のゴムの弾みと減衰。摩擦があるので、ずれは真ん中へ戻り切らず、
 * 次に動くときの当たり方は、前の止まり方で変わる。
 *
 * 値はどれも置いた値（`REF-VEH-DEHA200-PERFORMANCE` の `ride.pivotSlack`）。
 */
import vehicle from "../reference/annotations/REF-VEH-DEHA200-PERFORMANCE.json" with { type: "json" };

const SLACK = vehicle.ride.pivotSlack;
const HALF_GAPS_M = SLACK.gaps_m.value.map((gapM) => gapM / 2);
const STOP_RAD_S = 2 * Math.PI * SLACK.stopFrequencyHz.value;
const STOP_DAMPING = 2 * SLACK.stopDampingRatio.value * STOP_RAD_S;
const SHEAR = (2 * Math.PI * SLACK.springShearFrequencyHz.value) ** 2;
const FRICTIONS_MS2 = SLACK.friction_ms2.value;
/** 摩擦の向きが入れ替わる速さの幅（m/s）。これより遅い所は、止まっているのと同じ。 */
const FRICTION_SPEED_MS = 0.004;
/** これより遅い当たりは音にしない（m/s）。 */
const AUDIBLE_MS = 0.004;
/** 当たりは短いので、運転の1 step をさらに割って積み上げる。 */
const SUBSTEPS = 8;

/** 台車から見た前後のずれ（m、距離程の増える向きが正）と、その速さ。 */
interface Offset { at: number; rate: number }
/** 順に：前の端台車と前の車体、前後の車体（連接台車の上）、後ろの端台車と後ろの車体。 */
export type Joint = 0 | 1 | 2;
export interface PivotSlack { front: Offset; rear: Offset; touching: number[] }
/** すき間が詰まって当たった1回。`atS` は step の始めからの秒。 */
export interface PivotKnock { joint: Joint; speedMs: number; atS: number }

export const restingSlack = (): PivotSlack => ({ front: { at: 0, rate: 0 }, rear: { at: 0, rate: 0 }, touching: [0, 0, 0] });

/** すき間の先で受ける力（車体の重さあたり、m/s²）。押すだけで、引き止めはしない。 */
function stopForce(gapM: number, rateMs: number, halfGapM: number) {
  const over = Math.abs(gapM) - halfGapM;
  if (over <= 0) return 0;
  const side = Math.sign(gapM);
  return -side * Math.max(0, STOP_RAD_S * STOP_RAD_S * over + STOP_DAMPING * side * rateMs);
}
const slide = (rateMs: number, frictionMs2: number) => -frictionMs2 * Math.max(-1, Math.min(1, rateMs / FRICTION_SPEED_MS));

/**
 * `dt` 秒だけ進める。`accelerationMs2` は端台車の加速度（距離程の増える向きが正）。
 * 前後の車体の加速度の平均（地面から見た値）と、起きた当たりを返す。
 */
export function stepPivotSlack(slack: PivotSlack, accelerationMs2: number, dt: number) {
  const { front, rear, touching } = slack;
  const h = dt / SUBSTEPS;
  const knocks: PivotKnock[] = [];
  const frontRate = front.rate;
  const rearRate = rear.rate;
  for (let i = 0; i < SUBSTEPS; i += 1) {
    const gaps = [front.at, front.at - rear.at, rear.at];
    const rates = [front.rate, front.rate - rear.rate, rear.rate];
    const force = gaps.map((gapM, joint) => {
      const half = HALF_GAPS_M[joint];
      const side = Math.abs(gapM) > half ? Math.sign(gapM) : 0;
      if (side !== 0 && side !== touching[joint] && Math.abs(rates[joint]) > AUDIBLE_MS) {
        knocks.push({ joint: joint as Joint, speedMs: Math.abs(rates[joint]), atS: i * h });
      }
      // 離れたと数えるのは、すき間の半分より戻ってから。当たったままの細かい震えを、何度も数えない。
      if (side !== 0) touching[joint] = side;
      else if (Math.abs(gapM) < half / 2) touching[joint] = 0;
      return stopForce(gapM, rates[joint], half) + slide(rates[joint], FRICTIONS_MS2[joint]);
    });
    front.rate += (force[0] + force[1] - SHEAR * front.at - accelerationMs2) * h;
    rear.rate += (force[2] - force[1] - SHEAR * rear.at - accelerationMs2) * h;
    front.at += front.rate * h;
    rear.at += rear.rate * h;
  }
  return {
    frontAccelerationMs2: accelerationMs2 + (front.rate - frontRate) / dt,
    rearAccelerationMs2: accelerationMs2 + (rear.rate - rearRate) / dt,
    knocks,
  };
}
