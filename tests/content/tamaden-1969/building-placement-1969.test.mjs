import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { decodeBuildings, groundBuilding, makeTerrainPlaneSampler } from "../../../content/tamaden-1969/runtime/corridorFabric.ts";
import { routeReferenceFor } from "../../../content/tamaden-1969/runtime/worldPlacement.ts";
import { dogenzakaLotOutline, landmarkOutlines } from "../../../content/tamaden-1969/scripts/lib/layer-a-outlines.mjs";
import { shopFronts } from "../../../content/tamaden-1969/scripts/lib/shop-fronts.mjs";

// 1969年の名前の無い家並みの置き方の約束（2026-12-24、作者「店先の付け方と家の位置も直して」）。
const root = new URL("../../../", import.meta.url);
const readJson = async (path) => JSON.parse(await readFile(new URL(path, root), "utf8"));
const pkg = await readJson("public/tamaden-1969/buildings-runtime-v1.json");
const index = await readJson("public/tamaden-1969/historical/buildings-index.json");
const rows = (await Promise.all(index.tiles.map((t) => readJson(`public/tamaden-1969/historical/${t.path}`)))).flatMap((t) => t.buildings);
const houses = decodeBuildings({ ...index, buildings: rows });
const photoMatched = (await readJson("content/tamaden-1969/reference/annotations/REF-WRD-PHOTO-MATCHED-BUILDINGS.json")).groups;
const houseAt = ({ x, z }) => houses.find((h) => Math.hypot(h.x - x, h.z - z) < 0.05);

/** 点が多角形の中か。出荷側の pointInRing とは別に、辺をまわる角度の和で判定する。 */
const inside = (x, z, ring) => {
  let turn = 0;
  ring.forEach(([ax, az], i) => {
    const [bx, bz] = ring[(i + 1) % ring.length];
    turn += Math.atan2((ax - x) * (bz - z) - (az - z) * (bx - x), (ax - x) * (bx - x) + (az - z) * (bz - z));
  });
  return Math.abs(turn) > Math.PI;
};
const localPoint = (h, u, v) => {
  const rad = (h.headingDeg * Math.PI) / 180;
  const [hx, hz] = [Math.sin(rad), -Math.cos(rad)];
  return [h.x + hz * u * h.widthM + hx * v * h.depthM, h.z - hx * u * h.widthM + hz * v * h.depthM];
};

test("目印の建物と道玄坂の駐車場の中に、名前の無い家が食い込んでいない", () => {
  for (const { id, ring } of [...landmarkOutlines(), dogenzakaLotOutline()]) {
    for (const h of houses) {
      if (Math.hypot(h.x - ring[0][0], h.z - ring[0][1]) > 250) continue;
      let covered = 0;
      for (let i = 0; i < 12; i += 1) for (let j = 0; j < 12; j += 1) if (inside(...localPoint(h, (i + 0.5) / 12 - 0.5, (j + 0.5) / 12 - 0.5), ring)) covered += 1;
      assert.ok(covered <= 1, `${id} に (${h.x}, ${h.z}) の家が ${covered}/144`);
    }
  }
});

test("店先は、線路から26 m 以内にある、線路ではなく通りの側の面に付く", () => {
  const fronted = houses.filter((h) => h.front);
  assert.ok(fronted.length > 0);
  for (const h of fronted) {
    const rad = (h.headingDeg * Math.PI) / 180;
    const onWidthFace = Math.abs(h.front.x * -Math.cos(rad) - h.front.z * Math.sin(rad)) > 0.5;
    const out = (onWidthFace ? h.widthM : h.depthM) / 2;
    // 横の距離でなく本当の距離で見る（線路の両端の先の家に付けない）。
    assert.ok(routeReferenceFor(h.x + h.front.x * out, h.z + h.front.z * out).offsetM <= 26.05, `(${h.x}, ${h.z})`);
  }
  // 写真の記録：道玄坂上の出口の4軒は、道玄坂の歩道（線路と反対の側）に店を開く。
  for (const shop of photoMatched.find((g) => g.id === "dogenzaka-exit-north-shops").buildings) {
    const h = houseAt(shop);
    const outward = routeReferenceFor(h.x + h.front.x * 5, h.z + h.front.z * 5).offsetM;
    assert.ok(outward > routeReferenceFor(h.x, h.z).offsetM, `${shop.id} の店先が線路を向いている`);
  }
});

test("通りに面した家でも、前にほかの家があれば店先は付かない", () => {
  const streets = { footway: { minStreetWidthM: 12, kerbStandoffM: 0.15, widthM: 3 }, roads: [{ name: "玉川通り", widthM: 20, polyline: [[-100, 0], [100, 0]] }] };
  const routeRef = (x, z) => ({ offsetM: Math.abs(z) });
  // [x, z, 向き×2, 幅, 奥行（cm）]。向き 0 で局所Zは −z。
  const front = [0, 1800, 0, 800, 800];
  const behind = [0, 2650, 0, 800, 800];
  const beside = [1500, 1800, 0, 800, 800];
  assert.deepEqual(shopFronts({ rows: [front, behind, beside], streets, routeRef }), [3, 0, 3]);
  // 前の家が無ければ、少し引っ込んでいても付く。
  assert.deepEqual(shopFronts({ rows: [behind], streets, routeRef }), [3]);
  // 目印の建物も視線をさえぎる。
  assert.deepEqual(shopFronts({ rows: [behind], streets, routeRef, solids: [[[-5, 14], [5, 14], [5, 20], [-5, 20]]] }), [0]);
  // 名前の違う道（路地）には付けない。
  assert.deepEqual(shopFronts({ rows: [front], streets: { ...streets, roads: [{ ...streets.roads[0], name: "路地" }] }, routeRef }), [0]);
});

test("家は描く地形の上に立つ：壁は地面まで届き、店先は前の地面の高さから始まる", async () => {
  const at = makeTerrainPlaneSampler((await readJson("public/tamaden-1969/corridor-runtime-v1.json")).heightGrid);
  const outline = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]];
  for (const h of houses) {
    const corners = outline.map(([u, v]) => at(...localPoint(h, u, v)));
    if (corners.some((c) => c === null)) continue;
    const g = groundBuilding(h, at);
    assert.ok(g.groundY - g.plinthM <= Math.min(...corners) + 1e-6, `(${h.x}, ${h.z}) の壁が浮いている`);
    if (!h.front) assert.ok(g.groundY >= Math.max(...corners) - 1e-6, `(${h.x}, ${h.z}) の床が地面に埋まっている`);
  }
});

test("掘り下げた地面には下ろし、台のために上げた地面には乗せず、写真で決めた床は動かさない", () => {
  const h = { x: 0, z: 0, headingDeg: 0, widthM: 6, depthM: 8, groundY: 30, plinthM: 0, typeIndex: 0, heightM: 5.8 };
  const flat = (y) => () => y;
  assert.equal(groundBuilding(h, flat(27), flat(30)).groundY, 27);
  assert.equal(groundBuilding(h, flat(31), flat(28)).groundY, 28);
  assert.deepEqual([30, 3], [groundBuilding(h, flat(27), flat(30), true).groundY, groundBuilding(h, flat(27), flat(30), true).plinthM]);
  // 裏へ上る斜面では、店は前の地面に合わせる。
  const slope = (x, z) => 30 + z * 0.2;
  const shop = groundBuilding({ ...h, front: { x: 0, z: -1 } }, slope);
  assert.ok(Math.abs(shop.groundY - slope(0, -4.5)) < 1e-9);
});
