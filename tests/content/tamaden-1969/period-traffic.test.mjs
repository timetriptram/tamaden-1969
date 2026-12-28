// 1969年の道路の車（B08-1の形、Review 3の色、B08で走る）。
//
// 型の外形（data/vehicles/period-road-vehicles.json）・立体（periodRoadVehicleMeshes.ts）・
// 車線と並び（data/world/period-traffic-1969.json）・走り方（periodTrafficMotion.ts）が、
// 承認した図・写真の数え上げ・道路の幅と、どの時刻でも食い違わないことを数で確かめる。
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import test from "node:test";
import { promisify } from "node:util";
import * as THREE from "three";

import { STOPS, trackCentreSpacing_m } from "../../../content/tamaden-1969/runtime/tamadenRoute.ts";
import { AXIS_KERBS_SOURCE_ID, kerbOnSide } from "../../../content/tamaden-1969/runtime/axisKerbs.ts";
import { BODY_MAX_HALF_WIDTH } from "../../../content/tamaden-1969/runtime/deha200Geometry.ts";
import { laneLateralAt, trafficPoseAt } from "../../../content/tamaden-1969/runtime/periodTrafficMotion.ts";
import { islandSidesFor, islandSpanFor } from "../../../content/tamaden-1969/runtime/safetyZoneLayout.ts";
import { ROAD_VEHICLE_ARCHETYPES, resolveVariant } from "../../../content/tamaden-1969/runtime/periodRoadVehicles.ts";
import { buildRoadVehicleGeometry } from "../../../content/tamaden-1969/runtime/periodRoadVehicleMeshes.ts";
import { liveriesFor, pickLivery } from "../../../content/tamaden-1969/runtime/periodRoadVehiclePaint.ts";
import archetypes from "../../../content/tamaden-1969/data/vehicles/period-road-vehicles.json" with { type: "json" };
import placement from "../../../content/tamaden-1969/data/world/period-traffic-1969.json" with { type: "json" };
import safetyZones from "../../../content/tamaden-1969/reference/annotations/REF-RTE-SAFETY-ZONE-1969.json" with { type: "json" };
import { installFakeDom } from "./fakeDom.mjs";
import { loadRuntime } from "./runtimeModule.mjs";

const contentDirectory = new URL("../../../content/tamaden-1969/", import.meta.url);
const shapes = new Map();
for (const base of ROAD_VEHICLE_ARCHETYPES) {
  shapes.set(base.id, base);
  for (const variant of base.variants ?? []) shapes.set(`${base.id}/${variant.id}`, resolveVariant(base, variant.id));
}
const lanesById = new Map(placement.lanes.map((lane) => [lane.id, lane]));
const poseAt = (vehicle, clockS) => trafficPoseAt(lanesById.get(vehicle.laneId), vehicle, clockS);
// 一番遅い車線が輪を1周する時間。これだけ刻めば、どの車もどの区間も通る。
const cycleS = Math.max(...placement.lanes.map((lane) => lane.loopM / (lane.speedKmh / 3.6)));

test("型は承認した5種と派生2種で、寸法は出典を持つ", () => {
  assert.deepEqual(ROAD_VEHICLE_ARCHETYPES.map(({ id }) => id), ["sedan-small", "sedan-mid", "kei", "truck-small", "bus-route"]);
  assert.deepEqual([...shapes.keys()].filter((key) => key.includes("/")), ["sedan-small/light-van", "sedan-mid/taxi"]);
  for (const vehicle of ROAD_VEHICLE_ARCHETYPES) {
    assert.ok(["catalogue", "envelope", "assumed"].includes(vehicle.dimensions.basis), vehicle.id);
    if (vehicle.dimensions.basis === "catalogue") assert.ok(archetypes.sources.some(({ id }) => id === vehicle.dimensions.sourceId), vehicle.id);
  }
  // 外した型は理由とともに残す。
  assert.deepEqual(archetypes.removed.map(({ id }) => id).sort(), ["sedan-small（カローラ級）", "truck-medium", "van-light", "van-onebox"].sort());
});

test("立体の外寸は諸元表の全長・全幅・全高に合い、面は外を向く", () => {
  for (const [key, vehicle] of shapes) {
    const geometry = buildRoadVehicleGeometry(vehicle);
    geometry.computeBoundingBox();
    const size = new THREE.Vector3();
    geometry.boundingBox.getSize(size);
    const { lengthM, widthM, heightM } = vehicle.dimensions;
    assert.ok(Math.abs(size.z - lengthM) < 0.05, `${key} length ${size.z}`);
    assert.ok(Math.abs(size.x - widthM) < 0.05, `${key} width ${size.x}`);
    const lamp = vehicle.roofLamp?.heightM ?? 0;
    assert.ok(Math.abs(size.y - heightM - lamp) < 0.05, `${key} height ${size.y}`);
    // 接地：一番下は路面（0）。
    assert.ok(Math.abs(geometry.boundingBox.min.y) < 0.02, `${key} ground ${geometry.boundingBox.min.y}`);
    // 端の蓋を含めて、ほとんどの三角形が外を向く（内向きは車輪の内側の面だけ）。
    const position = geometry.getAttribute("position");
    const centre = new THREE.Vector3();
    geometry.boundingBox.getCenter(centre);
    let outward = 0;
    let inward = 0;
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    for (let index = 0; index < position.count; index += 3) {
      a.fromBufferAttribute(position, index);
      b.fromBufferAttribute(position, index + 1);
      c.fromBufferAttribute(position, index + 2);
      const normal = b.clone().sub(a).cross(c.clone().sub(a));
      if (normal.lengthSq() < 1e-12) continue;
      if (normal.dot(a.clone().add(b).add(c).divideScalar(3).sub(centre)) > 0) outward += 1;
      else inward += 1;
    }
    assert.ok(inward / (inward + outward) < 0.08, `${key} inward ${inward}/${inward + outward}`);
    // 窓とタイヤは暗い頂点として入っている。
    const colour = geometry.getAttribute("color");
    let dark = 0;
    for (let index = 0; index < colour.count; index += 1) if (colour.getX(index) < 0.05) dark += 1;
    assert.ok(dark > 300, `${key} dark ${dark}`);
  }
});

test("車線と並びは入力から再生成でき、古いままではない", async () => {
  const { stdout } = await promisify(execFile)(process.execPath, [new URL("scripts/build-period-traffic.mjs", contentDirectory).pathname, "--check"]);
  assert.match(stdout, /ok/);
  assert.equal(placement.sources.archetypes, archetypes.id);
  // 縁石・電柱・街灯と同じ縁石表を読む。
  assert.equal(placement.sources.kerbs, AXIS_KERBS_SOURCE_ID);
  assert.equal(placement.sources.safetyZones, safetyZones.id);
});

test("走る車は、どの時刻でも軌道の帯・安全地帯・縁石に入らず、同じ車線で重ならない", () => {
  const lanes = archetypes.placement.lanes;
  const motion = archetypes.placement.motion;
  // 走らせるのは各側2車線、速さは作者承認の値（2026-10-29）。
  assert.equal(motion.status, "author-approved");
  assert.deepEqual(placement.lanes.map((lane) => [lane.id, lane.speedKmh]), [["out-0", 35], ["out-1", 28], ["in-0", 35], ["in-1", 28]]);
  const safetyZoneOuter_m = trackCentreSpacing_m / 2 + BODY_MAX_HALF_WIDTH + safetyZones.safetyZone.clearanceFromBodyM.value + safetyZones.safetyZone.widthM.value;
  // 島は向きごとに持つ（大橋は前後にずれる）。車は、自分の側の島だけを避ける。
  const islands = STOPS.filter((stop) => stop.id !== "shibuya").flatMap((stop) => islandSidesFor(stop).map((side) => ({ side, ...islandSpanFor(stop, side) })));
  let checked = 0;
  for (let clockS = 0; clockS <= cycleS; clockS += 1.7) {
    const byLane = new Map();
    for (const vehicle of placement.vehicles) {
      const pose = poseAt(vehicle, clockS);
      if (!pose.visible) continue;
      checked += 1;
      const shape = shapes.get(vehicle.type);
      const halfLength = shape.dimensions.lengthM / 2;
      const halfWidth = shape.dimensions.widthM / 2;
      const lateral = Math.abs(pose.lateralM);
      // 左側通行：三軒茶屋ゆきは正の側。渋谷ゆきは負の側だが、三軒茶屋の停留場のあたりだけは
      // 軌道が北西の歩道に寄るので、島の南東の側を走る（東急フォトミュージアム 品番02088000793）。
      const offCentre = pose.distanceM >= lanes.offCentreSection.fullFromM;
      assert.equal(Math.sign(pose.lateralM), offCentre ? 1 : pose.heading, vehicle.id);
      const trafficSide = Math.sign(pose.lateralM);
      const lane = lanesById.get(vehicle.laneId);
      // 軌道の帯（半幅 trackZoneHalfWidthM、2026-11-01 に3.4 mから3.2 m）に車体がかからない。
      assert.ok(lateral - halfWidth >= lanes.trackZoneHalfWidthM, `${vehicle.id} on the track zone at ${clockS}`);
      for (const offset of [-halfLength, 0, halfLength]) {
        const d = pose.distanceM + offset;
        const kerb = kerbOnSide(d, trafficSide);
        assert.ok(kerb !== null, `${vehicle.id} before the street at ${clockS}`);
        // 縁石まで kerbClearanceM 以上残る（島の横で寄せた分も含めて）。
        const here = Math.abs(laneLateralAt(lane, d) ?? pose.lateralM);
        assert.ok(here + halfWidth + lanes.kerbClearanceM <= kerb + 1e-6, `${vehicle.id} beyond the kerb at ${clockS}`);
        // 島の横では、車体と島の外縁の間に bodyClearanceM 以上空く。
        if (islands.some((island) => island.side === trafficSide && d >= island.from && d <= island.to)) {
          assert.ok(here - halfWidth >= safetyZoneOuter_m + motion.safetyZone.bodyClearanceM - 1e-6, `${vehicle.id} on the island at ${clockS}`);
        }
      }
      const list = byLane.get(vehicle.laneId) ?? [];
      list.push({ from: pose.distanceM - halfLength, to: pose.distanceM + halfLength, id: vehicle.id });
      byLane.set(vehicle.laneId, list);
    }
    for (const list of byLane.values()) {
      list.sort((a, b) => a.from - b.from);
      for (let index = 1; index < list.length; index += 1) {
        assert.ok(list[index].from - list[index - 1].to >= archetypes.placement.minGapM.value - 1e-6, `${list[index - 1].id} / ${list[index].id} at ${clockS}`);
      }
    }
  }
  assert.ok(checked > 100 * placement.vehicles.length, `${checked}`);
});

test("位置は運転の時計だけで決まり、時間を刻んでも飛ばず、区間の端では消えて出る", () => {
  const stepS = 0.02 * 8; // 8倍速の1 step
  let hiddenSeen = 0;
  for (const vehicle of placement.vehicles) {
    const lane = lanesById.get(vehicle.laneId);
    const speedMps = lane.speedKmh / 3.6;
    // 同じ時刻なら同じ所（模擬時計の純関数）。
    assert.deepEqual(poseAt(vehicle, 123.4), poseAt(vehicle, 123.4));
    let previous = poseAt(vehicle, 0);
    for (let clockS = stepS; clockS <= cycleS; clockS += stepS) {
      const pose = poseAt(vehicle, clockS);
      if (!pose.visible) hiddenSeen += 1;
      if (previous.visible && pose.visible) {
        // 見えている間は、向きの方へ速さぶんだけ進む（区間をまたいだら必ず消えている）。
        const moved = (pose.distanceM - previous.distanceM) * pose.heading;
        assert.ok(Math.abs(moved - speedMps * stepS) < 1e-6, `${vehicle.id} jumped ${moved} at ${clockS}`);
      }
      previous = pose;
    }
  }
  // 区間の端・線の端で消える時間はある。
  assert.ok(hiddenSeen > 0);
});

test("車種の比率は写真の数え上げから決めた比率に合う", () => {
  const mix = archetypes.placement.mix.value;
  const total = Object.values(mix).reduce((sum, share) => sum + share, 0);
  const counts = {};
  for (const { type } of placement.vehicles) counts[type] = (counts[type] ?? 0) + 1;
  for (const [type, share] of Object.entries(mix)) {
    const actual = (counts[type] ?? 0) / placement.vehicles.length;
    assert.ok(Math.abs(actual - share / total) < 0.03, `${type} ${actual.toFixed(3)} vs ${(share / total).toFixed(3)}`);
  }
  // 二輪は外した（写真で0.5%）。
  assert.ok(placement.vehicles.every(({ type }) => shapes.has(type)));
});

test("どの車線の台数も、決めた密度（車線あたり100 mの台数）から1割5分より外れない", () => {
  // 値そのものは写真の読み（流れている所1〜1.5台、詰まった所4〜6台、どちらも±50%）の
  // 中から、作者が同じ視点の絵を並べて目で選ぶ（2026-11-20）。ここでは、並べた結果が
  // その値のとおりになっていることだけを確かめる。
  const density = archetypes.placement.densityPerLanePer100m.value;
  for (const lane of placement.lanes) {
    const count = placement.vehicles.filter((vehicle) => vehicle.laneId === lane.id).length;
    const perLanePer100m = (count / lane.loopM) * 100;
    assert.ok(Math.abs(perLanePer100m / density - 1) <= 0.15, `${lane.id} ${perLanePer100m}`);
    // 区間は距離程の順で、重ならない。
    assert.equal(lane.loopM, lane.runs.reduce((sum, [from, to]) => sum + to - from, 0));
    lane.runs.forEach(([from, to], index) => {
      assert.ok(to - from >= archetypes.placement.motion.minRunM, `${lane.id} ${from}`);
      if (index > 0) assert.ok(from > lane.runs[index - 1][1], `${lane.id} ${from}`);
    });
  }
});

test("粗い形の車は、近い形と同じ大きさで、三角形が半分より少ない", () => {
  for (const type of new Set(placement.vehicles.map((vehicle) => vehicle.type))) {
    const [id, variantId] = type.split("/");
    const shape = resolveVariant(ROAD_VEHICLE_ARCHETYPES.find((vehicle) => vehicle.id === id), variantId);
    const near = buildRoadVehicleGeometry(shape);
    const far = buildRoadVehicleGeometry(shape, undefined, "far");
    near.computeBoundingBox();
    far.computeBoundingBox();
    // 輪郭の折れ点は同じ所に置く。輪切りの間の丸みで出る差だけを許す。
    assert.ok(near.boundingBox.min.distanceTo(far.boundingBox.min) < 0.03 && near.boundingBox.max.distanceTo(far.boundingBox.max) < 0.03, `${type} の大きさが違う`);
    assert.ok(far.getAttribute("position").count < near.getAttribute("position").count / 2, `${type} の粗い形が軽くない`);
  }
});

test("道路の車は型（帯のある塗りは型×塗り）ごとの InstancedMesh で置き、運転の時計で動かす", async () => {
  installFakeDom();
  const { createPeriodTrafficLayer, periodTrafficPoseAt } = await loadRuntime("periodTrafficLayer.ts");
  const { worldPoint } = await loadRuntime("routeFrame.ts");
  const { roadHeightOffsetM } = await loadRuntime("crownedRoad1969.ts");
  const root = new THREE.Group();
  const { layer, update } = createPeriodTrafficLayer(root);
  assert.equal(layer.parent, root);
  // 画の車（近い形と、画面で小さいときの粗い形）と、影だけの車（影のカメラだけが見る layer）に分けてある。
  const casters = layer.children.filter((mesh) => mesh.castShadow);
  const meshes = layer.children.filter((mesh) => !mesh.castShadow && !mesh.name.endsWith("-far"));
  const farOf = (mesh) => layer.children.find((candidate) => candidate.name === `${mesh.name}-far`);
  assert.equal(casters.length, meshes.length);
  assert.ok(meshes.every((mesh) => mesh instanceof THREE.InstancedMesh));
  // 1台ずつの mesh にしない。台数は配置の全部。
  assert.ok(meshes.length < placement.vehicles.length / 4, `${meshes.length} 個の mesh`);
  assert.equal(meshes.reduce((sum, mesh) => sum + mesh.instanceMatrix.count, 0), placement.vehicles.length);
  // 配置の車を、mesh と並びの順に対応づける（型ごと・帯のある塗りごとに、配置の順）。
  const byMesh = new Map(meshes.map((mesh) => [mesh, []]));
  const banded = (vehicle) => pickLivery(liveriesFor(vehicle.type), vehicle.paint).bands?.length ? pickLivery(liveriesFor(vehicle.type), vehicle.paint) : null;
  for (const vehicle of placement.vehicles) {
    const band = banded(vehicle);
    const name = `period-traffic-${vehicle.type.replace("/", "-")}${band ? `-${band.id}` : ""}`;
    const mesh = meshes.find((candidate) => candidate.name === name);
    assert.ok(mesh, `${name} が無い`);
    byMesh.get(mesh).push(vehicle);
  }
  // 視点を渡さなければ、見えている車の全部が、配置の順に前から詰まる。塗りも車について動く。
  // 塗り：帯の無い塗りは instanceColor が配置の塗りの色、帯のある塗りは形に焼いて白。
  const colour = new THREE.Color();
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const placeOf = (vehicle, clockS) => {
    const pose = periodTrafficPoseAt(vehicle, clockS);
    if (!pose.visible) return null;
    // 車輪は車道の面に着く（crowned-road.test.mjs が、描いている面との一致を確かめる）。行列は Float32 で持つ。
    const onRoad = worldPoint(pose.distanceM, pose.lateralM);
    onRoad.y += roadHeightOffsetM(pose.distanceM, pose.lateralM);
    return onRoad;
  };
  const assertDrawn = (mesh, vehicles, clockS) => {
    assert.equal(mesh.count, vehicles.length, `${mesh.name} の台数`);
    vehicles.forEach((vehicle, slot) => {
      mesh.getMatrixAt(slot, matrix);
      position.setFromMatrixPosition(matrix);
      assert.ok(position.distanceTo(placeOf(vehicle, clockS)) < 1e-3, `${vehicle.id} が ${clockS} s の位置に無い`);
      if (!mesh.instanceColor) return;
      mesh.getColorAt(slot, colour);
      const livery = pickLivery(liveriesFor(vehicle.type), vehicle.paint);
      const expected = livery.bands?.length ? new THREE.Color(1, 1, 1) : new THREE.Color(livery.body);
      assert.ok(Math.abs(colour.r - expected.r) + Math.abs(colour.g - expected.g) + Math.abs(colour.b - expected.b) < 1e-5, `${vehicle.id} の塗り`);
    });
  };
  for (const clockS of [0, 37.5, 600]) {
    update(clockS);
    for (const [mesh, vehicles] of byMesh) for (const shape of [mesh, farOf(mesh)]) assertDrawn(shape, vehicles.filter((vehicle) => placeOf(vehicle, clockS)), clockS);
  }

  // 視点を渡すと、車が視野に少しでも入れば描き、離れた車は描かない。影は、影の箱が届く所の車だけ。
  const clockS = 600;
  const focus = worldPoint(1700, 0);
  const camera = new THREE.PerspectiveCamera(40, 1.5, 0.3, 4500);
  camera.position.copy(focus).add(new THREE.Vector3(0, 8, 0));
  camera.lookAt(worldPoint(1800, 0));
  camera.updateMatrixWorld();
  update(clockS, { camera, shadowFocus: focus });
  const frustum = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  const forward = new THREE.Vector3(0, 0, -1).transformDirection(camera.matrixWorld);
  for (const [mesh, vehicles] of byMesh) {
    const slots = new Map();
    for (const shape of [mesh, farOf(mesh)]) for (let slot = 0; slot < shape.count; slot += 1) {
      shape.getMatrixAt(slot, matrix);
      position.setFromMatrixPosition(matrix);
      const vehicle = vehicles.find((candidate) => placeOf(candidate, clockS)?.distanceTo(position) < 1e-3);
      assert.ok(vehicle, `${shape.name} の ${slot} 番目が、どの車でもない`);
      assert.ok(!slots.has(vehicle), `${vehicle.id} を近い形と粗い形の両方で描いている`);
      slots.set(vehicle, shape);
    }
    for (const vehicle of vehicles) {
      const place = placeOf(vehicle, clockS);
      if (!place) continue;
      if (frustum.containsPoint(place)) assert.ok(slots.has(vehicle), `${vehicle.id} は視野にいるのに描かれない`);
      if (place.clone().sub(camera.position).dot(forward) < -20) assert.ok(!slots.has(vehicle), `${vehicle.id} は後ろにいるのに描かれる`);
      // 目の前の車は近い形、画面で小さい車は粗い形。
      const distanceM = place.distanceTo(camera.position);
      if (slots.has(vehicle) && distanceM < 60) assert.equal(slots.get(vehicle), mesh);
      if (slots.has(vehicle) && distanceM > 600) assert.equal(slots.get(vehicle), farOf(mesh));
    }
    for (const shape of [mesh, farOf(mesh)]) assertDrawn(shape, vehicles.filter((vehicle) => slots.get(vehicle) === shape), clockS);
  }
  for (const caster of casters) for (let slot = 0; slot < caster.count; slot += 1) {
    caster.getMatrixAt(slot, matrix);
    assert.ok(position.setFromMatrixPosition(matrix).distanceTo(focus) < 150, `${caster.name} は影の届かない所にいる`);
  }
});

test("塗りは型ごとの組から重みの比で引かれ、どの型にも組がある（Review 3）", () => {
  const paint = archetypes.placement.paint;
  assert.equal(paint.status, "author-approved");
  for (const id of paint.sourceIds) assert.ok(id.startsWith("REF-") || archetypes.sources.some((source) => source.id === id), id);
  for (const key of shapes.keys()) assert.ok(liveriesFor(key).length > 0, key);
  for (const [group, liveries] of Object.entries(paint.liveries)) {
    for (const livery of liveries) {
      assert.match(livery.body, /^#[0-9a-f]{6}$/, `${group}/${livery.id}`);
      for (const band of livery.bands ?? []) assert.ok(band.fromM < band.toM, `${group}/${livery.id}`);
    }
    // 0〜999を一通り引くと、重みの比どおりになる。
    const total = liveries.reduce((sum, livery) => sum + livery.weight, 0);
    const counts = new Map();
    for (let value = 0; value < 1000; value += 1) {
      const livery = pickLivery(liveries, value);
      counts.set(livery.id, (counts.get(livery.id) ?? 0) + 1);
    }
    for (const livery of liveries) assert.ok(Math.abs((counts.get(livery.id) ?? 0) - (1000 * livery.weight) / total) <= 1, `${group}/${livery.id}`);
  }
  // 自家用車は白が主にならない（1965〜71年の有彩色の多さ）。
  const cars = paint.liveries.car;
  const whiteShare = cars.find((livery) => livery.id === "white").weight / cars.reduce((sum, livery) => sum + livery.weight, 0);
  assert.ok(whiteShare <= 0.25, `white ${whiteShare}`);
  // タクシーは A・B・C を混ぜる（2026-10-28 作者）。
  assert.deepEqual(liveriesFor("sedan-mid/taxi").map((livery) => livery.id), ["A", "B", "C"]);
  // 配置のどの車にも塗りが付く。
  for (const vehicle of placement.vehicles) assert.ok(pickLivery(liveriesFor(vehicle.type), vehicle.paint));
});

test("帯のある塗りは帯の高さだけ帯の色に焼かれ、前後の面でもにじまない", () => {
  for (const type of ["sedan-mid/taxi", "bus-route"]) {
    for (const livery of liveriesFor(type).filter((entry) => entry.bands?.length)) {
      const geometry = buildRoadVehicleGeometry(shapes.get(type), livery);
      const position = geometry.getAttribute("position");
      const colour = geometry.getAttribute("color");
      const body = new THREE.Color(livery.body);
      const bands = livery.bands.map((band) => ({ ...band, rgb: new THREE.Color(band.colour) }));
      const near = (index, rgb) => Math.abs(colour.getX(index) - rgb.r) + Math.abs(colour.getY(index) - rgb.g) + Math.abs(colour.getZ(index) - rgb.b) < 1e-4;
      const seen = new Map(bands.map((band) => [band.colour, 0]));
      let bodyCount = 0;
      for (let index = 0; index < position.count; index += 1) {
        const y = position.getY(index);
        const band = bands.find((entry) => near(index, entry.rgb));
        if (band) {
          // 帯の色の頂点は帯の高さ（縁の4 mmを含む）の中だけ。
          assert.ok(y > band.fromM - 0.005 && y < band.toM + 0.005, `${type}/${livery.id} ${band.colour} at ${y}`);
          seen.set(band.colour, seen.get(band.colour) + 1);
        } else if (near(index, body)) bodyCount += 1;
      }
      for (const [hex, count] of seen) assert.ok(count > 50, `${type}/${livery.id} ${hex} ${count}`);
      assert.ok(bodyCount > 200, `${type}/${livery.id} body ${bodyCount}`);
    }
  }
});

test("runtime が読む安全地帯の値は、正本の注記から写真の出典と根拠の文だけを除いた物と同じ", async () => {
  // 注記は写真の出典（手元のパス）と読みを持つ。runtime の写しはそれを配信しない。
  const derived = (await import("../../../content/tamaden-1969/data/world/safety-zone-1969.json", { with: { type: "json" } })).default;
  const prose = new Set(["source", "basis", "note", "centredOn", "stripes", "lettering"]);
  const strip = (value) => {
    if (Array.isArray(value)) return value.map(strip);
    if (value && typeof value === "object") {
      return Object.fromEntries(Object.entries(value).filter(([key]) => !prose.has(key) && !key.endsWith("Basis")).map(([key, inner]) => [key, strip(inner)]));
    }
    return value;
  };
  assert.equal(derived.derivedFrom, safetyZones.id);
  for (const key of ["id", "reconstructionLevel", "safetyZone", "furniture", "crosswalk", "safetyZonesByStop"]) {
    assert.deepEqual(derived[key], strip(safetyZones[key]), `${key} が正本と食い違う`);
  }
  assert.equal(derived.sources, undefined);
});
