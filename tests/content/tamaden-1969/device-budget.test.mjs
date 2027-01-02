import assert from "node:assert/strict";
import test from "node:test";

import { QUALITY_TRIAL_KEY, chooseQualityForReload, chooseQualityWhileLoading, holdQuality, noteQualityTrial, qualityToReturnTo, settleQualityTrialOnOpen, DEVICE_KIND_STEPS, deviceKindForScreen, deviceKindStepsForScreen, deviceKindStore, pixelRatioFor, readsLandmarkAlone } from "../../../content/tamaden-1969/runtime/deviceBudget.ts";

// 画面の大きさは CSS の画素。iPad 11インチの横置き 1194×834・DPR 2、iPhone 393×852・DPR 3、
// Mac の窓 1512×945・DPR 2。

test("PC は今までと同じく、画面の画素比と 1.5 の小さい方で描く", () => {
  assert.equal(pixelRatioFor("pc", 2, 1194, 834), 1.5);
  assert.equal(pixelRatioFor("pc", 3, 393, 852), 1.5);
  assert.equal(pixelRatioFor("pc", 1, 1920, 1080), 1);
});

test("タブレットは描く画素を約 160万に収め、iPad 11インチの横置きで約 1.25 倍になる", () => {
  const ratio = pixelRatioFor("tablet", 2, 1194, 834);
  assert.ok(Math.abs(ratio - 1.267) < 0.01, `ratio ${ratio}`);
  assert.ok(1194 * 834 * ratio * ratio <= 1_600_000 + 1);
});

test("iPhone で描く画素は、「標準」が約 50万、「軽さ優先」が約 35万", () => {
  for (const [kind, budget] of [["phone", 500_000], ["light", 350_000]]) for (const [w, h] of [[393, 852], [440, 956]]) {
    const ratio = pixelRatioFor(kind, 3, w, h);
    assert.ok(Math.abs(w * h * ratio * ratio - budget) < 1, `${kind} ${w}×${h} ratio ${ratio}`);
  }
});

test("段は左から、描く画素が減らない順に並ぶ", () => {
  for (const [dpr, w, h] of [[3, 393, 852], [2, 1194, 834], [2, 1512, 945], [1, 1920, 1080]]) {
    const ratios = DEVICE_KIND_STEPS.map((kind) => pixelRatioFor(kind, dpr, w, h));
    assert.deepEqual(ratios, ratios.toSorted((a, b) => a - b));
  }
});

test("画面が小さく上限に届かないときは、種類によらず PC と同じ", () => {
  assert.equal(pixelRatioFor("tablet", 2, 600, 400), 1.5);
  assert.equal(pixelRatioFor("phone", 1, 320, 568), 1);
});

test("始めの段は画面の大きさだけで決まり、縦でも横でも同じになる", () => {
  // iPhone SE・iPhone 16 Pro Max・大きい Android
  for (const [w, h] of [[375, 667], [440, 956], [480, 1067]]) {
    assert.equal(deviceKindForScreen(w, h), "light");
    assert.equal(deviceKindForScreen(h, w), "light");
  }
  // iPad mini・iPad 11インチ・iPad 13インチ
  for (const [w, h] of [[744, 1133], [834, 1194], [1032, 1376]]) {
    assert.equal(deviceKindForScreen(w, h), "tablet");
    assert.equal(deviceKindForScreen(h, w), "tablet");
  }
  // 大きい画面の PC も「高画質」から。画面の大きさでは性能が分からない（MacBook Air 13インチ・フル HD・4K）
  for (const [w, h] of [[1470, 956], [1920, 1080], [3840, 2160]]) assert.equal(deviceKindForScreen(w, h), "tablet");
  // 大きさが取れないときは「高画質」
  assert.equal(deviceKindForScreen(0, 0), "tablet");
});

test("スマホには「最高画質」を出さず、タブレットと PC には全部の段を出す。始めの段は、どちらでも出ている物の中にある", () => {
  // iPhone SE・iPhone 16 Pro Max・大きい Android
  for (const [w, h] of [[375, 667], [440, 956], [480, 1067]]) for (const size of [[w, h], [h, w]]) {
    const steps = deviceKindStepsForScreen(...size);
    assert.ok(!steps.includes("pc"));
    assert.deepEqual([...steps, "pc"], DEVICE_KIND_STEPS);
    assert.ok(steps.includes(deviceKindForScreen(...size)));
  }
  // iPad mini・小さいノート PC・4K・大きさが取れないとき
  for (const size of [[744, 1133], [1366, 768], [3840, 2160], [0, 0]]) assert.deepEqual(deviceKindStepsForScreen(...size), DEVICE_KIND_STEPS);
});

test("1棟ずつの写真を減らすのは「最高画質」のほかの段で、線路際と、くぐる棟と、奥の塔は残す", () => {
  const back = { lateralM: 90, wallM: 80, heightM: 15 };
  assert.ok(readsLandmarkAlone("pc", back));
  for (const kind of ["tablet", "phone", "light"]) {
    assert.ok(!readsLandmarkAlone(kind, back));
    assert.ok(!readsLandmarkAlone(kind, { ...back, heightM: null }));
    assert.ok(readsLandmarkAlone(kind, { lateralM: 30, wallM: 20, heightM: 15 }));
    assert.ok(readsLandmarkAlone(kind, { ...back, portal: true }));
    assert.ok(readsLandmarkAlone(kind, { lateralM: 107, wallM: 95, heightM: 88 }));
    // 重心は遠くても、壁が軌道のそばに来る大きな棟
    assert.ok(readsLandmarkAlone(kind, { lateralM: 85, wallM: 36, heightM: 19 }));
  }
});

test("遠景用の形を読めないブラウザでは、代わりに立つ物が無いので、奥の棟も1棟ずつ読む", (t) => {
  const { DecompressionStream } = globalThis;
  delete globalThis.DecompressionStream;
  t.after(() => { globalThis.DecompressionStream = DecompressionStream; });
  assert.ok(readsLandmarkAlone("phone", { lateralM: 90, wallM: 80, heightM: 15 }));
});

/** 前に選んだ物が残っている端末で、開き直したときの段。 */
const openWith = async (saved, [width, height] = [834, 1194]) => {
  globalThis.window = { localStorage: { getItem: (key) => saved[key] ?? null }, screen: { width, height } };
  const fresh = await import(`../../../content/tamaden-1969/runtime/deviceBudget.ts?saved=${encodeURIComponent(JSON.stringify([saved, width]))}`);
  return fresh.deviceKindStore.get().kind;
};

test("スマホで「最高画質」を選んでいた人は「高画質」になり、ほかの段と、大きい画面の「最高画質」はそのまま", async (t) => {
  t.after(() => { delete globalThis.window; });
  const phone = [393, 852];
  assert.equal(await openWith({ "tamaden1969.qualityStep": "pc" }, phone), "tablet");
  assert.equal(await openWith({ "tamaden1969.deviceKind": "pc" }, phone), "tablet");
  for (const kind of ["light", "phone", "tablet"]) assert.equal(await openWith({ "tamaden1969.qualityStep": kind }, phone), kind);
  assert.equal(await openWith({ "tamaden1969.qualityStep": "pc" }), "pc");
});

test("段が3つだった版でいちばん軽い段を選んだ人は、いちばん軽い段のまま。選び直した物はそれより先に効く", async (t) => {
  t.after(() => { delete globalThis.window; });
  assert.equal(await openWith({ "tamaden1969.deviceKind": "phone" }), DEVICE_KIND_STEPS[0]);
  assert.equal(await openWith({ "tamaden1969.deviceKind": "pc" }), "pc");
  assert.equal(await openWith({ "tamaden1969.deviceKind": "phone", "tamaden1969.qualityStep": "phone" }), "phone");
  assert.equal(await openWith({ "tamaden1969.qualityStep": "知らない段" }), "tablet");
});

test("固まるのを待つ仕事は、最後に選んだ段で1度だけ走り、固まったあとはその場で走る", () => {
  const seen = [];
  deviceKindStore.choose("phone");
  deviceKindStore.whenLocked((kind) => seen.push(["先", kind]));
  deviceKindStore.choose("pc");
  assert.deepEqual(seen, []);
  deviceKindStore.lock();
  deviceKindStore.lock();
  deviceKindStore.whenLocked((kind) => seen.push(["後", kind]));
  assert.deepEqual(seen, [["先", "pc"], ["後", "pc"]]);
});

// 走り出したあとに画質を替える（読み直す）ときの守り。置き場は Map で代える。
const fakeStore = () => {
  const map = new Map();
  return { getItem: (key) => map.get(key) ?? null, setItem: (key, value) => { map.set(key, String(value)); }, removeItem: (key) => { map.delete(key); } };
};
const QUALITY_KEY = "tamaden1969.qualityStep";

test("重い段へ替えたあと、閉じずに落ちて開き直されたら、替える前の段へ戻す", () => {
  const session = fakeStore(), local = fakeStore();
  chooseQualityForReload(session, local, "light", "tablet");
  assert.equal(local.getItem(QUALITY_KEY), "tablet");
  // 読み直して開いた1回目：替えた段で始まる。
  assert.equal(settleQualityTrialOnOpen(session, local), null);
  assert.equal(local.getItem(QUALITY_KEY), "tablet");
  // 普通に閉じないまま、また開いた：落ちた。
  assert.equal(settleQualityTrialOnOpen(session, local), "light");
  assert.equal(local.getItem(QUALITY_KEY), "light");
  // 戻したあとは、何度開いてもそのまま。
  assert.equal(settleQualityTrialOnOpen(session, local), null);
  assert.equal(local.getItem(QUALITY_KEY), "light");
});

test("重い段へ替えて、隠れている間に捨てられた・普通に閉じた・リセットしたときは、替えた段のまま", () => {
  const session = fakeStore(), local = fakeStore();
  chooseQualityForReload(session, local, "phone", "tablet");
  settleQualityTrialOnOpen(session, local);
  noteQualityTrial(session, false);
  assert.equal(settleQualityTrialOnOpen(session, local), null);
  assert.equal(local.getItem(QUALITY_KEY), "tablet");
  // そのあと見えている間に落ちたら、替える前の段へ戻す。
  assert.equal(settleQualityTrialOnOpen(session, local), "phone");
});

test("隠れてから戻ってきて、見えている間に落ちたら、替える前の段へ戻す", () => {
  const session = fakeStore(), local = fakeStore();
  chooseQualityForReload(session, local, "light", "phone");
  settleQualityTrialOnOpen(session, local);
  noteQualityTrial(session, false);
  noteQualityTrial(session, true);
  assert.equal(settleQualityTrialOnOpen(session, local), "light");
});

test("読み込みの画面で重い段を選んで落ちたら、開いたときの段へ戻す。選び直しても戻る先は変わらない", () => {
  const session = fakeStore(), local = fakeStore();
  chooseQualityWhileLoading(session, local, "light", "phone");
  chooseQualityWhileLoading(session, local, "light", "tablet");
  assert.equal(local.getItem(QUALITY_KEY), "tablet");
  assert.equal(settleQualityTrialOnOpen(session, local), "light");
  assert.equal(local.getItem(QUALITY_KEY), "light");
  // 重い段を選んでから元へ戻したら、印は残さない。
  chooseQualityWhileLoading(session, local, "light", "tablet");
  chooseQualityWhileLoading(session, local, "light", "light");
  assert.equal(session.getItem(QUALITY_TRIAL_KEY), null);
  // 印が無ければ、見え隠れしても何も書かない。
  noteQualityTrial(session, true);
  assert.equal(session.getItem(QUALITY_TRIAL_KEY), null);
});

test("試しの段で開いた読み込みの画面で、軽い段を選んでから重い段へ戻しても、落ちたら始めの段へ戻す", () => {
  const session = fakeStore(), local = fakeStore();
  chooseQualityForReload(session, local, "light", "phone");
  settleQualityTrialOnOpen(session, local);
  const returnTo = qualityToReturnTo(session, "phone");
  assert.equal(returnTo, "light");
  chooseQualityWhileLoading(session, local, returnTo, "light");
  chooseQualityWhileLoading(session, local, returnTo, "phone");
  assert.equal(settleQualityTrialOnOpen(session, local), "light");
});

test("開き直せなかったら、画質も、前の試しの印も、替える前のまま", () => {
  const session = fakeStore(), local = fakeStore();
  chooseQualityForReload(session, local, "light", "phone");
  settleQualityTrialOnOpen(session, local);
  const putBack = holdQuality(session, local);
  chooseQualityForReload(session, local, "phone", "tablet");
  putBack();
  assert.equal(local.getItem(QUALITY_KEY), "phone");
  assert.equal(settleQualityTrialOnOpen(session, local), "light");
  // 何も選んでいなかった人は、何も無い形へ戻る。
  const first = fakeStore(), firstLocal = fakeStore();
  const undo = holdQuality(first, firstLocal);
  chooseQualityForReload(first, firstLocal, "light", "phone");
  undo();
  assert.equal(first.getItem(QUALITY_TRIAL_KEY), null);
  assert.equal(firstLocal.getItem(QUALITY_KEY), null);
});

test("軽い段へ替えたときは印を付けず、落ちても重い段へは戻さない", () => {
  const session = fakeStore(), local = fakeStore();
  chooseQualityForReload(session, local, "light", "tablet");
  settleQualityTrialOnOpen(session, local);
  chooseQualityForReload(session, local, "tablet", "light");
  assert.equal(session.getItem(QUALITY_TRIAL_KEY), null);
  settleQualityTrialOnOpen(session, local);
  assert.equal(settleQualityTrialOnOpen(session, local), null);
  assert.equal(local.getItem(QUALITY_KEY), "light");
});
