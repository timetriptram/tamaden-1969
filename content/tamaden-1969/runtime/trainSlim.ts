// 電車の形から、見た目に効かない頂点と三角形を抜く。
//
// 電車は1編成で約137万三角形あり、街の全部より多かった（2026-12-26）。形が細かいからではなく、平らな壁や
// ゆるい曲面まで細かい網目で組んでいるため。組み立ては今までどおり細かく作り（形の決まりと検査はそちらで
// 見る）、描く前にここで次の2つをする。
//   1. 材質が読まない uv と色を捨てる（`attributesReadBy`）。
//   2. もとの面との誤差が決めた大きさ（deviceBudget.ts の `TRAIN_ASSETS`）に収まる範囲で、三角形を減らす（meshoptimizer）。
//      頂点は選ぶだけで、動かさない。面の切れ目（開口の縁、材質の境）の頂点は残すので、隣の部品との間に
//      隙間はできない。法線・uv・色が変わる所は、その差も誤差に数えるので、角と塗り分けは残る。
// 頂点を共有する形（index）では返さない。頂点の量は減るが、GPU が三角形を溜めておく場所が逆に広がる
// （iPhone の画面の大きさの WebKit で、もとの形 351 MB、共有だけ 494 MB、共有と間引き 443〜457 MB、間引いて共有なし
// 253〜270 MB。2026-12-27、Mac で各2回）。
// 対向列車の複製とまとめ直しの前に1回だけ通す。あとの工程が扱う量も半分ほどになる。
import * as THREE from "three";
import { CAB_TOLERANCE_M } from "./deviceBudget.ts";

/** これより少ない三角形の部品は減らさない（減る量がわずかで、呼び出しの手間が勝つ）。 */
const MIN_TRIANGLES = 48;
/**
 * 運転士の手元：主幹制御器の把手（この名前の部品）からこの範囲は、粗く間引く電車でも `CAB_TOLERANCE_M` のまま残す。
 * 運転席の画では目のすぐ前なので、粗くすると、把手の玉と木の握り・計器やランプの縁が角ばった
 * （2026-12-27、作者「マスコンの玉は丸くする方法はないか？目立つ」）。
 */
const CAB_HANDLE_NAME = "cab-master-controller-handle";
const CAB_REACH_M = 0.8;
/** 誤差に数える重み：法線・uv・色が1変わることを、面が何 m 離れることと同じに見るか、の比。 */
const NORMAL_WEIGHT = 0.5;
const OTHER_WEIGHT = 0.05;

type Simplifier = {
  ready: Promise<void>;
  simplifyWithAttributes(
    indices: Uint32Array, positions: Float32Array, positionStride: number, attributes: Float32Array, attributeStride: number,
    weights: number[], locks: Uint8Array | null, targetIndexCount: number, targetError: number, flags: string[],
  ): [Uint32Array, number];
};

/**
 * この印のある形には触らない。頂点の配列か並びを組み立てのあとでも使う物（deha200Interior.ts の計器の針と、
 * 逆転器の鍵）と、写真があとから材質に付く物（「出口」の札。間引くときの材質からは uv を読むと分からない）。
 * 走っている間に頂点を書き換える部品か、写真をあとから付ける部品を足したら、必ず付ける。
 */
export const KEEPS_VERTEX_ORDER = "keepsVertexOrder";

const isPlainFloat = (attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): attribute is THREE.BufferAttribute =>
  !(attribute as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute && attribute.array instanceof Float32Array;

/**
 * 材質が読む uv と色の名前。位置と法線はいつも残す。uv を読むのは、テクスチャ（channel の番号の uv）と、
 * 織り目のある車内の材質（nodeMaterialHooks.ts の applyInteriorSkinNodes の nap）。
 */
export function attributesReadBy(material: THREE.Material): Set<string> {
  const names = new Set(["position", "normal"]);
  for (const value of Object.values(material)) if (value instanceof THREE.Texture) names.add(value.channel ? `uv${value.channel}` : "uv");
  if ((material.userData.interiorSkin as { velvet?: { nap?: unknown } } | undefined)?.velvet?.nap) names.add("uv");
  if (material.vertexColors) names.add("color");
  for (const name of (material.userData.readsAttributes as string[] | undefined) ?? []) names.add(name);
  return names;
}

/** 同じ頂点とみなす細かさ。位置は 0.01 mm。計算の道すじが違うだけの丸めの差で、つながった面が離れて見えないように。 */
const WELD_STEPS_PER_UNIT: Readonly<Record<string, number>> = { position: 1e5, normal: 1e3, color: 1e3 };
const WELD_STEPS_PER_UNIT_UV = 1e5;

/** 全部の属性が同じ頂点を1つにまとめ、index を返す。`kept` は残す頂点の、もとの番号。つながった面として間引くために使う。 */
export function weldedIndex(geometry: THREE.BufferGeometry): { index: Uint32Array; kept: Uint32Array } {
  const count = geometry.attributes.position.count;
  const arrays = Object.entries(geometry.attributes).map(([name, attribute]) => {
    const { array, itemSize } = attribute as THREE.BufferAttribute;
    const steps = WELD_STEPS_PER_UNIT[name] ?? WELD_STEPS_PER_UNIT_UV;
    const bits = new Int32Array(array.length);
    for (let i = 0; i < bits.length; i += 1) bits[i] = Math.round(array[i] * steps);
    return { bits, itemSize };
  });
  const size = 2 ** Math.ceil(Math.log2(Math.max(4, count * 2)));
  const table = new Int32Array(size).fill(-1);
  const remap = new Uint32Array(count);
  const kept = new Uint32Array(count);
  let keptCount = 0;
  const same = (a: number, b: number) => arrays.every(({ bits, itemSize }) => {
    for (let k = 0; k < itemSize; k += 1) if (bits[a * itemSize + k] !== bits[b * itemSize + k]) return false;
    return true;
  });
  for (let vertex = 0; vertex < count; vertex += 1) {
    let hash = 0;
    for (const { bits, itemSize } of arrays) {
      for (let k = 0; k < itemSize; k += 1) {
        hash = Math.imul(hash ^ bits[vertex * itemSize + k], 0x5bd1e995);
        hash ^= hash >>> 15;
      }
    }
    let slot = hash & (size - 1);
    while (table[slot] !== -1 && !same(kept[table[slot]], vertex)) slot = (slot + 1) & (size - 1);
    if (table[slot] === -1) {
      table[slot] = keptCount;
      kept[keptCount] = vertex;
      keptCount += 1;
    }
    remap[vertex] = table[slot];
  }
  const source = geometry.index;
  const index = new Uint32Array(source ? source.count : count);
  for (let i = 0; i < index.length; i += 1) index[i] = remap[source ? source.getX(i) : i];
  return { index, kept: kept.slice(0, keptCount) };
}

/** 1つの形を軽くする。触らない形なら false。`closeTo` は、この形の座標で見た運転士の手元（複製して使う形では、使う所の全部）。 */
export function slimGeometry(geometry: THREE.BufferGeometry, simplifier: Simplifier, toleranceM: number, closeTo: readonly THREE.Vector3[] = []): boolean {
  if (geometry.userData[KEEPS_VERTEX_ORDER] || !geometry.attributes.position) return false;
  if ((geometry as THREE.InstancedBufferGeometry).isInstancedBufferGeometry || Object.keys(geometry.morphAttributes).length > 0) return false;
  if (geometry.drawRange.start !== 0 || geometry.drawRange.count !== Infinity) return false;
  const entries = Object.entries(geometry.attributes);
  if (!entries.every(([, attribute]) => isPlainFloat(attribute))) return false;

  const welded = weldedIndex(geometry);
  let index: Uint32Array = welded.index;
  // 面ごとに材質を分けた形（groups）は、三角形の並びを変えられない。
  if (geometry.groups.length === 0 && index.length / 3 >= MIN_TRIANGLES) {
    const count = welded.kept.length;
    const positions = new Float32Array(count * 3);
    const extras = entries.filter(([name]) => name !== "position");
    const stride = extras.reduce((sum, [, { itemSize }]) => sum + itemSize, 0);
    const attributes = new Float32Array(count * stride);
    const weights = extras.flatMap(([name, { itemSize }]) => new Array<number>(itemSize).fill(name === "normal" ? NORMAL_WEIGHT : OTHER_WEIGHT));
    welded.kept.forEach((vertex, i) => {
      for (let k = 0; k < 3; k += 1) positions[i * 3 + k] = geometry.attributes.position.array[vertex * 3 + k];
      let at = i * stride;
      for (const [, { array, itemSize }] of extras) for (let k = 0; k < itemSize; k += 1) attributes[at++] = array[vertex * itemSize + k];
    });
    const simplify = (locks: Uint8Array | null, errorM: number) => {
      [index] = simplifier.simplifyWithAttributes(index, positions, 3, attributes, stride, weights, locks, 0, errorM, ["ErrorAbsolute", "LockBorder"]);
    };
    const locks = new Uint8Array(count);
    const point = new THREE.Vector3();
    if (toleranceM > CAB_TOLERANCE_M && closeTo.length > 0) {
      for (let i = 0; i < count; i += 1) {
        point.fromArray(positions, i * 3);
        if (closeTo.some((hand) => hand.distanceTo(point) < CAB_REACH_M)) locks[i] = 1;
      }
    }
    if (locks.includes(1)) {
      // 手元の細かさまで全体を間引いてから、手元の頂点を止めて、残りを粗くする。
      simplify(null, CAB_TOLERANCE_M);
      simplify(locks, toleranceM);
    } else simplify(null, toleranceM);
  }

  // 頂点は共有せず、三角形ごとに3つずつ並べて返す。
  for (const [name, attribute] of entries) {
    const { array, itemSize } = attribute as THREE.BufferAttribute;
    const packed = new Float32Array(index.length * itemSize);
    for (let i = 0; i < index.length; i += 1) {
      const vertex = welded.kept[index[i]] * itemSize;
      for (let k = 0; k < itemSize; k += 1) packed[i * itemSize + k] = array[vertex + k];
    }
    geometry.setAttribute(name, new THREE.BufferAttribute(packed, itemSize));
  }
  geometry.setIndex(null);
  geometry.boundingBox = null;
  geometry.boundingSphere = null;
  return true;
}

/** 続けて仕事をする長さ [ms]。これを超えたら1度画面へ返す（読み込みの画面の動きが止まらないように）。 */
const SLICE_MS = 40;

/** 間引く道具を読む。通信が切れるなどして使えないときは null（間引かない電車で始められるので、起動は止めない）。 */
async function loadSimplifier() {
  try {
    const { MeshoptSimplifier } = await import("three/examples/jsm/libs/meshopt_simplifier.module.js");
    const simplifier = MeshoptSimplifier as unknown as Simplifier & { supported: boolean };
    if (!simplifier.supported) return null;
    await simplifier.ready;
    return simplifier;
  } catch (error) {
    console.warn("電車の形を間引く道具を読めなかった", error);
    return null;
  }
}

/** 電車の全部の形を軽くする。GPU へ送る前、まとめと複製の前に呼ぶ。 */
export async function slimTrain(root: THREE.Object3D, toleranceM: number) {
  const simplifier = await loadSimplifier();
  // 影の簡略形は、遠い対向列車の塗りと軽い内張りにも使い回す（otherTrainLod.ts）ので、値を捨てない。
  const reads = new Map<THREE.BufferGeometry, Set<string> | "all">();
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const known = reads.get(object.geometry);
    if (known === "all" || object.userData.shadowProxy) {
      reads.set(object.geometry, "all");
      return;
    }
    const names = known ?? new Set<string>();
    [object.material].flat().forEach((material: THREE.Material) => attributesReadBy(material).forEach((name) => names.add(name)));
    reads.set(object.geometry, names);
  });
  root.updateMatrixWorld(true);
  const hands: THREE.Vector3[] = [];
  root.traverse((object) => { if (object.name === CAB_HANDLE_NAME) hands.push(object.getWorldPosition(new THREE.Vector3())); });
  const closeTo = new Map<THREE.BufferGeometry, THREE.Vector3[]>();
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh) || object.userData.shadowProxy) return;
    const near = closeTo.get(object.geometry) ?? [];
    near.push(...hands.map((hand) => object.worldToLocal(hand.clone())));
    closeTo.set(object.geometry, near);
  });
  const geometries = [...reads.keys()];
  const triangles = () => geometries.reduce((sum, { index, attributes }) => sum + (index ? index.count : attributes.position?.count ?? 0) / 3, 0);
  const before = triangles();
  let sliceStartedAt = performance.now();
  for (const [geometry, names] of reads) {
    if (names !== "all" && !geometry.userData[KEEPS_VERTEX_ORDER]) {
      for (const name of Object.keys(geometry.attributes)) if (!names.has(name)) geometry.deleteAttribute(name);
    }
    if (simplifier) slimGeometry(geometry, simplifier, toleranceM, closeTo.get(geometry));
    if (performance.now() - sliceStartedAt > SLICE_MS) {
      await new Promise((resolve) => { setTimeout(resolve, 0); });
      sliceStartedAt = performance.now();
    }
  }
  return { geometries: geometries.length, before, after: triangles() };
}
