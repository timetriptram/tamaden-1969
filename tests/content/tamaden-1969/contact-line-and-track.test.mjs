// 架線（contactLine.ts）と線路の断面（trackGeometry.ts）。
//
// 確かめたいのは：トロリ線の下面がパンタグラフの舟上端の高さにあること、
// 曲線でもトロリ線が軌道中心から外れすぎないこと、柱が道路の両側に対で
// 立つこと、レール面が車輪の踏面の高さにあること、併用軌道の断面に段差の
// 抜けが無いこと。
import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";

import { installFakeDom } from "./fakeDom.mjs";
import { loadRuntime } from "./runtimeModule.mjs";

import { PANTOGRAPH_CONTACT_SHOE_TOP_Y, PANTOGRAPH_DIAMOND_HALF_LENGTH } from "../../../content/tamaden-1969/runtime/deha200Geometry.ts";
import { WHEEL_CENTER_Y, WHEEL_RADIUS } from "../../../content/tamaden-1969/runtime/deha200Running.ts";
import {
  CONTACT_WIRE_HEIGHT_M,
  CONTACT_WIRE_MAX_OFFSET_M,
  CONTACT_LINE_SPAN_PITCH_M,
  PORTAL_BEAM_UNDERSIDE_M,
  createLatticePortalGeometry,
  createContactLine,
  planContactLineSupports,
} from "../../../content/tamaden-1969/runtime/contactLine.ts";
import {
  EMBEDDED_PAVING,
  EMBEDDED_RAIL,
  RAIL_HALF_GAUGE_M,
  RAIL_TOP_Y,
  embeddedSettGeometry,
  embeddedSurfaceOffsetM,
  embeddedTrackGeometries,
  flatBottomRailGeometry,
  flatBottomRailParts,
  FLAT_BOTTOM_TREAD_HALF_M,
  roadGrooveGeometry,
  routeFrames,
} from "../../../content/tamaden-1969/runtime/trackGeometry.ts";
import { RoadSurfaceIndex, drapePaintMesh, drapeStreetRail, ROAD_PAINT_LIFT_M, STREET_GROOVE_DROP_M } from "../../../content/tamaden-1969/runtime/roadPaintDrape.ts";

/** 200 m 直線のあと半径40 mで90°曲がり、また直線。y は 0。 */
const RADIUS = 40;
const STRAIGHT = 200;
const ARC = (Math.PI / 2) * RADIUS;
function centreAt(d) {
  if (d <= STRAIGHT) return { x: 0, z: d, heading: 0 };
  if (d <= STRAIGHT + ARC) {
    const a = (d - STRAIGHT) / RADIUS;
    return { x: RADIUS - RADIUS * Math.cos(a), z: STRAIGHT + RADIUS * Math.sin(a), heading: a };
  }
  const rest = d - STRAIGHT - ARC;
  return { x: RADIUS + rest, z: STRAIGHT + RADIUS, heading: Math.PI / 2 };
}
const pointAt = (d, lateral) => {
  const c = centreAt(d);
  // worldPoint と同じ：lateral は接線 (sin h, 0, cos h) を (tz, 0, −tx) へ回したもの。
  return new THREE.Vector3(c.x + Math.cos(c.heading) * lateral, 0, c.z - Math.sin(c.heading) * lateral);
};
const layout = {
  pointAt,
  fromM: 0,
  toM: STRAIGHT + ARC + 150,
  trackOffsetsM: [-1.6, 1.6],
  poleOffsetAt: () => 11.4,
  railTopY: RAIL_TOP_Y,
};

test("レール面は車輪の踏面の高さ", () => {
  assert.equal(RAIL_TOP_Y, WHEEL_CENTER_Y - WHEEL_RADIUS);
});

test("トロリ線の下面はパンタグラフの舟上端と同じ高さ", () => {
  assert.equal(CONTACT_WIRE_HEIGHT_M, PANTOGRAPH_CONTACT_SHOE_TOP_Y);
  const parent = new THREE.Group();
  createContactLine(parent, new THREE.MeshBasicMaterial(), layout);
  const wires = parent.getObjectByName("overhead-wires-instanced");
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  let contactSegments = 0;
  for (let i = 0; i < wires.count; i += 1) {
    wires.getMatrixAt(i, matrix);
    matrix.decompose(position, quaternion, scale);
    const axis = new THREE.Vector3(0, 1, 0).applyQuaternion(quaternion);
    // ほぼ水平な太い線がトロリ線。下面＝中心−半径。
    if (Math.abs(axis.y) < 0.05 && scale.x > 0.015) {
      contactSegments += 1;
      assert.ok(Math.abs(position.y - scale.x - (RAIL_TOP_Y + PANTOGRAPH_CONTACT_SHOE_TOP_Y)) < 1e-4, `segment ${i} at ${position.y}`);
    }
  }
  assert.ok(contactSegments > 20);
});

test("線路が縦に曲がる所でも、トロリ線の下面は舟の上端の高さから離れない", () => {
  // 直線の上に、半径 1,000 m の縦の曲がり（山）を置く。支持の間を1本でまっすぐ張ると、30 m の中ほどで
  // レール面が線へ約 11 cm 近づく。実測で、上通の約 1,000 m の所で舟が線を 94 mm 越えていた。
  const CREST_RADIUS_M = 1000;
  const heightAt = (d) => -((d - 100) ** 2) / (2 * CREST_RADIUS_M);
  const hill = { ...layout, toM: 200, pointAt: (d, lateral) => new THREE.Vector3(lateral, heightAt(d), d) };
  const parent = new THREE.Group();
  createContactLine(parent, new THREE.MeshBasicMaterial(), hill);
  const wires = parent.getObjectByName("overhead-wires-instanced");
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  let checked = 0;
  let worstM = 0;
  for (let i = 0; i < wires.count; i += 1) {
    wires.getMatrixAt(i, matrix);
    matrix.decompose(position, quaternion, scale);
    const axis = new THREE.Vector3(0, 1, 0).applyQuaternion(quaternion);
    if (Math.abs(axis.y) > 0.2 || scale.x <= 0.015) continue;
    // 線分の両端と中ほどで、下面とレール面の差を見る。
    for (const t of [-0.5, 0, 0.5]) {
      const point = position.clone().addScaledVector(axis, t * scale.y);
      const gapM = point.y - scale.x - (heightAt(point.z) + RAIL_TOP_Y + PANTOGRAPH_CONTACT_SHOE_TOP_Y);
      worstM = Math.max(worstM, Math.abs(gapM));
      checked += 1;
    }
  }
  assert.ok(checked > 30);
  assert.ok(worstM < 0.005, `いちばん大きい差 ${(worstM * 1000).toFixed(1)} mm`);
});

test("直線は30 mごと、曲線ではトロリ線が軌道中心から外れすぎないところまで詰める", () => {
  const supports = planContactLineSupports(layout);
  const spans = supports.slice(1).map((s, i) => [supports[i].distanceM, s.distanceM]);
  const straight = spans.filter(([a, b]) => b <= STRAIGHT);
  assert.ok(straight.every(([a, b]) => Math.abs(b - a - CONTACT_LINE_SPAN_PITCH_M) < 1e-6));
  const curved = spans.filter(([a, b]) => a >= STRAIGHT && b <= STRAIGHT + ARC);
  assert.ok(curved.length >= 4 && curved.every(([a, b]) => b - a < CONTACT_LINE_SPAN_PITCH_M));
  // どのスパンでも、トロリ線（柱の間の直線）と軌道中心の水平距離は上限以下。
  supports.slice(1).forEach((next, i) => {
    const last = supports[i];
    layout.trackOffsetsM.forEach((track, k) => {
      const a = pointAt(last.distanceM, track + last.staggerM[k]);
      const b = pointAt(next.distanceM, track + next.staggerM[k]);
      for (let t = 0; t <= 1; t += 0.05) {
        const onWire = a.clone().lerp(b, t);
        const centre = pointAt(last.distanceM + (next.distanceM - last.distanceM) * t, track);
        assert.ok(onWire.distanceTo(centre) <= CONTACT_WIRE_MAX_OFFSET_M + 0.03, `span ${i} track ${k}`);
      }
    });
  });
});

test("曲線ではトロリ線を外側へ振る", () => {
  const supports = planContactLineSupports(layout);
  // この曲線は +x 側（route の +lateral から見て）へ曲がるので、外側は −lateral。
  const inCurve = supports.filter((s) => s.distanceM > STRAIGHT + 10 && s.distanceM < STRAIGHT + ARC - 10);
  assert.ok(inCurve.length > 0 && inCurve.every((s) => s.staggerM.every((v) => v < 0)));
});

test("脇道の口（柱の足が車道に落ちる所）には柱を立てず、縁石に沿ってずらす", () => {
  // 直線の 85–95 m で +lateral の側に幅10 mの脇道が口を開けている。そのままなら 90 m に柱が立つ。
  const mouth = (foot) => foot.x > 0 && foot.z > 85 && foot.z < 95;
  assert.ok(planContactLineSupports(layout).some((s) => s.distanceM === 90));
  const supports = planContactLineSupports({ ...layout, poleBlocked: (distanceM, foot) => mouth(foot) });
  for (const { distanceM } of supports) {
    for (const side of [-1, 1]) assert.ok(!mouth(pointAt(distanceM, side * 11.4)), `pole at ${distanceM}`);
  }
  assert.ok(supports.some((s) => s.distanceM === 84));
  const spans = supports.slice(1).map((s, i) => s.distanceM - supports[i].distanceM);
  assert.ok(spans.every((span) => span >= 6 - 1e-6 && span <= CONTACT_LINE_SPAN_PITCH_M + 1e-6));
});

test("広い口では、片側の柱の代わりに、道に沿って渡した線にスパン線を留める", () => {
  // 直線の 60–150 m で +lateral の側が口。両端の柱のあいだに線を渡し、途中の1点は柱の線より 2 m 内側を通る。
  const local = { ...layout, localSupportsM: [60, 100, 150], carrierWires: [{ side: 1, points: [{ distanceM: 60 }, { distanceM: 100, lateralM: 9.4 }, { distanceM: 150 }] }] };
  const supports = planContactLineSupports(local);
  const between = supports.filter((s) => s.distanceM > 60.5 && s.distanceM < 149.5);
  assert.ok(between.length >= 3);
  for (const { distanceM, ends } of between) {
    assert.equal(ends[1].post, false, `${distanceM} m`);
    assert.equal(ends[-1].post, true);
    const t = distanceM <= 100 ? (distanceM - 60) / 40 : (150 - distanceM) / 50;
    assert.ok(Math.abs(ends[1].offsetM - (11.4 - 2 * t)) < 1e-6, `${distanceM} m の線の横位置 ${ends[1].offsetM}`);
  }
  assert.ok(supports.filter((s) => [60, 150].includes(s.distanceM)).every((s) => s.ends[1].post && s.ends[-1].post));
  const parent = new THREE.Group();
  assert.equal(createContactLine(parent, new THREE.MeshBasicMaterial(), local).poleCount, supports.length * 2 - between.length);
});

test("前後にずらしても車道に落ちる柱は、近くの歩道まで道の外へ逃がす", () => {
  // どこも、縁石の線から 1 m 外まで車道。
  const supports = planContactLineSupports({ ...layout, poleBlocked: (distanceM, foot) => distanceM < STRAIGHT && Math.abs(foot.x) < 12.4 });
  const straight = supports.filter((s) => s.distanceM < STRAIGHT);
  assert.ok(straight.length > 3);
  for (const { ends } of straight) for (const side of [-1, 1]) assert.ok(ends[side].offsetM >= 12.4 && ends[side].offsetM < 12.8);
});

test("柱は道路の両側に対で立つ", () => {
  const parent = new THREE.Group();
  const stats = createContactLine(parent, new THREE.MeshBasicMaterial(), layout);
  assert.equal(stats.poleCount, stats.spanCount * 2);
  assert.equal(stats.drawCalls, 4);
});

test("平底レールの上面はレール面、断面は外向き", () => {
  const frames = routeFrames(pointAt, 0, 10, 1, 0.686, RAIL_TOP_Y);
  const geometry = flatBottomRailGeometry(frames);
  geometry.computeBoundingBox();
  assert.ok(Math.abs(geometry.boundingBox.max.y - RAIL_TOP_Y) < 1e-6);
  // 頭の上面の法線は上を向く。
  const normal = geometry.attributes.normal;
  const position = geometry.attributes.position;
  let upward = 0;
  for (let i = 0; i < position.count; i += 1) {
    if (Math.abs(position.getY(i) - RAIL_TOP_Y) < 1e-6 && normal.getY(i) > 0.99) upward += 1;
  }
  assert.ok(upward > 0);
});

test("併用軌道：レールの頭はレール面、溝はその下、舗装はわずか下で、上向きの面が表", () => {
  const frames = routeFrames(pointAt, 0, 20, 2, 0, RAIL_TOP_Y);
  const parts = embeddedTrackGeometries(frames, [-1.6, 1.6], { pavingHalfWidthM: 2.8, skirtM: 2.5, skirtDropM: 0.22 });
  for (const geometry of Object.values(parts)) geometry.computeBoundingBox();
  assert.ok(Math.abs(parts.running.boundingBox.max.y - RAIL_TOP_Y) < 1e-6);
  assert.ok(Math.abs(parts.running.boundingBox.min.y - RAIL_TOP_Y) < 1e-6, "光る帯は平ら");
  assert.ok(Math.abs(parts.groove.boundingBox.min.y - (RAIL_TOP_Y - EMBEDDED_RAIL.grooveDepthM)) < 1e-6);
  assert.ok(parts.paving.boundingBox.max.y <= RAIL_TOP_Y - EMBEDDED_RAIL.pavingBelowRailM + 1e-6);
  // 光る帯は4本のレールに1本ずつ：直線区間の x で4つの塊になる。
  const xs = new Set();
  const p = parts.running.attributes.position;
  for (let i = 0; i < p.count; i += 1) xs.add(Math.round(p.getX(i) * 10));
  assert.deepEqual([...xs].sort((a, b) => a - b), [-23, -9, 9, 23]);
  // 水平な面（舗装・光る帯・溝の底）はすべて上向き。
  for (const [name, geometry] of Object.entries(parts)) {
    const n = geometry.attributes.normal;
    for (let i = 0; i < n.count; i += 1) {
      if (Math.abs(n.getY(i)) > 0.9) assert.ok(n.getY(i) > 0, `${name} vertex ${i} faces down`);
    }
  }
});

test("併用軌道の横断形：レール間は舗装の高さ、外へすり付けて道路の高さ", () => {
  const spacing = 3.2;
  const outer = spacing / 2 + RAIL_HALF_GAUGE_M + EMBEDDED_PAVING.marginM;
  assert.equal(embeddedSurfaceOffsetM(0, spacing), -EMBEDDED_RAIL.pavingBelowRailM);
  assert.equal(embeddedSurfaceOffsetM(-outer, spacing), -EMBEDDED_RAIL.pavingBelowRailM);
  assert.equal(embeddedSurfaceOffsetM(outer + EMBEDDED_PAVING.skirtM + 3, spacing), -EMBEDDED_PAVING.skirtDropM);
  const mid = embeddedSurfaceOffsetM(outer + EMBEDDED_PAVING.skirtM / 2, spacing);
  assert.ok(mid < -EMBEDDED_RAIL.pavingBelowRailM && mid > -EMBEDDED_PAVING.skirtDropM);
});

test("道玄坂上の敷石：レールの頭と溝を塞がず、舗装のわずか上、uv はメートル", () => {
  const frames = routeFrames(pointAt, 0, 20, 1, 0, RAIL_TOP_Y);
  const geometry = embeddedSettGeometry(frames, [-1.6, 1.6], 2.786);
  const position = geometry.attributes.position;
  const uv = geometry.attributes.uv;
  const rails = [-1.6, 1.6].flatMap((t) => [t - RAIL_HALF_GAUGE_M, t + RAIL_HALF_GAUGE_M]);
  const reach = EMBEDDED_RAIL.headWidthM / 2 + EMBEDDED_RAIL.grooveWidthM;
  for (let i = 0; i < position.count; i += 1) {
    assert.ok(position.getY(i) < RAIL_TOP_Y && position.getY(i) > RAIL_TOP_Y - EMBEDDED_RAIL.pavingBelowRailM);
  }
  // 敷石の三角形の中心は、どのレールの頭・溝の幅にも入らない（直線区間で x が横位置）。
  for (let t = 0; t < geometry.index.count; t += 3) {
    const x = [0, 1, 2].reduce((sum, k) => sum + position.getX(geometry.index.getX(t + k)), 0) / 3;
    for (const rail of rails) assert.ok(Math.abs(x - rail) > reach * 0.5, `sett over rail at ${x}`);
  }
  // uv の u は横位置そのもの（メートル）。
  assert.ok(Math.abs(uv.getX(0) - position.getX(0)) < 1e-6);
});

test("路面の塗りは、その点でいちばん高い上向きの路面の上に載る", () => {
  // 2段の路面：x<0 は高さ0、x>0 は0.2 m 高い。塗りは両方にまたがる。
  const low = new THREE.Mesh(new THREE.PlaneGeometry(4, 4).rotateX(-Math.PI / 2).translate(-1, 0, 0));
  const high = new THREE.Mesh(new THREE.PlaneGeometry(2, 4).rotateX(-Math.PI / 2).translate(1, 0.2, 0));
  const paint = new THREE.Mesh(new THREE.PlaneGeometry(3, 0.5, 6, 1).rotateX(-Math.PI / 2).translate(0, 0.5, 0));
  const index = new RoadSurfaceIndex(RoadSurfaceIndex.wantedCells([paint]));
  index.add(low);
  index.add(high);
  drapePaintMesh(paint, index);
  const p = paint.geometry.attributes.position;
  for (let i = 0; i < p.count; i += 1) {
    const expected = p.getX(i) > 0.001 ? 0.2 : p.getX(i) < -0.001 ? 0 : 0.2;
    assert.ok(Math.abs(p.getY(i) - (expected + ROAD_PAINT_LIFT_M)) < 1e-6, `x=${p.getX(i)} y=${p.getY(i)}`);
  }
});

test("路面に埋めたレールは、段のある路面でも潜らず、段で折れない", () => {
  // 0.2 m 下がる段のある路面（z = 20 m）。レールは前もって 0.5 m 下に置いておく。
  const upper = new THREE.Mesh(new THREE.PlaneGeometry(4, 20).rotateX(-Math.PI / 2).translate(0, 0.2, 10));
  const lower = new THREE.Mesh(new THREE.PlaneGeometry(4, 20).rotateX(-Math.PI / 2).translate(0, 0, 30));
  const frames = routeFrames(pointAt, 0, 40, 0.5, 0, -0.5);
  const parts = flatBottomRailParts(frames);
  const rail = { frames, side: new THREE.Mesh(parts.side), tread: new THREE.Mesh(parts.tread) };
  const index = new RoadSurfaceIndex(RoadSurfaceIndex.wantedCells([rail.side]));
  index.add(upper);
  drapeStreetRail(rail, index);
  assert.ok(Math.abs(rail.tread.geometry.attributes.position.getY(0) + 0.5) < 1e-6, "路面が届き切るまでは動かさない");
  index.add(lower);
  drapeStreetRail(rail, index);
  const p = rail.tread.geometry.attributes.position;
  for (let i = 0; i < p.count; i += 1) {
    const surface = p.getZ(i) <= 20 ? 0.2 : 0;
    assert.ok(p.getY(i) >= surface + ROAD_PAINT_LIFT_M - 1e-6, `z=${p.getZ(i)} で路面の下`);
    assert.ok(p.getY(i) <= 0.2 + ROAD_PAINT_LIFT_M + 1e-6, `z=${p.getZ(i)} で浮く`);
  }
  assert.ok(Math.abs(p.getY(0) - (0.2 + ROAD_PAINT_LIFT_M)) < 1e-6);
  assert.ok(Math.abs(p.getY(p.count - 1) - ROAD_PAINT_LIFT_M) < 1e-6);
});

test("車道の中の平底レールの溝の帯は、頭のすぐ軌間側にあり、路面より上、レール面より下", () => {
  const road = new THREE.Mesh(new THREE.PlaneGeometry(4, 40).rotateX(-Math.PI / 2).translate(0, 0.2, 20));
  for (const gaugeSide of [-1, 1]) {
    const frames = routeFrames(pointAt, 0, 40, 0.5, 0, -0.5);
    const parts = flatBottomRailParts(frames);
    const frameCount = 41; // 先の半分は砂利の上で、溝が無い
    const mesh = new THREE.Mesh(roadGrooveGeometry(frames.slice(0, frameCount), gaugeSide, STREET_GROOVE_DROP_M));
    const rail = { frames, side: new THREE.Mesh(parts.side), tread: new THREE.Mesh(parts.tread), groove: { mesh, gaugeSide, frameCount } };
    const index = new RoadSurfaceIndex(RoadSurfaceIndex.wantedCells([rail.side]));
    index.add(road);
    drapeStreetRail(rail, index);
    const { position, normal } = mesh.geometry.attributes;
    for (let i = 0; i < position.count; i += 1) {
      const across = (position.getX(i) - frames[0].origin.x) * frames[0].lateral.x * gaugeSide;
      assert.ok(across >= EMBEDDED_RAIL.headWidthM / 2 - 1e-6 && across <= EMBEDDED_RAIL.headWidthM / 2 + EMBEDDED_RAIL.grooveWidthM + 1e-6, `横 ${across}`);
      assert.ok(position.getY(i) > 0.2 && position.getY(i) < 0.2 + ROAD_PAINT_LIFT_M, `高さ ${position.getY(i)}`);
      assert.ok(normal.getY(i) > 0.9, "上を向く");
      assert.ok(position.getZ(i) <= 20 + 1e-6, "砂利の上へは延びない");
    }
  }
});

test("平底レールの踏面と横：合わせると元の断面、踏面は頭の上面の中央だけ（2026-10-30）", () => {
  const frames = routeFrames(pointAt, 0, 10, 1, 0, RAIL_TOP_Y);
  const whole = flatBottomRailGeometry(frames);
  const { tread, side } = flatBottomRailParts(frames);
  // 面の数：頭の上面を3つに割ったぶん2辺増える。
  const quads = (g) => g.index.count / 6;
  assert.equal(quads(tread) + quads(side), quads(whole) + 2 * (frames.length - 1));
  const p = tread.attributes.position;
  for (let i = 0; i < p.count; i += 1) {
    assert.ok(Math.abs(p.getY(i) - RAIL_TOP_Y) < 1e-6, "踏面はレール面の高さ");
    assert.ok(Math.abs(p.getX(i)) <= FLAT_BOTTOM_TREAD_HALF_M + 1e-6, "踏面は頭の中央");
  }
  tread.computeVertexNormals();
  assert.ok(tread.attributes.normal.getY(0) > 0.99, "踏面は上向き");
});

test("平底レールの横：頂点色で頭・腹・底を分け、腹がいちばん暗い（2026-12-23）", () => {
  const frames = routeFrames(pointAt, 0, 10, 1, 0, RAIL_TOP_Y);
  const { tread, side } = flatBottomRailParts(frames);
  assert.equal(tread.attributes.color, undefined, "踏面は材質の色のまま");
  const p = side.attributes.position;
  const c = side.attributes.color;
  // 高さの帯ごとの明るさ（頂点色の緑）。辺の両端が同じ帯に入る頂点だけを見る。
  const at = (lowM, highM) => {
    const values = [];
    for (let i = 0; i < p.count; i += 2) {
      const y0 = p.getY(i) - RAIL_TOP_Y;
      const y1 = p.getY(i + 1) - RAIL_TOP_Y;
      if (Math.min(y0, y1) >= lowM - 1e-6 && Math.max(y0, y1) <= highM + 1e-6) values.push(c.getY(i));
    }
    assert.ok(values.length > 0, `高さ ${lowM}〜${highM} m に面がある`);
    return Math.max(...values);
  };
  const headCorner = at(0, 0);
  const web = at(-0.098, -0.048);
  const footTop = at(-0.111, -0.098);
  assert.ok(web < footTop && footTop < headCorner, `腹 ${web} < 底の上面 ${footTop} < 頭の角 ${headCorner}`);
});

test("専用軌道の門形は柱が梁の上へ突き出し、北の柱にだけ弧の方杖が下りる（Sassy 0046・0049）", () => {
  const detail = { postAboveBeamM: 1.5, feederArmM: 0.9, kneeBraceSides: [-1], kneeBraceWidthM: 1.2, kneeBraceHeightM: 1.8 };
  const plain = createLatticePortalGeometry(-4.65, 4.65, PORTAL_BEAM_UNDERSIDE_M);
  const braced = createLatticePortalGeometry(-4.65, 4.65, PORTAL_BEAM_UNDERSIDE_M, detail);
  plain.computeBoundingBox();
  braced.computeBoundingBox();
  assert.ok(Math.abs(braced.boundingBox.max.y - plain.boundingBox.max.y - detail.postAboveBeamM) < 0.05);
  // 梁の下で、柱から0.5 m以上内側にある頂点は方杖のもの。−x の側にだけある。
  const position = braced.getAttribute("position");
  let northInside = 0;
  let southInside = 0;
  for (let i = 0; i < position.count; i += 1) {
    const x = position.getX(i);
    const y = position.getY(i);
    if (y > PORTAL_BEAM_UNDERSIDE_M - 0.1 || y < PORTAL_BEAM_UNDERSIDE_M - detail.kneeBraceHeightM) continue;
    if (x > -4.65 + 0.5 && x < -4.65 + 1.4) northInside += 1;
    if (x < 4.65 - 0.5 && x > 4.65 - 1.4) southInside += 1;
  }
  assert.ok(northInside > 0);
  assert.equal(southInside, 0);
});

test("パンタグラフの舟の上端は形式図の舟上端（PANTOGRAPH_CONTACT_SHOE_TOP_Y）にあり、菱形は形式図の長さで開く", async () => {
  // 舟の上端がトロリ線の下面（CONTACT_WIRE_HEIGHT_M）で、それより上へ出る物は無い。前は、舟の上に暗い板が
  // 重ねてあり、線の高さを 9 cm 越えていた。
  installFakeDom();
  const { createPantographGeometry, pantographLayout, PANTOGRAPH } = await loadRuntime("deha200Pantograph.ts");
  const geometry = createPantographGeometry(0x808080);
  const box = geometry.boundingBox;
  assert.ok(Math.abs(box.max.y - PANTOGRAPH_CONTACT_SHOE_TOP_Y) < 1e-6, `いちばん上 ${box.max.y}`);
  // 膝は菱形の端。継ぎ手の太さだけ外へ出る。
  const kneeReach = PANTOGRAPH_DIAMOND_HALF_LENGTH + PANTOGRAPH.hingeBoss.radiusM;
  assert.ok(Math.abs(box.max.z - kneeReach) < 1e-4 && Math.abs(box.min.z + kneeReach) < 1e-4, `菱形の端 ${box.min.z}〜${box.max.z}`);
  // 下から順に積む：屋根 → 台 → 主軸 → 膝 → 頂部の軸 → 舟。
  const layout = pantographLayout();
  assert.ok(layout.roofY < layout.mainShaftY && layout.mainShaftY < layout.kneeY && layout.kneeY < layout.topShaftY && layout.topShaftY < layout.shoeTopY);
});

test("パンタグラフは、下げた姿でも腕の長さが変わらず、台と台枠は動かない", async () => {
  installFakeDom();
  const { createPantographGeometry, pantographLayout, PANTOGRAPH } = await loadRuntime("deha200Pantograph.ts");
  const { PANTOGRAPH_LOWERED_SHOE_TOP_Y } = await loadRuntime("deha200Geometry.ts");
  const arms = ({ mainShaftY, kneeY, kneeZ, topShaftY }) => [
    Math.hypot(kneeZ - PANTOGRAPH.mainShaftHalfSpacingM, kneeY - mainShaftY), Math.hypot(kneeZ, topShaftY - kneeY)];
  const [raised, low] = [pantographLayout(), pantographLayout(PANTOGRAPH_LOWERED_SHOE_TOP_Y)];
  arms(raised).forEach((length, i) => assert.ok(Math.abs(length - arms(low)[i]) < 1e-9));
  assert.ok(low.kneeZ > raised.kneeZ && low.mainShaftY < low.kneeY && low.kneeY < low.topShaftY, "膝が外へ開いて下がらない");
  const { position, lowered } = createPantographGeometry(0x808080).attributes;
  let top = -Infinity;
  for (let i = 0; i < position.count; i += 1) {
    top = Math.max(top, position.getY(i) + lowered.getX(i));
    if (position.getY(i) < raised.beamBottomY) assert.equal(Math.hypot(lowered.getX(i), lowered.getY(i)), 0);
  }
  assert.ok(Math.abs(top - PANTOGRAPH_LOWERED_SHOE_TOP_Y) < 1e-6, `下げた姿のいちばん上 ${top}`);
});

test("渋谷の駅のまわりで、張った架線と、下げたパンタグラフの舟の上端が離れない", async () => {
  const { PANTOGRAPH_LOWERED_SHOE_TOP_Y } = await loadRuntime("deha200Geometry.ts");
  const { TERMINAL_WIRE_BREAKS_M, contactWireHeightAt, pantographLoweringAt } = await loadRuntime("terminalContactWire.ts");
  const parent = new THREE.Group();
  createContactLine(parent, new THREE.MeshBasicMaterial(), { ...layout, wireHeight: { at: contactWireHeightAt, breaksM: TERMINAL_WIRE_BREAKS_M } });
  const wires = parent.getObjectByName("overhead-wires-instanced");
  const [matrix, position, quaternion, scale] = [new THREE.Matrix4(), new THREE.Vector3(), new THREE.Quaternion(), new THREE.Vector3()];
  const last = TERMINAL_WIRE_BREAKS_M[TERMINAL_WIRE_BREAKS_M.length - 1];
  let checked = 0;
  for (let i = 0; i < wires.count; i += 1) {
    wires.getMatrixAt(i, matrix);
    matrix.decompose(position, quaternion, scale);
    const axis = new THREE.Vector3(0, 1, 0).applyQuaternion(quaternion);
    if (Math.abs(axis.y) > 0.2 || scale.x <= 0.015 || position.z > last + 30) continue;
    for (const t of [-0.5, -0.25, 0, 0.25, 0.5]) {
      const point = position.clone().addScaledVector(axis, t * scale.y);
      const amount = pantographLoweringAt(point.z);
      assert.ok(amount >= 0 && amount <= 1, `下げる割合 ${amount}`);
      const shoe = THREE.MathUtils.lerp(PANTOGRAPH_CONTACT_SHOE_TOP_Y, PANTOGRAPH_LOWERED_SHOE_TOP_Y, amount);
      assert.ok(Math.abs(point.y - scale.x - RAIL_TOP_Y - shoe) < 0.002, `${point.z.toFixed(1)} m で ${(point.y - scale.x - RAIL_TOP_Y - shoe).toFixed(4)} m 離れる`);
      checked += 1;
    }
  }
  assert.ok(checked >= 40, `${checked} 点しか見ていない`);
  assert.equal(pantographLoweringAt(last + 1), 0);
});

test("写真で位置を読んだ支持には必ず柱が立ち、あいだは30 m以下の等しいスパンで割る", () => {
  // 85・104 m は渋谷の専用軌道の門形の表（PRIVATE_TRACK_PORTALS_M）と同じ。あとの2つは、曲線（200 m から）の
  // 中に決まった支持があっても短すぎるスパンを作らないことを見るため。
  const fixedSupportsM = [85, 104, 160, 216, 238];
  const supports = planContactLineSupports({ ...layout, fixedSupportsM });
  const at = supports.map((s) => s.distanceM);
  for (const d of fixedSupportsM) assert.ok(at.some((a) => Math.abs(a - d) < 1e-6), `support at ${d}`);
  // 路線の終点の端数（そのまま終点に立てる）は除く。
  const spans = at.slice(1, -1).map((d, i) => d - at[i]);
  assert.ok(spans.every((span) => span > 6 - 1e-6 && span <= CONTACT_LINE_SPAN_PITCH_M + 1e-6), spans.join(","));
  // 直線の 104 → 160 m の56 mは、30 mを超えない2つの等しいスパン（28 m）に割る。0 → 85 mは3つ。
  assert.deepEqual(at.filter((d) => d > 104 && d <= 160).map((d) => Math.round(d * 10) / 10), [132, 160]);
  assert.deepEqual(at.filter((d) => d > 0 && d <= 85).map((d) => Math.round(d * 10) / 10), [28.3, 56.7, 85]);
});
