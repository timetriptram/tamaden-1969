import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { DOOR_GLIDE_S, DOOR_HOLD_S, chosenCameraMode, doorGlideLook, doorGlidePoint, doorGlideProgress, doorHoldFor, doorViewMove } from "../../../content/tamaden-1969/runtime/doorView.ts";
import { DOOR_STEP_TRAVEL_S, createDoorState, doorPhase, stepDoors } from "../../../content/tamaden-1969/runtime/doorControl.ts";
import { CAB_VIEWPOINT } from "../../../content/tamaden-1969/runtime/cameraControls.ts";
import { VEHICLE_LENGTH } from "../../../content/tamaden-1969/runtime/deha200SideLayout.ts";
import { islandSidesFor, islandSpanFor, islandWidthFor, stopCentreFor } from "../../../content/tamaden-1969/runtime/safetyZoneLayout.ts";
import { STOPS } from "../../../content/tamaden-1969/runtime/tamadenRoute.ts";
import { loadRuntime } from "./runtimeModule.mjs";

const { BODY_MAX_HALF_WIDTH } = await loadRuntime("deha200Geometry.ts");

/** 扉の段と、その時の視点を順に渡し、カメラの動きを並べる。乗る人が選んだ視点は `mode` で渡す。 */
function ride(steps) {
  let before = "closed";
  let outside = false;
  let mode = "cab";
  return steps.map(({ doors, chosen }) => {
    if (chosen) mode = chosen;
    const move = doorViewMove({ before, doors, mode, outside });
    before = doors;
    if (move === "outside") { outside = true; mode = "follow"; }
    if (move === "back") { outside = false; mode = "cab"; }
    if (move === "forget") outside = false;
    return mode;
  });
}

test("運転席で扉を開けると外へ出て、閉まり切ってから運転席へ戻る", () => {
  assert.deepEqual(
    ride([{ doors: "opening" }, { doors: "open" }, { doors: "closing" }, { doors: "closed" }]),
    ["follow", "follow", "follow", "cab"],
  );
  // 閉めかけてまた開けても、外に居続ける。
  assert.deepEqual(
    ride([{ doors: "opening" }, { doors: "closing" }, { doors: "opening" }, { doors: "closing" }, { doors: "closed" }]),
    ["follow", "follow", "follow", "follow", "cab"],
  );
});

test("運転席でない視点では動かさず、外に居るあいだに選んだ視点は替えない", () => {
  assert.deepEqual(ride([{ doors: "opening", chosen: "passenger" }, { doors: "open" }, { doors: "closed" }]), ["passenger", "passenger", "passenger"]);
  assert.deepEqual(ride([{ doors: "opening" }, { doors: "open", chosen: "map" }, { doors: "closing" }, { doors: "closed" }]), ["follow", "map", "map", "map"]);
  // 開いたままの扉を、あとから運転席に来て見ても、外へは出ない。
  assert.deepEqual(ride([{ doors: "open", chosen: "follow" }, { doors: "open", chosen: "cab" }, { doors: "closed" }]), ["follow", "cab", "cab"]);
});

/** 車体の中心を原点、進行方向を +x、左を +z に置いた、上通で止まった電車。 */
const FORWARD = { x: 1, y: 0, z: 0 };
const LEFT = { x: 0, y: 0, z: 1 };
/** 運転席の目。車体 local の前は −z、左は −x。 */
const CAB = { x: -CAB_VIEWPOINT.z, y: CAB_VIEWPOINT.y, z: -CAB_VIEWPOINT.x };
const OUTSIDE = { x: -8.6, y: 6.9, z: 5.8 };

test("回り込みは車体の脇からすぐ出て外を回り、戻りは同じ道を逆にたどる", () => {
  const out = [];
  for (let i = 0; i <= 200; i += 1) out.push(doorGlidePoint("outside", CAB, OUTSIDE, FORWARD, LEFT, i / 200));
  assert.deepEqual(out[0], CAB);
  assert.ok(Math.hypot(out[200].x - OUTSIDE.x, out[200].y - OUTSIDE.y, out[200].z - OUTSIDE.z) < 1e-9);
  // いちど出たあとは、車体の箱に入らない。中を通るのは運転台の脇だけ（扉より前）。
  const inside = (point) => Math.abs(point.x) < VEHICLE_LENGTH / 2 && Math.abs(point.z) < BODY_MAX_HALF_WIDTH;
  const left = out.findIndex((point) => !inside(point));
  assert.ok(left > 0 && out[left].x > VEHICLE_LENGTH / 2 - 2.5, `車体を出る所が前から ${VEHICLE_LENGTH / 2 - out[left]?.x} m`);
  assert.ok(out.slice(left).every((point) => !inside(point)), "外へ出たあとに車体を突き抜けている");
  for (const i of [0, 40, 100, 200]) {
    const back = doorGlidePoint("back", OUTSIDE, CAB, FORWARD, LEFT, 1 - i / 200);
    for (const axis of ["x", "y", "z"]) assert.ok(Math.abs(back[axis] - out[i][axis]) < 1e-9);
  }
});

test("外で見回して、電車のどこに居ても、戻る道は車体の上や中を長く通らない", () => {
  const roofM = 3.7;
  for (let deg = 0; deg < 360; deg += 5) {
    for (const zoom of [0.62, 1]) {
      const yaw = (deg * Math.PI) / 180;
      const from = { x: -Math.cos(yaw) * 23 * zoom, y: 7.2 * zoom, z: (-9 + Math.sin(yaw) * 23) * zoom };
      for (let i = 0; i <= 100; i += 1) {
        const p = doorGlidePoint("back", from, CAB, FORWARD, LEFT, i / 100);
        const inBody = Math.abs(p.x) < VEHICLE_LENGTH / 2 - 3 && Math.abs(p.z) < BODY_MAX_HALF_WIDTH && p.y < roofM;
        assert.ok(!inBody, `向き ${deg}°・寄り引き ${zoom} から戻る途中、前後 ${p.x.toFixed(1)} m で車体に入る`);
      }
    }
  }
});

test("どちらを見ていても、回り込みの途中で画面が振り回されない", () => {
  const dir = (deg, down) => { const a = (deg * Math.PI) / 180; return { x: Math.cos(a), y: down, z: Math.sin(a) }; };
  const angle = (a, b) => (Math.acos(Math.min(1, (a.x * b.x + a.y * b.y + a.z * b.z) / Math.hypot(a.x, a.y, a.z) / Math.hypot(b.x, b.y, b.z))) * 180) / Math.PI;
  for (let deg = -175; deg <= 175; deg += 10) {
    const [from, to] = [dir(deg, -0.3), dir(-30, -0.35)];
    let last = doorGlideLook(from, to, 0);
    assert.ok(angle(last, from) < 0.01);
    for (let t = 1 / 60; t <= DOOR_GLIDE_S.outside + 1e-9; t += 1 / 60) {
      const now = doorGlideLook(from, to, doorGlideProgress("outside", t));
      assert.ok(angle(last, now) * 60 < 170, `${deg}° から始めて ${(angle(last, now) * 60).toFixed(0)}°/s`);
      last = now;
    }
    assert.ok(angle(doorGlideLook(from, to, 1), to) < 0.01);
  }
});

test("待つのは、運転席で閉まり切った扉を開けるときだけで、早送りでも実時間で同じだけ待つ", () => {
  const shut = createDoorState();
  assert.equal(doorHoldFor(shut, "cab", 1), DOOR_HOLD_S);
  for (const mode of ["follow", "passenger", "map", "fixed", "sights"]) assert.equal(doorHoldFor(shut, mode, 1), 0);
  // 閉まりかけ・ステップの収まりかけを開け直すときは、途中で止めない。
  assert.equal(doorHoldFor({ ...shut, openFraction: 0.5, stepFraction: 1 }, "cab", 1), 0);
  assert.equal(doorHoldFor({ ...shut, stepFraction: 0.5 }, "cab", 1), 0);
  for (const timeScale of [1, 2, 4, 8]) {
    const doors = Object.assign(createDoorState(), { command: "open", holdS: doorHoldFor(shut, "cab", timeScale) });
    let realS = 0;
    while (doors.stepFraction === 0) { stepDoors(doors, timeScale / 60); realS += 1 / 60; assert.ok(realS < 10); }
    assert.ok(realS >= DOOR_HOLD_S - 1 / 60, `×${timeScale} で ${realS.toFixed(2)} 秒`);
  }
});

test("扉を見せるために外へ出ているあいだは、選んだ視点は運転席のまま", () => {
  assert.equal(chosenCameraMode("follow", { yaw: 0, pitch: 0, focalLengthMm: 12 }), "cab");
  assert.equal(chosenCameraMode("follow", null), "follow");
});

test("運転席で押すと、カメラがほぼ回り込み終わってから戸が動き出す", () => {
  const doors = createDoorState();
  doors.command = "open";
  doors.holdS = DOOR_HOLD_S;
  assert.equal(doorPhase(doors), "opening", "押したことが、すぐにボタンに出ない");
  const dt = 1 / 60;
  let t = 0;
  while (doors.stepFraction === 0) { stepDoors(doors, dt); t += dt; assert.ok(t < 10); }
  assert.ok(t >= DOOR_HOLD_S, "待たずにステップが出ている");
  while (doors.openFraction === 0) { stepDoors(doors, dt); t += dt; assert.ok(t < 10); }
  assert.ok(doorGlideProgress("outside", t) > 0.95, `戸が動き出すとき、まだ ${doorGlideProgress("outside", t)}`);
  assert.ok(t < DOOR_GLIDE_S.outside + DOOR_STEP_TRAVEL_S, "着いてから待たせすぎている");
  // ステップを出さない渋谷でも、大半を回り込んでから開く。
  const shibuya = Object.assign(createDoorState(), { command: "open", holdS: DOOR_HOLD_S });
  t = 0;
  while (shibuya.openFraction === 0) { stepDoors(shibuya, dt, false); t += dt; assert.ok(t < 10); }
  assert.ok(doorGlideProgress("outside", t) > 0.8, `渋谷で ${doorGlideProgress("outside", t)}`);
});

test("待っているあいだに閉めると、扉は動かずに閉まったままになる", () => {
  const doors = Object.assign(createDoorState(), { command: "open", holdS: DOOR_HOLD_S });
  stepDoors(doors, 0.5);
  doors.command = "closed";
  assert.equal(doorPhase(doors), "closed");
  stepDoors(doors, 0.5);
  assert.deepEqual(doors, createDoorState());
});

test("三軒茶屋の安全地帯に立つ鉄の柱の、すぐ前を通らない", () => {
  const document = JSON.parse(readFileSync(new URL("../../../content/tamaden-1969/data/world/safety-zone-1969.json", import.meta.url), "utf8"));
  const poles = findKey(document, "islandPoleByStop");
  for (const [id, pole] of Object.entries(poles)) {
    const stop = STOPS.find((candidate) => candidate.id === id);
    for (const side of islandSidesFor(stop)) {
      const span = islandSpanFor(stop, side);
      const ahead = Math.abs((side > 0 ? span.to : span.from) - stopCentreFor(stop, side)) - pole.fromDepartEnd_m;
      // 島は車体のすぐ脇から始まり、柱はその幅の真ん中に立つ。車体と島のすき間は 0〜0.6 m のどこでもよいことにする。
      for (const gapM of [0, 0.3, 0.6]) {
        const lateral = BODY_MAX_HALF_WIDTH + gapM + islandWidthFor(stop) / 2;
        for (let i = 0; i <= 200; i += 1) {
          const point = doorGlidePoint("outside", CAB, OUTSIDE, FORWARD, LEFT, i / 200);
          const awayM = Math.hypot(point.x - ahead, point.z - lateral);
          assert.ok(awayM > 1.5, `${id} の柱まで ${awayM.toFixed(2)} m`);
        }
      }
    }
  }
});

function findKey(value, key) {
  if (!value || typeof value !== "object") return undefined;
  if (key in value) return value[key];
  for (const child of Object.values(value)) { const found = findKey(child, key); if (found) return found; }
  return undefined;
}
