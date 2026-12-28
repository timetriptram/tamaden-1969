// 節目に回す描画の検査。GPU で描いた画を headless Chrome で撮り、数で判定する。
//
//   pnpm run check:render                        dev（3000）に対して全部
//   pnpm run check:render -- --url http://localhost:3010/
//   pnpm run check:render -- --only ao,parity    検査を絞る
//
// `pnpm test` には入れない。GPU と dev server が要り、1回に数分かかる。描き方（シェーダ・
// 後処理・影・透かし・材質）を変えたあと、公開の前、週に1度の通しの確認の前に回す。
//
// 正解の画像は持たない。GPU・時刻・車の位置で画素は毎回ずれるので、正解の画像との差は
// 落ちるたびに作り直すだけの物になる。代わりに、その場で撮り比べて、描き方の約束を確かめる。
//   - 起動：WebGPU・WebGL2 の両方で、シェーダのエラーや例外が出ない。画が黒や一色でない。
//   - AO：AO は陰を足すだけで、模様を作らない。AO あり／なしの差に細かい明暗（縞）が無い。
//     2026-11-02 に、透ける建物の深度から同心円の縞（c599916）、AO の深度の読み方から
//     俯瞰の横縞（e04863f）が出た。どちらもこの差に出る。
//   - 経路の差：WebGPU と WebGL2 は同じ画になる。粗い升ごとの明るさを比べる。
//   - メモリ：視点の切り替えと車体検査の出入りを3往復して、往復で GPU の texture・buffer と
//     GC のあとの JS のヒープが増えない（漏れない）。読み込みの間のヒープの山と、iPhone・iPad の
//     大きさでの合計が上限を超えない。2026-11-04 に、対向列車の複製で読み込みの終わりのヒープが
//     1.86 GB になり iPhone で落ちた件（2a90d6b8）と、車体検査で視点を替えるたびに GPU が約 83 MB
//     漏れた件（e4611fd7）が出た。どちらもこの数に出る。数は GPUDevice の createTexture・
//     createBuffer を横取りして足した物で、画素の形式から見積もる（圧縮の形式は概算）。持ち主
//     （場面のどの部品のために作ったか）ごとにも足し、往復で増えた持ち主の名前を出す。
// Mac の GPU で描くので、iPhone・Android だけで出る物（精度や機能の差）は捕まらない。
//
// 結果は work/render-check/<日時>/ に置く（git の対象外）。report.md・report.json と、
// 場面ごとの画（AO あり・AO の差を8倍にした画）、一覧の sheet.png。
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { decodePng, encodePng } from "./lib/png.mjs";

const argv = process.argv.slice(2);
const option = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : fallback;
};
const APP_URL = option("url", "http://localhost:3000/");
const ONLY = option("only", "startup,ao,parity,memory").split(",");
const CDP_PORT = Number(option("port", 9483));
const CHROME = option("chrome", `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell`);
const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "").replace(/^(\d{8})/, "$1-");
const OUT = option("out", join("work", "render-check", stamp));

/**
 * 判定の線。2026-11-02 に、縞の出ていた版（cd6acc3）と直した版を同じ場面で測って決めた。
 * 値は report.md に毎回出すので、線の近くで揺れるようなら測り直して動かす。
 */
const LIMITS = {
  /**
   * AO の差（AO なし − AO あり、0〜255 の明るさ）の高域の RMS。縞は細かい明暗なのでここに出る。
   * 渋谷の追尾で、縞のあった版は 1.37〜2.95、直した版は 0.88〜0.93。本物の AO も建物の縁や
   * 壁の足元で細い線を作るので、縁の多い場面は場面ごとの線（aoPatternLimit）で上げる。
   */
  aoPatternRms: 1.2,
  /** AO で明るくなった画素の割合。AO は暗くするだけ。 */
  aoBrightenFraction: 0.002,
  /** 画が一色でないこと（明るさの標準偏差）。 */
  minLumaStd: 8,
  /**
   * WebGPU と WebGL2 の、32画素の升ごとの平均の明るさの差の90%点。車のいる升は外れるので
   * 最大は見ない。渋谷の追尾で、直した版は 0.66、縞のあった版は 9.7（縞の出方が経路で違う）。
   */
  parityTileP90: 3,
  /**
   * メモリの線（MB）。往復ごとの増え（1往復目のあとから3往復目のあとまでの半分）と、読み込みの間の
   * JS のヒープの山。texture の確保は決まった物なので、増えるのは漏れだけ。buffer は描く物の数で
   * uniform の buffer が少し揺れ、ヒープは履歴や計測の小さな物が残る。ヒープの山は GC がいつ走るかで
   * 0.2 GB ほど揺れる。直した版が 0.45〜0.65 GB、落ちていた版が 1.86 GB（2026-11-04、iPhone の大きさ）。
   */
  memoryGrowthTextureMB: 1,
  memoryGrowthBufferMB: 5,
  memoryGrowthHeapMB: 20,
  memoryLoadHeapPeakMB: 900,
};

/** 場面。どの頁で撮るかは page、どこへ動かすかは warpM と camera。 */
const PAGES = [
  { id: "webgpu-wide", width: 1280, height: 800, dpr: 2, mobile: false, webgl: false },
  // memoryTotalMB：読み込みの間のヒープの山と GPU の確保の合計の上限。iOS の Safari が1頁に許す量は
  // 公開されていないので、実機で確かめた頁だけ NG にし（memoryTotalConfirmed）、ほかは超えたら警告だけ
  // 出す。iPhone の大きさで、落ちていた版が約 2.5 GB。約 1.13 GB（iPhone）・約 1.46 GB（iPad）の版は
  // 実機で落ちなかった（2026-11-04、作者）。PC の大きさは往復の増えだけを見る。
  { id: "webgpu-phone", width: 390, height: 844, dpr: 3, mobile: true, webgl: false, memoryTotalMB: 1200, memoryTotalConfirmed: true },
  { id: "webgpu-ipad", width: 820, height: 1180, dpr: 2, mobile: true, webgl: false, memoryTotalMB: 1500, memoryTotalConfirmed: true },
  { id: "webgl2-wide", width: 1280, height: 800, dpr: 2, mobile: false, webgl: true },
  { id: "webgpu-2025", width: 1280, height: 800, dpr: 2, mobile: false, webgl: false, edition: "2025" },
];
/** メモリを見る頁。描画の場面を撮り終えてから、往復の増えと上限を見る。 */
const MEMORY_PAGES = ["webgpu-wide", "webgpu-phone", "webgpu-ipad"];
const SCENES = [
  // 起動したままの渋谷。透ける上屋とホームが視界を覆う（同心円の縞の出た所）。視点が毎回同じに
  // 決まるので、WebGPU と WebGL2 の比べもここでする。
  { id: "shibuya-follow", page: "webgpu-wide", camera: "follow", parity: true },
  { id: "shibuya-follow", page: "webgpu-phone", camera: "follow" },
  { id: "shibuya-follow", page: "webgl2-wide", camera: "follow", parity: true },
  { id: "shibuya-follow", page: "webgpu-2025", camera: "follow" },
  // 俯瞰の横縞の出た所（e04863f）。屋根と壁の縁の陰が多く、直した版でも 1.69（WebGL2 は 1.39）。
  // 俯瞰の視点は、それまでの操作で位置が変わるので、経路の比べはしない。
  { id: "overhead-1100", page: "webgpu-wide", camera: "map", warpM: 1100, aoPatternLimit: 2.2 },
  { id: "overhead-1100", page: "webgl2-wide", camera: "map", warpM: 1100, aoPatternLimit: 2.2 },
  // 直した版で 1.19、縞のあった版でも 1.21（透ける建物が無い所）。
  { id: "follow-1800", page: "webgpu-wide", camera: "follow", warpM: 1800, aoPatternLimit: 1.5 },
  // 縞のあった版は 1.63、直した版は 0.94。
  { id: "cab-1100", page: "webgpu-wide", camera: "cab", warpM: 1100 },
];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function launchChrome() {
  const userDataDir = join(tmpdir(), `render-check-${process.pid}`);
  mkdirSync(userDataDir, { recursive: true });
  const proc = spawn(CHROME, [
    "--headless", "--lang=ja", `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${userDataDir}`,
    "--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--enable-unsafe-webgpu", "--enable-precise-memory-info",
    "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows", "about:blank",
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
    if (m.method === "Log.entryAdded" && m.params.entry.level === "error") problems.push(`log: ${m.params.entry.text.slice(0, 300)}`);
  });
  const send = (method, params = {}) => new Promise((resolve) => { const i = ++id; pending.set(i, resolve); ws.send(JSON.stringify({ id: i, method, params })); });
  const evaluate = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r.result?.exceptionDetails) throw new Error(`評価に失敗: ${expression.slice(0, 80)}: ${JSON.stringify(r.result.exceptionDetails).slice(0, 300)}`);
    return r.result?.result?.value;
  };
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Log.enable");
  await send("HeapProfiler.enable");
  return { proc, ws, send, evaluate, problems };
}

async function openPage(cdp, page) {
  cdp.problems.length = 0;
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: page.width, height: page.height, deviceScaleFactor: page.dpr, mobile: page.mobile });
  if (page.webgl) {
    const r = await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: "Object.defineProperty(navigator, 'gpu', { get: () => undefined })" });
    page.scriptId = r.result.identifier;
  }
  const memoryHook = ONLY.includes("memory") && MEMORY_PAGES.includes(page.id)
    ? (await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: GPU_MEMORY_HOOK })).result.identifier
    : null;
  let heapPeakMB = 0;
  // 年代を指定して開くと、開いた直後の画（runtime/openingFilm.ts）は流れない。
  const opening = new URL(APP_URL);
  if (!opening.searchParams.has("scenario")) opening.searchParams.set("scenario", "tamaden-2025");
  await cdp.send("Page.navigate", { url: opening.toString() });
  const t0 = Date.now();
  const waitReady = async (scenario) => {
    for (;;) {
      await sleep(1000);
      const ready = await cdp.evaluate(`(() => { const d = document.querySelector('.sim-stage')?.dataset; return d?.worldLifecycle === 'ready' && (d?.scenarioId ?? '').includes('${scenario}') && !!window.__tamadenRenderDebug && !!window.__tamadenSimState; })()`).catch(() => false);
      heapPeakMB = Math.max(heapPeakMB, (await cdp.evaluate("performance.memory?.totalJSHeapSize ?? 0").catch(() => 0)) / MB);
      if (ready) return;
      if (Date.now() - t0 > 180000) throw new Error(`${page.id}: 3分たっても ${scenario} が ready にならない`);
    }
  };
  // 開いたときの年代はアプリが決める（d9e79ebf から2025年版）。まずそれで組み上がるのを待つ。
  await waitReady("");
  const edition = page.edition ?? "1969";
  const opened = await cdp.evaluate("document.querySelector('.sim-stage')?.dataset.scenarioId ?? ''");
  if (!opened.includes(edition)) {
    // 年代は画面の切り替えボタンで替える（使う人と同じ道）。
    await cdp.evaluate(`[...document.querySelectorAll('[aria-label="年代切り替え"] button')].find((b) => b.textContent.trim() === '${edition}').click()`);
    await waitReady(edition);
  }
  // タイルと影の段が落ち着くまで待つ。
  await sleep(8000);
  // 読み込みの幕が開いて、図面から実物になり終わるまで待つ（editionSweep.ts の OPENING）。
  for (let i = 0; !(await cdp.evaluate("(() => { const d = document.querySelector('canvas.three-canvas')?.dataset; return !!d?.loadingDismissMs && d.yearSweep === '0'; })()")); i += 1) {
    if (i >= 240) throw new Error(`${page.id}: 2分たっても、読み込みの幕が開き終わらない`);
    await sleep(500);
  }
  await cdp.evaluate(`(() => { const s = document.createElement('style'); s.textContent = '*{visibility:hidden!important} canvas.three-canvas{visibility:visible!important}'; document.head.appendChild(s); })()`);
  const backend = await cdp.evaluate("window.__tamadenRendererBackend");
  if (page.scriptId) await cdp.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: page.scriptId });
  if (memoryHook) await cdp.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: memoryHook });
  return { backend, loadS: (Date.now() - t0) / 1000, heapPeakMB };
}

async function capture(cdp) {
  const r = await cdp.send("Page.captureScreenshot", { format: "png" });
  return decodePng(Buffer.from(r.result.data, "base64"));
}

/** 画が描き直されるのを待ってから撮る。AO の切り替えはノードの組み直しなので、一色の画のうちは待つ。 */
async function settledCapture(cdp, waitMs = 2500) {
  await sleep(waitMs);
  for (let i = 0; i < 10; i += 1) {
    const image = await capture(cdp);
    if (stats(luma(image)).std >= LIMITS.minLumaStd) return image;
    await sleep(1500);
  }
  return capture(cdp);
}

async function setCamera(cdp, mode) {
  for (let i = 0; i < 8; i += 1) {
    // canvas の dataset は毎 frame 書かれる。__tamadenSimState は時間で間引くので、時計を止めると変わらない。
    if ((await cdp.evaluate("document.querySelector('canvas.three-canvas').dataset.cameraMode")) === mode) return;
    await cdp.evaluate("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'c' }))");
    await sleep(1200);
  }
  throw new Error(`視点を ${mode} にできない`);
}

/**
 * 撮り比べの間は時計を止める。描画ループは performance.now の差で進むので、そこを止めると、
 * 画は描き続けたまま、車・対向列車・車体の揺れが動かなくなる。アプリ側には手を入れない。
 */
const FREEZE_CLOCK = `(() => { if (!window.__renderCheckClock) { const real = performance.now.bind(performance); window.__renderCheckClock = { real, frozenAt: null }; performance.now = () => window.__renderCheckClock.frozenAt ?? real(); } })()`;
const setClockFrozen = async (cdp, frozen) => {
  await cdp.evaluate(FREEZE_CLOCK);
  await cdp.evaluate(`window.__renderCheckClock.frozenAt = ${frozen ? "window.__renderCheckClock.real()" : "null"}`);
};

const setAo = (cdp, enabled) => cdp.evaluate(`window.__tamadenRenderDebug.gtaoPass.enabled = ${enabled}`);

// ---- メモリ ----

const MB = 1024 * 1024;

/**
 * GPU の確保を足す。texture は画素の形式と大きさ・mip・sample から見積もる。
 *
 * 持ち主（場面の中のどの部品のために作ったか）でも足す。three が物を1つ描く入口
 * （renderer.renderObject）で、その物の親の名前を「今の持ち主」にし、その間に作られた
 * buffer と texture をその持ち主の分にする。往復で増えたとき、どこが捨てていないかが分かる。
 * 描く物の外で作る物（後処理・影の描画先など）は「描画先・後処理」、レンダラが
 * __tamadenRenderDebug に出る前（起動の途中）に作った物は「起動の途中」にまとめる。
 */
const GPU_MEMORY_HOOK = `(() => {
  if (!window.GPUDevice) return;
  const BYTES = { r8unorm: 1, rg8unorm: 2, rgba8unorm: 4, 'rgba8unorm-srgb': 4, bgra8unorm: 4, 'bgra8unorm-srgb': 4, r16float: 2, rg16float: 4, rgba16float: 8, r32float: 4, rg32float: 8, rgba32float: 16, depth16unorm: 2, depth24plus: 4, 'depth24plus-stencil8': 4, depth32float: 4, 'depth32float-stencil8': 5, rgb10a2unorm: 4, rg11b10ufloat: 4 };
  const bytesPerTexel = (format) => BYTES[format] ?? (/bc1|bc4|etc2-rgb8|eac-r11/.test(format) ? 0.5 : /bc|astc|etc|eac/.test(format) ? 1 : 4);
  const memory = window.__renderCheckGpuMemory = { texture: 0, buffer: 0, owners: {} };
  let rendererSeen = false;
  let owner = null;
  // 場面の下の2段の名前（版の下は層まで）。名前の無い段は型の名前。
  const ownerOf = (object) => {
    // 親の無い物は後処理の全画面の板など。
    if (!object.parent) return '描画先・後処理';
    const chain = [];
    for (let o = object; o && o.parent; o = o.parent) chain.push(o.name || o.type);
    chain.reverse();
    return chain.slice(0, chain[0]?.startsWith('world-edition') ? 3 : 1).join(' / ').slice(0, 90) || '(場面)';
  };
  let debug;
  Object.defineProperty(window, '__tamadenRenderDebug', {
    configurable: true,
    get: () => debug,
    set: (value) => {
      debug = value;
      const renderer = value?.renderer;
      if (!renderer || renderer.__ownerHooked) return;
      renderer.__ownerHooked = true;
      rendererSeen = true;
      const renderObject = renderer.renderObject.bind(renderer);
      renderer.renderObject = (object, ...rest) => {
        const previous = owner;
        owner = ownerOf(object);
        try { return renderObject(object, ...rest); } finally { owner = previous; }
      };
    },
  });
  // 描画先の texture（影マップなど）は、ある物を描く途中で初めて作られることがあるので、
  // そのときの持ち主ではなく「描画先・後処理」に入れる。
  const track = (object, kind, bytes, attachment = false) => {
    const who = attachment ? '描画先・後処理' : owner ?? (rendererSeen ? '描画先・後処理' : '起動の途中');
    memory[kind] += bytes;
    const slot = memory.owners[who] ??= { texture: 0, buffer: 0 };
    slot[kind] += bytes;
    const destroy = object.destroy.bind(object);
    let live = true;
    object.destroy = () => { if (live) { live = false; memory[kind] -= bytes; slot[kind] -= bytes; } destroy(); };
    return object;
  };
  const { createTexture, createBuffer } = GPUDevice.prototype;
  GPUDevice.prototype.createTexture = function (descriptor) {
    const size = descriptor.size;
    const width = size.width ?? size[0], height = size.height ?? size[1] ?? 1, layers = size.depthOrArrayLayers ?? size[2] ?? 1;
    let texels = 0;
    for (let level = 0; level < (descriptor.mipLevelCount ?? 1); level += 1) texels += Math.max(1, width >> level) * Math.max(1, height >> level) * layers;
    // GPUTextureUsage.RENDER_ATTACHMENT は 0x10。
    return track(createTexture.call(this, descriptor), 'texture', texels * bytesPerTexel(descriptor.format) * (descriptor.sampleCount ?? 1), (descriptor.usage & 0x10) !== 0);
  };
  GPUDevice.prototype.createBuffer = function (descriptor) {
    return track(createBuffer.call(this, descriptor), 'buffer', descriptor.size);
  };
})()`;

/** GC をかけてから、GPU の確保と JS のヒープを MB で読む。 */
async function memorySnapshot(cdp) {
  await cdp.send("HeapProfiler.collectGarbage");
  await sleep(500);
  const m = await cdp.evaluate("({ texture: window.__renderCheckGpuMemory?.texture ?? NaN, buffer: window.__renderCheckGpuMemory?.buffer ?? NaN, owners: window.__renderCheckGpuMemory?.owners ?? {}, heap: performance.memory.usedJSHeapSize })");
  const owners = Object.fromEntries(Object.entries(m.owners).map(([who, o]) => [who, (o.texture + o.buffer) / MB]));
  return { textureMB: m.texture / MB, bufferMB: m.buffer / MB, heapMB: m.heap / MB, owners };
}

/** 縦にドラッグする（視点を上下に振る）。iPhone で読み込み直しが出た操作。 */
async function dragVertically(cdp, page) {
  const x = Math.round(page.width / 2), y = Math.round(page.height / 2);
  for (const dy of [page.height * 0.3, -page.height * 0.3]) {
    await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
    for (let k = 1; k <= 8; k += 1) {
      await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y: Math.round(y + (dy * k) / 8), button: "left", buttons: 1 });
      await sleep(16);
    }
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y: Math.round(y + dy), button: "left", clickCount: 1 });
  }
}

const clickByLabel = (cdp, label) => cdp.evaluate(`(() => { const b = document.querySelector('button[aria-label="${label}"]'); if (!b) return false; b.click(); return true; })()`);
const selectInspectionView = (cdp, view) => cdp.evaluate(`(() => { const el = document.querySelector('select[aria-label="車体検査視点"]'); if (!el) return false; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, '${view}'); el.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);

async function waitWorldReady(cdp, scenario) {
  const t0 = Date.now();
  for (;;) {
    await sleep(500);
    const ready = await cdp.evaluate(`(() => { const d = document.querySelector('.sim-stage')?.dataset; return d?.worldLifecycle === 'ready' && (d?.scenarioId ?? '').includes('${scenario}'); })()`).catch(() => false);
    if (ready) return;
    if (Date.now() - t0 > 180000) throw new Error(`3分たっても ${scenario} が ready にならない`);
  }
}
const pressEdition = (cdp, edition) => cdp.evaluate(`[...document.querySelectorAll('[aria-label="年代切り替え"] button')].find((b) => b.textContent.trim() === '${edition}').click()`);
const warpTo = (cdp, distance_m) => cdp.evaluate(`window.__tamadenWarp(${distance_m})`);

/**
 * 1往復：4つの視点を順に替えて、替えた直後に縦へドラッグする。そのあと車体検査に入り、
 * 正投影（front・left-side）と透視（right-30）を替えて出る。最後にワープし、年代を
 * 読み込みの途中で替え戻してから、読み終えるまで往復する。
 *
 * 年代の往復を入れたのは 2026-11-07。iPhone で通しに乗ると、ワープと年代の切り替えを
 * 重ねたあとに落ちていた。途中で替え戻すと LOD1 の建物を組み直し、そのたびに古い index の
 * GPU バッファが残っていた（1往復で約 7 MB）。待ってから替えるだけでは出ない。
 */
async function memoryRound(cdp, page) {
  for (const mode of ["map", "cab", "passenger", "follow"]) {
    await setCamera(cdp, mode);
    await dragVertically(cdp, page);
    await sleep(1500);
  }
  const drawerOpen = await cdp.evaluate(`!!document.querySelector('button[aria-label="車体検査モードを開始"]')`);
  if (!drawerOpen && !(await clickByLabel(cdp, "ツールパネルを開く"))) throw new Error("道具の引き出しが開けない");
  await sleep(500);
  if (!(await clickByLabel(cdp, "車体検査モードを開始"))) throw new Error("車体検査に入れない");
  await sleep(2500);
  for (const view of ["front", "right-30", "left-side", "right-30"]) {
    if (!(await selectInspectionView(cdp, view))) throw new Error(`検査視点 ${view} を選べない`);
    await sleep(2000);
  }
  if (!(await clickByLabel(cdp, "車体検査モードを終了"))) throw new Error("車体検査を終えられない");
  await sleep(2000);
  const home = page.edition ?? "1969";
  const other = home === "1969" ? "2025" : "1969";
  for (const distance_m of [2400, 600]) { await warpTo(cdp, distance_m); await sleep(2500); }
  await pressEdition(cdp, other);
  await sleep(300);
  await warpTo(cdp, 2400);
  await sleep(700);
  await pressEdition(cdp, home);
  await waitWorldReady(cdp, home);
  await pressEdition(cdp, other);
  await waitWorldReady(cdp, other);
  await sleep(2000);
  await pressEdition(cdp, home);
  await waitWorldReady(cdp, home);
  await warpTo(cdp, 0);
  await sleep(4000);
}

async function memoryReport(cdp, page, opened) {
  const ready = await memorySnapshot(cdp);
  // 時計を止めて、対向列車と車を止める。動いていると、往復の間に初めて画面に入った列車の形が
  // GPU へ送られ、漏れでない増えが出る（2026-11-04、往復ごとに数 MB）。
  await setClockFrozen(cdp, true);
  let first, third;
  try {
    await memoryRound(cdp, page);
    first = await memorySnapshot(cdp);
    await memoryRound(cdp, page);
    await memoryRound(cdp, page);
    third = await memorySnapshot(cdp);
  } finally {
    await setClockFrozen(cdp, false);
  }
  const growth = (key) => (third[key] - first[key]) / 2;
  const peakGpuMB = Math.max(ready.textureMB + ready.bufferMB, third.textureMB + third.bufferMB);
  // 持ち主ごと：ready の量の多い順と、往復ごとに 0.5 MB より増えた持ち主。
  const ownersReady = Object.entries(ready.owners).sort((a, b) => b[1] - a[1]).slice(0, 8);
  const ownersGrowth = [...new Set([...Object.keys(first.owners), ...Object.keys(third.owners)])]
    .map((who) => [who, ((third.owners[who] ?? 0) - (first.owners[who] ?? 0)) / 2])
    .filter(([, mb]) => mb > 0.5)
    .sort((a, b) => b[1] - a[1]);
  return {
    ownersReady,
    ownersGrowth,
    heapPeakMB: opened.heapPeakMB,
    readyTextureMB: ready.textureMB,
    readyBufferMB: ready.bufferMB,
    readyHeapMB: ready.heapMB,
    growthTextureMB: growth("textureMB"),
    growthBufferMB: growth("bufferMB"),
    growthHeapMB: growth("heapMB"),
    totalMB: opened.heapPeakMB + peakGpuMB,
  };
}

// ---- 画の数 ----

function luma({ width, height, rgb }) {
  const out = new Float32Array(width * height);
  for (let i = 0; i < out.length; i += 1) out[i] = 0.2126 * rgb[i * 3] + 0.7152 * rgb[i * 3 + 1] + 0.0722 * rgb[i * 3 + 2];
  return Object.assign(out, { width, height });
}

function stats(values, mask = null) {
  let n = 0;
  let sum = 0;
  let sumSq = 0;
  for (let i = 0; i < values.length; i += 1) {
    if (mask && !mask[i]) continue;
    n += 1;
    sum += values[i];
    sumSq += values[i] * values[i];
  }
  const mean = sum / Math.max(1, n);
  return { n, mean, std: Math.sqrt(Math.max(0, sumSq / Math.max(1, n) - mean * mean)), rms: Math.sqrt(sumSq / Math.max(1, n)) };
}

/** 縦横 radius 画素の箱の平均。積分画像で求める。 */
function boxBlur(values, width, height, radius) {
  const integral = new Float64Array((width + 1) * (height + 1));
  for (let y = 0; y < height; y += 1) {
    let row = 0;
    for (let x = 0; x < width; x += 1) {
      row += values[y * width + x];
      integral[(y + 1) * (width + 1) + x + 1] = integral[y * (width + 1) + x + 1] + row;
    }
  }
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(height, y + radius + 1);
    for (let x = 0; x < width; x += 1) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(width, x + radius + 1);
      const s = integral[y1 * (width + 1) + x1] - integral[y0 * (width + 1) + x1] - integral[y1 * (width + 1) + x0] + integral[y0 * (width + 1) + x0];
      out[y * width + x] = s / ((x1 - x0) * (y1 - y0));
    }
  }
  return out;
}

/**
 * AO の差を調べる。AO なしを2回撮り、その間に動いた所（車・時計で動く物）は外す。
 * 差から箱の平均（半径6画素）を引いた高域の RMS が、縞の強さ。AO はもともとぼかした
 * 低い周波数の陰なので、正しく効いていればここはほぼ0になる。
 */
function aoReport(off1, on, off2) {
  const a = luma(off1);
  const b = luma(on);
  const c = luma(off2);
  const { width, height } = a;
  const motion = new Float32Array(a.length);
  for (let i = 0; i < a.length; i += 1) motion[i] = Math.abs(a[i] - c[i]);
  const motionNear = boxBlur(motion, width, height, 4);
  const mask = new Uint8Array(a.length);
  const diff = new Float32Array(a.length);
  let brighten = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff[i] = (a[i] + c[i]) / 2 - b[i];
    mask[i] = motionNear[i] < 0.5 ? 1 : 0;
    if (mask[i] && diff[i] < -3) brighten += 1;
  }
  const smooth = boxBlur(diff, width, height, 6);
  const high = new Float32Array(a.length);
  for (let i = 0; i < a.length; i += 1) high[i] = diff[i] - smooth[i];
  const kept = stats(mask.map((m) => m)).mean;
  return {
    patternRms: stats(high, mask).rms,
    darkenMean: stats(diff, mask).mean,
    brightenFraction: brighten / Math.max(1, stats(mask).mean * a.length),
    keptFraction: kept,
    diff,
    width,
    height,
  };
}

/** 32画素の升ごとの平均の明るさの差。 */
function parityReport(x, y) {
  const a = luma(x);
  const b = luma(y);
  const tile = 32;
  const diffs = [];
  for (let ty = 0; ty + tile <= a.height; ty += tile) {
    for (let tx = 0; tx + tile <= a.width; tx += tile) {
      let d = 0;
      for (let yy = ty; yy < ty + tile; yy += 1) for (let xx = tx; xx < tx + tile; xx += 1) d += a[yy * a.width + xx] - b[yy * a.width + xx];
      diffs.push(Math.abs(d / (tile * tile)));
    }
  }
  diffs.sort((p, q) => p - q);
  return { tileP90: diffs[Math.floor(diffs.length * 0.9)] ?? 0, tileMax: diffs[diffs.length - 1] ?? 0 };
}

// ---- 画を書き出す ----

function diffImage({ diff, width, height }) {
  // 暗くなった所を黒へ、明るくなった所を赤へ、8倍にして描く。
  const rgb = Buffer.alloc(width * height * 3);
  for (let i = 0; i < diff.length; i += 1) {
    const d = diff[i] * 8;
    const g = Math.max(0, Math.min(255, 255 - d));
    rgb[i * 3] = d < 0 ? 255 : g;
    rgb[i * 3 + 1] = d < 0 ? Math.max(0, 255 + d) : g;
    rgb[i * 3 + 2] = d < 0 ? Math.max(0, 255 + d) : g;
  }
  return { width, height, rgb };
}

function downscale(image, targetWidth) {
  const factor = Math.max(1, Math.ceil(image.width / targetWidth));
  const width = Math.floor(image.width / factor);
  const height = Math.floor(image.height / factor);
  const rgb = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      for (let k = 0; k < 3; k += 1) {
        let s = 0;
        for (let yy = 0; yy < factor; yy += 1) for (let xx = 0; xx < factor; xx += 1) s += image.rgb[((y * factor + yy) * image.width + x * factor + xx) * 3 + k];
        rgb[(y * width + x) * 3 + k] = s / (factor * factor);
      }
    }
  }
  return { width, height, rgb };
}

/** 場面ごとに「AO あり」と「AO の差」を横に並べ、縦に積む。スマホで1枚で見られる幅にする。 */
function contactSheet(rows) {
  const cell = 360;
  const gap = 8;
  const scaled = rows.map((images) => images.map((image) => downscale(image, cell)));
  const width = Math.max(...scaled.map((r) => r.reduce((w, image) => w + image.width + gap, 0)));
  const height = scaled.reduce((h, r) => h + Math.max(...r.map((image) => image.height)) + gap, 0);
  const rgb = Buffer.alloc(width * height * 3, 255);
  let top = 0;
  for (const r of scaled) {
    let left = 0;
    for (const image of r) {
      for (let y = 0; y < image.height; y += 1) image.rgb.copy(rgb, ((top + y) * width + left) * 3, y * image.width * 3, (y + 1) * image.width * 3);
      left += image.width + gap;
    }
    top += Math.max(...r.map((image) => image.height)) + gap;
  }
  return { width, height, rgb };
}

const savePng = (path, image) => writeFileSync(path, encodePng(image.width, image.height, image.rgb));

// ---- 本体 ----

mkdirSync(OUT, { recursive: true });
const cdp = await launchChrome();
const results = [];
const sheetRows = [];
const parityShots = new Map();
const fail = (result, message) => { result.failures.push(message); };
try {
  for (const page of PAGES) {
    const scenes = SCENES.filter((s) => s.page === page.id);
    if (page.webgl && !ONLY.includes("parity") && !ONLY.includes("startup") && !ONLY.includes("ao")) continue;
    console.log(`[${page.id}] 開いています`);
    let opened;
    try {
      opened = await openPage(cdp, page);
    } catch (error) {
      results.push({ id: `${page.id}/起動`, failures: [String(error.message ?? error)], problems: [...cdp.problems] });
      console.log(`  NG ${error.message}`);
      continue;
    }
    const pageResult = { id: `${page.id}/起動`, backend: opened.backend, loadS: opened.loadS, failures: [], problems: [...cdp.problems] };
    const expected = page.webgl ? "webgl2" : "webgpu";
    if (ONLY.includes("startup")) {
      if (opened.backend !== expected) fail(pageResult, `経路が ${opened.backend}（${expected} のはず）`);
      if (pageResult.problems.length) fail(pageResult, `エラー ${pageResult.problems.length} 件`);
    }
    results.push(pageResult);
    for (const scene of scenes) {
      const result = { id: `${page.id}/${scene.id}`, failures: [] };
      cdp.problems.length = 0;
      try {
      if (scene.warpM !== undefined) { await cdp.evaluate(`window.__tamadenWarp(${scene.warpM})`); await sleep(4000); }
      await setCamera(cdp, scene.camera);
      await setAo(cdp, true);
      await sleep(1500);
      await setClockFrozen(cdp, true);
      const on = await settledCapture(cdp, 4000);
      const onStats = stats(luma(on));
      result.lumaStd = onStats.std;
      if (onStats.std < LIMITS.minLumaStd) fail(result, `画が一色（明るさの標準偏差 ${onStats.std.toFixed(1)}）`);
      const name = `${page.id}-${scene.id}`;
      savePng(join(OUT, `${name}.png`), on);
      const row = [on];
      if (ONLY.includes("ao")) {
        await setAo(cdp, false);
        const off1 = await settledCapture(cdp);
        const off2 = await settledCapture(cdp, 1000);
        await setAo(cdp, true);
        const ao = aoReport(off1, on, off2);
        Object.assign(result, { aoPatternRms: ao.patternRms, aoDarkenMean: ao.darkenMean, aoBrightenFraction: ao.brightenFraction, aoKeptFraction: ao.keptFraction });
        const patternLimit = scene.aoPatternLimit ?? LIMITS.aoPatternRms;
        if (ao.patternRms > patternLimit) fail(result, `AO が模様を作っている（高域の RMS ${ao.patternRms.toFixed(2)} > ${patternLimit}）`);
        if (ao.brightenFraction > LIMITS.aoBrightenFraction) fail(result, `AO で明るくなった画素 ${(ao.brightenFraction * 100).toFixed(2)}%`);
        const diff = diffImage(ao);
        savePng(join(OUT, `${name}-ao-diff.png`), diff);
        row.push(diff);
      }
      await setClockFrozen(cdp, false);
      await sleep(1500);
      if (ONLY.includes("parity") && scene.parity) {
        if (parityShots.has(scene.id)) {
          const parity = parityReport(parityShots.get(scene.id), on);
          Object.assign(result, { parityTileP90: parity.tileP90, parityTileMax: parity.tileMax });
          if (parity.tileP90 > LIMITS.parityTileP90) fail(result, `WebGPU と WebGL2 で画が違う（升の差の90%点 ${parity.tileP90.toFixed(1)} > ${LIMITS.parityTileP90}）`);
        } else parityShots.set(scene.id, on);
      }
      sheetRows.push(row);
      } catch (error) {
        // 途中で頁が読み込み直された（dev server の HMR など）ときも、残りの場面へ進む。
        fail(result, `撮れなかった：${String(error.message ?? error).slice(0, 200)}`);
        await setClockFrozen(cdp, false).catch(() => {});
      }
      result.problems = [...cdp.problems];
      if (ONLY.includes("startup") && result.problems.length) fail(result, `エラー ${result.problems.length} 件`);
      results.push(result);
      console.log(`  ${result.id}: ${result.failures.length ? "NG " + result.failures.join("／") : "OK"}`);
    }
    if (ONLY.includes("memory") && MEMORY_PAGES.includes(page.id)) {
      const result = { id: `${page.id}/メモリ`, failures: [] };
      cdp.problems.length = 0;
      try {
        const m = await memoryReport(cdp, page, opened);
        result.memory = m;
        const growers = m.ownersGrowth.length ? `（増えた持ち主：${m.ownersGrowth.slice(0, 3).map(([who, mb]) => `${who} ${mb.toFixed(1)}`).join("、")}）` : "";
        if (m.growthTextureMB > LIMITS.memoryGrowthTextureMB) fail(result, `往復で texture が ${m.growthTextureMB.toFixed(0)} MB ずつ増える${growers}`);
        if (m.growthBufferMB > LIMITS.memoryGrowthBufferMB) fail(result, `往復で buffer が ${m.growthBufferMB.toFixed(0)} MB ずつ増える${growers}`);
        if (m.growthHeapMB > LIMITS.memoryGrowthHeapMB) fail(result, `往復で GC のあとのヒープが ${m.growthHeapMB.toFixed(0)} MB ずつ増える`);
        if (m.heapPeakMB > LIMITS.memoryLoadHeapPeakMB) fail(result, `読み込みの間のヒープの山 ${m.heapPeakMB.toFixed(0)} MB > ${LIMITS.memoryLoadHeapPeakMB}`);
        if (page.memoryTotalMB && m.totalMB > page.memoryTotalMB) {
          if (page.memoryTotalConfirmed) fail(result, `合計 ${m.totalMB.toFixed(0)} MB > ${page.memoryTotalMB}`);
          else result.warnings = [`合計 ${m.totalMB.toFixed(0)} MB が目安 ${page.memoryTotalMB} を超える（実機で確かめるまで NG にしない）`];
        }
      } catch (error) {
        fail(result, `測れなかった：${String(error.message ?? error).slice(0, 200)}`);
      }
      result.problems = [...cdp.problems];
      if (result.problems.length) fail(result, `エラー ${result.problems.length} 件`);
      results.push(result);
      console.log(`  ${result.id}: ${result.failures.length ? "NG " + result.failures.join("／") : "OK"}${result.warnings ? "（" + result.warnings.join("／") + "）" : ""}`);
    }
  }
} finally {
  try { cdp.ws.close(); } catch { /* 閉じ済み */ }
  cdp.proc.kill();
}

if (sheetRows.length) savePng(join(OUT, "sheet.png"), contactSheet(sheetRows));
writeFileSync(join(OUT, "report.json"), JSON.stringify({ url: APP_URL, limits: LIMITS, results }, null, 2));
const fmt = (v, digits = 2) => (v === undefined ? "" : Number(v).toFixed(digits));
const lines = [
  `# 描画の検査 ${stamp}`,
  "",
  `対象：${APP_URL} ・ 判定の線：AO の模様 ${LIMITS.aoPatternRms}（場面ごとの線は check-render.mjs）・AO で明るくなる画素 ${LIMITS.aoBrightenFraction * 100}%・経路の升の差の90%点 ${LIMITS.parityTileP90}`,
  "",
  "| 場面 | 判定 | AO の模様 | AO の暗さ | 経路の升の差（90%点） | 備考 |",
  "|---|---|---|---|---|---|",
  ...results.map((r) => `| ${r.id} | ${r.failures.length ? "NG" : "OK"} | ${fmt(r.aoPatternRms)} | ${fmt(r.aoDarkenMean)} | ${fmt(r.parityTileP90, 1)} | ${[...r.failures, ...(r.backend ? [`${r.backend}、${r.loadS.toFixed(0)} 秒`] : [])].join("／")} |`),
  "",
  ...(results.some((r) => r.memory) ? [
    `## メモリ（MB）`,
    "",
    `判定の線：往復ごとの増え texture ${LIMITS.memoryGrowthTextureMB}・buffer ${LIMITS.memoryGrowthBufferMB}・ヒープ ${LIMITS.memoryGrowthHeapMB}、読み込みのヒープの山 ${LIMITS.memoryLoadHeapPeakMB}、合計の目安は頁ごと（${PAGES.filter((p) => p.memoryTotalMB).map((p) => `${p.id} ${p.memoryTotalMB}`).join("・")}）`,
    "",
    "| 頁 | 判定 | ヒープの山 | ready の texture | buffer | ヒープ（GC 後） | 往復の増え texture | buffer | ヒープ | 合計 |",
    "|---|---|---|---|---|---|---|---|---|---|",
    ...results.filter((r) => r.memory).map(({ id, failures, warnings, memory: m }) => `| ${id} | ${failures.length ? "NG" : warnings ? "OK（目安超え）" : "OK"} | ${fmt(m.heapPeakMB, 0)} | ${fmt(m.readyTextureMB, 0)} | ${fmt(m.readyBufferMB, 0)} | ${fmt(m.readyHeapMB, 0)} | ${fmt(m.growthTextureMB, 1)} | ${fmt(m.growthBufferMB, 1)} | ${fmt(m.growthHeapMB, 1)} | ${fmt(m.totalMB, 0)} |`),
    "",
    "GPU の持ち主（texture と buffer の合計、MB）。ready の多い順と、往復ごとに 0.5 MB より増えた持ち主：",
    "",
    ...results.filter((r) => r.memory).flatMap(({ id, memory: m }) => [
      `- ${id}：${m.ownersReady.map(([who, mb]) => `${who} ${fmt(mb, 0)}`).join("、")}`,
      `  - 往復で増えた：${m.ownersGrowth.length ? m.ownersGrowth.map(([who, mb]) => `${who} +${fmt(mb, 1)}`).join("、") : "なし"}`,
    ]),
    "",
  ] : []),
  ...results.filter((r) => r.problems?.length).flatMap((r) => [`## ${r.id} のエラー`, "", ...r.problems.map((p) => `- ${p}`), ""]),
];
writeFileSync(join(OUT, "report.md"), lines.join("\n"));
const failed = results.filter((r) => r.failures.length);
console.log(`\n${OUT}/report.md ・ ${failed.length ? `NG ${failed.length} 件` : "すべて OK"}`);
process.exitCode = failed.length ? 1 : 0;
