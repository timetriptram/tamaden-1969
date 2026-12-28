// デハ200の台車（2軸の端台車・1軸の連接台車）。
// 寸法の関係（守谷之男の記事の図-3・図-4 から読んだ値どうしが成り立つこと）と、
// runtime がその値で形を作ること。
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import * as THREE from "three";

import { loadRuntime } from "./runtimeModule.mjs";

const geometry = JSON.parse(await readFile(new URL("../../../content/tamaden-1969/data/vehicles/deha200.geometry.json", import.meta.url), "utf8"));
const mm = (key) => geometry.dimensions[key].value;
const running = await loadRuntime("deha200Running.ts");
const materials = running.createRunningMaterials();

/** 名前の付いた mesh の頂点の範囲（m）。 */
const boundsOf = (group, name) => {
  group.updateMatrixWorld(true);
  const mesh = group.getObjectByName(name);
  assert.ok(mesh, `${name} が無い`);
  return new THREE.Box3().setFromObject(mesh);
};

test("車輪：フランジは踏面より大きく、左右の内面は軌間の内、軸の端は車輪の外", () => {
  assert.ok(mm("wheelFlangeDiameter") > mm("wheelDiameter"));
  const flangeAndPlay = (mm("trackGauge") - mm("wheelBackToBack")) / 2;
  assert.ok(flangeAndPlay > 20 && flangeAndPlay < 45, `フランジの厚さと遊び ${flangeAndPlay} mm`);
  assert.ok(mm("axleEndToEnd") > mm("wheelBackToBack") + mm("wheelRimWidth") * 2);
  // 踏面の幅の中に、レールの中心（軌間＋レールの頭の幅の半分ずつ）が載る。
  const outerFace = mm("wheelBackToBack") / 2 + mm("wheelRimWidth");
  assert.ok(outerFace > mm("trackGauge") / 2 + 32, "踏面がレールの頭に載らない");
});

test("2軸台車：側ばりは車輪の内側に収まり（インサイドベアリング）、枕ばねは側ばりの上、高さは下から順に並ぶ", () => {
  const frameOuter = mm("endBogieSideFrameCentres") + mm("endBogieSideFrameWidth");
  assert.ok(frameOuter < mm("wheelBackToBack"), `側ばりの外面 ${frameOuter} mm が車輪の内面より外`);
  assert.equal(frameOuter, mm("articulationBogieFrameWidth"), "図-3 の 1160＋110 と図-4 の 1,270 が合わない");
  // 枕ばねの中心は、側ばりの幅の内（ばねは側ばりに載る）。
  const springOffset = (mm("endBogieSideFrameCentres") - mm("endBogieBolsterSpringLateralCentres")) / 2;
  assert.ok(springOffset >= 0 && springOffset < mm("endBogieSideFrameWidth") / 2, `枕ばねの中心が側ばりの中心から ${springOffset} mm`);
  // レール面から：側ばりの下の面 ＜ 車軸の中心 ＜ ばねのあいだのはりの端 ＜ 車体の下の面。
  const axle = mm("wheelDiameter") / 2;
  assert.ok(mm("endBogieSideFrameBottomAboveRail") < axle && axle < mm("endBogieBolsterEndTopAboveRail") && mm("endBogieBolsterEndTopAboveRail") < mm("endBogieBodyUndersideAboveRail"));
  // ブレーキシリンダは車輪と同じ面（中心が、リムの幅の内）。
  const wheelCentres = mm("wheelBackToBack") + mm("wheelRimWidth");
  assert.ok(Math.abs(mm("endBogieBrakeCylinderLateralCentres") - wheelCentres) < mm("wheelRimWidth"));
  // 主電動機2基は、横ばりを挟んで軸距の内に収まる。
  const motorCentre = mm("endBogieWheelbase") / 2 - mm("endBogieMotorAxisFromAxle");
  assert.ok(motorCentre - mm("endBogieMotorDiameter") / 2 > mm("endBogieBolsterWidth") / 2, "主電動機が横ばりに当たる");
  // 歯車箱と引き棒は、レール面より上。
  assert.ok(mm("endBogieGearCaseClearanceAboveRail") > 0 && mm("endBogieBrakeRodHeightAboveRail") > 0);
});

test("2軸台車の形：軸の端より外に部品は無く、端ばりも無い。どの部品もレール面より上、車体の下の面より下", async () => {
  const frame = running.createTs302Frame(materials);
  const bounds = boundsOf(frame, "ts302-frame");
  // ブレーキシリンダは車輪のリムより太く、車輪の外の面より少し出る（図-3 平面）。軸の端の蓋よりは内。
  const axleEnd = mm("axleEndToEnd") / 2000;
  assert.ok(bounds.max.x <= axleEnd + 1e-6 && bounds.min.x >= -axleEnd - 1e-6, "軸の端より外へ出る部品がある");
  const bodyUnderside = running.TS302_BODY_UNDERSIDE_Y;
  assert.ok(bounds.max.y <= bodyUnderside + 1e-6, `いちばん高い所が車体の下の面より ${((bounds.max.y - bodyUnderside) * 1000).toFixed(0)} mm 上`);
  const springs = boundsOf(frame, "ts302-springs");
  // 枕ばねの上の当ては、床の下の座まで（図-3 側面で、ブレーキシリンダの上に見える）。図-3 の 590 の線は客室の床の
  // 高さでもあるので、当ては客室の床の面より下で止まる（床の面に出ると、車内の床に当てが見える）。
  assert.ok(Math.abs(springs.max.y - running.TS302_SPRING_SEAT_TOP_Y) < 1e-6, "枕ばねの上が座の高さと違う");
  const { INTERIOR_FLOOR_TOP_Y } = await loadRuntime("deha200Interior.ts");
  assert.ok(springs.max.y < INTERIOR_FLOOR_TOP_Y - 0.005, `枕ばねの当ての上（${springs.max.y.toFixed(3)}）が客室の床の面（${INTERIOR_FLOOR_TOP_Y}）に出る`);
  assert.ok(Math.abs((springs.max.x + springs.min.x)) < 1e-6);
  const frameEnd = (mm("endBogieWheelbase") / 2 + mm("endBogieSideFrameOverhang")) / 1000;
  assert.ok(bounds.max.z <= frameEnd + 1e-6 && bounds.min.z >= -frameEnd - 1e-6, "側ばりの端より先に部品がある（端ばりは無い）");
  const railTop = running.WHEEL_CENTER_Y - running.WHEEL_RADIUS;
  assert.ok(bounds.min.y > railTop + 0.04, `いちばん低い所がレール面から ${((bounds.min.y - railTop) * 1000).toFixed(0)} mm`);
  // 左右対称（基礎ブレーキは両側にある）。
  assert.ok(Math.abs(bounds.max.x + bounds.min.x) < 1e-6);
});

test("1軸台車：四隅の輪は枠の内、ドラムは車輪より小さく車輪の内側、部品はレール面より上", () => {
  const ringDiameter = mm("articulationBogieFrameLength") - mm("articulationBogieBearerLongitudinalCentres");
  assert.ok(ringDiameter > 0 && mm("articulationBogieBearerLateralCentres") + ringDiameter < mm("articulationBogieFrameWidth"));
  assert.ok(mm("articulationBogieBrakeDrumDiameter") < mm("wheelDiameter"));
  assert.ok(mm("articulationBogieLinkPinLateralCentres") < mm("articulationBogieBearingCentres"));
  const frame = running.createTs501Frame(materials);
  const bounds = boundsOf(frame, "ts501-frame");
  assert.ok(bounds.max.x <= running.WHEEL_CENTER_X + 1e-6, "車輪の面より外へ出る部品がある");
  assert.ok(Math.abs(bounds.max.z - mm("articulationBogieFrameLength") / 2000) < 1e-3, "枠の前後の長さが data と違う");
  assert.ok(bounds.min.y > running.WHEEL_CENTER_Y - running.WHEEL_RADIUS + 0.04);
});

test("1軸台車：コイルばねは軸箱の前後に左右2つずつ、車輪の内面と枠の内、枠の上面より下", () => {
  const frame = running.createTs501Frame(materials);
  const springs = boundsOf(frame, "ts501-springs");
  const radius = mm("articulationBogieSpringOuterDiameter") / 2000;
  // 左右の外の端は、軸受の中心＋ばねの半径。前後の外の端は、ばねの前後の中心の半分＋半径。
  assert.ok(Math.abs(springs.max.x - (mm("articulationBogieBearingCentres") / 2000 + radius)) < 2e-3);
  assert.ok(Math.abs(springs.max.z - (mm("articulationBogieSpringLongitudinalCentres") / 2000 + radius)) < 2e-3);
  // 巻きは左右で同じ向きなので、端の出方の分（mm の桁）だけ対称からずれる。
  assert.ok(Math.abs(springs.max.x + springs.min.x) < 3e-3 && Math.abs(springs.max.z + springs.min.z) < 3e-3);
  assert.ok(springs.max.x < mm("wheelBackToBack") / 2000, "ばねが車輪の内面より外へ出る");
  assert.ok(springs.max.x <= mm("articulationBogieFrameWidth") / 2000 + 1e-6);
  // ばねの前後の中心は、四隅の輪の前後の中心より内（輪とは別の物）。
  assert.ok(mm("articulationBogieSpringLongitudinalCentres") < mm("articulationBogieBearerLongitudinalCentres"));
  assert.ok(springs.max.y < running.WHEEL_CENTER_Y + mm("articulationBogieFrameTopAboveAxle") / 1000);
  assert.ok(springs.min.y > running.WHEEL_CENTER_Y - running.WHEEL_RADIUS + 0.04);
  // ドラムは左右の軸受より内。
  assert.ok(mm("articulationBogieBrakeDrumLateralCentres") < mm("articulationBogieBearingCentres"));
});

test("1軸台車の操舵のリンク：長さは変わらず、端は溝の上を滑り、車体が逆向きに同じだけ回ると向かい合う端は同じだけ滑る", () => {
  const bearingX = mm("articulationBogieBearingCentres") / 2000;
  for (let index = 0; index < 4; index += 1) {
    const rest = running.ts501SteeringLinkPose(index, 0);
    // まっすぐの姿では、端は軸受の中心の上。
    assert.ok(Math.abs(Math.abs(rest.tip.x) - bearingX) < 1e-9);
    for (const yaw of [-0.12, -0.03, 0.03, 0.12]) {
      const pose = running.ts501SteeringLinkPose(index, yaw);
      assert.ok(Math.abs(Math.hypot(pose.tip.x - pose.pin.x, pose.tip.z - pose.pin.z) - rest.length) < 1e-9);
      assert.equal(pose.tip.z, rest.tip.z);
      // ピンは心皿（原点）からの距離を保つ。
      assert.ok(Math.abs(Math.hypot(pose.pin.x, pose.pin.z) - Math.hypot(rest.pin.x, rest.pin.z)) < 1e-9);
      // 端は軸箱の上の受け（幅 0.1 m）から外れない。
      assert.ok(Math.abs(Math.abs(pose.tip.x) - bearingX) < 0.05, `リンクの端が溝から外れる: ${pose.tip.x}`);
    }
  }
  // 前の車体（index 0・1）が +θ、後ろの車体（2・3）が −θ 回る＝台車が二等分の向き。
  // 同じ側（0 と 2、1 と 3）で向かい合う端は、同じ所へ滑る。
  for (const yaw of [0.03, 0.12]) {
    [[0, 2], [1, 3]].forEach(([front, rear]) => {
      assert.ok(Math.abs(running.ts501SteeringLinkPose(front, yaw).tip.x - running.ts501SteeringLinkPose(rear, -yaw).tip.x) < 1e-9);
    });
  }
  // mesh の4本は、まっすぐの姿で左右・前後に対称。
  const frame = running.createTs501Frame(materials);
  const links = frame.getObjectByName("ts501-steering-links");
  assert.equal(links.count, 4);
  running.poseTs501SteeringLinks(links, 0.05, -0.05);
  const a = new THREE.Matrix4();
  const b = new THREE.Matrix4();
  links.getMatrixAt(0, a);
  links.getMatrixAt(2, b);
  // 前後で鏡（z の符号だけ逆）。
  assert.ok(Math.abs(a.elements[12] - b.elements[12]) < 1e-9 && Math.abs(a.elements[14] + b.elements[14]) < 1e-9);
});

test("車輪の mesh：踏面の径・リムの幅・フランジの径・軸の端が data どおり", () => {
  const wheel = running.createWheel(mm("wheelDiscHoleCount"), materials);
  assert.equal(wheel.children.length, mm("wheelDiscHoleCount"));
  wheel.geometry.computeBoundingBox();
  const box = wheel.geometry.boundingBox;
  assert.ok(Math.abs(box.max.x * 2 - mm("wheelFlangeDiameter") / 1000) < 1e-3);
  // 軸は local y。外側（−y）は軸の端の蓋、内側（+y）はリムの内面のすぐ先。
  assert.ok(Math.abs(running.WHEEL_CENTER_X - box.min.y - mm("axleEndToEnd") / 2000) < 1e-6);
  assert.ok(Math.abs(running.WHEEL_CENTER_X * 2 - mm("wheelBackToBack") / 1000 - running.WHEEL_RIM_WIDTH) < 1e-9);
});
