// 開いた直後の画（openingFilm.ts）で、玉電ビルを2025年の街に実体で建てる（2026-12-27 作者「ここの玉電ビルは透明でない実体で2025に
// 出しても良いか？」）。線で描けたあとを下から壁が追いかけて建ち、線路へ寄るあいだに上から解けて、いつもの膜へ戻る。画のあいだだけの
// 演出で、2025年版の玉電ビルは膜のまま。形も色も1969年版の物から取る。
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { positionWorld, uniform } from "three/tsl";
import { createTamadenTerminal } from "./sites/shibuya1969";

/** 窓の色。1969年版（layers/assets1969.ts の windowMat）と同じで、透けさせない。 */
const WINDOW_COLOUR = 0x263a40;

export function createFilmBuilding(scene: THREE.Object3D) {
  const root = new THREE.Group();
  root.name = "film-tamaden-building";
  const top = uniform(0);
  const box = new THREE.Box3();
  const scratch = new THREE.Group();
  const other = new THREE.MeshStandardMaterial({ color: 0xa8a294, roughness: 0.92 });
  createTamadenTerminal(scratch, other, new THREE.MeshStandardMaterial({ color: WINDOW_COLOUR, roughness: 0.18, metalness: 0.2 }), other);
  const building = scratch.getObjectByName("shibuya-tamaden-terminal-rec2")!;
  // ホームの中（柱・上屋・線路のまわり）は外から見えないので、外側だけを材質ごとに1つへまとめる。
  building.getObjectByName("tamaden-terminal-hall")?.removeFromParent();
  building.updateMatrixWorld(true);
  const parts = new Map<THREE.Material, THREE.BufferGeometry[]>();
  building.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const geometry = (object.geometry.index ? object.geometry.toNonIndexed() : object.geometry.clone()).applyMatrix4(object.matrixWorld);
    for (const name of Object.keys(geometry.attributes)) if (name !== "position" && name !== "normal") geometry.deleteAttribute(name);
    geometry.clearGroups();
    object.geometry.dispose();
    const material = object.material as THREE.Material;
    parts.set(material, [...parts.get(material) ?? [], geometry]);
  });
  for (const [material, geometries] of parts) {
    const mesh = new THREE.Mesh(mergeGeometries(geometries)!, material);
    geometries.forEach((geometry) => geometry.dispose());
    // 建っていく途中は上が開いて見えるので、壁の裏も描く。
    material.side = THREE.DoubleSide;
    (material as THREE.Material & { maskNode?: unknown }).maskNode = positionWorld.y.lessThan(top);
    mesh.castShadow = mesh.receiveShadow = true;
    box.expandByObject(mesh);
    root.add(mesh);
  }
  scene.add(root);
  return {
    /** `amount`：建った割合（0〜1）。0 のときも `warm` なら描いて、シェーダを幕の下で組んでおく。 */
    update(amount: number, warm: boolean) {
      root.visible = amount > 0 || warm;
      top.value = box.min.y + (box.max.y + 0.1 - box.min.y) * amount;
    },
    dispose() {
      root.removeFromParent();
      for (const mesh of root.children as THREE.Mesh[]) { mesh.geometry.dispose(); (mesh.material as THREE.Material).dispose(); }
    },
  };
}
