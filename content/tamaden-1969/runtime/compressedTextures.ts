/// <reference types="vite/client" />
import * as THREE from "three";
import type { KTX2Loader } from "three/examples/jsm/loaders/KTX2Loader.js";
import { DROPPED_PHOTO_LEVELS, deviceKindStore } from "./deviceBudget.ts";
import { createIdleStop } from "./idleStop.ts";
import { takePrefetched } from "./startupPrefetch.ts";
import { fetchTileBytes } from "./tileFetch.ts";

// GPU で圧縮したまま持つテクスチャ（KTX2、Basis Universal）。
//
// JPEG や canvas の画は、GPU では1画素4バイトの RGBA に広がる。iPhone の大きさで測ると、
// 2025年版の LOD2 の写真だけで約 251 MB あった（2026-11-06）。KTX2 は読むときに、
// 端末が持っている圧縮形式（iPhone・Mac は ETC2 か ASTC、Windows は BC）へ変えて送るので、
// GPU の上でも小さいまま（ETC1S → ETC2 RGB で1画素 0.5 バイト）。
//
// ファイルは build のときに basisu で作る（scripts/encode-ktx2-textures.mjs）。
// 変換の wasm（three に入っている basis_transcoder）は、初めて使うときにだけ読む。

let loaderPromise: Promise<KTX2Loader> | null = null;

/** 写真を打ち切るまで。いちばん大きい物（2025年版の遠景用、約 1.4 MB）を、電車のファイルと同じ長さで待つ。 */
const PHOTO_FETCH_TIMEOUT_MS = 90_000;

/**
 * 変換の Worker（最大4本）は、手が空いたら止める。走っている間も新しい街の写真は届くが、そのときは three の
 * WorkerPool が作り直す（wasm は手元に残した物を渡すので、回線は使わない）。`loader.dispose()` は Worker の
 * 元まで片づけて作り直せなくなるので使わない。
 */
const TRANSCODER_IDLE_MS = 5_000;
const transcoding = createIdleStop(() => { void loaderPromise?.then((loader) => loader.workerPool.dispose()); }, TRANSCODER_IDLE_MS);

function ktx2Loader(renderer: THREE.WebGLRenderer) {
  loaderPromise ??= import("three/examples/jsm/loaders/KTX2Loader.js").then(async ({ KTX2Loader: Loader }) => {
    const loader = new Loader();
    // 開発サーバでは、変換の wasm の置き場をはっきり渡す。KTX2Loader は
    // `new URL("../libs/basis/…", import.meta.url)` で探すが、vite が依存を束ね直すと
    // この URL の書き換えが狂い、プロジェクトのフォルダが抜けた `/@fs/Users/<名前>/node_modules/…`
    // を取りに行って 404 になる。そうなると KTX2 を待つ所で場面が組み上がらない
    // （2026-11-07 20:34 の束ね直しのあと、1969年版も2025年版も描けなくなった）。
    // build した物では束ね方が違い、既定の場所で読めるので、そちらは変えない。
    if (import.meta.env.DEV) loader.setTranscoderPath("/node_modules/three/examples/jsm/libs/basis/");
    // WebGPURenderer は init のあとに渡す（renderPipeline.ts で await している）。
    // 型は WebGLRenderer のものを借りているので、ここで戻す。
    loader.detectSupport(renderer as unknown as Parameters<KTX2Loader["detectSupport"]>[0]);
    // 変換の wasm もここで待つ。読めなかったとき、loader はその失敗を覚えてしまうので、loader ごと作り直す。
    await loader.init();
    return loader;
  }).catch((error: unknown) => {
    loaderPromise = null;
    throw error;
  });
  return loaderPromise;
}

/** `*.jpg` と同じ所に置いた `*.ktx2` の URL。 */
export function ktx2UrlFor(url: string) {
  return url.replace(/\.(jpe?g|png)$/i, ".ktx2");
}

/** これより小さい写真は、段を捨てない（減る量がわずかで、字や目盛りが読めなくなる）。 */
const COARSEN_ABOVE_PX = 512 * 512;

/**
 * 細かい段（mipmap の上の方）を `levels` 段まで捨てる。圧縮の升は 4×4 なので、4 の倍数にならない段は上に置けない。
 * GPU へ送る前に呼ぶ。送ったあと（中身が空）は何もしない。
 */
export function dropPhotoLevels(texture: THREE.Texture, levels: number) {
  for (let dropped = 0; dropped < levels; dropped += 1) {
    const [top, next] = (texture.mipmaps ?? []) as { width: number; height: number }[];
    if (!next || top.width * top.height <= COARSEN_ABOVE_PX || next.width % 4 !== 0 || next.height % 4 !== 0) return;
    texture.mipmaps = texture.mipmaps!.slice(1);
    (texture as { image: unknown }).image = { width: next.width, height: next.height };
  }
}

/**
 * 写真のテクスチャを KTX2 で読む。KTX2 は上下を反転できないので、basisu で作るときに
 * 上下を返してある（`-y_flip`）。UV は JPEG を `flipY` で読んだときと同じに当たる。
 */
export async function loadKtx2Texture(renderer: THREE.WebGLRenderer, url: string): Promise<THREE.Texture> {
  const loader = await ktx2Loader(renderer);
  // 起動の先取りに在ればそれを使う（startupPrefetch.ts）。
  const buffer = await takePrefetched(url)
    ?? await fetchTileBytes(url, { timeoutMs: PHOTO_FETCH_TIMEOUT_MS });
  if (!buffer) throw new Error(`${url} が無い`);
  const texture = await transcoding.run(() => new Promise<THREE.Texture>((resolve, reject) => { loader.parse(buffer, resolve, reject); }));
  // 起動のはじめに読む物は、端末の種類が固まる（描き始める）前に届く。
  deviceKindStore.whenLocked((kind) => dropPhotoLevels(texture, DROPPED_PHOTO_LEVELS[kind]));
  // GPU へ送ったら、JS に残る中身を捨てる。残すと、送った量と同じだけヒープに居座る
  // （iPhone の大きさで2025年版の俯瞰のヒープが約 60 MB 増えていた）。送り直しは起きない：
  // 層はテクスチャを捨てたら作り直して読み直し、焼いた物は起動のたびに読む（bakedTextures.ts）。
  texture.onUpdate = () => {
    texture.mipmaps = [];
    texture.onUpdate = null;
  };
  return texture;
}
