// 動画の素材を、ブラウザ版と同じ描画のまま1コマずつ書き出す（コマ送り）。
//
//   node content/tamaden-1969/scripts/film-capture.mjs --shots work/film/shots.json
//   node content/tamaden-1969/scripts/film-capture.mjs --shots ... --url http://localhost:3471/ --only shibuya-depart
//
// 画面をそのまま録画すると、重いコマで電車とカメラがガタつく。
// ここでは headless Chrome の中の時計（performance.now と requestAnimationFrame）を
// 差し替え、1コマごとに 1/fps 秒だけ進めて1回描き、撮る。1コマに何秒かかっても、
// 動画の中の時間は一定に進む。運転は 0.02 s の固定 step（simulationStep.ts）なので、
// 同じショット表からは同じ走りが出る。
//
// 街のタイルを読んでいる間と、新しく届いた物を少しずつ出している間（revealGate.ts）は
// 時計を止めたまま描き直して待つ。動画の中では、読み込みの間に街が欠けて見えない。
// 読み込みの非同期の仕事（fetch・setTimeout）は実時間のまま動く。
//
// 描く大きさは画面の大きさ（CSS px）×"scale"（devicePixelRatio、既定 1）。描く側の端末の上限
// （1.5 倍と画素の数、deviceBudget.ts）は、書き出しの間は外す（window.__tamadenFilmPixelRatio）。
// スマホの画面を撮るときは "mobile": true と "scale"（devicePixelRatio、iPhone なら 3）を書く。
//
// 画面の部品（電車の札・カメラの枠・出典・計器・ボタン）は、既定では隠して絵だけを撮る。
// "ui": true にすると、ブラウザ版の画面のまま撮る（ショット表の頭で全体に、ショットごとにも書ける）。
// "seconds": 0 のショットは、1枚の静止画（<out>/<shot>.png）だけを撮る。
//
// ショット表（JSON）：
//   {
//     "width": 3840, "height": 2160, "fps": 60,
//     "shots": [{
//       "id": "shibuya-depart",      // 書き出す先のフォルダ名
//       "warpM": 0,                  // 置く距離程（__tamadenWarp）
//       "camera": "follow",          // cab・passenger・follow・map・fixed
//       "view": "2025 · 35.6574519, 139.6960219 · 標高 33.50 m · 方位 92.88° 俯仰 21.62° 傾き 0.00° · 14.8 mm",
//                                    // 定点の視点の値（画面の「写す」で写した1行）。書けば camera は fixed になる
//       "ui": true,                  // このショットだけ画面の部品を映す／隠す
//       "prerollS": 2,               // 撮る前に回す時間（カメラの追従を落ち着かせる）
//       "seconds": 10,               // 撮る長さ
//       "pose": {                    // 定点を、線路に沿った位置で書く（Halo Visual と同じ書き方）。
//         "eye": { "routeM": 728, "lateralM": 5, "aboveRailM": 1.4 },   // 視点の値に直してから据えるので、
//         "lookAt": { "routeM": 765, "lateralM": 0, "aboveRailM": 7 },  // 画面の定点と同じ入口を通る
//         "verticalFovDeg": 48
//       },
//       "edition": "2025",           // 撮り始めの年代
//       "actions": [                 // 撮り始めからの秒（負なら preroll の中）でする操作
//         { "at": 0, "key": "p" },                       // キーを押す
//         { "at": 0.5, "key": "ArrowUp", "repeat": 3 },
//         { "at": 8, "era": "1969" },                    // 年代のボタンを押す
//         { "at": 8.5, "viewMenu": true },               // 視点の一覧を開く（false で閉じる）
//         { "at": 8.8, "sightAid": "透過" },             // 透過ビューのボタン（線画・透過）を押す
//         { "at": 9, "drag": [0, 120], "over": 1.5 },    // 画面をマウスで引いて見回す（px、over 秒かけて）
//         { "at": 9, "wheel": 120, "repeat": 3 },        // ホイールを回す（追尾は正で引く）
//         { "at": 16, "camera": "passenger" }            // 視点のボタンで一覧を開き、0.4 秒あとに選ぶ
//       ]
//     }]
//   }
//
// 記録を流し直す（2026-11-16）：
//   node content/tamaden-1969/scripts/film-capture.mjs --tape ~/Downloads/tamaden-rec-20261116-2130.json
//   （--output-width 3840 が既定。--fps 60）
// 画面の右上のメニュー → ツール → 映画のカメラで記録した JSON（runtime/filmTape.ts）を渡す。記録した画面の
// 大きさ（CSS px）のまま、画素比を output-width / 記録の幅にして描くので、画面の部品は Mac で見たのと同じ
// 大きさで、絵は 4K の細かさになる。運転は記録どおりに進め、カメラは記録どおりに据え、マウス・ホイール・
// キーは同じ時刻に同じ所へ送る。押した所には、指が触れたような丸を出す。記録を始めてメニューを閉じた所から、
// 止めるためにメニューを開いた所までを撮る。書き出しは <out>/tape/000001.png … と <out>/tape.mov。
//
// 書き出し：<out>/<shot>/000001.png …、<out>/<shot>/sim.jsonl（コマごとの速度・距離程。
// 音をあとで作り直すのに使う）、<out>/manifest.json。ffmpeg があれば <out>/<shot>.mov
// （ProRes 422 HQ）も作り、作れたらコマの PNG は消す（4K 60 fps の PNG は1分で 10 GB を超える。
// 同じショット表・記録から同じ走りが出るので、要るときは流し直す）。コマを残すときは --keep-frames。
// 結果は main の作業ツリーの work/film/ の下（git の対象外）。worktree で撮っても、worktree を外すときに
// 一緒に消えないよう、main の側に書く。--out で変えられる。
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { focalLengthForFov, formatViewpoint, viewpointFromCamera } from "../runtime/viewpoint.ts";

const argv = process.argv.slice(2);
const option = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : fallback;
};
const SHOTS_PATH = option("shots", null);
const TAPE_PATH = option("tape", null);
if (!SHOTS_PATH && !TAPE_PATH) throw new Error("--shots <ショット表の JSON> か --tape <撮影の記録の JSON> を渡す");
const APP_URL = option("url", "http://localhost:3000/");
const CDP_PORT = Number(option("port", 9517));
const CHROME = option("chrome", `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell`);
const ONLY = option("only", null)?.split(",") ?? null;
const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "").replace(/^(\d{8})/, "$1-");
/** main の作業ツリー（worktree からでも、共通の .git の親）。git が無ければ今のフォルダ。 */
const mainCheckout = (() => {
  const r = spawnSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8" });
  return r.status === 0 ? dirname(r.stdout.trim()) : ".";
})();
const OUT = option("out", join(mainCheckout, "work", "film", stamp));
const KEEP_FRAMES = argv.includes("--keep-frames");
/** 読み込みを待つ上限（実時間）。超えたら欠けたまま撮り、manifest に残す。 */
const SETTLE_LIMIT_MS = Number(option("settle-limit-ms", 60000));

const tape = TAPE_PATH ? JSON.parse(readFileSync(TAPE_PATH, "utf8")) : null;
const plan = tape
  ? {
    width: tape.viewport.width,
    height: tape.viewport.height,
    scale: Number(option("output-width", 3840)) / tape.viewport.width,
    fps: Number(option("fps", 60)),
    scenario: tape.start.scenarioId,
    shots: [],
  }
  : JSON.parse(readFileSync(SHOTS_PATH, "utf8"));
const WIDTH = plan.width ?? 1920;
const HEIGHT = plan.height ?? 1080;
const SCALE = plan.scale ?? 1;
const MOBILE = Boolean(plan.mobile);
const FPS = plan.fps ?? 60;
const FRAME_MS = 1000 / FPS;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * ページに先に入れておく時計。start() までは本物の時計で動き（読み込み・起動）、
 * そのあとは step(ms) を呼んだときだけ進む。requestAnimationFrame は溜めておき、
 * step で1回ずつ呼ぶ。描画ループの1コマ（frameLoop.ts の animate）がちょうど1回走る。
 */
const FILM_CLOCK = `(() => {
  if (window.__filmClock) return;
  const realNow = performance.now.bind(performance);
  const realRaf = window.requestAnimationFrame.bind(window);
  const realCancel = window.cancelAnimationFrame.bind(window);
  let virtual = false;
  let t = 0;
  let nextId = 1e9;
  let queue = new Map();
  performance.now = () => (virtual ? t : realNow());
  window.requestAnimationFrame = (callback) => {
    if (!virtual) return realRaf(callback);
    const id = nextId++;
    queue.set(id, callback);
    return id;
  };
  window.cancelAnimationFrame = (id) => { if (!queue.delete(id)) realCancel(id); };
  window.__filmClock = {
    start() { t = realNow(); virtual = true; },
    async step(ms) {
      t += ms;
      const due = queue;
      queue = new Map();
      for (const callback of due.values()) callback(t);
      const device = window.__tamadenRenderDebug?.renderer?.backend?.device;
      if (device) await device.queue.onSubmittedWorkDone();
    },
    pending() {
      const canvas = document.querySelector("canvas.three-canvas");
      const load = window.__tamadenLoadProgress?.();
      return { settling: Boolean(load?.settling), reveal: Number(canvas?.dataset.revealPending || 0), wanted: load?.wanted ?? 0, done: load?.done ?? 0 };
    },
  };
})()`;

async function launchChrome() {
  const userDataDir = join(tmpdir(), `film-capture-${process.pid}`);
  mkdirSync(userDataDir, { recursive: true });
  const proc = spawn(CHROME, [
    "--headless", "--lang=ja", `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${userDataDir}`,
    "--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--enable-unsafe-webgpu",
    "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows",
    "--autoplay-policy=no-user-gesture-required", "about:blank",
  ], { stdio: "ignore" });
  let target;
  for (let i = 0; i < 50 && !target; i += 1) {
    await sleep(200);
    try { target = (await (await fetch(`http://127.0.0.1:${CDP_PORT}/json`)).json()).find((t) => t.type === "page"); } catch { /* まだ立ち上がっていない */ }
  }
  if (!target) { proc.kill(); throw new Error(`Chrome が port ${CDP_PORT} で立ち上がらない（ほかのセッションが使っていないか lsof で確かめる）`); }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve) => ws.addEventListener("open", resolve));
  let id = 0;
  const pending = new Map();
  const problems = [];
  ws.addEventListener("message", (event) => {
    const m = JSON.parse(event.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    if (m.method === "Runtime.exceptionThrown") problems.push(`例外: ${(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text).slice(0, 300)}`);
    if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") problems.push(`console.error: ${m.params.args.map((a) => a.value ?? a.description).join(" ").slice(0, 300)}`);
  });
  const send = (method, params = {}) => new Promise((resolve) => { const i = ++id; pending.set(i, resolve); ws.send(JSON.stringify({ id: i, method, params })); });
  const evaluate = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r.result?.exceptionDetails) throw new Error(`評価に失敗: ${expression.slice(0, 80)}: ${JSON.stringify(r.result.exceptionDetails).slice(0, 300)}`);
    return r.result?.result?.value;
  };
  await send("Page.enable");
  await send("Runtime.enable");
  return { proc, ws, send, evaluate, problems };
}

/** 読み込みの幕が開き、起動の画も終わったか。 */
const OPENED = `(() => { const d = document.querySelector('canvas.three-canvas')?.dataset; return !!d?.loadingDismissMs && d.yearSweep === '0'; })()`;

async function openApp(cdp) {
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: WIDTH, height: HEIGHT, deviceScaleFactor: SCALE, mobile: MOBILE });
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: FILM_CLOCK });
  // 端末の画素の上限（deviceBudget.ts、1.5 倍と画素の数）を超えて、書き出しの大きさそのままで描く。
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: `window.__tamadenFilmPixelRatio = ${SCALE};` });
  // 画質の段は「最高画質」に固定する。何も選んでいないと、大きい画面でも「高画質」から始まる（deviceBudget.ts）。
  // ショット表の頭に "quality"（light・phone・tablet・pc）を書けば、その段で撮る。
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: `try { localStorage.setItem("tamaden1969.qualityStep", ${JSON.stringify(plan.quality ?? "pc")}); } catch {}` });
  const url = new URL(APP_URL);
  // 年代を指定して開くと、開いた直後の画（runtime/openingFilm.ts）は流れない。
  url.searchParams.set("scenario", plan.scenario ?? url.searchParams.get("scenario") ?? "tamaden-2025");
  await cdp.send("Page.navigate", { url: url.toString() });
  const t0 = Date.now();
  for (;;) {
    await sleep(1000);
    const ready = await cdp.evaluate(`(() => { const d = document.querySelector('.sim-stage')?.dataset; return d?.worldLifecycle === 'ready' && !!window.__tamadenRenderDebug && !!window.__tamadenSimState && !!window.__tamadenLoadProgress; })()`).catch(() => false);
    if (ready) break;
    if (Date.now() - t0 > 180000) {
      const state = await cdp.evaluate(`({ lifecycle: document.querySelector('.sim-stage')?.dataset.worldLifecycle, renderDebug: !!window.__tamadenRenderDebug, simState: !!window.__tamadenSimState, loadProgress: !!window.__tamadenLoadProgress })`).catch((error) => String(error));
      throw new Error(`3分たっても ready にならない：${JSON.stringify(state)}\n${cdp.problems.slice(0, 10).join("\n")}`);
    }
  }
  // 起動の街が揃うまで本物の時計で待つ。
  for (let i = 0; i < 120; i += 1) {
    const p = await cdp.evaluate("window.__filmClock.pending()");
    if (!p.settling && !p.reveal) break;
    await sleep(500);
  }
  // 読み込みの幕が開いて、図面から実物になり終わるまで、本物の時計で待つ（editionSweep.ts の OPENING）。
  for (let i = 0; !(await cdp.evaluate(OPENED)); i += 1) {
    if (i >= 240) throw new Error("2分たっても、読み込みの幕が開き終わらない");
    await sleep(500);
  }
  // 画面の部品を隠す style を入れておく。ショットごとに入・切する（setUi）。
  await cdp.evaluate(`(() => { const s = document.createElement('style'); s.id = 'film-hide-ui'; s.textContent = '*{visibility:hidden!important} canvas.three-canvas{visibility:visible!important}'; document.head.appendChild(s); })()`);
  await cdp.evaluate("window.__filmClock.start()");
  return { loadS: (Date.now() - t0) / 1000, backend: await cdp.evaluate("window.__tamadenRendererBackend") };
}

/** 1コマ進める。街を読んでいる間は、時計を止めたまま描き直して待つ。待った実時間を返す。 */
async function step(cdp, ms) {
  await cdp.evaluate(`window.__filmClock.step(${ms})`);
  const t0 = Date.now();
  for (;;) {
    const p = await cdp.evaluate("window.__filmClock.pending()");
    if (!p.settling && !p.reveal) return Date.now() - t0;
    if (Date.now() - t0 > SETTLE_LIMIT_MS) return -(Date.now() - t0);
    await sleep(50);
    await cdp.evaluate("window.__filmClock.step(0)");
  }
}

const setUi = (cdp, visible) => cdp.evaluate(`document.getElementById('film-hide-ui').disabled = ${visible ? "true" : "false"}`);

/** 画面の部品を映すとき、描いたコマに React の書き換え（札の文字・計器）が追いつくのを待つ。 */
const settleUi = (cdp) => cdp.evaluate("new Promise((resolve) => setTimeout(() => setTimeout(resolve, 0), 0))");

/** 定点を視点の値で据える。年代が違えば年代の入れ替えも待つ。 */
async function setViewpoint(cdp, text) {
  const error = await cdp.evaluate(`window.__tamadenSetViewpoint(${JSON.stringify(text)})`);
  if (error) throw new Error(`視点の値を読めない：${error}`);
  for (let i = 0; i < 240; i += 1) {
    await sleep(500);
    await step(cdp, 0);
    const ready = await cdp.evaluate(`document.querySelector('.sim-stage')?.dataset.worldLifecycle === 'ready' && document.querySelector('canvas.three-canvas').dataset.cameraMode === 'fixed'`);
    if (ready) return;
  }
  throw new Error("視点の値を据えたあと、2分たっても年代の入れ替えが終わらない");
}

const pressKey = (cdp, key) => cdp.evaluate(`(() => {
  const init = { key: ${JSON.stringify(key)}, code: ${JSON.stringify(key === " " ? "Space" : key)}, bubbles: true };
  window.dispatchEvent(new KeyboardEvent('keydown', init));
  window.dispatchEvent(new KeyboardEvent('keyup', init));
})()`);

async function setCamera(cdp, mode) {
  for (let i = 0; i < 8; i += 1) {
    if ((await cdp.evaluate("document.querySelector('canvas.three-canvas').dataset.cameraMode")) === mode) return;
    await pressKey(cdp, "c");
    // 視点の切り替えは React の state を通るので、実時間で少し待ってから1コマ描く。
    await sleep(300);
    await step(cdp, 0);
  }
  throw new Error(`視点を ${mode} にできない`);
}

/** 線路に沿って書いた点（距離程・横・レール面からの高さ）か `[x, y, z]` を、作品の座標にする。 */
const posePoint = (cdp, point) => Array.isArray(point)
  ? point
  : cdp.evaluate(`(() => { const p = window.__tamadenRoutePoint(${point.routeM}, ${point.lateralM ?? 0}); return [p[0], p[1] + ${point.aboveRailM ?? 0}, p[2]]; })()`);

/** 線路に沿って書いた構図を、定点の視点の値（1行）に直す。 */
async function viewFromPose(cdp, pose, edition) {
  const [ex, ey, ez] = await posePoint(cdp, pose.eye);
  const [lx, ly, lz] = await posePoint(cdp, pose.lookAt);
  const length = Math.hypot(lx - ex, ly - ey, lz - ez);
  const direction = { x: (lx - ex) / length, y: (ly - ey) / length, z: (lz - ez) / length };
  return formatViewpoint(viewpointFromCamera(edition, { x: ex, y: ey, z: ez }, direction, { x: 0, y: 1, z: 0 }, focalLengthForFov(pose.verticalFovDeg)));
}

/** 視点の一覧に並ぶ順（TrainSimulator.tsx）。 */
const VIEW_MENU_ORDER = ["cab", "passenger", "follow", "map", "fixed"];

/** 画面のボタンを押したあと、React の書き換えと年代の入れ替えが終わるまで、時計を止めたまま待つ。 */
async function settleClick(cdp, readyExpression) {
  for (let i = 0; i < 400; i += 1) {
    await sleep(300);
    await step(cdp, 0);
    if (await cdp.evaluate(`document.querySelector('.sim-stage')?.dataset.worldLifecycle === 'ready' && (${readyExpression})`)) return;
  }
  throw new Error(`ボタンを押したあと、2分たっても画面が変わらない：${readyExpression}`);
}

/** ショット表の操作を1つする。あとに続く操作（一覧を開いたあとの選択）があれば返す。 */
async function act(cdp, action) {
  if (action.key) {
    for (let r = 0; r < (action.repeat ?? 1); r += 1) await pressKey(cdp, action.key);
  } else if (action.click) {
    // 画面のボタンを CSS セレクタで押す（追尾の前後の切り替え .follow-flip など）。
    if (!(await cdp.evaluate(`(() => { const b = document.querySelector(${JSON.stringify(action.click)}); b?.click(); return Boolean(b); })()`))) throw new Error(`ボタンが無い：${action.click}`);
    await settleClick(cdp, "true");
  } else if (action.era) {
    const button = `[...document.querySelectorAll('[aria-label="年代切り替え"] button')].find((b) => b.textContent.trim() === ${JSON.stringify(action.era)})`;
    if (!(await cdp.evaluate(`(() => { const b = ${button}; b?.click(); return Boolean(b); })()`))) throw new Error(`年代のボタンが無い：${action.era}`);
    await settleClick(cdp, `${button}?.getAttribute('aria-pressed') === 'true'`);
  } else if (action.camera) {
    await cdp.evaluate("document.querySelector('.view-button').click()");
    await settleClick(cdp, "!document.getElementById('view-menu').hidden");
    return { pick: action.camera, frame: action.frame + Math.round(0.4 * FPS), done: false };
  } else if (action.viewMenu !== undefined) {
    // 視点の一覧を開く・閉じる（透過ビューのボタンは、この一覧の中にある）。
    if (await cdp.evaluate(`document.getElementById('view-menu').hidden === ${Boolean(action.viewMenu)}`)) await cdp.evaluate("document.querySelector('.view-button').click()");
    await settleClick(cdp, `document.getElementById('view-menu').hidden !== ${Boolean(action.viewMenu)}`);
  } else if (action.sightAid) {
    // 透過ビューのボタン（自動・線画・透過・輪郭）を押す。一覧は先に viewMenu で開いておく。
    const pressed = await cdp.evaluate(`(() => { const b = [...document.querySelectorAll('.sight-aid-switch button')].find((x) => x.getAttribute('aria-label') === ${JSON.stringify(action.sightAid)}); b?.click(); return Boolean(b); })()`);
    if (!pressed) throw new Error(`透過ビューのボタンが無い：${action.sightAid}`);
    await settleClick(cdp, "true");
  } else if (action.drag) {
    // 画面をマウスで引いて見回す。over 秒をかけて少しずつ引くので、向きが変わっていく所が写る。
    const [x, y] = action.from ?? [WIDTH / 2, HEIGHT * 0.3];
    const steps = Math.max(1, Math.round((action.over ?? 1) * FPS));
    await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
    return { dragStep: 1, steps, from: [x, y], by: action.drag, frame: action.frame + 1, done: false };
  } else if (action.dragStep) {
    const k = action.dragStep / action.steps;
    const x = action.from[0] + action.by[0] * k;
    const y = action.from[1] + action.by[1] * k;
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "left", buttons: 1 });
    if (action.dragStep < action.steps) return { ...action, dragStep: action.dragStep + 1, frame: action.frame + 1, done: false };
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 });
  } else if (action.wheel) {
    // ホイールを回す（追尾・俯瞰は寄り引き、ほかは焦点距離）。正で引く。
    for (let r = 0; r < (action.repeat ?? 1); r += 1) {
      await cdp.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: WIDTH / 2, y: HEIGHT * 0.3, deltaX: 0, deltaY: action.wheel });
    }
  } else if (action.pick) {
    const index = VIEW_MENU_ORDER.indexOf(action.pick);
    if (index < 0) throw new Error(`視点の名前が違う：${action.pick}`);
    await cdp.evaluate(`document.querySelectorAll('#view-menu [role="menuitemradio"]')[${index}].click()`);
    await settleClick(cdp, `document.querySelector('canvas.three-canvas').dataset.cameraMode === ${JSON.stringify(action.pick)}`);
  }
  return null;
}

/** 画面の把手の札（「主幹制御器 断」「ブレーキ弁 切」）。 */
const HANDLE_CAPTIONS = "[...document.querySelectorAll('.handle-caption b')].map((b) => b.textContent.trim())";

/** 前のショットの把手を戻す。力行を断まで下げ、ブレーキを切まで緩める。残すと、次のショットの↑がまずブレーキを緩めるのに使われる。 */
async function releaseHandles(cdp) {
  for (const [key, index, rest] of [["ArrowDown", 0, "断"], ["ArrowUp", 1, "切"]]) {
    for (let i = 0; i < 12; i += 1) {
      const captions = await cdp.evaluate(HANDLE_CAPTIONS);
      if (captions.length < 2 || captions[index] === rest) break;
      await pressKey(cdp, key);
      await sleep(150);
      await step(cdp, 0);
    }
  }
}

const SIM_SAMPLE = `(() => {
  const s = window.__tamadenSimState;
  return s && { speedKmh: s.speedKmh, distanceM: s.distanceM, elapsedS: s.elapsedS, direction: s.runDirection };
})()`;

async function shoot(cdp, shot) {
  const dir = join(OUT, shot.id);
  mkdirSync(dir, { recursive: true });
  const prerollFrames = Math.round((shot.prerollS ?? 2) * FPS);
  const still = shot.seconds === 0;
  const frames = still ? 1 : Math.round(shot.seconds * FPS);
  const ui = shot.ui ?? plan.ui ?? false;
  await setUi(cdp, ui);
  if (shot.edition) {
    await cdp.evaluate(`[...document.querySelectorAll('[aria-label="年代切り替え"] button')].find((b) => b.textContent.trim() === ${JSON.stringify(shot.edition)})?.click()`);
    await sleep(500);
  }
  await releaseHandles(cdp);
  await cdp.evaluate(`window.__tamadenWarp(${shot.warpM ?? 0})`);
  await sleep(300);
  await step(cdp, 0);
  if (shot.view) await setViewpoint(cdp, shot.view);
  else if (shot.pose) await setViewpoint(cdp, await viewFromPose(cdp, shot.pose, shot.edition ?? "2025"));
  else if (shot.camera) await setCamera(cdp, shot.camera);
  const actions = (shot.actions ?? []).map((a) => ({ ...a, frame: Math.round(a.at * FPS) + prerollFrames, done: false }));
  const timings = [];
  let waitedMs = 0;
  let incomplete = 0;
  for (let f = 0; f < prerollFrames + frames; f += 1) {
    for (const a of actions) {
      if (a.done || a.frame > f) continue;
      a.done = true;
      const next = await act(cdp, a);
      if (next) actions.push(next);
    }
    const t0 = Date.now();
    const waited = await step(cdp, FRAME_MS);
    if (waited < 0) incomplete += 1;
    waitedMs += Math.abs(waited);
    if (f < prerollFrames) continue;
    const n = f - prerollFrames + 1;
    if (ui) await settleUi(cdp);
    const shotPng = await cdp.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(still ? `${dir}.png` : join(dir, `${String(n).padStart(6, "0")}.png`), Buffer.from(shotPng.result.data, "base64"));
    appendFileSync(join(dir, "sim.jsonl"), `${JSON.stringify({ frame: n, ...(await cdp.evaluate(SIM_SAMPLE)) })}\n`);
    timings.push(Date.now() - t0);
    if (n % FPS === 0) console.log(`${shot.id}: ${n}/${frames} コマ（1コマ平均 ${(timings.reduce((a, b) => a + b, 0) / timings.length / 1000).toFixed(2)} s）`);
  }
  const movie = still ? null : encode(dir, `${dir}.mov`);
  return {
    id: shot.id,
    ui,
    still: still ? `${dir}.png` : null,
    frames,
    avgFrameS: Number((timings.reduce((a, b) => a + b, 0) / Math.max(1, timings.length) / 1000).toFixed(3)),
    waitedForLoadS: Number((waitedMs / 1000).toFixed(1)),
    framesCapturedBeforeLoaded: incomplete,
    movie,
  };
}

/** 押した所に出す丸（指が触れた印）。CSS の動きは実時間で進むので、コマごとにここで描く。 */
const TOUCH_MARK = `(() => {
  const mark = document.createElement('div');
  mark.id = 'film-touch';
  Object.assign(mark.style, { position: 'fixed', left: '0', top: '0', width: '44px', height: '44px', margin: '-22px 0 0 -22px', borderRadius: '50%',
    background: 'rgba(255,255,255,.28)', border: '2px solid rgba(255,255,255,.85)', boxShadow: '0 0 6px rgba(0,0,0,.35)',
    pointerEvents: 'none', zIndex: '2147483647', opacity: '0', visibility: 'visible' });
  document.body.appendChild(mark);
})()`;
/** 指が離れてから丸が消えるまで（ms）と、触れた時に膨らむ長さ（ms）。 */
const TOUCH_FADE_MS = 250;
const TOUCH_GROW_MS = 120;

const MOUSE_BUTTON = ["left", "middle", "right"];

/** 記録の画面の操作を1つ送る。 */
async function sendEvent(cdp, event) {
  if (event.type === "down" || event.type === "move" || event.type === "up") {
    const type = event.type === "down" ? "mousePressed" : event.type === "up" ? "mouseReleased" : "mouseMoved";
    await cdp.send("Input.dispatchMouseEvent", { type, x: event.x, y: event.y, button: event.type === "move" ? (event.buttons & 1 ? "left" : "none") : (MOUSE_BUTTON[event.button] ?? "left"), buttons: event.buttons, clickCount: event.type === "move" ? 0 : 1 });
  } else if (event.type === "wheel") {
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: event.x, y: event.y, deltaX: event.dx, deltaY: event.dy, modifiers: event.mods });
  } else if (event.type === "keydown" || event.type === "keyup") {
    const printable = event.key.length === 1;
    await cdp.send("Input.dispatchKeyEvent", {
      type: event.type === "keyup" ? "keyUp" : printable ? "keyDown" : "rawKeyDown",
      key: event.key, code: event.code, windowsVirtualKeyCode: event.keyCode, nativeVirtualKeyCode: event.keyCode, modifiers: event.mods,
      ...(printable && event.type === "keydown" ? { text: event.key, unmodifiedText: event.key } : {}),
    });
  }
}

/** 記録を流し直して撮る。 */
async function shootTape(cdp) {
  const dir = join(OUT, "tape");
  mkdirSync(dir, { recursive: true });
  await setUi(cdp, true);
  await cdp.evaluate(TOUCH_MARK);
  const frames = tape.frames;
  const base = frames[0].t - frames[0].dt * 1000;
  // 撮る範囲：記録を始めてメニューを閉じた所から、止めるためにメニューを開いた所まで。
  const menu = tape.events.filter((e) => e.type === "menu");
  const closed = menu.find((e) => !e.open);
  const fromMs = (closed ? closed.t : base) + Number(option("trim-start-ms", 300));
  // 最後に閉じたあと、初めて開いた所（止めるために開いた所）。
  const lastClose = menu.filter((e) => !e.open).at(-1);
  const reopened = menu.find((e) => e.open && e.t > Math.max(fromMs, lastClose?.t ?? -Infinity));
  const toMs = Math.min(frames.at(-1).t, reopened ? reopened.t : Infinity);
  if (!(toMs > fromMs)) throw new Error(`撮る範囲が無い（${fromMs}〜${toMs} ms）`);
  // 画面を記録の始めの状態へ揃え、次の frame から流し直す。
  await cdp.evaluate(`window.__tamadenFilmStart(${JSON.stringify(tape)})`);
  // 待つ間に描く frame（時計は止めたまま）で流し直しが始まる。記録の時刻は、そこから1コマずつ進む。
  await settleClick(cdp, "window.__tamadenFilmTape.replaying");
  // 撮る範囲より前の操作は送らない（記録のボタンとメニューの操作）。運転とカメラは記録の始めから進める。
  const events = tape.events.filter((e) => e.type !== "menu" && !e.skip && e.t >= fromMs - 1000 / FPS && e.t <= toMs);
  let next = 0;
  let pressed = null;
  let releasedAt = -Infinity;
  let lastPoint = [0, 0];
  const total = Math.ceil((toMs - base) / FRAME_MS);
  const timings = [];
  let n = 0;
  let waitedMs = 0;
  let incomplete = 0;
  for (let f = 1; f <= total; f += 1) {
    const t = base + f * FRAME_MS;
    while (next < events.length && events[next].t <= t) {
      const e = events[next++];
      await sendEvent(cdp, e);
      if (e.type === "down" && e.button === 0) pressed = { at: e.t, x: e.x, y: e.y };
      if (e.type === "down" || e.type === "move" || e.type === "up") lastPoint = [e.x, e.y];
      if (e.type === "up" && pressed) { pressed = null; releasedAt = e.t; }
    }
    const t0 = Date.now();
    const waited = await step(cdp, FRAME_MS);
    if (t < fromMs) continue;
    if (waited < 0) incomplete += 1;
    waitedMs += Math.abs(waited);
    // 指の印。押している間は付いて動き、離したら薄れて消える。
    const grow = pressed ? Math.min(1, (t - pressed.at) / TOUCH_GROW_MS) : 1;
    const opacity = pressed ? 1 : Math.max(0, 1 - (t - releasedAt) / TOUCH_FADE_MS);
    await cdp.evaluate(`(() => { const m = document.getElementById('film-touch'); m.style.opacity = '${opacity.toFixed(3)}'; m.style.transform = 'translate(${lastPoint[0]}px, ${lastPoint[1]}px) scale(${(0.7 + 0.3 * grow).toFixed(3)})'; })()`);
    await settleUi(cdp);
    n += 1;
    const shotPng = await cdp.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(dir, `${String(n).padStart(6, "0")}.png`), Buffer.from(shotPng.result.data, "base64"));
    appendFileSync(join(dir, "sim.jsonl"), `${JSON.stringify({ frame: n, tapeMs: Number(t.toFixed(1)), ...(await cdp.evaluate(SIM_SAMPLE)) })}\n`);
    timings.push(Date.now() - t0);
    if (n % FPS === 0) console.log(`tape: ${n}/${Math.ceil((toMs - fromMs) / FRAME_MS)} コマ（1コマ平均 ${(timings.reduce((a, b) => a + b, 0) / timings.length / 1000).toFixed(2)} s）`);
  }
  const status = await cdp.evaluate("window.__tamadenFilmTape.replayStatus()");
  return {
    id: "tape",
    tape: TAPE_PATH,
    rangeMs: [Number(fromMs.toFixed(1)), Number(toMs.toFixed(1))],
    frames: n,
    // 流し直した運転の距離程と、記録の距離程の差の最大（m）。0 なら同じ走り。
    maxDistanceErrorM: status?.maxDistanceErrorM ?? null,
    avgFrameS: Number((timings.reduce((a, b) => a + b, 0) / Math.max(1, timings.length) / 1000).toFixed(3)),
    waitedForLoadS: Number((waitedMs / 1000).toFixed(1)),
    framesCapturedBeforeLoaded: incomplete,
    movie: encode(dir, `${dir}.mov`),
  };
}

function encode(dir, outPath) {
  const probe = spawnSync("ffmpeg", ["-version"]);
  if (probe.error) return null;
  const r = spawnSync("ffmpeg", ["-y", "-loglevel", "error", "-framerate", String(FPS), "-i", join(dir, "%06d.png"),
    "-c:v", "prores_ks", "-profile:v", "3", "-pix_fmt", "yuv422p10le", outPath], { stdio: "inherit" });
  if (r.status !== 0) return null;
  if (!KEEP_FRAMES) for (const name of readdirSync(dir)) if (/^\d{6}\.png$/.test(name)) rmSync(join(dir, name));
  return outPath;
}

const cdp = await launchChrome();
try {
  mkdirSync(OUT, { recursive: true });
  const app = await openApp(cdp);
  console.log(`起動 ${app.loadS.toFixed(0)} s、${app.backend}、${WIDTH}×${HEIGHT} ${FPS} fps`);
  const results = [];
  if (tape) results.push(await shootTape(cdp));
  for (const shot of plan.shots) {
    if (ONLY && !ONLY.includes(shot.id)) continue;
    results.push(await shoot(cdp, shot));
  }
  const manifest = { app: APP_URL, shots: SHOTS_PATH, tape: TAPE_PATH, width: WIDTH, height: HEIGHT, scale: SCALE, mobile: MOBILE, fps: FPS, ...app, results, problems: cdp.problems };
  writeFileSync(join(OUT, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(JSON.stringify(manifest, null, 2));
} finally {
  cdp.ws.close();
  cdp.proc.kill();
}
