import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { installFakeDom } from "./fakeDom.mjs";
import { loadRuntime } from "./runtimeModule.mjs";

installFakeDom();
let trainPromise = null;
/** createTrain の編成。重いので1つを使い回す（読むだけ）。 */
const assembledTrain = () => {
  trainPromise ??= loadRuntime("deha200Body.ts").then(({ createTrain }) => createTrain(1));
  return trainPromise;
};


// 内装はcanvasでtextureを焼く。nodeにはcanvasが無いので、描画しない最小の代役を置く。
globalThis.document ??= {
  createElement: () => ({ width: 0, height: 0, getContext: () => ({ fillRect() {}, fillStyle: "" }) }),
};

const interiorModule = await import("../../../content/tamaden-1969/runtime/deha200Interior.ts");
const exteriorModule = await import("../../../content/tamaden-1969/runtime/deha200Exterior.ts");
const gangwayModule = await import("../../../content/tamaden-1969/runtime/deha200Gangway.ts");
const { createBellowsCanvasGeometry, createDeha200Roof, createSecondBodyRoofVents, upperRoofYAtX } = exteriorModule;
const {
  DEHA200_INTERIOR_LAYOUT: layout,
  brakeHandleDegrees,
  createDeha200Interior,
  poseCabControls,
  shellHalfWidthAt,
} = interiorModule;
const PORTAL = interiorModule.gangwayPortalOutline();
const PORTAL_HALF = Math.max(...PORTAL.map((point) => Math.abs(point.x)));
const PORTAL_TOP = Math.max(...PORTAL.map((point) => point.y));
const TIP_Z = -10.5;
const interior = createDeha200Interior({ tipZ: TIP_Z });

const meshesOf = (group) => {
  const meshes = [];
  group.traverse((object) => object.isMesh && meshes.push(object));
  return meshes;
};

const isOverheadBox = (mesh) => mesh.name.startsWith("cab-overhead-");
/** 複製のあとで車体ごとに足す物。 */
const isPerBody = (mesh) => mesh.name === interiorModule.EXIT_SIGN_MESH_NAME || isOverheadBox(mesh);

test("運転台の頭の上の箱は、どちらの車体にも自分の物が1組ずつあり、車内の部品として扱われる", () => {
  const [front, rear] = [interior.front, interior.rear].map((body) => meshesOf(body).filter(isOverheadBox));
  assert.ok(front.length > 0);
  assert.deepEqual(front.map((mesh) => mesh.name), rear.map((mesh) => mesh.name));
  front.forEach((mesh, index) => assert.notEqual(mesh.geometry, rear[index].geometry));
  // 種類が車内の部品と違うと、車内を隠す段（otherTrainLod.ts）で箱だけが残りうる。
  for (const mesh of [...front, ...rear]) assert.equal(mesh.userData.partClass, "vehicle-interior");
});

test("第2車体は第1車体を連接中心で180°回したもので、geometryを共有する（左右反転ではない）", () => {
  // 渡り板は第1車体だけに付く（回した複製に入れると同じ高さの板が2枚重なる）。
  // 「出口」の札は、保存車で見えた戸の上だけに車体ごとに置くので、複製で写さない。
  // 運転台の頭の上の箱は、保存車のA車とB車で幅と窓・差し口の数が違うので、車体ごとに作る（2027-01-02）。
  const front = meshesOf(interior.front).filter((mesh) => mesh.name !== "gangway-plate" && !isPerBody(mesh));
  const rear = meshesOf(interior.rear).filter((mesh) => !isPerBody(mesh));
  assert.equal(front.length, rear.length);
  assert.equal(meshesOf(interior.rear).filter((mesh) => mesh.name === "gangway-plate").length, 0);
  front.forEach((mesh, index) => assert.equal(mesh.geometry, rear[index].geometry));
  assert.equal(interior.rear.rotation.y, Math.PI);
  assert.equal(interior.rear.scale.x, 1, "鏡像（scale -1）で作ってはいけない");
  assert.equal(interior.front.userData.bodyAssembly, "front");
  assert.equal(interior.rear.userData.bodyAssembly, "rear");
});

test("内装は材質ごとに1つへまとめ、影を落とさず受けもしない", () => {
  const meshes = meshesOf(interior.front);
  // 前面窓の車内側の窓枠だけは、ほかの細部と同じ材質のまま別の mesh にしてある（2026-11-12）：運転士の眼からの
  // 視界の検査（cabView.ts）が、部品の種類（front-window-frame）で窓枠と中央の柱の覆いを見分ける。
  const staticMeshes = meshes.filter((mesh) => !mesh.parent.name.startsWith("cab-") && mesh.userData.partClass !== "front-window-frame" && !isOverheadBox(mesh));
  const materials = new Set(staticMeshes.map((mesh) => mesh.material));
  assert.equal(materials.size, staticMeshes.length, "同じ材質の静的meshが2つある");
  // 動く物（主幹制御器・ブレーキ弁の把手、計器の針）は別の mesh。針は全部で1つ（2026-11-08 に1つ増えた）。
  // 前面窓の窓枠で1つ増えた（2026-11-12）。
  // 両開き戸の上の「出口」の札で1つ増えた（2026-12-22）：絵が写真なので、canvas で描く運転台の atlas に入らない。
  // 床の点検蓋の枠の鋼で1つ増えた（2026-12-22）。
  // 運転台の頭の上の箱で2つ増えた（2027-01-02）：車体ごとに違うので、両車体で共有する部品に混ぜない。
  assert.ok(meshes.length <= 30, `1車体の内装が${meshes.length} draw callある`);
  for (const mesh of meshes.filter((m) => m.userData.partClass !== "vehicle-exterior")) {
    assert.equal(mesh.castShadow, false, mesh.name);
    assert.equal(mesh.receiveShadow, false, mesh.name);
  }
});

test("座席は扉の前を通らない（形式図の扉位置）", () => {
  // 第1車体のstation。運転士側: 片開き戸 1.2〜2.26、両開き戸 7.11〜8.53。
  // 客側: 両開き戸 6.04〜7.46。
  const doors = {
    driverSide: [[1.2, 2.26], [7.11, 8.53]],
    passengerSide: [[6.04, 7.46]],
  };
  for (const side of ["driverSide", "passengerSide"]) {
    for (const run of layout.seats[side]) {
      for (const [from, to] of doors[side]) {
        assert.ok(run.to <= from || run.from >= to, `${side} の座席 ${run.from}〜${run.to} が扉 ${from}〜${to} に掛かる`);
      }
    }
  }
});

test("座面の断面は、蹴込みの面より前へ張り出し、いちばん前が depthM（客席の視点と肘掛けが使う値）に一致する", () => {
  const seats = layout.seats;
  const front = Math.max(...seats.cushion.surfacePoints.map(([inward]) => inward));
  assert.equal(front, seats.depthM, "座面のいちばん前と depthM が食い違う");
  assert.ok(front > seats.kick.faceFromLinerM + 0.1, "座面が蹴込みの面より前へ張り出していない");
  // 肘掛けの管は、座面の前の面のすぐ外を回る（管の中心が座面の前から管の径ほど外）。
  const gap = seats.armrest.frontFromLinerM - front;
  assert.ok(gap >= seats.armrest.pipeRadiusM && gap < 0.05, `肘掛けの管の中心が座面の前から ${gap.toFixed(3)} m`);
  // 座席の mesh のいちばん通路の側は、座面のいちばん前（全幅の区間 station 3.5〜5.53 で、内張りから depthM）。
  const moquette = meshesOf(interior.front).find((mesh) => mesh.material.name === "deha200-interior-seat-moquette");
  const position = moquette.geometry.getAttribute("position");
  const station = 4.6;
  let innermost = Infinity;
  for (let index = 0; index < position.count; index += 1) {
    const at = position.getZ(index) - TIP_Z;
    if (at > 3.5 && at < 5.53 && position.getX(index) > 0) innermost = Math.min(innermost, position.getX(index));
  }
  const liner = interiorModule.linerHalfWidthAt(station, interiorModule.INTERIOR_FLOOR_TOP_Y + seats.cushionTopAboveFloorM);
  assert.ok(Math.abs(liner - innermost - seats.depthM) < 0.005, `座面の前は内張りから ${(liner - innermost).toFixed(3)} m`);
});

test("先頭の座席は平面の絞りに沿って先すぼみになる（運転台の対面）", () => {
  const front = layout.seats.passengerSide.find((run) => run.fromEnd === "front");
  assert.ok(front.from < 0.6, "客側の座席は前面の近くから始まる");
  const y = interiorModule.INTERIOR_FLOOR_TOP_Y + layout.seats.cushionTopAboveFloorM;
  const wallAtFront = shellHalfWidthAt(front.from, y);
  const wallAtFull = shellHalfWidthAt(4, y);
  assert.ok(wallAtFull - wallAtFront > 0.1, "先頭で壁が内側へ寄っていない");
  // 座面の前縁が壁と同じだけ寄る：座席meshの最も内側のxが、前ほど車体中心へ近い。
  const moquette = meshesOf(interior.front).find((mesh) => mesh.material.name === "deha200-interior-seat-moquette");
  const position = moquette.geometry.getAttribute("position");
  let innerNear = Infinity;
  let innerFar = Infinity;
  for (let index = 0; index < position.count; index += 1) {
    const x = position.getX(index);
    const station = position.getZ(index) - TIP_Z;
    if (x <= 0) continue;
    if (Math.abs(station - front.from) < 0.01) innerNear = Math.min(innerNear, x);
    if (Math.abs(station - 4.05) < 0.2) innerFar = Math.min(innerFar, x);
  }
  assert.ok(innerFar - innerNear > 0.08, `座面の前縁が絞りに沿っていない（前 ${innerNear.toFixed(3)} / 後 ${innerFar.toFixed(3)}）`);
});

test("運転台の側の内張りのメッシュは、机と箱の端が読む式（linerHalfWidthAt）の面に載る", async () => {
  // 机の板・立ち上がりの板・箱の左の端は linerHalfWidthAt から測る。内張りのメッシュが別の作り方（厚さの当てはめと、
  // 脇窓の枠の座の寄せ）だった時は、机の高さで式とメッシュが 1〜2 cm ちがい、壁と机の取り合いが波打った
  // （2026-12-22 作者「歪んでて全くダメ」）。左右とも、机の面から脇窓の上まで。
  const geometry = await import("../../../content/tamaden-1969/runtime/deha200Geometry.ts");
  const train = await assembledTrain();
  train.updateMatrixWorld(true);
  let liner = null;
  let body = null;
  train.traverse((object) => {
    if (object.name === "vehicle-interior-liner-1") liner = object;
    if (!body && object.name === "deha200-interior-first-body") body = object;
  });
  const toBody = body.matrixWorld.clone().invert().multiply(liner.matrixWorld);
  const position = liner.geometry.getAttribute("position");
  const point = new THREE.Vector3();
  let checked = 0;
  let worst = 0;
  for (let index = 0; index < position.count; index += 1) {
    point.fromBufferAttribute(position, index).applyMatrix4(toBody);
    const station = point.z - TIP_Z;
    if (Math.abs(point.x) < 0.9 || point.y < 1.22 || point.y > 2.3 || station > 1.0 || station < geometry.cabCornerJambStation(point.y) + 0.04) continue;
    checked += 1;
    worst = Math.max(worst, Math.abs(Math.abs(point.x) - interiorModule.linerHalfWidthAt(station, point.y)));
  }
  assert.ok(checked > 0, "運転台の側の内張りの頂点が見つからない");
  assert.ok(worst < 0.001, `内張りのメッシュが式の面から ${(worst * 1000).toFixed(1)} mm 離れている`);
});

test("内装は外板（内張り）の内側に収まる", async () => {
  // 前の端：前面窓の高さでは、窓のガラスの面（形式図）より室内側。窓より下は外板（鼻先の面）より室内側。
  // 前は窓より下を station 0.15 の目安で測っていて、前の壁に当たる台の右の縁を 0.2 で止めさせていた
  // （前の壁は 0.05〜0.09、2026-11-13）。
  const geometry = await import("../../../content/tamaden-1969/runtime/deha200Geometry.ts");
  const frontLimit = (x, y) => (y >= 1.36
    ? geometry.NOSE_LOWER_RADIUS - geometry.frontPaneDepthAt(x, y) - 0.002
    : geometry.bodySurfaceStationAt(Math.min(1, Math.abs(x) / geometry.bodySideXAt(y)), y));
  for (const mesh of meshesOf(interior.front)) {
    if (mesh.userData.partClass === "vehicle-exterior") continue;
    mesh.updateWorldMatrix(true, false);
    const position = mesh.geometry.getAttribute("position");
    const point = new THREE.Vector3();
    for (let index = 0; index < position.count; index += 7) {
      point.fromBufferAttribute(position, index).applyMatrix4(mesh.matrixWorld);
      const station = point.z - TIP_Z;
      // 連接部（妻板の外、連接中心 station 10.5 まで）は内幌と床の半分だけ：内幌の幅の中に収まる。
      if (station > 10.2 + 1e-6) {
        const gangwayHalf = PORTAL_HALF + layout.gangway.innerBellows.foldDepthM + 0.005;
        assert.ok(station <= 10.5 + 1e-6 && Math.abs(point.x) <= gangwayHalf && point.y <= PORTAL_TOP + 0.05, `${mesh.name} が連接部の通路の外 (station ${station.toFixed(3)}, x ${point.x.toFixed(3)}, y ${point.y.toFixed(3)})`);
        continue;
      }
      if (station < frontLimit(point.x, point.y)) assert.fail(`${mesh.name} が車体の長さの外 (station ${station.toFixed(3)}, x ${point.x.toFixed(3)}, y ${point.y.toFixed(3)})`);
      const half = shellHalfWidthAt(station, point.y);
      assert.ok(Math.abs(point.x) <= half + 0.005, `${mesh.name} が外板の外 (x ${point.x.toFixed(3)} > ${half.toFixed(3)} @ station ${station.toFixed(2)}, y ${point.y.toFixed(2)})`);
    }
  }
});

test("ブレーキ弁は上から見て反時計回り：左の手前（8時ごろ）が緩めで、右の真横まで回すほどブレーキ", () => {
  // 両端は保存車で把手を回した動画（2026-12-20）で読んだ：左の端は真横から手前へ 21〜25°、
  // 右の端はほぼ真横（176〜180°）。途中の位置は『三菱電機』1959年2月号 図4.9 の角度で、0° が動画の左の端。
  const steps = layout.cab.brakeValve.commandAtDynamicSteps;
  const valveDegrees = layout.cab.brakeValve.degreesCounterClockwise;
  assert.ok(valveDegrees.cut >= 21 && valveDegrees.cut <= 25, "左の端が動画の読みから外れている");
  assert.ok(valveDegrees.emergency >= 176 && valveDegrees.emergency <= 180, "右の端が動画の読みから外れている");
  for (const [key, from, to] of [["dynamic1", 15, 30], ["dynamic2", 30, 45], ["dynamic3", 45, 60], ["airMax", 79, 81]]) {
    const turned = valveDegrees[key] - valveDegrees.cut;
    assert.ok(turned > from && turned < to, `${key} が図の範囲 ${from}〜${to}° から外れている：${turned}°`);
  }
  // 緩めは切（左の端）1つ。どの指令でも、動画で読んだ両端の外へは回らない。
  assert.equal(brakeHandleDegrees(0, false), valveDegrees.cut);
  assert.ok(brakeHandleDegrees(0, false) < brakeHandleDegrees(steps[0], false));
  for (let command = 0; command <= 1; command += 0.01) {
    const degrees = brakeHandleDegrees(command, false);
    assert.ok(degrees >= valveDegrees.cut && degrees <= valveDegrees.emergency, `指令 ${command.toFixed(2)} で ${degrees}°`);
  }
  assert.ok(brakeHandleDegrees(steps[0], false) < brakeHandleDegrees(steps[1], false) && brakeHandleDegrees(steps[1], false) < brakeHandleDegrees(steps[2], false));
  assert.ok(brakeHandleDegrees(steps[2], false) > brakeHandleDegrees(steps[0], false));
  assert.ok(brakeHandleDegrees(1, false) > brakeHandleDegrees(steps[2], false));
  assert.ok(brakeHandleDegrees(0, true) > brakeHandleDegrees(1, false), "非常は常用より奥");
  const grip = new THREE.Vector3();
  const pivot = new THREE.Vector3();
  const rig = interior.cabControls.front;
  // 第1車体の前は -z、運転士は把手の後ろ（+z）に立つ。
  poseCabControls(interior.cabControls, "front", 2, 0, false);
  interior.front.updateMatrixWorld(true);
  rig.brake.getWorldPosition(pivot);
  rig.brake.children[1].getWorldPosition(grip);
  const arm = layout.cab.brakeValve.armLengthM;
  // 左へ真横を0、手前（+z）へ回る向きを正にした、上から見た握りの向き。
  const bearing = () => THREE.MathUtils.radToDeg(Math.atan2(grip.z - pivot.z, pivot.x - grip.x));
  assert.ok(Math.abs(bearing() - valveDegrees.cut) < 0.5, `切は運転士から見て左の手前（8時ごろ）：${bearing().toFixed(1)}°`);
  // 主幹制御器を入切しても、ブレーキ弁の把手は動かない。
  for (const brake of [0, steps[0], 1]) {
    const turned = [0, 1, 2, 3, 4].map((notch) => {
      poseCabControls(interior.cabControls, "front", notch, brake, false);
      return rig.brake.rotation.y;
    });
    assert.equal(new Set(turned).size, 1, `ブレーキ ${brake} で、ノッチによって把手が動く`);
  }
  poseCabControls(interior.cabControls, "front", 0, 1, false);
  interior.front.updateMatrixWorld(true);
  rig.brake.children[1].getWorldPosition(grip);
  assert.ok(grip.z > pivot.z && grip.x > pivot.x, "常用最大では把手が手前（運転士側）を過ぎて右へ回っている");
  poseCabControls(interior.cabControls, "front", 0, 1, true);
  interior.front.updateMatrixWorld(true);
  rig.brake.children[1].getWorldPosition(grip);
  assert.ok(Math.abs(bearing() - valveDegrees.emergency) < 0.5, `非常は右へほぼ真横：${bearing().toFixed(1)}°`);
  poseCabControls(interior.cabControls, "front", 0, 1, false);
  interior.front.updateMatrixWorld(true);
  rig.brake.children[1].getWorldPosition(grip);
  // 上から見た回転の向き：左(-x)から手前(+z)へは反時計回り（+y軸まわりに正）。
  assert.ok(rig.brake.rotation.y > 0);
});

test("主幹制御器は断が右前、上から見て時計回りに4で真横より運転士側（作者が撮った保存車の写真1）", () => {
  const knob = new THREE.Vector3();
  const pivot = new THREE.Vector3();
  const rig = interior.cabControls.front;
  const master = layout.cab.masterController;
  // 上から見た握り玉の向き（0が前、時計回り）と張り出しが、ノッチ角と作者が撮った保存車の写真1の値に合う。
  for (let notch = 0; notch <= 4; notch += 1) {
    poseCabControls(interior.cabControls, "front", notch, 0, false);
    interior.front.updateMatrixWorld(true);
    rig.master.getWorldPosition(pivot);
    rig.master.getObjectByName("cab-master-knob").getWorldPosition(knob);
    const bearing = THREE.MathUtils.radToDeg(Math.atan2(knob.x - pivot.x, -(knob.z - pivot.z)));
    assert.ok(Math.abs(bearing - master.notchDegreesClockwise[notch]) < 0.5, `ノッチ${notch}の握り玉の向き ${bearing.toFixed(1)}°`);
    assert.ok(Math.abs(Math.hypot(knob.x - pivot.x, knob.z - pivot.z) - master.handleReachM) < 0.002, "握り玉の平面の張り出し");
    assert.ok(Math.abs(knob.y - (master.capTopY + 0.008 + master.handleRiseM)) < 0.002, "握り玉の高さ");
  }
  poseCabControls(interior.cabControls, "front", 0, 0, false);
  interior.front.updateMatrixWorld(true);
  rig.master.getObjectByName("cab-master-knob").getWorldPosition(knob);
  assert.ok(knob.z < pivot.z && knob.x > pivot.x, "断は右前");
});

test("主幹制御器とブレーキ弁の奥の稜線は同じstationに揃い、弁の軸は作者が撮った保存車の写真1の位置にある", () => {
  const { masterController: master, brakeValve: valve } = layout.cab;
  const plan = master.photo1Plan;
  const unit = master.capWidthM / (plan.capRect[1] - plan.capRect[0]);
  const masterPivotStation = master.northStation - plan.capRect[2] * unit;
  const valveNorth = valve.station + valve.photo1Plan.base.north * unit;
  assert.ok(Math.abs(valveNorth - master.northStation) < 0.0005, "奥の稜線が揃っていない");
  // 2つの軸は同じstationではない：弁の台は奥行きが短く、軸は奥の辺から約3.8 cm（1999年の真上の写真、
  // 2026-10-30）。主幹制御器の軸（奥の辺から約5.0 cm、真上の動画 2026-12-22）より奥にある。
  assert.ok(valve.station < masterPivotStation && valve.station - master.northStation > 0.03 && valve.station - master.northStation < 0.045, "弁の軸が奥の辺から写真の距離にない");
  // 蓋の手前は、作者が撮った保存車の写真1を形式図の窓と蓋で合わせたカメラで読んだ station 約0.655（スキャンの0.70から4.5 cm前）。
  assert.ok(Math.abs(master.northStation + (plan.capRect[3] - plan.capRect[2]) * unit - 0.655) < 0.005);
  // 弁の軸のxは、作者が撮った保存車の写真 DSC02342 から解いたカメラと、スキャンの太鼓の左の縁で読んだ、
  // 主幹制御器の軸との間隔 約0.40 m（brakeValve.xNote2026_11_08）。
  assert.ok(Math.abs(valve.x - master.x - 0.398) < 0.02, "主幹制御器とブレーキ弁の間隔が写真と違う");
});

test("使っていない運転台はブレーキ弁の把手を抜いてある", () => {
  poseCabControls(interior.cabControls, "rear", 2, 0.3, false);
  assert.equal(interior.cabControls.rear.brake.visible, true);
  assert.equal(interior.cabControls.front.brake.visible, false);
  // 使っていない運転台の主幹制御器は断。
  assert.ok(Math.abs(interior.cabControls.front.master.rotation.y + THREE.MathUtils.degToRad(layout.cab.masterController.notchDegreesClockwise[0])) < 1e-9);
});

test("第2車体の上屋根に薄型通風器6個（3か所×左右）を1つのgeometryで置く", () => {
  assert.equal(layout.roofVents.offsetsFromCarCenterM.length * 2, 6);
  const vents = createSecondBodyRoofVents();
  const position = vents.getAttribute("position");
  const xs = new Set();
  for (let index = 0; index < position.count; index += 1) xs.add(Math.sign(Math.round(position.getX(index) * 100)));
  assert.ok(xs.has(1) && xs.has(-1), "左右両側にある");
});

test("組んだ編成では、前後の内装の組はそれぞれ自分の車体の group の中にある", async () => {
  // 連接で車体が折れても、内装は自分の車体と一緒に動く。内装の組（createDeha200Interior の
  // front・rear）は、自分がどちらの車体の物かを bodyAssembly に持つ。
  const train = await assembledTrain();
  const assemblies = [];
  train.traverse((object) => {
    if (object instanceof THREE.Mesh || !object.userData.bodyAssembly) return;
    if (object.getObjectsByProperty("isMesh", true).some((mesh) => mesh.userData.partClass === "vehicle-interior")) assemblies.push(object);
  });
  assert.deepEqual(assemblies.map((assembly) => assembly.userData.bodyAssembly).sort(), ["front", "rear"]);
  train.updateMatrixWorld(true);
  for (const assembly of assemblies) {
    let car = assembly.parent;
    while (car && car !== train.userData.frontCar && car !== train.userData.rearCar) car = car.parent;
    // 前位車は −Z の側（D-VEH）。内装の組がある側の車体に入っていること。
    const centreZ = new THREE.Box3().setFromObject(assembly).getCenter(new THREE.Vector3()).z;
    assert.equal(car, centreZ < 0 ? train.userData.frontCar : train.userData.rearCar, `${assembly.name}（z ${centreZ.toFixed(2)}）が自分の車体に無い`);
  }
});

test("連接部：妻板で閉じて通路の開口を開け、床の下は通路の幅いっぱいにふさぐ（作者が撮った保存車の写真6・スキャン）", async () => {
  const meshes = meshesOf(interior.front);
  const byMaterial = (name) => meshes.find((mesh) => mesh.material.name === name);
  const pointsOf = (mesh) => {
    const position = mesh.geometry.getAttribute("position");
    return Array.from({ length: position.count }, (_, index) => new THREE.Vector3().fromBufferAttribute(position, index));
  };
  const { gangway } = layout;
  // 中央の板の脇は開いたすき間なので、その底の暗い板が、通路の幅いっぱい（±halfWidth）で連接中心
  // （station 10.5）まで届く（脇から台車が見えない）。底は床面より下。
  const pitPoints = pointsOf(byMaterial("deha200-interior-dark")).filter((point) => Math.abs(point.z - TIP_Z - 10.5) < 0.002);
  assert.ok(pitPoints.length > 0, "すき間の底が連接中心まで届いていない");
  assert.ok(Math.max(...pitPoints.map((point) => Math.abs(point.x))) >= Math.abs(PORTAL[0].x) - 0.001, "すき間の底が通路の開口の幅いっぱいでない（脇から台車が見える）");
  assert.ok(Math.max(...pitPoints.map((point) => point.y)) < interiorModule.INTERIOR_FLOOR_TOP_Y, "すき間の底が床面より下に無い");
  // 妻：室内側の面（スキャンで天井が段になる station 約10.0）にあり、断面の外側の近くまで張る。
  const wallStation = gangway.endFaceStation;
  const wall = pointsOf(byMaterial("deha200-interior-cab-grey")).filter((point) => Math.abs(point.z - TIP_Z - wallStation) < 0.001);
  assert.ok(wall.length > 20, "妻板が無い");
  const wallTop = Math.max(...wall.map((point) => point.y));
  // 妻の面は室内の天井（内張りの弧）まで届く（スキャン：天井2.76 mから開口の上2.62 mへの段）。
  assert.ok(wallTop >= interiorModule.ceilingLiningY(wallStation, 0) - 0.01, "妻の面が室内の天井まで無い");
  assert.ok(wallTop > PORTAL_TOP + 0.05, "妻の面が通路の開口の上まで無い");
  // 開口の周りの枠は側も上も同じ幅（作者が撮った保存車の写真6、2026-10-28 作者判断）：開口の各点から室内の輪郭までの
  // 距離が portal.frameWidthM。
  const room = interiorModule.gangwayRoomOutline();
  const distanceToRoom = (point) => {
    let best = Infinity;
    for (let index = 0; index < room.length - 1; index += 1) {
      const a = room[index];
      const b = room[index + 1];
      const abx = b.x - a.x;
      const aby = b.y - a.y;
      const t = Math.max(0, Math.min(1, ((point.x - a.x) * abx + (point.y - a.y) * aby) / (abx * abx + aby * aby)));
      best = Math.min(best, Math.hypot(point.x - a.x - abx * t, point.y - a.y - aby * t));
    }
    return best;
  };
  // 開口は床から天井近くまで開いている（床の下を回った輪郭にならない）。
  assert.ok(PORTAL_TOP > 2.3 && PORTAL.filter((point) => point.y > 1.0).length > PORTAL.length / 2, "通路の開口の輪郭が上を回っていない");
  PORTAL.filter((point) => point.y > interiorModule.INTERIOR_FLOOR_TOP_Y + 0.05).forEach((point) => {
    assert.ok(Math.abs(distanceToRoom(point) - gangway.portal.frameWidthM) < 0.01, `枠の幅が一定でない (${point.x.toFixed(2)}, ${point.y.toFixed(2)}): ${distanceToRoom(point).toFixed(3)}`);
  });
  // 通路の開口の中には妻板の点が無い。
  assert.ok(!wall.some((point) => Math.abs(point.x) < Math.abs(PORTAL[0].x) - 0.01 && point.y > interiorModule.INTERIOR_FLOOR_TOP_Y + 0.01 && point.y < PORTAL_TOP - 0.3), "通路の開口が塞がっている");
});

test("屋根：上屋根の布とルーバーと端の箱は両車体にあり、第2車体は回転で作る。露出した抵抗器は無い", async () => {
  const roof = createDeha200Roof({ tipZ: TIP_Z });
  const names = meshesOf(roof.front).map((mesh) => mesh.name).sort();
  assert.deepEqual(names, ["roof-end-box", "roof-louver", "upper-roof"]);
  // 1969年の状態（形式図・Sassy 0117）：ルーバーは連接側の車端の手前で終わり、
  // その先から車端の近くまでを端の箱が受け持つ。保存車のように車端まで続けない。
  assert.ok(layout.roofLouvers.toStation < 10.2 - 0.5, "ルーバーが連接側の車端まで続いている");
  assert.equal(layout.roofEndBox.fromStation, layout.roofLouvers.toStation, "ルーバーと端の箱の間に隙間がある");
  assert.ok(layout.roofEndBox.toStation < 10.2 && layout.roofEndBox.toStation > 10.0);
  assert.equal(roof.rear.rotation.y, Math.PI);
  meshesOf(roof.front).forEach((mesh, index) => assert.equal(mesh.geometry, meshesOf(roof.rear)[index].geometry));
  // 上屋根はルーバーの上端より上にあり、縁はルーバーの外へ張り出す。
  const upper = meshesOf(roof.front).find((mesh) => mesh.name === "upper-roof").geometry;
  upper.computeBoundingBox();
  assert.ok(upper.boundingBox.min.y >= layout.roofLouvers.topY, "上屋根がルーバーへ下りている");
  // ルーバーの面は外（±x）を向く。内向きだと裏面として消えて見えない（2026-10-08に一度起きた）。
  const louver = meshesOf(roof.front).find((mesh) => mesh.name === "roof-louver").geometry;
  const normal = louver.getAttribute("normal");
  const position = louver.getAttribute("position");
  for (let index = 0; index < position.count; index += 1) {
    assert.ok(Math.sign(position.getX(index)) * normal.getX(index) > 0, "ルーバーの面が内向き");
  }
  // 組んだ編成の屋根は、この上屋根・ルーバー・端の箱で、抵抗器は出ていない（二重屋根の中）。
  const train = await assembledTrain();
  const roofNames = [];
  train.traverse((object) => { if (object instanceof THREE.Mesh) roofNames.push(object.name); });
  for (const name of ["upper-roof", "roof-louver", "roof-end-box"]) assert.equal(roofNames.filter((candidate) => candidate === name).length, 2, `${name} が両車体に無い`);
  assert.ok(!roofNames.some((name) => /resistor/i.test(name)), "抵抗器が屋根の上に出ている");
});

test("通風器は上屋根の面に載る（浮かず、埋まらない）", () => {
  const vents = createSecondBodyRoofVents();
  const position = vents.getAttribute("position");
  let lowestGap = Infinity;
  for (let index = 0; index < position.count; index += 1) {
    const gap = position.getY(index) - upperRoofYAtX(position.getX(index));
    lowestGap = Math.min(lowestGap, gap);
  }
  assert.ok(lowestGap > -0.03 && lowestGap < 0.01, `通風器の底と上屋根の差 ${lowestGap.toFixed(3)} m`);
});

test("幌は車体断面の内側に収まる布で、長さの中ほどで内へ垂れ、車輪に当たらない", async () => {
  const geometry = createBellowsCanvasGeometry(0.56);
  const position = geometry.getAttribute("position");
  let maxEnd = 0;
  let maxMiddle = 0;
  for (let index = 0; index < position.count; index += 1) {
    const x = Math.abs(position.getX(index));
    const z = position.getZ(index);
    if (Math.abs(z) > 0.27) maxEnd = Math.max(maxEnd, x);
    if (Math.abs(z) < 0.02) maxMiddle = Math.max(maxMiddle, x);
  }
  assert.ok(maxEnd < 1.15, "幌が車体の幅より外へ出る");
  assert.ok(maxMiddle < maxEnd, "幌が中ほどで垂れていない");
  // 連接台車の車輪（連接中心の真下、レール上0.535 mまで）と当たらない：布の下端は車輪の上（Sassy 0117）。
  const running = await import("../../../content/tamaden-1969/runtime/deha200Running.ts");
  let lowest = Infinity;
  for (let index = 0; index < position.count; index += 1) lowest = Math.min(lowest, position.getY(index));
  assert.ok(lowest > running.WHEEL_CENTER_Y + running.WHEEL_RADIUS, `幌の下端 ${lowest.toFixed(3)} m が車輪の上端より低い`);
});

test("ブレーキ弁の把手は切から非常まで回しても、主幹制御器にもパイプ枠にも当たらない", () => {
  const cab = layout.cab;
  const degrees = cab.brakeValve.degreesCounterClockwise;
  const pivot = { x: cab.brakeValve.x, s: cab.brakeValve.station };
  const arm = cab.brakeValve.armLengthM;
  // 上から見た平面（x, station）。stationは後ろ（運転士側）へ増える。
  const distanceToSegment = (point, a, b) => {
    const abx = b.x - a.x;
    const abs = b.s - a.s;
    const t = Math.max(0, Math.min(1, ((point.x - a.x) * abx + (point.s - a.s) * abs) / (abx * abx + abs * abs)));
    return Math.hypot(point.x - (a.x + abx * t), point.s - (a.s + abs * t));
  };
  const obstacles = [
    // 主幹制御器の蓋（中心から蓋の幅の半分）の上に把手が来ない。
    { name: "主幹制御器", x: cab.masterController.x, s: cab.masterController.northStation + cab.masterController.capWidthM * (109 / 318), radius: cab.masterController.capWidthM / 2 },
    ...cab.partitionFrame.posts.map(([x, station]) => ({ name: `パイプ枠の柱 x=${x}`, x, s: station, radius: cab.partitionFrame.pipe.postDiameterM / 2 })),
  ];
  for (let angle = degrees.cut; angle <= degrees.emergency; angle += 1) {
    const radians = (angle * Math.PI) / 180;
    const tip = { x: pivot.x - Math.cos(radians) * arm, s: pivot.s + Math.sin(radians) * arm };
    for (const obstacle of obstacles) {
      const clearance = distanceToSegment(obstacle, pivot, tip) - obstacle.radius - 0.022;
      assert.ok(clearance > 0, `${angle}°で把手が${obstacle.name}に当たる（隙間 ${(clearance * 1000).toFixed(0)} mm）`);
    }
  }
});

test("パイプ枠は運転士の目の右に横向きに立ち、ブレーキ弁の蓋を貫かない（作者が撮った保存車の写真7）", async () => {
  const cab = layout.cab;
  const { D_VEH_EYE } = await import("../../../content/tamaden-1969/runtime/deha200Geometry.ts");
  const pivot = { x: cab.brakeValve.x, s: cab.brakeValve.station };
  const stations = new Set(cab.partitionFrame.posts.map(([, station]) => station));
  assert.equal(stations.size, 1, "柱は同じstationに並ぶ（車体の横向き）");
  for (const [x, station] of cab.partitionFrame.posts) {
    assert.ok(Math.hypot(x - pivot.x, station - pivot.s) > 0.125 + 0.03, `パイプ枠の柱（x ${x}）がブレーキ弁の蓋を貫く`);
    assert.ok(x > D_VEH_EYE.x, "パイプ枠は運転士の目より右");
  }
  // 2026-10-09再指摘：パイプ枠は運転士より後ろにあり、運転中の前方視界に入らない。
  for (const [, station] of cab.partitionFrame.posts) {
    assert.ok(-10.5 + station > D_VEH_EYE.z + 0.05, `パイプ枠（station ${station}）が運転士の目（z ${D_VEH_EYE.z}）より前にある`);
  }
  // 計器盤は主幹制御器・ブレーキ弁の台から独立している（台の奥の端との間に隙間）。
  assert.ok(cab.masterController.northStation > cab.instrumentPanel.footStation, "主幹制御器の台が計器盤につながっている");
  assert.ok(cab.masterController.northStation > cab.instrumentPanel.footStation, "ブレーキ弁の台が計器盤につながっている（奥の稜線は主幹制御器と同じ）");
});


test("扉の上には握り棒が無い（作者が撮った保存車の写真 DSC02346）", () => {
  // 握り棒（layout.grabRail の位置と半径）の面の点の station が、どの戸口の中にも無い。
  const stainless = meshesOf(interior.front).find((mesh) => mesh.material.name === "deha200-interior-stainless").geometry;
  const position = stainless.getAttribute("position");
  const doors = interiorModule.doorwayStationRanges();
  const over = [];
  let railPoints = 0;
  for (let index = 0; index < position.count; index += 1) {
    const x = position.getX(index);
    if (Math.hypot(Math.abs(x) - layout.grabRail.railCenterFromCenterlineM, position.getY(index) - layout.grabRail.railHeightAboveRailM) > layout.grabRail.railRadiusM + 0.004) continue;
    railPoints += 1;
    const station = position.getZ(index) - TIP_Z;
    const side = Math.sign(x);
    const door = doors.find((range) => range.side === side && station > range.from + 0.01 && station < range.to - 0.01);
    if (door) over.push(`${side > 0 ? "客側" : "運転士側"} station ${station.toFixed(2)}（戸口 ${door.from.toFixed(2)}〜${door.to.toFixed(2)}）`);
  }
  assert.ok(railPoints > 0, "握り棒が見つからない");
  assert.deepEqual(over.slice(0, 3), []);
});

test("「出口」の札は両開き戸の上の壁に付き、矢印の指す向きは保存車の札のとおり（作者が撮った保存車の写真 DSC02346 ほか）", () => {
  const { exitSignPlacements, doorwayStationRanges, linerHalfWidthAt, EXIT_SIGN_MESH_NAME } = interiorModule;
  const signs = layout.exitSigns;
  const doubleDoors = doorwayStationRanges().filter((range) => range.to - range.from > 1.2);
  for (const [body, group] of [["front", interior.front], ["rear", interior.rear]]) {
    const placements = exitSignPlacements(body);
    const mesh = meshesOf(group).find((candidate) => candidate.name === EXIT_SIGN_MESH_NAME);
    assert.equal(Boolean(mesh), placements.length > 0, `${body}：札の mesh の有無が置き場所の表と合わない`);
    for (const sign of placements) {
      const door = doubleDoors.find((range) => range.side === sign.side);
      // 札の幅いっぱいが戸口の上にある（戸袋や窓の上へはみ出さない）。
      assert.ok(sign.station - signs.widthM / 2 > door.from && sign.station + signs.widthM / 2 < door.to, `${body} side ${sign.side}：札が戸口の上に無い`);
      // 下の辺は灰の壁とクリームの境より上。
      assert.ok(sign.centerY - signs.heightM / 2 >= layout.colors.lowerWallTopY);
    }
    if (!mesh) continue;
    // 板は壁の面（内張り）より外へ出ず、室内へ浮きすぎない（上を倒しても 5 cm 以内）。
    const position = mesh.geometry.getAttribute("position");
    for (let index = 0; index < position.count; index += 1) {
      const station = position.getZ(index) - TIP_Z;
      const y = position.getY(index);
      const wall = linerHalfWidthAt(station, y);
      const x = Math.abs(position.getX(index));
      assert.ok(x <= wall + 1e-6, `${body}：札が内張りの外へ出る（${x.toFixed(4)} > ${wall.toFixed(4)}）`);
      assert.ok(x >= wall - 0.05, `${body}：札が壁から ${(wall - x).toFixed(3)} m 浮く`);
    }
  }
  // 第1車体（保存車の B車体）は両側とも自分の運転台を指す：客側の壁を見ると運転台は左、運転士の側では右。
  const front = exitSignPlacements("front");
  assert.equal(front.find((sign) => sign.side === 1).arrowLeft, true);
  assert.equal(front.find((sign) => sign.side === -1).arrowLeft, false);
  // 第2車体（A車体）の運転士の側の札は連接の側を指す（その壁を見て左）。
  assert.equal(exitSignPlacements("rear").find((sign) => sign.side === -1).arrowLeft, true);
});

test("網棚は rackTo の区画で座席の端より手前に終わり、扉の上には無い（保存車の写真）", () => {
  const net = meshesOf(interior.front).find((mesh) => mesh.material.name === "deha200-interior-rack-net").geometry;
  const position = net.getAttribute("position");
  const doors = interiorModule.doorwayStationRanges();
  const runs = [...layout.seats.passengerSide.map((run) => ({ ...run, side: 1 })), ...layout.seats.driverSide.map((run) => ({ ...run, side: -1 }))];
  const wrong = [];
  for (let index = 0; index < position.count; index += 1) {
    const side = Math.sign(position.getX(index));
    const station = position.getZ(index) - TIP_Z;
    if (doors.some((range) => range.side === side && station > range.from && station < range.to)) wrong.push(`扉の上 ${station.toFixed(2)}`);
    const run = runs.find((r) => r.side === side && r.rackTo !== undefined && station > r.from && station < r.to + 0.3);
    if (run && station > run.rackTo + 0.01) wrong.push(`rackTo ${run.rackTo} より先 ${station.toFixed(2)}`);
  }
  assert.deepEqual(wrong.slice(0, 3), []);
  const cut = layout.seats.passengerSide.find((run) => run.rackTo !== undefined);
  let reaches = false;
  for (let index = 0; index < position.count; index += 1) {
    if (position.getX(index) > 0 && Math.abs(position.getZ(index) - TIP_Z - cut.rackTo) < 0.05) reaches = true;
  }
  assert.ok(reaches, `網棚が rackTo ${cut.rackTo} まで届かない`);
});

test("連接部の床の中央の板は、どちらの車体にも付かず、車体が折れても車体の端の物に当たらない（2026-12-20 のスキャン）", async () => {
  const { floorPlate } = layout.gangway;
  const deck = meshesOf(interior.articulationFloor).find((mesh) => mesh.material.name === "deha200-interior-floor");
  const position = deck.geometry.getAttribute("position");
  const points = Array.from({ length: position.count }, (_, index) => new THREE.Vector3().fromBufferAttribute(position, index));
  // 板は連接中心（原点）に置いた1枚で、車体の床より高く、脇は通路の開口より手前で終わる（内幌の裾につながらない）。
  assert.ok(points.every((point) => point.y > interiorModule.INTERIOR_FLOOR_TOP_Y + 0.005), "中央の板が車体の床より高くない");
  const halfWidth = Math.max(...points.map((point) => Math.abs(point.x)));
  assert.ok(halfWidth < Math.abs(PORTAL[0].x) - 0.1, "中央の板の脇が内幌の裾まで届いている（浮いていない）");
  // 前後・左右に対称（回る板なので、どちらの車体の側も同じ形）。
  const box = new THREE.Box3().setFromPoints(points);
  assert.ok(Math.abs(box.min.x + box.max.x) < 1e-6 && Math.abs(box.min.z + box.max.z) < 1e-6, "中央の板が連接中心に対して対称でない");
  // 車体が折れると、板は車体に対して折れ角の半分だけ回る。車体どうしが 12°（半径 約 30 m の曲線にあたる）
  // 折れたとき、板の輪郭は四隅の覆いに入らず、帯（車体の床の端から bandWidthSideM）の上から外れない。
  const cover = floorPlate.cornerCover;
  const half = (floorPlate.toStation - floorPlate.fromStation) / 2;
  const outline = gangwayModule.gangwayCenterPlateOutline();
  for (const degrees of [-6, 6]) {
    const angle = (degrees * Math.PI) / 180;
    for (let index = 0; index < outline.length; index += 1) {
      const a = outline[index];
      const b = outline[(index + 1) % outline.length];
      for (let step = 0; step <= 20; step += 1) {
        const x0 = a.x + ((b.x - a.x) * step) / 20;
        const z0 = a.y + ((b.y - a.y) * step) / 20;
        const x = Math.abs(x0 * Math.cos(angle) - z0 * Math.sin(angle));
        const z = Math.abs(x0 * Math.sin(angle) + z0 * Math.cos(angle));
        assert.ok(!(x > cover.innerXM && x < cover.outerXM && z > cover.fromCenterM && z < cover.toCenterM), `${degrees}° で板の縁が隅の覆いに当たる（x ${x.toFixed(3)}、z ${z.toFixed(3)}）`);
        assert.ok(z < half, `${degrees}° で板の縁が車体の床の上まで出る`);
      }
    }
  }
  // 組んだ編成では、板は連接の中心の組（一軸台車）に入り、どちらの車体の group にも入らない。
  const train = await assembledTrain();
  const plate = train.getObjectByName("deha200-articulation-floor-plate");
  assert.ok(plate, "組んだ編成に中央の板が無い");
  let parent = plate.parent;
  while (parent && parent !== train.userData.centerBogie && parent !== train.userData.frontCar && parent !== train.userData.rearCar) parent = parent.parent;
  assert.equal(parent, train.userData.centerBogie, "中央の板が連接の中心の組に無い");
});

test("座席の端に袖仕切りの板は無く、肘掛けは付け根より上へ上がらない（作者が撮った保存車の写真2・3）", () => {
  const meshes = meshesOf(interior.front);
  assert.ok(!meshes.some((mesh) => mesh.material.name === "deha200-interior-lower-wall"), "座席の端の板が残っている");
  const rootY = interiorModule.INTERIOR_FLOOR_TOP_Y + layout.seats.armrest.rootAboveFloorM;
  const stainless = meshes.find((mesh) => mesh.material.name === "deha200-interior-stainless").geometry;
  const position = stainless.getAttribute("position");
  // 肘掛けは、座席の所で床から0.4〜0.75 mの高さ帯にある唯一のステンレス。その帯の最高点が付け根の高さを超えない。
  // 妻の枠より先（station が endFaceStation 以上）には、枠の握り棒と車端の握り棒（gangway.endPole）があり、
  // 肘掛けではないので見ない。
  const { endFaceStation, endPole } = layout.gangway;
  let highest = 0;
  let lowest = Infinity;
  let poleLowest = Infinity;
  for (let index = 0; index < position.count; index += 1) {
    const y = position.getY(index);
    const station = position.getZ(index) - TIP_Z;
    if (station >= endFaceStation - 0.03) {
      if (Math.abs(station - endFaceStation - endPole.pastEndFaceM) < 0.03) poleLowest = Math.min(poleLowest, y);
      continue;
    }
    if (y > interiorModule.INTERIOR_FLOOR_TOP_Y + 0.4 && y < interiorModule.INTERIOR_FLOOR_TOP_Y + 0.75) highest = Math.max(highest, y);
    // 扉の脇の握り棒と箱は床に立つ。座席の区画の中（扉から離れた所）の最低点は肘掛け。
    if (layout.seats.passengerSide.concat(layout.seats.driverSide).some((run) => station > run.from + 0.005 && station < run.to - 0.005) && y < interiorModule.INTERIOR_FLOOR_TOP_Y + 0.75) lowest = Math.min(lowest, y);
  }
  assert.ok(highest <= rootY + 0.02, `肘掛けが付け根（${rootY.toFixed(2)} m）より上の ${highest.toFixed(3)} m まで上がる`);
  // 類型を混ぜない：座席の肘掛けは床まで下りず、車端の握り棒は床に立つ。
  // 折り返しは座面の下の縁（蹴込みの上）より下へ行かない。
  assert.ok(lowest > interiorModule.INTERIOR_FLOOR_TOP_Y + layout.seats.cushionBottomAboveFloorM, `座席の肘掛けが床の近く（床から ${(lowest - interiorModule.INTERIOR_FLOOR_TOP_Y).toFixed(3)} m）まで下りている`);
  assert.ok(poleLowest < interiorModule.INTERIOR_FLOOR_TOP_Y + 0.02, "車端の握り棒が床に立っていない");
});

test("前面の塗り分け：外板の三角形は、ローブの中がクリーム、外が緑で、1つの三角形の中で色が変わらない", async () => {
  const geometry = await import("../../../content/tamaden-1969/runtime/deha200Geometry.ts");
  // 中央の低い位置は緑（U字の底）、左右のローブの中はクリーム。
  assert.equal(geometry.nosePaintRegionAt(0, 1.0), "green");
  assert.equal(geometry.nosePaintRegionAt(0.5, 1.0), "cream");
  // 塗りのテクスチャは高さだけの縞。前頭部で高さから v を取ると、ローブの間も塗りつぶされてU字が消える
  // （2026-10-09 に発見）。外板の網目をローブの輪郭で分け、三角形ごとにクリームか緑かの行を指す
  // （2026-12-19。前は、緑の地の上に 6 mm 浮かせた膜でクリームを重ねていた）。平坦な所は高さで塗り分ける。
  const { bodyPaintTextureV, bodyPaintColorAt, bodyPaintHeightAtTextureV, FRONT_LOWER_GREEN_Y, PLAN_TAPER_END_STATION, NOSE_LOWER_RADIUS } = geometry;
  const { createEggBodyGeometry } = await loadRuntime("deha200Body.ts");
  const { CAR_BODY_LENGTH } = await loadRuntime("deha200SideLayout.ts");
  const shell = createEggBodyGeometry(CAR_BODY_LENGTH, 0);
  const position = shell.getAttribute("position");
  const uv = shell.getAttribute("uv");
  const index = shell.index;
  const tipZ = -(CAR_BODY_LENGTH / 2 + NOSE_LOWER_RADIUS);
  // その v の行の色がクリームか（緑とクリームの中ほどより明るいか）。
  const isCreamRow = (v) => bodyPaintColorAt(bodyPaintHeightAtTextureV(v))[0] > (bodyPaintColorAt(1.0)[0] + bodyPaintColorAt(FRONT_LOWER_GREEN_Y - 0.05)[0]) / 2;
  const lobeTop = 1.31;
  let cream = 0;
  let green = 0;
  for (let t = 0; t < index.count; t += 3) {
    const corners = [index.getX(t), index.getX(t + 1), index.getX(t + 2)];
    const z = corners.reduce((sum, c) => sum + position.getZ(c), 0) / 3;
    if (z > tipZ + PLAN_TAPER_END_STATION - 1e-6) continue;
    const rows = corners.map((c) => uv.getY(c));
    assert.ok(Math.max(...rows) - Math.min(...rows) < 1e-9, "前頭部の三角形の中で、塗りの行が変わる（縁に細い色の線が出る）");
    const x = Math.abs(corners.reduce((sum, c) => sum + position.getX(c), 0) / 3);
    const y = corners.reduce((sum, c) => sum + position.getY(c), 0) / 3;
    // 輪郭の定義（nosePaintRegionAt）は、側面の端をまっすぐな弦で閉じる。車体の側面は弦より外へ膨らむので、
    // 腰の高さで側面に近い所は、定義の外でもクリーム。
    const onSide = y > FRONT_LOWER_GREEN_Y && y < lobeTop && x > 0.85;
    const want = onSide || geometry.nosePaintRegionAt(x, y) === "cream";
    // 輪郭から 2.5 mm より近い重心は、輪郭の間引き（0.5 mm）と重心の置き方で内外が入れ替わるので見ない。
    const near = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]
      .some(([dx, dy]) => (geometry.nosePaintRegionAt(x + dx * 0.0025, y + dy * 0.0025) === "cream") !== (geometry.nosePaintRegionAt(x, y) === "cream"));
    if (near && !onSide) continue;
    assert.equal(isCreamRow(rows[0]), want, `前頭部の (${x.toFixed(3)}, ${y.toFixed(3)}) の三角形が${want ? "クリーム" : "緑"}でない`);
    if (want) cream += 1;
    else green += 1;
  }
  assert.ok(cream > 1000 && green > 1000, `前頭部の三角形を数えていない（クリーム ${cream}、緑 ${green}）`);
  // 平坦な所は高さで塗り分ける（腰の高さはクリームの行）。
  let flatCreamBand = 0;
  for (let vertex = 0; vertex < position.count; vertex += 1) {
    if (position.getZ(vertex) > tipZ + PLAN_TAPER_END_STATION + 0.05 && Math.abs(position.getY(vertex) - 1.0) < 0.05
      && Math.abs(uv.getY(vertex) - bodyPaintTextureV(1.0)) < 0.01) flatCreamBand += 1;
  }
  assert.ok(flatCreamBand > 0, "平坦な所が高さで塗り分けられていない");
});

test("前面の塗り分け：外板は1枚の面のままで、クリームの縁に隙間も重なりも無い", async () => {
  // クリームと緑は、同じ位置の頂点を別に持つ（uv だけ違う）。位置で数えて、辺はちょうど2つの三角形に
  // 使われる（開口の縁と車端だけが1つ）。3つ以上に使われる辺（重なった面）があってはならない。
  const { createEggBodyGeometry } = await loadRuntime("deha200Body.ts");
  const { CAR_BODY_LENGTH } = await loadRuntime("deha200SideLayout.ts");
  const shell = createEggBodyGeometry(CAR_BODY_LENGTH, 0);
  const position = shell.getAttribute("position");
  const index = shell.index;
  const key = (i) => `${position.getX(i).toFixed(6)}:${position.getY(i).toFixed(6)}:${position.getZ(i).toFixed(6)}`;
  const uses = new Map();
  for (let t = 0; t < index.count; t += 3) {
    const [a, b, c] = [index.getX(t), index.getX(t + 1), index.getX(t + 2)];
    for (const [p, q] of [[a, b], [b, c], [c, a]]) {
      const edge = [key(p), key(q)].sort().join("|");
      uses.set(edge, (uses.get(edge) ?? 0) + 1);
    }
  }
  const overlapped = [...uses.values()].filter((count) => count > 2).length;
  assert.equal(overlapped, 0, `${overlapped} 本の辺が3つ以上の三角形に使われている`);
  // 腰の高さ（クリームの中）で、前面の中ほどを横切る線の上に、開いた辺（隙間）が無い。
  // 開いた辺は開口の縁だけ：前面窓・運転台脇窓は腰より上、片開き戸は側面。
  const open = [...uses.entries()].filter(([, count]) => count === 1).map(([edge]) => edge.split("|").map((p) => p.split(":").map(Number)));
  const onFrontWaist = open.filter(([p, q]) => [p, q].every(([x, y, z]) => Math.abs(x) < 0.7 && y > 0.75 && y < 1.3 && z < -(CAR_BODY_LENGTH / 2)));
  assert.equal(onFrontWaist.length, 0, `前面の腰に、開いた辺が ${onFrontWaist.length} 本ある`);
});

test("額の屋根の色：外板の同じ面の三角形で、正面図の一点鎖線より上・ルーバーの前端より前だけ", async () => {
  // 外板の三角形の列の最後が額の屋根の色（描くときは屋根の材質の mesh になる）。重心で見て、屋根の色の
  // 三角形は範囲の中、車体の塗りの三角形は範囲の外にある。縁の三角形は、縁から 3 mm までは問わない。
  const { createEggBodyGeometry } = await loadRuntime("deha200Body.ts");
  const { CAR_BODY_LENGTH } = await loadRuntime("deha200SideLayout.ts");
  const { foreheadRoofCapBoundaryY } = await loadRuntime("deha200FrontFittings.ts");
  const { FRONT_FITTINGS, NOSE_LOWER_RADIUS } = await loadRuntime("deha200Geometry.ts");
  const shell = createEggBodyGeometry(CAR_BODY_LENGTH, 0);
  const position = shell.getAttribute("position");
  const index = shell.index;
  const cap = shell.userData.foreheadRoofCapRange;
  const tipZ = -(CAR_BODY_LENGTH / 2 + NOSE_LOWER_RADIUS);
  const rear = FRONT_FITTINGS.foreheadRoofCap.rearStationFromTip;
  assert.ok(cap.count > 0, "屋根の色の三角形が無い");
  let strayRoof = 0;
  let strayPaint = 0;
  for (let t = 0; t < index.count; t += 3) {
    const corners = [0, 1, 2].map((k) => index.getX(t + k));
    const mean = (axis) => corners.reduce((sum, vertex) => sum + position[axis](vertex) / 3, 0);
    const [x, y, station] = [mean("getX"), mean("getY"), mean("getZ") - tipZ];
    const above = y - foreheadRoofCapBoundaryY(x);
    if (t >= cap.start) {
      if (above < -0.003 || station > rear + 0.01) strayRoof += 1;
    } else if (above > 0.003 && station < rear - 0.01) strayPaint += 1;
  }
  assert.equal(strayRoof, 0, `屋根の色の三角形が ${strayRoof} 枚、範囲の外にある`);
  assert.equal(strayPaint, 0, `車体の塗りの三角形が ${strayPaint} 枚、屋根の色の範囲に残っている`);
  // 額に、開いた辺（隙間）も、3つ以上の三角形が使う辺（重なった面）も無い。
  const key = (i) => `${position.getX(i).toFixed(6)}:${position.getY(i).toFixed(6)}:${position.getZ(i).toFixed(6)}`;
  const uses = new Map();
  for (let t = 0; t < index.count; t += 3) {
    const [a, b, c] = [index.getX(t), index.getX(t + 1), index.getX(t + 2)];
    for (const [p, q] of [[a, b], [b, c], [c, a]]) {
      const edge = [key(p), key(q)].sort().join("|");
      uses.set(edge, (uses.get(edge) ?? 0) + 1);
    }
  }
  const broken = [...uses.entries()].filter(([, count]) => count !== 2)
    .map(([edge]) => edge.split("|").map((p) => p.split(":").map(Number)))
    .filter(([p, q]) => [p, q].every(([, y, z]) => y > 2.55 && z - tipZ < 2));
  assert.equal(broken.length, 0, `額に、2つの三角形で使われていない辺が ${broken.length} 本ある`);
});

test("主幹制御器の把手（全ノッチ）とブレーキ弁の把手（切〜非常の全角度）は当たらない", () => {
  const cab = layout.cab;
  const knob = new THREE.Vector3();
  const rig = interior.cabControls.front;
  const brakeDegrees = cab.brakeValve.degreesCounterClockwise;
  const handleSegment = () => {
    rig.brake.updateMatrixWorld(true);
    const a = new THREE.Vector3(0, 0, 0).applyMatrix4(rig.brake.matrixWorld);
    const b = new THREE.Vector3(-cab.brakeValve.armLengthM, 0, 0).applyMatrix4(rig.brake.matrixWorld);
    return new THREE.Line3(a, b);
  };
  for (let notch = 0; notch <= 4; notch += 1) {
    for (let command = 0; command <= 1.0001; command += 0.02) {
      poseCabControls(interior.cabControls, "front", notch, command, false);
      interior.front.updateMatrixWorld(true);
      const segment = handleSegment();
      // 主幹制御器の把手の形そのもの（腕と握り玉の頂点）と、ブレーキ弁の把手の線との3Dの
      // 距離。2026-10-24に台を写真の高さへ下げてから、2つの把手は平面では重なるが高さが
      // 違う（ブレーキ弁の把手1.38、握り玉の中心1.44）ので、平面ではなく3Dで見る。
      // ブレーキ弁の握りの半径（約0.019 m）より離れていれば当たらない。
      let nearest = Infinity;
      rig.master.traverse((child) => {
        if (!child.isMesh) return;
        child.updateWorldMatrix(true, false);
        const position = child.geometry.getAttribute("position");
        for (let index = 0; index < position.count; index += 3) {
          knob.fromBufferAttribute(position, index).applyMatrix4(child.matrixWorld);
          nearest = Math.min(nearest, segment.closestPointToPoint(knob, true, new THREE.Vector3()).distanceTo(knob));
        }
      });
      assert.ok(nearest > 0.021, `ノッチ${notch}・ブレーキ指令${command.toFixed(2)}で把手が当たる（${(nearest * 1000).toFixed(0)} mm）`);
    }
  }
  assert.ok(brakeDegrees.emergency > brakeDegrees.airMax);
});

test("内張りの灰は窓の枠の上の縁まで、その上の窓上の壁と天井がクリーム（作者が撮った保存車の写真3・6）", async () => {
  const geometry = await import("../../../content/tamaden-1969/runtime/deha200Geometry.ts");
  const windowHead = geometry.SIDE_WINDOW_CENTER_Y + geometry.SIDE_WINDOW_CLEAR_HEIGHT / 2;
  const boundary = layout.colors.lowerWallTopY;
  // 窓の段（柱と窓の枠）は灰：境目は窓の開口の上端より上、車内側の窓枠の幅（約4 cm）ぶんまで。
  assert.ok(boundary > windowHead && boundary - windowHead <= 0.05, `境目 ${boundary} m、窓の上端 ${windowHead} m`);
  // 窓の上の壁はクリーム：境目は天井の弧の下端より下。
  assert.ok(boundary < layout.ceilingLining.coveBottomY, `境目 ${boundary} m、天井の弧の下端 ${layout.ceilingLining.coveBottomY} m`);
});

test("戸の脇の握り棒は低い箱の上に立ち、箱は戸口にかからない（2026-11-07 のスキャン）", () => {
  const frame = layout.cab.partitionFrame;
  const box = frame.doorSideBox;
  const [poleX, poleStation] = frame.doorPole;
  assert.ok(poleStation > box.fromStation && poleStation < box.toStation, "握り棒が箱の厚みの中に立っていない");
  assert.ok(poleX < box.innerX - 0.02, "握り棒が箱の車内側の面より内に出ている");
  const frontDoor = interiorModule.doorwayStationRanges().find((range) => range.side === -1 && range.from < 3);
  assert.ok(box.toStation <= frontDoor.from, "箱が片開き戸の戸口にかかる");
  // 握り棒の部品は箱の上の面より下に無い（床まで降りない）。
  const partition = meshesOf(interior.front).filter((mesh) => mesh.name.startsWith("cab-partition") && mesh.material.name === "deha200-cab-partition-frame");
  for (const mesh of partition) {
    const position = mesh.geometry.getAttribute("position");
    for (let i = 0; i < position.count; i += 1) {
      if (Math.abs(position.getX(i) - poleX) < 0.03 && Math.abs(position.getZ(i) - (TIP_Z + poleStation)) < 0.03) {
        assert.ok(position.getY(i) > box.topY - 0.001, "握り棒が箱の上の面より下へ続いている");
      }
    }
  }
});

test("窓の上の桟は灰とクリームの境のすぐ下を通り、運転士の眼から前面窓への視界より後ろで始まる", async () => {
  const rail = layout.cab.windowHeadRail;
  assert.ok(Math.abs(rail.bottomY + rail.heightM - layout.colors.lowerWallTopY) < 0.005, "桟の上の縁が灰とクリームの境に合っていない");
  const { frontWindowGlassCorners3D, NOSE_LOWER_RADIUS } = await import("../../../content/tamaden-1969/runtime/deha200Geometry.ts");
  const outerTopStation = Math.max(...frontWindowGlassCorners3D(-1).map((corner) => NOSE_LOWER_RADIUS - corner.z));
  assert.ok(rail.fromStation > outerTopStation, "桟が前面窓のガラスの外の隅より前から始まる");
  assert.ok(rail.passengerSideToStation <= 1.2 + 1e-9, "右の桟が網棚の壁ぎわの桟に重なる");
});

test("運転台の天井：運転士の側は仕切の枠より上の平らな面で、内張りの灰の列は運転士の側だけ（2026-11-07 のスキャン）", () => {
  const { ceiling, partitionFrame } = layout.cab;
  // 平らな天井は、仕切の上の見切りの高さの中で終わる（見切りの下の面より下がらず、上の面より上がらない。
  // 保存車の写真7 の光線とスキャンで、見切りは 2.52〜2.57 m、平らな天井は 2.53 m）。
  assert.ok(ceiling.flatY >= partitionFrame.topBarY, "平らな天井が仕切の上の見切りの下の面より低い");
  assert.ok(ceiling.flatY <= partitionFrame.topBarY + partitionFrame.trim.heightM, "平らな天井が仕切の上の見切りより上にある");
  assert.ok(ceiling.flatY < interiorModule.ceilingLiningY(1.2, 0), "平らな天井が客室の天井の弧より高い");
  assert.ok(ceiling.valanceBottomY < ceiling.flatY);
  const { isCabDriverSideLiner } = interiorModule;
  assert.equal(isCabDriverSideLiner(0.7, 0.9), true, "運転士の側の壁が灰の列に入っていない");
  assert.equal(isCabDriverSideLiner(0.7, -0.9), false, "運転台の右の壁が灰の列に入っている");
  assert.equal(isCabDriverSideLiner(2.0, 0.9), false, "客室の壁が灰の列に入っている");
  // 平らな天井の面は左半分の、前面窓の上から仕切の上の板までにある。
  const grey = meshesOf(interior.front).find((mesh) => mesh.material.name === "deha200-interior-cab-grey");
  const position = grey.geometry.getAttribute("position");
  let flat = 0;
  for (let i = 0; i < position.count; i += 1) {
    if (Math.abs(position.getY(i) - ceiling.flatY) > 1e-6) continue;
    flat += 1;
    const station = position.getZ(i) - TIP_Z;
    assert.ok(position.getX(i) <= 1e-6, "平らな天井が右半分へ出ている");
    assert.ok(station > 0.45 && station <= ceiling.toStation + 1e-6, `平らな天井が station ${station.toFixed(2)} にある`);
  }
  assert.ok(flat > 0, "平らな天井の面が無い");
});

test("床の点検蓋：台車の上の4枚は1点について点対称で、主電動機の軸の真上にあり、座席の蹴込みの前の床に収まる", async () => {
  const hatches = await import("../../../content/tamaden-1969/runtime/deha200FloorHatches.ts");
  const { END_BOGIE_CENTER_STATION } = await import("../../../content/tamaden-1969/runtime/deha200Geometry.ts");
  const { readFile } = await import("node:fs/promises");
  const read = async (path) => JSON.parse(await readFile(new URL(`../../../content/tamaden-1969/${path}`, import.meta.url), "utf8"));
  const dimensions = (await read("data/vehicles/deha200.geometry.json")).dimensions;
  const seats = (await read("reference/annotations/REF-VEH-DEHA200-INTERIOR-LAYOUT.json")).seats;
  const outlines = hatches.floorHatchOutlines();
  assert.equal(outlines.length, 4);
  // 点対称：どの蓋も、4枚の中心（車体の中心線の上）について回した先に、同じ形の蓋がある。
  const key = (points) => points.map(([s, x]) => `${s.toFixed(4)},${x.toFixed(4)}`).sort().join(" ");
  const keys = new Set(outlines.map(({ outline }) => key(outline)));
  outlines.forEach(({ outline }) => {
    const turned = outline.map(([s, x]) => [2 * hatches.FLOOR_HATCHES.centreStation - s, -x]);
    assert.ok(keys.has(key(turned)), "回した先に同じ蓋が無い");
  });
  // 主電動機の軸（台車の中心から、軸距の半分 − 車軸から主電動機の軸まで）は、その列の主電動機の蓋の長手の内。
  const motorOffset = (dimensions.endBogieWheelbase.value / 2 - dimensions.endBogieMotorAxisFromAxle.value) / 1000;
  outlines.filter(({ kind }) => kind === "motor").forEach(({ end, outline }) => {
    const stations = outline.map(([s]) => s);
    const axis = END_BOGIE_CENTER_STATION + end * motorOffset;
    assert.ok(axis > Math.min(...stations) + 0.05 && axis < Math.max(...stations) - 0.05, `主電動機の軸 ${axis.toFixed(3)} が蓋の外`);
  });
  // 蓋の外の縁は、蹴込みの面（座面の高さの内張りから seats.kick.faceFromLinerM）より通路の側。左右の蓋は中心線をまたがない。
  const floorY = interiorModule.INTERIOR_FLOOR_TOP_Y;
  outlines.forEach(({ outline }) => outline.forEach(([station, x]) => {
    const kick = interiorModule.linerHalfWidthAt(station, floorY + seats.cushionTopAboveFloorM) - seats.kick.faceFromLinerM;
    assert.ok(Math.abs(x) < kick - 0.005, `station ${station.toFixed(2)} で蓋の縁 ${Math.abs(x).toFixed(3)} が蹴込み ${kick.toFixed(3)} に掛かる`);
    assert.ok(Math.abs(x) > 0.05);
  }));
  // 形：鋼の帯は床の面から出て、床の面より下へは行かない。どの頂点も、蓋の外の縁の内。
  const tipZ = -3;
  const built = hatches.floorHatchGeometries(tipZ, floorY);
  const box = new THREE.Box3();
  [...built.steel, ...built.gap, ...built.screws].forEach((geometry) => { geometry.computeBoundingBox(); box.union(geometry.boundingBox); });
  assert.ok(box.min.y >= floorY - 1e-6 && box.max.y <= floorY + 0.005, `高さ ${box.min.y}〜${box.max.y}`);
  // 運転台のすぐ後ろの蓋：右の座席の側で、仕切の柱の列より後ろの客室の床にあり、蹴込みに掛からない。
  const cabRear = hatches.cabRearHatchOutline();
  cabRear.outline.forEach(([station, x]) => {
    const kick = interiorModule.linerHalfWidthAt(station, floorY + seats.cushionTopAboveFloorM) - seats.kick.faceFromLinerM;
    assert.ok(x > 0 && x < kick - 0.005, `station ${station.toFixed(2)} で運転台の後ろの蓋の縁 ${x.toFixed(3)} が蹴込み ${kick.toFixed(3)} に掛かる`);
  });
  const all = [...outlines, cabRear].flatMap(({ outline }) => outline);
  assert.ok(box.min.z >= tipZ + Math.min(...all.map(([s]) => s)) - 1e-6 && box.max.z <= tipZ + Math.max(...all.map(([s]) => s)) + 1e-6);
  assert.ok(box.min.x >= Math.min(...all.map(([, x]) => x)) - 1e-6 && box.max.x <= Math.max(...all.map(([, x]) => x)) + 1e-6);
  // 上を向く面がある（裏返しでない）：鋼の帯の、床から出た高さの面の法線が上。
  const band = built.steel[0];
  const position = band.getAttribute("position");
  const normal = band.getAttribute("normal");
  let up = 0;
  for (let i = 0; i < position.count; i += 1) if (position.getY(i) > floorY + 1e-4 && normal.getY(i) > 0.99) up += 1;
  assert.ok(up > 0, "帯の上の面が上を向いていない");
});

test("握り棒の受けは天井に届き、軽め穴は外周からも互いにも肉を残す（作者が撮った保存車の写真 IMG_20260812_134122）", async () => {
  // 受けの丈は握り棒の高さと天井の弧で決まる。高さか天井を動かしたときに、穴が玉や座へ食い込まないことを、
  // 絞りのある前の方と、全幅の所の天井で確かめる。
  const { grabRailBracketSection } = await import("../../../content/tamaden-1969/runtime/deha200GrabRailBracket.ts");
  const rail = layout.grabRail;
  const bracket = rail.bracket;
  const distanceToLoop = (point, loop) => {
    let best = Infinity;
    loop.forEach((a, index) => {
      const b = loop[(index + 1) % loop.length];
      const ab = b.clone().sub(a);
      const t = Math.max(0, Math.min(1, point.clone().sub(a).dot(ab) / Math.max(1e-12, ab.lengthSq())));
      best = Math.min(best, point.distanceTo(a.clone().addScaledVector(ab, t)));
    });
    return best;
  };
  for (const station of [1.4, 6]) {
    const topAt = (u) => interiorModule.ceilingLiningY(station, rail.railCenterFromCenterlineM + u) - rail.railHeightAboveRailM;
    const section = grabRailBracketSection(topAt);
    assert.equal(section.holes.length, bracket.holeCount, `station ${station}：穴が入りきらない`);
    // 座：外周のいちばん高い所が、その場所の天井に届く（浮かない、突き抜けない）。
    const gap = Math.min(...section.outline.map((point) => Math.abs(topAt(point.x) - point.y)));
    assert.ok(gap < 0.001, `station ${station}：座が天井から ${(gap * 1000).toFixed(1)} mm 離れている`);
    // 外周は格子（0.6 mm）から取った線なので、傾いた天井の端で 1 mm あまり上へ出る。座の板の厚さの内。
    assert.ok(section.outline.every((point) => point.y < topAt(point.x) + bracket.seatPlateThicknessM / 2), `station ${station}：外周が天井を突き抜けている`);
    section.holes.forEach((hole, index) => {
      const toOutline = Math.min(...hole.map((point) => distanceToLoop(point, section.outline)));
      assert.ok(toOutline > bracket.rimWidthM - 0.001, `station ${station}：穴 ${index} が外周から ${(toOutline * 1000).toFixed(1)} mm`);
      section.holes.slice(index + 1).forEach((other) => {
        const between = Math.min(...hole.map((point) => distanceToLoop(point, other)));
        assert.ok(between > bracket.bridgeWidthM - 0.001, `station ${station}：桟が ${(between * 1000).toFixed(1)} mm`);
      });
    });
  }
});

test("天井の蛍光灯：1編成に20本（工芸ニュース 1955-09）で、管は帯の中に間をあけて並び、ファンの覆いと握り棒の受けに当たらない", () => {
  const lamps = layout.ceilingLamps;
  const bodies = 2;
  const rows = 2;
  assert.equal(lamps.tubesPerSide * rows * bodies, 20);
  const last = lamps.firstTubeFromStation + lamps.pitchM * (lamps.tubesPerSide - 1) + lamps.tubeLengthM;
  assert.ok(lamps.firstTubeFromStation - lamps.socket.lengthM >= lamps.strip.fromStation, "1本目の受け口が帯の端より前に出る");
  assert.ok(last + lamps.socket.lengthM <= lamps.strip.toStation, "5本目の受け口が帯の端より後ろに出る");
  assert.ok(lamps.pitchM - lamps.tubeLengthM > 2 * lamps.socket.lengthM, "隣の管の受け口が重なる");
  assert.ok(lamps.centerFromCenterlineM - lamps.strip.widthM / 2 >= layout.ceilingFans.radiusM, "帯がファンの覆いに掛かる");
  // 握り棒の受けは、握り棒の真上から壁の側の天井に留まる。帯はその内側。
  assert.ok(lamps.centerFromCenterlineM + lamps.strip.widthM / 2 <= layout.grabRail.railCenterFromCenterlineM, "帯が握り棒の受けに掛かる");
});

test("灯具の帯の継ぎ目とねじは、管と管の間の受け口の間にあり、明暗の板は帯の面のすぐ下に乗る", () => {
  const { interiorLampStripShadeGeometry, interiorLampTubeStations, interiorLampLine, ceilingLiningY } = interiorModule;
  const lamps = layout.ceilingLamps;
  const joints = lamps.strip.joints;
  const tubes = interiorLampTubeStations();
  // 継ぎ目は受け口の端より内、ねじは継ぎ目と受け口の間・帯の幅の内。
  const socketReachM = lamps.socket.lengthM - 0.012;
  assert.ok(joints.seamFromTubeEndM - joints.screw.endPlateFromSeamM - joints.screw.headRadiusM > socketReachM, "両端の板のねじが受け口に掛かる");
  const gap = tubes[1].from - tubes[0].to;
  assert.ok(gap - 2 * joints.seamFromTubeEndM > 2 * (joints.screw.fromSeamM + joints.screw.headRadiusM) + 2 * joints.spareSocket.flangeRadiusM, "まん中の板に、ねじと受けが収まらない");
  assert.ok(joints.screw.fromEdgeM > joints.screw.headRadiusM, "ねじの頭が帯の縁から出る");
  // 明暗の板：管と管の間だけにあり、帯の幅の内（緑の受けの殻は帯の下へ下がる）。
  const geometry = interiorLampStripShadeGeometry(0);
  const position = geometry.getAttribute("position");
  const lampX = interiorLampLine().xM;
  const socket = joints.spareSocket;
  for (let i = 0; i < position.count; i += 1) {
    const [x, y, station] = [Math.abs(position.getX(i)), position.getY(i), position.getZ(i)];
    assert.ok(tubes.slice(0, -1).some((tube, k) => station > tube.to + socketReachM && station < tubes[k + 1].from - socketReachM), `station ${station} が受け口の間に無い`);
    // 帯は天井の弧に沿って傾くので、面の下へ下がった分だけ横へ寄る（数 mm）。
    assert.ok(Math.abs(x - lampX) <= lamps.strip.widthM / 2 + 0.004, `帯の幅の外 ${x}`);
    // 高さは、その点の真上の天井の面から測る（帯は弧の接線に沿って傾いている）。
    const below = ceilingLiningY(station, x) - y;
    assert.ok(below > lamps.strip.dropM - 0.004 && below < lamps.strip.dropM + socket.flangeDropM + socket.lengthM + 0.004, `天井の面から ${below}`);
  }
});

test("床の合わせ目の陰は、床のすぐ上・壁の内にあり、座面の下の帯は蛍光灯の位置から決まる", () => {
  const { interiorCornerShadeGeometry, interiorLampLine, linerHalfWidthAt, INTERIOR_FLOOR_TOP_Y } = interiorModule;
  const geometry = interiorCornerShadeGeometry(0);
  const position = geometry.getAttribute("position");
  const shade = geometry.getAttribute("color");
  const seats = layout.seats;
  const kickAt = (station) => linerHalfWidthAt(station, INTERIOR_FLOOR_TOP_Y + seats.cushionTopAboveFloorM) - seats.kick.faceFromLinerM;
  let bandInnerX = Infinity;
  for (let i = 0; i < position.count; i += 1) {
    const [x, y, station] = [Math.abs(position.getX(i)), position.getY(i), position.getZ(i)];
    // 床の点検蓋の枠より上、床から 5 mm 以内。壁（内張り）より内。
    assert.ok(y > INTERIOR_FLOOR_TOP_Y + layout.floorHatches.frame.raiseM && y < INTERIOR_FLOOR_TOP_Y + 0.005, `高さ ${y}`);
    assert.ok(x <= linerHalfWidthAt(station, INTERIOR_FLOOR_TOP_Y) + 1e-6, `station ${station} で壁の外 ${x}`);
    assert.ok(shade.getX(i) > 0 && shade.getX(i) <= 1, "明るさは 0〜1 の倍率");
    // 長い座席（客の側）の、平面の絞りが終わった先の端で、帯のいちばん通路の側。
    if (position.getX(i) > 0 && station > 5.4 && station < 5.5) bandInnerX = Math.min(bandInnerX, x);
  }
  // 帯の縁は、蹴込みの面より通路の側で、座面のいちばん前（の真下）より壁の側：灯は座面より通路の側の上にあるので、
  // 座面の影は壁の側へ落ちる。
  const lamp = interiorLampLine();
  const liner = linerHalfWidthAt(5.45, INTERIOR_FLOOR_TOP_Y + seats.cushionTopAboveFloorM);
  const noseX = liner - Math.max(...seats.cushion.surfacePoints.map(([inward]) => inward));
  assert.ok(lamp.xM < noseX, "蛍光灯の列は、座面の前の端より通路の側");
  assert.ok(bandInnerX < kickAt(5.45) - 0.05, `帯が蹴込みの面から 5 cm より狭い（${kickAt(5.45) - bandInnerX}）`);
  assert.ok(bandInnerX > noseX - layout.cornerShading.seatOverhang.penumbraM, `帯が座面の前の端より通路へ出ている（${noseX - bandInnerX}）`);
});

test("前後のレバーは、使っている運転台の鍵だけが後ろへ回り、描く部品の数は変わらない", () => {
  const { front, rear } = interior.cabControls;
  const count = meshesOf(interior.front).length;
  poseCabControls(interior.cabControls, "front", 0, 1, false, 1);
  const before = front.reverser.mesh.geometry;
  assert.equal(rear.reverser.mesh.geometry, before);
  poseCabControls(interior.cabControls, "front", 0, 1, false, -1);
  const after = front.reverser.mesh.geometry;
  assert.notEqual(after, before);
  assert.equal(rear.reverser.mesh.geometry, before, "反対の運転台のレバーは動かない");
  assert.equal(meshesOf(interior.front).length, count);
  const { start, count: keyCount, axis } = front.reverser;
  assert.ok(keyCount > 0);
  // 鍵の先（軸からいちばん遠い点）の向き。上から見て時計回り、0が前（-z）。
  const tip = (geometry) => {
    const at = geometry.getAttribute("position");
    let best = [0, 0, 0];
    for (let i = start; i < start + keyCount; i += 1) {
      const [dx, dz] = [at.getX(i) - axis.x, at.getZ(i) - axis.z];
      if (Math.hypot(dx, dz) > best[0]) best = [Math.hypot(dx, dz), dx, dz];
    }
    return { reach: best[0], left: best[1] < 0, ahead: best[2] < 0 };
  };
  const [a, b] = [tip(before), tip(after)];
  assert.ok(a.left && a.ahead, "前：左の奥");
  assert.ok(b.left && !b.ahead, "後：左の手前");
  assert.ok(Math.abs(a.reach - b.reach) < 1e-6);
  // 鍵のほかの真鍮は動かない。
  const [p, q] = [before.getAttribute("position"), after.getAttribute("position")];
  for (let i = 0; i < p.count; i += 1) {
    if (i >= start && i < start + keyCount) continue;
    assert.ok(p.getX(i) === q.getX(i) && p.getY(i) === q.getY(i) && p.getZ(i) === q.getZ(i));
  }
  poseCabControls(interior.cabControls, "front", 0, 1, false, 1);
  assert.equal(front.reverser.mesh.geometry, before, "戻すと元の形");
});
