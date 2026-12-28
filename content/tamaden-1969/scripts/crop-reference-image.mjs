// Crop and magnify a reference PNG so fine cartographic detail can actually be
// read. Node-only tooling; writes into reference/geospatial-derived/ which is
// gitignored for probe-*.png outputs.
//
//   node content/tamaden-1969/scripts/crop-reference-image.mjs <src> <x> <y> <w> <h> [scale] [outName]
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import { decodePng, encodePng } from "./lib/png.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONTENT_ROOT = resolve(__dirname, "..");

const [src, xs, ys, ws, hs, scaleArg, outName] = process.argv.slice(2);
if (!src) {
  console.error("usage: crop-reference-image.mjs <src-relative-to-content> <x> <y> <w> <h> [scale] [outName]");
  process.exit(1);
}
const x0 = Number(xs);
const y0 = Number(ys);
const cw = Number(ws);
const ch = Number(hs);
const scale = Number(scaleArg ?? 4);

const image = decodePng(readFileSync(resolve(CONTENT_ROOT, src)));
const outW = cw * scale;
const outH = ch * scale;
const out = Buffer.alloc(outW * outH * 3);
for (let y = 0; y < outH; y += 1) {
  for (let x = 0; x < outW; x += 1) {
    // Nearest neighbour: this is for reading line work, and interpolation
    // would soften exactly the thin strokes we are trying to read.
    const sx = Math.min(image.width - 1, x0 + Math.floor(x / scale));
    const sy = Math.min(image.height - 1, y0 + Math.floor(y / scale));
    const si = (sy * image.width + sx) * 3;
    const di = (y * outW + x) * 3;
    out[di] = image.rgb[si];
    out[di + 1] = image.rgb[si + 1];
    out[di + 2] = image.rgb[si + 2];
  }
}
const outPath = resolve(CONTENT_ROOT, `reference/geospatial-derived/${outName ?? "probe-crop.png"}`);
writeFileSync(outPath, encodePng(outW, outH, out));
console.log(`wrote ${outPath} (${outW}x${outH}, source ${image.width}x${image.height})`);
