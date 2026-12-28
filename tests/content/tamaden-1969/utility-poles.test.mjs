// 歩道の縁の電柱と街灯（utilityLines.ts）の、架線の柱との並び。
//
// 確かめたいのは：街灯が実際の架線の柱の距離程にあること、電柱が架線の柱のすぐ隣に立たないこと、
// 同じ側の電柱が全線の間隔（約30 m）より詰まらないこと。2026-12-04 に、道玄坂上の出口で柱が
// 7〜8 m おきに並び、全線で街灯が架線の柱から外れていたのを直した。
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import * as THREE from "three";

import { CONTACT_LINE_POLE_KERB_SETBACK_M, createContactLine, planContactLineSupports } from "../../../content/tamaden-1969/runtime/contactLine.ts";
import { replaceReusingInstanced } from "../../../content/tamaden-1969/runtime/instancedReuse.ts";
import { islandSpanFor } from "../../../content/tamaden-1969/runtime/safetyZoneLayout.ts";
import { SHARED_TRACK_START, SPINE_LENGTH, STOPS, trackCentreSpacing_m } from "../../../content/tamaden-1969/runtime/tamadenRoute.ts";
import { loadRuntime } from "./runtimeModule.mjs";

const { kerbOffsetAt, worldPoint } = await loadRuntime("routeFrame.ts");
const { CONTACT_LINE_ANCHORS, PHOTO_READ_SPANS } = await loadRuntime("contactLineAnchors.ts");
const { createUtilityLines, UTILITY_POLE, UTILITY_POLE_CLEAR_SPANS, planStreetLamps, planUtilityPoles, utilityPoleCandidatePoints } = await loadRuntime("utilityLines.ts");

// createScene.ts の架線と同じ割り付け（専用軌道の門形と、写真で読んだ柱の対の位置に必ず立つ）。
const contactLine = {
  pointAt: (distanceM, lateralM) => worldPoint(distanceM, lateralM),
  fromM: 0,
  toM: SPINE_LENGTH,
  trackOffsetsM: [-trackCentreSpacing_m / 2, trackCentreSpacing_m / 2],
  poleOffsetAt: (distanceM, side) => kerbOffsetAt(distanceM, side) + CONTACT_LINE_POLE_KERB_SETBACK_M,
  railTopY: 0,
  ...CONTACT_LINE_ANCHORS,
};
const supports = planContactLineSupports(contactLine);
const supportsM = supports.map((support) => support.distanceM);
const lamps = planStreetLamps();
const poles = planUtilityPoles(lamps);

test("街灯は架線の柱の距離程にある", () => {
  assert.ok(lamps.length > 50);
  for (const lamp of lamps) {
    assert.ok(lamp.distance >= SHARED_TRACK_START);
    assert.ok(supportsM.some((support) => Math.abs(support - lamp.distance) < 1e-6), `街灯 ${lamp.distance.toFixed(1)} m に架線の柱が無い`);
  }
});

test("電柱は架線の柱のすぐ隣に立たない", () => {
  assert.ok(poles.length > 100);
  for (const pole of poles) {
    const nearest = Math.min(...supportsM.map((support) => Math.abs(support - pole.distanceM)));
    assert.ok(nearest >= UTILITY_POLE.clearOfContactPoleM - 1e-6, `電柱 ${pole.distanceM.toFixed(1)} m は架線の柱から ${nearest.toFixed(1)} m`);
  }
});

test("同じ側の電柱は、架線の柱が詰まる曲線でも全線の間隔より詰まらない", () => {
  for (const side of [1, -1]) {
    const along = poles.filter((pole) => pole.side === side).map((pole) => pole.distanceM);
    for (let i = 1; i < along.length; i += 1) {
      assert.ok(along[i] - along[i - 1] >= UTILITY_POLE.minSpacingM - 1e-6, `${along[i - 1].toFixed(1)} → ${along[i].toFixed(1)} m`);
    }
  }
});

test("写真で電柱が無いと分かる所に落ちた柱だけが消え、ほかの柱は動かない", () => {
  const all = planUtilityPoles(lamps, undefined, []);
  const key = (pole) => `${pole.side} ${pole.distanceM.toFixed(3)}`;
  // どの柱でも同じ：前後1 m を「無い」と渡すと、その1本だけが消える。
  for (const gone of all.filter((_, index) => index % 11 === 0)) {
    const planned = planUtilityPoles(lamps, undefined, [{ side: gone.side, fromM: gone.distanceM - 1, toM: gone.distanceM + 1 }]);
    assert.deepEqual(planned.map(key), all.filter((pole) => pole !== gone).map(key), `${key(gone)} を外す`);
  }
  // 道玄坂上の交差点の北西の歩道の縁（東急フォトミュージアム 品番02088001900 に柱が無い）。実行時の柱はここの (−371.86, 143.30) に落ちていた。
  const inClearSpan = UTILITY_POLE_CLEAR_SPANS.some(({ side, fromM, toM }) => [...Array(41).keys()].some((i) => {
    const distanceM = fromM + (toM - fromM) * i / 40;
    const point = worldPoint(distanceM, side * (kerbOffsetAt(distanceM, side) + UTILITY_POLE.setBackM));
    return Math.hypot(point.x + 371.86, point.z - 143.30) < 0.15;
  }));
  assert.ok(inClearSpan, "写真に無い柱の位置が、立てない範囲に入っていない");
});

test("大橋の島のわきでは、写真で読んだ位置に架線の柱が立ち、街灯は写真で読んだ側の柱に付く", () => {
  // Sassy 0115：渋谷行きの島の西の端の約7 m 東。南（+）の柱に腕の街灯が付く。
  // Sassy 0114：二子玉川行きの島の東の端の約2 m 西。街灯の側は読めない。
  const ohashi = STOPS.find((stop) => stop.id === "ohashi");
  const besideStop = PHOTO_READ_SPANS.filter((span) => Math.abs(span.distanceM - ohashi.distance) < 50);
  const [east, west] = besideStop.map((span) => span.distanceM);
  const upIslandWestEnd = islandSpanFor(ohashi, -1).to;
  const downIslandEastEnd = islandSpanFor(ohashi, 1).from;
  assert.ok(upIslandWestEnd - east > 3 && upIslandWestEnd - east < 11, `渋谷行きの島の端から ${upIslandWestEnd - east} m`);
  assert.ok(Math.abs(downIslandEastEnd - west) <= 4, `二子玉川行きの島の端から ${downIslandEastEnd - west} m`);
  for (const span of besideStop) {
    assert.ok(supportsM.some((support) => Math.abs(support - span.distanceM) < 1e-6), `${span.distanceM} m に架線の柱が無い`);
    if (span.lampSide === undefined) continue;
    const lamp = lamps.find((candidate) => Math.abs(candidate.distance - span.distanceM) < 1e-6);
    assert.ok(lamp && Math.sign(lamp.lateral) === span.lampSide, `${span.distanceM} m の街灯が、写真の側の柱に無い`);
  }
});

test("国道246号の口では、南東の側に柱が無く、スパン線は道に沿った線に留まる。街灯も付かない", () => {
  // 『よみがえる玉電』24〜25頁・29頁（1969年2月）：口の車道に柱は無い。金具は線路の約 7.6〜8.7 m 南東（29頁上）。
  const [wire] = CONTACT_LINE_ANCHORS.carrierWires;
  const [from, to] = [wire.points[0].distanceM, wire.points.at(-1).distanceM];
  const inMouth = supports.filter(({ distanceM }) => distanceM > from + 0.01 && distanceM < to - 0.01);
  assert.ok(inMouth.length >= 5);
  for (const { distanceM, ends } of inMouth) {
    assert.deepEqual([ends[1].post, ends[-1].post], [false, true], `${distanceM.toFixed(1)} m`);
    // 線は、線路の南東側の、写真で読んだ金具のあたり（約641 m まで）を通り、三軒茶屋側の角の柱へまっすぐ離れていく。
    // 口に縁石は無いので、縁石の表とは比べない。
    assert.ok(ends[1].offsetM > 5 && ends[1].offsetM < (distanceM < 642 ? 10.5 : kerbOffsetAt(to, 1) + 0.5), `${distanceM.toFixed(1)} m の線は ${ends[1].offsetM.toFixed(1)} m`);
    assert.ok(!lamps.some((lamp) => Math.abs(lamp.distance - distanceM) < 1e-6));
  }
  const clamp = supports.reduce((best, support) => (Math.abs(support.distanceM - 626.9) < Math.abs(best.distanceM - 626.9) ? support : best));
  assert.ok(Math.abs(clamp.distanceM - 626.9) < 3 && Math.abs(clamp.ends[1].offsetM - 8.3) < 1.5);
  for (const end of [from, to]) assert.ok(supports.some(({ distanceM, ends }) => Math.abs(distanceM - end) < 1e-6 && ends[1].post));
});

test("写真で読んだ柱の対は、手前の街の柱を動かさない", () => {
  const without = planContactLineSupports({
    pointAt: (distanceM, lateralM) => worldPoint(distanceM, lateralM),
    fromM: 0,
    toM: SPINE_LENGTH,
    trackOffsetsM: [-trackCentreSpacing_m / 2, trackCentreSpacing_m / 2],
    poleOffsetAt: (distanceM, side) => kerbOffsetAt(distanceM, side) + CONTACT_LINE_POLE_KERB_SETBACK_M,
    railTopY: 0,
    fixedSupportsM: CONTACT_LINE_ANCHORS.fixedSupportsM,
  }).map((support) => support.distanceM);
  const first = PHOTO_READ_SPANS[0].distanceM;
  // 割り直すのは手前の2スパンまで。その東の柱は、表が無いときと同じ所に立つ。
  const untouched = (list) => list.filter((d) => d < first - 60);
  assert.deepEqual(untouched(supportsM), untouched(without));
});

// ---- 描いた路面と建物の上で ----------------------------------------------------------------
const PUBLIC = new URL("../../../public/tamaden-1969/", import.meta.url);
const readPublic = async (path) => JSON.parse(await readFile(new URL(path, PUBLIC), "utf8"));

test("架線の柱を道の外へ逃がす先は、路面の索引の格子に入っている", async () => {
  // 索引に無い格子は「車道でない」と答えるので、入っていないと、逃がした柱が車道に立ったままになる（2026-12-24）。
  const { RoadSurfaceIndex } = await loadRuntime("roadPaintDrape.ts");
  const cellsOf = (points) => RoadSurfaceIndex.wantedCells([new THREE.Mesh(new THREE.BufferGeometry().setFromPoints(points))]);
  const indexed = new Set([...cellsOf(utilityPoleCandidatePoints())].map(String));
  let missing = 0;
  let tried = 0;
  for (let d = SHARED_TRACK_START; d <= SPINE_LENGTH; d += 0.7) {
    for (const side of [1, -1]) {
      for (let push = 0; push <= 2.5; push += 0.25) {
        const lateral = side * (kerbOffsetAt(d, side) + CONTACT_LINE_POLE_KERB_SETBACK_M + push);
        tried += 1;
        for (const cell of cellsOf([worldPoint(d, lateral)])) if (!indexed.has(String(cell))) missing += 1;
      }
    }
  }
  assert.ok(missing / tried < 0.002, `${tried} 点のうち ${missing} 点が索引の外`);
});

test("電柱と架線の柱は、建物の中に立たない", async () => {
  const { buildings } = await readPublic("buildings-runtime-v1.json");
  const inside = (x, z) => buildings.findIndex(([cx, cz, headingHalf, w, d]) => {
    const h = (headingHalf * 0.5 * Math.PI) / 180;
    const [dx, dz] = [x - cx / 100, z - cz / 100];
    return Math.abs(dx * -Math.cos(h) + dz * -Math.sin(h)) < w / 200 && Math.abs(dx * Math.sin(h) + dz * -Math.cos(h)) < d / 200;
  });
  for (const { distanceM, lateralM } of poles) {
    const p = worldPoint(distanceM, lateralM);
    assert.equal(inside(p.x, p.z), -1, `電柱 ${distanceM.toFixed(1)} m（横 ${lateralM.toFixed(1)}）が建物の中`);
  }
  for (const { distanceM, ends } of supports) {
    if (distanceM < SHARED_TRACK_START) continue;
    for (const side of [1, -1]) {
      if (!ends[side].post) continue;
      const p = worldPoint(distanceM, side * ends[side].offsetM);
      assert.equal(inside(p.x, p.z), -1, `架線の柱 ${distanceM.toFixed(1)} m（側 ${side}）が建物の中`);
    }
  }
});

// 街路のタイルが入れ替わるたびに、柱を立て直す。新しい InstancedMesh を作ると、描くときにシェーダを1本ずつ組み直して
// 止まる（instancedReuse.ts）。
test("街路が入れ替わって柱を立て直しても、電柱・架線の InstancedMesh は同じ物のまま、中身は新しく作ったのと同じ", () => {
  // 40 m 角の升のうち、縦横とも3つに1つが車道の街路。
  const blocked = (x, z) => Math.round(x / 40) % 3 === 0 && Math.round(z / 40) % 3 === 0;
  const materials = { pole: new THREE.Material(), hardware: new THREE.Material(), insulator: new THREE.Material(), wire: new THREE.Material() };
  const [wire, structure, portal] = [new THREE.Material(), new THREE.Material(), new THREE.Material()];
  const build = (onRoad) => {
    const parent = new THREE.Group();
    createUtilityLines(parent, planUtilityPoles(lamps, onRoad), materials);
    createContactLine(parent, wire, {
      ...contactLine, structureMaterial: structure, portalMaterial: portal, contactWireHeightM: 5,
      supportStyleAt: (distanceM) => (distanceM < 300 ? "portal" : "pole"),
      poleBlocked: (_, foot) => onRoad?.(foot.x, foot.z) ?? false,
    });
    return [...parent.children];
  };
  const group = new THREE.Group();
  replaceReusingInstanced(group, build(), 0, 1.15);
  const before = [...group.children];
  const fresh = build(blocked);
  assert.ok(fresh.some((mesh) => mesh.count !== before.find((other) => other.name === mesh.name)?.count), "柱の数が変わる街路で確かめる");
  assert.equal(new Set(fresh.map((mesh) => mesh.name)).size, fresh.length, "名前は1つの形に1つ");
  assert.equal(replaceReusingInstanced(group, build(blocked), 0, 1.15), 0);
  for (const mesh of fresh) {
    const kept = group.children.find((other) => other.name === mesh.name);
    assert.ok(before.includes(kept), `${mesh.name} を作り直した`);
    assert.equal(kept.count, mesh.count);
    assert.deepEqual(kept.instanceMatrix.array.slice(0, mesh.count * 16), mesh.instanceMatrix.array);
    assert.deepEqual(kept.geometry.attributes.position.array, mesh.geometry.attributes.position.array, `${mesh.name} の形が違う`);
  }
});
