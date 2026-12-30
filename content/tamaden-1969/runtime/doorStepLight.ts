// 扉を開けたカットの寄りのあいだだけ、出てくるステップのまわりを明るくする（2026-12-30 作者「この場面だけステップまわりを
// 明るくできないか」。見本で比べて選んだ）。床下のステップは車体の影の中にあって、昼の光のままでは踏面が影に沈む。
// 見せるための光で、実物の灯りではない。踏面そのものの色は変えない：踏面が自分の色で少し光るようにし、まわりの影も少しだけ
// 持ち上げる。採らなかった案：空の光を強める（影の中の地面が青くなるだけで、ステップは見えてこない）。
import * as THREE from "three";
import type { MovableDoorStep } from "./deha200Door.ts";

/** 踏面の光の強さ（自分の色に掛ける）と、まわりの影の持ち上げ。作者が画を見て選んだ値。 */
const TREAD_GLOW = 1.7;
const SHADE_LIFT = 0.8;

/**
 * 自列車のステップの光を用意する。返した関数を、カメラを据えたあとで毎コマ、強さ（0〜1）を渡して呼ぶ。まわりの光は毎コマ
 * applyLightingMode（renderPipeline.ts）が場面の値へ戻すので、その上に足す。
 */
export function createDoorStepLight(steps: readonly MovableDoorStep[], ambientLight: THREE.AmbientLight) {
  // 踏面の材質は車体のほかの部品や対向列車と分け合っている（sharedPaint.ts）ので、写して自分の物にする。
  const own = new Map<THREE.Material, THREE.MeshStandardMaterial>();
  for (const step of steps) {
    step.board.traverse((object) => {
      if (!(object instanceof THREE.Mesh) || !object.name.endsWith("-tread") || !(object.material instanceof THREE.MeshStandardMaterial)) return;
      const shared = object.material;
      let material = own.get(shared);
      if (!material) {
        material = shared.clone();
        material.emissive.copy(shared.color);
        material.emissiveIntensity = 0;
        own.set(shared, material);
      }
      object.material = material;
    });
  }
  return (weight: number) => {
    for (const material of own.values()) material.emissiveIntensity = TREAD_GLOW * weight;
    ambientLight.intensity += SHADE_LIFT * weight;
  };
}
