// Halo Visual：照合してきた場所（KeySpot）を、決めた構図で2つの年代から撮る。
//
//   node content/tamaden-1969/scripts/capture-halo-visuals.mjs \
//     [--app http://localhost:3000] [--out work/halo] [--only id,id] [--cdp-port 9468] [--width 1920 --height 1080]
//
// 構図は data/halo-visuals.json。開発サーバ（pnpm run dev）が動いていること。
// 撮影は WebGPU のヘッドレス Chrome（Playwright の headless shell）を CDP で動かす。
// ほかのセッションの Chrome と CDP の口が重ならないよう、--cdp-port を変えられる。
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, token, index, all) => {
  if (token.startsWith("--")) pairs.push([token.slice(2), all[index + 1]?.startsWith("--") ? "true" : all[index + 1]]);
  return pairs;
}, []));
const APP = args.app ?? "http://localhost:3000";
const OUT = resolve(args.out ?? "work/halo");
const CDP_PORT = Number(args["cdp-port"] ?? 9468);
const W = Number(args.width ?? 1920);
const H = Number(args.height ?? 1080);
const only = args.only ? new Set(args.only.split(",")) : null;
const SHELL = args.chrome ?? join(homedir(), "Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell");

const spec = JSON.parse(readFileSync(join(here, "../data/halo-visuals.json"), "utf8"));
const shots = spec.spots.flatMap((spot) => spot.shots.map((shot) => ({ spot, shot, id: `${spot.id}--${shot.id}` })))
  .filter(({ spot, id }) => !only || only.has(spot.id) || only.has(id))
  // 年代ごとにまとめて撮る（読み込み直しは1回が数十秒かかる）。
  .sort((a, b) => a.shot.scenario.localeCompare(b.shot.scenario));
if (!existsSync(SHELL)) throw new Error(`headless shell が無い: ${SHELL}`);
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const profile = mkdtempSync(join(tmpdir(), "halo-visual-"));
const chrome = spawn(SHELL, [
  "--headless", "--lang=ja", `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profile}`,
  "--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--enable-unsafe-webgpu", `--window-size=${W},${H}`,
], { stdio: "ignore" });

/**
 * 構図の点を scene の座標へ。`[x, y, z]` か、距離程からの `{ routeM, lateralM, aboveRailM }`。
 * `aboveGroundM` を書くと、高さはレール面でなくその点の地面から測る（高架の下の道から見上げるとき）。
 */
const pointExpression = (point) => Array.isArray(point)
  ? JSON.stringify(point)
  : `(() => {
      const p = window.__tamadenRoutePoint(${point.routeM}, ${point.lateralM ?? 0});
      if (${point.aboveGroundM !== undefined}) {
        const ground = window.__tamadenGroundHeight(p[0], p[2]);
        if (ground === null) throw new Error("地面の格子の外: ${point.routeM}");
        return [p[0], ground + ${point.aboveGroundM ?? 0}, p[2]];
      }
      return [p[0], p[1] + ${point.aboveRailM ?? 0}, p[2]];
    })()`;

try {
  let target;
  for (let attempt = 0; attempt < 60 && !target; attempt += 1) {
    try {
      target = (await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json()).find((t) => t.type === "page");
      target ??= await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/new?about:blank`, { method: "PUT" })).json();
    } catch { await sleep(300); }
  }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((done) => ws.addEventListener("open", done));
  let nextId = 0;
  const pending = new Map();
  ws.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id); }
  });
  const send = (method, params = {}) => new Promise((done) => { nextId += 1; pending.set(nextId, done); ws.send(JSON.stringify({ id: nextId, method, params })); });
  const evaluate = async (expression) => {
    const reply = (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result;
    if (reply?.exceptionDetails) throw new Error(JSON.stringify(reply.exceptionDetails).slice(0, 400));
    return reply?.result?.value;
  };
  await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  // 始めの段は「標準」（約160万画素）なので、画面の画素そのままで描くように決めておく（renderPipeline.ts）。
  await send("Page.addScriptToEvaluateOnNewDocument", { source: "window.__tamadenFilmPixelRatio = 1;" });
  await send("Page.enable");

  let loadedScenario = null;
  const log = [];
  for (const { spot, shot, id } of shots) {
    const scenario = shot.scenario;
    if (scenario !== loadedScenario) {
      await send("Page.navigate", { url: `${APP}/?scenario=${scenario}` });
      for (let i = 0; i < 240; i += 1) {
        if (await evaluate("Boolean(window.__tamadenWarp && window.__tamadenStillCamera && window.__tamadenRenderDebug)").catch(() => false)) break;
        await sleep(500);
      }
      await sleep(8000);
      loadedScenario = scenario;
    }
    await evaluate("window.__tamadenStillCamera(null); document.getElementById('halo-hide')?.remove()");
    const view = shot.view ?? spot.view ?? "追尾";
    // 視点の一覧（運転席・客席・追尾・俯瞰）と、ツールの中のレビュー（街の点検、透かし無し。ツールは開いてから探す）。
    if (view.startsWith("レビュー")) {
      await evaluate("document.querySelector('#hud-menu .tool-toggle')?.click()");
      await sleep(300);
    }
    await evaluate(`[...document.querySelectorAll('#view-menu button, #hud-menu button')].find((b) => { const t = (b.getAttribute('aria-label') || b.textContent).trim(); return t === ${JSON.stringify(view)} || t.startsWith(${JSON.stringify(`${view}（`)}); })?.click()`);
    await sleep(1500);
    await evaluate(`window.__tamadenWarp(${shot.trainRouteM ?? spot.trainRouteM})`);
    await sleep(1500);
    // pose が null なら、構図を決めずにその視点のカメラのまま撮る（画面のボタンごと見せるとき）。
    const pose = shot.pose === null ? null : shot.pose ?? spot.pose;
    const eye = pose ? await evaluate(pointExpression(pose.eye)) : null;
    const lookAt = pose ? await evaluate(pointExpression(pose.lookAt)) : null;
    // 透かしの上書き（追尾の街の描き方のまま、視線の筒で壁が半透明になるのを切るなど）。
    const sightAids = shot.sightAids ?? spot.sightAids ?? spec.sightAids;
    if (pose) await evaluate(`window.__tamadenStillCamera(${JSON.stringify({ eye, lookAt, verticalFovDeg: pose.verticalFovDeg, rollDeg: pose.rollDeg ?? 0, sightAids })})`);
    // 建物の読み込みと影が落ち着くまで待つ（1969年版は街の組み立てが遅い）。
    await sleep(shot.waitMs ?? spec.waitMs ?? 16000);
    // showUi なら、画面のボタンや表示を残して撮る。
    if (!shot.showUi) await evaluate(`(() => { const st = document.createElement('style'); st.id = 'halo-hide'; st.textContent = "*{visibility:hidden!important} canvas.three-canvas{visibility:visible!important}"; document.head.appendChild(st); })()`);
    await sleep(2500);
    const capture = await send("Page.captureScreenshot", { format: "jpeg", quality: 92 });
    const file = join(OUT, `${id}.jpg`);
    writeFileSync(file, Buffer.from(capture.result.data, "base64"));
    const backend = await evaluate("window.__tamadenRendererBackend");
    log.push({ id, name: spot.name, scenario, eye, lookAt, verticalFovDeg: pose?.verticalFovDeg ?? null, backend });
    console.log("shot", id, JSON.stringify(backend));
  }
  writeFileSync(join(OUT, "halo-visuals.log.json"), `${JSON.stringify(log, null, 2)}\n`);
  ws.close();
} finally {
  chrome.kill();
}
