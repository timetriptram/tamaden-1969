// 同じ材質の物どうしで、シェーダを使い回せるかを見分ける印。初めて描く物を小分けにする所（revealGate.ts・cabWarm.ts）が使う。
import type * as THREE from "three";
import { compactVertices } from "./compactVertices.ts";

/**
 * 同じ材質でも、頂点の組と持ち方、影の受け方、何本も並べる物（InstancedMesh）か、その1本ごとの色があるかが違えば、シェーダは
 * 別に組まれる（three の RenderObject の鍵）。InstancedMesh の本数は関わらない（sharedInstancing.ts）。
 * 頂点を番号（index）で引くかどうかもシェーダには関わらないが、パイプラインは別に作るので、分けて数える。頂点の持ち方は初めて
 * 描く直前に替わる（compactVertices.ts）ので、先に替えてから比べる。替えないと、線路の1本を組まない物と見誤った。
 */
export function shaderLayoutOf(object: THREE.Mesh | THREE.Line | THREE.Points) {
  const { geometry, receiveShadow } = object;
  const instanced = object as THREE.InstancedMesh;
  compactVertices(geometry);
  let layout = `${geometry.index ? "i" : ""}${receiveShadow ? "s" : ""}${instanced.isInstancedMesh ? (instanced.instanceColor ? "束色" : "束") : ""}`;
  for (const name of Object.keys(geometry.attributes).sort()) layout += `,${name}${geometry.attributes[name].itemSize}${geometry.attributes[name].normalized ? "n" : ""}`;
  return layout;
}
