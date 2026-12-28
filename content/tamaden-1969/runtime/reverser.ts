// 主幹制御器の左の、前後のレバー（逆転器）。停留場を行き過ぎたとき、同じ線路のまま後ろへ動いて直すのに使う（2026-12-25 作者）。
// 行き先を替える（反対の運転台へ移り、反対の線路に立つ、runDirection.ts の向き）のとは別で、運転台も線路も替わらない。
import { DOOR_STANDSTILL_KMH } from "./doorControl.ts";
import { DOWN, RUN_END_M, type RunDirection } from "./runDirection.ts";

/**
 * 1＝前、-1＝後。実物の「断」は通り過ぎるだけで、止まる位置にしない：断に残ると、マスコンを入れても動かず、
 * 初めての人にはなぜ進まないのかが分からない。
 */
export type ReverserPosition = 1 | -1;

/** 動く向き（距離程の増える向きが 1）。レバーが無かったころの動画の記録（filmTape.ts）は、前として読む。 */
export const travelSign = (sim: { direction: RunDirection; reverser?: ReverserPosition }) => (
  (sim.direction * (sim.reverser ?? 1)) as RunDirection
);

/** 運転台の後ろの側の、線路の端に居るか。 */
export const atRearEnd = (distanceM: number, direction: RunDirection) => (
  direction === DOWN ? distanceM <= 0 : distanceM >= RUN_END_M
);

export type ReverserBlock = "moving" | "brake" | "end";

/**
 * レバーを `to` へ動かせない理由。動かせるなら null。動かせるのは、止まっていて、ブレーキが掛かっているとき
 * （2026-12-25 作者）。
 */
export function reverserBlock(
  to: ReverserPosition,
  now: { speedKmh: number; brakeCommand: number; emergency: boolean; distanceM: number; direction: RunDirection },
): ReverserBlock | null {
  if (now.speedKmh >= DOOR_STANDSTILL_KMH) return "moving";
  if (!now.emergency && now.brakeCommand <= 0) return "brake";
  if (to === -1 && atRearEnd(now.distanceM, now.direction)) return "end";
  return null;
}
