import * as THREE from "three";
import { answered } from "./answerLimit.ts";
import { fetchTileJson } from "./tileFetch.ts";

// canvas で描くテクスチャのうち、大きい物は build のときに焼いて KTX2 にしてある。
//
// canvas の画は GPU では1画素4バイトの RGBA に広がり、iPhone の大きさで1969年版の canvas は
// 合わせて約 108 MB あった（2026-11-06）。焼いた KTX2 は端末の圧縮形式のまま GPU に載る。
// 起動のたびに canvas へ描く手間（細かいノイズを画素ごとに計算する）も無くなる。
//
// 焼くのは scripts/bake-canvas-textures.mjs。アプリを起動して、場面の中で描かれた canvas を
// そのまま取り出し、basisu で KTX2 にする。描き方（proceduralTextures.ts・deha200CabDetail.ts）を
// 変えたら、焼き直さないと画面に出ない。焼いていない id は、今までどおりその場で描く。

export const BAKED_TEXTURES_BASE_URL = "/tamaden-1969/baked/";

export interface BakedTexturesManifest {
  /** 焼いた id ごとのファイル名。 */
  textures: Record<string, { file: string }>;
}

const baked = new Map<string, THREE.Texture>();
const drawn = new Map<string, THREE.Texture>();

/** 焼くときだけ、焼くスクリプトがページを読む前に置く。あれば焼いた物を読まずに描き、canvas を渡す。 */
interface BakeSources {
  set(id: string, source: { canvas: HTMLCanvasElement; texture: THREE.Texture }): void;
}
const bakeSources = () => (globalThis as { __tamadenBakeSources?: BakeSources }).__tamadenBakeSources;

/**
 * 1枚を待つ上限 [秒]（assumed）。始めの1枚は、変換の wasm と、裏で先取りしているほかのデータと、細い回線を分け合う。
 * 0.5 Mbps で約 170 秒と見積もった（測っていない）ので、ほかの待ちより長くする。
 */
const BAKED_LIMIT_S = 240;
/** 読めなかったときに読み直すまでの間 [ms]。街の索引（tileFetch.ts の fetchIndexJson）と同じ。 */
const RETRY_DELAYS_MS = [1000, 2000, 4000, 8000];

/**
 * 読めなければ、間を空けて読み直す。スリープをまたいだ要求は、戻ったときに打ち切られ（tileFetch.ts）、そのあと
 * 何秒かは回線も戻っていないことがある。
 */
async function withRetries<T>(load: () => Promise<T>): Promise<T> {
  for (const delay_ms of RETRY_DELAYS_MS) {
    try {
      return await load();
    } catch {
      await new Promise((resolve) => setTimeout(resolve, delay_ms));
    }
  }
  return load();
}

/**
 * 焼いた KTX2 を全部読む。テクスチャを使う物を組む前に待つ。届かないときに canvas で描いて済ませることはしない
 * （全部描くと、iPhone の大きさで約 108 MB 増え、細い回線の代わりにページが落ちる）。
 */
export async function preloadBakedTextures(loadCompressedTexture: (url: string) => Promise<THREE.Texture>) {
  if (bakeSources()) return;
  const manifest = await answered(withRetries(() => fetchTileJson<BakedTexturesManifest>(`${BAKED_TEXTURES_BASE_URL}manifest.json`)), "焼いたテクスチャの目録", BAKED_LIMIT_S);
  if (!manifest) throw new Error("焼いたテクスチャの目録が無い");
  // 起動のたびに読み直す。読んだ物は GPU へ送ったあと中身を捨てる（compressedTextures.ts）ので、
  // 前の起動の物を新しい renderer では使えない。
  baked.clear();
  // 1枚ずつ読む。14枚を一度に変換すると、読み込みの間のヒープの山が少し高かった（約 20 MB）。
  // 全部で 1.7 MB ほどなので、起動の時間は変わらなかった。
  for (const [id, { file }] of Object.entries(manifest.textures)) {
    baked.set(id, await answered(withRetries(() => loadCompressedTexture(`${BAKED_TEXTURES_BASE_URL}${file}`)), `焼いたテクスチャ ${file} `, BAKED_LIMIT_S));
  }
}

export function hasBakedTexture(id: string) {
  return baked.has(id);
}

/**
 * id の焼いたテクスチャ。無ければ `draw` で描く。同じ id は同じテクスチャを返すので、
 * 呼ぶ側は毎回同じ設定（色空間・繰り返し・anisotropy）を入れる。
 */
export function bakedOrDrawn(id: string, draw: () => HTMLCanvasElement): THREE.Texture {
  const hit = baked.get(id) ?? drawn.get(id);
  if (hit) return hit;
  const canvas = draw();
  const texture = new THREE.CanvasTexture(canvas);
  drawn.set(id, texture);
  bakeSources()?.set(id, { canvas, texture });
  return texture;
}
