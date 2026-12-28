import type * as THREE from "three";

/**
 * 影を受けるだけで、落とさない物の印（`userData`）。描画ループの `syncShadowCasters`（renderPipeline.ts）は影を受ける物
 * すべてに影を落とさせるので、落とす先の無い物にはこれを付けて外す。
 *
 * 付けてよいのは、下に影の落ちる面が見えない物だけ：いちばん下の地面と、その上に敷いた道、ほかの部品に
 * 隠れる小さな金具。2025年版の地面と道には付けない（駅前の低い所へ影が落ちて見える）。専用軌道のレールと
 * 枕木にも付けない（渋谷の始端で線路が地面から浮いていて、下に影が見える）。
 */
export const SHADOW_RECEIVER_ONLY = "shadowReceiverOnly";

export function receiveShadowOnly(mesh: THREE.Mesh) {
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  mesh.userData[SHADOW_RECEIVER_ONLY] = true;
}
