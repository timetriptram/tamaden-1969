import assert from "node:assert/strict";
import test from "node:test";

import { TAMADEN_LOCAL_ORIGIN, plateauToRuntime } from "../../../content/tamaden-1969/runtime/geospatialTransform.ts";
import {
  cameraFromViewpoint,
  formatViewpoint,
  parseViewpoint,
  FIXED_MOVE_M_PER_S,
  FIXED_RISE_M_PER_S,
  FIXED_TURN_DEG_PER_S,
  runtimeToGeodetic,
  stepViewpoint,
  viewpointFromCamera,
} from "../../../content/tamaden-1969/runtime/viewpoint.ts";

// 渋谷・道玄坂上・大橋・三軒茶屋の辺り（作品の座標、m）。
const CORRIDOR_POINTS = [
  { x: 0, y: 15.77, z: 0 },
  { x: -620, y: 34.2, z: 410 },
  { x: -1650, y: 24.5, z: 760 },
  { x: -2700, y: 38.1, z: 980 },
];

test("作品の座標から緯度・経度へ戻すと、平面直角座標の式で1 mm以内に元の点へ戻る", () => {
  for (const point of CORRIDOR_POINTS) {
    const geodetic = runtimeToGeodetic(point);
    const back = plateauToRuntime(geodetic);
    assert.ok(Math.abs(back.x - point.x) < 0.001, `x ${back.x} vs ${point.x}`);
    assert.ok(Math.abs(back.z - point.z) < 0.001, `z ${back.z} vs ${point.z}`);
    assert.equal(back.y, point.y);
  }
  const origin = runtimeToGeodetic({ x: 0, y: 0, z: 0 });
  assert.ok(Math.abs(origin.latitudeDeg - TAMADEN_LOCAL_ORIGIN.latitudeDeg) < 1e-9);
  assert.ok(Math.abs(origin.longitudeDeg - TAMADEN_LOCAL_ORIGIN.longitudeDeg) < 1e-9);
});

test("平面直角座標の北は、IX系の中央子午線より西のこの辺りで真北から約0.078°西に寄る", () => {
  // 子午線収差 γ ≈ (λ − λ0)·sinφ = (139.7001 − 139.8333…)·sin 35.65875° ≈ −0.0777°
  const view = viewpointFromCamera("1969", { x: 0, y: 20, z: 0 }, { x: 0, y: 0, z: -1 }, { x: 0, y: 1, z: 0 }, 50);
  assert.ok(Math.abs(view.headingDeg - (360 - 0.0777)) < 0.002, `heading ${view.headingDeg}`);
});

test("カメラ → 文字列 → カメラで、位置は2 cm、視線と傾きは0.01°以内に戻る", () => {
  const poses = [
    { position: { x: -620.4, y: 35.83, z: 410.2 }, direction: { x: -0.83, y: -0.04, z: 0.55 }, roll: 0 },
    { position: { x: -1650.1, y: 26.1, z: 760.9 }, direction: { x: 0.2, y: 0.3, z: -0.93 }, roll: 4.5 },
    { position: { x: 120, y: 40, z: -80 }, direction: { x: 0.1, y: -0.98, z: 0.15 }, roll: -12 },
  ];
  for (const pose of poses) {
    const length = Math.hypot(pose.direction.x, pose.direction.y, pose.direction.z);
    const direction = { x: pose.direction.x / length, y: pose.direction.y / length, z: pose.direction.z / length };
    // 傾きを付けた画面の上を作る（一度、視点 → カメラで作る）。
    const seed = viewpointFromCamera("2025", pose.position, direction, { x: 0, y: 1, z: 0 }, 35);
    const tilted = cameraFromViewpoint({ ...seed, rollDeg: pose.roll });
    const view = viewpointFromCamera("2025", pose.position, tilted.direction, tilted.up, 42.5);
    assert.ok(Math.abs(view.rollDeg - pose.roll) < 1e-6, `roll ${view.rollDeg} vs ${pose.roll}`);

    const parsed = parseViewpoint(formatViewpoint(view));
    assert.ok(!("error" in parsed), JSON.stringify(parsed));
    assert.equal(parsed.edition, "2025");
    assert.equal(parsed.focalLengthMm, 42.5);
    const camera = cameraFromViewpoint(parsed);
    assert.ok(Math.hypot(camera.position.x - pose.position.x, camera.position.y - pose.position.y, camera.position.z - pose.position.z) < 0.02);
    const angle = Math.acos(Math.min(1, camera.direction.x * direction.x + camera.direction.y * direction.y + camera.direction.z * direction.z)) * 180 / Math.PI;
    assert.ok(angle < 0.01, `direction off by ${angle}°`);
    const upAngle = Math.acos(Math.min(1, camera.up.x * tilted.up.x + camera.up.y * tilted.up.y + camera.up.z * tilted.up.z)) * 180 / Math.PI;
    assert.ok(upAngle < 0.01, `up off by ${upAngle}°`);
  }
});

test("貼った文字列の全角のマイナスも読み、足りない項目は名前で返す", () => {
  const parsed = parseViewpoint("1969 · 35.6541230, 139.6902340 · 標高 34.10 m · 方位 247.30° 俯仰 −2.10° 傾き 0.00° · 50.0 mm");
  assert.ok(!("error" in parsed));
  assert.equal(parsed.pitchDeg, -2.1);
  const broken = parseViewpoint("1969 · 35.65, 139.69 · 方位 10°");
  assert.ok("error" in broken);
  assert.match(broken.error, /標高/);
  assert.match(broken.error, /俯仰/);
  assert.match(broken.error, /焦点距離/);
  assert.ok("error" in parseViewpoint("1969 · 43.06, 141.35 · 標高 10 m · 方位 0° 俯仰 0° · 50 mm"));
});

test("定点のスティック：向いている方へ水平に進み、回り、高さのボタンで上下する", () => {
  for (const point of CORRIDOR_POINTS) {
    const start = viewpointFromCamera("2025", point, { x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, 35);
    // 見下ろしていても、進むのは水平。
    const looking = { ...start, pitchDeg: -30 };
    const moved = stepViewpoint(looking, { forward: 1, turn: 0, rise: 0 }, 1);
    const at = plateauToRuntime(moved);
    assert.ok(Math.abs(at.x - point.x - FIXED_MOVE_M_PER_S) < 0.01, `東へ ${at.x - point.x} m`);
    assert.ok(Math.abs(at.z - point.z) < 0.01, `南北へ ${at.z - point.z} m ずれた`);
    assert.ok(Math.abs(at.y - point.y) < 0.001);
    assert.equal(moved.pitchDeg, -30);
    // 回るのは右回り、高さのボタンは真上。
    const turned = stepViewpoint(start, { forward: 0, turn: 1, rise: 1 }, 0.5);
    assert.ok(Math.abs(((turned.headingDeg - start.headingDeg + 360) % 360) - FIXED_TURN_DEG_PER_S / 2) < 1e-9);
    const raised = plateauToRuntime(turned);
    assert.ok(Math.abs(raised.y - point.y - FIXED_RISE_M_PER_S / 2) < 0.001);
    assert.ok(Math.hypot(raised.x - point.x, raised.z - point.z) < 0.01);
  }
});
