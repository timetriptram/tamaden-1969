import test from "node:test";
import assert from "node:assert/strict";

import {
  defaultPassengerSeat,
  fromBodyFrame,
  isWalkable,
  nearestSeat,
  PASSENGER_SEATED_EYE_Y,
  PASSENGER_STANDING_EYE_Y,
  passengerViewDirection,
  stickAxis,
  stepToward,
  walkStep,
  toBodyFrame,
} from "../../../content/tamaden-1969/runtime/passengerView.ts";
import { D_VEH_EYE, SIDE_WINDOW_CENTER_Y, SIDE_WINDOW_CLEAR_HEIGHT } from "../../../content/tamaden-1969/runtime/deha200Geometry.ts";

test("座った目は客窓の高さの中、立った目は運転士の目とほぼ同じ高さ", () => {
  const sill = SIDE_WINDOW_CENTER_Y - SIDE_WINDOW_CLEAR_HEIGHT / 2;
  const head = SIDE_WINDOW_CENTER_Y + SIDE_WINDOW_CLEAR_HEIGHT / 2;
  assert.ok(PASSENGER_SEATED_EYE_Y > sill + 0.2 && PASSENGER_SEATED_EYE_Y < head - 0.2);
  assert.ok(Math.abs(PASSENGER_STANDING_EYE_Y - D_VEH_EYE.y) < 0.05);
});

test("第2車体は第1車体を連接中心まわりに180°回したもの", () => {
  const front = toBodyFrame(0.3, -7);
  const rear = toBodyFrame(-0.3, 7);
  assert.equal(front.body, "front");
  assert.equal(rear.body, "rear");
  assert.ok(Math.abs(front.station - rear.station) < 1e-9);
  assert.ok(Math.abs(front.x - rear.x) < 1e-9);
  assert.deepEqual(fromBodyFrame(rear), { X: -0.3, Z: 7 });
});

test("通路・渡り板は歩け、運転台・座席の上・壁の外は歩けない", () => {
  assert.ok(isWalkable(0, -7));
  assert.ok(isWalkable(0, 0));
  assert.ok(isWalkable(0, 7));
  assert.ok(!isWalkable(0.8, 0), "渡り板の外");
  assert.ok(!isWalkable(-0.5, -10), "運転台");
  assert.ok(!isWalkable(0.9, -7.5), "乗客側の座席の上");
  assert.ok(!isWalkable(1.3, -4), "壁の外");
});

test("通路を前位車から後位車まで歩き通せる", () => {
  let pose = { X: 0, Z: -8 };
  for (let i = 0; i < 400; i += 1) {
    pose = stepToward(pose, { X: 0, Z: 8 }, 0.1);
    if (pose.arrived) break;
  }
  assert.ok(Math.abs(pose.Z - 8) < 1e-6);
});

test("席の近くでは、その席の前の通路に立ち、向かいの窓を向いて座れる", () => {
  const seat = nearestSeat(0.3, -7.5);
  assert.ok(seat);
  assert.equal(seat.side, 1, "乗客側（+X）の席がいちばん近い");
  assert.ok(isWalkable(seat.aisle.X, seat.aisle.Z));
  assert.ok(Math.abs(seat.facingYaw + Math.PI / 2) < 1e-9, "前位車の乗客側（+X）の席は −X を向く");
  const rearSeat = nearestSeat(-0.3, 7.5);
  assert.ok(rearSeat);
  assert.equal(rearSeat.body, "rear");
  assert.ok(Math.abs(rearSeat.facingYaw - Math.PI / 2) < 1e-9, "後位車の同じ席は列車localで +X を向く");
  assert.equal(nearestSeat(0, 0), null, "渡り板の上には席が無い");
});

test("スティックの遊びは中心の15%で、倒しきれば1", () => {
  assert.equal(stickAxis(0.1), 0);
  assert.equal(stickAxis(-1.4), -1);
  assert.ok(stickAxis(0.5) > 0.4 && stickAxis(0.5) < 0.5);
});

test("スティック：前に倒すと向いている方へ歩き、左右で回り、後ろはゆっくり下がる", () => {
  const start = { X: 0, Z: -6 };
  const ahead = walkStep(start, 0, 1, 0, 1);
  assert.ok(Math.abs(ahead.Z - (-6 - 1.1)) < 1e-9, "前（−Z）へ1秒で1.1 m");
  const back = walkStep(start, 0, -1, 0, 1);
  assert.ok(Math.abs(back.Z - (-6 + 0.66)) < 1e-9, "後ろは前の6割");
  const turned = walkStep(start, 0, 0, 1, 1);
  assert.ok(Math.abs(turned.yaw - Math.PI / 2) < 1e-9, "右へ倒しきると1秒で90°");
  assert.deepEqual({ X: turned.X, Z: turned.Z }, start, "回るだけでは動かない");
});

test("スティック：横を向いて歩いても座席の前で止まり、通路から出ない", () => {
  let pose = { X: 0, Z: -6, yaw: Math.PI / 2 };
  for (let i = 0; i < 100; i += 1) pose = walkStep(pose, pose.yaw, 1, 0, 0.05);
  assert.ok(isWalkable(pose.X, pose.Z));
  assert.ok(pose.X > 0.2 && pose.X < 1, `座席の前で止まる（x ${pose.X.toFixed(2)}）`);
});

test("入ったときは進行方向の先頭の車体に座り、前寄りを向く", () => {
  const forward = defaultPassengerSeat(1);
  assert.equal(forward.seat.body, "front");
  const view = passengerViewDirection(forward.yaw, 0);
  assert.ok(view.z < 0, "前（−Z）寄りを向く");
  const back = defaultPassengerSeat(-1);
  assert.equal(back.seat.body, "rear");
  assert.ok(passengerViewDirection(back.yaw, 0).z > 0);
});
