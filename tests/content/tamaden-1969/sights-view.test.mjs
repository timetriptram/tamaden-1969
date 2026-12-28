import test from "node:test";
import assert from "node:assert/strict";

import { readFileSync } from "node:fs";
import { stripProse } from "../../../build/strip-provenance-vite-plugin.ts";
import { swingDelta, swingSeconds } from "../../../content/tamaden-1969/runtime/cameraSwing.ts";
import { createSightNudge, createSightsDirector, nudgeSightPose, SIGHTS, SIGHTS_AUTO_STEP_S, sightCaptionFor, sightPose, sightShotAt } from "../../../content/tamaden-1969/runtime/sightsView.ts";

// 線路を x 軸に沿った直線とみなす（距離程 m → x = -m、横は z）。
const contextAt = (routeM) => ({
  routePoint: (m, lateral) => ({ x: -m, y: 20, z: lateral }),
  groundAt: () => 19,
  center: { x: -routeM, y: 20, z: 1.7 },
  forward: { x: -1, y: 0, z: 0 },
  lateral: { x: 0, y: 0, z: 1 },
});

test("見どころの区間は距離程の順に並ぶ。重ねるのは、同じ区間に置いた構図（手で替える物）だけ", () => {
  let previous = null;
  let previousEnd = -Infinity;
  for (const shot of SIGHTS.shots) {
    assert.ok(shot.fromM < shot.toM, shot.id);
    const sameSpan = previous && shot.fromM === previous.fromM && shot.toM === previous.toM;
    assert.ok(sameSpan || shot.fromM >= previousEnd, `${shot.id} が前の区間と半端に重なる`);
    previous = shot;
    if (shot.moveM) assert.ok(shot.moveM[0] < shot.moveM[1], shot.id);
    assert.ok(shot.eye.length >= 1 && shot.eye.length <= 2, shot.id);
    assert.ok(shot.look.length >= 1 && shot.look.length <= 2, shot.id);
    previousEnd = shot.toM;
  }
});

test("渋谷の停車位置（車体中心 10.75 m）は駅前の見どころ、戻る向きは追尾の構図", () => {
  assert.equal(sightShotAt(10.75, 1)?.id, "shibuya-platform");
  assert.equal(sightShotAt(10.75, -1), null);
  // 構図の並びの先（今は 920 m まで）は追尾の構図。
  assert.equal(sightShotAt(SIGHTS.shots.at(-1).toM + 100, 1), null);
});

test("見る点を電車に置いた構図では、玉電が画面の真ん中に来る", () => {
  // 見る点も街に置いた据え置きの構図（渋谷の停車中）は、電車が動けば外れてよい。
  for (const shot of SIGHTS.shots.filter((s) => s.look.every((anchor) => "train" in anchor))) {
    for (const m of [shot.fromM, (shot.fromM + shot.toM) / 2, shot.toM - 0.01]) {
      const context = contextAt(m);
      const pose = sightPose(shot, m, context);
      const horizontal = Math.hypot(pose.look.x - context.center.x, pose.look.z - context.center.z);
      assert.ok(horizontal <= 15, `${shot.id} @${m}: 見る点が電車から ${horizontal.toFixed(1)} m 離れる`);
    }
  }
});

test("見どころが替わっても、カメラは1コマで跳ばずに移る", () => {
  // 60 コマ/秒。駅前→道玄坂→出口→追尾→首都高… の境を通る。速さを変えると、移りの途中で
  // 電車が据えたカメラの横を通る時機が変わる（8 m/s より速いと、首都高の先に据えた構図から
  // 移る途中で通り過ぎ、回る角度が1周ぶん跳んでいた）。
  for (const speed of [6, 8, 10, 14]) {
    const director = createSightsDirector();
    let previous = null;
    let largest = 0;
    let at = 0;
    for (let m = 10.75; m < 950; m += speed / 60) {
      const pose = director.update(m, 1, contextAt(m), 1 / 60);
      const moved = previous ? Math.hypot(pose.eye.x - previous.eye.x, pose.eye.y - previous.eye.y, pose.eye.z - previous.eye.z) : 0;
      if (moved > largest) [largest, at] = [moved, m];
      previous = pose;
    }
    // 区間の中の動きと移りを合わせても、1コマに数十 cm より大きくは動かない（跳ぶと数十 m）。
    assert.ok(largest < 1.5, `${speed} m/s：${at.toFixed(1)} m で、1コマに ${largest.toFixed(2)} m 跳んだ`);
  }
});

test("手で外した構図は、手を離してもそのまま電車を追い、次の見どころで跳ばずに構図へ戻る", () => {
  const director = createSightsDirector();
  const plain = createSightsDirector();
  const nudge = createSightNudge();
  // 5 m/s。道玄坂上の出口の構図の区間（155 m）に31秒いるので、移り（長くて12秒）が着く。
  const step = 5 / 60;
  let previous = null;
  let largestAfterTouch = 0;
  let touched = false;
  // 道玄坂を横からついていく構図（40〜330 m）で外し、道玄坂上の出口の構図（330 m から）に入る。
  for (let m = 150; m < 485; m += step) {
    if (!touched && m >= 200) {
      Object.assign(nudge, { yaw: 1.2, pitch: 0.3, zoom: 2 });
      touched = true;
      previous = null;
    }
    const pose = director.update(m, 1, contextAt(m), 1 / 60, nudge);
    const base = plain.update(m, 1, contextAt(m), 1 / 60);
    if (touched && previous) largestAfterTouch = Math.max(largestAfterTouch, Math.hypot(pose.eye.x - previous.eye.x, pose.eye.y - previous.eye.y, pose.eye.z - previous.eye.z));
    if (m >= 200 && m < 329) {
      // 外した先：見る点までの距離は2倍のまま。
      const d = Math.hypot(pose.eye.x - pose.look.x, pose.eye.y - pose.look.y, pose.eye.z - pose.look.z);
      const d0 = Math.hypot(base.eye.x - base.look.x, base.eye.y - base.look.y, base.eye.z - base.look.z);
      assert.ok(Math.abs(d / d0 - 2) < 1e-6, `@${m.toFixed(1)}: ${d / d0}`);
      assert.equal(nudge.zoom, 2);
    }
    previous = pose;
  }
  // 見どころに入ったら、ずれは消えている。移りの終わりには、決めた構図と同じ所に居る。
  assert.deepEqual([nudge.yaw, nudge.pitch, nudge.zoom], [0, 0, 1]);
  const m = 485 - step;
  const settled = sightPose(sightShotAt(m, 1), m, contextAt(m));
  assert.ok(Math.hypot(previous.eye.x - settled.eye.x, previous.eye.y - settled.eye.y, previous.eye.z - settled.eye.z) < 0.5);
  // 2倍に引いた先（約 200 m）から、長くて12秒で移る。1コマの動きは小さい（跳ぶと 100 m を超える）。
  assert.ok(largestAfterTouch < 1.5, `1コマで ${largestAfterTouch.toFixed(2)} m 跳んだ`);
});

test("手のずれ：電車に付く構図は見る点のまわりを回り、街に据えた構図はカメラを動かさない", () => {
  const pose = { eye: { x: 0, y: 8, z: 30 }, look: { x: 0, y: 2, z: 0 }, fovDeg: 40 };
  const distance = (p) => Math.hypot(p.eye.x - p.look.x, p.eye.y - p.look.y, p.eye.z - p.look.z);
  const around = nudgeSightPose(pose, { yaw: Math.PI / 2, pitch: 0, zoom: 2 }, true);
  assert.deepEqual(around.look, pose.look);
  assert.ok(Math.abs(distance(around) - 2 * distance(pose)) < 1e-9);
  assert.ok(Math.abs(around.eye.z) < 1e-9 && Math.abs(around.eye.x) > 50, "4分の1周まわる");
  assert.equal(around.fovDeg, 40);
  const turned = nudgeSightPose(pose, { yaw: 0.2, pitch: 0, zoom: 2 }, false);
  assert.deepEqual(turned.eye, pose.eye);
  assert.ok(turned.look.x > 0, "右を向く（北向きの構図で、東が +x）");
  assert.ok(turned.fovDeg > 40 && turned.fovDeg < 80, "引くと画角が広がる");
  assert.equal(nudgeSightPose(pose, { yaw: 0, pitch: 0, zoom: 1 }, true), pose);
});

test("見どころのボタンをもう一度押すと、外した先から今の構図へ跳ばずに戻る", () => {
  const director = createSightsDirector();
  const nudge = createSightNudge();
  const m = 300;
  for (let i = 0; i < 600; i += 1) director.update(m, 1, contextAt(m), 1 / 60, nudge);
  Object.assign(nudge, { yaw: -0.8, zoom: 3 });
  let previous = director.update(m, 1, contextAt(m), 1 / 60, nudge);
  nudge.recentre = true;
  let largest = 0;
  for (let i = 0; i < 900; i += 1) {
    const pose = director.update(m, 1, contextAt(m), 1 / 60, nudge);
    largest = Math.max(largest, Math.hypot(pose.eye.x - previous.eye.x, pose.eye.y - previous.eye.y, pose.eye.z - previous.eye.z));
    previous = pose;
  }
  const settled = sightPose(sightShotAt(m, 1), m, contextAt(m));
  assert.ok(largest < 1.5, `1コマで ${largest.toFixed(2)} m 跳んだ`);
  assert.ok(Math.hypot(previous.eye.x - settled.eye.x, previous.eye.y - settled.eye.y, previous.eye.z - settled.eye.z) < 1e-6);
  assert.equal(nudge.recentre, false);
});

test("同じ区間に重ねた構図は ←・→ で替わり、電車が次の区間に入ると走って決まる構図に戻る", () => {
  const director = createSightsDirector();
  const nudge = createSightNudge();
  const at = (m, step = 0) => {
    nudge.step = step;
    return director.update(m, 1, contextAt(m), 1 / 60, nudge).shot?.id ?? null;
  };
  const [first, second, third, afterDeparture] = SIGHTS.shots;
  assert.deepEqual([first.fromM, second.fromM, third.fromM], [0, 0, 0], "渋谷に3つ重ねてある");
  assert.equal(at(10.75), first.id);
  assert.equal(at(10.75, 1), second.id);
  assert.equal(at(10.75), second.id, "手で替えた構図は続く");
  assert.equal(at(10.75, 1), third.id);
  assert.equal(at(10.75, -1), second.id);
  assert.equal(at(10.75, -1), first.id);
  assert.equal(at(10.75, -1), first.id, "端では動かない");
  assert.equal(at(10.75, 1), second.id);
  // 発車して次の区間へ。手で替えていても、走って決まる構図になる。
  assert.equal(at(first.toM + 1), afterDeparture.id);
  assert.equal(nudge.step, 0);
});

test("画面に出す名前は日本語と英語の両方があり、史料写真の番号を含まない", () => {
  for (const shot of SIGHTS.shots) {
    for (const edition of ["1969", "2025"]) {
      const caption = sightCaptionFor(shot, edition);
      if (!caption) continue;
      assert.ok(caption.ja.length > 0 && caption.en.length > 0, `${shot.id} ${edition}`);
      // 写真の番号は公開の画面に出さない（出所の台帳は公開時に外す）。
      assert.doesNotMatch(`${caption.ja} ${caption.en} ${shot.name}`, /\d{4}/, `${shot.id} ${edition}`);
    }
  }
  assert.equal(sightCaptionFor(SIGHTS.shots.find((s) => s.id === "expressway-ahead"), "1969").ja, "玉川通り");
});

test("見どころの名前は、配る JS で注記を取り除いたあとも残る", () => {
  const raw = JSON.parse(readFileSync(new URL("../../../content/tamaden-1969/data/sights.json", import.meta.url), "utf8"));
  const shipped = stripProse(raw);
  for (const shot of raw.shots) {
    if (!shot.title) continue;
    const kept = shipped.shots.find((s) => s.id === shot.id);
    assert.deepEqual(kept.title, shot.title, shot.id);
  }
});

test("半周の回り込みは電車の右側（横が負）を通り、およそ10秒かける", () => {
  // 後ろ（0）→前（π）も、前→後ろも、途中は角度 -π/2（右）を通る。
  assert.equal(swingDelta(0, Math.PI), -Math.PI);
  assert.equal(swingDelta(Math.PI, 0), Math.PI);
  assert.ok(Math.abs(swingDelta(0.2, -0.3) + 0.5) < 1e-9, "小さく回るときは近い向き");
  assert.equal(swingSeconds(Math.PI), 10);
  assert.equal(swingSeconds(0.1), 3, "少しずらすだけでも最短の長さはかける");
});

test("道の先に据えた構図から後ろで追う構図へは、電車の右側を回り込み、ゆっくり始まってゆっくり着く", () => {
  // 首都高を道の先から見る構図（据え置き、電車の前）から、脇の後ろで見上げる構図へ（800 m）。
  const [ahead, behind] = ["expressway-ahead", "expressway-look-up"].map((id) => SIGHTS.shots.find((s) => s.id === id));
  assert.equal(ahead.toM, behind.fromM);
  const director = createSightsDirector();
  const speed = 6; // m/s
  const dt = 1 / 60;
  const samples = [];
  for (let m = ahead.fromM + 10; m < behind.toM; m += speed * dt) {
    const context = contextAt(m);
    const pose = director.update(m, 1, context, dt);
    if (m < behind.fromM) continue;
    // 電車から見た位置（前後・横）。横は context.lateral（+z）で、右は負。
    samples.push({ m, x: pose.eye.x, z: pose.eye.z, along: -(pose.eye.x - context.center.x), lateral: pose.eye.z - context.center.z, blend: pose.blend });
  }
  assert.ok(samples[0].along > 0 && samples.at(-1).along < 0, "前から後ろへ移る");
  const moving = samples.filter((s) => s.blend < 1);
  const seconds = moving.length * dt;
  assert.ok(seconds >= 7 && seconds <= 12, `回り込みに ${seconds.toFixed(1)} 秒`);
  // 真横を通るときは電車の右にいる。
  const abeam = moving.reduce((best, s) => (Math.abs(s.along) < Math.abs(best.along) ? s : best));
  assert.ok(abeam.lateral < -1, `真横で、電車の横 ${abeam.lateral.toFixed(1)} m`);
  // 出だしは街に据わったまま動き出し、着きは電車に付いて止まる。どちらも中ほどより十分に遅い。
  const inStreet = (i) => Math.hypot(moving[i + 1].x - moving[i].x, moving[i + 1].z - moving[i].z);
  const fromTrain = (i) => Math.hypot(moving[i + 1].along - moving[i].along, moving[i + 1].lateral - moving[i].lateral);
  const middle = Math.floor(moving.length / 2);
  assert.ok(inStreet(0) < inStreet(middle) * 0.05, `出だし ${inStreet(0)} / 中ほど ${inStreet(middle)}`);
  assert.ok(fromTrain(moving.length - 2) < fromTrain(middle) * 0.05, `着き ${fromTrain(moving.length - 2)} / 中ほど ${fromTrain(middle)}`);
});

test("遠い電車は、決めた距離で見たときと同じ大きさに写り、近づけば決めた画角になる", () => {
  const shot = {
    id: "kerb", name: "道の脇に据える", fromM: 0, toM: 300,
    eye: [{ routeM: 200, lateralM: -10, aboveGroundM: 1.6 }],
    look: [{ train: { liftM: 2 } }],
    fovDeg: [60, 60],
    holdSizeBeyondM: 35,
  };
  // 画面の縦に入る幅 [m]（見る点の距離で）。電車の写る大きさはこれに反比例する。
  const viewHeightM = (m) => {
    const pose = sightPose(shot, m, contextAt(m));
    const d = Math.hypot(pose.eye.x - pose.look.x, pose.eye.y - pose.look.y, pose.eye.z - pose.look.z);
    return { d, fovDeg: pose.fovDeg, height: 2 * d * Math.tan((pose.fovDeg * Math.PI) / 360) };
  };
  const atLimit = 2 * 35 * Math.tan((60 * Math.PI) / 360);
  // 来るとき（手前 150 m・80 m）も、走り去ったあと（先 60 m）も同じ大きさ。
  for (const m of [50, 120, 260]) {
    const view = viewHeightM(m);
    assert.ok(view.d > 35);
    assert.ok(Math.abs(view.height - atLimit) < 1e-9, `@${m}: ${view.height}`);
  }
  // 目の前を通るときは決めた画角のままで、大きく写る。
  const near = viewHeightM(200);
  assert.equal(near.fovDeg, 60);
  assert.ok(near.height < atLimit);
  // 書いていない構図は、遠くても決めた画角のまま。
  assert.equal(sightPose({ ...shot, holdSizeBeyondM: undefined }, 50, contextAt(50)).fovDeg, 60);
});

test("停車中の渋谷で見どころに入ると、重ねた3つの構図を時間で順に出し、3つ目で止まる", () => {
  const director = createSightsDirector();
  const nudge = createSightNudge();
  const m = 10.75;
  director.enter(sightPose(sightShotAt(m, 1), m, contextAt(m)));
  const seen = [];
  for (let i = 0; i < 60 * 30; i += 1) {
    const { shot } = director.update(m, 1, contextAt(m), 1 / 60, nudge);
    if (seen.at(-1)?.id !== shot?.id) seen.push({ id: shot?.id, s: i / 60 });
  }
  assert.deepEqual(seen.map((x) => x.id), ["shibuya-platform", "shibuya-from-north-high", "shibuya-from-north-west"]);
  assert.ok(Math.abs(seen[1].s - SIGHTS_AUTO_STEP_S[0]) < 0.05 && Math.abs(seen[2].s - SIGHTS_AUTO_STEP_S[1]) < 0.05, JSON.stringify(seen));
});

test("重ねた構図の無い所で見どころに入っても、時間では替えない。手で替えたら時間での替えはやめる", () => {
  const director = createSightsDirector();
  const m = 200;
  director.enter(sightPose(sightShotAt(m, 1), m, contextAt(m)));
  for (let i = 0; i < 60 * 30; i += 1) assert.equal(director.update(m, 1, contextAt(m), 1 / 60).shot?.id, "dogenzaka-side-high");

  const manual = createSightsDirector();
  const nudge = createSightNudge();
  manual.enter(sightPose(sightShotAt(10.75, 1), 10.75, contextAt(10.75)));
  manual.update(10.75, 1, contextAt(10.75), 1 / 60, nudge);
  nudge.step = 1;
  for (let i = 0; i < 60 * 30; i += 1) assert.equal(manual.update(10.75, 1, contextAt(10.75), 1 / 60, nudge).shot?.id, "shibuya-from-north-high");
});
