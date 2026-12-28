import test from "node:test";
import assert from "node:assert/strict";

import {
  SIDE_WINDOW_CENTER_Y,
  SIDE_WINDOW_CLEAR_HEIGHT,
  bodySideXAt,
  eggSectionPoint,
} from "../../../content/tamaden-1969/runtime/deha200Geometry.ts";
import {
  buildExtrudedShell,
  openingHalfWidthAt,
} from "../../../content/tamaden-1969/runtime/extrudedShell.ts";

// 外板の平坦区間と同じ条件で組む。断面は192分割、開口は
// SIDE_LAYOUT_A（前位車の左側）と同じ並び——片開き戸と両開き戸の角の丸み、
// 継ぎ目（z0）を跨ぐ窓、反対側の窓まで含める。
const RADIAL_SEGMENTS = 192;
const section = Array.from({ length: RADIAL_SEGMENTS + 1 }, (_, ir) => eggSectionPoint((ir / RADIAL_SEGMENTS) * Math.PI * 2));
const Z0 = -2.035;
const Z1 = 4.625;
const bottom = SIDE_WINDOW_CENTER_Y - SIDE_WINDOW_CLEAR_HEIGHT / 2;
const top = SIDE_WINDOW_CENTER_Y + SIDE_WINDOW_CLEAR_HEIGHT / 2;
const opening = (side, z, width, topRadius = 0) => ({ side, z, halfWidth: width / 2, bottom, top, topRadius });
const openings = [
  opening(-1, -1.645, 0.9),
  opening(-1, -0.645, 0.9),
  opening(-1, 0.355, 0.9),
  opening(-1, 2.245 - 0.35, 0.5, 0.09),
  opening(-1, 2.245 + 0.35, 0.5, 0.09),
  opening(-1, 3.725, 1.0),
  opening(1, 3.845, 0.72, 0.1),
  opening(1, 0.299 * -1, 0.9),
];
const onSideWall = (x, y) => Math.abs(x) > bodySideXAt(y) * 0.78;
const shell = buildExtrudedShell({
  section,
  z0: Z0,
  z1: Z1,
  openings,
  onSideWall,
  uvAt: (_x, y, z) => [z, y],
});

const vertex = (index) => [shell.positions[index * 3], shell.positions[index * 3 + 1], shell.positions[index * 3 + 2]];
const triangles = Array.from({ length: shell.indices.length / 3 }, (_, t) => shell.indices.slice(t * 3, t * 3 + 3));

// 断面の折れ線に沿った弧長。面の上の点を (u, z) の平面へ開くのに使う。
const arcStart = [0];
for (let k = 0; k < RADIAL_SEGMENTS; k += 1) {
  arcStart.push(arcStart[k] + Math.hypot(section[k + 1].x - section[k].x, section[k + 1].y - section[k].y));
}
const PERIMETER = arcStart[RADIAL_SEGMENTS];
/** (x, y) が断面の折れ線の上にあれば、その弧長と線からの距離。 */
function onSection(x, y) {
  let best = { u: NaN, distance: Infinity };
  for (let k = 0; k < RADIAL_SEGMENTS; k += 1) {
    const a = section[k];
    const b = section[k + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const s = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy)));
    const distance = Math.hypot(a.x + dx * s - x, a.y + dy * s - y);
    if (distance < best.distance) best = { u: arcStart[k] + s * Math.hypot(dx, dy), distance };
  }
  return best;
}
const pointAtArc = (u) => {
  let k = 0;
  while (k < RADIAL_SEGMENTS - 1 && arcStart[k + 1] < u) k += 1;
  const s = (u - arcStart[k]) / (arcStart[k + 1] - arcStart[k]);
  return { x: section[k].x + (section[k + 1].x - section[k].x) * s, y: section[k].y + (section[k + 1].y - section[k].y) * s };
};

test("平坦区間の点はすべて従来の格子と同じ面（断面の折れ線の押し出し）の上にある", () => {
  let worst = 0;
  for (let index = 0; index < shell.positions.length / 3; index += 1) {
    const [x, y, z] = vertex(index);
    worst = Math.max(worst, onSection(x, y).distance);
    assert.ok(z >= Z0 - 1e-9 && z <= Z1 + 1e-9);
  }
  assert.ok(worst < 1e-9, `断面の折れ線からの最大距離 ${worst} m`);
});

test("平坦区間は開口以外を隙間も重なりもなく1枚で覆い、開口には面が無い", () => {
  // 面を (u, z) へ開く。帯はそれぞれ平面なので、この写像で三角形は三角形のまま。
  // 断面の始点と終点は同じ線なので、最後の帯は u=PERIMETER の側へ寄せて開く。
  const flat = triangles.map((tri) => {
    const mapped = tri.map((index) => {
      const [x, y, z] = vertex(index);
      return [onSection(x, y).u, z];
    });
    const us = mapped.map(([u]) => u);
    if (Math.max(...us) - Math.min(...us) > PERIMETER / 2) {
      mapped.forEach((point) => { if (point[0] < PERIMETER / 2) point[0] += PERIMETER; });
    }
    return mapped;
  });
  const bounds = flat.map((tri) => [Math.min(...tri.map(([u]) => u)), Math.max(...tri.map(([u]) => u))]);
  let candidates = [];
  const covers = (u, z) => candidates.filter(([[u0, z0], [u1, z1], [u2, z2]]) => {
    const d = (u1 - u0) * (z2 - z0) - (u2 - u0) * (z1 - z0);
    if (Math.abs(d) < 1e-14) return false;
    const a = ((u1 - u) * (z2 - z) - (u2 - u) * (z1 - z)) / d;
    const b = ((u2 - u) * (z0 - z) - (u0 - u) * (z2 - z)) / d;
    const c = 1 - a - b;
    return a > 1e-9 && b > 1e-9 && c > 1e-9;
  }).length;
  const insideOpening = (u, z) => {
    const { x, y } = pointAtArc(u);
    const side = x >= 0 ? 1 : -1;
    return openings.some((o) => {
      if (o.side !== side || !onSideWall(x, y)) return false;
      const half = openingHalfWidthAt(o, y);
      return half !== null && Math.abs(z - o.z) < half;
    });
  };
  // 開口の縁から0.2 mm以内は判定しない（円弧は折れ線近似なので、縁の
  // ごく近くでは「開口内」の答えが近似の分だけずれる）。
  const nearBoundary = (u, z) => [[0.0002, 0], [-0.0002, 0], [0, 0.0002], [0, -0.0002]]
    .some(([du, dz]) => insideOpening(u + du, z + dz) !== insideOpening(u, z));
  let solid = 0;
  let open = 0;
  // 開口の高さを中心に密に、全周は粗く刻む。
  const us = [];
  for (let i = 0; i < 1600; i += 1) us.push(((i + 0.37) / 1600) * PERIMETER);
  for (const u of us) {
    candidates = flat.filter((_, t) => bounds[t][0] <= u + 1e-9 && bounds[t][1] >= u - 1e-9);
    for (let j = 0; j < 140; j += 1) {
      const z = Z0 + ((j + 0.61) / 140) * (Z1 - Z0);
      if (nearBoundary(u, z)) continue;
      const expected = insideOpening(u, z) ? 0 : 1;
      const actual = covers(u, z);
      assert.equal(actual, expected, `u=${u.toFixed(4)} z=${z.toFixed(4)}: ${actual}枚`);
      if (expected) solid += 1;
      else open += 1;
    }
  }
  assert.ok(open > 1000, `開口の標本 ${open}`);
  assert.ok(solid > 100000, `面の標本 ${solid}`);
});

test("平坦区間は外向きで、T字の継ぎ目が無く、三角形は従来の数分の一", () => {
  for (const [p, q, r] of triangles) {
    const [ax, ay, az] = vertex(p);
    const [bx, by, bz] = vertex(q);
    const [cx, cy, cz] = vertex(r);
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const normal = [shell.normals[p * 3], shell.normals[p * 3 + 1]];
    assert.ok(nx * normal[0] + ny * normal[1] > 0, "三角形が内向き");
  }
  // 辺の共有：内側の辺はちょうど2枚、縁の辺は1枚。縁は両端（z0, z1）か
  // 開口の輪郭の上にしか無い——どこかにT字があれば、面の途中に1枚だけの辺が出る。
  const edges = new Map();
  for (const tri of triangles) {
    for (let e = 0; e < 3; e += 1) {
      const a = tri[e];
      const b = tri[(e + 1) % 3];
      const key = a < b ? `${a}:${b}` : `${b}:${a}`;
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
  }
  for (const [key, count] of edges) {
    assert.ok(count <= 2, `辺 ${key} を${count}枚が共有`);
    if (count === 2) continue;
    const [a, b] = key.split(":").map(Number);
    const [ax, ay, az] = vertex(a);
    const [bx, by, bz] = vertex(b);
    const atEnd = (z) => Math.abs(z - Z0) < 1e-9 || Math.abs(z - Z1) < 1e-9;
    if (atEnd(az) && atEnd(bz) && Math.abs(az - bz) < 1e-9) continue;
    const mx = (ax + bx) / 2;
    const my = (ay + by) / 2;
    const mz = (az + bz) / 2;
    const onOutline = openings.some((o) => {
      const half = openingHalfWidthAt(o, my);
      if (o.side !== (mx >= 0 ? 1 : -1) || half === null) return false;
      if (Math.abs(my - o.bottom) < 1e-9 || Math.abs(my - o.top) < 1e-9) return true;
      const lateral = Math.abs(mz - o.z);
      const cornerY = o.top - o.topRadius;
      const cornerZ = o.halfWidth - o.topRadius;
      // 角の円弧は折れ線で近似している。弦の中点は円弧から0.12 mm以内。
      if (o.topRadius && my > cornerY && lateral > cornerZ) {
        return Math.abs(Math.hypot(lateral - cornerZ, my - cornerY) - o.topRadius) < 0.0002;
      }
      return Math.abs(lateral - half) < 1e-9;
    });
    assert.ok(onOutline, `面の途中に縁がある（T字）：(${ax.toFixed(3)}, ${ay.toFixed(3)}, ${az.toFixed(3)})-(${bx.toFixed(3)}, ${by.toFixed(3)}, ${bz.toFixed(3)})`);
  }
  // 従来はこの区間を192本の輪×192分割で刻み、縁を8×8に細分して約14万三角形。
  assert.ok(triangles.length < 8000, `三角形 ${triangles.length}`);
});

test("裾の切り欠き（throughSection）は断面の下を左右とも床下まで抜き、上は残す", () => {
  // 端台車の切り欠きと同じ形（2026-10-20）。底面の帯も側壁の判定に関係なく切る。
  const cutout = { side: 1, z: 1.0, halfWidth: 1.15, bottom: 0.15, top: 0.504, topRadius: 0.14, throughSection: true };
  const cut = buildExtrudedShell({ section, z0: Z0, z1: Z1, openings: [cutout], onSideWall, uvAt: (_x, y, z) => [z, y] });
  const centroids = Array.from({ length: cut.indices.length / 3 }, (_, t) => {
    const [a, b, c] = cut.indices.slice(t * 3, t * 3 + 3).map((i) => [cut.positions[i * 3], cut.positions[i * 3 + 1], cut.positions[i * 3 + 2]]);
    return [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3];
  });
  const inCutout = (z) => Math.abs(z - cutout.z) < cutout.halfWidth - cutout.topRadius;
  // 切り欠きの中で、上端より下に面が残っていない（底の中心も、両側の裾も）。
  assert.equal(centroids.filter(([, y, z]) => inCutout(z) && y < cutout.top - 0.01).length, 0);
  // 切り欠きの外の底面と、切り欠きの上の外板は残る。
  assert.ok(centroids.some(([x, y, z]) => !inCutout(z) && Math.abs(z - cutout.z) > cutout.halfWidth && y < 0.25 && Math.abs(x) < 0.2));
  assert.ok(centroids.some(([x, y, z]) => inCutout(z) && y > cutout.top && x < 0) && centroids.some(([x, y, z]) => inCutout(z) && y > cutout.top && x > 0));
});
