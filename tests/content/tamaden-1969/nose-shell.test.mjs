import test from "node:test";
import assert from "node:assert/strict";

import {
  BODY_MAX_HALF_WIDTH,
  CAB_QUARTER_GLASS_RECESS,
  CAB_QUARTER_GLASS_THICKNESS,
  FRONT_GLASS_RECESS,
  FRONT_WINDOW_SASH,
  FRONT_WINDOW_SIGHT_CORNER_RADIUS,
  FRONT_WINDOW_SIGHT_INSET,
  NOSE_LOWER_RADIUS,
  PLAN_TAPER_END_STATION,
  SIDE_WINDOW_CENTER_Y,
  SIDE_WINDOW_CLEAR_HEIGHT,
  bodyPlanHalfWidthAtStation,
  bodySurfaceStationAt,
  cabQuarterWindowCorners,
  eggSectionPoint,
  frontWindowFrameOuterCorners3D,
  frontWindowSkinPointAlong,
  noseSurfaceDepthAt,
  frontWindowOffsetLoop3D,
  frontWindowGlassCorners3D,
  frontWindowPlaneNormal,
} from "../../../content/tamaden-1969/runtime/deha200Geometry.ts";
import interiorLayout from "../../../content/tamaden-1969/reference/annotations/REF-VEH-DEHA200-INTERIOR-LAYOUT.json" with { type: "json" };
import { openingHalfWidthAt, openingLevels } from "../../../content/tamaden-1969/runtime/extrudedShell.ts";
import { buildNoseShell } from "../../../content/tamaden-1969/runtime/noseShell.ts";
import { buildFrontWindowSash, buildQuarterGlass, buildQuarterInnerFrame } from "../../../content/tamaden-1969/runtime/windowFrames.ts";

// 先頭部の外板を createEggBodyGeometry と同じ条件で組む。客窓・扉の
// 並びは sideFeaturesFor と同じ（前位車の左側＝SIDE_LAYOUT_A、右側＝B を反転）。
const CAR_BODY_LENGTH = 9.25;
const RADIAL_SEGMENTS = 192;
const section = Array.from({ length: RADIAL_SEGMENTS + 1 }, (_, i) => eggSectionPoint((i / RADIAL_SEGMENTS) * Math.PI * 2));
const tipLateral = bodyPlanHalfWidthAtStation(0) / BODY_MAX_HALF_WIDTH;
const lambdas = [];
for (let j = 0; j <= 8; j += 1) lambdas.push((tipLateral * j) / 8);
for (let j = 1; j <= 96; j += 1) lambdas.push(bodyPlanHalfWidthAtStation(PLAN_TAPER_END_STATION * (j / 96) ** 1.3) / BODY_MAX_HALF_WIDTH);
lambdas[lambdas.length - 1] = 1;
const bottom = SIDE_WINDOW_CENTER_Y - SIDE_WINDOW_CLEAR_HEIGHT / 2;
const top = SIDE_WINDOW_CENTER_Y + SIDE_WINDOW_CLEAR_HEIGHT / 2;
const LAYOUT_A = [["singleDoor", -3.845, 1.06], ["window", -2.645, 0.9], ["window", -1.645, 0.9], ["window", -0.645, 0.9], ["window", 0.355, 0.9], ["doubleDoor", 2.245, 1.42], ["window", 3.725, 1.0]];
const LAYOUT_B = [["window", -3.862, 0.9], ["window", -2.648, 0.9], ["doubleDoor", -1.175, 1.42], ["window", 0.299, 0.9], ["window", 1.513, 0.9], ["window", 2.727, 0.9], ["window", 3.901, 0.82]];
const glazing = ([kind, z, width]) => (kind === "singleDoor"
  ? [{ z, width: 0.72, topRadius: 0.1 }]
  : kind === "doubleDoor"
    ? [{ z: z - 0.35, width: 0.5, topRadius: 0.09 }, { z: z + 0.35, width: 0.5, topRadius: 0.09 }]
    : [{ z, width, topRadius: 0 }]);

function buildCar(facing) {
  const carIndex = facing < 0 ? 0 : 1;
  const tipZ = facing * (CAR_BODY_LENGTH / 2 + NOSE_LOWER_RADIUS);
  const features = (side) => (side < 0
    ? (carIndex === 0 ? LAYOUT_A : LAYOUT_B)
    : (carIndex === 0 ? LAYOUT_B : LAYOUT_A).map(([kind, z, width]) => [kind, -z, width]));
  const sideOpenings = [-1, 1].flatMap((side) => features(side).flatMap(glazing)
    .map((cutout) => ({ side, z: cutout.z, halfWidth: cutout.width / 2, bottom, top, topRadius: cutout.topRadius })));
  const fronts = [-1, 1].map((side) => ({ side, polygon: frontWindowFrameOuterCorners3D(side).map(({ x, y }) => ({ x, y })) }));
  const [frontFoot, apex, rearFoot] = cabQuarterWindowCorners();
  const quarterRangeAt = (y) => {
    if (y < frontFoot.y - 1e-9 || y > apex.y + 1e-9) return null;
    const t = (y - frontFoot.y) / (apex.y - frontFoot.y);
    return [frontFoot.inset + (apex.inset - frontFoot.inset) * t, rearFoot.inset];
  };
  const levels = [...sideOpenings.flatMap((opening) => openingLevels(opening)), ...fronts.flatMap((f) => f.polygon.map((p) => p.y)), frontFoot.y, apex.y];
  const stationOfZ = (z) => facing * (tipZ - z);
  const holes = [
    ...fronts.map((f) => ({ kind: "front", ...f })),
    ...[-1, 1].map((side) => ({ kind: "station", side, bottom: frontFoot.y, top: apex.y, stationRangeAt: quarterRangeAt })),
    ...sideOpenings.map((opening) => ({
      kind: "station",
      side: opening.side,
      bottom: opening.bottom,
      top: opening.top,
      stationRangeAt: (y) => {
        const half = openingHalfWidthAt(opening, y);
        if (half === null) return null;
        const range = [stationOfZ(opening.z - half), stationOfZ(opening.z + half)].sort((p, q) => p - q);
        return range[0] >= PLAN_TAPER_END_STATION ? null : range;
      },
    })).filter((hole) => hole.stationRangeAt((hole.bottom + hole.top) / 2) !== null),
  ];
  const shell = buildNoseShell({
    section,
    levelsBySide: new Map([[-1, levels], [1, levels]]),
    facing,
    tipZ,
    lambdas,
    stationAt: bodySurfaceStationAt,
    holes,
    uvAt: (_x, y, z) => [z, y],
  });
  return { facing, tipZ, shell, fronts, quarterRangeAt, stationOfZ };
}
const cars = [buildCar(-1), buildCar(1)];
const point = (shell, index) => ({ x: shell.positions[index * 3], y: shell.positions[index * 3 + 1], z: shell.positions[index * 3 + 2] });
const distanceToPolygon = (p, polygon) => Math.min(...polygon.map((a, i) => {
  const b = polygon[(i + 1) % polygon.length];
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(a.x + dx * t - p.x, a.y + dy * t - p.y);
}));

test("前面窓の開口の縁は、枠外形の正面投影の上に乗る", () => {
  for (const { shell, fronts } of cars) {
    fronts.forEach(({ polygon }, index) => {
      const loop = shell.holeLoops[index];
      assert.ok(loop.length > 60, `縁の点 ${loop.length}`);
      const worst = Math.max(...loop.map((vertex) => distanceToPolygon(point(shell, vertex), polygon)));
      assert.ok(worst < 1e-9, `輪郭からの最大距離 ${worst} m`);
      // 4隅すべてが縁の点にある（隅が丸められていない）。
      polygon.forEach((corner) => assert.ok(loop.some((vertex) => {
        const p = point(shell, vertex);
        return Math.hypot(p.x - corner.x, p.y - corner.y) < 1e-9;
      }), `隅 (${corner.x.toFixed(3)}, ${corner.y.toFixed(3)}) が縁に無い`));
    });
  }
});

test("中央ピラーの両縁は左右対称で、上から下まで平行", () => {
  for (const { shell } of cars) {
    const [left, right] = [0, 1].map((index) => shell.holeLoops[index].map((vertex) => point(shell, vertex)));
    // 左右の開口の縁は x の符号だけが違う（同じ高さ・同じ奥行き）。
    const key = (p) => `${Math.abs(p.x).toFixed(9)}:${p.y.toFixed(9)}:${p.z.toFixed(9)}`;
    assert.deepEqual(new Set(left.map(key)), new Set(right.map(key)));
    // ピラー側の縁（|x| が最小の点の列）は x が一定＝正面投影で鉛直・平行。
    for (const loop of [left, right]) {
      const inner = Math.min(...loop.map((p) => Math.abs(p.x)));
      const pillarEdge = loop.filter((p) => Math.abs(Math.abs(p.x) - inner) < 1e-9);
      const ys = pillarEdge.map((p) => p.y);
      assert.ok(Math.max(...ys) - Math.min(...ys) > 0.9, `ピラー側の縁の高さ ${Math.max(...ys) - Math.min(...ys)} m`);
    }
  }
});

test("運転台脇窓の開口は図面の inset と高さどおりの三角形", () => {
  for (const { shell, quarterRangeAt, stationOfZ } of cars) {
    [2, 3].forEach((index) => {
      const loop = shell.holeLoops[index].map((vertex) => point(shell, vertex));
      for (const p of loop) {
        const range = quarterRangeAt(p.y);
        const station = stationOfZ(p.z);
        const onEdge = Math.min(Math.abs(station - range[0]), Math.abs(station - range[1]));
        const onBottom = Math.abs(p.y - cabQuarterWindowCorners()[0].y) < 1e-9;
        assert.ok(onEdge < 1e-9 || onBottom, `縁の点が前縁・後縁・下辺のどれにも無い（station ${station.toFixed(4)}, y ${p.y.toFixed(4)}）`);
      }
      // 3隅（車端から600/1000 mm、高さ1390/2290 mm）が縁の点に1 mm以内である。
      for (const { inset, y } of cabQuarterWindowCorners()) {
        assert.ok(loop.some((p) => Math.abs(stationOfZ(p.z) - inset) < 0.001 && Math.abs(p.y - y) < 0.001), `隅 (inset ${inset}, y ${y}) が無い`);
      }
    });
  }
});

test("先頭部の外板は閉じていて、縁は開口と平坦区間との継ぎ目だけにある", () => {
  for (const { shell } of cars) {
    const indices = shell.indices;
    const edges = new Map();
    const directed = new Set();
    for (let t = 0; t < indices.length; t += 3) {
      const tri = [indices[t], indices[t + 1], indices[t + 2]];
      assert.ok(tri[0] !== tri[1] && tri[1] !== tri[2] && tri[2] !== tri[0], "同じ頂点を2回使う三角形");
      for (let e = 0; e < 3; e += 1) {
        const a = tri[e];
        const b = tri[(e + 1) % 3];
        const key = a < b ? `${a}:${b}` : `${b}:${a}`;
        edges.set(key, (edges.get(key) ?? 0) + 1);
        // 向きが揃っていれば、同じ向きにたどられる辺は無い。
        assert.ok(!directed.has(`${a}>${b}`), "裏返った三角形がある");
        directed.add(`${a}>${b}`);
      }
    }
    const loopEdges = new Set();
    shell.holeLoops.forEach((loop) => loop.forEach((a, i) => {
      const b = loop[(i + 1) % loop.length];
      loopEdges.add(a < b ? `${a}:${b}` : `${b}:${a}`);
    }));
    const join = new Set(shell.joinVertices.map(({ vertex }) => vertex));
    for (const [key, count] of edges) {
      assert.ok(count <= 2, `辺 ${key} を${count}枚が共有`);
      if (count === 2) continue;
      const [a, b] = key.split(":").map(Number);
      assert.ok(loopEdges.has(key) || (join.has(a) && join.has(b)), `開口でも継ぎ目でもない縁（T字・隙間）: ${key}`);
    }
    // 開口の一周は、継ぎ目を跨ぐ部分を除いてすべてメッシュの辺。
    for (const key of loopEdges) {
      const [a, b] = key.split(":").map(Number);
      if (join.has(a) && join.has(b)) continue;
      assert.equal(edges.get(key), 1, `開口の縁 ${key} がメッシュの辺になっていない`);
    }
    // 従来は1両の先頭部で約8.6万三角形（縁の8×8細分を含む）。
    assert.ok(indices.length / 3 < 50000, `三角形 ${indices.length / 3}`);
  }
});

test("先頭部の法線は有限で、面と向きが揃う（足した線で横縞を出さない）", () => {
  for (const { shell } of cars) {
    const normals = shell.normals;
    assert.ok(normals.every(Number.isFinite));
    const angles = [];
    for (let t = 0; t < shell.indices.length; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => point(shell, shell.indices[t + k]));
      const u = [b.x - a.x, b.y - a.y, b.z - a.z];
      const w = [c.x - a.x, c.y - a.y, c.z - a.z];
      const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
      const length = Math.hypot(...n);
      if (length < 1e-12) continue;
      for (let k = 0; k < 3; k += 1) {
        const vertex = shell.indices[t + k];
        const dot = (n[0] * normals[vertex * 3] + n[1] * normals[vertex * 3 + 1] + n[2] * normals[vertex * 3 + 2]) / length;
        // 鼻先の床下（底面の平らな幅0.6 mが鼻先で縮むところ）は面がねじれていて、
        // 従来の格子でも面と頂点法線が逆を向く。ここだけは除く。
        if (dot < 0) assert.ok(point(shell, vertex).y < 0.21, `床下以外で法線が面と逆（y ${point(shell, vertex).y.toFixed(3)}）`);
        else angles.push(Math.acos(Math.min(1, dot)) * 180 / Math.PI);
      }
    }
    angles.sort((p, q) => p - q);
    assert.ok(angles[Math.floor(angles.length * 0.99)] < 10, `99%の角度差 ${angles[Math.floor(angles.length * 0.99)].toFixed(2)}°`);
  }
});

test("前面窓の車外は、外板の開口の縁から始まり、戸にかぶさらない壁を下りて、平らな戸の枠が見えるガラスの縁まで続く", () => {
  for (const { shell, facing } of cars) {
    [-1, 1].forEach((side, index) => {
      const outerLoop = shell.holeLoops[index].map((vertex) => point(shell, vertex));
      const toShell = (p) => ({ x: p.x, y: p.y, z: facing * (CAR_BODY_LENGTH / 2 + p.z) });
      const n = frontWindowPlaneNormal(side);
      const normal = { x: n.x, y: n.y, z: facing * n.z };
      const loop = (offsets, radius) => frontWindowOffsetLoop3D(side, offsets, radius, 12).map(toShell);
      const inward = (o, by) => ({ pillar: o.pillar - by, outer: o.outer - by, top: o.top - by, bottom: o.bottom - by });
      const sash = buildFrontWindowSash({
        outerLoop,
        outlineLoop: loop(FRONT_WINDOW_SASH.ridge, FRONT_WINDOW_SASH.wallCornerRadiusM + FRONT_WINDOW_SASH.lipM),
        skinPointAlong: (onPlane, direction) => toShell(frontWindowSkinPointAlong(side, { x: onPlane.x, y: onPlane.y, z: facing * onPlane.z - CAR_BODY_LENGTH / 2 }, { x: direction.x, y: direction.y, z: facing * direction.z })),
        wallLoop: loop(FRONT_WINDOW_SASH.wall, FRONT_WINDOW_SASH.wallCornerRadiusM),
        bandLoop: loop(inward(FRONT_WINDOW_SASH.plate, -FRONT_WINDOW_SASH.gapM), FRONT_WINDOW_SASH.plateCornerRadiusM + FRONT_WINDOW_SASH.gapM),
        plateLoop: loop(FRONT_WINDOW_SASH.plate, FRONT_WINDOW_SASH.plateCornerRadiusM),
        rubberLoop: loop(inward(FRONT_WINDOW_SIGHT_INSET, -FRONT_WINDOW_SASH.rubberM), FRONT_WINDOW_SIGHT_CORNER_RADIUS + FRONT_WINDOW_SASH.rubberM),
        sightLoop: loop(FRONT_WINDOW_SIGHT_INSET, FRONT_WINDOW_SIGHT_CORNER_RADIUS),
        planeNormal: normal,
        glassRecess: FRONT_GLASS_RECESS,
        plateEdge: FRONT_WINDOW_SASH.plateEdgeM,
      });
      // 塗りの面・ゴムの輪は sash.ringSize 点（外板の縁の点に、隅と長い辺で点を足してある）。継ぎ足した面は、外板の縁と途中の輪が
      // 外板の縁の点の数、内の輪（継ぎ足した縁）が ringSize 点。
      const shellCount = outerLoop.length;
      const count = sash.ringSize;
      const xyz = (arrays, index) => ({ x: arrays.positions[index * 3], y: arrays.positions[index * 3 + 1], z: arrays.positions[index * 3 + 2] });
      const at = (arrays, ring, i) => xyz(arrays, ring * count + i);
      const patchEdge = (i) => xyz(sash.patch, shellCount * 2 + i);
      assert.ok(count >= shellCount);
      const glass = frontWindowGlassCorners3D(side).map(toShell);
      const depth = (p) => (p.x - glass[0].x) * normal.x + (p.y - glass[0].y) * normal.y + (p.z - glass[0].z) * normal.z;
      // 外板の面の継ぎ足し：窓の下では、稜を壁の足元の高さへ上げる。外板の開口（形式図の外の輪郭）の下の辺は、写真から測った稜より低い。
      // 継ぎ足した点は外板の面の上にある。
      const distanceToSegment = (p, a, b) => {
        const [ab, ap] = [{ x: b.x - a.x, y: b.y - a.y, z: b.z - a.z }, { x: p.x - a.x, y: p.y - a.y, z: p.z - a.z }];
        const t = Math.max(0, Math.min(1, (ab.x * ap.x + ab.y * ap.y + ab.z * ap.z) / (ab.x ** 2 + ab.y ** 2 + ab.z ** 2)));
        return Math.hypot(ap.x - ab.x * t, ap.y - ab.y * t, ap.z - ab.z * t);
      };
      for (let i = 0; i < count; i += 1) {
        const edge = patchEdge(i);
        const local = { x: edge.x, y: edge.y, z: facing * edge.z - CAR_BODY_LENGTH / 2 };
        // 継ぎ足した所の点は外板の面の上、継ぎ足していない所に足した点は外板の開口の縁の線の上。
        const from = sash.ringFrom[i];
        const onShellEdge = distanceToSegment(edge, outerLoop[from], outerLoop[(from + 1) % shellCount]) < 1e-9;
        assert.ok(onShellEdge || Math.abs(noseSurfaceDepthAt(local.x, local.y) - local.z) < 0.003, `継ぎ足した縁が、外板の面の上にも、外板の開口の縁の上にも無い（輪の点 ${i}、外板の縁の点 ${from}、面から ${noseSurfaceDepthAt(local.x, local.y) - local.z} m、縁の線から ${distanceToSegment(edge, outerLoop[from], outerLoop[(from + 1) % shellCount])} m）`);
      }
      outerLoop.forEach((p, i) => {
        const mid = xyz(sash.patch, shellCount + i);
        assert.ok(Math.abs(noseSurfaceDepthAt(mid.x, mid.y) - (facing * mid.z - CAR_BODY_LENGTH / 2)) < 0.003, "継ぎ足しの途中が外板の面の上に無い");
        // 外の輪は外板の開口の縁とまったく同じ座標（隙間0）。
        assert.deepEqual(xyz(sash.patch, i), p);
      });
      // 継ぎ足した面の内の縁と、丸い縁の外の縁は同じ点（隙間0）。
      for (let i = 0; i < count; i += 1) assert.deepEqual(at(sash.paint, 0, i), patchEdge(i));
      // 壁の足元（輪 4）と稜（輪 0）は、同じ向きに回る。帯がねじれると、丸い縁が隅で折れ、溝の底がのぞく（2026-12-23）。
      const less = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
      const inner = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
      for (let i = 0; i < count; i += 1) {
        const next = (i + 1) % count;
        const [along, ridge] = [less(at(sash.paint, 4, next), at(sash.paint, 4, i)), less(patchEdge(next), patchEdge(i))];
        assert.ok(inner(along, ridge) >= -1e-9, `輪の点 ${i}：稜と壁の足元が逆に回る（足元 ${JSON.stringify(along)}、稜 ${JSON.stringify(ridge)}、足元の高さ ${at(sash.paint, 4, i).y}、x ${at(sash.paint, 4, i).x}）`);
      }
      // 壁の向き（写真2枚から測った）：窓の下は水平（車体の前後の向き）の棚、縦の辺は窓の面に垂直。
      const feet = Array.from({ length: count }, (_, i) => at(sash.paint, 4, i));
      const lowest = Math.min(...feet.map((p) => p.y));
      const wallCentre = feet.reduce((sum, p) => ({ x: sum.x + p.x / count, y: sum.y + p.y / count, z: sum.z + p.z / count }), { x: 0, y: 0, z: 0 });
      let sills = 0;
      let jambs = 0;
      feet.forEach((foot, i) => {
        const shoulder = at(sash.paint, 3, i);
        const wall = less(shoulder, foot);
        const reach = depth(shoulder) - depth(foot);
        assert.ok(depth(patchEdge(i)) - depth(shoulder) <= FRONT_WINDOW_SASH.lipM + 0.02, "稜の丸みが大きい");
        assert.ok(depth(foot) <= depth(patchEdge(i)) - 0.002 + 1e-9, "壁の足元が外板の縁より手前にある");
        if (reach < 0.005) return;
        const across = Math.abs(foot.x - feet[(i + 1) % count].x);
        const rise = Math.abs(foot.y - feet[(i + 1) % count].y);
        // 窓の下の辺は、面内で約 5° 傾いた長い辺（隅の丸みを除く）。
        if (foot.y < lowest + 0.12 && across > 0.002 && rise < across * 0.15) {
          sills += 1;
          assert.ok(Math.abs(wall.y) < 0.0015, `窓の下の棚が水平でない（奥行き ${reach} m で ${wall.y} m）`);
        }
        if (rise > 0.01 && across < rise * 0.15 && Math.abs(foot.y - wallCentre.y) < 0.3) {
          jambs += 1;
          const lean = less(wall, { x: normal.x * reach, y: normal.y * reach, z: normal.z * reach });
          assert.ok(Math.hypot(lean.x, lean.y, lean.z) < 0.001, "縦の壁が窓の面に垂直でない");
        }
      });
      assert.ok(lowest < wallCentre.y && sills > 10 && jambs > 10, `棚 ${sills} 点・縦の壁 ${jambs} 点`);
      // 戸の枠は、帯と同じ高さで、溝を挟んで帯の内にある。
      const plateFaceRing = Array.from({ length: count }, (_, i) => at(sash.paint, 10, i));
      feet.forEach((_, i) => assert.ok(Math.abs(depth(at(sash.paint, 6, i)) - depth(plateFaceRing[i])) < 1e-9, "帯と戸の枠の高さが違う"));
      // ゴムの内の縁（最後の輪）は、ガラスの外の面の上の、見えるガラスの縁。
      const sight = loop(FRONT_WINDOW_SIGHT_INSET, FRONT_WINDOW_SIGHT_CORNER_RADIUS);
      const sightCentre = sight.reduce((sum, p) => ({ x: sum.x + p.x / sight.length, y: sum.y + p.y / sight.length, z: sum.z + p.z / sight.length }), { x: 0, y: 0, z: 0 });
      const reach = Math.max(...sight.map((p) => Math.hypot(p.x - sightCentre.x, p.y - sightCentre.y, p.z - sightCentre.z)));
      for (let i = 0; i < count; i += 1) {
        const p = at(sash.rubber, 3, i);
        assert.ok(Math.abs(depth(p) + FRONT_GLASS_RECESS) < 1e-9, `ゴムの内の縁がガラスの外の面に無い（${depth(p)} m）`);
        // 窓の面の上で比べる（ゴムの内の縁はガラスの外の面にあり、見えるガラスの輪郭は窓の面の上にある）。
        const onPlane = { x: p.x - normal.x * depth(p), y: p.y - normal.y * depth(p), z: p.z - normal.z * depth(p) };
        assert.ok(Math.hypot(onPlane.x - sightCentre.x, onPlane.y - sightCentre.y, onPlane.z - sightCentre.z) <= reach + 1e-9, "ゴムの内の縁が見えるガラスの縁の外にある");
      }
    });
  }
});

test("運転台脇窓のガラスは平らな板で、外板より内側にあり、縁取りが開口の縁から始まる", () => {
  for (const { shell, stationOfZ } of cars) {
    [-1, 1].forEach((side, offset) => {
      const outerLoop = shell.holeLoops[2 + offset].map((vertex) => point(shell, vertex));
      const lowY = Math.min(...outerLoop.map((p) => p.y));
      const highY = Math.max(...outerLoop.map((p) => p.y));
      const feet = outerLoop.filter((p) => Math.abs(p.y - lowY) < 1e-9).sort((p, q) => stationOfZ(p.z) - stationOfZ(q.z));
      const apex = outerLoop.find((p) => Math.abs(p.y - highY) < 1e-9);
      const parts = buildQuarterGlass({ outerLoop, corners: [feet[0], apex, feet[feet.length - 1]], side, recess: CAB_QUARTER_GLASS_RECESS, thickness: CAB_QUARTER_GLASS_THICKNESS });
      const normal = parts.planeNormal;
      assert.ok(normal.x * side > 0, "ガラスの法線が車体の外を向いていない");
      // 開口の縁はどの点もガラスの外面より外（ガラスが外板を突き抜けない）。
      const origin = feet[0];
      const height = (p) => (p.x - origin.x) * normal.x + (p.y - origin.y) * normal.y + (p.z - origin.z) * normal.z;
      for (const p of outerLoop) assert.ok(height(p) - parts.planeOffset >= CAB_QUARTER_GLASS_RECESS - 1e-9, "ガラスが外板より外へ出ている");
      // ガラスの外面は1枚の平面。
      const glass = parts.glass.positions;
      const outerFace = [];
      for (let i = 0; i < glass.length / 3; i += 1) {
        const p = { x: glass[i * 3], y: glass[i * 3 + 1], z: glass[i * 3 + 2] };
        outerFace.push(height(p));
      }
      const levels = [...new Set(outerFace.map((h) => h.toFixed(9)))];
      assert.equal(levels.length, 2, `ガラスの面の高さ ${levels.join(", ")}（外面と内面の2枚のはず）`);
      // 縁取りの外縁は開口の縁と同じ座標。
      outerLoop.forEach((p, i) => {
        assert.equal(parts.reveal.positions[i * 3], p.x);
        assert.equal(parts.reveal.positions[i * 3 + 1], p.y);
        assert.equal(parts.reveal.positions[i * 3 + 2], p.z);
      });
    });
  }
});

test("運転台脇窓の車内側の枠は、ガラスの縁から壁まで小口を覆い、壁から縁の高さだけ立つ（2026-11-12）", () => {
  const section = interiorLayout.cab.sideWindowFrame;
  for (const { shell, stationOfZ } of cars) {
    [-1, 1].forEach((side, offset) => {
      const outerLoop = shell.holeLoops[2 + offset].map((vertex) => point(shell, vertex));
      const lowY = Math.min(...outerLoop.map((p) => p.y));
      const highY = Math.max(...outerLoop.map((p) => p.y));
      const feet = outerLoop.filter((p) => Math.abs(p.y - lowY) < 1e-9).sort((p, q) => stationOfZ(p.z) - stationOfZ(q.z));
      const apex = outerLoop.find((p) => Math.abs(p.y - highY) < 1e-9);
      const corners = [feet[0], apex, feet[feet.length - 1]];
      const parts = buildQuarterGlass({ outerLoop, corners, side, recess: CAB_QUARTER_GLASS_RECESS, thickness: CAB_QUARTER_GLASS_THICKNESS });
      const n = parts.planeNormal;
      const glassInner = parts.planeOffset - CAB_QUARTER_GLASS_THICKNESS;
      const height = (p) => (p.x - corners[0].x) * n.x + (p.y - corners[0].y) * n.y + (p.z - corners[0].z) * n.z;
      // 壁：ガラスの面に平行な平らな面（ガラスの車内側の面から 7 cm 車内）の格子。
      const wallHeight = glassInner - 0.07;
      const wall = [];
      for (let i = -8; i <= 20; i += 1) {
        for (let j = -8; j <= 20; j += 1) {
          const a = i / 12;
          const b = j / 12;
          const onPlane = {
            x: corners[0].x + (corners[2].x - corners[0].x) * a + (corners[1].x - corners[0].x) * b,
            y: corners[0].y + (corners[2].y - corners[0].y) * a + (corners[1].y - corners[0].y) * b,
            z: corners[0].z + (corners[2].z - corners[0].z) * a + (corners[1].z - corners[0].z) * b,
          };
          wall.push({ x: onPlane.x + n.x * wallHeight, y: onPlane.y + n.y * wallHeight, z: onPlane.z + n.z * wallHeight });
        }
      }
      const frame = buildQuarterInnerFrame({ corners, planeNormal: n, glassInnerOffset: glassInner, wall, section });
      const points = [];
      for (let i = 0; i < frame.positions.length / 3; i += 1) points.push({ x: frame.positions[i * 3], y: frame.positions[i * 3 + 1], z: frame.positions[i * 3 + 2] });
      const heights = points.map(height);
      // ガラスの車内側の面より外へ出ない（ガラスを突き抜けない）。
      assert.ok(Math.max(...heights) <= glassInner + 1e-9, `枠がガラスの面より ${Math.max(...heights) - glassInner} m 外`);
      // ガラスの面に着く（すき間から小口が見えない）。
      assert.ok(glassInner - Math.max(...heights) < 0.001, "枠がガラスの面に着いていない");
      // 縁は壁から rimProudM 立ち、縁の外は壁の裏へ入る。
      const mostInward = Math.min(...heights);
      assert.ok(Math.abs(wallHeight - mostInward - section.rimProudM) < 0.0005, `縁の高さ ${wallHeight - mostInward} m`);
      const ringCount = 11;
      const perRing = points.length / ringCount;
      assert.ok(Number.isInteger(perRing));
      for (const h of heights.slice(points.length - perRing)) assert.ok(h > wallHeight + 0.005, "縁の外が壁の裏へ入っていない");
      // ガラスにかぶせる縁は、3隅の三角形の辺より lipM 内（ガラスの縁を覆う）。縁の外は辺から flare ＋ 縁の幅。
      const edges = corners.map((a, i) => [a, corners[(i + 1) % 3]]);
      const centre = { x: (corners[0].x + corners[1].x + corners[2].x) / 3, y: (corners[0].y + corners[1].y + corners[2].y) / 3, z: (corners[0].z + corners[1].z + corners[2].z) / 3 };
      const signedDistance = (p) => Math.max(...edges.map(([a, b]) => {
        const e = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
        const out = { x: e.y * n.z - e.z * n.y, y: e.z * n.x - e.x * n.z, z: e.x * n.y - e.y * n.x };
        const length = Math.hypot(out.x, out.y, out.z);
        const sign = ((centre.x - a.x) * out.x + (centre.y - a.y) * out.y + (centre.z - a.z) * out.z) > 0 ? -1 : 1;
        return (sign * ((p.x - a.x) * out.x + (p.y - a.y) * out.y + (p.z - a.z) * out.z)) / length;
      }));
      const lip = points.slice(0, perRing).map(signedDistance);
      assert.ok(Math.abs(Math.max(...lip) + section.lipM) < 1e-6, `ガラスにかぶせる縁が辺から ${Math.max(...lip)} m`);
      const outer = points.slice(points.length - perRing).map(signedDistance);
      assert.ok(Math.abs(Math.max(...outer) - section.flareM - section.rimWidthM) < 1e-6, `縁の外が辺から ${Math.max(...outer)} m`);
    });
  }
});
