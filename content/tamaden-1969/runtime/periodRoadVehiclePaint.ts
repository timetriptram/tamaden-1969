// 道路の車の塗色（Review 3、2026-10-28 作者承認）。
//
// 型ごとに塗りの組（自家用車・軽・トラック・タクシー・バス）があり、組の中の
// 塗りを重みで引く。引く値は配置（period-traffic-1969.json）の paint で、
// 0〜999の一様な乱数なので、重みの累積に (paint + 0.5) / 1000 を当てれば
// 台数が増えるほど重みの比に近づき、同じ配置からはいつも同じ色になる。
import periodRoadVehicleDocument from "../data/vehicles/period-road-vehicles.json" with { type: "json" };

/** 路面から fromM〜toM の高さを colour で塗る側面の帯。wrapsEnds なら前後の面へも回す。 */
export type LiveryBand = Readonly<{ fromM: number; toM: number; colour: string; wrapsEnds?: boolean }>;
export type Livery = Readonly<{ id: string; name: string; body: string; bands?: readonly LiveryBand[]; weight: number }>;

const paint = periodRoadVehicleDocument.placement.paint as Readonly<{
  byType: Readonly<Record<string, string>>;
  liveries: Readonly<Record<string, readonly Livery[]>>;
}>;

/** 型（`sedan-mid/taxi` のような派生を含む）の塗りの組。 */
export function liveriesFor(type: string): readonly Livery[] {
  const group = paint.byType[type];
  const liveries = group ? paint.liveries[group] : undefined;
  if (!liveries?.length) throw new Error(`no paint for road vehicle type ${type}`);
  return liveries;
}

/** 配置の paint（0〜999）から、重みの累積で塗りを1つ引く。 */
export function pickLivery(liveries: readonly Livery[], value: number): Livery {
  const total = liveries.reduce((sum, livery) => sum + livery.weight, 0);
  let target = ((value + 0.5) / 1000) * total;
  for (const livery of liveries) {
    target -= livery.weight;
    if (target < 0) return livery;
  }
  return liveries[liveries.length - 1];
}
