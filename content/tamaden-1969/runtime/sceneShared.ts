// TrainSimulator.tsx（シーン）・deha200Body.ts（車体の組み立て）・layers/*.ts（年代の層）が使う小さな部品。
import * as THREE from "three";
import type { MaterialFaceMode } from "./deha200Materials";

// 環境光（IBL）の強さ。経緯は renderPipeline.ts の WORLD_HEMISPHERE_INTENSITY の上のコメント。
// 車体の磨いた金属の envMapIntensity もこの値に揃える。
export const WORLD_ENVIRONMENT_INTENSITY = 0.4;

export function addMesh(
  parent: THREE.Object3D,
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  position: [number, number, number],
  rotation: [number, number, number] = [0, 0, 0],
  name = "",
) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  mesh.position.set(...position);
  mesh.rotation.set(...rotation);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

export function threeSide(faceMode: MaterialFaceMode) {
  if (faceMode === "back") return THREE.BackSide;
  if (faceMode === "double") return THREE.DoubleSide;
  return THREE.FrontSide;
}

export type SurfaceDetail = {
  /** RGB multiplies albedo, A multiplies roughness. 0.5 is neutral in both. */
  map: THREE.Texture;
  /** Metres per tile. The point of the whole thing: scale in world units. */
  scaleM: number;
  albedoStrength: number;
  roughnessStrength: number;
  /**
   * 0 projects in plan (ground, roofs) and costs one sample; 1 projects on the
   * wall the surface faces and costs two, fading out as the face turns
   * horizontal so a window grid never lands on a roof.
   */
  verticalOnly: number;
  /**
   * Read a per-instance `instanceDetailPhase` (u phase, base world Y, tile
   * scale multiplier) and apply it to the projection. Only meaningful on an InstancedMesh whose
   * geometry carries that attribute; without it the shader would take the
   * default constant vertex attribute and every instance would share a phase,
   * which is the very thing this exists to stop, so it is opt-in per material.
   */
  perInstancePhase?: boolean;
  /**
   * 模様が横に何列（型）あるか。1より大きいと、壁の座標で並べる面（instanceWallSize のある面）では
   * instanceDetailPhase.x が列の番号になり、区画ごとにその列だけを読む（看板建築の窓の割り）。
   */
  variants?: number;
  /** 区画ごとに列を選ぶ割合、屋上の縁から垂れる筋、日よけの縞。 */
  cellWeights?: number[];
  soloVariant?: [number, number];
  topStain?: boolean;
  topTone?: number;
  awningStripe?: boolean;
};
