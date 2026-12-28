// 形の配列（整数）を、小さく詰めて配るための入れ物。
//
// JSON の数の列は、Brotli で縮めても遠景用の渋谷のタイル1枚で 2 MB あり、10 MB の字を読み解く手間も掛かった
// （2026-12-26）。隣の頂点との差を取り、桁（byte）ごとに並べ直してから gzip にすると、約6割になる。
// 値は1つも変わらない。
//
// gzip はファイルの中で掛けておく（配信の側は、知らない拡張子を縮めない）。ほどくのはブラウザの
// DecompressionStream（Safari 16.4 から）。無いブラウザでは読めないので、`canUnpackMesh` を見て、読まずに済ませる。

/** 配列の名前・要素の数・組の幅（位置なら 3）。並びの順に入っている。 */
export type PackedArraySpec = readonly [name: string, length: number, stride: number];

const BYTES_PER_VALUE = 3;

export const canUnpackMesh = () => typeof DecompressionStream !== "undefined";

/** 詰める（組み立てのとき）。返すのは gzip を掛ける前の byte 列。 */
export function packArrays(arrays: readonly { values: ArrayLike<number>; stride: number }[]): Uint8Array {
  const total = arrays.reduce((sum, { values }) => sum + values.length, 0) * BYTES_PER_VALUE;
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const { values, stride } of arrays) {
    const { length } = values;
    const perLane = length / stride;
    if (!Number.isInteger(perLane)) throw new Error(`長さ ${length} が幅 ${stride} で割り切れない`);
    for (let i = 0; i < length; i += 1) {
      const delta = values[i] - (i >= stride ? values[i - stride] : 0);
      const folded = delta < 0 ? -delta * 2 - 1 : delta * 2;
      if (!Number.isInteger(folded) || folded >= 1 << 24) throw new Error(`3 byte に収まらない差：${delta}`);
      const at = offset + (i % stride) * perLane + Math.floor(i / stride);
      for (let b = 0; b < BYTES_PER_VALUE; b += 1) bytes[at + b * length] = (folded >>> (8 * b)) & 255;
    }
    offset += length * BYTES_PER_VALUE;
  }
  return bytes;
}

/** ほどく。gzip を外したあとの byte 列から、名前ごとの配列へ戻す。 */
export function unpackArrays(bytes: Uint8Array, specs: readonly PackedArraySpec[]): Record<string, Int32Array> {
  const expected = specs.reduce((sum, [, length]) => sum + length, 0) * BYTES_PER_VALUE;
  if (bytes.length !== expected) throw new Error(`形の大きさが違う：${bytes.length}（${expected} のはず）`);
  const arrays: Record<string, Int32Array> = {};
  let offset = 0;
  for (const [name, length, stride] of specs) {
    const values = new Int32Array(length);
    const perLane = length / stride;
    for (let lane = 0; lane < stride; lane += 1) {
      let at = offset + lane * perLane;
      let value = 0;
      for (let i = lane; i < length; i += stride, at += 1) {
        const folded = bytes[at] | (bytes[at + length] << 8) | (bytes[at + 2 * length] << 16);
        value += folded & 1 ? -((folded + 1) >>> 1) : folded >>> 1;
        values[i] = value;
      }
    }
    arrays[name] = values;
    offset += length * BYTES_PER_VALUE;
  }
  return arrays;
}

export async function gunzip(data: ArrayBuffer): Promise<Uint8Array> {
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
