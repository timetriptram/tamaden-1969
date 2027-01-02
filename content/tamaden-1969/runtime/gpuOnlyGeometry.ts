// GPU に送ったあと、JS の側の頂点の配列を捨てる形。
//
// three は形を GPU へ一度送ると、版（version）が上がらない限り JS の配列を読まない。
// 描く数（count）は配列とは別の値で持つので、配列を空にしても描画は変わらない。
// Safari では、この配列が JS VM Gigacage に約 260 MB 居座り、GPU の物と合わせて
// iPad のページの上限を越えていた（2026-11-10、Mac の Safari の footprint）。
//
// 印を付けてよいのは、送ったあとに誰も配列を読まない形だけ：
// - ray を当てない（視界の点検・膜の判定・指の当たり）
// - 複製・まとめ直し・EdgesGeometry の元にしない
// - あとで中身を書き換えない（needsUpdate を立てると空の配列を送ってしまう）
// 起動の組み立ては送る前に終わるので、組み立ての途中で読むのはかまわない。
//
// 街と電車は、描いたら捨てるのを当たり前にする（`releasesArrays` を付けた根の下）。あとで読む側が、読む配列を
// `keepArrays` で残す。1つずつ印を付けていた前の形では、街の約 100 MB と、電車のまとめる前の部品が残っていた（2026-12-27）。
import * as THREE from "three";
import { freeIfSole } from "./arrayMemory.ts";
import type { PositionGrade } from "./coarsePositions.ts";
import { COARSE_VERTICES, deviceKindStore } from "./deviceBudget.ts";

const RELEASE = Symbol("releaseArrayAfterUpload");

type TypedArray = THREE.TypedArray;
type Releasable = { array: TypedArray; [RELEASE]?: true };

const storageOf = (attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): Releasable =>
  ((attribute as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute
    ? (attribute as THREE.InterleavedBufferAttribute).data
    : attribute) as unknown as Releasable;

/** 残す配列の名前。"all" は、走っている間に書き換える形で、数の持ち方も替えない（compactVertices.ts）。 */
type KeptArrays = "all" | readonly string[];

/** あとで読む・書き換える配列を残させる。初めて描く前に付ける。 */
export function keepArrays(geometry: THREE.BufferGeometry, names: KeptArrays) {
  geometry.userData.keptArrays = names;
}

export const keepsEveryArray = (geometry: THREE.BufferGeometry) => geometry.userData.keptArrays === "all";

/** 形に印を付ける。視野の外の判定に使う囲みは、配列のあるうちに出しておく。 */
export function releaseArraysAfterUpload(geometry: THREE.BufferGeometry, alsoKept: readonly string[] = []) {
  const kept = geometry.userData.keptArrays as KeptArrays | undefined;
  if (kept === "all") return;
  const keeps = (name: string) => Boolean(kept?.includes(name)) || alsoKept.includes(name);
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  if (!geometry.boundingSphere) geometry.computeBoundingSphere();
  for (const [name, attribute] of Object.entries(geometry.attributes)) if (!keeps(name)) storageOf(attribute)[RELEASE] = true;
  if (geometry.index && !keeps("index")) storageOf(geometry.index)[RELEASE] = true;
  geometry.userData.arraysReleasedAfterUpload = true;
}

// 根の `userData` は版を替えるときに丸ごと入れ替わるので、そこには書かない。
const releasingRoots = new WeakMap<THREE.Object3D, { keptByName: (name: string) => readonly string[]; positions: PositionGrade | null }>();

/**
 * この下の mesh は、描いたら配列を捨てる。`keptByName` は、名前で探して読む形（路面など）の、残す配列。`positions` を
 * 決めた根の下では、位置をその目盛りで持つ（coarsePositions.ts）。
 */
export function releasesArrays(root: THREE.Object3D, keptByName: (name: string) => readonly string[] = () => [], positions: PositionGrade | null = null) {
  releasingRoots.set(root, { keptByName, positions });
}

/** 位置を粗い目盛りで持つ物なら、その目盛り。描いたあとに誰かが位置を読む物は null。 */
export function positionGradeOf(mesh: THREE.Mesh, kind = deviceKindStore.get().kind): PositionGrade | null {
  if (!COARSE_VERTICES[kind]) return null;
  const { geometry } = mesh;
  if ((mesh as unknown as THREE.InstancedMesh).isInstancedMesh || hasValuesPerInstance(geometry)) return null;
  const kept = geometry.userData.keptArrays as KeptArrays | undefined;
  if (kept === "all" || kept?.includes("position")) return null;
  for (let node: THREE.Object3D | null = mesh; node; node = node.parent) {
    const root = releasingRoots.get(node);
    if (root) return root.keptByName(mesh.name).includes("position") ? null : root.positions;
  }
  return null;
}

// 棟ごとの値を形に持つ物（1969年の家並み）は、街区が替わるたびに値を書き換え、形ごと写して広げる（instancedReuse.ts）。
const hasValuesPerInstance = (geometry: THREE.BufferGeometry) => (geometry as THREE.InstancedBufferGeometry).isInstancedBufferGeometry
  || Object.values(geometry.attributes).some((attribute) => (attribute as THREE.InstancedBufferAttribute).isInstancedBufferAttribute);

/** 初めて描く mesh の形に、根の決まりのとおり印を付ける。 */
export function releaseIfDrawnOnly(mesh: THREE.Mesh) {
  const geometry = mesh.geometry;
  if (hasValuesPerInstance(geometry)) return;
  for (let node: THREE.Object3D | null = mesh; node; node = node.parent) {
    const root = releasingRoots.get(node);
    if (root) return releaseArraysAfterUpload(geometry, root.keptByName(mesh.name));
  }
}

type RenderObjects = { get(object: THREE.Object3D, ...rest: unknown[]): unknown };

/** レンダラが物を受け取る入口（`_objects.get`）に挟み、形ごとに1度だけ、送る前に `prepare` を呼ぶ。 */
export function installFirstDraw(renderer: unknown, prepare: (mesh: THREE.Mesh) => void) {
  const objects = (renderer as { _objects?: RenderObjects })._objects;
  if (!objects) return;
  const seen = new WeakSet<THREE.BufferGeometry>();
  const get = objects.get;
  objects.get = function (this: RenderObjects, object, ...rest) {
    const mesh = object as THREE.Mesh;
    if (mesh.isMesh && !seen.has(mesh.geometry)) {
      seen.add(mesh.geometry);
      prepare(mesh);
    }
    return get.call(this, object, ...rest);
  };
}

/**
 * レンダラが形を送る入口（`_attributes.update`）に挟む。送ったあと印のある配列を
 * 同じ型の空の配列に替える。WebGPU と WebGL2 の予備のどちらも、この入口を通る。
 */
export function installArrayRelease(renderer: unknown) {
  const attributes = (renderer as { _attributes?: { update(attribute: unknown, type: unknown): void } })._attributes;
  if (!attributes) return;
  const update = attributes.update.bind(attributes);
  attributes.update = (attribute: unknown, type: unknown) => {
    update(attribute, type);
    const storage = storageOf(attribute as THREE.BufferAttribute);
    if (!storage[RELEASE] || storage.array.length === 0) return;
    const sent = storage.array;
    storage.array = new (sent.constructor as new (length: number) => TypedArray)(0);
    freeIfSole(sent);
  };
}
