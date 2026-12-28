// 遠景用のタイル（build-runtime-modern-landmarks-far.py が書いた JSON）から、頂点の配列を抜き出して
// 小さく詰めたファイル（tile-N.mesh）にする。値は変えない（ほどいて元と同じことを、書く前に確かめる）。
//
// 使い方：  node content/tamaden-1969/scripts/pack-far-tiles.mjs
// build-runtime-modern-landmarks-far.py が最後に呼ぶ。もう詰めたタイルは、何もしない。
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { packArrays, unpackArrays } from "../runtime/packedMesh.ts";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "../../../public/tamaden-1969/modern/landmarks-far");
const STRIDES = { positions: 3, uvs: 2, indices: 1 };
const read = (name) => JSON.parse(readFileSync(join(OUT, name), "utf8"));

const index = read("index.json");
for (const spec of index.tiles) {
  const tile = read(spec.path);
  if (!tile.positions) continue;
  const arrays = Object.entries(STRIDES).map(([name, stride]) => ({ name, stride, values: tile[name] }));
  const specs = arrays.map(({ name, stride, values }) => [name, values.length, stride]);
  const packed = packArrays(arrays);
  const back = unpackArrays(packed, specs);
  for (const { name, values } of arrays) {
    if (values.some((value, i) => value !== back[name][i])) throw new Error(`${spec.path} の ${name} が元に戻らない`);
    delete tile[name];
  }
  const mesh = gzipSync(packed, { level: 9 });
  const body = JSON.stringify(tile);
  spec.mesh = { path: spec.path.replace(/\.json$/, ".mesh"), arrays: specs };
  const before = spec.geometryGzipBytes;
  spec.geometryGzipBytes = mesh.length + gzipSync(body, { level: 9 }).length;
  writeFileSync(join(OUT, spec.mesh.path), mesh);
  writeFileSync(join(OUT, spec.path), body);
  console.log(`tile ${spec.id}: 形 ${before.toLocaleString()} → ${spec.geometryGzipBytes.toLocaleString()} byte`);
}
index.measured.geometryGzipBytes = index.tiles.reduce((sum, spec) => sum + spec.geometryGzipBytes, 0);
writeFileSync(join(OUT, "index.json"), JSON.stringify(index));
console.log(`合計 ${index.measured.geometryGzipBytes.toLocaleString()} byte`);
