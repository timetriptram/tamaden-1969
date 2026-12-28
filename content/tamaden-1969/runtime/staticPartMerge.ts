// 動かない地物（駅・車庫・信号扱所・沿道の棟）の部品を、材質ごとに1つの mesh へまとめる。
//
// 部品は柱1本・板1枚ずつの mesh で組み立てる。そのまま描くと1つごとに draw call を1回使い、影でもう1回使う。
// 大橋の車庫だけで約110、渋谷の駅まわりで約300あった（2026-12-25）。
//
// 車両の `vehicleRenderMerge.ts` と違い、元の部品は残さない（動かさず、部品を見分ける処理も無い）。
// まとめる地物は呼び出し側が選ぶ。あとから形や置き場所を変える物・名前で探す物を、選ばないこと。
// 色だけが違う材質は、色を頂点へ移して1つにする（sharedPaint.ts）。
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { discardGeometry, markSoleArrays } from "./arrayMemory.ts";
import { type Paint, type PaintOf, createPaints, paintVertices } from "./sharedPaint.ts";
import { bakedGeometry } from "./vehicleRenderMerge.ts";

/** まとめる広さ（m）。長い高架を1つにすると、端が見えるだけで全部を描くので、この大きさの升で分ける。 */
const MERGE_CELL_M = 80;

/** 頂点の持ち物の並び。塗り直す形の色は、どれも同じ形で付け直すので数えない。 */
const attributeSignature = (geometry: THREE.BufferGeometry, painted: boolean) => [
  geometry.index ? "indexed" : "flat",
  ...Object.keys(geometry.attributes).filter((name) => !(painted && name === "color")).sort().map((name) => {
    const attribute = geometry.attributes[name] as THREE.BufferAttribute;
    return `${name}:${attribute.itemSize}:${attribute.normalized}:${attribute.array.constructor.name}`;
  }),
].join(",");

type Part = { mesh: THREE.Mesh; material: THREE.Material; geometry: THREE.BufferGeometry };

function isMergeable(object: THREE.Object3D, paintOf: PaintOf): object is THREE.Mesh {
  if (!(object instanceof THREE.Mesh) || object instanceof THREE.InstancedMesh || object instanceof THREE.SkinnedMesh) return false;
  // 半透明の物は、奥から順に描く並びが変わるので触らない。
  if ([object.material].flat().some((material) => paintOf(material).material.transparent)) return false;
  if (!object.visible || !object.frustumCulled || object.children.length > 0 || object.layers.mask !== 1) return false;
  if (object.onBeforeRender !== THREE.Object3D.prototype.onBeforeRender) return false;
  return Object.keys(object.geometry.morphAttributes).length === 0;
}

/** 面の組ごとに材質を持つ mesh を、材質1つずつの形に分ける。three は、材質が同じでも組の数だけ draw call を使う。 */
function partsOf(mesh: THREE.Mesh): Part[] {
  const { geometry, material } = mesh;
  if (!Array.isArray(material)) return [{ mesh, material, geometry }];
  const source = geometry.index;
  const total = source?.count ?? geometry.getAttribute("position").count;
  const vertices = new Map<THREE.Material, number[]>();
  for (const { start, count, materialIndex = 0 } of geometry.groups) {
    const own = material[materialIndex];
    if (!own) continue;
    if (!vertices.has(own)) vertices.set(own, []);
    const list = vertices.get(own)!;
    for (let i = start; i < Math.min(start + count, total); i += 1) list.push(source ? source.getX(i) : i);
  }
  return [...vertices].map(([own, used]) => {
    // その材質の面が使う頂点だけを残す。
    const kept = [...new Set(used)];
    const slot = new Map(kept.map((vertex, i) => [vertex, i]));
    const part = new THREE.BufferGeometry();
    for (const [name, attribute] of Object.entries(geometry.attributes) as Array<[string, THREE.BufferAttribute]>) {
      const { itemSize, normalized } = attribute;
      const array = new (attribute.array.constructor as Float32ArrayConstructor)(kept.length * itemSize);
      kept.forEach((vertex, i) => { for (let k = 0; k < itemSize; k += 1) array[i * itemSize + k] = attribute.array[vertex * itemSize + k]; });
      part.setAttribute(name, new THREE.BufferAttribute(array, itemSize, normalized));
    }
    part.setIndex(used.map((vertex) => slot.get(vertex)!));
    return { mesh, material: own, geometry: part };
  });
}

/**
 * `root` の下の動かない部品をまとめ、`root` の直下へ置く。見え方（材質・影・並び順）が同じ物だけを束ねる。
 * 全部でも形が軽い地物は、`cellM` を Infinity にして升で分けない。`paintOf` を分け合って呼べば、別の地物とも
 * 材質が1つになる。まとめずに残る部品（透ける物・同じ形を並べる物など）にも、`paintOf` の差し込みは掛かる。
 */
export function mergeStaticParts(root: THREE.Object3D, cellM = MERGE_CELL_M, paintOf: PaintOf = createPaints()): THREE.Mesh[] {
  root.updateMatrixWorld(true);
  const toRoot = root.matrixWorld.clone().invert();
  const buckets = new Map<string, { paint: Paint; parts: Part[] }>();
  const centre = new THREE.Vector3();
  const collect = (object: THREE.Object3D) => {
    // 隠してある group の中は、今のまま残す。
    if (!object.visible) return;
    if (isMergeable(object, paintOf)) {
      if (!object.geometry.boundingSphere) object.geometry.computeBoundingSphere();
      centre.copy(object.geometry.boundingSphere!.center).applyMatrix4(object.matrixWorld);
      for (const part of partsOf(object)) {
        const paint = paintOf(part.material);
        const key = [
          paint.material.uuid,
          object.castShadow,
          object.receiveShadow,
          object.renderOrder,
          attributeSignature(part.geometry, paint.colour !== null),
          Math.floor(centre.x / cellM),
          Math.floor(centre.z / cellM),
        ].join("|");
        const bucket = buckets.get(key);
        if (bucket) bucket.parts.push(part);
        else buckets.set(key, { paint, parts: [part] });
      }
    }
    object.children.forEach(collect);
  };
  collect(root);

  const merged: THREE.Mesh[] = [];
  const matrix = new THREE.Matrix4();
  for (const { paint, parts } of buckets.values()) {
    // 1つだけの部品は、そのまま残す。材質ごとに分けた物と、色を塗り直す物は、1つでも新しい形で置く。
    if (parts.length < 2 && !paint.colour && !Array.isArray(parts[0].mesh.material)) continue;
    const baked = parts.map((part) => {
      const geometry = bakedGeometry(part.geometry, matrix.multiplyMatrices(toRoot, part.mesh.matrixWorld));
      const { colour } = paintOf(part.material);
      if (colour) paintVertices(geometry, colour, part.material.vertexColors);
      return geometry;
    });
    const geometry = mergeGeometries(baked, false);
    if (!geometry) throw new Error(`${root.name}：同じ組の部品をまとめられない`);
    baked.forEach(discardGeometry);
    markSoleArrays(geometry);
    geometry.computeBoundingSphere();
    const [{ mesh: first }] = parts;
    const mesh = new THREE.Mesh(geometry, paint.material);
    mesh.name = `${root.name}-merged-${merged.length + 1}`;
    mesh.castShadow = first.castShadow;
    mesh.receiveShadow = first.receiveShadow;
    mesh.renderOrder = first.renderOrder;
    mesh.userData = { partClass: "static-merged", mergedNames: [...new Set(parts.map((part) => part.mesh.name).filter(Boolean))] };
    parts.forEach((part) => part.mesh.removeFromParent());
    merged.push(mesh);
  }
  root.traverse((object) => {
    if (object instanceof THREE.Mesh) object.material = Array.isArray(object.material) ? object.material.map((own) => paintOf(own).own()) : paintOf(object.material).own();
  });
  if (merged.length > 0) root.add(...merged);
  return merged;
}
