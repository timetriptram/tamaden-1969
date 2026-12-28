/**
 * 片方の把手を入れたら、もう片方を戻す（2026-12-25 作者）。両方が入ったままだと、初めての人には、なぜ進まないのか・
 * どちらが効いているのかが分からない。実物の把手はひとりでに戻らない。運転士が片方を戻してからもう片方を扱う所を、
 * 画面が代わりにする。操作の手助けで、実車の再現ではない：1969年の再現としては、2つは連動しない（作者 2026-10-08、
 * REF-VEH-DEHA200-INTERIOR-LAYOUT の cab.brakeValve）。
 * - マスコンを上げる：ブレーキは切へ戻る（非常も解ける）。
 * - マスコンを下げる：ブレーキは緩めない。ブレーキが掛かっているなら、マスコンは断まで戻る（前の電車に追いついて
 *   ひとりでに非常が掛かったあと、▼ で非常が解けて走り出さないように）。
 * - ブレーキを掛ける：マスコンは断へ戻る。緩めただけではマスコンは動かない。
 * `brake` は、非常のとき 1 として渡す。
 */
export interface HandlePositions { power: number; brake: number }

export function coupleHandles(moved: "power" | "brake", to: number, now: HandlePositions): HandlePositions {
  if (moved === "brake") return { power: to > 0 ? 0 : now.power, brake: to };
  if (to > now.power) return { power: to, brake: 0 };
  return { power: now.brake > 0 ? 0 : to, brake: now.brake };
}
