// 軌道から作った車道（route-carriageway）のわきに残る、2025年の玉川通りの線（remnant）の見分け。
// build-runtime-corridor.mjs が、網のつながりを切らないために残した物で、widthBasis に印がある。

export const isRemnant = (road) => /remnant-of-a-street-now-generated-from-the-track/.test(road.widthBasis ?? "");

const RESAMPLE_M = 2;

/** 道の中心線（lateralOffsetM だけ左へ寄せた位置）を、2 m おきの点にする。 */
export function centrePoints(road) {
  const offset = road.lateralOffsetM ?? 0;
  const out = [];
  for (let k = 1; k < road.polyline.length; k += 1) {
    const [ax, az] = road.polyline[k - 1];
    const [bx, bz] = road.polyline[k];
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 0.01) continue;
    const n = Math.max(1, Math.ceil(len / RESAMPLE_M));
    for (let s = 0; s <= n; s += 1) {
      out.push([ax + ((bx - ax) * s) / n - ((bz - az) / len) * offset, az + ((bz - az) * s) / n + ((bx - ax) / len) * offset]);
    }
  }
  return out;
}

/**
 * 残りの線のうち、中心線の全部が、作った道（車道と両側の歩道）の中に収まる物。
 * 同じ道を2度描くことになるので、面には要らない。途中で道の外へ出て行く線は、別の道として残す。
 */
export function remnantsInsideGeneratedStreet(roads, footway) {
  const spans = roads.filter((r) => r.id.startsWith("route-carriageway")).flatMap((r) => {
    const footwayM = footway && r.widthM >= footway.minStreetWidthM ? footway.kerbStandoffM + (r.footwayWidthM ?? footway.widthM) : 0;
    return r.polyline.slice(1).map((b, i) => ({ a: r.polyline[i], b, reach: r.widthM / 2 + footwayM }));
  });
  const inside = ([x, z]) => spans.some(({ a, b, reach }) => {
    const [dx, dz] = [b[0] - a[0], b[1] - a[1]];
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)));
    return Math.hypot(a[0] + dx * t - x, a[1] + dz * t - z) <= reach;
  });
  return roads.filter((r) => isRemnant(r) && centrePoints(r).every(inside));
}
