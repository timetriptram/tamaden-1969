import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as THREE from "three";
import { DOOR_HOLD_S, chosenCameraMode, doorHoldFor, doorShotAt, doorShotLight, doorShotSeconds, doorPlaceAt, doorShotFor, doorShotSettle, doorViewFor, doorViewMove } from "../../../content/tamaden-1969/runtime/doorView.ts";
import { createDoorState, doorPhase, stepDoors } from "../../../content/tamaden-1969/runtime/doorControl.ts";
import { CONFINED_FOLLOW, STREET_FOLLOW, followAimAt, followElevation } from "../../../content/tamaden-1969/runtime/cameraControls.ts";
import { VEHICLE_LENGTH } from "../../../content/tamaden-1969/runtime/deha200SideLayout.ts";
import { islandSidesFor, islandSpanFor, islandWidthFor, stopCentreFor } from "../../../content/tamaden-1969/runtime/safetyZoneLayout.ts";
import { STOPS } from "../../../content/tamaden-1969/runtime/tamadenRoute.ts";
import { installFakeDom } from "./fakeDom.mjs";
import { loadRuntime } from "./runtimeModule.mjs";

installFakeDom();

const { BODY_MAX_HALF_WIDTH } = await loadRuntime("deha200Geometry.ts");
const { createTrain } = await loadRuntime("deha200Body.ts");
const { collectDoorSteps } = await loadRuntime("deha200Door.ts");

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

const framesOf = (id) => Array.from({ length: Math.round(doorShotSeconds(id) * 60) + 1 }, (_, i) => i / 60);
const minus = (a, b) => a.map((value, i) => value - b[i]);
const length = (v) => Math.hypot(...v);
const angleDeg = (a, b) => (Math.acos(Math.min(1, a.reduce((sum, value, i) => sum + value * b[i], 0) / length(a) / length(b))) * 180) / Math.PI;
/** 安全地帯のある停留場、歩道から乗る停留場、玉電ビルの中の渋谷。縦と横の画面。 */
const STREET = [["縦", "tall", 390 / 844], ["横", "wide", 844 / 390]];
const KERB = [["歩道の縦", "kerbTall", 390 / 844], ["歩道の横", "kerbWide", 844 / 390]];
const SHAPES = [...STREET, ...KERB, ["渋谷の縦", "shibuyaTall", 390 / 844], ["渋谷の横", "shibuyaWide", 844 / 390]];

/** その点が画面のどこに写るか（中心が0、縁が±1）。後ろにあれば null。高さ 24 mm の画面で数える。 */
function onScreen({ eye, look, focalLengthMm }, point, aspect) {
  const unit = (v) => v.map((value) => value / length(v));
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const forward = unit(minus(look, eye));
  const right = unit(cross(forward, [0, 0, 1]));
  const up = cross(right, forward);
  const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);
  const to = minus(point, eye);
  const depth = dot(to, forward);
  return depth <= 0 ? null : [dot(to, right) / depth * (focalLengthMm / 12) / aspect, dot(to, up) / depth * (focalLengthMm / 12)];
}

/** 組み立てた編成の、左の側面の3つの戸口の前後の端 [m]（電車の中心から前が正）。 */
const doorways = [];
{
  const train = createTrain(1);
  train.updateMatrixWorld(true);
  for (const { side, board } of collectDoorSteps(train)) {
    if (side !== -1) continue;
    const box = new THREE.Box3().setFromObject(board);
    doorways.push([-box.max.z, -box.min.z]);
  }
}

test("カットは車体に入らず、後ろへ進むだけで戻らず、向きを振り回さず、終わりまで止まらない", () => {
  for (const [name, id] of SHAPES) {
    let last = null;
    const speeds = [];
    for (const t of framesOf(id)) {
      const shot = doorShotAt(id, t);
      const [ahead, left, up] = shot.eye;
      assert.ok(Math.abs(ahead) > VEHICLE_LENGTH / 2 || left > BODY_MAX_HALF_WIDTH + 0.3, `${name} ${t.toFixed(2)} 秒で車体に入る`);
      assert.ok(up > 1.5, `${name} ${t.toFixed(2)} 秒で低すぎる`);
      if (last) {
        speeds.push(length(minus(shot.eye, last.eye)) * 60);
        assert.ok(shot.eye[0] <= last.eye[0] + 1e-6 && shot.eye[2] >= last.eye[2] - 0.001, `${name} ${t.toFixed(2)} 秒で引き戻す`);
        const turn = angleDeg(minus(last.look, last.eye), minus(shot.look, shot.eye)) * 60;
        assert.ok(turn < 110, `${name} ${t.toFixed(2)} 秒で ${turn.toFixed(0)}°/s`);
      }
      last = shot;
    }
    // 始めと終わりの 0.5 秒のほかは動き続け、速さの山は1つだけ。
    const moving = speeds.slice(30, -30);
    assert.ok(Math.min(...moving) > 0.05, `${name} 途中で止まる（${Math.min(...moving).toFixed(3)} m/s）`);
    const fastest = Math.max(...moving);
    const fast = moving.map((speed) => speed > fastest / 4);
    assert.equal(fast.filter((on, i) => on && !fast[i - 1]).length, 1, `${name} 速さの山が1つでない`);
  }
});

/** 押してからの扉の動き（cameraRig.ts のカットと同じ時計）。 */
function doorsAt(useSteps) {
  const doors = Object.assign(createDoorState(), { command: "open", holdS: DOOR_HOLD_S });
  const frames = [];
  for (let t = 0; t < 10; t += 1 / 60) {
    frames.push({ t, step: doors.stepFraction, leaf: doors.openFraction });
    stepDoors(doors, 1 / 60, useSteps);
  }
  return frames;
}

test("先頭のステップが出る所と、片開きと真ん中の両開きが開いていく途中が画に入り、開いた後ろの戸も見せる", () => {
  assert.equal(doorways.length, 3);
  const inside = (shot, point, aspect) => { const at = onScreen(shot, point, aspect); return at !== null && Math.abs(at[0]) < 1 && Math.abs(at[1]) < 1; };
  const [front, middle, rearmost] = [...doorways].sort((a, b) => b[1] - a[1]);
  const seenIn = (id, aspect, [rear, ahead], { t }) => [rear, ahead].every((along) => [0.6, 2.4].every((up) => inside(doorShotAt(id, t), [along, 1.2, up], aspect)));
  for (const [name, id, aspect] of SHAPES) {
    const frames = doorsAt(!id.startsWith("shibuya"));
    for (const { t } of frames.filter(({ step }) => step > 0 && step < 1)) assert.ok(inside(doorShotAt(id, t), [(front[0] + front[1]) / 2, 1.35, 0.6], aspect), `${name} ${t.toFixed(1)} 秒で先頭のステップが画の外`);
    // 片開きは戸口の後ろの縁で見る（先頭の縁は、すぐ脇に立つので画の外）。開き始めを見て歩き出す。両開きは、開いていく途中を見せる。
    for (const [door, atLeastS] of [[[front[0], front[0]], 0.4], [middle, 0.8]]) {
      const seenS = frames.filter((frame) => frame.leaf > 0.05 && frame.leaf < 0.95 && seenIn(id, aspect, door, frame)).length / 60;
      assert.ok(seenS >= atLeastS, `${name} で前後 ${door[0].toFixed(1)} m の戸が開く所が ${seenS.toFixed(1)} 秒しか見えない`);
    }
    if (!id.startsWith("shibuya")) assert.ok(frames.filter((frame) => frame.leaf === 1 && seenIn(id, aspect, rearmost, frame)).length >= 60, `${name} で開いた後ろの戸が見えない`);
  }
});

test("真ん中の戸までは人の目の高さで歩き、上がるのはそのあと", () => {
  const middle = [...doorways].sort((a, b) => b[1] - a[1])[1];
  for (const [name, id] of SHAPES) for (const t of framesOf(id)) {
    const { eye } = doorShotAt(id, t);
    if (eye[0] > middle[1] + 1.5) assert.ok(eye[2] > 1.8 && eye[2] < 2.3, `${name} ${t.toFixed(1)} 秒で高さ ${eye[2].toFixed(2)} m`);
  }
});

test("カットの終わりは追尾の構図そのもので、道では2両が入る", () => {
  for (const place of ["street", "kerb", "shibuya"]) for (const [width, height] of [[390, 844], [844, 390]]) {
    const id = doorShotFor(width < height, place);
    const end = doorShotAt(id, doorShotSeconds(id));
    const seat = place === "shibuya" ? CONFINED_FOLLOW : STREET_FOLLOW;
    const view = doorViewFor(width, height, place);
    const aim = followAimAt(...end.eye, seat.distanceM, seat.liftM, seat.lateralM);
    for (const key of ["yaw", "pitch", "zoom"]) assert.ok(Math.abs(aim[key] - view[key]) < 1e-9, `${id} の ${key}`);
    assert.equal(doorShotSettle(id, doorShotSeconds(id)), 1);
    assert.equal(end.focalLengthMm, view.focalLengthMm);
    if (place !== "shibuya") for (const along of [-VEHICLE_LENGTH / 2, VEHICLE_LENGTH / 2]) for (const up of [0.3, 3.7]) {
      const at = onScreen(end, [along, 0, up], width / height);
      assert.ok(at && Math.abs(at[0]) < 1 && Math.abs(at[1]) < 1, `${id} で車体の端が切れる`);
    }
  }
});

test("安全地帯の無い側で開ける扉は、歩道から乗る所として扱う", () => {
  for (const stop of STOPS) for (const direction of [1, -1]) {
    const expected = stop.id === "shibuya" ? "shibuya" : islandSidesFor(stop).includes(direction) ? "street" : "kerb";
    assert.equal(doorPlaceAt(stopCentreFor(stop, direction), direction), expected, `${stop.id} ${direction}`);
  }
});

test("なぞって手に取った所からの追尾は、そのときのカメラの位置に据わる", () => {
  for (const [, id] of SHAPES) for (const t of framesOf(id).filter((_, i) => i % 20 === 0)) {
    const [along, lateral, up] = doorShotAt(id, t).eye;
    for (const [distance, lift, side] of [[23, 7.2, -9], [28, 5, -4.5]]) {
      const { yaw, pitch, zoom } = followAimAt(along, lateral, up, distance, lift, side);
      // cameraRig.ts の追尾の置き方。
      const at = [-Math.cos(yaw) * distance * zoom, (side + Math.sin(yaw) * distance) * zoom];
      const level = Math.hypot(...at);
      const range = Math.hypot(level, lift * zoom);
      const elevation = followElevation(Math.atan2(lift, Math.hypot(distance, side)), pitch);
      const placed = [at[0] / level * range * Math.cos(elevation), at[1] / level * range * Math.cos(elevation), range * Math.sin(elevation)];
      assert.ok(length(minus(placed, [along, lateral, up])) < 0.02, `${t.toFixed(1)} 秒で ${length(minus(placed, [along, lateral, up])).toFixed(2)} m ずれる`);
    }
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

test("画が替わってからステップが動き出し、引いて終わる前に開き切る", () => {
  for (const [name, id] of SHAPES) {
    const frames = doorsAt(!id.startsWith("shibuya"));
    const first = (when) => frames.find(when).t;
    if (!id.startsWith("shibuya")) assert.ok(first(({ step }) => step > 0) >= DOOR_HOLD_S - 1 / 60, `${name} 切り替わったのと同時にステップが動く`);
    assert.ok(first(({ leaf }) => leaf >= 1) < doorShotSeconds(id) - 2.5, `${name} 引いた画でもまだ開いている`);
  }
  assert.equal(doorPhase(Object.assign(createDoorState(), { command: "open", holdS: DOOR_HOLD_S })), "opening", "押したことが、すぐにボタンに出ない");
});

test("待っているあいだに閉めると、扉は動かずに閉まったままになる", () => {
  const doors = Object.assign(createDoorState(), { command: "open", holdS: DOOR_HOLD_S });
  stepDoors(doors, 0.5);
  doors.command = "closed";
  assert.equal(doorPhase(doors), "closed");
  stepDoors(doors, 0.5);
  assert.deepEqual(doors, createDoorState());
});

test("ステップの光は先頭のステップが出るあいだ点き、車の屋根より上へ出る前に消える", () => {
  for (const [name, id] of SHAPES) {
    for (const t of framesOf(id)) if (doorShotAt(id, t).eye[2] > 3) assert.equal(doorShotLight(id, t), 0, `${name} ${t.toFixed(1)} 秒で光が残る`);
    if (id.startsWith("shibuya")) continue;
    for (const { t } of doorsAt(true).filter(({ step }) => step > 0 && step < 1)) assert.equal(doorShotLight(id, t), 1, `${name} ステップが出るときに点いていない`);
  }
});

/** 画面の下の3分の1は、運転の計器が重なる。 */
const CONTROLS_TOP = -1 / 3;
test("三軒茶屋の安全地帯に立つ鉄の柱は、すぐ目の前には写らない", () => {
  const document = JSON.parse(readFileSync(new URL("../../../content/tamaden-1969/data/world/safety-zone-1969.json", import.meta.url), "utf8"));
  const poles = findKey(document, "islandPoleByStop");
  for (const [id, pole] of Object.entries(poles)) {
    const stop = STOPS.find((candidate) => candidate.id === id);
    for (const side of islandSidesFor(stop)) {
      const span = islandSpanFor(stop, side);
      const ahead = Math.abs((side > 0 ? span.to : span.from) - stopCentreFor(stop, side)) - pole.fromDepartEnd_m;
      // 柱は島の幅の真ん中に立つ。島は、車体のいちばん広い所から決めた分だけ離れて始まる（safetyZones.ts）。
      const lateral = BODY_MAX_HALF_WIDTH + document.safetyZone.clearanceFromBodyM.value + islandWidthFor(stop) / 2;
      // 先頭の戸口の脇から振り返るので、柱はカメラの横に来る。運転の計器より上の画に入らなければ、近くてもよい。
      for (const [name, id, aspect] of STREET) for (const t of framesOf(id)) {
        const shot = doorShotAt(id, t);
        const awayM = Math.hypot(shot.eye[0] - ahead, shot.eye[1] - lateral);
        assert.ok(awayM > 0.4, `${stop.id} の柱まで ${awayM.toFixed(2)} m（${t.toFixed(1)} 秒）`);
        if (awayM > 2.5) continue;
        for (let up = 0; up <= 6; up += 0.25) {
          const at = onScreen(shot, [ahead, lateral, up], aspect);
          assert.ok(!at || Math.abs(at[0]) > 1 || at[1] > 1 || at[1] < CONTROLS_TOP, `${stop.id} の柱が ${name} ${t.toFixed(1)} 秒に、目の前 ${awayM.toFixed(2)} m で画に入る`);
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
