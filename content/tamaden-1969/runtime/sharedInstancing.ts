// 同じ形で何本も並べる物（InstancedMesh）どうしで、シェーダと GPU の描き方（パイプライン）を使い回す（2026-12-29）。
//
// three（r185）は、InstancedMesh を1本ずつ別の物として組む。理由は2つ。
// - 組んだシェーダを使い回す鍵に、物の uuid が入る（RenderObject.getMaterialCacheKey の TODO）。材質と形の作りが同じでも、
//   1本ごとに NodeBuilder が組み直す。
// - 行列を、本数の入った uniform の配列（`array<mat4x4, 本数>`）で読む。配列の名前にも、物ごとの番号が付く。できた WGSL が
//   1本ずつ違うので、GPU のパイプラインも1本ずつ別になる。
// 起動から1969年の運転席までに組む約500のうち約120が InstancedMesh で、中身の違う物は約30しか無かった。
//
// 1本ずつの物も、頂点を番号（index）で引くかどうかだけの違いで組み直していた（約50）。鍵から外して、一緒に使い回す。
//
// ここでは、行列と色を、本数によらない頂点の値（instance ごとに1つ進む vertex buffer）で読む。どの物の行列を読むかは、描く物
// ごとに頂点の置き場を集める所（RenderObject.getAttributes）で決める。シェーダには物に付いた値が残らないので、鍵から uuid を
// 外せる。three も、本数が uniform の上限（64 KB＝1,024本）を超えると同じ読み方をするので、描かれる画は同じ。
//
// 行列は、版（needsUpdate）が上がったときだけ送る。前は、uniform なので、描く物とパスごとに置き場を持ち、毎コマ全部を送っていた。
// 行列や色を書き換えたら、必ず needsUpdate を立てる。2本で行列を分け合わない。描いたあとに形（geometry）を差し替えない。どちらも、
// 片方の形を捨てたあとに、捨てた置き場で描いてしまう（2026-12-29 の検証。今のコードには無い）。
//
// three の中身に頼る所は、このファイルだけに置く。three を上げたら tests の shared-instancing.test.mjs が確かめる。
import type * as THREE from "three";
import { Fn, mat4, normalLocal, positionLocal, subBuild, transformNormal, varyingProperty, vec3 } from "three/tsl";
import { BufferAttributeNode, InstancedInterleavedBuffer, InterleavedBufferAttribute, NodeMaterial, StaticDrawUsage } from "three/webgpu";

/** 描く物ごとの、行列か色の置き場。元の配列と版をそのまま見る。 */
type Slots = THREE.InterleavedBufferAttribute[];
type RenderObjectLike = {
  object: THREE.Object3D;
  material: THREE.Material;
  attributes: unknown[] | null;
  initialCacheKey: number;
  getCacheKey(): number;
  getGeometryCacheKey(): string;
  getAttributes(): unknown[];
  getMonitor(): unknown;
};
type Internals = {
  _objects?: { createRenderObject(...args: unknown[]): RenderObjectLike };
  _nodes?: { getForRenderCacheKey(renderObject: RenderObjectLike): number };
  _attributes?: { delete(attribute: unknown): unknown };
};
type BuilderLike = { object: THREE.Object3D; hasGeometryAttribute(name: string): boolean };

const slotsOf = new WeakMap<THREE.InstancedBufferAttribute, Slots>();

/** 1本ぶんの値を、4つずつ（色は3つ）に分けて読む置き場。GPU の buffer は元の配列ごとに1つ。 */
function slots(source: THREE.InstancedBufferAttribute): Slots {
  const made = slotsOf.get(source);
  if (made) return made;
  const { itemSize } = source;
  const buffer = new InstancedInterleavedBuffer(source.array as THREE.TypedArray, itemSize, 1);
  buffer.setUsage(StaticDrawUsage);
  Object.defineProperties(buffer, {
    version: { get: () => source.version },
    updateRanges: { get: () => source.updateRanges },
  });
  const width = Math.min(itemSize, 4);
  const list = Array.from({ length: itemSize / width }, (_, i) => new InterleavedBufferAttribute(buffer, width, i * width));
  slotsOf.set(source, list);
  return list;
}

/** 頂点の置き場を集めている物。それ以外のときは null。 */
let gathering: THREE.InstancedMesh | null = null;

/** 描く物の行列（色）を読む node。中身を物に結び付けないので、組んだシェーダをどの InstancedMesh でも使える。 */
class InstanceValueNode extends (BufferAttributeNode as unknown as new (value: null, type: string, stride: number, offset: number) => object) {
  readonly pick: (mesh: THREE.InstancedMesh) => THREE.InterleavedBufferAttribute;
  constructor(type: string, stride: number, offset: number, pick: (mesh: THREE.InstancedMesh) => THREE.InterleavedBufferAttribute) {
    super(null, type, stride, offset);
    this.pick = pick;
  }
  get attribute() {
    return gathering && this.pick(gathering);
  }
  // 親のコンストラクタが null を入れに来る。
  set attribute(_value) {}
  setup() {}
}

const column = (index: number) => new InstanceValueNode("vec4", 16, index * 4, (mesh) => slots(mesh.instanceMatrix)[index]);
const matrixColumns = [0, 1, 2, 3].map(column);
const colourValue = new InstanceValueNode("vec3", 3, 0, (mesh) => slots(mesh.instanceColor!)[0]);

/** 材質の側（NodeMaterial.setupDiffuseColor）が掛ける、1本ごとの色。名前で同じ物になる。 */
const instanceColor = varyingProperty("vec3", "vInstanceColor") as unknown as { assign(value: unknown): void };

const matrixOf = mat4 as unknown as (...columns: unknown[]) => { mul(value: unknown): { xyz: unknown } };

/** 位置・向き・色を1本ごとに置く。three の `instance`（nodes/accessors/Instance.js）と同じ式。 */
const placeInstance = (Fn as unknown as (setup: (inputs: unknown, builder: BuilderLike) => void, type: string) => () => void)((_, builder) => {
  const matrix = matrixOf(...matrixColumns);
  positionLocal.assign(matrix.mul(positionLocal).xyz as never);
  if (builder.hasGeometryAttribute("normal")) normalLocal.assign(transformNormal(normalLocal as never, matrix as never) as never);
  if ((builder.object as THREE.InstancedMesh).instanceColor) instanceColor.assign(vec3(colourValue as never));
}, "void");

/**
 * 使い回せる物か。骨や morph で形を変える物、GPU で行列を書く物は、three のまま描く。前のコマの行列が要る描き方（動きの
 * 速さを書き出す velocity。この作品では使っていない）には対応していない。
 */
function shares(object: THREE.Object3D, material: THREE.Material): object is THREE.InstancedMesh {
  const mesh = object as THREE.InstancedMesh & { isSkinnedMesh?: boolean };
  if (mesh.isInstancedMesh !== true || mesh.isSkinnedMesh) return false;
  const storage = (value: unknown) => (value as { isStorageInstancedBufferAttribute?: boolean } | null)?.isStorageInstancedBufferAttribute === true;
  if (storage(mesh.instanceMatrix) || storage(mesh.instanceColor)) return false;
  if (Object.keys(mesh.geometry.morphAttributes).length) return false;
  return !(material as THREE.MeshStandardMaterial).displacementMap;
}

/**
 * シェーダを使い回す鍵を、シェーダの中身に関わらない違いを除いて出し直す。
 * - 頂点を番号（index）で引くかどうか。シェーダは、引いたあとの頂点しか見ない。パイプラインも三角形の並びでは変わらない。
 * - 頂点の数が割合（normalized）か。位置を戻す式はどの形にも通す（coarsePositions.ts）ので、シェーダには同じ小数で届く。
 * - InstancedMesh の uuid。替わりに、1本ごとの色を持つかを入れる。
 */
function shaderKeyOf(renderObject: RenderObjectLike, instanced: THREE.InstancedMesh | null) {
  const { object } = renderObject;
  const geometryKey = renderObject.getGeometryCacheKey();
  renderObject.getGeometryCacheKey = () => geometryKey.replace(/index,$/, "").replaceAll(",n,", ",");
  if (instanced) renderObject.object = Object.create(instanced, { uuid: { value: instanced.instanceColor ? "instanced-coloured" : "instanced" } });
  const key = renderObject.getCacheKey();
  renderObject.object = object;
  delete (renderObject as Partial<RenderObjectLike>).getGeometryCacheKey;
  return key;
}

let installedPosition = false;
function installPosition() {
  if (installedPosition) return;
  installedPosition = true;
  const prototype = NodeMaterial.prototype as unknown as { setupPosition(builder: BuilderLike): unknown };
  const original = prototype.setupPosition;
  prototype.setupPosition = function (this: THREE.Material & { positionNode?: unknown }, builder) {
    if (!shares(builder.object, this)) return original.call(this, builder);
    placeInstance();
    if (this.positionNode) positionLocal.assign(subBuild(this.positionNode as never, "POSITION", "vec3"));
    return positionLocal;
  };
}

const ALWAYS = { needsRefresh: () => true };

/** InstancedMesh のシェーダを、本数と物によらず使い回す。three の中の名前が変わっていたら、何もしない（描けて、遅いだけ）。 */
export function installSharedInstancing(renderer: unknown) {
  const { _objects: objects, _nodes: nodes, _attributes: attributes } = renderer as Internals;
  if (typeof objects?.createRenderObject !== "function" || typeof nodes?.getForRenderCacheKey !== "function" || !attributes) return false;
  installPosition();
  const keys = new WeakMap<RenderObjectLike, number>();
  const keyOf = nodes.getForRenderCacheKey.bind(nodes);
  nodes.getForRenderCacheKey = (renderObject) => keys.get(renderObject) ?? keyOf(renderObject);

  /** 形を捨てたら、行列と色の GPU の置き場も捨てる。次に描くときは作り直す。 */
  const watched = new WeakSet<THREE.InstancedMesh>();
  const releaseWithGeometry = (mesh: THREE.InstancedMesh) => {
    if (watched.has(mesh)) return;
    watched.add(mesh);
    mesh.geometry.addEventListener("dispose", () => {
      for (const source of [mesh.instanceMatrix, mesh.instanceColor]) {
        const made = source && slotsOf.get(source);
        if (!made) continue;
        for (const slot of made) attributes.delete(slot);
        slotsOf.delete(source);
      }
    });
  };

  const create = objects.createRenderObject.bind(objects);
  objects.createRenderObject = (...args) => {
    const renderObject = create(...args);
    const mesh = renderObject.object as THREE.Mesh;
    if (!shares(mesh, renderObject.material)) {
      if (mesh.isMesh) keys.set(renderObject, shaderKeyOf(renderObject, null));
      return renderObject;
    }
    keys.set(renderObject, shaderKeyOf(renderObject, mesh));
    const gather = renderObject.getAttributes;
    renderObject.getAttributes = function () {
      if (this.attributes !== null) return this.attributes;
      gathering = mesh;
      try {
        return gather.call(this);
      } finally {
        gathering = null;
      }
    };
    // three の見張り（NodeMaterialObserver）は、1本ごとの行列と色が変わったかを見ない。毎回見に行かせる（送るのは、版が上がった
    // 物だけ）。版だけを見て省く形も試したが、コマの時間は変わらず、形を捨てたあとに古い置き場で描いた。
    renderObject.getMonitor = () => ALWAYS;
    releaseWithGeometry(mesh);
    return renderObject;
  };
  return true;
}
