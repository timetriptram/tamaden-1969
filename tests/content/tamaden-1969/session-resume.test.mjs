import assert from "node:assert/strict";
import test from "node:test";
import {
  DEVICE_LOST_RELOAD_GAP_MS,
  RESUME_MAX_AGE_MS,
  clearResume,
  prepareDeviceLostReload,
  readResume,
  saveResume,
} from "../../../content/tamaden-1969/runtime/sessionResume.ts";

const memoryStorage = () => {
  const items = new Map();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => { items.set(key, String(value)); },
    removeItem: (key) => { items.delete(key); },
  };
};
const state = (saved_ms) => ({ scenarioId: "tamaden-2025", distance_m: 2400, direction: -1, cameraMode: "cab", saved_ms });

test("閉じずに落ちたら、書いておいた所へ戻す", () => {
  const storage = memoryStorage();
  saveResume(storage, state(1000));
  assert.deepEqual(readResume(storage, 2000), state(1000));
});

test("普通に閉じたら戻さない", () => {
  const storage = memoryStorage();
  saveResume(storage, state(1000));
  clearResume(storage);
  assert.equal(readResume(storage, 2000), null);
});

test("古すぎる記録では戻さない", () => {
  const storage = memoryStorage();
  saveResume(storage, state(1000));
  assert.equal(readResume(storage, 1000 + RESUME_MAX_AGE_MS + 1), null);
});

test("壊れた記録は無視する", () => {
  const storage = memoryStorage();
  storage.setItem("tamaden:resume", "{not json");
  assert.equal(readResume(storage, 0), null);
  storage.setItem("tamaden:resume", JSON.stringify({ scenarioId: "tamaden-1969" }));
  assert.equal(readResume(storage, 0), null);
});

test("GPU を失ったら読み直す。読み直してすぐまた失ったら、もう読み直さない", () => {
  const storage = memoryStorage();
  assert.equal(prepareDeviceLostReload(storage, state(10_000), 10_000), true);
  assert.equal(readResume(storage, 10_500).distance_m, 2400);
  // 読み直したあとも走りながら書き続ける。読み直した時刻は残る。
  saveResume(storage, { ...state(20_000), distance_m: 2600 });
  assert.equal(prepareDeviceLostReload(storage, state(30_000), 30_000), false);
  // 間が空けば、また読み直してよい。
  const later = 10_000 + DEVICE_LOST_RELOAD_GAP_MS + 1;
  assert.equal(prepareDeviceLostReload(storage, state(later), later), true);
});
