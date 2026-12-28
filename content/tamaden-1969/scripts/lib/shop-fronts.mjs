// どの家のどの面に店先（1階の店・庇・道に面した2階）を付けるか。
//
// 電車の通る道（道玄坂・玉川通り）に面した家だけに付ける。沿道の写真で店先が確かめられるのはこの通りだけで、
// 路地や街区の内側の家には付けない。面しているかは、家の4つの面からそれぞれ外へ見て決める：ほかの家や目印の建物に
// 当たる前にその通り（車道か歩道）へ出れば、その面が正面。専用軌道は通りではないので、線路を向いた面には付けない。
//
// 2026-12-24 まで、家の中心が線路から横26 m 以内かだけで決めていた。奥行の長い家は、道に面していても中心が遠いので
// 店先が付かず、黒い板壁のまま並んでいた。逆に、専用軌道の脇の家、線路の端の先の家、前の家のすぐ後ろの家には付いていた。
//
// 隣の家まで見ないと決まらないので、build-runtime-historical-tiles.mjs が全棟を見て決め、タイルの行に焼き込む
// （街路の alongLine・footwayPavedQuads と同じ）。
import { pointInRing } from "./geometry2d.mjs";

/** 電車の通る道の名前（corridor-streets-osm-v1.json の roads[].name）。 */
const TRAM_STREETS = new Set(["道玄坂", "玉川通り"]);
/** 面が線路からこれより離れていれば、その通りの沿道とは見ない（m）。それまでの判定の26 m を、中心でなく面に使う。 */
const FACE_TO_LINE_M = 26;
/** 面からこの先まで見て、通りに出なければ面していない（m）。 */
const LOOK_M = 20;
const STEP_M = 0.1;
/** 面の幅の、この位置から見る。3本以上が通りへ出れば面している。 */
const RAYS = [-0.4, -0.2, 0, 0.2, 0.4];
const CELL_M = 40;

const key = (x, z) => `${Math.floor(x / CELL_M)},${Math.floor(z / CELL_M)}`;
function gridOf(items, boundsOf) {
  const grid = new Map();
  for (const item of items) {
    const [x0, z0, x1, z1] = boundsOf(item);
    for (let i = Math.floor(x0 / CELL_M); i <= Math.floor(x1 / CELL_M); i += 1) {
      for (let j = Math.floor(z0 / CELL_M); j <= Math.floor(z1 / CELL_M); j += 1) {
        const k = `${i},${j}`;
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k).push(item);
      }
    }
  }
  return (x, z) => grid.get(key(x, z)) ?? [];
}

/** 出荷パッケージの1行を矩形に。局所Xは (hz, −hx)、局所Zは (hx, hz)（corridorFabric.ts buildBuildingMeshes と同じ）。 */
function rectangle(row) {
  const rad = ((row[2] / 2) * Math.PI) / 180;
  const hx = Math.sin(rad);
  const hz = -Math.cos(rad);
  return { x: row[0] / 100, z: row[1] / 100, ux: hz, uz: -hx, vx: hx, vz: hz, hw: row[3] / 200, hd: row[4] / 200 };
}

/**
 * `rows`（出荷パッケージの行）ごとに、店先を付ける面の番号を返す：0 無し、1 局所+X、2 −X、3 +Z、4 −Z。
 * `solids` は、家のほかに視線をさえぎる物の外形（目印の建物。[[x, z], ...]）。
 */
export function shopFronts({ rows, streets, routeRef, solids = [] }) {
  const boxes = rows.map(rectangle);
  const boxesAt = gridOf(boxes, (b) => {
    const r = Math.hypot(b.hw, b.hd);
    return [b.x - r, b.z - r, b.x + r, b.z + r];
  });
  const solidsAt = gridOf(solids, (ring) => {
    const xs = ring.map((p) => p[0]);
    const zs = ring.map((p) => p[1]);
    return [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)];
  });
  const segments = [];
  for (const road of streets.roads) {
    const footwayM = road.widthM >= streets.footway.minStreetWidthM ? streets.footway.kerbStandoffM + (road.footwayWidthM ?? streets.footway.widthM) : 0;
    const half = road.widthM / 2 + footwayM;
    for (let i = 1; i < road.polyline.length; i += 1) {
      const [ax, az] = road.polyline[i - 1];
      const [bx, bz] = road.polyline[i];
      const length = Math.hypot(bx - ax, bz - az);
      if (length > 0) segments.push({ ax, az, bx, bz, length, dx: (bx - ax) / length, dz: (bz - az) / length, half, offset: road.lateralOffsetM ?? 0, tram: TRAM_STREETS.has(road.name) });
    }
  }
  const segmentsAt = gridOf(segments, (s) => {
    const r = s.half + Math.abs(s.offset);
    return [Math.min(s.ax, s.bx) - r, Math.min(s.az, s.bz) - r, Math.max(s.ax, s.bx) + r, Math.max(s.az, s.bz) + r];
  });
  /** その点の道：電車の通る道・ほかの道・道でない。 */
  const streetAt = (x, z) => {
    let found = null;
    for (const s of segmentsAt(x, z)) {
      const along = (x - s.ax) * s.dx + (z - s.az) * s.dz;
      if (along < 0 || along > s.length) continue;
      if (Math.abs((x - s.ax) * -s.dz + (z - s.az) * s.dx - s.offset) > s.half) continue;
      if (s.tram) return "tram";
      found = "other";
    }
    return found;
  };
  /** 1本の視線で、通りに出るまでの距離。先に家・目印の建物・ほかの道に当たれば null。 */
  const sees = (self, x, z, nx, nz) => {
    for (let d = STEP_M / 2; d <= LOOK_M; d += STEP_M) {
      const px = x + nx * d;
      const pz = z + nz * d;
      for (const b of boxesAt(px, pz)) {
        if (b === self) continue;
        const dx = px - b.x;
        const dz = pz - b.z;
        if (Math.abs(dx * b.ux + dz * b.uz) <= b.hw && Math.abs(dx * b.vx + dz * b.vz) <= b.hd) return null;
      }
      if (solidsAt(px, pz).some((ring) => pointInRing(px, pz, ring))) return null;
      const street = streetAt(px, pz);
      if (street) return street === "tram" ? d : null;
    }
    return null;
  };
  return boxes.map((b) => {
    if (routeRef(b.x, b.z).offsetM > FACE_TO_LINE_M + Math.max(b.hw, b.hd)) return 0;
    let best = null;
    [[b.ux, b.uz, b.hw, b.hd], [-b.ux, -b.uz, b.hw, b.hd], [b.vx, b.vz, b.hd, b.hw], [-b.vx, -b.vz, b.hd, b.hw]].forEach(([nx, nz, out, half], index) => {
      const fx = b.x + nx * out;
      const fz = b.z + nz * out;
      if (routeRef(fx, fz).offsetM > FACE_TO_LINE_M) return;
      const seen = RAYS.map((t) => sees(b, fx - nz * t * half * 2, fz + nx * t * half * 2, nx, nz)).filter((d) => d !== null).sort((p, q) => p - q);
      if (seen.length < 3) return;
      const distance = seen[seen.length >> 1];
      if (!best || distance < best.distance) best = { code: index + 1, distance };
    });
    return best?.code ?? 0;
  });
}
