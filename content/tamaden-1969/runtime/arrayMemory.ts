// 使い終わった頂点の配列を、回収を待たずにその場で返す。
//
// 配列を手放しても、メモリが空くのは次に回収（GC）が走ったとき。Safari は、描き始めの忙しい間なかなか走らせないので、
// GPU へ送り終えた配列と、まとめるための写しが、読み込みの山にそのまま重なっていた（2026-12-27）。
// `ArrayBuffer.prototype.transfer(0)` は、中身をその場で返す（Safari 17.4・Chrome 114 から）。無いブラウザでは
// 何もせず、今までどおり回収を待つ。
//
// 返した配列は、ほかの誰が読んでも空になる。だから、自分で作った配列で、ほかに渡していないと分かっている物だけに使う。
import type * as THREE from "three";

type Transferable = ArrayBuffer & { transfer?: (length: number) => ArrayBuffer };

/** これより小さい配列は、返しても山が変わらない。 */
const WORTH_BYTES = 16 * 1024;

/** 配列の中身を返す。配列が入れ物の一部だけを見ているときは、何もしない。 */
export function freeArray(array: ArrayBufferView) {
  const buffer = array.buffer as Transferable;
  if (buffer.byteLength < WORTH_BYTES || array.byteLength !== buffer.byteLength || typeof buffer.transfer !== "function") return;
  buffer.transfer(0);
}

const attributesOf = (geometry: THREE.BufferGeometry) => [...Object.values(geometry.attributes), ...(geometry.index ? [geometry.index] : [])]
  .filter((attribute): attribute is THREE.BufferAttribute => !(attribute as unknown as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute);

/** まとめるために作った写しを片づける。 */
export function discardGeometry(geometry: THREE.BufferGeometry) {
  attributesOf(geometry).forEach(({ array }) => freeArray(array));
  geometry.dispose();
}

const sole = new WeakSet<ArrayBufferView>();

/** この形の配列は、この形のために作った物で、ほかの誰も持っていない。GPU へ送ったら、すぐ返してよい。 */
export function markSoleArrays(geometry: THREE.BufferGeometry) {
  attributesOf(geometry).forEach(({ array }) => sole.add(array));
}

export const markSoleArray = (array: ArrayBufferView) => { sole.add(array); };

/** 手放した配列を、ほかに持ち主がいないと印の付いた物なら返す。 */
export function freeIfSole(array: ArrayBufferView) {
  if (sole.delete(array)) freeArray(array);
}
