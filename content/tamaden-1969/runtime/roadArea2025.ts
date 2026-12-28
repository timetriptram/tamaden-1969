// 2025年版の玉川通りの区域の面（scripts/build-runtime-2025-road-area.mjs）が、どの道を受け持つか。
// 面のタイルは電車の前後だけが載るが、玉川通りの長い帯はいつも描かれる。載っているタイルだけで決めると、
// 遠くの車道の真ん中に帯の歩道が出るので、索引に入れた全部の覆いで決める。
import { RoadLod3Coverage } from "./corridorFabric";
import type { RoadLod3Index } from "./corridorFabric";

/** 索引に、全部のタイルの覆いを足した物。並びはタイルの coverRuns と同じ。 */
export type RoadAreaIndex = RoadLod3Index & { fullCoverRuns: number[] };

/** 面の上をこれより長く通る道は、面が受け持つ。横切るだけの道は、玉川通りの幅（約40 m）しか通らない。 */
const OWNED_LENGTH_M = 80;
const STEP_M = 4;

/**
 * 面が受け持つ道か。歩道は面が持つので、受け持つ道の帯の歩道は置かない（置くと、区域からはみ出した分や、
 * 面のタイルが載っていない所の、車道の真ん中の分が見える）。脇道は口の先だけが面にかかるので当たらない。
 */
export function makeRoadAreaOwnership(index: RoadAreaIndex): (road: { polyline: [number, number][] }) => boolean {
  const cover = new RoadLod3Coverage(index.cover);
  cover.add(0, index.fullCoverRuns);
  const known = new WeakMap<object, boolean>();
  return (road) => {
    const before = known.get(road);
    if (before !== undefined) return before;
    let on = 0;
    let total = 0;
    for (let i = 1; i < road.polyline.length; i += 1) {
      const [ax, az] = road.polyline[i - 1];
      const [bx, bz] = road.polyline[i];
      const length = Math.hypot(bx - ax, bz - az);
      const steps = Math.max(1, Math.round(length / STEP_M));
      total += length;
      for (let k = 0; k < steps; k += 1) {
        const t = (k + 0.5) / steps;
        if (cover.covers(ax + (bx - ax) * t, az + (bz - az) * t)) on += length / steps;
      }
    }
    const owned = on > OWNED_LENGTH_M || on * 2 > total;
    known.set(road, owned);
    return owned;
  };
}
