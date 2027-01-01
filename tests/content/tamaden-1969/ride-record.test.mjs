import assert from "node:assert/strict";
import test from "node:test";
import {
  LOADING_MARKS, VISIT_GAP_MS, addPlayed, createStopWatch, FAILURES, loadingMarks, openVisit, readRideMessage, rideDevice, rideSource, saveVisit, screenSize, takeUnsent,
} from "../../../content/tamaden-1969/runtime/rideRecord.ts";
import { DEVICE_KIND_STEPS } from "../../../content/tamaden-1969/runtime/deviceBudget.ts";
import { loadSegments } from "../../../content/tamaden-1969/runtime/loadingProgress.ts";
import { DOWN, UP, stopWithinWindow } from "../../../content/tamaden-1969/runtime/runDirection.ts";
import { stopCentreFor } from "../../../content/tamaden-1969/runtime/safetyZoneLayout.ts";
import { ROUTE_LENGTH, STOPS } from "../../../content/tamaden-1969/runtime/tamadenRoute.ts";
import { dayInJapan, onRequestPost } from "../../../site/functions/ride.ts";

const memoryStorage = () => {
  const items = new Map();
  return { getItem: (key) => items.get(key) ?? null, setItem: (key, value) => { items.set(key, String(value)); } };
};
const ride = (watch, fromM, toM, direction) => {
  const reached = [];
  const step = (centreM) => {
    const mark = watch.step({ centreM, direction, stopId: stopWithinWindow(centreM, direction)?.stop.id ?? null });
    if (mark && !reached.includes(mark[1])) reached.push(mark[1]);
  };
  const stepM = 20 * Math.sign(toM - fromM);
  for (let m = fromM; (toM - m) * stepM > 0; m += stepM) step(m);
  step(toM);
  return reached;
};

test("渋谷から三軒茶屋まで走って戻ると、始発のほかの停留場に1つずつ届く", () => {
  const watch = createStopWatch();
  assert.deepEqual(ride(watch, 0, ROUTE_LENGTH, DOWN), STOPS.slice(1).map((stop) => `outbound/${stop.id}`));
  assert.deepEqual(ride(watch, ROUTE_LENGTH, 0, UP), STOPS.slice(0, -1).reverse().map((stop) => `inbound/${stop.id}`));
});

test("停留場へ直に移っただけでは届いた事にせず、そこから走った先だけを数える", () => {
  const watch = createStopWatch();
  ride(watch, 0, 40, DOWN);
  const placed = stopCentreFor(STOPS[2], DOWN);
  assert.deepEqual(ride(watch, placed, stopCentreFor(STOPS[3], DOWN), DOWN), [`outbound/${STOPS[3].id}`]);
});

test("届く停留場の名前は、受ける側の決まりに通る", () => {
  for (const stop of STOPS) assert.ok(readRideMessage({ from: "", device: "mac", browser: "safari", marks: [["stop", `outbound/${stop.id}`]] }));
});

test("走り出したときの段の名前は、どれも受ける側の決まりに通る", () => {
  for (const kind of DEVICE_KIND_STEPS) for (const backend of ["webgpu", "webgl2"]) {
    assert.ok(readRideMessage({ from: "", device: "iphone", browser: "safari", marks: [["started", `${backend}/${kind}`]] }), kind);
  }
});

test("読み込みの区切りは起こる順に1度ずつ数え、知らせを取りこぼしても手前の分が入り、受ける側の決まりに通る", () => {
  const ids = loadSegments(1).map((segment) => segment.id);
  const { visit } = openVisit(memoryStorage(), "", 0);
  const sent = ["program", "base", "world", "frame", "frame", "town"].map((id) => takeUnsent(visit, loadingMarks(ids, id)).map((mark) => mark[1]));
  assert.deepEqual(sent, [[], ["base"], [], ["train", "frame"], [], ["town"]]);
  assert.deepEqual(sent.flat(), [...LOADING_MARKS]);
  assert.ok(readRideMessage({ from: "", device: "iphone", browser: "safari", marks: loadingMarks(ids, "town") }));
  assert.deepEqual(loadingMarks(ids, "知らない区間"), []);
});

test("見えたまま終わった訪問の続きは、落ちたと数える。閉じた・裏に回った後は数えない", () => {
  for (const [page, started, crash] of [["visible", true, "crash-riding"], ["visible", false, "crash-loading"], ["hidden", true, null], ["left", true, null]]) {
    const storage = memoryStorage();
    const { visit } = openVisit(storage, "x", 0);
    takeUnsent(visit, [["open", ""]]);
    saveVisit(storage, Object.assign(visit, { page, started }), 1000);
    const again = openVisit(storage, "", 2000);
    assert.equal(again.crash, crash);
    assert.equal(again.visit.from, "x");
    assert.deepEqual(takeUnsent(again.visit, [["open", ""], ["started", "webgpu/phone"]]), [["started", "webgpu/phone"]]);
  }
});

test("画質を替えて読み直しても、走り出したのは1回の訪問で1度だけ数える", () => {
  const storage = memoryStorage();
  const { visit } = openVisit(storage, "", 0);
  assert.equal(takeUnsent(visit, [["started", "webgpu/light"]]).length, 1);
  saveVisit(storage, Object.assign(visit, { page: "left" }), 1000);
  assert.deepEqual(takeUnsent(openVisit(storage, "", 2000).visit, [["open", ""], ["started", "webgpu/phone"]]), [["open", ""]]);
});

test("画面の大きさは持つ向きで変わらず、受ける側の決まりに通り、1つの出来事に1度だけ数える", () => {
  // iPhone 13 mini、画素比に端数のある Android と PC
  for (const [w, h, ratio, size] of [[375, 812, 3, "375x812@3"], [412, 915, 2.625, "412x915@2.63"], [1536, 864, 1.25, "864x1536@1.25"]]) {
    assert.equal(screenSize(w, h, ratio), size);
    assert.equal(screenSize(h, w, ratio), size);
    for (const event of ["open", "started", ...FAILURES]) {
      assert.ok(readRideMessage({ from: "", device: "iphone", browser: "safari", marks: [["screen", `${event}/${size}`]] }), event);
    }
  }
  const { visit } = openVisit(memoryStorage(), "", 0);
  assert.equal(takeUnsent(visit, [["screen", "open/375x812@3"], ["screen", "started/375x812@3"]]).length, 2);
  assert.deepEqual(takeUnsent(visit, [["screen", "open/864x1536@1.25"]]), []);
});

test("間が空いて開いたら、新しい訪問に数える", () => {
  const storage = memoryStorage();
  const { visit } = openVisit(storage, "x", 0);
  saveVisit(storage, visit, 0);
  const again = openVisit(storage, "", VISIT_GAP_MS + 1);
  assert.equal(again.crash, null);
  assert.equal(again.visit.from, "");
});

test("遊んだ時間は区切りごとに1度だけ数え、眠っていた長い間は足さない", () => {
  const { visit } = openVisit(memoryStorage(), "", 0);
  const sent = [];
  for (let s = 0; s < 190; s += 5) sent.push(...takeUnsent(visit, addPlayed(visit, 5)));
  sent.push(...takeUnsent(visit, addPlayed(visit, 3600)));
  assert.deepEqual(sent, [["minutes", "1"], ["minutes", "3"]]);
});

test("来た所は告知の目印を先に取り、無ければ直前のサイトの名前だけを取る", () => {
  assert.equal(rideSource("?from=X", "https://t.co/abc", "own.example"), "x");
  assert.equal(rideSource("?from=a%20b", "https://note.com/someone/n/1?q=2", "own.example"), "note.com");
  assert.equal(rideSource("", "https://own.example/", "own.example"), "");
  assert.equal(rideSource("", "", "own.example"), "");
});

test("Mac を名乗る iPad と、X の中の画面を見分ける", () => {
  const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
  const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)";
  assert.deepEqual(rideDevice(mac, 0, false), { device: "mac", browser: "safari" });
  assert.deepEqual(rideDevice(mac, 5, false), { device: "ipad", browser: "safari" });
  assert.deepEqual(rideDevice(`${iphone} Mobile/15E148 Twitter for iPhone/10.0`, 5, false), { device: "iphone", browser: "in-app" });
  assert.deepEqual(rideDevice(`${iphone} Mobile/15E148`, 5, true), { device: "iphone", browser: "home-screen" });
  assert.deepEqual(rideDevice(`${iphone} CriOS/130.0 Mobile/15E148 Safari/604.1`, 5, false), { device: "iphone", browser: "chrome" });
});

const SITE = "https://timetriptram-tamaden.pages.dev";
const post = async (body, { site = SITE, origin = site } = {}) => {
  const rows = [];
  const statement = (values) => ({ values, bind: (...next) => statement(next) });
  const env = { RIDES: { prepare: () => statement([]), batch: async (items) => { rows.push(...items.map((item) => item.values)); } } };
  const request = new Request(`${site}/ride`, { method: "POST", headers: { origin, "user-agent": "secret-agent", "cf-connecting-ip": "203.0.113.9" }, body: JSON.stringify(body) });
  const { status } = await onRequestPost({ request, env });
  return { status, rows };
};
const message = { from: "x", device: "iphone", browser: "safari", marks: [["open", ""], ["minutes", "3"]] };

test("受ける口は、日と、送られた決まった言葉だけを書く", async () => {
  const { status, rows } = await post(message);
  assert.equal(status, 204);
  assert.deepEqual(rows, [["open", ""], ["minutes", "3"]].map((mark) => [dayInJapan(new Date()), "x", "iphone", "safari", ...mark]));
});

test("受ける口は、決まりに無い値・よそのサイトからの送信を断り、試しに置いた版は数えない", async () => {
  for (const wrong of [
    null, {}, { ...message, from: "名前" }, { ...message, device: "iPhone17,1" }, { ...message, marks: [] },
    { ...message, marks: [["minutes", "4"]] }, { ...message, marks: [["toString", ""]] }, { ...message, marks: [["screen", "open/iPhone13mini"]] }, { ...message, marks: Array(9).fill(["open", ""]) },
  ]) assert.deepEqual(await post(wrong), { status: 400, rows: [] });
  assert.deepEqual(await post(message, { origin: "https://elsewhere.example" }), { status: 403, rows: [] });
  assert.deepEqual(await post(message, { site: "https://abc123.timetriptram-tamaden.pages.dev" }), { status: 204, rows: [] });
});

test("日は日本の日付で分ける", () => {
  assert.equal(dayInJapan(new Date("2026-12-27T14:59:00Z")), "2026-12-27");
  assert.equal(dayInJapan(new Date("2026-12-27T15:00:00Z")), "2026-12-28");
});
