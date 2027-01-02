// 頂点の「向き・色・uv」を、描く前に小さい数で持ち直す。
//
// three の形は、どれも1つの数を 32 bit の浮動小数で持つ。向きと色と、写真1枚の中の uv は −1〜1 か 0〜1 に収まるので、
// 16 bit の整数で足りる（向きの誤差は約 0.002 度、uv は 2048 px の写真で 1/32 px）。1頂点の向きが 12 → 8 byte、
// 色が 12 → 8、uv が 8 → 4 になる。位置はここでは替えない（街の形だけ coarsePositions.ts で替える）。
//
// 替えるのは、初めて描く直前。組み立ての途中（まとめ・複製・切り分け）は、どれも同じ型の配列を前提にしている。
import * as THREE from "three";
import { freeIfSole, markSoleArray } from "./arrayMemory.ts";
import { keepsEveryArray } from "./gpuOnlyGeometry.ts";

const SNORM16_MAX = 32767;
const UNORM16_MAX = 65535;

/** 名前ごとの、替える先。範囲から出る値があれば替えない（くり返し貼る絵の uv など）。 */
const COMPACT: Readonly<Record<string, "snorm16" | "unorm16">> = { normal: "snorm16", color: "unorm16", uv: "unorm16", uv1: "unorm16", uv2: "unorm16" };

function compactArray(source: Float32Array, to: "snorm16" | "unorm16") {
  const signed = to === "snorm16";
  const [low, scale] = signed ? [-1, SNORM16_MAX] : [0, UNORM16_MAX];
  const slack = 1e-5;
  const target = signed ? new Int16Array(source.length) : new Uint16Array(source.length);
  for (let i = 0; i < source.length; i += 1) {
    const value = source[i];
    if (!(value >= low - slack && value <= 1 + slack)) return null;
    target[i] = Math.round(Math.min(1, Math.max(low, value)) * scale);
  }
  return target;
}

const SHORT_INDEX_LIMIT = 65535;
/** 16 bit のまま GPU へ送る番号表。three は 16 bit の番号も 32 bit に広げてから送る。 */
const shortIndexes = new WeakSet<THREE.BufferAttribute>();

/** 頂点の番号表を、頂点が 65,535 個までの形では 16 bit で持つ。描いたあとに書き直す番号表（`keepArrays`）は替えない。 */
function compactIndex(geometry: THREE.BufferGeometry) {
  const { index } = geometry;
  const kept = geometry.userData.keptArrays as readonly string[] | undefined;
  if (!index || shortIndexes.has(index) || kept?.includes("index") || index.usage !== THREE.StaticDrawUsage || index.array.length === 0) return;
  if (geometry.attributes.position.count > SHORT_INDEX_LIMIT || (index as unknown as THREE.InstancedBufferAttribute).isInstancedBufferAttribute) return;
  if (!(index.array instanceof Uint16Array)) {
    const array = Uint16Array.from(index.array);
    freeIfSole(index.array);
    markSoleArray(array);
    index.array = array;
  }
  shortIndexes.add(index);
}

/** 形の向き・色・uv を小さい数に替える。属性の物はそのままで中身だけを替えるので、同じ属性を使うほかの形にも効く。 */
export function compactVertices(geometry: THREE.BufferGeometry) {
  if (keepsEveryArray(geometry)) return;
  compactIndex(geometry);
  for (const [name, to] of Object.entries(COMPACT)) {
    const attribute = geometry.attributes[name] as THREE.BufferAttribute | undefined;
    if (!attribute || !(attribute.array instanceof Float32Array) || attribute.array.length === 0) continue;
    if ((attribute as unknown as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute) continue;
    if ((attribute as unknown as THREE.InstancedBufferAttribute).isInstancedBufferAttribute) continue;
    if (attribute.usage !== THREE.StaticDrawUsage) continue;
    const array = compactArray(attribute.array, to);
    if (!array) continue;
    freeIfSole(attribute.array);
    markSoleArray(array);
    attribute.array = array;
    attribute.normalized = true;
  }
}

type GpuBuffer = { getMappedRange(): ArrayBuffer; unmap(): void };
type GpuAttributeRecord = { buffer?: GpuBuffer; _itemSize?: number; _paddedItemSize?: number };
type AttributeUtils = { createAttribute(attribute: THREE.BufferAttribute, usage: number): void };
type GpuBackend = { isWebGPUBackend?: boolean; device: { createBuffer(descriptor: { label: string; size: number; usage: number; mappedAtCreation: boolean }): GpuBuffer }; attributeUtils: AttributeUtils; get(attribute: THREE.BufferAttribute): GpuAttributeRecord };

/**
 * 16 bit と 8 bit の3つ組（向き・色・街の位置）を GPU へ送る所を、頂点ごとの使い捨て無しに替える。
 *
 * WebGPU の頂点は 4 byte の倍数で並べるので、three は3つ組を4つ組へ広げてから送る。その広げ方は、広げた写しを
 * 1つ作ったうえ、頂点1つごとに `subarray` で小さな物を作る。街と電車で約300万個になり、初めて描くとき
 * （メモリの山）と重なっていた（2026-12-27）。ここでは、GPU の置き場へ直接、広げながら書く。中身は同じ。
 */
export function installPaddedUpload(renderer: unknown) {
  const { backend } = renderer as { backend?: GpuBackend };
  if (!backend?.isWebGPUBackend || !backend.attributeUtils) return;
  const { attributeUtils } = backend;
  const create = attributeUtils.createAttribute.bind(attributeUtils);
  attributeUtils.createAttribute = (attribute, usage) => {
    const { array, itemSize, count } = attribute;
    if (shortIndexes.has(attribute) && array instanceof Uint16Array && array.length > 0) {
      const record = backend.get(attribute);
      if (record.buffer) return;
      const buffer = backend.device.createBuffer({ label: attribute.name, size: Math.ceil(array.byteLength / 4) * 4, usage, mappedAtCreation: true });
      new Uint16Array(buffer.getMappedRange()).set(array);
      buffer.unmap();
      record.buffer = buffer;
      return;
    }
    const triple = (array instanceof Int16Array || array instanceof Uint16Array || array instanceof Int8Array) && attribute.normalized && itemSize === 3;
    const plain = !(attribute as unknown as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute
      && !(attribute as unknown as { isStorageBufferAttribute?: boolean }).isStorageBufferAttribute
      && !(attribute as unknown as { isStorageInstancedBufferAttribute?: boolean }).isStorageInstancedBufferAttribute;
    const record = triple && plain && count > 0 ? backend.get(attribute) : null;
    if (!record || record.buffer) return create(attribute, usage);
    const buffer = backend.device.createBuffer({ label: attribute.name, size: count * 4 * array.BYTES_PER_ELEMENT, usage, mappedAtCreation: true });
    const target = new (array.constructor as Int16ArrayConstructor)(buffer.getMappedRange());
    for (let vertex = 0, from = 0, to = 0; vertex < count; vertex += 1, from += 3, to += 4) {
      target[to] = array[from];
      target[to + 1] = array[from + 1];
      target[to + 2] = array[from + 2];
    }
    buffer.unmap();
    // three があとで読む控え（書き直すとき・壊すとき）も、同じ形で残す。
    record.buffer = buffer;
    record._itemSize = 3;
    record._paddedItemSize = 4;
  };
}
