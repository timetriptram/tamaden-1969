// 車道の幅の正本をひとつに。
//
// 縁石・電柱・街灯（TrainSimulator）、路面の帯（corridor package の widthProfile）、
// 道路の車の配置が、承認した車道の幅（道玄坂19.0 m、上通の先は
// 両側の縁石を測った表、大坂上の先—三軒茶屋の手前30 m、三軒茶屋の先24 m）から作った同じ表を読むことを確かめる。
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { promisify } from "node:util";
import * as THREE from "three";

import { routeX, routeZ, SHARED_TRACK_START } from "../../../content/tamaden-1969/runtime/tamadenRoute.ts";
import { axisKerbsAt, kerbOnSide } from "../../../content/tamaden-1969/runtime/axisKerbs.ts";
import { CONTACT_LINE_POLE_KERB_SETBACK_M, createContactLine } from "../../../content/tamaden-1969/runtime/contactLine.ts";
import kerbs from "../../../content/tamaden-1969/reference/geospatial-derived/tamaden-axis-kerbs-1969-v1.json" with { type: "json" };
import overrides from "../../../content/tamaden-1969/reference/annotations/REF-WRD-OSM-ERA-OVERRIDES.json" with { type: "json" };
import crank from "../../../content/tamaden-1969/reference/geospatial-derived/tamaden-uemichi-crank-alignment.json" with { type: "json" };
import uemichiKerbs from "../../../content/tamaden-1969/reference/annotations/REF-RTE-UEMICHI-KERBS-1966.json" with { type: "json" };
import reconstruction from "../../../content/tamaden-1969/reference/annotations/REF-WRD-ROAD-RECONSTRUCTION-CONSTANTS.json" with { type: "json" };
import { createEditionLayerContext, servePublicFiles, settle } from "./editionLayerHarness.mjs";
import { loadRuntime } from "./runtimeModule.mjs";

const { kerbOffsetAt } = await loadRuntime("routeFrame.ts");
const { routeReferenceFor } = await loadRuntime("worldPlacement.ts");
const { buildAssets1969Layer } = await loadRuntime("layers/assets1969.ts");
const { STREET_LAMP } = await loadRuntime("linesideFittings.ts");

const repository = new URL("../../../", import.meta.url);
const contentDirectory = new URL("content/tamaden-1969/", repository);

const { MEASURED_KERBS_M, measuredKerbsAt, roadAreaCentreLateralAt } = await import("../../../content/tamaden-1969/scripts/lib/road-area-centre.mjs");
const { carriagewayWidthProfile } = await import("../../../content/tamaden-1969/scripts/lib/approved-carriageway.mjs");
const { sampleChain } = await import("../../../content/tamaden-1969/scripts/lib/alignment-chain.mjs");

test("縁石の表は承認した幅から再生成でき、ODbLを名乗る", async () => {
  const { stdout } = await promisify(execFile)(process.execPath, [new URL("scripts/build-axis-kerbs.mjs", contentDirectory).pathname, "--check"]);
  assert.match(stdout, /ok/);
  assert.equal(kerbs.licence.licenceId, "ODbL-1.0");
  assert.equal(kerbs.stations[0][0], SHARED_TRACK_START);
});

test("区間ごとに、左右の縁石の間がちょうど承認した車道の幅になる", () => {
  const runs = reconstruction.generatedCarriageway.runs;
  const expectations = [
    // 道玄坂（2026-08-27 の航空写真レビューの宣言）。
    { fromM: 450, toM: 530, widthM: overrides.streets["name:道玄坂"].widthM, centred: false },
    ...runs.filter((run) => !run.kerbs).map((run) => ({ fromM: run.fromM + 5, toM: Math.min(run.toM - 5, 3560), widthM: run.widthM, centred: true })),
  ];
  for (const { fromM, toM, widthM, centred } of expectations) {
    for (let d = fromM; d <= toM; d += 10) {
      const { leftM, rightM } = axisKerbsAt(d);
      assert.ok(Math.abs(leftM + rightM - widthM) < 0.02, `${d}: ${leftM} + ${rightM} vs ${widthM}`);
      // 玉川通りの車道は道路区域の中央にある。軌道もそこを走る（三軒茶屋でだけ、軌道が北西へ寄る）。
      // 表は5 mおきなので、軌道が寄っていく所では0.1 m まで違ってよい。
      if (centred) assert.ok(Math.abs((leftM - rightM) / 2 - roadAreaCentreLateralAt(d)) < 0.1, `${d}：車道が道路区域の中央に無い`);
    }
  }
  // 大坂—大橋は車道28 m：縁石は軌道の中心から14 m（『新玉川線建設史』Ⅱ土木編の断面の図と本文、
  // 2026-12-22。2026-10-16 からは30 m、その前は縁石・電柱だけ22.02 mに固定されていた）。
  assert.equal(axisKerbsAt(1300).leftM, 14);
  assert.equal(kerbOnSide(1300, -1), 14);
  // 道玄坂上の出口を抜けた軌道は、街路の中央を走る。線路（1968年の空撮と1963年の空中写真）と街路の中心（OSM と
  // 航空写真のレビュー）は別々に決めたので、合うことは両方の確かめになる（2026-12-24。前の線は最大で約3 m 外れていた）。
  for (let d = 450; d <= 530; d += 5) {
    const off = (axisKerbsAt(d).leftM - axisKerbsAt(d).rightM) / 2;
    assert.ok(Math.abs(off) < 0.7, `${d} m：線路が道玄坂の中央から ${off.toFixed(2)} m`);
  }
});

// 上通の停留場のわき（二子玉川ゆきの島の横）。南東の縁石は、Sassy 0185 のレールの間隔を物差しに測った値（2026-12-24 作者）。
test("上通の停留場のわきの車道は、写真の縁石の幅で、渋谷の側へ段なく道玄坂の幅に戻る", () => {
  for (let d = 580; d <= 603; d += 1) {
    const { leftM, rightM } = axisKerbsAt(d);
    assert.ok(leftM > 7.6 && leftM < 9, `${d} m：南東の縁石が線路から ${leftM} m（写真の読みは 7.6〜9.0 m）`);
    assert.ok(rightM > 7 && rightM < 9.6, `${d} m：北西の縁石が線路から ${rightM} m（写真の読みは 7.0〜9.6 m）`);
  }
  for (let d = 500; d < 603; d += 1) {
    for (const side of [1, -1]) {
      const step = Math.abs(kerbOnSide(d + 1, side) - kerbOnSide(d, side));
      assert.ok(step < 0.15, `${d} m：縁石が 1 m で ${step.toFixed(2)} m 動く`);
    }
  }
});

// 上通の先の車道は、線路を中心に描かず、両側の縁石を別々に測った表から作る（2026-12-24 作者）。
test("上通の先の縁石は、測った表の点を通り、国道246号の口で線路が車道の中央から南東へ外れる", () => {
  const runs = reconstruction.generatedCarriageway.runs.filter((candidate) => candidate.kerbs);
  for (const run of runs) assert.equal(run.kerbs, uemichiKerbs.id);
  assert.deepEqual([runs[0].fromM, runs.at(-1).toM], [MEASURED_KERBS_M.from, MEASURED_KERBS_M.to]);
  // 表の点（クランクを入れる前の線からの横、北西が正）を世界座標にし、今の線路の縁石の線までの距離を見る。
  const base = sampleChain(crank.beforeSegments, 0.5);
  const world = ([s, y]) => {
    const i = Math.max(1, base.findIndex(({ m }) => m >= s));
    const [a, b] = [base[i - 1], base[i]];
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    const [tx, tz] = [(b.x - a.x) / length, (b.z - a.z) / length];
    return [a.x + tx * (s - a.m) - tz * y, a.z + tz * (s - a.m) + tx * y];
  };
  const line = (side) => {
    const points = [];
    for (let d = MEASURED_KERBS_M.from; d <= MEASURED_KERBS_M.to; d += 1) {
      const lateral = side > 0 ? measuredKerbsAt(d).leftM : -measuredKerbsAt(d).rightM;
      const [tx, tz] = [routeX(d + 0.5) - routeX(d - 0.5), routeZ(d + 0.5) - routeZ(d - 0.5)];
      const length = Math.hypot(tx, tz);
      points.push([routeX(d) + (tz / length) * lateral, routeZ(d) - (tx / length) * lateral]);
    }
    return points;
  };
  for (const [table, side] of [[uemichiKerbs.northWest, -1], [uemichiKerbs.southEast, 1]]) {
    const kerb = line(side);
    for (const point of table.filter(([s]) => s > 535 && s < 995)) {
      const [x, z] = world(point);
      const gap = Math.min(...kerb.map(([px, pz]) => Math.hypot(px - x, pz - z)));
      assert.ok(gap < 1, `${side > 0 ? "南東" : "北西"}の縁石 ${point[0]} m：表の点から ${gap.toFixed(2)} m`);
    }
  }
  const off = (d) => (axisKerbsAt(d).leftM - axisKerbsAt(d).rightM) / 2;
  // 口では、線路はまだ拡幅前の道玄坂の筋を走り、広がった車道の中央より南東にある。クランクを抜けると中央へ入る。
  assert.ok(Math.min(...[630, 635, 640, 645, 650].map(off)) < -2.5, "口の所で線路が車道の中央に寄っている");
  for (let d = 665; d <= 990; d += 5) assert.ok(Math.abs(off(d)) < 1.5, `${d} m：線路が車道の中央から ${off(d).toFixed(1)} m`);
});

test("出荷する路面の帯の幅（widthProfile）は縁石の表と同じ幅で、切れ目なく続く", async () => {
  const corridor = JSON.parse(await readFile(new URL("public/tamaden-1969/corridor-runtime-v1.json", repository), "utf8"));
  const profile = corridor.mainline.widthProfile;
  assert.deepEqual(profile, await carriagewayWidthProfile());
  profile.slice(1).forEach(({ fromM }, i) => assert.equal(fromM, profile[i].toM));
  for (const { fromM, toM, widthM } of profile) {
    const d = (fromM + toM) / 2; // 表は5 mおき
    const { leftM, rightM } = axisKerbsAt(d);
    assert.ok(Math.abs(leftM + rightM - widthM) < 0.6, `${d} m：縁石の間 ${(leftM + rightM).toFixed(2)} m、帯 ${widthM} m`);
  }
});

test("電柱・街灯は縁石の外に立ち、柱は左右別の位置からspan線を張る", async () => {
  // 縁石までの距離は左右別の縁石表から取り、軌道の脇の 4.65 m より内へは寄せない（柱が軌道に立たない）。
  for (let distanceM = SHARED_TRACK_START; distanceM < 3300; distanceM += 25) {
    for (const side of [1, -1]) {
      const kerb = kerbOnSide(distanceM, side);
      assert.equal(kerbOffsetAt(distanceM, side), Math.max(4.65, kerb ?? 4.65), `${distanceM} m・${side}`);
    }
  }
  // 1969年版の街灯は架線の柱に腕で付く（Sassy 0114・0115）。架線の柱は縁石の 0.44 m 外に立つので、
  // 灯具は柱から道の側へ腕の張り出しだけ寄った所に、左右交互に下がる。
  // 以前は大橋まで1つの幅に固定していて、30 m の大坂—大橋では車道の中に立っていた。
  servePublicFiles();
  const harness = await createEditionLayerContext("tamaden-1969");
  buildAssets1969Layer(harness.ctx);
  await settle();
  assert.equal(harness.worldRoot.getObjectByName("street-light-poles"), undefined, "街灯が自分の柱で立っている");
  const lampHeads = harness.worldRoot.getObjectByName("street-light-lamps");
  assert.ok(lampHeads instanceof THREE.InstancedMesh && lampHeads.count > 20, "街灯が無い");
  const reach = STREET_LAMP.poleRadius + STREET_LAMP.armReach + 0.1;
  const lampMatrix = new THREE.Matrix4();
  const head = new THREE.Vector3();
  const sides = new Set();
  for (let index = 0; index < lampHeads.count; index += 1) {
    lampHeads.getMatrixAt(index, lampMatrix);
    head.setFromMatrixPosition(lampMatrix);
    const { distanceM, lateralM } = routeReferenceFor(head.x, head.z);
    const side = Math.sign(lateralM);
    sides.add(side);
    const pole = kerbOffsetAt(distanceM, side) + CONTACT_LINE_POLE_KERB_SETBACK_M;
    assert.ok(Math.abs(Math.abs(lateralM) - (pole - reach)) < 0.1,
      `${distanceM.toFixed(0)} m の街灯が架線の柱（横 ${pole.toFixed(2)} m）から道の側へ ${reach.toFixed(2)} m の所に無い（横 ${lateralM.toFixed(2)} m）`);
  }
  assert.equal(sides.size, 2, "街灯が片側にしか無い");
  // 電柱の横の位置（縁石＋0.44 m）は createScene.ts の架線の呼び出しの引数で、場面を組まないと見えない。

  // 左右で違う位置に柱を立てると、柱の足はそれぞれの位置に来る。
  const pointAt = (d, lateral) => new THREE.Vector3(-lateral, 0, d);
  const parent = new THREE.Group();
  createContactLine(parent, new THREE.MeshBasicMaterial(), {
    pointAt, fromM: 0, toM: 200, trackOffsetsM: [-1.6, 1.6], poleOffsetAt: (_d, side) => (side > 0 ? 12 : 7), railTopY: 0.025,
  });
  const poles = parent.getObjectByName("overhead-poles-instanced");
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const laterals = new Set();
  for (let index = 0; index < poles.count; index += 1) {
    poles.getMatrixAt(index, matrix);
    position.setFromMatrixPosition(matrix);
    laterals.add(Math.round(-position.x * 100) / 100);
  }
  assert.deepEqual([...laterals].sort((a, b) => a - b), [-7, 12]);
});

// 通りの名前では本線・側道・枝の道が分けられない所は、線（OSM の way）ごとに幅を宣言する。
test("線ごとに宣言した車道の幅は、その線だけに付き、同じ名前の本線の幅を変えない", async () => {
  const { roads } = JSON.parse(await readFile(new URL("public/tamaden-1969/corridor-streets-osm-v1.json", repository), "utf8"));
  const declared = Object.entries(overrides.streets).filter(([key]) => key.startsWith("way:"));
  assert.ok(declared.length > 0);
  for (const [key, { widthM }] of declared) {
    const pieces = roads.filter((road) => road.id.startsWith(`road-w${key.slice(4)}-`));
    assert.ok(pieces.length > 0, `${key} の道が配信する層に無い`);
    for (const road of pieces) assert.equal(road.widthM, widthM, road.id);
  }
  const mainLine = roads.filter((road) => road.name === "山手通り" && !declared.some(([key]) => road.id.startsWith(`road-w${key.slice(4)}-`)));
  assert.ok(mainLine.some((road) => road.widthM >= 18), "山手通りの本線まで狭くなっている");
});
