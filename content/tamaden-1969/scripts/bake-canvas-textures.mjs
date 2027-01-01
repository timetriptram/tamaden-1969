#!/usr/bin/env node
// canvas で描くテクスチャのうち大きい物を、KTX2 に焼く（runtime/bakedTextures.ts）。
//
// アプリを headless Chrome で起動し、場面の中で描かれた canvas をそのまま取り出して、
// basisu（Homebrew の basis_universal）で KTX2 にする。描く手順に渡す値（運転台の印の位置など）
// を、ここで組み立て直さずに済む。
//
// 使い方（dev server が要る）：
//   node content/tamaden-1969/scripts/bake-canvas-textures.mjs [--url http://localhost:3000/] [--port 9493]
// proceduralTextures.ts・deha200CabDetail.ts の描き方を変えたら回す。焼いた物があると、
// アプリは描かずにそれを使うので、回さないと直した画が出ない。

import { execFile, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync, rmSync, statSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const option = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
const APP_URL = option("url", "http://localhost:3000/");
const CDP_PORT = Number(option("port", 9493));
const CHROME = option("chrome", `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell`);
const OUT = join(dirname(fileURLToPath(import.meta.url)), "../../../public/tamaden-1969/baked");

/**
 * 焼く id と形式。焼いた物は初回の転送量に入る（1969年版の上限 2 MB、basic-performance-budget.json）。
 * - 計器の文字板（cab-dials）：黒い地の暗いぼかしが ETC1S では同心円の段になるので UASTC。
 *   GPU では ASTC 4×4（1画素1バイト）。運転台の atlas の残りは ETC1S の品質最大（2026-11-09、
 *   文字板を分けて焼き、atlas 576 KB → 文字板と残りで約 250 KB。作者が選んだ）。
 * - ほかは ETC1S。GPU では ETC2（不透明は1画素 0.5 バイト、α つきは1バイト）。
 * 選んだ形式は、2026-11-06 に拡大した比べを作者が見て決めた。
 * - アスファルトの色は ETC1S の品質を最大にする。既定では骨材の白い粒の明暗が弱くなった
 *   （明るさの標準偏差 20.0 → 18.9、最大で 19.7。作者が運転台からの比べを見て選んだ）。
 * - 法線は `-normal_map` を付けない。付けるとアスファルトの法線が 111 → 172 KB になり、
 *   拡大して比べても差が見えなかった。
 * 小さい物（512² 以下の地面・道床など）は焼かない。転送量のわりに減りが小さい。
 */
const BAKE = [
  { id: "cab-dials", codec: "uastc" },
  { id: "cab-atlas", codec: "etc1s", extra: ["-quality", "255"] },
  { id: "cab-atlas-roughness-metalness", codec: "etc1s" },
  { id: "asphalt", codec: "etc1s", extra: ["-quality", "100"] },
  { id: "asphalt-normal", codec: "etc1s" },
  { id: "kawara-roof", codec: "etc1s" },
  { id: "kawara-roof-normal", codec: "etc1s" },
  // 1969年の家の4枚は、初回の転送量に収めるため縮めて詰める（描いた大きさに対する倍率）。木造の正面は
  // 1軒に1枚で、512² で焼くと約380 KB の物が約135 KB になり、4倍に拡げて比べても窓の桟と板の継ぎ目が残る（2026-12-24）。
  { id: "facade-detail-timber-front", codec: "etc1s", scale: [0.5, 0.75], extra: ["-quality", "32"] },
  { id: "facade-detail-timber-1969", codec: "etc1s", scale: [0.75, 0.75] },
  { id: "facade-detail-mortar-1969", codec: "etc1s", scale: [0.75, 0.75] },
  // 窓の奥の見え方を2組に分けて10列にした（2026-12-24）。横0.75倍では110 KB で、2025年版の初回の転送量が上限を越えた。
  { id: "facade-detail-rc-1969", codec: "etc1s", scale: [0.5, 0.75], extra: ["-quality", "32"] },
  // 看板建築の正面の3枚。合わせて約590 KB あり、0.75倍で約390 KB になる。拡大して比べても窓の桟とレンガの目地が残る（2026-12-24）。
  { idPrefix: "facade-detail-kanban", codec: "etc1s", scale: [0.75, 0.75] },
  { idPrefix: "facade-detail-", codec: "etc1s" },
];

const CODEC_ARGS = {
  etc1s: ["-etc1s"],
  // RDO で zstd の効きを上げる（2 は画の差が拡大しても見えない所）。zstd は最大の 22 で締める：
  // 画は変わらずに運転台の atlas が 576 → 533 KB（2026-11-09、計器の文字板で初回の転送量が上限を
  // 越えたとき）。RDO を 4 に上げると更に 20 KB 減るが、文字板の誤差が 49 → 43 dB に落ちる。
  uastc: ["-uastc", "-uastc_rdo_l", "2", "-ktx2_zstandard_level", "22"],
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function collectCanvases() {
  const userDataDir = mkdtempSync(join(tmpdir(), "bake-canvas-"));
  const proc = spawn(CHROME, [
    "--headless", `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${userDataDir}`,
    "--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--enable-unsafe-webgpu", "about:blank",
  ], { stdio: "ignore" });
  try {
    let target;
    for (let i = 0; i < 50 && !target; i += 1) {
      await sleep(200);
      try { target = (await (await fetch(`http://127.0.0.1:${CDP_PORT}/json`)).json()).find((t) => t.type === "page"); } catch { /* まだ */ }
    }
    if (!target) throw new Error(`Chrome が port ${CDP_PORT} で立ち上がらない`);
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve) => ws.addEventListener("open", resolve));
    let id = 0;
    const pending = new Map();
    ws.addEventListener("message", (event) => { const m = JSON.parse(event.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
    const send = (method, params = {}) => new Promise((resolve) => { const i = ++id; pending.set(i, resolve); ws.send(JSON.stringify({ id: i, method, params })); });
    const evaluate = async (expression) => {
      const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 400));
      return r.result?.result?.value;
    };
    await send("Page.enable");
    // これがあると、アプリは焼いた物を読まずに描き、描いた canvas をここへ置く（bakedTextures.ts）。
    await send("Page.addScriptToEvaluateOnNewDocument", { source: "window.__tamadenBakeSources = new Map();" });
    await send("Page.navigate", { url: APP_URL });
    const t0 = Date.now();
    for (;;) {
      await sleep(1000);
      if (await evaluate("document.querySelector('.sim-stage')?.dataset.worldLifecycle === 'ready'").catch(() => false)) break;
      if (Date.now() - t0 > 180000) throw new Error("3分たっても ready にならない");
    }
    // 起点は2025年版なので、1969年版へ切り替え、家の絵が描き終わるまで待つ（壁の細部は街を組むときに描く）。
    await evaluate(`[...document.querySelectorAll('[aria-label="年代切り替え"] button')].find((b) => b.textContent.trim() === "1969")?.click()`);
    for (const t1 = Date.now(); !(await evaluate("[...window.__tamadenBakeSources.keys()].includes('facade-detail-shopfront')"));) {
      if (Date.now() - t1 > 90000) throw new Error("1969年版の家の絵が描かれない");
      await sleep(500);
    }
    await sleep(6000);
    return await evaluate(`[...window.__tamadenBakeSources].map(([id, { canvas, texture }]) => ({
      id, width: canvas.width, height: canvas.height, colorSpace: texture.colorSpace, flipY: texture.flipY,
      png: canvas.toDataURL('image/png'),
    }))`);
  } finally {
    proc.kill();
    // Chrome が閉じきるまでは、消している間にも中にファイルが増えるので、少し待って消し直す。
    rmSync(userDataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
}

const canvases = await collectCanvases();
const work = mkdtempSync(join(tmpdir(), "bake-png-"));
mkdirSync(OUT, { recursive: true });
for (const name of readdirSync(OUT)) if (name.endsWith(".ktx2")) rmSync(join(OUT, name));
const manifest = { textures: {} };
let totalBytes = 0;
for (const canvas of canvases.sort((a, b) => a.id.localeCompare(b.id))) {
  const rule = BAKE.find((r) => r.id === canvas.id || (r.idPrefix && canvas.id.startsWith(r.idPrefix)));
  if (!rule) continue;
  const png = join(work, `${canvas.id}.png`);
  writeFileSync(png, Buffer.from(canvas.png.split(",")[1], "base64"));
  const file = `${canvas.id}.ktx2`;
  const args = ["-ktx2", ...CODEC_ARGS[rule.codec], "-mipmap", "-quiet"];
  // 色でないデータ（法線・粗さ・細部の掛け算）は linear で詰める。
  if (canvas.colorSpace !== "srgb") args.push("-linear");
  if (rule.extra) args.push(...rule.extra);
  if (rule.scale) args.push("-resample", String(canvas.width * rule.scale[0]), String(canvas.height * rule.scale[1]));
  // CanvasTexture は flipY で読んでいた。KTX2 は読むときに返せないので、詰めるときに返す。
  if (canvas.flipY) args.push("-y_flip");
  await run("basisu", [...args, "-file", png, "-output_file", join(OUT, file)], { maxBuffer: 1 << 24 });
  const bytes = statSync(join(OUT, file)).size;
  totalBytes += bytes;
  manifest.textures[canvas.id] = { file };
  console.log(`${canvas.id.padEnd(34)} ${`${canvas.width}×${canvas.height}`.padEnd(10)} ${rule.codec.padEnd(6)} ${(bytes / 1024).toFixed(0).padStart(5)} KB`);
}
rmSync(work, { recursive: true, force: true });
writeFileSync(join(OUT, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`焼いた：${Object.keys(manifest.textures).length} 枚、${(totalBytes / 1024).toFixed(0)} KB`);
