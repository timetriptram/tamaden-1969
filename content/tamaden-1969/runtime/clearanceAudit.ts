// 計測用の出口 `__tamadenClearanceAudit` から呼ぶ。描画には使わない。
import * as THREE from "three";
import { elevationFor } from "./tamadenRoute";
import { routeReferenceFor } from "./worldPlacement";

// 軌道に何が入り込んでいるかを、その場で数える。
//
// 「1969年版で軌道に干渉する桁がある」のような指摘に、目で探して答えるのは
// 当てにならない。現代側は出荷前に測れる（干渉台帳・`portal`）が、1969年側は
// runtimeが組み立てるので、**画面に出ているものを直接測る**しかない。
//
// 判定は `REF-INT-CLEARANCE-ENVELOPE-1969` と同じ：軌道中心から半幅2.95 m（2026-11-01 に3.15 mから）、
// レール面から5.8 mまで。走行面そのものを拾わないよう下端は0.3 mから見る。
// 車両と案内線は対象外。
export function createClearanceAudit({ scene, skip, edition }: {
  scene: THREE.Scene;
  /** 数えない物（車両・案内線・点検の背景）。子も含めて除く。 */
  skip: THREE.Object3D[];
  /** いまの版。結果に書く。 */
  edition: () => string;
}) {
  return () => {
    const CLEARANCE_HALF_WIDTH_M = 2.95;
    const CLEARANCE_TOP_M = 5.8;
    const CLEARANCE_BOTTOM_M = 0.3;
    const skipped = new Set<THREE.Object3D>(skip);
    const vertex = new THREE.Vector3();
    const findings: Array<Record<string, unknown>> = [];
    scene.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      for (let parent: THREE.Object3D | null = object; parent; parent = parent.parent) {
        if (skipped.has(parent)) return;
      }
      const position = object.geometry?.getAttribute?.("position");
      if (!position) return;
      object.updateWorldMatrix(true, false);
      // 遠いものは頂点を読まない。読むと回廊全体で30秒かかる。
      object.geometry.computeBoundingSphere();
      const sphere = object.geometry.boundingSphere;
      if (sphere) {
        const centre = sphere.center.clone().applyMatrix4(object.matrixWorld);
        const scale = object.matrixWorld.getMaxScaleOnAxis();
        const reach = sphere.radius * scale + CLEARANCE_HALF_WIDTH_M;
        const reference = routeReferenceFor(centre.x, centre.z);
        if (reference.offsetM > reach) return;
      }
      let hits = 0;
      let minOffset = Infinity;
      let lo = Infinity;
      let hi = -Infinity;
      let minAbove = Infinity;
      let maxAbove = -Infinity;
      for (let i = 0; i < position.count; i += 1) {
        vertex.fromBufferAttribute(position as THREE.BufferAttribute, i).applyMatrix4(object.matrixWorld);
        const reference = routeReferenceFor(vertex.x, vertex.z);
        if (reference.offsetM > CLEARANCE_HALF_WIDTH_M) continue;
        const above = vertex.y - elevationFor(reference.distanceM);
        if (above < CLEARANCE_BOTTOM_M || above > CLEARANCE_TOP_M) continue;
        hits += 1;
        if (reference.offsetM < minOffset) minOffset = reference.offsetM;
        if (reference.distanceM < lo) lo = reference.distanceM;
        if (reference.distanceM > hi) hi = reference.distanceM;
        if (above < minAbove) minAbove = above;
        if (above > maxAbove) maxAbove = above;
      }
      if (!hits) return;
      findings.push({
        name: object.name || "(unnamed)",
        partClass: (object.userData as { partClass?: string }).partClass ?? null,
        parent: object.parent?.name ?? null,
        vertices: hits,
        routeRangeM: [Number(lo.toFixed(1)), Number(hi.toFixed(1))],
        minLateralM: Number(minOffset.toFixed(2)),
        aboveRailM: [Number(minAbove.toFixed(2)), Number(maxAbove.toFixed(2))],
      });
    });
    findings.sort((a, b) => (b.vertices as number) - (a.vertices as number));
    return {
      envelope: { halfWidthM: CLEARANCE_HALF_WIDTH_M, topM: CLEARANCE_TOP_M, bottomM: CLEARANCE_BOTTOM_M },
      edition: edition(),
      note: "REF-INT-CLEARANCE-ENVELOPE-1969 と同じ包絡。車両と案内線は除く。走行面を拾わないよう下端0.3 mから見る。",
      findings,
    };
  };
}
