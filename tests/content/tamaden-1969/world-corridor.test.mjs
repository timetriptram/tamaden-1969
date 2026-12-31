import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import * as THREE from "three";

import safetyZones from "../../../content/tamaden-1969/data/world/safety-zone-1969.json" with { type: "json" };
import { BODY_MAX_HALF_WIDTH } from "../../../content/tamaden-1969/runtime/deha200Geometry.ts";
import { RAIL_HALF_GAUGE_M } from "../../../content/tamaden-1969/runtime/trackGeometry.ts";
import { routeReferenceFor } from "../../../content/tamaden-1969/runtime/worldPlacement.ts";
import { createEditionLayerContext, servePublicFiles, settle } from "./editionLayerHarness.mjs";
import { loadRuntime } from "./runtimeModule.mjs";

const contentDirectory = new URL("../../../content/tamaden-1969/", import.meta.url);

async function readJson(relativePath) {
  return JSON.parse(await readFile(new URL(relativePath, contentDirectory), "utf8"));
}

/** 絶対座標のassetから導いたroute距離。dataには保存しない。 */
const distanceOf = ({ placement }) => routeReferenceFor(placement.x, placement.z).distanceM;

const crossStreetsIn = (world, startM, endM) =>
  world.assets
    .filter(({ type }) => type === "intersection")
    .map((asset) => ({ asset, distanceM: distanceOf(asset) }))
    .filter(({ distanceM }) => distanceM > startM && distanceM < endM)
    .sort((left, right) => left.distanceM - right.distanceM);

test("B07 corridorは併用境界182.11mからB06 pilotを介してroute終端まで連続する", async () => {
  const [pilot, corridor, route] = await Promise.all([
    readJson("data/world/uemichi-world-pilot-rec3.json"),
    readJson("data/world/uemichi-ohashi-world-rec3.json"),
    readJson("data/routes/tamagawa-shibuya-ohashi-georeferenced.json"),
  ]);
  assert.equal(corridor.routeRangeM.start, pilot.routeRangeM.end);
  // B12より前、ここは旧route長1,676.6mへ固定し「route.lengthMと一致しないこと」を
  // 明示的にassertして乖離を追跡していた。区間の終端は「線がどこまで続くか」という
  // route追従量なので、B12で現route長へ追随させた。もう凍結する理由がない。
  assert.equal(corridor.routeRangeM.end, route.lengthM);
  assert.equal(corridor.acceptance.pilotBoundaryContinuityM, 0);
  // route.sharedTrackStartMは2026-08-13にCP-004位置(≈177m、旧route形状)から
  // 曲線開始点へ改めたが、このworld corridor fileのsupplementalRanges[0]は
  // 依然として旧CP-004の「場所」に置かれたままで、併用軌道境界とは一致しない。
  // 2026-08-20の再chainで177m→182.11mになったのは同じ地面を指し直しただけで、
  // 境界と食い違っているという未解決の状態そのものは変わっていない。
  assert.equal(corridor.supplementalRanges[0].startM, 182.11);
  assert.notEqual(corridor.supplementalRanges[0].startM, route.sharedTrackStartM);
  assert.equal(corridor.supplementalRanges[0].endM, pilot.routeRangeM.start);
  assert.equal(corridor.acceptance.sharedTrackSurfaceContinuityM, 0);
});

test("大坂・目黒川・大橋の3 zoneは重複せず全区間を被覆する", async () => {
  const corridor = await readJson("data/world/uemichi-ohashi-world-rec3.json");
  assert.deepEqual(corridor.zones.map(({ id }) => id), corridor.acceptance.requiredZones);
  assert.equal(corridor.zones[0].startM, corridor.routeRangeM.start);
  assert.equal(corridor.zones.at(-1).endM, corridor.routeRangeM.end);
  corridor.zones.forEach((zone, index) => {
    assert.ok(zone.endM > zone.startM);
    if (index) assert.equal(zone.startM, corridor.zones[index - 1].endM);
  });
  // 目黒川は絶対座標。zoneのanchorMはそこから導いた表示用の距離なので、
  // 川のplacementと一致していなければならない。
  const riverZone = corridor.zones.find(({ id }) => id === "meguro-river-crossing");
  assert.ok(Math.abs(riverZone.anchorM - distanceOf(corridor.surfaces.river)) < 0.1);
});

test("目黒川の水路は玉川通りを1度だけ横切り、橋の両側で歩道の外まで続く", async () => {
  const corridor = await readJson("data/world/uemichi-ohashi-world-rec3.json");
  const river = corridor.surfaces.river;
  const refs = river.centerline.map(({ x, z }) => routeReferenceFor(x, z));
  // 上流（北）から下流（南）へ並ぶ。軌道の中心を横切るのは1か所で、placement はその点。
  let crossings = 0;
  for (let index = 1; index < refs.length; index += 1) {
    if (refs[index - 1].lateralM < 0 !== refs[index].lateralM < 0) crossings += 1;
  }
  assert.equal(crossings, 1);
  assert.ok(refs[0].lateralM < -corridor.surfaces.sidewalkOuterOffsetM);
  assert.ok(refs.at(-1).lateralM > corridor.surfaces.sidewalkOuterOffsetM);
  assert.ok(Math.abs(routeReferenceFor(river.placement.x, river.placement.z).lateralM) < 0.05);
  // 停留場の島は、両方とも水路に掛かる橋より東で終わる（島の外の縁の横の位置で見る）。
  const { meguroRiverBridgeSpan, meguroRiverChannelQuads } = await loadRuntime("sites/meguroRiver1969.ts");
  const { islandSpanFor } = await loadRuntime("safetyZoneLayout.ts");
  const { STOPS } = await loadRuntime("tamadenRoute.ts");
  const stop = STOPS.find(({ id }) => id === "ohashi");
  for (const side of [1, -1]) assert.ok(islandSpanFor(stop, side).to < meguroRiverBridgeSpan(side * 4).fromM, `島 ${side} が橋に掛かる`);
  // 橋の欄干を立てる範囲が、歩道の外の縁の両側で出る。水路を斜めに横切るので、北の方が西。
  const north = meguroRiverBridgeSpan(-corridor.surfaces.sidewalkOuterOffsetM);
  const south = meguroRiverBridgeSpan(corridor.surfaces.sidewalkOuterOffsetM);
  assert.ok(north && south);
  assert.ok(north.fromM > south.fromM && north.toM > south.toM);
  for (const span of [north, south]) assert.ok(span.toM - span.fromM >= Math.min(...river.centerline.map(({ widthM }) => widthM)));
  // 地形を抜く四角形は凸で、中心線の区間の数だけある。
  const quads = meguroRiverChannelQuads();
  assert.equal(quads.length, river.centerline.length - 1);
  for (const quad of quads) {
    const turns = quad.map((p, index) => {
      const q = quad[(index + 1) % 4];
      const r = quad[(index + 2) % 4];
      return (q[0] - p[0]) * (r[1] - q[1]) - (q[1] - p[1]) * (r[0] - q[0]);
    });
    assert.ok(turns.every((turn) => turn > 0) || turns.every((turn) => turn < 0));
  }
});

test("道路際60m被覆と5横道はriver開口を明示したsurface contractを満たす", async () => {
  const corridor = await readJson("data/world/uemichi-ohashi-world-rec3.json");
  assert.ok(corridor.surfaces.parcelOuterOffsetM >= corridor.acceptance.forbidExposedGreenTerrainWithinRoadsideM);
  assert.ok(corridor.surfaces.sidewalkOuterOffsetM > corridor.surfaces.roadHalfWidthM);
  // 横道はintersection assetが唯一の定義。以前はsurfaces.crossStreetDistancesMが
  // 同じものを二重に持ち、描画側はそちらだけを見ていたため両者が食い違えた
  // （pilotは幅7.4mと申告しながら8.2mで描かれていた）。
  assert.ok(!corridor.surfaces.crossStreetDistancesM, "crossStreetDistancesMはB12で廃止。intersection assetを使う");
  const crossStreets = crossStreetsIn(corridor, corridor.routeRangeM.start, corridor.routeRangeM.end);
  assert.equal(crossStreets.length, corridor.acceptance.crossStreetCount);
  assert.equal(new Set(crossStreets.map(({ asset }) => asset.id)).size, crossStreets.length);
});

test("B07 TRF-0は12台・5車種を軌道外かつ道路内へ配置する", async () => {
  const corridor = await readJson("data/world/uemichi-ohashi-world-rec3.json");
  const vehicles = corridor.traffic.vehicles;
  assert.equal(corridor.traffic.level, "TRF-0");
  assert.equal(corridor.traffic.dynamic, false);
  assert.equal(vehicles.length, corridor.acceptance.staticVehicleCount);
  assert.equal(new Set(vehicles.map(({ id }) => id)).size, vehicles.length);
  assert.deepEqual([...new Set(vehicles.map(({ type }) => type))].sort(), ["bus", "scooter", "sedan", "small-truck", "taxi"]);
  assert.ok(vehicles.every(({ laneOffsetM }) => Math.abs(laneOffsetM) >= 7.5 && Math.abs(laneOffsetM) < corridor.surfaces.roadHalfWidthM));
  assert.equal(corridor.supplementalTraffic.vehicles.length, corridor.acceptance.supplementalStaticVehicleCount);
  assert.deepEqual([...new Set(corridor.supplementalTraffic.vehicles.map(({ type }) => type))].sort(), ["bus", "scooter", "sedan", "small-truck", "taxi"]);
  assert.ok(corridor.supplementalTraffic.vehicles.every(({ distanceM }) => distanceM > corridor.supplementalRanges[0].startM && distanceM < corridor.supplementalRanges[0].endM));
});

test("歩道橋・目黒川・大橋停留場・車庫は安全寸法と必要線数を保持する", async () => {
  const corridor = await readJson("data/world/uemichi-ohashi-world-rec3.json");
  // 大橋の安全地帯はroute文書の大橋停留場に立つ。F03-4までは「回廊の
  // 終端から30 m以内」を見ていたが、それは大橋が終点だった間だけの言い換えだった。
  const route = await readJson("data/routes/tamagawa-shibuya-ohashi-georeferenced.json");
  assert.ok(Math.abs(distanceOf(corridor.landmarks.ohashiStop) - route.stops.find((stop) => stop.id === "ohashi").distanceM) < 1);
  // 車庫は道の南東（空中写真 1947年・1961〜69年、1969年の写真）。引込線は二子玉川行きの線
  // （横 +TRAIN_TRACK_OFFSET）から分かれ、停留場の島より西で本線に入り、南の歩道を横切って構内へ入る。
  const { TRAIN_TRACK_OFFSET } = await loadRuntime("tamadenRoute.ts");
  const { sampleDepotTrack } = await loadRuntime("sites/ohashiDepotTracks.ts");
  const { crosswalkSpan } = await loadRuntime("roadMarkings1969.ts");
  const { islandSpanFor } = await loadRuntime("safetyZoneLayout.ts");
  const depot = corridor.landmarks.depot;
  // 線形は直線と円曲線の並び。点の列にしてから確かめる。
  for (const track of depot.tracks) track.points = sampleDepotTrack(track, 1).map(({ x, z }) => [x, z]);
  // 線路の決まり（principles.md「線路」）：円曲線の半径は軌道建設規程 第15条の 11 m 以上。分岐は、番数 N の
  // 片開きの半径 2×軌間×N²・長さ 2×軌間×N。向きが反対の円曲線は、じかにつながず、直線をはさむ。
  const turnoutRadiusM = 2 * 1.372 * depot.turnoutNumber ** 2;
  for (const track of depot.tracks) {
    track.pieces.forEach((piece, index) => {
      assert.ok(piece.lengthM > 0, track.id);
      if (!piece.radiusM) return;
      assert.ok(piece.radiusM >= 11, `${track.id} の半径 ${piece.radiusM} m`);
      if (piece.note === "4番の分岐") {
        assert.ok(Math.abs(piece.radiusM - turnoutRadiusM) < 0.01 && Math.abs(piece.lengthM - turnoutRadiusM / depot.turnoutNumber) < 0.01, track.id);
      }
      const next = track.pieces[index + 1];
      if (next?.radiusM) assert.equal(next.turn, piece.turn, `${track.id}：反対向きの円曲線がじかにつながっている`);
    });
  }
  const lead = depot.tracks[0].points.map(([x, z]) => routeReferenceFor(x, z));
  // routeReferenceFor は線路を 1 m ごとの点で引くので、横は約0.1 m まで。
  assert.ok(Math.abs(lead[0].lateralM - TRAIN_TRACK_OFFSET) < 0.2, "引込線は南の線の上から始まる");
  const stopM = route.stops.find((stop) => stop.id === "ohashi").distanceM;
  // 西向きの引込線の尖端は、横断歩道のすぐ西（Sassy 0115：横断歩道の東の縁で、引込線は本線から約0.55 m 離れて
  // いる。4番の分岐なら尖端はその約7 m 西）。二子玉川行きの島の横に掛かるが、レールは島の縁に当たらない。
  const ohashi = route.stops.find((stop) => stop.id === "ohashi");
  const stopForLayout = { id: ohashi.id, distance: ohashi.distanceM };
  const toeBeyondCrosswalkM = lead[0].distanceM - crosswalkSpan(stopForLayout)[1];
  assert.ok(toeBeyondCrosswalkM > 0 && toeBeyondCrosswalkM < 8, `尖端は横断歩道の ${toeBeyondCrosswalkM} m 西`);
  const besideIsland = lead.filter(({ distanceM }) => distanceM >= islandSpanFor(stopForLayout, 1).from);
  const islandEdgeM = TRAIN_TRACK_OFFSET + BODY_MAX_HALF_WIDTH + safetyZones.safetyZone.clearanceFromBodyM.value;
  assert.ok(besideIsland.every(({ lateralM }) => lateralM + RAIL_HALF_GAUGE_M < islandEdgeM), "引込線のレールが島に掛かる");
  for (let index = 1; index < lead.length; index += 1) assert.ok(lead[index].lateralM > lead[index - 1].lateralM, "南へ離れていく");
  assert.ok(lead.at(-1).lateralM > corridor.surfaces.sidewalkOuterOffsetM);
  // 庫とその中の線は、歩道の外（道の南）にある。庫へ入る線は、その庫の西の妻の幅の中を通る。
  for (const shed of depot.sheds) {
    for (const [x, z] of [shed.westEnd, shed.eastEnd]) assert.ok(routeReferenceFor(x, z).lateralM > corridor.surfaces.sidewalkOuterOffsetM + shed.widthM / 2);
    for (const offsetM of shed.doorOffsetsM) assert.ok(Math.abs(offsetM) < shed.widthM / 2);
  }
  // 構内の線は、どれも引込線か、ほかの構内の線の上から始まる（宙に浮いた線が無い）。
  const onSomeTrack = ([x, z], others) => others.some((track) => track.points.some(([px, pz], index) => {
    if (index === 0) return false;
    const [ax, az] = track.points[index - 1];
    const t = Math.max(0, Math.min(1, ((x - ax) * (px - ax) + (z - az) * (pz - az)) / ((px - ax) ** 2 + (pz - az) ** 2)));
    return Math.hypot(x - ax - (px - ax) * t, z - az - (pz - az) * t) < 1.5;
  }));
  for (const track of depot.tracks.slice(1)) {
    if (track.onMainLine) {
      // 渡り線：渋谷行きの線（横 −）から始まり、西で二子玉川行きの線（横 +）に入る。
      const ends = [track.points[0], track.points.at(-1)].map(([x, z]) => routeReferenceFor(x, z));
      assert.ok(Math.abs(ends[0].lateralM + TRAIN_TRACK_OFFSET) < 0.2 && Math.abs(ends[1].lateralM - TRAIN_TRACK_OFFSET) < 0.2, track.id);
      assert.ok(ends[1].distanceM > ends[0].distanceM, track.id);
      continue;
    }
    const others = depot.tracks.filter((other) => other !== track);
    if (track.fromMainLine) {
      // 東向きの引込線：二子玉川行きの線（横 +）の上から、西向きの分岐より東で始まり、南へ離れて、
      // 引込線の直線の上で終わる（1939年の線路平面図からの復元図の、両側から入る形）。
      const refs = track.points.map(([x, z]) => routeReferenceFor(x, z));
      assert.ok(Math.abs(refs[0].lateralM - TRAIN_TRACK_OFFSET) < 0.2 && refs[0].distanceM < lead[0].distanceM, track.id);
      for (let index = 1; index < refs.length; index += 1) assert.ok(refs[index].lateralM > refs[index - 1].lateralM, track.id);
      assert.ok(onSomeTrack(track.points.at(-1), others), `${track.id} の終わりが、ほかの線の上に無い`);
      continue;
    }
    assert.ok(onSomeTrack(track.points[0], others), `${track.id} の始まりが、ほかの線の上に無い`);
  }
});

test("車庫の引込線の架線は、線の上で折れ、あいだの直線も線の中心からパンタグラフの舟の幅の内にある", async () => {
  const { depotTrackPointsAt, sampleDepotTrack } = await loadRuntime("sites/ohashiDepotTracks.ts");
  const { contactWire, tracks } = (await readJson("data/world/uemichi-ohashi-world-rec3.json")).landmarks.depot;
  // 舟の全幅（ホーンの先まで。deha200Pantograph.ts）。本線は平らな所の内に収めている（CONTACT_WIRE_MAX_OFFSET_M）が、
  // 車庫の引込線は急な曲がりなので、ホーンの曲がりに掛かる所までを許す。
  const { PANTOGRAPH } = await loadRuntime("deha200Pantograph.ts");
  const shoeHalfWidthM = PANTOGRAPH.shoe.overallWidthM / 2;
  const lines = contactWire.runs.map((run) => {
    const track = tracks.find(({ id }) => id === run.trackId);
    return { ...run, track, points: depotTrackPointsAt(track, run.pointsAlongM) };
  });
  for (const { track, points } of lines) {
    const centre = sampleDepotTrack(track, 0.25);
    for (let i = 1; i < points.length; i += 1) {
      const [a, b] = [points[i - 1], points[i]];
      for (let t = 0; t <= 1; t += 0.05) {
        const p = { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
        const offM = Math.min(...centre.map((q) => Math.hypot(q.x - p.x, q.z - p.z)));
        assert.ok(offM < shoeHalfWidthM, `${track.id} の架線が、線の中心から ${offM.toFixed(2)} m 外れる`);
      }
    }
  }
  // 続きの線は、前の線の終わりから始まる。
  for (let i = 1; i < lines.length; i += 1) {
    const [end, start] = [lines[i - 1].points.at(-1), lines[i].points[0]];
    assert.ok(Math.hypot(end.x - start.x, end.z - start.z) < 0.1);
  }
});

test("1969年版の層は目黒川と大橋の車庫と停留場の横断歩道を立て、島は両方の版で共有するので持たない", async () => {
  servePublicFiles();
  const harness = await createEditionLayerContext("tamaden-1969");
  const { buildAssets1969Layer } = await loadRuntime("layers/assets1969.ts");
  buildAssets1969Layer(harness.ctx);
  await settle();
  for (const name of ["meguro-river-crossing-rec2", "ohashi-depot-rec2"]) {
    assert.ok(harness.worldRoot.getObjectByName(name), `${name} が無い`);
  }
  // 横断歩道と停止線は1969年の路面に塗る物なので、1969年版の層が作る。
  assert.ok(harness.worldRoot.getObjectByName("stop-crosswalk-paint"), "停留場の横断歩道が無い");
  // 島と付属物は2025年版にも残すので、createScene が両方の版で共有する所に置く（作者 2026-11-16）。
  assert.equal(harness.worldRoot.getObjectByName("safety-zones-1969"), undefined);
  assert.equal(harness.worldRoot.getObjectByName("ohashi-stop-islands-rec2"), undefined);
});

test("停留場の島は横断歩道を持たず、横断歩道の側は島を持たない", async () => {
  const { createSafetyZones } = await loadRuntime("safetyZones.ts");
  const { STOPS } = await loadRuntime("tamadenRoute.ts");
  const { BODY_MAX_HALF_WIDTH } = await loadRuntime("deha200Geometry.ts");
  const islands = createSafetyZones(STOPS, BODY_MAX_HALF_WIDTH, "islands");
  const paint = createSafetyZones(STOPS, BODY_MAX_HALF_WIDTH, "paint");
  assert.ok(islands.getObjectByName("safety-zone-surface"));
  assert.ok(islands.getObjectByName("safety-zone-name-board-mishuku-down"));
  assert.equal(islands.getObjectByName("stop-crosswalk-paint"), undefined);
  assert.ok(paint.getObjectByName("stop-crosswalk-paint"));
  assert.equal(paint.getObjectByName("safety-zone-surface"), undefined);
  assert.equal(paint.getObjectByName("safety-zone-name-board-mishuku-down"), undefined);
});

test("上通の2つの島は、近づく側の端に赤い箱の付いた縞の柱が1本ずつ立ち、名板は無く、V の標識は二子玉川ゆきだけ", async () => {
  // 東京新聞デジタルに載った1969年5月10日のカラー写真（泉麻人）と、同じ日の Sassy 0185。
  servePublicFiles();
  const { createSafetyZones } = await loadRuntime("safetyZones.ts");
  const { STOPS } = await loadRuntime("tamadenRoute.ts");
  const { routeReferenceFor } = await loadRuntime("worldPlacement.ts");
  const { islandSpanFor } = await loadRuntime("safetyZoneLayout.ts");
  const stop = STOPS.find(({ id }) => id === "uemichi");
  const islands = createSafetyZones([stop], BODY_MAX_HALF_WIDTH, "islands");
  for (const [side, direction] of [[1, "down"], [-1, "up"]]) {
    const { from, to } = islandSpanFor(stop, side);
    const pole = islands.getObjectByName(`striped-end-post-pole-${direction}`);
    const at = routeReferenceFor(pole.position.x, pole.position.z);
    const beyondEnd = side > 0 ? at.distanceM - from : to - at.distanceM;
    assert.ok(beyondEnd > 0.1 && beyondEnd < 1, `${direction}：柱が島の端から ${beyondEnd.toFixed(2)} m`);
    assert.ok(Math.sign(at.lateralM) === side && Math.abs(at.lateralM) > 2.5 && Math.abs(at.lateralM) < 4.5, `${direction}：横 ${at.lateralM}`);
    assert.equal(Boolean(islands.getObjectByName(`striped-end-post-sign-${direction}`)), side > 0);
    assert.equal(islands.getObjectByName(`safety-zone-name-board-uemichi-${direction}`), undefined);
  }
  assert.equal(islands.getObjectByName("safety-zone-keep-left-sign"), undefined);

  // 標識は近づく車（渋谷の側）を向く。
  const sign = islands.getObjectByName("striped-end-post-sign-down");
  const face = new THREE.Vector3(0, 0, 1).applyQuaternion(sign.quaternion);
  assert.ok(routeReferenceFor(sign.position.x + face.x * 5, sign.position.z + face.z * 5).distanceM < routeReferenceFor(sign.position.x, sign.position.z).distanceM - 4.5);

  // 島の手前の導流の標示は、軌道の敷石に掛からず、島の端から手前へ伸びる。斜めの線は二子玉川ゆきだけ。
  const { TRACK_BED_HALF_WIDTH_M, trackBedEdgeLineSpans, crosswalkSpan } = await loadRuntime("roadMarkings1969.ts");
  const crossing = crosswalkSpan(stop);
  const paint = createSafetyZones([stop], BODY_MAX_HALF_WIDTH, "paint").getObjectByName("stop-crosswalk-paint");
  const [position, routeDL] = [paint.geometry.getAttribute("position"), paint.geometry.getAttribute("routeDL")];
  for (const side of [1, -1]) {
    const { from, to } = islandSpanFor(stop, side);
    let [before, area] = [0, 0];
    for (let i = 0; i < routeDL.count; i += 3) {
      const [d, l] = [(routeDL.getX(i) + routeDL.getX(i + 1) + routeDL.getX(i + 2)) / 3, side * routeDL.getY(i)];
      const ahead = side > 0 ? from - d : d - to;
      if (ahead < 0 || l < 0 || (d > crossing[0] - 1 && d < crossing[1] + 5)) continue;
      before = Math.max(before, ahead);
      area += new THREE.Triangle(...[0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(position, i + k))).getArea();
      assert.ok(l > TRACK_BED_HALF_WIDTH_M, `${d.toFixed(1)} m：標示が敷石に掛かる（横 ${l.toFixed(2)} m）`);
    }
    assert.ok(before > 7 && before < 12, `標示が島の手前 ${before.toFixed(1)} m まで`);
    // 線1本ぶんの面積。二子玉川ゆきは、斜めの線の分だけ広い。
    assert.ok(side > 0 ? area > 1.9 : area > 0.9 && area < 1.5, `標示の面積 ${area.toFixed(2)} m2`);
  }
  // 渋谷ゆきの島の先から横断歩道まで、敷石の縁に沿う線は無い（同じカラー写真）。
  const { to: upEnd } = islandSpanFor(stop, -1);
  assert.ok(!trackBedEdgeLineSpans(-1).some(([a, b]) => a < crossing[0] && b > upEnd));
});

test("車両の据え付けは、線の両端の先を端の向きのまま直線で延ばす", async () => {
  const { vehicleTrackPoint, vehicleTrackTangent } = await loadRuntime("routeFrame.ts");
  const { SPINE_LENGTH } = await loadRuntime("tamadenRoute.ts");
  for (const [edge, inside, beyond] of [[0, 4, -6], [SPINE_LENGTH, SPINE_LENGTH - 4, SPINE_LENGTH + 6]]) {
    const edgePoint = vehicleTrackPoint(edge);
    const direction = vehicleTrackPoint(edge).sub(vehicleTrackPoint(inside)).normalize();
    const out = vehicleTrackPoint(beyond).sub(edgePoint);
    assert.ok(Math.abs(out.length() - 6) < 0.05, `端から ${out.length().toFixed(3)} m`);
    assert.ok(out.normalize().dot(direction) > 0.999, "端の向きのまま延びていない");
    // 向きは延ばした所でも端と同じ（車体が端で折れない）。
    assert.ok(vehicleTrackTangent(beyond).dot(vehicleTrackTangent(edge)) > 0.999);
  }
});

test("1969年の建物の索引が読めないときは、代わりの建物を建てない", async () => {
  // 航空写真の trace が無いあいだは何も主張しない（乱数の代役は 2026-11-01 に廃した）。
  servePublicFiles();
  const realFetch = globalThis.fetch;
  globalThis.fetch = (url) => (/buildings-index\.json$/.test(String(url)) ? Promise.resolve(new Response("", { status: 404 })) : realFetch(url));
  try {
    const harness = await createEditionLayerContext("tamaden-1969");
    const { buildCorridorFabricLayer } = await loadRuntime("layers/corridorFabricLayer.ts");
    buildCorridorFabricLayer(harness.ctx, harness.spec("corridor-fabric"));
    await settle();
    for (const update of harness.updaters) update(1600);
    await settle();
    const buildings = [];
    harness.worldRoot.traverse((object) => { if (/building/i.test(object.name)) buildings.push(object.name); });
    assert.deepEqual(buildings, []);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("街路の網が読めたら、全線に通した仮の車道と縁石は退き、年代の切り替えで戻る物の中にも残らない", async () => {
  // 年代を切り替えると、carriagewayParts に残る物が出し入れされる（createScene の applyEraGhosts）。退けた縁石が
  // 残っていると、1969年へ戻したときに、広げた車道の中へ縁石の筋が出る（上通の先、2026-12-24）。
  servePublicFiles();
  const road = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
  const kerb = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
  const carriagewayParts = { ribbon: road, kerbs: [{ mesh: kerb, kind: "kerb", lateralFrom: 12.15, lateralTo: 12.35, y: -0.04, startM: 520, endM: 900 }] };
  const harness = await createEditionLayerContext("tamaden-1969", { carriagewayParts, continuousEdging: [...carriagewayParts.kerbs] });
  const { buildCorridorFabricLayer } = await loadRuntime("layers/corridorFabricLayer.ts");
  buildCorridorFabricLayer(harness.ctx, harness.spec("corridor-fabric"));
  await settle();
  assert.equal(road.visible, false);
  assert.equal(kerb.visible, false);
  assert.ok(carriagewayParts.ribbon !== road);
  assert.ok(!carriagewayParts.kerbs.some(({ mesh }) => mesh === kerb));
});

test("1969年版の道の舗装は、街路の面も横の道も歩道も、日の光の黄みを打ち消す", async () => {
  // 打ち消しの漏れた面は、隣と色が違って茶色や砂色に見える（作者 2026-12-24）。歩道の灰色は、
  // 写真が割れている中から作者が選んだ。
  servePublicFiles();
  const harness = await createEditionLayerContext("tamaden-1969");
  const { buildAssets1969Layer } = await loadRuntime("layers/assets1969.ts");
  const { buildCorridorFabricLayer } = await loadRuntime("layers/corridorFabricLayer.ts");
  buildAssets1969Layer(harness.ctx);
  buildCorridorFabricLayer(harness.ctx, harness.spec("corridor-fabric"));
  await settle();
  for (const update of harness.updaters) update(1600);
  await settle();
  assert.ok(harness.ctx.crossStreetSlabs.length > 0, "横の道が無い");
  for (const { material } of harness.ctx.crossStreetSlabs) assert.ok(harness.carriagewaySun.has(material), "横の道に掛かっていない");
  const seen = { carriageway: 0, footway: 0 };
  harness.worldRoot.traverse((part) => {
    if (/^corridor-(streets-|junction-faces)/.test(part.name)) {
      seen.carriageway += 1;
      assert.ok(harness.carriagewaySun.has(part.material), `${part.name} に掛かっていない`);
    } else if (part.name === "corridor-footways") {
      seen.footway += 1;
      assert.ok(harness.carriagewaySun.has(part.material), "歩道に掛かっていない");
    }
  });
  assert.ok(seen.carriageway > 0 && seen.footway > 0, `面が無い（車道 ${seen.carriageway}・歩道 ${seen.footway}）`);
});
