// Sample the 1961-1969 GSI aerial photo (GEO-GSI-ORT-02) at runtime-frame
// coordinates. Node-only tooling: the tiles are reference-only-not-distributed
// imagery (reference/raw/maps/README.md - not redistributed, not bundled),
// so nothing here may be imported by the shipped site.
//
// The tiles are 256x256 8-bit RGBA PNGs, non-interlaced (verified
// 2026-08-19), which is the one PNG shape simple enough to decode with just
// zlib - no image dependency is added to the project for this.
import { readFileSync, existsSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import { geoFromEnu } from "../../runtime/worldPlacement.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONTENT_ROOT = resolve(__dirname, "../..");
export const TILE_Z = 17;
const TILE_SIZE = 256;
const TILE_DIR = resolve(CONTENT_ROOT, `reference/raw/maps/gsi-ort-old10-1961-1969/z${TILE_Z}`);

/** Minimal PNG decode: 8-bit, colour type 2 (RGB) or 6 (RGBA), no interlace. */
function decodePng(buffer) {
  if (buffer.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") throw new Error("not a PNG");
  let offset = 8;
  let width = 0;
  let height = 0;
  let channels = 0;
  const idatParts = [];
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.subarray(offset + 4, offset + 8).toString("ascii");
    const body = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = buffer.readUInt32BE(offset + 8);
      height = buffer.readUInt32BE(offset + 12);
      const bitDepth = buffer[offset + 16];
      const colourType = buffer[offset + 17];
      const interlace = buffer[offset + 20];
      if (bitDepth !== 8 || interlace !== 0 || (colourType !== 2 && colourType !== 6)) {
        throw new Error(`unsupported PNG: bitDepth=${bitDepth} colourType=${colourType} interlace=${interlace}`);
      }
      channels = colourType === 6 ? 4 : 3;
    } else if (type === "IDAT") {
      idatParts.push(body);
    } else if (type === "IEND") {
      break;
    }
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idatParts));
  const stride = width * channels;
  const out = Buffer.alloc(height * stride);
  let rawOffset = 0;
  for (let y = 0; y < height; y += 1) {
    const filter = raw[rawOffset];
    rawOffset += 1;
    const line = raw.subarray(rawOffset, rawOffset + stride);
    rawOffset += stride;
    const outRow = y * stride;
    const prevRow = outRow - stride;
    for (let i = 0; i < stride; i += 1) {
      const rawByte = line[i];
      const left = i >= channels ? out[outRow + i - channels] : 0;
      const up = y > 0 ? out[prevRow + i] : 0;
      const upLeft = y > 0 && i >= channels ? out[prevRow + i - channels] : 0;
      let value;
      switch (filter) {
        case 0: value = rawByte; break;
        case 1: value = rawByte + left; break;
        case 2: value = rawByte + up; break;
        case 3: value = rawByte + ((left + up) >> 1); break;
        case 4: {
          const p = left + up - upLeft;
          const pa = Math.abs(p - left);
          const pb = Math.abs(p - up);
          const pc = Math.abs(p - upLeft);
          const predictor = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
          value = rawByte + predictor;
          break;
        }
        default: throw new Error(`unknown PNG filter ${filter}`);
      }
      out[outRow + i] = value & 0xff;
    }
  }
  return { width, height, channels, data: out };
}

const tileCache = new Map();
function loadTile(tx, ty) {
  const key = `${tx},${ty}`;
  if (tileCache.has(key)) return tileCache.get(key);
  const path = resolve(TILE_DIR, `${tx}/${ty}.png`);
  const tile = existsSync(path) ? decodePng(readFileSync(path)) : null;
  tileCache.set(key, tile);
  return tile;
}

/** Web Mercator tile coordinates (fractional) for a lat/lon at TILE_Z. */
function lonLatToTile(latitudeDeg, longitudeDeg) {
  const n = 2 ** TILE_Z;
  const x = ((longitudeDeg + 180) / 360) * n;
  const rad = (latitudeDeg * Math.PI) / 180;
  const y = ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n;
  return { x, y };
}

/**
 * Luminance 0-255 of the 1969 aerial at a runtime-frame point, or null where
 * no tile covers it. Nearest-pixel (not bilinear): the discriminator below
 * works on local texture statistics, and interpolation would smooth away
 * exactly the high-frequency content that separates a roof from a road.
 */
export function luminanceAt(x, z) {
  const { latitudeDeg, longitudeDeg } = geoFromEnu(x, z);
  const tile = lonLatToTile(latitudeDeg, longitudeDeg);
  const tx = Math.floor(tile.x);
  const ty = Math.floor(tile.y);
  const image = loadTile(tx, ty);
  if (!image) return null;
  const px = Math.min(TILE_SIZE - 1, Math.floor((tile.x - tx) * TILE_SIZE));
  const py = Math.min(TILE_SIZE - 1, Math.floor((tile.y - ty) * TILE_SIZE));
  const i = (py * image.width + px) * image.channels;
  // GSI ort_old10 is greyscale content stored in RGB; use Rec.709 luma anyway
  // so a faintly tinted tile cannot bias the statistics.
  return 0.2126 * image.data[i] + 0.7152 * image.data[i + 1] + 0.0722 * image.data[i + 2];
}

/** Metres per aerial pixel at this latitude — the resolution ceiling of ort_old10. */
export function metresPerPixel(latitudeDeg = 35.65) {
  const earthCircumference = 40075016.686;
  return (earthCircumference * Math.cos((latitudeDeg * Math.PI) / 180)) / (2 ** TILE_Z * TILE_SIZE);
}

/**
 * Local appearance statistics in a square patch around (x,z).
 *
 * `mean` separates surfaces by tone, but on its own it confuses a pale roof
 * with a road. `roughness` (mean absolute deviation between neighbouring
 * samples) is what actually discriminates: 1969 carriageways are smooth and
 * near-uniform at ~1 m/px, while roof clusters and vegetation are strongly
 * textured at the same scale.
 */
export function patchStats(x, z, halfSizeM = 3, stepM = 1) {
  const values = [];
  for (let dz = -halfSizeM; dz <= halfSizeM; dz += stepM) {
    const row = [];
    for (let dx = -halfSizeM; dx <= halfSizeM; dx += stepM) {
      const value = luminanceAt(x + dx, z + dz);
      if (value === null) return null;
      row.push(value);
    }
    values.push(row);
  }
  const flat = values.flat();
  const mean = flat.reduce((sum, v) => sum + v, 0) / flat.length;
  const variance = flat.reduce((sum, v) => sum + (v - mean) ** 2, 0) / flat.length;
  let gradientSum = 0;
  let gradientCount = 0;
  for (let r = 0; r < values.length; r += 1) {
    for (let c = 0; c < values[r].length; c += 1) {
      if (c + 1 < values[r].length) { gradientSum += Math.abs(values[r][c + 1] - values[r][c]); gradientCount += 1; }
      if (r + 1 < values.length) { gradientSum += Math.abs(values[r + 1][c] - values[r][c]); gradientCount += 1; }
    }
  }
  return {
    mean,
    stdDev: Math.sqrt(variance),
    roughness: gradientCount > 0 ? gradientSum / gradientCount : 0,
    sampleCount: flat.length,
  };
}
