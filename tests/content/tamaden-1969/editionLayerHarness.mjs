// 年代の層（layers/*.ts）を node で組むための道具。createScene が渡す EditionLayerContext の
// 代わりと、public/ のファイルを返す fetch の代わり。層は本物のタイルと索引を読む。
import { readFile } from "node:fs/promises";
import * as THREE from "three";

import { installFakeDom } from "./fakeDom.mjs";
import { loadRuntime } from "./runtimeModule.mjs";

const publicDirectory = new URL("../../../public/", import.meta.url);
const pendingReads = new Set();

// 組み立ての段（slicedJob.ts）は setTimeout(…, 0) で次の段へ回る。まだ走っていない 0 ms のタイマーを数え、
// settle がそれも待つ。読み込みが止まってから一定の時間だけ待つ形では、テストを並べて走らせて遅いと、
// 段が残ったまま比べてしまっていた（高架の桁のテストが、混むと毎回落ちた。2026-12-01）。
const pendingSlices = new Set();
const nativeSetTimeout = globalThis.setTimeout;
const nativeClearTimeout = globalThis.clearTimeout;
globalThis.setTimeout = (callback, delay, ...args) => {
  if (typeof callback !== "function" || (delay ?? 0) > 0) return nativeSetTimeout(callback, delay, ...args);
  const timer = nativeSetTimeout(() => { pendingSlices.delete(timer); callback(...args); }, delay);
  pendingSlices.add(timer);
  return timer;
};
globalThis.clearTimeout = (timer) => { pendingSlices.delete(timer); nativeClearTimeout(timer); };

const tracked = (promise) => {
  pendingReads.add(promise);
  void promise.finally(() => pendingReads.delete(promise)).catch(() => {});
  return promise;
};

/** fetch を public/ のファイルを返す物に替える。読まれた path を順に返す。本文を読み終えるまでを、読み込みとして数える。 */
export function servePublicFiles() {
  const requested = [];
  globalThis.fetch = (url) => {
    const path = new URL(String(url), "http://localhost/").pathname;
    requested.push(path);
    return tracked(readFile(new URL(`.${path}`, publicDirectory)).then((body) => {
      const response = new Response(body, { status: 200 });
      for (const read of ["json", "text", "arrayBuffer", "blob"]) {
        const original = response[read].bind(response);
        response[read] = () => tracked(original());
      }
      return response;
    }, () => new Response("not found", { status: 404 })));
  };
  return requested;
}

/**
 * 読み込み（fetch と本文）と、そのあとの組み立てが落ち着くまで待つ。組み立ての一部は setTimeout(0) で
 * 段に分けて進む（slicedJob.ts、1段 8 ms）ので、読み込みと、まだ走っていない 0 ms のタイマーが
 * 無い状態が `quietMs` 続くまで待つ。0 ms のタイマーを繰り返し置き続ける物で止まらないよう、`limitMs` で打ち切る。
 *
 * 静かだった長さは、起きるたびに「いま残りが無いか」を見てから数える。1つの段は、端末が混むと `quietMs` より
 * 長く掛かる（測ると 400〜800 ms）。前は、段が走っているあいだの時間も静かな時間に数えていて、長い段が
 * 終わった所で、次の段が残っているのに待ち終えていた（高架の桁のテストが、混むと落ちた。2026-12-22）。
 */
export async function settle(quietMs = 300, limitMs = 30000) {
  const startedAt = performance.now();
  let quietSince = startedAt;
  for (;;) {
    if (pendingReads.size) await Promise.allSettled([...pendingReads]);
    await new Promise((resolve) => nativeSetTimeout(resolve, 5));
    const now = performance.now();
    if (pendingReads.size || pendingSlices.size) quietSince = now;
    else if (now - quietSince >= quietMs) return;
    if (now - startedAt >= limitMs) return;
  }
}

/**
 * EditionLayerContext の代わり。材質の道具（withPortalFade など）は材質をそのまま返し、
 * 渡された options を `portalFade` に、膜（enclosureVeil）への登録を `veilRegistrations` に記録する。`updaters` は層が登録した走行位置の更新。
 * `standing()` は LOD2 で立っている棟の記録（世代ごとに1つ）、`lod1Recomposes` は LOD1 の組み直しを頼まれた回数。
 */
export async function createEditionLayerContext(scenarioId, overrides = {}) {
  installFakeDom();
  globalThis.location ??= { search: "", href: "http://localhost:3000/" };
  // 2025年版の層は、軌道の線（modernSightAids）に TSL の差し込みを使う。createScene はレンダラを起こした所で入れる。
  const { installNodeSightAids } = await loadRuntime("modernSightAids.ts");
  installNodeSightAids(await loadRuntime("nodeMaterialHooks.ts"));
  const { scenarioProfile } = await loadRuntime("scenarioRuntime.ts");
  const { worldLayersFor } = await loadRuntime("worldLayers.ts");
  const layers = worldLayersFor(scenarioProfile(scenarioId));
  const worldRoot = new THREE.Group();
  const updaters = [];
  const portalFade = new Map();
  const carriagewaySun = new Set();
  const standing = new Map();
  const lod1Recomposes = { count: 0 };
  const veilRegistrations = new Map();
  const material = () => new THREE.MeshStandardMaterial();
  const texture = () => new THREE.Texture();
  const ctx = {
    edition: {
      generation: () => 1,
      attach: (_generation, object) => { worldRoot.add(object); return true; },
      followAlong: (_generation, update) => updaters.push(update),
      reach_m: () => 400,
      tileWindow: () => 1,
      layers: () => layers,
    },
    setTrackTrace: () => {},
    renderer: { capabilities: { getMaxAnisotropy: () => 1 } },
    // KTX2 の中身は node では変換できない。ファイルがあることだけを確かめる。
    loadCompressedTexture: async (url) => {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`${url} が無い`);
      return texture();
    },
    groundDetail: {},
    facadeDetail: {},
    anisotropy: 1,
    // 建物の中へ入ったときの覆い。層は登録するだけなので、登録だけを控え、ほかの呼び出しは受けて何もしない。
    enclosureVeil: new Proxy({}, {
      get: (_target, key) => key === "register"
        ? (_id, exterior, interior, floors, approach = false) => { veilRegistrations.set(exterior, { interior, floors, approach }); }
        : () => {},
    }),
    withSurfaceDetail: (value) => value,
    withCarriagewaySun: (value) => { carriagewaySun.add(value); return value; },
    withRoofSurface: (value) => value,
    lod2StandingFor: (generation) => {
      if (!standing.has(generation)) standing.set(generation, { generation, ids: new Set(), farIds: new Set(), tiles: new Set(), farTiles: new Set(), timer: 0 });
      return standing.get(generation);
    },
    requestLod1Recompose: () => { lod1Recomposes.count += 1; },
    withPortalFade: (value, minAlpha = null, options = {}) => { portalFade.set(value, { minAlpha, ...options }); return value; },
    earthMat: material(),
    roadMat: material(),
    elevatedDeckMat: material(),
    elevatedWallMat: material(),
    elevatedCeilingMat: material(),
    elevatedMarkingMat: material(),
    elevatedBarrierMat: material(),
    curbMat: material(),
    railMat: material(),
    roadLod3Mats: new Proxy({}, { get: (target, key) => { target[key] ??= material(); return target[key]; } }),
    disposeSubtree: () => {},
    asphaltTexture: texture(),
    asphaltNormalMap: texture(),
    sidewalkTexture: { map: texture(), normalMap: texture() },
    drapeRoadPaint: () => {},
    utilityLines: { group: null, lamps: [], materials: null, lampGroup: null, lampMaterials: null },
    CARRIAGEWAY_HALF_M: 12,
    carriagewayParts: { ribbon: null, kerbs: [] },
    continuousEdging: [],
    worldRoot,
    crossStreetSlabs: [],
    roadPaint: { lane: null, historical: [], streetRails: [], guardrailParent: null, guardrail: null },
    setTrafficUpdate: () => {},
    ...overrides,
  };
  const spec = (builder) => layers.find((layer) => layer.builder === builder) ?? null;
  return { ctx, worldRoot, updaters, portalFade, carriagewaySun, veilRegistrations, spec, layers, standing: (generation = 1) => ctx.lod2StandingFor(generation), lod1Recomposes };
}
