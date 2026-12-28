// 組んで配る電車（trainAsset.ts）の絵の、描く手順。絵は配らず、端末で描く：字の形は端末の書体で、
// 運転台の絵は焼いた KTX2（bakedTextures.ts）で、今までと同じ関数が作る。
// 組み立ての側は、同じ名前を `withRecipe` で絵に付ける。
import type * as THREE from "three";
import { createDestinationPanelMaterial, createHeadlampGlowTexture, createHeadlampLensTexture, createLetteringPanel, createVehiclePanelMaterial } from "./deha200Body.ts";
import { createBrassWearMap, createCabAtlasMaterial, createCabDialMaterial } from "./deha200CabDetail.ts";
import { createLouverTexture } from "./deha200Exterior.ts";
import { createExitSignMaterial, createInteriorLinerTexture, createKickPlateTexture, createRackNetTexture } from "./deha200Interior.ts";
import type { RecipeBook } from "./frozenTree.ts";
import { createBodyPaintTexture } from "./proceduralTextures.ts";

/** 1編成を読み戻す間だけ使う。塗装の2枚と運転台の絵は1度に描くので、組にして覚えておく。 */
export function trainRecipes(anisotropy: number): RecipeBook {
  let paint: ReturnType<typeof createBodyPaintTexture> | undefined;
  let cab: THREE.MeshStandardMaterial | undefined;
  return {
    "body-paint": (part: "map" | "normalMap") => (paint ??= createBodyPaintTexture(anisotropy))[part],
    "cab-atlas": (part: "map" | "roughnessMap", marks: Parameters<typeof createCabAtlasMaterial>[0]) =>
      (cab ??= createCabAtlasMaterial(marks, anisotropy))[part]!,
    "cab-dials": () => createCabDialMaterial(anisotropy).map!,
    "brass-wear": () => createBrassWearMap()!,
    louver: () => createLouverTexture(anisotropy),
    "rack-net": () => createRackNetTexture()!,
    "kick-plate": () => createKickPlateTexture()!,
    "interior-liner": () => createInteriorLinerTexture(anisotropy),
    "headlamp-lens": createHeadlampLensTexture,
    "headlamp-glow": createHeadlampGlowTexture,
    lettering: (...args: Parameters<typeof createLetteringPanel>) => createLetteringPanel(...args).material.map!,
    "vehicle-panel": (...args: Parameters<typeof createVehiclePanelMaterial>) => createVehiclePanelMaterial(...args).map!,
    // 写真があとから届く材質は、材質ごと作る。
    "destination-panel": createDestinationPanelMaterial,
    "exit-sign": createExitSignMaterial,
  };
}
