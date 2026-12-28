// 車両の動かない部品を、描画のときだけ材質ごとに1つへまとめる。
//
// 組み立ては今までどおり部品ごと（名前・partClass・materialId 付き）で行い、
// その結果を元データとして残す。まとめた mesh は描画専用の写しで、元の部品は
// layer 1 へ移して描かない。運転席の視界監査のように部品を見分けたい処理は
// 元の部品へ ray を当てる（`VEHICLE_SOURCE_LAYER` を有効にし、まとめた側を除く）。
//
// まとめるのは**許可したものだけ**：車体の group の直下にあり、partClass が
// `MERGEABLE_PART_CLASSES` に入り、呼び出し側が別扱いを求めない部品。新しく
// 足した部品は、許可しない限りまとめられない——扉を動かす、灯具を点ける、と
// いった変更が、まとめた写しに隠れて効かなくなることを防ぐため。
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { discardGeometry, markSoleArrays } from "./arrayMemory.ts";

/** まとめてよい部品の partClass。 */
export const MERGEABLE_PART_CLASSES: ReadonlySet<string> = new Set(["vehicle-part"]);
/** まとめた元の部品を置く layer。カメラ・影マップは layer 0 だけを描く。 */
export const VEHICLE_SOURCE_LAYER = 1;
/** まとめた写しの partClass。 */
export const MERGED_RENDER_PART_CLASS = "vehicle-merged-render";

export interface RenderMergeOptions {
  /** true を返した部品はまとめない（材質を差し替えるガラスなど）。 */
  keepSeparate?: (mesh: THREE.Mesh) => boolean;
}

export interface RenderMergeResult {
  merged: THREE.Mesh[];
  sources: THREE.Mesh[];
}

const attributeSignature = (geometry: THREE.BufferGeometry) => [
  geometry.index ? "indexed" : "flat",
  ...Object.keys(geometry.attributes).sort().map((name) => {
    const attribute = geometry.attributes[name] as THREE.BufferAttribute;
    return `${name}:${attribute.itemSize}:${attribute.normalized}`;
  }),
].join(",");

/** 描画の見え方が同じになる部品だけを同じ束へ入れる。 */
const mergeKey = (mesh: THREE.Mesh) => [
  (mesh.material as THREE.Material).uuid,
  mesh.castShadow,
  mesh.receiveShadow,
  mesh.renderOrder,
  mesh.frustumCulled,
  Boolean(mesh.userData.shadowFullDetail),
  attributeSignature(mesh.geometry),
].join("|");

function isMergeable(mesh: THREE.Mesh, options: RenderMergeOptions) {
  if (!MERGEABLE_PART_CLASSES.has(mesh.userData.partClass)) return false;
  if (!mesh.visible || mesh instanceof THREE.InstancedMesh || mesh instanceof THREE.SkinnedMesh) return false;
  // 材質が1つなら geometry の groups（BoxGeometry の面ごとの区切りなど）は描画に効かない。
  if (Array.isArray(mesh.material)) return false;
  if (Object.keys(mesh.geometry.morphAttributes).length > 0) return false;
  if (mesh.userData.shadowProxy || mesh.userData.renderMerged) return false;
  // 子を持つ部品は、子と一緒に動くことを前提にしているかもしれないので触らない。
  if (mesh.children.length > 0) return false;
  if (!mesh.layers.isEnabled(0)) return false;
  return !options.keepSeparate?.(mesh);
}

/** `matrix` を焼き込んだ写し。裏返しの行列なら面の向きも戻す。 */
export function bakedGeometry(geometry: THREE.BufferGeometry, matrix: THREE.Matrix4) {
  const baked = geometry.clone();
  baked.clearGroups();
  baked.applyMatrix4(matrix);
  if (matrix.determinant() < 0) {
    if (baked.index) {
      const index = baked.index.array;
      for (let i = 0; i < index.length; i += 3) {
        const second = index[i + 1];
        index[i + 1] = index[i + 2];
        index[i + 2] = second;
      }
      baked.index.needsUpdate = true;
    } else {
      for (const attribute of Object.values(baked.attributes) as THREE.BufferAttribute[]) {
        const { array, itemSize } = attribute;
        for (let vertex = 0; vertex < attribute.count; vertex += 3) {
          for (let k = 0; k < itemSize; k += 1) {
            const a = (vertex + 1) * itemSize + k;
            const b = (vertex + 2) * itemSize + k;
            const swap = array[a];
            array[a] = array[b];
            array[b] = swap;
          }
        }
        attribute.needsUpdate = true;
      }
    }
  }
  return baked;
}

/**
 * `bodies` それぞれの直下の部品を材質ごとにまとめ、写しを同じ group へ足す。
 * 元の部品は `VEHICLE_SOURCE_LAYER` へ移る（消さない）。
 */
export function mergeStaticVehicleParts(bodies: readonly THREE.Object3D[], options: RenderMergeOptions = {}): RenderMergeResult {
  const merged: THREE.Mesh[] = [];
  const sources: THREE.Mesh[] = [];
  for (const body of bodies) {
    const buckets = new Map<string, THREE.Mesh[]>();
    for (const child of body.children) {
      if (!(child instanceof THREE.Mesh) || !isMergeable(child, options)) continue;
      const key = mergeKey(child);
      const bucket = buckets.get(key) ?? [];
      bucket.push(child);
      buckets.set(key, bucket);
    }
    let serial = 0;
    for (const bucket of buckets.values()) {
      // 1つだけの束はまとめても draw call が減らない。
      if (bucket.length < 2) continue;
      const geometries = bucket.map((mesh) => {
        mesh.updateMatrix();
        return bakedGeometry(mesh.geometry, mesh.matrix);
      });
      const geometry = mergeGeometries(geometries, false);
      geometries.forEach(discardGeometry);
      if (!geometry) continue;
      markSoleArrays(geometry);
      geometry.computeBoundingBox();
      geometry.computeBoundingSphere();
      const first = bucket[0];
      const mesh = new THREE.Mesh(geometry, first.material);
      serial += 1;
      mesh.name = `${body.name}-merged-${serial}`;
      mesh.castShadow = first.castShadow;
      mesh.receiveShadow = first.receiveShadow;
      mesh.renderOrder = first.renderOrder;
      mesh.frustumCulled = first.frustumCulled;
      mesh.userData = {
        partClass: MERGED_RENDER_PART_CLASS,
        renderMerged: true,
        mergedPartCount: bucket.length,
        ...(first.userData.shadowFullDetail ? { shadowFullDetail: true } : {}),
      };
      body.add(mesh);
      merged.push(mesh);
      for (const source of bucket) {
        source.layers.set(VEHICLE_SOURCE_LAYER);
        source.userData.renderMergedInto = mesh.name;
        sources.push(source);
      }
    }
  }
  return { merged, sources };
}
