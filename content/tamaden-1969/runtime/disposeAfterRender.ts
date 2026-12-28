// 入れ替えた古い形を、新しい物が一度描かれてから捨てる。
//
// WebGPURenderer は、同じ材質・同じ属性の並びの物どうしでノードの組み立て結果を
// 使い回し、使っている物の数が0になった時点で捨てる（three/src/renderers/common/
// nodes/Nodes.js の delete）。街路のように全部を捨ててから作り直すと、新しい物が
// 描かれる前に数が0になり、次のフレームで材質を組み直して約0.1秒止まっていた。
// 古い物を場面から外すのはその場で、捨てるのを2フレーム遅らせれば、新しい物が
// 先に数を足すので組み直しは起きない。
import type * as THREE from "three";

export function disposeAfterRender(disposables: ReadonlyArray<{ dispose(): void }>) {
  if (!disposables.length) return;
  const run = () => disposables.forEach((item) => item.dispose());
  if (typeof requestAnimationFrame !== "function") { run(); return; }
  requestAnimationFrame(() => requestAnimationFrame(run));
}

/** 外した物の下の形をまとめて、新しい物が描かれてから捨てる。材質は捨てない。 */
export function disposeGeometriesAfterRender(objects: ReadonlyArray<THREE.Object3D>) {
  const geometries: THREE.BufferGeometry[] = [];
  for (const object of objects) {
    object.traverse((child) => {
      const geometry = (child as THREE.Mesh).geometry;
      if (geometry) geometries.push(geometry);
    });
  }
  disposeAfterRender(geometries);
}
