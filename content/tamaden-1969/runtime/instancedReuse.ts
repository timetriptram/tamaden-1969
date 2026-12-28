// 組み直しのたびに InstancedMesh を作り直さず、同じ名前の物へ中身を写して使い回す。
//
// 1969年の建物は、タイルの窓が動くたびに種類ごとの InstancedMesh（18本前後）を
// 組み直している（電柱・配電線・街灯・架線の13本も同じ。2026-12-28 から使い回す）。WebGPURenderer は InstancedMesh のプログラムの鍵に object.uuid を
// 含めるので（three/src/renderers/common/RenderObject.js、TODO付き）、新しい物は
// そのたびにノードを組み直し、タイル境界で約120 ms止まっていた（2026-10-29 計測）。
// 使い回せば GPU のバッファも作り直さずに済む。
//
// 写すのは行列・色・インスタンス属性と数だけ。形と材質が同じ物にだけ使う（名前が
// 同じ＝同じ種類の同じ部位、という buildBuildingMeshes の約束に頼る）。足りなければ
// 2倍の器を作り直す——次からはその器に収まる。
import * as THREE from "three";

/**
 * 器の余裕。窓が動くと同じ種類の棟の数は数割増減する。初めて載せるときから
 * 余裕を取っておき、足りなくなったときも同じ倍率で広げる（作り直すたびに
 * WebGPU ではノードの組み直しが起きる）。
 */
const GROWTH = 2;

function capacityOf(mesh: THREE.InstancedMesh) {
  return mesh.instanceMatrix.count;
}

function instancedAttributes(geometry: THREE.BufferGeometry) {
  return Object.entries(geometry.attributes)
    .filter((entry): entry is [string, THREE.InstancedBufferAttribute] => (entry[1] as THREE.InstancedBufferAttribute).isInstancedBufferAttribute === true);
}

/** 器を `capacity` 本ぶんに広げた、中身の同じ InstancedMesh を作る。 */
function widened(source: THREE.InstancedMesh, capacity: number): THREE.InstancedMesh {
  const geometry = source.geometry.clone();
  for (const [name, attribute] of instancedAttributes(source.geometry)) {
    const array = new Float32Array(capacity * attribute.itemSize);
    // 元の属性は棟の数ぶんで、使う数（count）より長いことがある（看板の板・店先は
    // 通りに面した棟だけ）。器に入る長さだけ写す。
    const source = attribute.array as Float32Array;
    array.set(source.subarray(0, Math.min(source.length, array.length)));
    geometry.setAttribute(name, new THREE.InstancedBufferAttribute(array, attribute.itemSize));
  }
  const mesh = new THREE.InstancedMesh(geometry, source.material, capacity);
  mesh.name = source.name;
  copyInto(mesh, source);
  return mesh;
}

function copyInto(target: THREE.InstancedMesh, source: THREE.InstancedMesh) {
  const count = source.count;
  target.instanceMatrix.array.set((source.instanceMatrix.array as Float32Array).subarray(0, count * 16));
  target.instanceMatrix.needsUpdate = true;
  if (source.instanceColor) {
    if (!target.instanceColor) target.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacityOf(target) * 3), 3);
    target.instanceColor.array.set((source.instanceColor.array as Float32Array).subarray(0, count * 3));
    target.instanceColor.needsUpdate = true;
  }
  for (const [name, attribute] of instancedAttributes(source.geometry)) {
    const into = target.geometry.getAttribute(name) as THREE.InstancedBufferAttribute | undefined;
    if (!into) continue;
    (into.array as Float32Array).set((attribute.array as Float32Array).subarray(0, count * attribute.itemSize));
    into.needsUpdate = true;
  }
  target.count = count;
  target.castShadow = source.castShadow;
  target.receiveShadow = source.receiveShadow;
  target.userData = source.userData;
  target.computeBoundingSphere();
  target.computeBoundingBox();
}

/**
 * `fresh` を `group` に載せる。同じ名前の InstancedMesh が既に載っていればそれへ写し、
 * 新しい方は捨てる。どれにも当たらなかった古い物は外して捨てる。
 * `minCapacity` は器を作るときの最小の棟の数で、1棟に何個も使う部品（屋根の面など）は `userData.partsPerBuilding` を
 * 掛ける。窓に入りうる最大の数を渡せば、走行中に
 * 器が足りなくなって作り直す（そのフレームでノードを組み直して止まる）ことが無い。
 * `growth` は器の余裕の倍率。全線ぶんをいつも持つ物（電柱・架線）は数がほとんど変わらないので、小さくてよい。
 * 戻り値は、器を作り直した本数（0 ならノードの組み直しは起きない）。
 */
export function replaceReusingInstanced(group: THREE.Object3D, fresh: readonly THREE.Object3D[], minCapacity = 0, growth = GROWTH): number {
  const capacityFor = (mesh: THREE.InstancedMesh) => Math.max(Math.ceil(mesh.count * growth), minCapacity * ((mesh.userData.partsPerBuilding as number | undefined) ?? 1));
  const previous = new Map<string, THREE.InstancedMesh>();
  for (const child of [...group.children]) {
    if (child instanceof THREE.InstancedMesh && child.name && !previous.has(child.name)) previous.set(child.name, child);
    else {
      group.remove(child);
      if (child instanceof THREE.Mesh) child.geometry.dispose();
    }
  }
  let rebuilt = 0;
  for (const object of fresh) {
    const old = object instanceof THREE.InstancedMesh ? previous.get(object.name) : undefined;
    if (old && object instanceof THREE.InstancedMesh && old.material === object.material) {
      previous.delete(object.name);
      if (capacityOf(old) >= object.count) {
        copyInto(old, object);
      } else {
        group.remove(old);
        old.geometry.dispose();
        old.dispose();
        group.add(widened(object, capacityFor(object)));
        rebuilt += 1;
      }
      object.geometry.dispose();
      object.dispose();
      continue;
    }
    if (object instanceof THREE.InstancedMesh) {
      group.add(widened(object, capacityFor(object)));
      object.geometry.dispose();
      object.dispose();
      rebuilt += 1;
    } else {
      group.add(object);
    }
  }
  for (const stale of previous.values()) {
    group.remove(stale);
    stale.geometry.dispose();
    stale.dispose();
  }
  return rebuilt;
}
