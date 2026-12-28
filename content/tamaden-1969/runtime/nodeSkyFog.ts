// 空の色を使った霧。`scene.fogNode` に置くだけで全材質に効く。
//
// three の霧は、遠くの物を1つの色へ溶かす。後ろの空は向きによって色が違い、しかも霧が
// 掛からないので、遠くの物と空が別々の色へ寄り、地平線に継ぎ目が出る（遠くのビルが
// 書き割りの前の切り抜きに見える）。その向きの空の色へ溶かせば、継ぎ目は形の上で消え、
// 太陽側の霞は暖かく、反対側は冷たくなる（空気遠近）。
//
// 2026-10-31 まで、旧来の WebGL 版（three の fog chunk 4つの差し替えと
// `Material.prototype.onBeforeCompile` の上書き）と同じ式を2つ持っていた。
import type * as THREE from "three";
import { Vector3 } from "three";
import { cameraPosition, cubeTexture, exp, float, fog, positionWorld, reference, select, uniform } from "three/tsl";
import { currentLook } from "./colorLook.ts";

export interface SkyFogParams {
  /** 高さで薄くなる率 [1/m]。 */
  fogHeightFalloff: { value: number };
  /** 濃度の基準の高さ [m]。 */
  fogBaseHeightM: { value: number };
}

export function createSkyFogNode(fogRef: THREE.FogExp2, skyCube: THREE.Texture, params: SkyFogParams, isOn: () => boolean) {
  // 濃度と色味は scene.fog の値をそのまま読む（edition の切替や点検でも同じ所を触ればよい）。
  const density = reference("density", "float", fogRef);
  const tint = reference("color", "color", fogRef);
  const falloff = uniform(params.fogHeightFalloff.value).onRenderUpdate(() => params.fogHeightFalloff.value);
  const baseHeight = uniform(params.fogBaseHeightM.value).onRenderUpdate(() => params.fogBaseHeightM.value);
  const enabled = uniform(1).onRenderUpdate(() => (isOn() ? 1 : 0));
  // ルック（colorLook.ts）ごとの霧の濃さの倍率と色味。「なし」は1と白で、今の霧のまま。
  const lookDensity = uniform(1).onRenderUpdate(() => currentLook().fogDensityScale);
  const lookTintValue = new Vector3(1, 1, 1);
  const lookTint = uniform(lookTintValue).onRenderUpdate(() => lookTintValue.fromArray(currentLook().fogTint));

  const offset = positionWorld.sub(cameraPosition);
  const distance = offset.length();
  const direction = offset.div(distance.max(0.0001));
  // 高さで指数的に薄くなる大気を、視線に沿って積分した閉じた式（Beer-Lambert）。
  const rise = falloff.mul(offset.y);
  const riseTerm = select(rise.abs().lessThan(0.0001), float(1), float(1).sub(exp(rise.negate())).div(rise));
  const atCamera = exp(falloff.negate().mul(cameraPosition.y.sub(baseHeight)));
  const factor = float(1).sub(exp(density.mul(lookDensity).negate().mul(distance).mul(atCamera).mul(riseTerm))).mul(enabled);
  // 霧の色は、その向きの空。fogColor は空に掛ける色味。
  return fog(cubeTexture(skyCube as THREE.CubeTexture, direction).rgb.mul(tint).mul(lookTint), factor);
}
