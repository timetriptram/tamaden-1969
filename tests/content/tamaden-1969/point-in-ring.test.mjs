import assert from "node:assert/strict";
import test from "node:test";

import { pointInRing } from "../../../content/tamaden-1969/runtime/pointInRing.ts";
import { pointInRing as scriptPointInRing } from "../../../content/tamaden-1969/scripts/lib/geometry2d.mjs";

// `portal` の判定で、出荷scriptの点-多角形判定が `j = i += 1` の書き違い
// で辺を潰していた。出荷側は runtime/pointInRing.ts の1実装にまとめ、ここでは
// 別の算法（巻き数）で独立に答えを出して突き合わせる。出荷側と同じ関数を
// 呼んで照合すると、今回の食い違いは見つからなかった。

/** 巻き数。交差数とは別の算法で、辺の上でない点では同じ答えになる。 */
function windingNumber(x, z, ring) {
  let winding = 0;
  for (let k = 0; k < ring.length; k += 1) {
    const [ax, az] = ring[k];
    const [bx, bz] = ring[(k + 1) % ring.length];
    const side = (bx - ax) * (z - az) - (x - ax) * (bz - az);
    if (az <= z) {
      if (bz > z && side > 0) winding += 1;
    } else if (bz <= z && side < 0) {
      winding -= 1;
    }
  }
  return winding !== 0;
}

/** 辺から十分離れた点だけを使う（辺の上は算法ごとに答えが割れてよい）。 */
function distanceToBoundary(x, z, ring) {
  let best = Infinity;
  for (let k = 0; k < ring.length; k += 1) {
    const [ax, az] = ring[k];
    const [bx, bz] = ring[(k + 1) % ring.length];
    const vx = bx - ax;
    const vz = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / (vx * vx + vz * vz || 1)));
    best = Math.min(best, Math.hypot(x - (ax + t * vx), z - (az + t * vz)));
  }
  return best;
}

/** 決まった種の乱数（mulberry32）。 */
function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 星形の単純多角形（角度順に並べるので自己交差しない。半径がばらつくので凹む）。 */
function starRing(next, vertexCount) {
  const angles = Array.from({ length: vertexCount }, () => next() * Math.PI * 2).sort((a, b) => a - b);
  const cx = (next() - 0.5) * 400;
  const cz = (next() - 0.5) * 400;
  return angles.map((angle) => {
    const radius = 5 + next() * 60;
    return [cx + Math.cos(angle) * radius, cz + Math.sin(angle) * radius];
  });
}

test("出荷側の点-多角形判定は1実装で、scriptはruntimeと同じ関数を使う", () => {
  assert.equal(scriptPointInRing, pointInRing);
});

test("点-多角形判定は独立実装（巻き数）と凹多角形・逆回りでも一致する", () => {
  const next = random(0x58);
  let compared = 0;
  let insideCount = 0;
  for (let polygon = 0; polygon < 400; polygon += 1) {
    const ring = starRing(next, 3 + Math.floor(next() * 14));
    const reversed = ring.slice().reverse();
    const xs = ring.map(([x]) => x);
    const zs = ring.map(([, z]) => z);
    const minX = Math.min(...xs) - 5;
    const maxX = Math.max(...xs) + 5;
    const minZ = Math.min(...zs) - 5;
    const maxZ = Math.max(...zs) + 5;
    for (let sample = 0; sample < 60; sample += 1) {
      const x = minX + next() * (maxX - minX);
      const z = minZ + next() * (maxZ - minZ);
      if (distanceToBoundary(x, z, ring) < 1e-6) continue;
      const expected = windingNumber(x, z, ring);
      assert.equal(pointInRing(x, z, ring), expected, `polygon ${polygon} sample ${sample}`);
      assert.equal(pointInRing(x, z, reversed), expected, `reversed polygon ${polygon} sample ${sample}`);
      compared += 1;
      if (expected) insideCount += 1;
    }
  }
  // 中と外の両方を十分に見ていること（偏った採取で素通りしない）。
  assert.ok(compared > 20000, `compared ${compared}`);
  assert.ok(insideCount > compared * 0.2 && insideCount < compared * 0.8, `inside ${insideCount}/${compared}`);
});

test("点-多角形判定の書き違い（j = i += 1）はこの照合で落ちる", () => {
  // 照合に歯があることの確認。辺が潰れた判定は常に外と答える。
  const collapsed = (x, z, ring) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i += 1) {
      const [xi, zi] = ring[i];
      const [xj, zj] = ring[j];
      if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
    }
    return inside;
  };
  const square = [[0, 0], [10, 0], [10, 10], [0, 10]];
  assert.equal(windingNumber(5, 5, square), true);
  assert.equal(pointInRing(5, 5, square), true);
  assert.equal(collapsed(5, 5, square), false);
});
