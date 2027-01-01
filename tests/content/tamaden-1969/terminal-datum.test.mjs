import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  SHIBUYA_TERMINAL,
  initialVehicleRouteEnvelope,
  isVehicleContainedAtShibuyaStop,
  vehicleRouteEnvelope,
} from "../../../content/tamaden-1969/runtime/terminalDatum.ts";
import { TRAIN_START_OFFSET } from "../../../content/tamaden-1969/runtime/tamadenRoute.ts";
import { createEditionLayerContext, servePublicFiles, settle } from "./editionLayerHarness.mjs";
import { loadRuntime } from "./runtimeModule.mjs";

const contentDirectory = new URL("../../../content/tamaden-1969/", import.meta.url);

let historicalLayer = null;
/** 1969年版の層（assets1969）を組む。重いので1つを使い回す（読むだけ）。 */
const builtHistoricalLayer = () => {
  historicalLayer ??= (async () => {
    servePublicFiles();
    const harness = await createEditionLayerContext("tamaden-1969");
    const { buildAssets1969Layer } = await loadRuntime("layers/assets1969.ts");
    buildAssets1969Layer(harness.ctx);
    await settle();
    return harness;
  })();
  return historicalLayer;
};
/** `root` の下の mesh の材質が、どれも電車を見る視点の視線の筒（sightOnly）で透けること。 */
const fadesForSight = (harness, root) => {
  const meshes = root.getObjectsByProperty("isMesh", true);
  assert.ok(meshes.length > 0);
  for (const mesh of meshes) {
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      assert.equal(harness.portalFade.get(material)?.sightOnly, true, `${mesh.name} が視線の筒で透けない`);
    }
  }
};

test("B05初期車体21mはroute 0から正のclearanceを持って玉電ビル内に収まる", () => {
  const envelope = initialVehicleRouteEnvelope();
  assert.deepEqual(envelope, { rearRouteDistanceM: 0.25, frontRouteDistanceM: 21.25 });
  assert.equal(isVehicleContainedAtShibuyaStop(), true);
  assert.equal(TRAIN_START_OFFSET, SHIBUYA_TERMINAL.stopDatum.vehicleCenterRouteDistanceM);
});

test("任意centerの車体route envelopeは半車長を対称に適用する", () => {
  assert.deepEqual(vehicleRouteEnvelope(50, 21), { rearRouteDistanceM: 39.5, frontRouteDistanceM: 60.5 });
});

test("玉電ビルREC-2 datumはplatform・開口・不確実度・sourceを保持する", () => {
  assert.equal(SHIBUYA_TERMINAL.status, "provisional-rec2");
  assert.equal(SHIBUYA_TERMINAL.reconstruction.level, "REC-2");
  assert.equal(SHIBUYA_TERMINAL.platforms.length, 2);
  assert.ok(SHIBUYA_TERMINAL.terminalEnvelope.clearOpeningWidthM > 16);
  assert.ok(SHIBUYA_TERMINAL.reconstruction.horizontalUncertaintyM > 0);
  assert.ok(SHIBUYA_TERMINAL.reconstruction.sourceIds.includes("REF-RTE-SHIBUYA-PHOTO-1969"));
});

test("駅の中：門形と吊った板は架線より上、ホームの縁は車体に当たらず、改札は柱と互いに重ならずに人が通れる", async () => {
  const { interior, platformTopHeightM } = SHIBUYA_TERMINAL.terminalEnvelope;
  const { PANTOGRAPH_LOWERED_SHOE_TOP_Y } = await loadRuntime("deha200Geometry.ts");
  const { RAIL_TOP_Y } = await loadRuntime("trackGeometry.ts");
  const { CONTACT_WIRE_RADIUS_M } = await loadRuntime("contactLine.ts");
  const { contactWireHeightAt } = await loadRuntime("terminalContactWire.ts");
  const { PANTOGRAPH_Z } = await loadRuntime("deha200SideLayout.ts");
  const { pantographLayout, PANTOGRAPH } = await loadRuntime("deha200Pantograph.ts");
  const { wireBoards, frames } = interior;
  // 板は線のすぐ上に吊る。線の下面の高さに、線の太さを足した所より上。
  assert.ok(wireBoards.undersideAboveRailM > contactWireHeightAt(wireBoards.toRouteM) + CONTACT_WIRE_RADIUS_M * 2, "吊った板が架線に触れる");
  // 板の縁は厚さの上に 0.12 m の立ち上がりを持ち、横の梁の間（線路の真上の梁の下）に納まる。
  assert.ok(frames.soffitAboveRailM + frames.trackBeam.raiseM > wireBoards.undersideAboveRailM + 0.16, "線路の真上の梁が吊った板に食い込む");
  // 停まった電車のパンタグラフは、建物と板の外にある。電車は停止位置より奥へは行かない。
  const pantographM = SHIBUYA_TERMINAL.stopDatum.vehicleCenterRouteDistanceM - PANTOGRAPH_Z;
  const backM = pantographM - pantographLayout(PANTOGRAPH_LOWERED_SHOE_TOP_Y).kneeZ - PANTOGRAPH.hingeBoss.radiusM;
  assert.ok(backM > wireBoards.toRouteM + 0.5, `パンタグラフの奥の端 ${backM.toFixed(2)} m が、吊った板の端に近すぎる`);
  // Sassy 0043・0044 をレールの軌間から解いた高さ（レール面から 0.36 m、±0.05 m）。
  assert.ok(Math.abs(platformTopHeightM - RAIL_TOP_Y - 0.36) < 0.05);
  for (const p of SHIBUYA_TERMINAL.platforms) {
    const edgeM = Math.abs(p.centerLateralM) - p.widthM / 2;
    assert.ok(edgeM - 1.4 > 1.15 + 0.05, `${p.id} の縁が車体（半幅 1.15 m）に近すぎる`);
  }
  const { widthM, lengthM } = interior.gates;
  const { gatePositions } = await loadRuntime("shibuyaTerminalInterior.ts");
  const booths = gatePositions(interior.gates);
  const { columnRouteM, columnLateralM, columnWidthM } = interior.frames;
  const hallHalfWidthM = SHIBUYA_TERMINAL.terminalEnvelope.clearOpeningWidthM / 2;
  for (const [i, a] of booths.entries()) {
    assert.ok(Math.abs(a.lateralM) + widthM / 2 < hallHalfWidthM, "改札の台がホールの壁に食い込む");
    for (const b of booths.slice(i + 1)) {
      const gapM = Math.hypot(a.routeM - b.routeM, a.lateralM - b.lateralM) - widthM;
      assert.ok(gapM > 0.45, `改札の台のあいだが ${gapM.toFixed(2)} m しかない`);
    }
    for (const m of columnRouteM) for (const side of [-1, 1]) {
      const alongM = Math.abs(a.routeM - m) - columnWidthM / 2;
      const acrossM = Math.abs(a.lateralM - side * columnLateralM) - columnWidthM / 2;
      assert.ok(Math.max(alongM - lengthM / 2, acrossM - widthM / 2) > 0, "改札の台が柱に食い込む");
    }
  }
});

test("北の上屋の先は、停まっている電車の車体より上、パンタグラフの横の外にある", async () => {
  const { canopy, platformTopHeightM } = SHIBUYA_TERMINAL.terminalEnvelope;
  const { RAIL_TOP_Y } = await loadRuntime("trackGeometry.ts");
  const { postInsetM, headTopM, roofAboveArmM, trackArm, mouthTrackArm } = canopy.north;
  const north = SHIBUYA_TERMINAL.platforms.find((p) => p.centerLateralM < 0);
  const postM = north.centerLateralM + north.widthM / 2 - postInsetM;
  for (const { reachM, topDeg } of [trackArm, mouthTrackArm]) {
    const eaveM = postM + reachM + 0.065;
    const undersideAboveRailM = platformTopHeightM - RAIL_TOP_Y + headTopM + roofAboveArmM + reachM * Math.tan((topDeg * Math.PI) / 180) - 0.06;
    // 車体は半幅 1.15 m・屋根まで 3.7 m 未満、パンタグラフの舟は半幅 0.725 m。
    assert.ok(eaveM < -1.4 - 1.15 || undersideAboveRailM > 3.7 + 0.2, `屋根の先（${eaveM.toFixed(2)} m、高さ ${undersideAboveRailM.toFixed(2)} m）が車体に近すぎる`);
    assert.ok(eaveM < -1.4 - 0.725 - 0.1, `屋根の先 ${eaveM.toFixed(2)} m がパンタグラフに近すぎる`);
  }
});

test("蛍光灯は、上屋では柱を通す材の下に、駅の中では天井の下で梁の下面より上に納まり、管は笠に触れない", () => {
  const { canopy, interior } = SHIBUYA_TERMINAL.terminalEnvelope;
  const { underside, casing, tubeHalfSpacingM, tubeRadiusM, tubeLengthM, reflectorLengthM } = interior.lampFixture;
  assert.ok(canopy.south.lampAxisM + casing.topM <= canopy.south.lampRailM, "南の灯が材に食い込む");
  const lowestM = Math.min(...underside.map(([, y]) => y));
  assert.ok(interior.lamps.aboveRailM + casing.topM < interior.frames.ceilingAboveRailM, "駅の中の灯が天井に食い込む");
  assert.ok(interior.lamps.aboveRailM + lowestM > interior.frames.soffitAboveRailM, "駅の中の灯が梁の下へ出る");
  assert.ok(tubeLengthM < reflectorLengthM);
  for (let i = 0; i + 1 < underside.length; i += 1) {
    const [[ax, ay], [bx, by]] = [underside[i], underside[i + 1]];
    const t = Math.max(0, Math.min(1, ((tubeHalfSpacingM - ax) * (bx - ax) - ay * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)));
    assert.ok(Math.hypot(ax + (bx - ax) * t - tubeHalfSpacingM, ay + (by - ay) * t) > tubeRadiusM, "管が笠に食い込む");
  }
});

test("玉電ビルの軒より上の棟は互いに食い込まず、時計はホールの棟、看板の箱は南の板の棟の上に載る", async () => {
  const terminal = JSON.parse(await readFile(new URL("data/world/shibuya-terminal-rec2.json", contentDirectory), "utf8"));
  const building = terminal.assets.find((asset) => asset.id === "shibuya-tamaden-building");
  const { rearUpperBlock: rear } = building;
  const { blocks, clock, signBox } = rear;
  const block = (id) => blocks.find((b) => b.id === id);
  const hall = block("hall");
  assert.ok(blocks.every((b) => b.topM > building.heightM) && hall.topM < clock.topM);
  // 資料の『時計台まで60 m』（REF-WRD-TAMADEN-BUILDING-FACTS）。
  assert.ok(Math.abs(clock.topM - 60) <= 2);
  // 点が多角形の中（境界を含む、許容 0.3 m）か。
  const inside = ([x, z], poly) => {
    let hit = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
      const [xi, zi] = poly[i]; const [xj, zj] = poly[j];
      if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) hit = !hit;
    }
    if (hit) return true;
    return poly.some((p, i) => {
      const q = poly[(i + 1) % poly.length];
      const t = Math.max(0, Math.min(1, ((x - p[0]) * (q[0] - p[0]) + (z - p[1]) * (q[1] - p[1])) / ((q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2)));
      return Math.hypot(x - (p[0] + (q[0] - p[0]) * t), z - (p[1] + (q[1] - p[1]) * t)) <= 0.3;
    });
  };
  const middle = ({ outline }) => [0, 1].map((k) => outline.reduce((sum, p) => sum + p[k], 0) / outline.length);
  for (const a of blocks) for (const b of blocks) if (a !== b) assert.ok(!inside(middle(a), b.outline), `${a.id} が ${b.id} に食い込む`);
  assert.ok(inside(clock.at, hall.outline), "時計がホールの棟の上に無い");
  assert.ok(inside(signBox.at, block("south-slab-east").outline), "看板の箱が南の板の棟の上に無い");
  assert.equal(signBox.baseM, block("south-slab-east").topM);
});

test("玉電ビルに付く物は、ビルの壁に付いている：上の段は軒の外形の中、西の面とコンコースの端は軌道と外形の交わり、銀座線の口は壁の上、南の翼は重ならずに沿う", async () => {
  const terminal = JSON.parse(await readFile(new URL("data/world/shibuya-terminal-rec2.json", contentDirectory), "utf8"));
  const { placeLocal } = await loadRuntime("worldPlacement.ts");
  const { vehicleTrackPoint } = await loadRuntime("routeFrame.ts");
  const byId = (id) => terminal.assets.find((asset) => asset.id === id);
  const world = (asset) => asset.footprint.map(([x, z]) => placeLocal(asset.placement, x, z)).map((p) => [p.x, p.z]);
  const building = byId("shibuya-tamaden-building");
  const outline = world(building);
  const edges = outline.map((p, i) => [p, outline[(i + 1) % outline.length]]);
  const distance = ([x, z]) => Math.min(...edges.map(([p, q]) => {
    const t = Math.max(0, Math.min(1, ((x - p[0]) * (q[0] - p[0]) + (z - p[1]) * (q[1] - p[1])) / ((q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2)));
    return Math.hypot(x - (p[0] + (q[0] - p[0]) * t), z - (p[1] + (q[1] - p[1]) * t));
  }));
  const inside = ([x, z]) => edges.reduce((hit, [p, q]) => ((p[1] > z) !== (q[1] > z) && x < ((q[0] - p[0]) * (z - p[1])) / (q[1] - p[1]) + p[0] ? !hit : hit), false);
  for (const corner of building.rearUpperBlock.blocks.flatMap(({ outline }) => outline)) assert.ok(inside(corner) || distance(corner) <= 0.3, `奥の棟の角 ${corner} が軒の外形から ${distance(corner).toFixed(2)} m 出る`);
  const { buildingWestFaceRouteDistanceM: westM, concourseEastRouteDistanceM: eastM } = terminal.terminalEnvelope;
  // 外形の6点の弦と円弧の差は0.3 m までなので、0.6 m まで許す。
  for (const m of [westM, eastM]) {
    const p = vehicleTrackPoint(m, 0);
    assert.ok(distance([p.x, p.z]) <= 0.6, `route ${m} m が壁から ${distance([p.x, p.z]).toFixed(2)} m`);
  }
  const west = byId("shibuya-ginza-line-1969").buildingMouths[0];
  assert.ok(distance(west.at) <= 0.6, `銀座線の西の口が壁から ${distance(west.at).toFixed(2)} m`);
  const annex = world(byId("shibuya-kaikan-south-annex"));
  assert.ok(annex.every((corner) => !inside(corner)), "南の翼が玉電ビルに食い込む");
  assert.ok(Math.min(...annex.map(distance)) <= 1, "南の翼が玉電ビルから離れている");
});

test("寄棟の屋根は、棟が長い辺に平行で両端から短い辺の半分だけ入り、四方の流れの勾配が同じ", async () => {
  const { hipRoofGeometry, hipRoofRidge } = await loadRuntime("historicalLandmarks.ts");
  // 外形の巡る向きを変えても同じ屋根になる。
  for (const corners of [
    [{ x: 0, z: 0 }, { x: 20, z: 0 }, { x: 20, z: 10 }, { x: 0, z: 10 }],
    [{ x: 0, z: 10 }, { x: 20, z: 10 }, { x: 20, z: 0 }, { x: 0, z: 0 }],
    [{ x: 0, z: 0 }, { x: 0, z: 10 }, { x: 20, z: 10 }, { x: 20, z: 0 }],
  ]) {
    const { r0, r1 } = hipRoofRidge(corners);
    assert.ok(Math.abs(Math.hypot(r1.x - r0.x, r1.z - r0.z) - 10) < 1e-9, "棟の長さ＝長い辺−短い辺");
    assert.ok(Math.abs(r0.z - 5) < 1e-9 && Math.abs(r1.z - 5) < 1e-9, "棟が長い辺に平行で中央");
    const geometry = hipRoofGeometry(corners, 3);
    const position = geometry.getAttribute("position");
    let top = 0;
    for (let i = 0; i < position.count; i += 1) top = Math.max(top, position.getY(i));
    assert.equal(top, 3);
    // 面はどれも上を向き、勾配（3 m を水平5 m で上る）が同じ。
    const normal = geometry.getAttribute("normal");
    for (let i = 0; i < normal.count; i += 1) {
      const ny = normal.getY(i);
      assert.ok(ny > 0, "下を向く面がある");
      assert.ok(Math.abs(Math.hypot(normal.getX(i), normal.getZ(i)) / ny - 3 / 5) < 1e-6, "流れの勾配が面ごとに違う");
    }
  }
});

// 前後の量は、撮影位置を解いた写真の突き合わせから（資産の northFacade.steps の note）。
test("玉電ビルの北の面を広場の側から測ると、両わきの壁・窓の面と軒の下の帯・足元の2段が、資料の前後の順に出る", async () => {
  const THREE = await import("three");
  const { installFakeDom } = await import("./fakeDom.mjs");
  installFakeDom();
  const { createTamadenTerminal, shibuyaStationStreetY } = await loadRuntime("sites/shibuya1969.ts");
  const { placeLocal } = await loadRuntime("worldPlacement.ts");
  const building = SHIBUYA_TERMINAL.assets.find((asset) => asset.id === "shibuya-tamaden-building");
  const { steps, podium, ground, topStrip, floors } = building.rearUpperBlock.northFacade;
  const scene = new THREE.Group();
  const paint = new THREE.MeshBasicMaterial();
  createTamadenTerminal(scene, paint, paint, paint);
  scene.updateMatrixWorld(true);
  const [a, b, c] = [2, 3, 4].map((i) => placeLocal(building.placement, ...building.footprint[i]));
  const along = new THREE.Vector3(b.x - a.x, 0, b.z - a.z).normalize();
  const outward = new THREE.Vector3(along.z, 0, -along.x);
  if (outward.dot(new THREE.Vector3(c.x - b.x, 0, c.z - b.z)) > 0) outward.negate();
  /** 広場の側 60 m 先から面へ当てた光線が、窓の面から何 m 前（奥は負）で当たるか。 */
  const reach = (alongM, heightM) => {
    const origin = new THREE.Vector3(a.x, shibuyaStationStreetY() + heightM, a.z).addScaledVector(along, alongM).addScaledVector(outward, 60);
    const [hit] = new THREE.Raycaster(origin, outward.clone().negate(), 0, 120).intersectObject(scene, true);
    assert.ok(hit, `${alongM} m・${heightM} m に面が無い`);
    return 60 - hit.distance;
  };
  const near = (value, expected, what) => assert.ok(Math.abs(value - expected) <= 0.15, `${what}：${value.toFixed(2)} m、資料 ${expected} m`);
  const middle = (steps.fromM + steps.toM) / 2;
  const grooveM = (floors.linesM.at(-1) + topStrip.bottomM) / 2 + 0.1;
  const row = (podium.rowsM[0][0] + podium.rowsM[0][1]) / 2;
  for (const heightM of [20, 30, 40]) {
    near(reach(steps.fromM - 3, heightM), steps.wallM, `西の壁 高さ ${heightM}`);
    near(reach(steps.toM + 3, heightM), steps.wallM, `東の壁 高さ ${heightM}`);
  }
  for (const alongM of [2, middle, steps.toM - 2]) {
    near(reach(alongM, 28), 0, "大きな窓の面");
    near(reach(alongM, (topStrip.bottomM + topStrip.rowM[0]) / 2), 0, "軒の下の帯");
    near(reach(alongM, grooveM), steps.wallM, "帯の下の溝");
    near(reach(alongM, row), steps.podiumM, "足元の2段");
  }
  // 足元の2段は窓の面と同じ所で終わり、その東は壁。1階は軒より奥まる。
  near(reach(steps.toM + 3, row), steps.wallM, "足元の2段の東の壁");
  for (const alongM of [2, middle, steps.toM - 2]) assert.ok(reach(alongM, 2) <= ground.pierFrontM + 0.15, `1階が軒の下に奥まらない（${alongM} m）`);
  // 縦の仕切りは等間隔で、1階の柱はその真下に立つ。両端の間も同じ幅。
  const { dividersM } = podium;
  const pitches = dividersM.slice(1).map((x, i) => x - dividersM[i]);
  for (const pitch of pitches) assert.ok(Math.abs(pitch - pitches[0]) < 0.01);
  for (const end of [dividersM[0] - podium.fromM - podium.endFrameM[0], podium.toM - podium.endFrameM[1] - dividersM.at(-1)]) assert.ok(Math.abs(end - pitches[0]) < 0.1, `端の間 ${end.toFixed(2)} m`);
  for (const pier of ground.piersM) assert.ok(dividersM.includes(pier), `1階の柱 ${pier} m が仕切りの真下に無い`);
});

// 玉電ビルの階は、どの面でも同じ高さでつながる（撮影位置を解いた写真4枚と空撮。根拠は資産の curvedFacade.joints・southFacade・eastFacade の note）。
test("玉電ビルの階の線は、北・曲面・南・東の面でつながり、曲面の区画は切れ目なく端から端まで並ぶ", async () => {
  const terminal = JSON.parse(await readFile(new URL("data/world/shibuya-terminal-rec2.json", contentDirectory), "utf8"));
  const { curvedFacade: curve, rearUpperBlock: upper } = terminal.assets.find((asset) => asset.id === "shibuya-tamaden-building");
  const { fullM, zones } = curve.joints;
  const [south, middle, north] = zones;
  const floors = upper.northFacade.floors.linesM.map((line) => line + upper.northFacade.floors.lineM / 2);
  const joints = [...fullM, ...middle.heightsM];
  for (const floor of floors) assert.ok(joints.some((y) => Math.abs(y - floor) < 0.1), `北の白い線 ${floor} m が曲面の目地につながらない`);
  const sills = upper.southFacade.openings.flatMap(({ rowsM }) => rowsM.map(([sill]) => sill));
  for (const floor of floors) assert.ok(sills.some((sill) => sill - floor > 0.1 && sill - floor < 0.8), `階の線 ${floor} m のすぐ上に、南の窓の下端が無い`);
  // 北と南の区画は同じ高さ。区画どうしは隙間も重なりも無い。
  assert.deepEqual(south.heightsM, north.heightsM);
  assert.equal(south.toDeg, middle.fromDeg);
  assert.equal(middle.toDeg, north.fromDeg);
  // 東の面・北の端の壁・引っ込んだ壁の板は、南の面の板と同じ段に載る。
  const rows = new Set(upper.southFacade.panels.flatMap(({ rowsM }) => rowsM.map(String)));
  for (const { rowsM } of [...upper.eastFacade.panels, ...upper.northFacade.eastWall, ...upper.northFacade.westWall.panels]) for (const row of rowsM) assert.ok(rows.has(String(row)), `板の段 ${row} が南の面に無い`);
});

test("井の頭線の駅ビルと連絡通路：通路は玉電ビルの曲面から駅ビルの東の面までつながり、屋根と塔は駅ビルの上に載る", async () => {
  const terminal = JSON.parse(await readFile(new URL("data/world/shibuya-terminal-rec2.json", contentDirectory), "utf8"));
  const { placeLocal } = await loadRuntime("worldPlacement.ts");
  const byId = (id) => terminal.assets.find((asset) => asset.id === id);
  const world = (asset, pts) => pts.map(([x, z]) => placeLocal(asset.placement, x, z)).map((p) => [p.x, p.z]);
  const station = byId("shibuya-north-tiled-block");
  const corridor = byId("shibuya-north-glazed-corridor");
  const tamaden = byId("shibuya-tamaden-building");
  const stationOutline = world(station, station.footprint);
  const distanceToOutline = ([x, z], poly) => Math.min(...poly.map((p, i) => {
    const q = poly[(i + 1) % poly.length];
    const t = Math.max(0, Math.min(1, ((x - p[0]) * (q[0] - p[0]) + (z - p[1]) * (q[1] - p[1])) / ((q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2)));
    return Math.hypot(x - (p[0] + (q[0] - p[0]) * t), z - (p[1] + (q[1] - p[1]) * t));
  }));
  const inside = ([x, z], poly) => {
    let hit = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
      const [xi, zi] = poly[i]; const [xj, zj] = poly[j];
      if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) hit = !hit;
    }
    return hit || distanceToOutline([x, z], poly) <= 0.3;
  };
  // 通路の2つの角は駅ビルの面に、別の角の1つは玉電ビルの外形に、1.5 m 以内で接する。
  const corridorOutline = world(corridor, corridor.footprint);
  const tamadenOutline = world(tamaden, tamaden.footprint);
  assert.ok(corridorOutline.filter((corner) => distanceToOutline(corner, stationOutline) <= 1.5).length >= 2, "通路が駅ビルに接しない");
  assert.ok(corridorOutline.some((corner) => distanceToOutline(corner, tamadenOutline) <= 1.5), "通路が玉電ビルに接しない");
  // 通路は下が通れる（持ち上がる）高さで、駅ビルより低い。柱は地面から通路の下端まで立ち、通路の外形の中にある。
  assert.ok(corridor.baseM > 3 && corridor.heightM < station.heightM);
  // 地面から立たない塊は、通路の壁に付く板（東急フォトミュージアム 品番02088001160）で、通路の下端から屋根までの間に収まる。
  const columns = corridor.volumes.filter((v) => v.baseM === 0);
  assert.ok(columns.length > 0, "通路を支える柱が無い");
  for (const column of columns) assert.equal(column.topM, corridor.baseM);
  for (const panel of corridor.volumes.filter((v) => v.baseM !== 0)) assert.ok(panel.baseM >= corridor.baseM && panel.topM <= corridor.heightM, "壁の板が通路の高さから出る");
  for (const volume of corridor.volumes) for (const corner of world(corridor, volume.footprint)) assert.ok(inside(corner, corridorOutline), `柱か板の角 ${corner} が通路の外`);
  // 寄棟の屋根は駅ビルの外形の中。屋上の物は、どれも本体か、下にある別の物の上に載る（宙に浮かない）。
  for (const corner of world(station, station.hipRoof.footprint)) assert.ok(inside(corner, stationOutline), `屋根の角 ${corner} が駅ビルの外`);
  const solids = [{ topM: station.heightM, poly: stationOutline }, ...station.volumes.map((v) => ({ topM: v.topM, poly: v.footprint && world(station, v.footprint) }))];
  for (const volume of station.volumes) {
    const outline = volume.footprint ?? [volume.circle.at];
    const middle = world(station, [[0, 1].map((k) => outline.reduce((sum, p) => sum + p[k], 0) / outline.length)])[0];
    const carried = solids.some(({ topM, poly }) => topM >= volume.baseM - 0.01 && topM < volume.topM && (!poly || inside(middle, poly)));
    assert.ok(carried, `${volume.baseM} m の塊の下に何も無い`);
  }
  // 壁に付く板は、どれも建物の外を向く（from と to を逆に書くと、壁の中に隠れて見えなくなる）。
  for (const asset of [station, corridor]) {
    const centre = world(asset, asset.footprint).reduce((sum, p) => [sum[0] + p[0] / asset.footprint.length, sum[1] + p[1] / asset.footprint.length], [0, 0]);
    for (const plate of asset.plates) {
      const [a, b] = world(asset, [plate.from, plate.to]);
      const outward = [-(b[1] - a[1]), b[0] - a[0]];
      assert.ok(outward[0] * ((a[0] + b[0]) / 2 - centre[0]) + outward[1] * ((a[1] + b[1]) / 2 - centre[1]) > 0, `${asset.id} の板 ${plate.from} が内を向く`);
    }
  }
});

test("玉電の北のホームの上屋と架線の門の柱は、連絡通路の壁より線路側にある", async () => {
  const terminal = JSON.parse(await readFile(new URL("data/world/shibuya-terminal-rec2.json", contentDirectory), "utf8"));
  const { corridorSouthLateralM } = await loadRuntime("sites/shibuya1969.ts");
  const lateralM = corridorSouthLateralM();
  const north = terminal.platforms.find((platform) => platform.centerLateralM < 0);
  // 壁はホームの奥行きの中に入り、線路側に人の通れる幅が残る。
  assert.ok(lateralM < north.centerLateralM + north.widthM / 2 - 3 && lateralM > north.centerLateralM - north.widthM / 2, `通路の南の面が軌道から ${lateralM} m`);
});

test("ハチ公前の向かいの棟：互いと井の頭線の駅ビルに重ならず、屋上の物は外形の中で本体より高い", async () => {
  const terminal = JSON.parse(await readFile(new URL("data/world/shibuya-terminal-rec2.json", contentDirectory), "utf8"));
  const { placeLocal } = await loadRuntime("worldPlacement.ts");
  const byId = (id) => terminal.assets.find((asset) => asset.id === id);
  const world = (asset, pts) => pts.map(([x, z]) => placeLocal(asset.placement, x, z)).map((p) => [p.x, p.z]);
  const inside = ([x, z], poly) => {
    let hit = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
      const [xi, zi] = poly[i]; const [xj, zj] = poly[j];
      if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) hit = !hit;
    }
    return hit;
  };
  // 外形どうしの重なり：一方の辺の点（辺を10等分）が、もう一方の内側に深く（0.3 m より）入らないこと。
  const overlaps = (a, b) => a.some((p, i) => {
    const q = a[(i + 1) % a.length];
    for (let t = 0; t <= 1; t += 0.1) {
      const x = p[0] + (q[0] - p[0]) * t; const z = p[1] + (q[1] - p[1]) * t;
      const shrunk = b.map(([bx, bz]) => { const cx = b.reduce((s, v) => s + v[0], 0) / b.length; const cz = b.reduce((s, v) => s + v[1], 0) / b.length; const d = Math.hypot(bx - cx, bz - cz); return [bx - ((bx - cx) / d) * 0.3, bz - ((bz - cz) / d) * 0.3]; });
      if (inside([x, z], shrunk)) return true;
    }
    return false;
  });
  const ids = ["shibuya-west-forecourt-grid-building", "shibuya-west-forecourt-clock-building", "shibuya-dogenzaka-rear-block-east", "shibuya-dogenzaka-rear-block-west", "shibuya-inokashira-west-low-block", "shibuya-dogenzaka-pilaster-building", "shibuya-north-tiled-block"];
  const outlines = ids.map((id) => { const asset = byId(id); assert.ok(asset, `${id} が無い`); return world(asset, asset.footprint); });
  for (const id of ids.slice(0, -1)) {
    const asset = byId(id);
    const outline = world(asset, asset.footprint);
    for (const block of asset.volumes ?? []) {
      for (const corner of world(asset, block.footprint)) assert.ok(inside(corner, outline) || outline.some(([x, z]) => Math.hypot(x - corner[0], z - corner[1]) < 0.5) || outline.some((p, i) => { const q = outline[(i + 1) % outline.length]; const t = Math.max(0, Math.min(1, ((corner[0] - p[0]) * (q[0] - p[0]) + (corner[1] - p[1]) * (q[1] - p[1])) / ((q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2))); return Math.hypot(corner[0] - (p[0] + (q[0] - p[0]) * t), corner[1] - (p[1] + (q[1] - p[1]) * t)) <= 0.3; }), `${id} の塔の角 ${corner} が外形の外`);
      assert.ok(block.topM > asset.heightM);
    }
  }
  for (let i = 0; i < outlines.length; i += 1) {
    for (let j = 0; j < outlines.length; j += 1) {
      if (i !== j) assert.ok(!overlaps(outlines[i], outlines[j]), `${ids[i]} が ${ids[j]} に重なる`);
    }
  }
});

test("1969年版の層は玉電ビルを立て、電車を見る視点では視線の筒で透かす", async () => {
  // 俯瞰で上の階を切り取ると玉電ビルが低い箱になった（2026-10-04）。立てたまま透かす。
  const harness = await builtHistoricalLayer();
  const terminal = harness.worldRoot.getObjectByName("shibuya-tamaden-terminal-rec2");
  assert.ok(terminal, "玉電ビルが無い");
  fadesForSight(harness, terminal);
});

test("駅前のlandmark：東急文化会館は屋上のドームまで資料の高さで立つ", async () => {
  const terminal = JSON.parse(await readFile(new URL("data/world/shibuya-terminal-rec2.json", contentDirectory), "utf8"));
  const facts = JSON.parse(await readFile(new URL("reference/annotations/REF-WRD-TOKYU-BUNKA-KAIKAN-FACTS.json", contentDirectory), "utf8"));
  const asset = terminal.assets.find((entry) => entry.id === "shibuya-tokyu-bunka-kaikan");
  assert.ok(asset, "東急文化会館の資産が無い");
  assert.equal(asset.form, "domed-block");
  assert.equal(asset.factsSourceId, facts.id);
  assert.ok(asset.sourceIds.includes("GEO-GSI-ORT-02"));
  const fact = (name) => facts.facts.find((entry) => entry.attribute === name).value;
  // 本体は8階・31 m、ドームを含めて43 m。資料の直径20 m は中のプラネタリウムで、外の殻はそれを包む（写真の輪郭で約23 m）。
  assert.equal(asset.storeys, 8);
  assert.equal(asset.heightM, fact("mainHeightM"));
  assert.equal(asset.dome.topM, fact("topHeightM"));
  const shellM = asset.dome.radiusM * 2 - fact("planetariumDomeDiameterM");
  assert.ok(shellM > 0 && shellM < 5, `外の殻と中のドームの直径の差 ${shellM.toFixed(1)} m`);
  assert.ok(asset.dome.drumTopM > asset.heightM && asset.dome.drumTopM < asset.dome.topM);
  // 1969年5月に存在する。
  assert.ok(asset.eraValidFromDate <= "1969-05-09" && asset.eraValidToDate >= "1969-05-09");
  // 外形の面積は延床約30,000 m²を9層で割った程度（判読値の妥当性）。
  let area = 0;
  asset.footprint.forEach(([x1, z1], i) => { const [x2, z2] = asset.footprint[(i + 1) % asset.footprint.length]; area += x1 * z2 - x2 * z1; });
  area = Math.abs(area / 2);
  assert.ok(area > 2500 && area < 4500, `外形 ${area.toFixed(0)} m²`);
  // 1969年版の層に立ち、玉電ビルと同じく視線の筒で透ける。
  const harness = await builtHistoricalLayer();
  const kaikan = harness.worldRoot.getObjectByName(asset.id);
  assert.ok(kaikan, `${asset.id} が無い`);
  fadesForSight(harness, kaikan);
});

test("周辺の鉄道（銀座線・井の頭線）は照合した絶対座標の折れ線で持ち、OSMの座標を写さない", async () => {
  const terminal = JSON.parse(await readFile(new URL("data/world/shibuya-terminal-rec2.json", contentDirectory), "utf8"));
  const rails = terminal.assets.filter((asset) => asset.type === "context-rail");
  assert.deepEqual(rails.map((asset) => asset.id).sort(), ["shibuya-ginza-line-1969", "shibuya-keio-inokashira-1969"]);
  for (const asset of rails) {
    assert.equal(asset.schema, "traced-lines-v2");
    // 旧版の局所2点 approxPath は使わない（軌道に対して約90°回っていた）。
    assert.equal(asset.approxPath, undefined, asset.id);
    // OSM（ODbL）の座標は写さない。照合にだけ使う。
    assert.ok(!asset.sourceIds.some((id) => /OSM/.test(id)), `${asset.id}: OSMを出典に持たない`);
    for (const line of [...asset.decks, ...asset.tracks]) {
      assert.ok(line.points.length >= 2, `${asset.id}/${line.id}`);
      const heights = Array.isArray(line.railHeightM) ? line.railHeightM : [line.railHeightM];
      if (Array.isArray(line.railHeightM)) assert.equal(line.railHeightM.length, line.points.length, `${asset.id}/${line.id}`);
      assert.ok(heights.every((h) => h > 0 && h < 20), `${asset.id}/${line.id}`);
    }
    for (const vehicle of asset.vehicles ?? []) assert.ok(asset.tracks.some((track) => track.id === vehicle.trackId), vehicle.id);
  }
  // 玉電は2階、銀座線は3階。2階は天井高のある電車のホールで、3階はその上に載る。
  // 桁の下端が玉電の軌道面から5〜6 m（作者の写真の読み）になること。
  const ginza = rails.find((asset) => asset.id === "shibuya-ginza-line-1969");
  const tamaden = terminal.assets.find((asset) => asset.id === "shibuya-tamaden-building");
  // 駅の側（最初の点）で測る。西は車庫へ上る（東急フォトミュージアム 品番02088001741）が、急な上りにはしない。
  const viaductHeights = [ginza.decks[0].railHeightM].flat();
  const rail = viaductHeights[0];
  const chain = ginza.decks[0].points.map((_, i, pts) => pts.slice(1, i + 1).reduce((s, p, j) => s + Math.hypot(p[0] - pts[j][0], p[1] - pts[j][1]), 0));
  for (let i = 1; i < viaductHeights.length; i += 1) {
    const grade = (viaductHeights[i] - viaductHeights[i - 1]) / (chain[i] - chain[i - 1]);
    assert.ok(grade >= 0 && grade <= 0.01, `銀座線の勾配 ${(grade * 1000).toFixed(1)}‰`);
  }
  assert.equal(rail, Math.round((tamaden.floorHeightM + terminal.terminalEnvelope.roofUndersideHeightM + 0.4) * 100) / 100);
  const girderBottomAboveTamaden = rail - 0.25 - ginza.decks[0].girderDepthM - tamaden.floorHeightM;
  assert.ok(girderBottomAboveTamaden >= 5 && girderBottomAboveTamaden <= 6, `桁下 ${girderBottomAboveTamaden.toFixed(2)} m`);
  const { routeReferenceFor } = await import("../../../content/tamaden-1969/runtime/worldPlacement.ts");
  for (const [x, z] of ginza.tracks.find((track) => track.id === "depot-3").points) assert.ok(routeReferenceFor(x, z).lateralM > 5, "車庫は専用軌道の南");
  const inokashira = rails.find((asset) => asset.id === "shibuya-keio-inokashira-1969");
  for (const [x, z] of inokashira.tracks[0].points) assert.ok(routeReferenceFor(x, z).lateralM < -5, "井の頭線は専用軌道の北");
  // 1969年版の層に、周辺の鉄道の資産がそれぞれ立つ。
  const harness = await builtHistoricalLayer();
  for (const asset of rails) assert.ok(harness.worldRoot.getObjectByName(asset.id), `${asset.id} が無い`);
});

test("国鉄（山手線・山手貨物線）はOSMの派生として別のファイル（ODbL）に持ち、駅は玉電の2階と同じ高さ", async () => {
  const jnr = JSON.parse(await readFile(new URL("data/world/shibuya-jnr-1969-osm.json", contentDirectory), "utf8"));
  const terminal = JSON.parse(await readFile(new URL("data/world/shibuya-terminal-rec2.json", contentDirectory), "utf8"));
  // ODbLが及ぶのはこのファイルだけ。渋谷ターミナルの資産には写さない。
  assert.equal(jnr.licence.licenceId, "ODbL-1.0");
  assert.ok(!terminal.assets.some((asset) => asset.id === "shibuya-jnr-yamanote-1969"));
  const [asset] = jnr.assets;
  assert.equal(asset.type, "context-rail");
  assert.deepEqual(asset.tracks.map((track) => track.id), ["yamanote-west", "yamanote-east", "freight-west", "freight-east"]);
  // 世界の中だけ（地形の格子は北が z −322、東が x 378.6 まで）。
  for (const line of [...asset.decks, ...asset.tracks]) {
    assert.equal(line.railHeightM.length, line.points.length, line.id);
    for (const [x, z] of line.points) assert.ok(z >= -322 && x <= 378.6, `${line.id} (${x}, ${z})`);
  }
  // 玉電は「山手線の高架と同じ高さに駅を構えていた」：駅の高架のレール面は玉電の2階。
  const tamaden = terminal.assets.find((a) => a.id === "shibuya-tamaden-building");
  const viaduct = asset.decks.find((deck) => deck.id === "station-viaduct");
  const atStation = viaduct.points.map((p, i) => [p, viaduct.railHeightM[i]]).filter(([[, z]]) => z >= 0 && z <= 100);
  assert.ok(atStation.length > 0 && atStation.every(([, h]) => Math.abs(h - tamaden.floorHeightM) < 0.01));
  // 宮益坂下のガードの桁の下に道が通る。道は地形（DEM）で14.33 m、街路面（15.77 m）から−1.44 m。
  const guard = asset.decks.find((deck) => deck.id === "miyamasu-guard");
  assert.equal(guard.girderMaterial, "metal");
  for (const h of guard.railHeightM) {
    const clearance = h - 0.25 - guard.girderDepthM + 1.44;
    assert.ok(clearance >= 4 && clearance <= 6, `ガードの桁下 ${clearance.toFixed(2)} m`);
  }
  // 勾配は鉄道として無理のない範囲（10‰以下）。
  for (const track of asset.tracks) {
    for (let i = 1; i < track.points.length; i += 1) {
      const run = Math.hypot(track.points[i][0] - track.points[i - 1][0], track.points[i][1] - track.points[i - 1][1]);
      if (run < 1) continue;
      assert.ok(Math.abs(track.railHeightM[i] - track.railHeightM[i - 1]) / run <= 0.01, `${track.id} ${i}`);
    }
  }
  // runtime の渋谷ターミナルは、この国鉄の資産を足して持つ（渋谷ターミナルのファイルには写さない）。
  for (const jnrAsset of jnr.assets) assert.ok(SHIBUYA_TERMINAL.assets.some((candidate) => candidate.id === jnrAsset.id), `${jnrAsset.id} が渋谷ターミナルに無い`);

  // 1969年のホームは2面2線：西から外回りのホーム・外回りの線・内回りのホーム・内回りの線（1940〜2023年）。
  // ホームと上屋は内回りの線に沿って置き、横位置は内回りの線から（右手＝西が正）。
  const inner = asset.tracks.find((track) => track.id === "yamanote-east");
  const outer = asset.tracks.find((track) => track.id === "yamanote-west");
  const chain = [0];
  for (let i = 1; i < inner.points.length; i += 1) chain.push(chain[i - 1] + Math.hypot(inner.points[i][0] - inner.points[i - 1][0], inner.points[i][1] - inner.points[i - 1][1]));
  const at = (s) => {
    const k = Math.max(0, chain.findIndex((c, i) => i > 0 && c >= s) - 1);
    const [a, b] = [inner.points[k], inner.points[k + 1]];
    const t = (s - chain[k]) / (chain[k + 1] - chain[k]);
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return { x: a[0] + (b[0] - a[0]) * t, z: a[1] + (b[1] - a[1]) * t, nx: -(b[1] - a[1]) / l, nz: (b[0] - a[0]) / l };
  };
  const sheds = new Map((asset.sheds ?? []).map((shed) => [shed.id, shed]));
  const platforms = ["outer-platform", "inner-platform"].map((id) => sheds.get(id));
  assert.ok(platforms.every((shed) => shed?.alongTrack === "yamanote-east" && shed.roof === "none"));
  // 10両（1968年〜）が止まる長さ。
  for (const shed of platforms) assert.ok(shed.toM - shed.fromM >= 200, shed.id);
  const [outerPlatform, innerPlatform] = platforms.map((shed) => shed.platforms[0]);
  // ホームの面はレール面から1.1 m（heightM はレール面の0.25 m下から）。
  for (const p of [outerPlatform, innerPlatform]) assert.equal(r2(p.heightM - 0.25), 1.1);
  // ホームの区間では、外回りの線は内回りのホームと外回りのホームのあいだ（両方の縁から1.5 m、
  // 10 mおきの点の弦の誤差を見て1.35 m以上）。
  const lateralOf = (pts, p) => {
    let best = null;
    for (let k = 0; k < pts.length - 1; k += 1) {
      const [ax, az] = pts[k];
      const dx = pts[k + 1][0] - ax;
      const dz = pts[k + 1][1] - az;
      const den = p.nx * dz - p.nz * dx;
      if (Math.abs(den) < 1e-9) continue;
      const t = ((ax - p.x) * dz - (az - p.z) * dx) / den;
      const u = ((ax - p.x) * p.nz - (az - p.z) * p.nx) / den;
      if (u >= 0 && u <= 1 && Math.abs(t) < 40 && (best === null || Math.abs(t) < Math.abs(best))) best = t;
    }
    return best;
  };
  const innerWest = innerPlatform.lateralM + innerPlatform.widthM / 2;
  const outerEast = outerPlatform.lateralM - outerPlatform.widthM / 2;
  for (let s = platforms[0].fromM; s <= platforms[0].toM; s += 10) {
    const p = at(s);
    const d = lateralOf(outer.points, p);
    assert.ok(d - innerWest >= 1.35 && outerEast - d >= 1.35, `外回りの線 ${d?.toFixed(2)} m（s ${s}）`);
    // 内回りのホームの東の縁も、内回りの線から1.5 m。
    assert.ok(innerPlatform.lateralM - innerPlatform.widthM / 2 >= 1.5);
    // ホームは床（高架）の上にある：外回りのホームの西の縁が床の縁の内側。
    const west = { x: p.x + p.nx * (outerPlatform.lateralM + outerPlatform.widthM / 2), z: p.z + p.nz * (outerPlatform.lateralM + outerPlatform.widthM / 2) };
    const deck = asset.decks.find((d) => d.points[0][1] <= west.z && west.z <= d.points.at(-1)[1]);
    const k = deck.points.findIndex((q) => q[1] >= west.z);
    const [q, e] = [deck.points[k], deck.edgesM[k]];
    const n = at(s);
    const westEdge = { x: q[0] + n.nx * e[1], z: q[1] + n.nz * e[1] };
    assert.ok((westEdge.x - west.x) * n.nx + (westEdge.z - west.z) * n.nz > -1.5, `外回りのホームが床の外（s ${s}）`);
  }
  // 上屋：写真（1961–69年の航空写真）の暗い帯 z 15〜100 に合わせて、ホームの一部だけ。
  for (const id of ["inner-shed", "outer-shed"]) {
    const shed = sheds.get(id);
    assert.equal(shed.roof, "gable");
    assert.ok(shed.fromM > platforms[0].fromM && shed.toM < platforms[0].toM, id);
    // 屋根の縁は線路の中心（内回り0 m・外回り9 m）から1.2 m以上（パンタグラフの幅 約±1 m）。
    for (const edge of [shed.lateralM - shed.widthM / 2, shed.lateralM + shed.widthM / 2]) {
      for (const track of [0, 9]) assert.ok(Math.abs(edge - track) >= 1.2 - 1e-9, `${id} の縁 ${edge} m と線 ${track} m`);
    }
  }
});

test("東横線（1969）は駅の4線を国鉄の貨物線（OSM）から置くので別のファイル（ODbL）に持つ。駅は国鉄より1.26 m高い", async () => {
  const toyoko = JSON.parse(await readFile(new URL("data/world/shibuya-toyoko-1969-osm.json", contentDirectory), "utf8"));
  const jnr = JSON.parse(await readFile(new URL("data/world/shibuya-jnr-1969-osm.json", contentDirectory), "utf8"));
  const terminal = JSON.parse(await readFile(new URL("data/world/shibuya-terminal-rec2.json", contentDirectory), "utf8"));
  assert.equal(toyoko.licence.licenceId, "ODbL-1.0");
  assert.ok(!terminal.assets.some((asset) => asset.id === "shibuya-toyoko-1969"));
  const [asset] = toyoko.assets;
  assert.equal(asset.type, "context-rail");
  assert.deepEqual(asset.tracks.map((t) => t.id), ["toyoko-0", "toyoko-1", "toyoko-2", "toyoko-3"]);
  // 世界の中だけ。
  for (const line of [...asset.decks, ...asset.tracks]) {
    assert.equal(line.railHeightM.length, line.points.length, line.id);
    for (const [x, z] of line.points) assert.ok(z >= -322 && x <= 378.6, `${line.id} (${x}, ${z})`);
  }
  // 断面計画図（図3-6-5）：東横線のレール面は国鉄の駅より約1.26 m高い。
  const jnrStation = jnr.assets[0].decks.find((d) => d.id === "station-viaduct");
  const jnrRail = jnrStation.railHeightM[jnrStation.points.findIndex(([, z]) => z >= 50)];
  for (const h of asset.decks[0].railHeightM) assert.ok(Math.abs(h - jnrRail - 1.26) < 0.02, `${h}`);
  // 1・2番線は世界の東の端まで本線として続き、0・3番線は分岐で終わる。
  const end = (id) => asset.tracks.find((t) => t.id === id).points.at(-1);
  assert.ok(end("toyoko-1")[0] > 360 && end("toyoko-2")[0] > 360);
  // 0・3番線の終わりは、1・2番線の上に乗る（分岐で合わさる。端が宙に浮かない）。
  const distanceToLine = (p, line) => Math.min(...line.slice(1).map((b, i) => {
    const a = line[i];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz)));
    return Math.hypot(a[0] + dx * t - p[0], a[1] + dz * t - p[1]);
  }));
  const pointsOf = (id) => asset.tracks.find((t) => t.id === id).points;
  assert.ok(end("toyoko-0")[0] < end("toyoko-1")[0] - 10 && distanceToLine(end("toyoko-0"), pointsOf("toyoko-1")) < 0.1);
  assert.ok(end("toyoko-3")[0] < end("toyoko-2")[0] - 10 && distanceToLine(end("toyoko-3"), pointsOf("toyoko-2")) < 0.1);
  // 本線は1961–69年の航空写真で複線に細るところ（x 約300〜372）から読んだ直線（約123°）：
  // そこでは向きが曲がらない。
  const down = asset.tracks.find((t) => t.id === "toyoko-1").points;
  const bearing = ([ax, az], [bx, bz]) => (Math.atan2(bx - ax, -(bz - az)) * 180) / Math.PI;
  const tail = down.filter(([x]) => x >= 300);
  for (let i = 1; i < tail.length; i += 1) assert.ok(Math.abs(bearing(tail[i - 1], tail[i]) - 122.6) < 0.5, `${tail[i]}`);
  // 本線の複線の間隔は3.8 m前後。
  const toSegment = ([px, pz], [ax, az], [bx, bz]) => {
    const t = Math.max(0, Math.min(1, ((px - ax) * (bx - ax) + (pz - az) * (bz - az)) / ((bx - ax) ** 2 + (bz - az) ** 2)));
    return Math.hypot(px - (ax + (bx - ax) * t), pz - (az + (bz - az) * t));
  };
  const up = asset.tracks.find((t) => t.id === "toyoko-2").points;
  const spacing = Math.min(...down.slice(1).map((q, i) => toSegment(up.at(-3), down[i], q)));
  assert.ok(Math.abs(spacing - 3.8) < 0.2, `本線の間隔 ${spacing.toFixed(2)} m`);
  // 床の幅は4線とその縁（3 m）まで：駅の屋根の帯（約36 m）を越えない。
  assert.ok(asset.decks[0].edgesM.every(([l, r]) => r - l <= 36));
  // ホームは4面（図3-6-5）。縁は東横線の線路の中心から1.4 m以上、国鉄の貨物線の中心から1.7 m以上離れる。
  const [platforms] = asset.sheds;
  assert.equal(platforms.alongTrack, "toyoko-1");
  assert.equal(platforms.platforms.length, 4);
  const edgePoints = [];
  let walked = 0;
  for (let i = 1; i < down.length && walked < platforms.toM; i += 1) {
    const [ax, az] = down[i - 1];
    const [bx, bz] = down[i];
    const length = Math.hypot(bx - ax, bz - az);
    const [tx, tz] = [(bx - ax) / length, (bz - az) / length];
    for (let s = 0; s < length && walked + s <= platforms.toM; s += 2) {
      if (walked + s < platforms.fromM) continue;
      for (const { lateralM, widthM } of platforms.platforms) {
        for (const l of [lateralM - widthM / 2, lateralM + widthM / 2]) edgePoints.push([ax + tx * s - tz * l, az + tz * s + tx * l]);
      }
    }
    walked += length;
  }
  const clearance = (points) => Math.min(...edgePoints.map((p) => Math.min(...points.slice(1).map((q, i) => toSegment(p, points[i], q)))));
  for (const track of asset.tracks) assert.ok(clearance(track.points) >= 1.4, `${track.id} ${clearance(track.points).toFixed(2)} m`);
  const freight = jnr.assets[0].tracks.find((t) => t.id === "freight-east").points;
  assert.ok(clearance(freight) >= 1.7, `freight-east ${clearance(freight).toFixed(2)} m`);
  // カマボコ屋根：筒の間隔は1974–78年の航空写真の継ぎ目（約10.1 m）から±0.4 m、北の棟とつながり、
  // ホームの範囲の中、軒は東横線の電車（屋根約4 m）と架線より上。
  const roof = asset.sheds.find((s) => s.id === "kamaboko-roof");
  const north = asset.sheds.find((s) => s.id === "kamaboko-north-block");
  const pitch = (roof.toM - roof.fromM) / roof.vaults.count;
  assert.ok(Math.abs(pitch - 10.1) <= 0.4, `筒の間隔 ${pitch.toFixed(2)} m`);
  assert.equal(north.toM, roof.fromM);
  assert.ok(north.fromM >= platforms.fromM && roof.toM <= platforms.toM);
  assert.ok(roof.heightM >= 5.5, `軒 ${roof.heightM} m`);
  // runtime の渋谷ターミナルは、この東横線の資産を足して持つ。
  for (const toyokoAsset of toyoko.assets) assert.ok(SHIBUYA_TERMINAL.assets.some((candidate) => candidate.id === toyokoAsset.id), `${toyokoAsset.id} が渋谷ターミナルに無い`);
});

const r2 = (v) => Math.round(v * 100) / 100;

test("銀座線の線路は、滑らかにした線で半径80 mより急に曲がらず、本線にS字が無く、国鉄の線路の上に橋脚を立てない", async () => {
  const terminal = JSON.parse(await readFile(new URL("data/world/shibuya-terminal-rec2.json", contentDirectory), "utf8"));
  const jnr = JSON.parse(await readFile(new URL("data/world/shibuya-jnr-1969-osm.json", contentDirectory), "utf8"));
  const ginza = terminal.assets.find((asset) => asset.id === "shibuya-ginza-line-1969");
  const { smoothPath } = await import("../../../content/tamaden-1969/runtime/contextRail.ts");
  for (const track of ginza.tracks) {
    const heights = [track.railHeightM].flat();
    const laterals = track.points.map((_, i) => (track.lateralOffsetM ?? 0) + (track.lateralOffsetsM?.[i] ?? 0));
    const { points } = smoothPath(track.points, track.points.map((_, i) => heights[i] ?? heights[0]), laterals);
    for (let i = 1; i < points.length - 1; i += 1) {
      const a = Math.atan2(points[i][1] - points[i - 1][1], points[i][0] - points[i - 1][0]);
      const b = Math.atan2(points[i + 1][1] - points[i][1], points[i + 1][0] - points[i][0]);
      const turn = Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a)));
      const step = (Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]) + Math.hypot(points[i + 1][0] - points[i][0], points[i + 1][1] - points[i][1])) / 2;
      assert.ok(turn < 1e-6 || step / turn >= 80, `${track.id} の ${i} 番目の点で半径 ${(step / turn).toFixed(0)} m`);
    }
    // 本線の2線は、逆向きの曲線のあいだに30 m 以上の直線がある（すぐ折り返すS字のくねりが無い）。
    // 30 m は宣言値（2両分ほど）。駅の東と西の曲線は逆向きで、あいだに駅の直線がある。
    if (track.id.startsWith("line-")) {
      let along = 0;
      let last = null;
      for (let k = 1; k < points.length - 1; k += 1) {
        const [a, b, c] = [points[k - 1], points[k], points[k + 1]];
        along += Math.hypot(b[0] - a[0], b[1] - a[1]);
        // 曲がりは区間の向きの差の sin。半径2,000 m より緩い所（座標の丸めの揺れ）は直線と見る。
        const cross = ((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])) / (Math.hypot(b[0] - a[0], b[1] - a[1]) * Math.hypot(c[0] - b[0], c[1] - b[1]));
        if (Math.abs(cross) < Math.hypot(c[0] - a[0], c[1] - a[1]) / 2 / 2000) continue;
        const sign = Math.sign(cross);
        if (last && last.sign !== sign) assert.ok(along - last.at >= 30, `${track.id} の ${along.toFixed(0)} m で、逆向きの曲線のあいだの直線が ${(along - last.at).toFixed(1)} m`);
        last = { sign, at: along };
      }
    }
  }
  // 国鉄の線路が高架の中心線と交わる位置（折れ線に沿った距離）は、橋脚を立てない区間に入る。
  const viaduct = ginza.decks.find((deck) => deck.id === "viaduct");
  const V = viaduct.points;
  const chain = V.map((_, i) => V.slice(1, i + 1).reduce((s, p, j) => s + Math.hypot(p[0] - V[j][0], p[1] - V[j][1]), 0));
  const jnrAsset = (jnr.assets ?? []).find((asset) => asset.id === "shibuya-jnr-yamanote-1969");
  let crossings = 0;
  for (const track of jnrAsset.tracks) {
    for (let k = 1; k < track.points.length; k += 1) {
      const [c, d] = [track.points[k - 1], track.points[k]];
      for (let i = 1; i < V.length; i += 1) {
        const r = [V[i][0] - V[i - 1][0], V[i][1] - V[i - 1][1]];
        const s = [d[0] - c[0], d[1] - c[1]];
        const den = r[0] * s[1] - r[1] * s[0];
        if (!den) continue;
        const t = ((c[0] - V[i - 1][0]) * s[1] - (c[1] - V[i - 1][1]) * s[0]) / den;
        const u = ((c[0] - V[i - 1][0]) * r[1] - (c[1] - V[i - 1][1]) * r[0]) / den;
        if (t < 0 || t > 1 || u < 0 || u > 1) continue;
        crossings += 1;
        const at = chain[i - 1] + t * (chain[i] - chain[i - 1]);
        assert.ok(viaduct.pierGapsM.some(([a, b]) => at - 3 >= a && at + 3 <= b), `${track.id} が ${at.toFixed(1)} m で橋脚の区間に入る`);
      }
    }
  }
  assert.ok(crossings > 0);
});

test("銀座線が建物に入る開口（玉電ビルの西・跨線廊の東）は、銀座線の中心線の上にあり、2線と床の幅が通る", async () => {
  const terminal = JSON.parse(await readFile(new URL("data/world/shibuya-terminal-rec2.json", contentDirectory), "utf8"));
  const ginza = terminal.assets.find((asset) => asset.id === "shibuya-ginza-line-1969");
  const viaduct = ginza.decks.find((deck) => deck.id === "viaduct");
  const V = viaduct.points;
  assert.ok(ginza.buildingMouths.length >= 2);
  for (const mouth of ginza.buildingMouths) {
  let best = Infinity;
  let along = null;
  for (let i = 1; i < V.length; i += 1) {
    const [a, b] = [V[i - 1], V[i]];
    const d = [b[0] - a[0], b[1] - a[1]];
    const t = Math.max(0, Math.min(1, ((mouth.at[0] - a[0]) * d[0] + (mouth.at[1] - a[1]) * d[1]) / (d[0] ** 2 + d[1] ** 2)));
    const dist = Math.hypot(a[0] + d[0] * t - mouth.at[0], a[1] + d[1] * t - mouth.at[1]);
    if (dist < best) { best = dist; along = d; }
  }
  assert.ok(best < 0.3, `開口の中心が中心線から ${best.toFixed(2)} m`);
  // 壁を斜めに切る分を入れて、床の幅が開口に収まる。
  const l = Math.hypot(...along);
  const cos = Math.abs((along[0] * mouth.outward[0] + along[1] * mouth.outward[1]) / (l * Math.hypot(...mouth.outward)));
  assert.ok(mouth.widthM >= viaduct.widthM / cos, `開口の幅 ${mouth.widthM} m < ${(viaduct.widthM / cos).toFixed(2)} m`);
  const rail = [viaduct.railHeightM].flat()[0];
  assert.ok(mouth.bottomM <= rail - 0.25 && mouth.topM >= rail + 4, "開口の高さが床面から電車の屋根の上まで通る");
  }
});

// 折れ線に沿った距離 s の点（滑らかにした線の上）。
const pointAlong = (points, s) => {
  let acc = 0;
  for (let i = 1; i < points.length; i += 1) {
    const l = Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
    if (acc + l >= s) { const u = (s - acc) / l; return [points[i - 1][0] + (points[i][0] - points[i - 1][0]) * u, points[i - 1][1] + (points[i][1] - points[i - 1][1]) * u]; }
    acc += l;
  }
  return points.at(-1);
};

test("銀座線の編成どうしは、別の編成の車体と車両の幅＋隙間（2.9 m）より近づかない", async () => {
  const terminal = JSON.parse(await readFile(new URL("data/world/shibuya-terminal-rec2.json", contentDirectory), "utf8"));
  const ginza = terminal.assets.find((asset) => asset.id === "shibuya-ginza-line-1969");
  const { smoothPath } = await loadRuntime("contextRail.ts");
  const { EIDAN_2000 } = await loadRuntime("eidan2000.ts");
  const lines = Object.fromEntries(ginza.tracks.map((track) => {
    const h = [track.railHeightM].flat();
    return [track.id, smoothPath(track.points, track.points.map((_, i) => h[i] ?? h[0]), track.points.map((_, i) => (track.lateralOffsetM ?? 0) + (track.lateralOffsetsM?.[i] ?? 0))).points];
  }));
  // 車体の中心線の上を1 m おきに取った点（車体の幅2.6 m なので、中心線どうしが2.9 m 以上なら当たらない）。
  const bodies = ginza.trains.map((train) => {
    const pts = [];
    for (let s = train.headAlongM - train.cars * EIDAN_2000.pitchM; s <= train.headAlongM; s += 1) pts.push(pointAlong(lines[train.trackId], s));
    return { id: train.id, pts };
  });
  for (let a = 0; a < bodies.length; a += 1) {
    for (let b = a + 1; b < bodies.length; b += 1) {
      let min = Infinity;
      for (const p of bodies[a].pts) for (const q of bodies[b].pts) min = Math.min(min, Math.hypot(p[0] - q[0], p[1] - q[1]));
      assert.ok(min >= 2.9, `${bodies[a].id} と ${bodies[b].id} が ${min.toFixed(2)} m まで近づく`);
    }
  }
});

test("銀座線の分かれ目では、まくらぎが二重にならず、どの線のレールもまくらぎに載る", async () => {
  // 線ごとに敷くと、分かれ目で2本のまくらぎが重なる（2026-12-22 作者「分岐器が変」）。
  // 元の線のまくらぎを延ばして両方のレールを載せ、後の線のまくらぎは敷かない。
  const terminal = JSON.parse(await readFile(new URL("data/world/shibuya-terminal-rec2.json", contentDirectory), "utf8"));
  const ginza = terminal.assets.find((a) => a.id === "shibuya-ginza-line-1969");
  const { smoothPath, layContextSleepers } = await loadRuntime("contextRail.ts");
  const tracks = ginza.tracks.map((track) => {
    const h = [track.railHeightM].flat();
    const smooth = smoothPath(track.points, track.points.map((_, i) => h[i] ?? h[0]), track.points.map(() => 0));
    return { id: track.id, points: smooth.points, heights: smooth.heights, half: track.gaugeM / 2 + 0.5, gauge: track.gaugeM };
  });
  const ties = layContextSleepers(tracks);
  // まくらぎの向きで測った、点の位置（along：線の向き、lateral：まくらぎの向き）
  const inTie = (tie, x, z) => ({ along: (x - tie.x) * tie.tx + (z - tie.z) * tie.tz, lateral: -(x - tie.x) * tie.tz + (z - tie.z) * tie.tx });
  // 二重にならない：別の線のまくらぎの中心が、まくらぎの幅（0.22 m）の内で重なる所が無い。
  for (let a = 0; a < ties.length; a += 1) {
    for (let b = a + 1; b < ties.length; b += 1) {
      if (ties[a].track === ties[b].track || Math.hypot(ties[a].x - ties[b].x, ties[a].z - ties[b].z) > 6) continue;
      const c = (ties[b].lo + ties[b].hi) / 2;
      const q = inTie(ties[a], ties[b].x - ties[b].tz * c, ties[b].z + ties[b].tx * c);
      const overlap = Math.abs(q.along) < 0.22 && q.lateral > ties[a].lo && q.lateral < ties[a].hi;
      assert.ok(!overlap, `${tracks[ties[a].track].id} と ${tracks[ties[b].track].id} のまくらぎが重なる（${ties[b].x.toFixed(1)}, ${ties[b].z.toFixed(1)}）`);
    }
  }
  // 載る：どの線の 2 m ごとの点でも、0.62 m の間隔の内に、両方のレールが載るまくらぎがある。
  for (const track of tracks) {
    const length = track.points.slice(1).reduce((sum, q, i) => sum + Math.hypot(q[0] - track.points[i][0], q[1] - track.points[i][1]), 0);
    for (let s = 1; s < length - 1; s += 2) {
      const p = pointAlong(track.points, s);
      const held = ties.some((tie) => {
        if (Math.hypot(tie.x - p[0], tie.z - p[1]) > 8) return false;
        const q = inTie(tie, p[0], p[1]);
        return Math.abs(q.along) <= 0.5 && q.lateral - track.gauge / 2 >= tie.lo - 0.05 && q.lateral + track.gauge / 2 <= tie.hi + 0.05;
      });
      assert.ok(held, `${track.id} の ${s} m にまくらぎが無い`);
    }
  }
});

test("国鉄のホームの縁は、どの線路の中心からも1.55 m 以上離れる", async () => {
  const jnr = JSON.parse(await readFile(new URL("data/world/shibuya-jnr-1969-osm.json", contentDirectory), "utf8"));
  const asset = jnr.assets.find((a) => a.id === "shibuya-jnr-yamanote-1969");
  const { smoothPath } = await loadRuntime("contextRail.ts");
  const lines = asset.tracks.map((track) => {
    const h = [track.railHeightM].flat();
    return { id: track.id, pts: smoothPath(track.points, track.points.map((_, i) => h[i] ?? h[0]), track.points.map((_, i) => (track.lateralOffsetM ?? 0) + (track.lateralOffsetsM?.[i] ?? 0))).points };
  });
  const distanceTo = (pts, x, z) => {
    let best = Infinity;
    for (let i = 1; i < pts.length; i += 1) {
      const [a, b] = [pts[i - 1], pts[i]];
      const d = [b[0] - a[0], b[1] - a[1]];
      const t = Math.max(0, Math.min(1, ((x - a[0]) * d[0] + (z - a[1]) * d[1]) / (d[0] ** 2 + d[1] ** 2)));
      best = Math.min(best, Math.hypot(a[0] + d[0] * t - x, a[1] + d[1] * t - z));
    }
    return best;
  };
  for (const shed of asset.sheds.filter((s) => s.platforms?.length)) {
    const base = lines.find((l) => l.id === shed.alongTrack).pts;
    for (const platform of shed.platforms) {
      for (let s = shed.fromM; s <= shed.toM; s += 2) {
        const p = pointAlong(base, s);
        const q = pointAlong(base, s + 0.5);
        const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
        const n = [-(q[1] - p[1]) / l, (q[0] - p[0]) / l];
        for (const edge of [platform.lateralM - platform.widthM / 2, platform.lateralM + platform.widthM / 2]) {
          const x = p[0] + n[0] * edge;
          const z = p[1] + n[1] * edge;
          for (const line of lines) {
            const d = distanceTo(line.pts, x, z);
            assert.ok(d >= 1.55 - 0.01, `${shed.id} の縁（${s.toFixed(0)} m）が ${line.id} から ${d.toFixed(2)} m`);
          }
        }
      }
    }
  }
});

test("井の頭線のホームの縁は、どの線路の中心からも1.55 m 以上離れる（寄ってくる線路に沿って細くなるホームも）", async () => {
  const terminal = JSON.parse(await readFile(new URL("data/world/shibuya-terminal-rec2.json", contentDirectory), "utf8"));
  const asset = terminal.assets.find((a) => a.id === "shibuya-keio-inokashira-1969");
  const distanceTo = (pts, x, z) => {
    let best = Infinity;
    for (let i = 1; i < pts.length; i += 1) {
      const [a, b] = [pts[i - 1], pts[i]];
      const d = [b[0] - a[0], b[1] - a[1]];
      const t = Math.max(0, Math.min(1, ((x - a[0]) * d[0] + (z - a[1]) * d[1]) / (d[0] ** 2 + d[1] ** 2)));
      best = Math.min(best, Math.hypot(a[0] + d[0] * t - x, a[1] + d[1] * t - z));
    }
    return best;
  };
  // 点 p から法線 n の向きに測った、折れ線までの横の距離。
  const lateralOf = (pts, p, n) => {
    let best;
    for (let i = 1; i < pts.length; i += 1) {
      const [a, b] = [pts[i - 1], pts[i]];
      const u = [b[0] - a[0], b[1] - a[1]];
      const den = u[0] * n[1] - u[1] * n[0];
      if (Math.abs(den) < 1e-12) continue;
      const t = ((p[0] - a[0]) * n[1] - (p[1] - a[1]) * n[0]) / den;
      if (t < 0 || t > 1) continue;
      const l = (u[1] * (p[0] - a[0]) - u[0] * (p[1] - a[1])) / den;
      if (best === undefined || Math.abs(l) < Math.abs(best.lateral)) best = { lateral: l, cos: Math.max(0.2, Math.abs(u[0] * n[1] - u[1] * n[0]) / Math.hypot(u[0], u[1])) };
    }
    return best;
  };
  let checked = 0;
  for (const shed of asset.sheds.filter((s) => s.platforms?.length)) {
    const base = shed.alongTrack ? asset.tracks.find((t) => t.id === shed.alongTrack).points : asset.decks.find((d) => d.id === shed.alongDeck).points;
    for (const platform of shed.platforms) {
      for (let s = shed.fromM; s <= shed.toM; s += 1) {
        const p = pointAlong(base, s);
        const q = pointAlong(base, s + 0.5);
        const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
        const n = [-(q[1] - p[1]) / l, (q[0] - p[0]) / l];
        // contextRail.ts と同じ：boundTrack があれば、線路から遠い側の縁をその線路の中心から1.55 m の所に沿わせる。
        const sign = platform.lateralM >= 0 ? 1 : -1;
        const near = platform.lateralM - sign * platform.widthM / 2;
        let far = platform.lateralM + sign * platform.widthM / 2;
        if (platform.boundTrack) {
          const other = lateralOf(asset.tracks.find((t) => t.id === platform.boundTrack).points, p, n);
          if (other !== undefined) far = near + sign * Math.max(0, Math.min(platform.widthM, sign * (other.lateral - sign * 1.55 / other.cos - near)));
        }
        const edges = [near, far];
        for (const edge of edges) {
          const x = p[0] + n[0] * edge;
          const z = p[1] + n[1] * edge;
          for (const track of asset.tracks) {
            const d = distanceTo(track.points, x, z);
            assert.ok(d >= 1.55 - 0.02, `${shed.id} の縁（${s.toFixed(0)} m）が ${track.id} から ${d.toFixed(2)} m`);
          }
          checked += 1;
        }
      }
    }
  }
  assert.ok(checked > 0);
});

test("渋谷で扉を見せるカットと、ガイドが歩いて乗る道は、南の柱から離れて通る", async () => {
  const { interior } = SHIBUYA_TERMINAL.terminalEnvelope;
  const { TRAIN_TRACK_OFFSET } = await loadRuntime("tamadenRoute.ts");
  const faceM = interior.frames.columnLateralM - interior.frames.columnWidthM / 2 - Math.abs(TRAIN_TRACK_OFFSET);
  const { doorShotAt, doorShotSeconds } = await loadRuntime("doorView.ts");
  const { guideWalkPath, WALK_S } = await loadRuntime("guideWalk.ts");
  const walk = guideWalkPath(null);
  const paths = [
    ...["shibuyaTall", "shibuyaWide"].map((id) => [id, (t) => doorShotAt(id, t).eye, doorShotSeconds(id), 0]),
    // 歩く道は、ホームの上（電車の後ろを回り終えてから）だけを見る。
    ["歩く道", (t) => walk(t).eye, WALK_S, 9.9],
  ];
  for (const [name, eyeAt, endS, fromS] of paths) for (let t = fromS; t <= endS; t += 1 / 60) {
    const [ahead, left] = eyeAt(t);
    if (ahead > 4) continue; // 口の柱より前（外）
    assert.ok(faceM - left >= 0.3, `${name} ${t.toFixed(2)} 秒（前 ${ahead.toFixed(1)} m）で柱の面まで ${(faceM - left).toFixed(2)} m`);
  }
});
