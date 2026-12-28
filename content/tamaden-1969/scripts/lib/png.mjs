// Minimal dependency-free PNG decoder for the map/photo tiles this project
// samples at author time. Node-only tooling.
//
// Supports what the two tile sources actually use, verified 2026-08-19:
//   - GSI ort_old10 aerial: 8-bit RGBA (colour type 6)
//   - ktgis tokyo50 topographic: 4-bit palette (colour type 3)
// plus the neighbouring cases that cost nothing (8-bit RGB, 1/2/8-bit
// palette, greyscale). Interlaced PNG is not supported and throws.
import { inflateSync, deflateSync } from "node:zlib";

const CHANNELS_BY_COLOUR_TYPE = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

export function decodePng(buffer) {
  if (buffer.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") throw new Error("not a PNG");
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colourType = 0;
  let palette = null;
  const idatParts = [];
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.subarray(offset + 4, offset + 8).toString("ascii");
    const body = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = buffer.readUInt32BE(offset + 8);
      height = buffer.readUInt32BE(offset + 12);
      bitDepth = buffer[offset + 16];
      colourType = buffer[offset + 17];
      if (buffer[offset + 20] !== 0) throw new Error("interlaced PNG not supported");
      if (!(colourType in CHANNELS_BY_COLOUR_TYPE)) throw new Error(`unsupported colour type ${colourType}`);
    } else if (type === "PLTE") {
      palette = Buffer.from(body);
    } else if (type === "IDAT") {
      idatParts.push(body);
    } else if (type === "IEND") {
      break;
    }
    offset += 12 + length;
  }

  const channels = CHANNELS_BY_COLOUR_TYPE[colourType];
  const bitsPerPixel = channels * bitDepth;
  const stride = Math.ceil((width * bitsPerPixel) / 8);
  const filterUnit = Math.max(1, Math.ceil(bitsPerPixel / 8));
  const raw = inflateSync(Buffer.concat(idatParts));
  const unfiltered = Buffer.alloc(height * stride);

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
      const left = i >= filterUnit ? unfiltered[outRow + i - filterUnit] : 0;
      const up = y > 0 ? unfiltered[prevRow + i] : 0;
      const upLeft = y > 0 && i >= filterUnit ? unfiltered[prevRow + i - filterUnit] : 0;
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
          value = rawByte + (pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft);
          break;
        }
        default: throw new Error(`unknown PNG filter ${filter}`);
      }
      unfiltered[outRow + i] = value & 0xff;
    }
  }

  // Normalise everything to 8-bit RGB so callers never branch on format.
  const rgb = Buffer.alloc(width * height * 3);
  const sampleAt = (row, index) => {
    if (bitDepth === 8) return unfiltered[row * stride + index];
    const bitPos = index * bitDepth;
    const byte = unfiltered[row * stride + (bitPos >> 3)];
    const shift = 8 - bitDepth - (bitPos & 7);
    return (byte >> shift) & ((1 << bitDepth) - 1);
  };
  const maxValue = (1 << bitDepth) - 1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const out = (y * width + x) * 3;
      if (colourType === 3) {
        const index = sampleAt(y, x);
        if (!palette) throw new Error("palette PNG without PLTE");
        rgb[out] = palette[index * 3];
        rgb[out + 1] = palette[index * 3 + 1];
        rgb[out + 2] = palette[index * 3 + 2];
      } else if (colourType === 0 || colourType === 4) {
        const grey = Math.round((sampleAt(y, x * channels) / maxValue) * 255);
        rgb[out] = grey;
        rgb[out + 1] = grey;
        rgb[out + 2] = grey;
      } else {
        rgb[out] = sampleAt(y, x * channels);
        rgb[out + 1] = sampleAt(y, x * channels + 1);
        rgb[out + 2] = sampleAt(y, x * channels + 2);
      }
    }
  }
  return { width, height, rgb };
}

/**
 * Minimal 8-bit RGB PNG encoder, for writing probe/diagnostic images from
 * Node tooling so results can be looked at rather than argued about.
 */
export function encodePng(width, height, rgb) {
  const stride = width * 3;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0; // filter: none
    rgb.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const chunk = (type, body) => {
    const out = Buffer.alloc(body.length + 12);
    out.writeUInt32BE(body.length, 0);
    out.write(type, 4, "ascii");
    body.copy(out, 8);
    out.writeInt32BE(crc32(Buffer.concat([Buffer.from(type, "ascii"), body])), body.length + 8);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = 2;  // colour type: RGB
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();
function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) | 0;
}
