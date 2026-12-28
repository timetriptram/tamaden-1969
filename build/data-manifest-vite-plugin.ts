import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { brotliCompressSync, constants } from "node:zlib";
import type { Plugin } from "vite";
import { elevatedTextureNames } from "../content/tamaden-1969/runtime/elevatedCladding.ts";
import type { DataVersions } from "../content/tamaden-1969/runtime/dataUrl.ts";
import { TRAIN_ASSETS } from "../content/tamaden-1969/runtime/deviceBudget.ts";
import type { StartupFiles } from "../content/tamaden-1969/runtime/startupPlan.ts";

// 配るデータ（public/tamaden-1969/）の版と大きさを、組み立てるときに数える。
//
// 版：データのファイル名には中身の印が無いので、ブラウザは開くたびに「変わっていないか」を1つずつ聞き直して
// いた（2回目の起動で 357 件、2026-12-26）。フォルダごとの中身の印を `?v=` で URL に付け、`public/_headers` で
// 7日持たせる。中身が変われば印が変わるので、古い物は使われない。
// 大きさ：読み込みの画面に通信量を出すため。JSON は配信のとき Brotli で縮むので、縮めた大きさで数える。

const DATA_ROOT = "tamaden-1969";
const VIRTUAL_ID = "virtual:startup-files";

function filesIn(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true })
    .flatMap((entry) => entry.isDirectory() ? filesIn(join(directory, entry.name)) : [join(directory, entry.name)])
    .sort();
}

/** フォルダ（`/tamaden-1969/` から後ろ）ごとの、中身の印。 */
export function dataVersions(publicDirectory: string): DataVersions {
  const root = join(publicDirectory, DATA_ROOT);
  const hashes = new Map<string, ReturnType<typeof createHash>>();
  for (const file of filesIn(root)) {
    const folder = relative(root, dirname(file));
    const hash = hashes.get(folder) ?? createHash("sha256");
    hashes.set(folder, hash.update(relative(root, file)).update(readFileSync(file)));
  }
  return Object.fromEntries([...hashes].map(([folder, hash]) => [folder, hash.digest("hex").slice(0, 8)]));
}

/** 起動のときに読むかもしれない物の、通信での大きさと、一緒に使う写真・詰めた形。 */
export function startupFiles(publicDirectory: string): StartupFiles {
  const root = join(publicDirectory, DATA_ROOT);
  const wireBytes = (path: string) => path.endsWith(".json")
    ? brotliCompressSync(readFileSync(join(root, path)), { params: { [constants.BROTLI_PARAM_QUALITY]: 4 } }).length
    : statSync(join(root, path)).size;
  const files: StartupFiles = {};
  const add = (path: string, companions: readonly string[] = []) => {
    files[path] = companions.length ? [wireBytes(path), companions.map((file) => {
      const name = file.replace(/\.(jpe?g|png)$/i, ".ktx2");
      return [name, wireBytes(join(dirname(path), name))];
    })] : [wireBytes(path)];
  };
  const read = (path: string) => JSON.parse(readFileSync(join(root, path), "utf8"));
  const elevated = new Map<string, Parameters<typeof elevatedTextureNames>[0]>(
    read("modern/elevated/index.json").structures.map((spec: { path: string }) => [`modern/elevated/${spec.path}`, spec]));
  const farMeshes = new Map<string, string>(
    read("modern/landmarks-far/index.json").tiles.map((spec: { path: string; mesh: { path: string } }) => [`modern/landmarks-far/${spec.path}`, spec.mesh.path]));
  for (const file of filesIn(root)) {
    const path = relative(root, file);
    if (path.startsWith("baked/") || Object.values(TRAIN_ASSETS).some((train) => train.path === path)) add(path);
    if (!path.endsWith(".json") || path.startsWith("baked/")) continue;
    if (elevated.has(path)) add(path, elevatedTextureNames(elevated.get(path)!, read(path)));
    else if (/^modern\/landmarks(-far)?\//.test(path) && !/\/index[^/]*$/.test(path)) {
      const groups = (read(path).groups ?? []) as { texture?: string | null }[];
      const mesh = farMeshes.get(path);
      add(path, [...(mesh ? [mesh] : []), ...new Set(groups.flatMap((group) => group.texture ? [group.texture] : []))]);
    } else add(path);
  }
  return files;
}

export function dataManifest(publicDirectory: string): Plugin {
  let cached: string | null = null;
  return {
    name: "tamaden-data-manifest",
    resolveId: (id) => id === VIRTUAL_ID ? `\0${VIRTUAL_ID}` : null,
    load: (id) => id === `\0${VIRTUAL_ID}` ? (cached ??= `export default JSON.parse(${JSON.stringify(JSON.stringify(startupFiles(publicDirectory)))});`) : null,
  };
}
