// 首都高の床の上の面を、東京都の区部点群（2024年度、航空レーザ）で測った升から引く。
// 升は scripts/measure-expressway-deck-lidar.py が作る（reference/geospatial-derived/tamaden-expressway-deck-lidar-v1.json）。
//
// PLATEAU の渋谷区の brid は、高架のいちばん上の高さを1つ測り、床面（OuterFloorSurface）をそこから
// ちょうど 2.00 m 下、下面をさらに約0.7 m 下に置いて作ってある（壁の天端 − 床面 は、首都高の5つの高架の
// 1割・中央・9割の値がどれも 2.00〜2.04 m）。床面は測った値ではないので、そこだけ点群の路面へ動かす。
import { readFileSync } from "node:fs";

export function readLidarDeck(path) {
  const doc = JSON.parse(readFileSync(path, "utf8"));
  const { originX, originZ, cellM } = doc.grid;
  const sampler = (heightsCm) => {
    const rows = new Map(Object.entries(heightsCm ?? {}).map(([row, runs]) => [Number(row), runs]));
    return (x, z) => {
      const col = Math.floor((x - originX) / cellM); const row = Math.floor((z - originZ) / cellM);
      for (const [first, values] of rows.get(row) ?? []) {
        if (col >= first && col < first + values.length) return values[col - first] / 100;
      }
      return null;
    };
  };
  /** (x,z) の升の値（床の上の面）。無ければ null。 */
  const at = sampler(doc.heightsCm);
  /** (x,z) の升の高い方の値（縁の壁の天端を測るため）。無ければ null。 */
  const topAt = sampler(doc.topHeightsCm);
  /** 半径 probeM の升の中央値。車1台ぶんの升に引かれない。升が6つ未満なら null。 */
  const surfaceAt = (x, z, probeM = 1.5) => {
    const values = [];
    for (let dx = -probeM; dx <= probeM + 1e-9; dx += cellM) {
      for (let dz = -probeM; dz <= probeM + 1e-9; dz += cellM) {
        const h = at(x + dx, z + dz);
        if (h !== null) values.push(h);
      }
    }
    if (values.length < 6) return null;
    values.sort((a, b) => a - b);
    return values[Math.floor(values.length / 2)];
  };
  /** 出入口の取付（地面から高架へ上がる区間）のまわりだけにある低い面の升と、その高い方の値。無ければ null。 */
  const lowAt = sampler(doc.lowHeightsCm);
  const lowTopAt = sampler(doc.lowTopHeightsCm);
  return { doc, at, topAt, surfaceAt, lowAt, lowTopAt };
}

/** 床面が「壁の天端 − 2.00 m」で作ってある高架だけを動かす。これより外れた高架は床面を測った物と見る。 */
const CONSTRUCTED_WALL_ABOVE_FLOOR_M = 2.0;
const CONSTRUCTED_TOLERANCE_M = 0.06;
/** 点群と床面の差を、同じ高架の床面の頂点のうちこの半径の中で中央値にする。継ぎ目の車・標識に引かれない。
 * 15 m では幅（約17 m）の左右まで均して、横の傾きが消えた（2026-11-25）。 */
const OFFSET_SMOOTH_RADIUS_M = 8;
/** 点群を引く点を、床面の頂点から多角形の中心の方へ入れる距離。 */
const FLOOR_INSET_M = 1;
/** これより外れた差は測り違い（上を通る別の床、車の屋根）として使わない。 */
const OFFSET_RANGE_M = [-0.5, 4];
const key = (x, z) => `${Math.round(x * 100)},${Math.round(z * 100)}`;
const median = (values) => {
  const v = [...values].sort((a, b) => a - b);
  return v.length ? v[Math.floor(v.length / 2)] : null;
};

/**
 * brid の床面を点群の路面へ動かした写しを返す（元の JSON は変えない）。
 *
 * - 床面の頂点：点群の路面 − 床面 を頂点ごとに測り、同じ高架の半径 15 m の中央値だけ上げる。
 *   同じ位置の頂点は同じ高さになる（隣り合う四角の継ぎ目が割れない）。
 * - 壁の頂点：元の床面から 1.9 m 以上上にある頂点（天端）は、動かした床面より低ければ床面まで上げる。
 *   路面が天端より上に出る所で、床の縁と壁の上のあいだに隙間を作らない。実写のテクスチャはその分
 *   縦に伸びる（最大で約1.3倍）。
 * - 下面・橋脚・屋根は動かさない。下面は測っていない値のまま。
 */
export function liftBridRoadSurface(bridDoc, lidar) {
  const report = [];
  const bridges = bridDoc.bridges.map((bridge) => {
    const floors = []; const walls = [];
    for (const surface of bridge.surfaces) {
      for (const polygon of surface.polygons) {
        for (const p of polygon.points) {
          if (surface.role === "OuterFloorSurface") floors.push(p);
          if (surface.role === "WallSurface") walls.push(p);
        }
      }
    }
    // 4 m の升ごとに、壁の天端 − 床面 を測り、作り方を判定する。
    const bin = (p) => `${Math.round(p[0] / 4)},${Math.round(p[2] / 4)}`;
    const floorBins = new Map(); const wallBins = new Map();
    for (const p of floors) { if (!floorBins.has(bin(p))) floorBins.set(bin(p), []); floorBins.get(bin(p)).push(p[1]); }
    for (const p of walls) wallBins.set(bin(p), Math.max(wallBins.get(bin(p)) ?? -Infinity, p[1]));
    const wallAboveFloor = [...floorBins].filter(([k]) => wallBins.has(k)).map(([k, ys]) => wallBins.get(k) - median(ys));
    const constructed = wallAboveFloor.length >= 5 && Math.abs(median(wallAboveFloor) - CONSTRUCTED_WALL_ABOVE_FLOOR_M) <= CONSTRUCTED_TOLERANCE_M;
    if (!constructed) return bridge;

    // 床面の頂点ごとの差（点群の路面 − 床面）。頂点の多くは高架の縁にあり、そこで点群を引くと縁の壁の
    // 天端を拾う。点群は、頂点から床の多角形の中心の方へ FLOOR_INSET_M 入った点で引き、床面の高さもその点で補う。
    const raw = [];
    const seen = new Set();
    const floorPolygons = bridge.surfaces.filter((surface) => surface.role === "OuterFloorSurface").flatMap((surface) => surface.polygons.map((polygon) => polygon.points));
    for (const ring of floorPolygons) {
      const n = ring.length - 1 || ring.length;
      let cx = 0; let cy = 0; let cz = 0;
      for (let i = 0; i < n; i += 1) { cx += ring[i][0]; cy += ring[i][1]; cz += ring[i][2]; }
      cx /= n; cy /= n; cz /= n;
      for (const p of ring.slice(0, n)) {
      if (seen.has(key(p[0], p[2]))) continue;
      const toCentre = Math.hypot(cx - p[0], cz - p[2]);
      if (toCentre < FLOOR_INSET_M * 1.5) continue;
      seen.add(key(p[0], p[2]));
      const t = FLOOR_INSET_M / toCentre;
      const ix = p[0] + (cx - p[0]) * t; const iz = p[2] + (cz - p[2]) * t; const iy = p[1] + (cy - p[1]) * t;
      const h = lidar.surfaceAt(ix, iz, 0.75);
      if (h === null) continue;
      const d = h - iy;
      if (d >= OFFSET_RANGE_M[0] && d <= OFFSET_RANGE_M[1]) raw.push({ x: p[0], z: p[2], d });
      }
    }
    if (raw.length < 5) return bridge;
    const fallback = median(raw.map((r) => r.d));
    const offsetAt = (x, z) => {
      const near = raw.filter((r) => Math.hypot(r.x - x, r.z - z) <= OFFSET_SMOOTH_RADIUS_M).map((r) => r.d);
      return near.length >= 3 ? median(near) : fallback;
    };
    const lifted = new Map(); // 位置 → [元の床面, 動かした床面]
    for (const p of floors) {
      const k = key(p[0], p[2]);
      if (!lifted.has(k)) lifted.set(k, { x: p[0], z: p[2], from: p[1], to: p[1] + offsetAt(p[0], p[2]) });
    }
    const floorList = [...lifted.values()];
    const nearestFloor = (x, z) => {
      let best = null; let bestD = 8;
      for (const f of floorList) {
        const d = Math.hypot(f.x - x, f.z - z);
        if (d < bestD) { bestD = d; best = f; }
      }
      return best;
    };
    let wallsRaised = 0;
    const surfaces = bridge.surfaces.map((surface) => {
      if (surface.role !== "OuterFloorSurface" && surface.role !== "WallSurface") return surface;
      return {
        ...surface,
        polygons: surface.polygons.map((polygon) => ({
          ...polygon,
          points: polygon.points.map(([x, y, z]) => {
            if (surface.role === "OuterFloorSurface") return [x, Math.round(lifted.get(key(x, z)).to * 1000) / 1000, z];
            const f = nearestFloor(x, z);
            if (!f || y < f.from + CONSTRUCTED_WALL_ABOVE_FLOOR_M - 0.1 || y >= f.to) return [x, y, z];
            wallsRaised += 1;
            return [x, Math.round(f.to * 1000) / 1000, z];
          }),
        })),
      };
    });
    const offsets = floorList.map((f) => f.to - f.from).sort((a, b) => a - b);
    report.push({
      id: bridge.id,
      floorVertices: floorList.length,
      measuredVertices: raw.length,
      liftM: { min: Math.round(offsets[0] * 100) / 100, median: Math.round(median(offsets) * 100) / 100, max: Math.round(offsets[offsets.length - 1] * 100) / 100 },
      wallVerticesRaised: wallsRaised,
    });
    return { ...bridge, surfaces, roadSurface: { basis: "lidar-lifted", liftM: report[report.length - 1].liftM } };
  });
  return { ...bridDoc, bridges, roadSurfaceLift: report };
}
