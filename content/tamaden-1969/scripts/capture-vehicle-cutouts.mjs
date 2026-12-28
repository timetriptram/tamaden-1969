// デハ200形を、点検の視点（真横・真上の平行投影）で撮り、背景を抜いた PNG にする。
// 作成録の図（plot-notes-diagrams.py）に、略図でなく作品の車両そのものを置くために使う。
//
//   node content/tamaden-1969/scripts/capture-vehicle-cutouts.mjs --out <フォルダ> [--app http://localhost:3479] [--cdp-port 9479]
//
// 開発サーバが動いていること。同じ絵を白と黒の背景で1枚ずつ撮る（背景を抜くのは plot-notes-diagrams.py）。
//   side      右の真横、編成のまま
//   roof      真上、編成のまま
//   bogies    真上から、車体を外して台車だけ
// 縮尺は1枚ごとに cutouts.json に書く（px/m。平行投影の高さは 10.2 m、cameraRig.ts）。
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";

const argv = process.argv.slice(2);
const option = (name, fallback) => (argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1] : fallback);
const OUT = resolve(option("out", "work/notes-cutouts"));
const APP = option("app", "http://localhost:3479");
const PORT = Number(option("cdp-port", 9479));
const SHELL = option("chrome", join(homedir(), "Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell"));
const [W, H, SCALE, VIEW_HEIGHT_M] = [2400, 1000, 2, 10.2];
const FILL = Number(option("fill", 2));
/** まっすぐで平らな所（渋谷の駅の中）。 */
const ROUTE_M = 30;

mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const chrome = spawn(SHELL, [
  "--headless", "--mute-audio", "--lang=ja", `--remote-debugging-port=${PORT}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), "cutouts-"))}`,
  "--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--enable-unsafe-webgpu", `--window-size=${W},${H}`, "about:blank",
], { stdio: "ignore" });

try {
  let target;
  for (let i = 0; i < 20 && !target; i += 1) {
    await sleep(500);
    target = await fetch(`http://localhost:${PORT}/json`).then((r) => r.json()).then((l) => l.find((t) => t.type === "page")).catch(() => null);
  }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((done) => { ws.onopen = done; });
  const waiting = new Map();
  let next = 0;
  ws.onmessage = ({ data }) => { const m = JSON.parse(data); waiting.get(m.id)?.(m.result ?? m); waiting.delete(m.id); };
  const send = (method, params = {}) => new Promise((done) => { next += 1; waiting.set(next, done); ws.send(JSON.stringify({ id: next, method, params })); });
  const evaluate = async (expression) => {
    const reply = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (reply.exceptionDetails) throw new Error(JSON.stringify(reply.exceptionDetails).slice(0, 500));
    return reply.result?.value;
  };
  const until = async (expression) => {
    for (let i = 0; i < 300; i += 1) { if (await evaluate(expression).catch(() => false)) return; await sleep(500); }
    throw new Error(`待っても揃わない: ${expression}`);
  };
  await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: SCALE, mobile: false });
  await send("Page.enable");
  await send("Page.addScriptToEvaluateOnNewDocument", { source: `window.__tamadenFilmPixelRatio = ${SCALE};` });
  await send("Page.navigate", { url: `${APP}/?scenario=1969&look=none` });
  await until("Boolean(window.__tamadenWarp && window.__tamadenStillCamera && window.__tamadenRenderDebug)");
  await sleep(8000);
  await evaluate(`window.__tamadenWarp(${ROUTE_M})`);
  await evaluate("document.querySelector('#hud-menu .tool-toggle')?.click()");
  await sleep(500);
  await evaluate("[...document.querySelectorAll('#hud-menu button')].find((b) => (b.getAttribute('aria-label') ?? '').startsWith('車体検査モードを開始')).click()");
  await sleep(1000);
  const view = (name) => evaluate(`(() => {
    const select = document.querySelector('#hud-menu select.tool-select');
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, ${JSON.stringify(name)});
    select.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await evaluate(`(() => {
    const style = document.createElement('style');
    style.textContent = '*{visibility:hidden!important} canvas.three-canvas{visibility:visible!important}';
    document.head.appendChild(style);
    const { scene } = window.__tamadenRenderDebug;
    // 点検の床と格子（GridHelper を持つ組）を外す。車両の下の影も一緒に消える。
    scene.children.find((o) => o.children.some((c) => c.type === 'GridHelper')).children.forEach((c) => { c.visible = false; });
    // 点検の光は上からだけなので、見ている側からの光を1つ足す（影は落とさない）。
    // 明るい窓のにじみは、切り抜きの縁を濁すので切る（毎コマ書き戻されるので、書けなくする）。
    const { bloomPass } = window.__tamadenRenderDebug;
    bloomPass.strength = 0;
    Object.defineProperty(bloomPass, 'strength', { get: () => 0, set: () => {} });
    const fill = window.__tamadenRenderDebug.sun.clone();
    fill.castShadow = false;
    fill.color.setRGB(1, 1, 1);
    fill.intensity = Number('${FILL}');
    scene.add(fill, fill.target);
    window.__fill = fill;
    scene.traverse((o) => { if (o.userData?.frontBogie && o.userData?.bellowsAssembly) (window.__trains ??= []).push(o); });
  })()`);
  const shoot = async (name) => {
    for (const [tone, value] of [["white", 1], ["black", 0]]) {
      await evaluate(`window.__tamadenRenderDebug.scene.background.setScalar(${value})`);
      await sleep(1500);
      const shot = await send("Page.captureScreenshot", { format: "png" });
      writeFileSync(join(OUT, `${name}-${tone}.png`), Buffer.from(shot.data, "base64"));
      console.log(name, tone);
    }
  };
  const lightFromCamera = () => evaluate(`(() => {
    const { camera } = window.__tamadenRenderDebug;
    window.__fill.position.copy(camera.position);
    window.__fill.position.y += 14;
    window.__fill.target.position.copy(window.__trains[0].position);
    window.__fill.target.updateMatrixWorld();
  })()`);
  await view("right-side");
  await sleep(2500);
  await lightFromCamera();
  await sleep(1500);
  await shoot("side");
  console.log(await evaluate(`JSON.stringify({ projection: document.querySelector('canvas.three-canvas').dataset.projection, backend: window.__tamadenRendererBackend, trains: window.__trains.length })`));
  await view("roof");
  await sleep(2500);
  await lightFromCamera();
  await sleep(1500);
  await shoot("roof");
  await evaluate(`window.__trains.forEach((t) => {
    const keep = new Set([t.userData.frontBogie, t.userData.centerBogie, t.userData.rearBogie]);
    t.children.forEach((c) => { let has = false; c.traverse((o) => { has ||= keep.has(o); }); if (!has) c.visible = false; });
    // 真ん中の台車の上の渡り板も外し、1本の車軸を見せる。
    const plate = t.getObjectByName('deha200-articulation-floor-plate');
    if (plate) plate.visible = false;
  })`);
  await sleep(2500);
  await lightFromCamera();
  await sleep(1500);
  await shoot("bogies");
  writeFileSync(join(OUT, "cutouts.json"), `${JSON.stringify({ pxPerM: (H * SCALE) / VIEW_HEIGHT_M, sideCentreAboveRailM: 1.55 }, null, 2)}\n`);
  ws.close();
} finally {
  chrome.kill();
}
