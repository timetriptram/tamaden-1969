// PROBE (not a pipeline stage): can individual 1969 buildings be segmented out
// of the aerial photo, rather than placed statistically?
//
// The question is worth measuring rather than arguing: extracting real roofs
// would give real positions, real footprint sizes and real gaps, which no
// amount of plausible synthetic placement can match. The risk is that at
// GSI ort_old10's 0.93 m/px a 6 m house is ~6 px across and neighbouring roofs
// in a dense district merge into one blob.
//
// This writes diagnostic PNGs so the result can be looked at.
//
//   node content/tamaden-1969/scripts/probe-roof-segmentation.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import { encodePng } from "./lib/png.mjs";
import { luminanceAt, metresPerPixel } from "./lib/aerial-sampler.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONTENT_ROOT = resolve(__dirname, "..");
const OUT_DIR = resolve(CONTENT_ROOT, "reference/geospatial-derived");

// A 220 m window on the Uemichi/Dogenzaka blocks, sampled at half the aerial's
// native pixel size so the segmentation is not limited by our own grid.
const CENTRE = { x: -560, z: 400 };
const HALF_M = 110;
const STEP_M = 0.5;

const size = Math.round((HALF_M * 2) / STEP_M);
console.log(`probe window ${HALF_M * 2}m at ${STEP_M}m/sample -> ${size}x${size}; aerial native ${metresPerPixel().toFixed(2)} m/px`);

// ---- sample ----
const luma = new Float32Array(size * size);
for (let row = 0; row < size; row += 1) {
  for (let col = 0; col < size; col += 1) {
    const x = CENTRE.x - HALF_M + col * STEP_M;
    const z = CENTRE.z - HALF_M + row * STEP_M;
    const value = luminanceAt(x, z);
    luma[row * size + col] = value === null ? NaN : value;
  }
}

// ---- road mask from the Phase 2 adopted network ----
// The first watershed run put 25% of the window into "merged blobs >200 m2",
// which looked like a failure until the image was examined: those blobs are
// the STREETS, not merged buildings. A street is a large low-gradient basin,
// so watershed correctly returns it as one region. Masking the known road
// network out is therefore not a fudge - it removes regions we already have
// far better geometry for, leaving the buildings.
const network = JSON.parse(readFileSync(resolve(CONTENT_ROOT, "reference/geospatial-derived/tamaden-corridor-road-network-v1.json"), "utf8"));
const roadMask = new Uint8Array(size * size);
{
  const toCell = (x, z) => ({ col: (x - (CENTRE.x - HALF_M)) / STEP_M, row: (z - (CENTRE.z - HALF_M)) / STEP_M });
  for (const edge of network.edges) {
    if (edge.adoption.status !== "adopted") continue;
    const halfWidthCells = (edge.widthM / 2 + 1.5) / STEP_M; // +1.5m for kerb/footway
    for (let i = 1; i < edge.polyline.length; i += 1) {
      const a = toCell(edge.polyline[i - 1][0], edge.polyline[i - 1][1]);
      const b = toCell(edge.polyline[i][0], edge.polyline[i][1]);
      const steps = Math.ceil(Math.hypot(b.col - a.col, b.row - a.row));
      for (let s2 = 0; s2 <= steps; s2 += 1) {
        const cc = a.col + ((b.col - a.col) * s2) / Math.max(1, steps);
        const rr = a.row + ((b.row - a.row) * s2) / Math.max(1, steps);
        const r0 = Math.max(0, Math.floor(rr - halfWidthCells));
        const r1 = Math.min(size - 1, Math.ceil(rr + halfWidthCells));
        const c0 = Math.max(0, Math.floor(cc - halfWidthCells));
        const c1 = Math.min(size - 1, Math.ceil(cc + halfWidthCells));
        for (let r = r0; r <= r1; r += 1) {
          for (let c = c0; c <= c1; c += 1) {
            if (Math.hypot(c - cc, r - rr) <= halfWidthCells) roadMask[r * size + c] = 1;
          }
        }
      }
    }
  }
}
const roadCells = roadMask.reduce((a, v) => a + v, 0);
console.log(`road mask covers ${((roadCells / roadMask.length) * 100).toFixed(0)}% of the window`);

const at = (arr, col, row) => (col < 0 || row < 0 || col >= size || row >= size ? 0 : arr[row * size + col]);

// ---- Sobel gradient magnitude ----
// Roof outlines and the shadow line along each eaves show up as edges. Whether
// those edges CLOSE into separable regions is the whole question.
const grad = new Float32Array(size * size);
for (let row = 0; row < size; row += 1) {
  for (let col = 0; col < size; col += 1) {
    const gx = -at(luma, col - 1, row - 1) - 2 * at(luma, col - 1, row) - at(luma, col - 1, row + 1)
      + at(luma, col + 1, row - 1) + 2 * at(luma, col + 1, row) + at(luma, col + 1, row + 1);
    const gy = -at(luma, col - 1, row - 1) - 2 * at(luma, col, row - 1) - at(luma, col + 1, row - 1)
      + at(luma, col - 1, row + 1) + 2 * at(luma, col, row + 1) + at(luma, col + 1, row + 1);
    grad[row * size + col] = Math.hypot(gx, gy);
  }
}
const sortedGrad = Float32Array.from(grad).sort();
const gradPct = (p) => sortedGrad[Math.floor(sortedGrad.length * p)];
console.log(`gradient magnitude p50=${gradPct(0.5).toFixed(1)} p75=${gradPct(0.75).toFixed(1)} p90=${gradPct(0.9).toFixed(1)}`);

// ---- segment: watershed on the gradient ----
// The first attempt (threshold the gradient, then flood fill the non-edge
// pixels) failed exactly as a threshold does on real imagery: roof outlines
// are not closed contours, so the fill leaked through every gap and 70% of the
// window ended up as one 29,777 m2 blob. Watershed cannot leak - it partitions
// every pixel into the basin of some gradient minimum, so region boundaries
// are guaranteed closed. That is the property this problem needs.
const smooth = new Float32Array(size * size);
for (let row = 0; row < size; row += 1) {
  for (let col = 0; col < size; col += 1) {
    let sum = 0;
    let n = 0;
    for (let dr = -1; dr <= 1; dr += 1) {
      for (let dc = -1; dc <= 1; dc += 1) {
        const c = col + dc;
        const r = row + dr;
        if (c < 0 || r < 0 || c >= size || r >= size) continue;
        sum += grad[r * size + c];
        n += 1;
      }
    }
    smooth[row * size + col] = sum / n;
  }
}

// Seeds: connected plateaus of low gradient. Each becomes one basin, i.e. one
// candidate roof. SEED_LEVEL controls how aggressively roofs are split - too
// low and one roof fragments, too high and neighbours merge.
const SEED_LEVEL = gradPct(0.35);
const label = new Int32Array(size * size).fill(-1);
let seedCount = 0;
{
  const stack = [];
  for (let start = 0; start < label.length; start += 1) {
    if (label[start] !== -1 || smooth[start] > SEED_LEVEL) continue;
    const id = seedCount;
    seedCount += 1;
    stack.length = 0;
    stack.push(start);
    label[start] = id;
    while (stack.length) {
      const index = stack.pop();
      const col = index % size;
      const row = (index - col) / size;
      for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const c = col + dc;
        const r = row + dr;
        if (c < 0 || r < 0 || c >= size || r >= size) continue;
        const n = r * size + c;
        if (label[n] !== -1 || smooth[n] > SEED_LEVEL) continue;
        label[n] = id;
        stack.push(n);
      }
    }
  }
}

// Priority flood, ascending gradient, via bucket queue.
{
  const maxLevel = 1024;
  const buckets = Array.from({ length: maxLevel }, () => []);
  const levelOf = (v) => Math.max(0, Math.min(maxLevel - 1, Math.round(v)));
  for (let i = 0; i < label.length; i += 1) {
    if (label[i] < 0) continue;
    const col = i % size;
    const row = (i - col) / size;
    for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const c = col + dc;
      const r = row + dr;
      if (c < 0 || r < 0 || c >= size || r >= size) continue;
      const n = r * size + c;
      if (label[n] === -1) buckets[levelOf(smooth[n])].push(n);
    }
  }
  for (let level = 0; level < maxLevel; level += 1) {
    const bucket = buckets[level];
    for (let bi = 0; bi < bucket.length; bi += 1) {
      const index = bucket[bi];
      if (label[index] !== -1) continue;
      const col = index % size;
      const row = (index - col) / size;
      let assigned = -1;
      for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const c = col + dc;
        const r = row + dr;
        if (c < 0 || r < 0 || c >= size || r >= size) continue;
        const nl = label[r * size + c];
        if (nl >= 0) { assigned = nl; break; }
      }
      if (assigned < 0) continue;
      label[index] = assigned;
      for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const c = col + dc;
        const r = row + dr;
        if (c < 0 || r < 0 || c >= size || r >= size) continue;
        const n = r * size + c;
        if (label[n] !== -1) continue;
        const nlevel = Math.max(level, levelOf(smooth[n]));
        buckets[nlevel].push(n);
      }
    }
    bucket.length = 0;
  }
}

const stats = new Map();
for (let i = 0; i < label.length; i += 1) {
  const id = label[i];
  if (id < 0) continue;
  const col = i % size;
  const row = (i - col) / size;
  let s = stats.get(id);
  if (!s) { s = { id, count: 0, minCol: size, maxCol: 0, minRow: size, maxRow: 0, lumaSum: 0 }; stats.set(id, s); }
  s.count += 1;
  if (col < s.minCol) s.minCol = col;
  if (col > s.maxCol) s.maxCol = col;
  if (row < s.minRow) s.minRow = row;
  if (row > s.maxRow) s.maxRow = row;
  const v = luma[i];
  if (!Number.isNaN(v)) s.lumaSum += v;
  s.roadCells = (s.roadCells ?? 0) + roadMask[i];
}
const regions = [...stats.values()].map((s) => ({
  id: s.id,
  areaM2: s.count * STEP_M * STEP_M,
  widthM: (s.maxCol - s.minCol + 1) * STEP_M,
  depthM: (s.maxRow - s.minRow + 1) * STEP_M,
  meanLuma: s.lumaSum / s.count,
  roadFraction: (s.roadCells ?? 0) / s.count,
}));
console.log(`seeds: ${seedCount}, basins with pixels: ${regions.length}`);

// A region that is mostly inside the road corridor is street, not building.
const building = regions.filter((r) => r.roadFraction < 0.5);
const street = regions.filter((r) => r.roadFraction >= 0.5);
console.log(`regions on road: ${street.length} (${Math.round(street.reduce((s2, r) => s2 + r.areaM2, 0))} m2) - excluded`);
const plausible = building.filter((r) => r.areaM2 >= 25 && r.areaM2 <= 200);
const tooBig = building.filter((r) => r.areaM2 > 200);
const tooSmall = building.filter((r) => r.areaM2 < 25);
const windowAreaM2 = (HALF_M * 2) ** 2;
const blockAreaM2 = windowAreaM2 * (1 - roadCells / roadMask.length);
console.log(`non-road (block) area in window: ${Math.round(blockAreaM2)} m2`);
const sum = (list) => Math.round(list.reduce((s, r) => s + r.areaM2, 0));
console.log(`\nregions: ${regions.length} total`);
console.log(`  plausible building size (25-200 m2): ${plausible.length}, covering ${sum(plausible)} m2 (${((sum(plausible) / blockAreaM2) * 100).toFixed(0)}% of block area)`);
console.log(`  oversized (>200 m2): ${tooBig.length}, covering ${sum(tooBig)} m2 (${((sum(tooBig) / blockAreaM2) * 100).toFixed(0)}% of block area)`);
console.log(`  fragments (<25 m2): ${tooSmall.length}, covering ${sum(tooSmall)} m2 (${((sum(tooSmall) / blockAreaM2) * 100).toFixed(0)}% of block area)`);
const biggest = regions.slice().sort((a, b) => b.areaM2 - a.areaM2).slice(0, 5);
console.log(`  largest regions (m2): ${biggest.map((r) => Math.round(r.areaM2)).join(", ")}`);
const sizes = plausible.map((r) => r.areaM2).sort((a, b) => a - b);
if (sizes.length) console.log(`  plausible footprint area p25/p50/p75 (m2): ${[0.25, 0.5, 0.75].map((p) => Math.round(sizes[Math.floor(sizes.length * p)])).join(" / ")}`);

const isEdge = new Uint8Array(size * size);
for (let row = 1; row < size - 1; row += 1) {
  for (let col = 1; col < size - 1; col += 1) {
    const id = label[row * size + col];
    if (id !== label[row * size + col + 1] || id !== label[(row + 1) * size + col]) isEdge[row * size + col] = 1;
  }
}

// ---- diagnostic images ----
function writeImage(name, paint) {
  const rgb = Buffer.alloc(size * size * 3);
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      const [r, g, b] = paint(col, row);
      const i = (row * size + col) * 3;
      rgb[i] = r; rgb[i + 1] = g; rgb[i + 2] = b;
    }
  }
  const path = resolve(OUT_DIR, name);
  writeFileSync(path, encodePng(size, size, rgb));
  console.log(`wrote ${path}`);
}

const greyOf = (col, row) => {
  const v = luma[row * size + col];
  return Number.isNaN(v) ? 0 : Math.max(0, Math.min(255, Math.round(v)));
};
writeImage("probe-roof-01-source.png", (col, row) => { const g = greyOf(col, row); return [g, g, g]; });
writeImage("probe-roof-02-edges.png", (col, row) => {
  const g = greyOf(col, row);
  return isEdge[row * size + col] ? [255, 60, 40] : [g, g, g];
});
// Colour each plausible-size region distinctly; merged blobs in dark red,
// noise left as the underlying photo.
const plausibleIds = new Set(plausible.map((r) => r.id));
const tooBigIds = new Set(tooBig.map((r) => r.id));
const streetIds = new Set(street.map((r) => r.id));
writeImage("probe-roof-03-regions.png", (col, row) => {
  const id = label[row * size + col];
  const g = greyOf(col, row);
  if (id < 0) return [g, g, g];
  if (streetIds.has(id)) return [40, 40, 48];
  if (tooBigIds.has(id)) return [120, 20, 20];
  if (!plausibleIds.has(id)) return [g, g, g];
  const hue = (id * 47) % 360;
  const c = 200;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const [r1, g1, b1] = hue < 60 ? [c, x, 0] : hue < 120 ? [x, c, 0] : hue < 180 ? [0, c, x]
    : hue < 240 ? [0, x, c] : hue < 300 ? [x, 0, c] : [c, 0, x];
  return [Math.round(r1 * 0.75 + g * 0.25), Math.round(g1 * 0.75 + g * 0.25), Math.round(b1 * 0.75 + g * 0.25)];
});
