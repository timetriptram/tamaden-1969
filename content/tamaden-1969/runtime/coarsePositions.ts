// 街と電車の頂点の位置を、描く前に 16 bit の目盛りで持ち直す（2027-01-02、作者「電車含めて見た目にあまり影響なく」）。
//
// 1頂点の位置が 12 → 8 byte になる。頂点の数は変わらない。位置は形ごとの箱の中を 16 bit で割る。街は向きも 8 bit にする
// （8 → 4 byte）。電車の塗装は曲面に空が映るので、向きは 16 bit のまま残す。
//
// 街の目盛りは 1/2048 m から倍々で、箱に収まるいちばん細かい物を軸ごとに選ぶ。箱の隅も目盛りの上に置くので、同じ目盛りの形どうしが
// 分け合う頂点は、どちらの形でも同じ所へ丸まり、継ぎ目にすき間が出ない。横は 1/256 m（約4 mm、広さ 256 m まで）、高さは 1/1024 m
// （約1 mm、高低差 64 m まで）より粗くしない。路面の塗りは路面の 12 mm 上にあり、そこが逆転しないため。収まらない形は 32 bit のまま。
//
// 電車は、どの部品も同じ 1/4096 m（丸めは 0.12 mm まで）。部品の大きさで変えると、外板の裏とぴったり重なる面が
// 別々に丸まり、どちらが手前かが三角形ごとに入れ替わる。
//
// 何本も並べる物（小さな形を使い回すので減らない）と、あとで位置を読む形は替えない。
import * as THREE from "three";
import { positionLocal, uniform } from "three/tsl";
import { NodeMaterial } from "three/webgpu";
import { freeIfSole, markSoleArray } from "./arrayMemory.ts";

const SNORM16_MAX = 32767;
const SNORM8_MAX = 127;
/** 目盛りの決まり。`town` は街、`train` は電車。 */
export type PositionGrade = "town" | "train";
const GRADES: Readonly<Record<PositionGrade, { finest_m: number; coarsest_m: readonly [number, number, number]; coarseNormals: boolean }>> = {
  town: { finest_m: 1 / 2048, coarsest_m: [1 / 256, 1 / 1024, 1 / 256], coarseNormals: true },
  train: { finest_m: 1 / 4096, coarsest_m: [1 / 4096, 1 / 4096, 1 / 4096], coarseNormals: false },
};

/** 粗い目盛りから元の位置へ戻す値。位置 = 読んだ値（−1〜1）× scale + offset。 */
type Grid = { scale: THREE.Vector3; offset: THREE.Vector3 };


function gridFor(box: THREE.Box3, { finest_m, coarsest_m }: (typeof GRADES)[PositionGrade]): Grid | null {
  const scale = new THREE.Vector3();
  const offset = new THREE.Vector3();
  for (let axis = 0; axis < 3; axis += 1) {
    const min = box.min.getComponent(axis);
    const max = box.max.getComponent(axis);
    if (!Number.isFinite(min) || !Number.isFinite(max)) return null;
    let step = finest_m;
    // 隅を目盛りへ寄せる分と丸めの分を、2目盛り残す。
    while (max - min > step * (2 * SNORM16_MAX - 2)) step *= 2;
    if (step > coarsest_m[axis]) return null;
    scale.setComponent(axis, step * SNORM16_MAX);
    offset.setComponent(axis, Math.round((min + max) / 2 / step) * step);
  }
  return { scale, offset };
}

const plain = (attribute: THREE.BufferAttribute | undefined): attribute is THREE.BufferAttribute =>
  Boolean(attribute)
  && !(attribute as unknown as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute
  && !(attribute as unknown as THREE.InstancedBufferAttribute).isInstancedBufferAttribute
  && attribute!.usage === THREE.StaticDrawUsage && attribute!.itemSize === 3 && attribute!.array.length > 0;

function replace(attribute: THREE.BufferAttribute, array: Int16Array | Int8Array) {
  freeIfSole(attribute.array);
  markSoleArray(array);
  attribute.array = array;
  attribute.normalized = true;
}

// 位置の属性を、形どうしで分け合うことがある。2つめの形にも同じ目盛りを渡す。
const gridOfAttribute = new WeakMap<object, Grid>();

/**
 * 形の目盛り。粗くしていない形は無し。`userData` は写した形（clone）と同じ物を指すので、片方だけ粗くしたときに取り違えないよう、
 * 位置の属性から引く。粗くしたあとで写した形は属性が別になるので、そのときだけ `userData` を見る。
 */
export function positionGridOf(geometry: THREE.BufferGeometry): Grid | undefined {
  const { position } = geometry.attributes;
  if (!position?.normalized) return undefined;
  return gridOfAttribute.get(position) ?? (geometry.userData.positionGrid as Grid | undefined);
}

/** 形の位置（街は向きも）を粗い目盛りに替える。視野の外の判定に使う囲みは、替える前に出しておく。 */
export function coarsenPositions(geometry: THREE.BufferGeometry, grade: PositionGrade = "town") {
  if (Object.keys(geometry.morphAttributes).length) return;
  const position = geometry.attributes.position as THREE.BufferAttribute | undefined;
  const shared = position && gridOfAttribute.get(position);
  if (shared) {
    // 囲みは、粗い目盛りのままの値からは出せない。
    geometry.boundingBox ??= new THREE.Box3(shared.offset.clone().sub(shared.scale), shared.offset.clone().add(shared.scale));
    geometry.boundingSphere ??= geometry.boundingBox.getBoundingSphere(new THREE.Sphere());
    return;
  }
  if (GRADES[grade].coarseNormals) coarsenNormals(geometry);
  if (!plain(position) || !(position.array instanceof Float32Array)) return;
  geometry.computeBoundingBox();
  if (!geometry.boundingSphere) geometry.computeBoundingSphere();
  const grid = gridFor(geometry.boundingBox!, GRADES[grade]);
  if (!grid) return;
  const source = position.array;
  const target = new Int16Array(source.length);
  for (let axis = 0; axis < 3; axis += 1) {
    const offset = grid.offset.getComponent(axis);
    const perStep = SNORM16_MAX / grid.scale.getComponent(axis);
    for (let i = axis; i < source.length; i += 3) target[i] = Math.round((source[i] - offset) * perStep);
  }
  replace(position, target);
  gridOfAttribute.set(position, grid);
  geometry.userData.positionGrid = grid;
}

/** 向きを 8 bit に（誤差は 0.3 度まで）。位置が目盛りに収まらない広い形にも使う。 */
function coarsenNormals(geometry: THREE.BufferGeometry) {
  const normal = geometry.attributes.normal as THREE.BufferAttribute | undefined;
  if (!plain(normal) || normal.array instanceof Int8Array) return;
  const from = normal.array;
  const unit = from instanceof Int16Array ? SNORM16_MAX : 1;
  const normals = new Int8Array(from.length);
  for (let i = 0; i < from.length; i += 1) normals[i] = Math.round(Math.min(1, Math.max(-1, from[i] / unit)) * SNORM8_MAX);
  replace(normal, normals);
}

type ObjectFrame = { object: THREE.Mesh };
/** `whole`：目盛りの無い形で使う値。 */
const perObject = (pick: (grid: Grid) => THREE.Vector3, whole: number) => {
  const node = uniform(new THREE.Vector3());
  (node as unknown as { onObjectUpdate(update: (frame: ObjectFrame, self: { value: THREE.Vector3 }) => void): void }).onObjectUpdate(({ object }, self) => {
    const grid = positionGridOf(object.geometry);
    if (grid) self.value.copy(pick(grid));
    else self.value.setScalar(whole);
  });
  return node;
};
const gridScale = perObject((grid) => grid.scale, 1);
const gridOffset = perObject((grid) => grid.offset, 0);

let installed = false;
/**
 * 粗い目盛りの位置を、シェーダの頭で元へ戻す。目盛りの無い形も同じ式（1 倍と 0）を通すので、同じ材質のシェーダは1つで済む。並べる物の置き場（sharedInstancing.ts）より先に掛かるよう、そのあとで呼ぶ。
 */
export function installCoarsePositions() {
  if (installed) return;
  installed = true;
  const prototype = NodeMaterial.prototype as unknown as { setupPosition(builder: { object: THREE.Object3D }): unknown };
  const original = prototype.setupPosition;
  prototype.setupPosition = function (builder) {
    if ((builder.object as THREE.Mesh).isMesh) positionLocal.assign(positionLocal.mul(gridScale).add(gridOffset));
    return original.call(this, builder);
  };
}
