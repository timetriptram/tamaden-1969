// 運転席から見る物：窓ガラスの差し替えと、運転席の視界監査（D-VEH-EYE）。
import * as THREE from "three";
import { D_VEH_EYE, FRONT_GLASS_RECESS, FRONT_GLASS_THICKNESS, frontPaneDepthAt } from "./deha200Geometry";
import { DEHA200_MATERIAL_CONTRACT, isCabGlassOpticallyClear, type Deha200MaterialContract } from "./deha200Materials";
import { threeSide } from "./sceneShared";
import { keepLookMaskBehind } from "./vehicleLookMask.ts";
import { VIEW_ONLY_LAYER } from "./vehicleShadowPass.ts";
import { VEHICLE_SOURCE_LAYER } from "./vehicleRenderMerge.ts";

/**
 * 窓ガラスの代用材質。車体検査のほかは、どの視点もこれで描く。
 *
 * 透過（transmission）の材質が1枚でも画面にあると、three.js は不透明物を
 * 別のrender targetへもう一度描いてから、その画像をガラス越しに見せる。
 * 初めは運転席だけ差し替えていた（シーン本体の描画 2.5 ms → 1.0 ms）。
 * 追尾・俯瞰でも窓が映るたびに街全体を描き直していて、Mac の計測で渋谷の
 * 追尾 13.7 ms のうち 8.3 ms がこれだった（2026-11-07）。厚さ1 cm前後の平板
 * ガラスの屈折は外から見ても分からないので、どこでも半透明にする（作者）。
 * 材質契約そのものは変えない——不透明度は契約の透過率から `1 − transmission`
 * で決める。車体検査は契約どおりの透過で撮る。
 */
function createCabViewGlassMaterial(contract: Deha200MaterialContract) {
  const material = new THREE.MeshPhysicalMaterial({
    color: contract.color,
    roughness: contract.roughness,
    metalness: contract.metalness,
    transparent: true,
    opacity: 1 - contract.transmission,
    depthWrite: false,
    depthTest: true,
    side: threeSide(contract.faceMode),
    clearcoat: 0.28,
    clearcoatRoughness: 0.08,
  });
  material.name = `${contract.id}:cab-view`;
  // ガラス越しの車内の画素の印を薄めない（vehicleLookMask.ts）。
  keepLookMaskBehind(material);
  return material;
}

/**
 * 差し替えるガラス。他列車は自列車の clone で
 * 材質を共有しているので、両方の窓をまとめて差し替える——透過の材質が
 * 1枚でも画面に残れば、もう一度描く処理は止まらない。
 */
export function createCabViewGlass(roots: THREE.Object3D[]) {
  const vehicleGlassContracts = new Map(Object.values(DEHA200_MATERIAL_CONTRACT)
    .filter((contract) => contract.alphaMode === "transmission")
    .map((contract) => [contract.id, contract] as const));
  const vehicleGlass: Array<{ mesh: THREE.Mesh; contractMaterial: THREE.Material; cabViewMaterial: THREE.Material }> = [];
  const cabViewGlassMaterials = new Map<THREE.Material, THREE.Material>();
  roots.forEach((root) => root.traverse((object) => {
    if (!(object instanceof THREE.Mesh) || Array.isArray(object.material)) return;
    const contract = vehicleGlassContracts.get(object.material.name);
    if (!contract) return;
    let cabViewMaterial = cabViewGlassMaterials.get(object.material);
    if (!cabViewMaterial) {
      cabViewMaterial = createCabViewGlassMaterial(contract);
      cabViewGlassMaterials.set(object.material, cabViewMaterial);
    }
    vehicleGlass.push({ mesh: object, contractMaterial: object.material, cabViewMaterial });
  }));
  // 自列車の客窓は、左右の側ごとにまとめた写しで描く（ownTrainMerge.ts）。透過の材質では1枚ずつ奥から描く順が
  // 明るさに効くので、車体検査のあいだは写しを隠して元の1枚ずつを描く。
  const paneGroups = vehicleGlass.flatMap(({ mesh }) => (mesh.userData.glassPanes
    ? [{ merged: mesh, panes: mesh.userData.glassPanes as THREE.Mesh[] }] : []));
  let shown: boolean | null = null;
  /** true で代用の半透明、false（車体検査）で契約どおりの透過にする。 */
  const show = (alpha: boolean) => {
    if (alpha === shown) return;
    shown = alpha;
    vehicleGlass.forEach(({ mesh, contractMaterial, cabViewMaterial }) => {
      mesh.material = alpha ? cabViewMaterial : contractMaterial;
    });
    paneGroups.forEach(({ merged, panes }) => {
      merged.visible = alpha;
      panes.forEach((pane) => {
        if (alpha) pane.layers.set(VEHICLE_SOURCE_LAYER);
        else pane.layers.mask = merged.layers.mask;
      });
    });
  };
  return { show };
}

type CabSightlineAudit = { geometryClear: boolean; firstHit: string; measuredMs: number };
type CabSightlineProgress = {
  sample: number; parts: THREE.Object3D[]; part: number; hits: THREE.Intersection[];
  geometryClear: boolean; firstHit: string; firstAllowedHit: string; measuredMs: number;
};
export type CabSightlineState = { clear: boolean; geometryClear: boolean; opticalClear: boolean; firstHit: string };

/** 測っていないとき（配る版）の値。塞がれていると数えず、`firstHit` で測っていないと分かるようにする。 */
export const CAB_SIGHTLINE_NOT_MEASURED: CabSightlineState = { clear: true, geometryClear: true, opticalClear: true, firstHit: "not-measured" };

/**
 * 運転席の視界監査（D-VEH-EYE）。**毎frameは測らない**。
 * 6本の線分それぞれで `intersectObjects(train.children, true)` を回して
 * いたので、車両の全メッシュに対する交差判定が毎frame 6回走っていた。
 * これは描画ではなく診断で、車両の形も視点も走行中に変わらないから、
 * 4 Hzで足りる——としていたが、実測で1回176 msかかっていた。
 * 4 Hzでは毎秒700 msがこれに消え、運転席だけ極端に重かった。
 * 線分は始点も終点も先頭車のlocal datumなので、答えはどちらのcabで
 * 運転しているかだけで決まる。cabごとに1回だけ測り、読み込み後の空き時間に
 * 両cabぶんを先に測っておく（運転席へ切り替えた瞬間に止まらないように）。
 */
export function createCabSightlineAudit({ frontCar, rearCar, frontGlassContract, canvas }: {
  frontCar: THREE.Object3D;
  rearCar: THREE.Object3D;
  frontGlassContract: Deha200MaterialContract;
  canvas: HTMLCanvasElement;
}) {
  let cabAuditKey: number | null = null;
  const state: CabSightlineState = { clear: true, geometryClear: true, opticalClear: true, firstHit: "none" };
  const cabRaycaster = new THREE.Raycaster();
  cabRaycaster.layers.enable(VEHICLE_SOURCE_LAYER);
  // 外板と内張りは描くカメラだけのレイヤにある（影は簡略形、vehicleShadowPass.ts）。
  cabRaycaster.layers.enable(VIEW_ONLY_LAYER);
  // 片隅運転台の仕切のパイプ枠は、右前の窓を見ると実物でも視界に入る（VEH-CAB-002）。
  const cabAllowedParts = new Set(["front-glass", "front-window-frame", "center-pillar", "cab-partition-frame"]);
  const cabSightlineSamples = [
    new THREE.Vector3(-0.42, 2.08, -10 - (frontPaneDepthAt(-0.42, 2.08) - FRONT_GLASS_RECESS - FRONT_GLASS_THICKNESS)),
    new THREE.Vector3(0.42, 2.08, -10 - (frontPaneDepthAt(0.42, 2.08) - FRONT_GLASS_RECESS - FRONT_GLASS_THICKNESS)),
    new THREE.Vector3(-0.68, 1.82, -10 - (frontPaneDepthAt(-0.68, 1.82) - FRONT_GLASS_RECESS - FRONT_GLASS_THICKNESS)),
    new THREE.Vector3(0.68, 1.82, -10 - (frontPaneDepthAt(0.68, 1.82) - FRONT_GLASS_RECESS - FRONT_GLASS_THICKNESS)),
    new THREE.Vector3(-0.34, 2.4, -10 - (frontPaneDepthAt(-0.34, 2.4) - FRONT_GLASS_RECESS - FRONT_GLASS_THICKNESS)),
    new THREE.Vector3(0.34, 2.4, -10 - (frontPaneDepthAt(0.34, 2.4) - FRONT_GLASS_RECESS - FRONT_GLASS_THICKNESS)),
  ];
  // 線分の始点は D-VEH-EYE、終点は前面ガラスの内側。どちらも先頭車の
  // local datumなので、車両がどこにいても答えは同じ。相手も先頭車だけでよい
  // （線分は運転台の中で終わる）。車体シェルと内張りはそれぞれ約22.6万
  // 三角形あり、1本で約30 msかかる。
  const cabSightlineAudits = new Map<number, CabSightlineAudit>();
  // 1本の視線で20〜50 ms掛かる（車体の約65万三角形を当たる）。待ち時間に部品1つずつ
  // 進め、走り出しの最中にまとめて約130 ms止めない。運転席へ切り替えた
  // ときは残りをその場で測り切る。
  const cabSightlineProgress = new Map<number, CabSightlineProgress>();
  const measureCabSightline = (cabMirror: number, deadline?: IdleDeadline): CabSightlineAudit | null => {
    const startedAt = performance.now();
    const car = cabMirror > 0 ? frontCar : rearCar;
    let progress = cabSightlineProgress.get(cabMirror);
    if (!progress) {
      // 部品を見分けるため、描画用にまとめた写しではなく元の部品へ当てる。
      const parts: THREE.Object3D[] = [];
      car.traverse((object) => { if (object.visible && !object.userData.renderMerged) parts.push(object); });
      progress = { sample: 0, parts, part: 0, hits: [], geometryClear: true, firstHit: "none", firstAllowedHit: "none", measuredMs: 0 };
      cabSightlineProgress.set(cabMirror, progress);
    }
    car.updateWorldMatrix(true, true);
    const eye = car.localToWorld(new THREE.Vector3(D_VEH_EYE.x * cabMirror, D_VEH_EYE.y, D_VEH_EYE.z * cabMirror));
    for (let steps = 0; progress.sample < cabSightlineSamples.length; steps += 1) {
      if (deadline && steps > 0 && deadline.timeRemaining() <= 0) break;
      const localTarget = cabSightlineSamples[progress.sample];
      const target = car.localToWorld(localTarget.clone().multiply(new THREE.Vector3(cabMirror, 1, cabMirror)));
      const rayDirection = target.clone().sub(eye);
      const targetDistance = rayDirection.length();
      cabRaycaster.set(eye, rayDirection.normalize());
      cabRaycaster.near = 0.04;
      cabRaycaster.far = targetDistance + 0.045;
      if (progress.part < progress.parts.length) {
        cabRaycaster.intersectObject(progress.parts[progress.part], false, progress.hits);
        progress.part += 1;
        continue;
      }
      // 部品ごとに当てた結果を、intersectObject(car, true) と同じ近い順に並べる。
      const intersections = progress.hits.sort((a, b) => a.distance - b.distance);
      progress.sample += 1;
      progress.part = 0;
      progress.hits = [];
      const forbidden = intersections.find((intersection) => !cabAllowedParts.has(intersection.object.userData.partClass));
      progress.firstAllowedHit = progress.firstAllowedHit === "none"
        ? intersections[0]?.object.name || intersections[0]?.object.userData.partClass || "none"
        : progress.firstAllowedHit;
      if (forbidden) {
        progress.geometryClear = false;
        progress.firstHit = forbidden.object.name || forbidden.object.userData.partClass || "unnamed-vehicle-part";
        progress.sample = cabSightlineSamples.length;
      }
    }
    progress.measuredMs += performance.now() - startedAt;
    if (progress.sample < cabSightlineSamples.length) return null;
    const audit = { geometryClear: progress.geometryClear, firstHit: progress.firstHit === "none" ? progress.firstAllowedHit : progress.firstHit, measuredMs: progress.measuredMs };
    cabSightlineAudits.set(cabMirror, audit);
    canvas.dataset.cabAuditMs = audit.measuredMs.toFixed(1);
    return audit;
  };
  const idle = (callback: (deadline: IdleDeadline) => void) => typeof window.requestIdleCallback === "function"
    ? window.requestIdleCallback(callback, { timeout: 4000 })
    : window.setTimeout(() => callback({ didTimeout: true, timeRemaining: () => 0 }), 1500);
  const cancelIdle = (handle: number) => typeof window.cancelIdleCallback === "function"
    ? window.cancelIdleCallback(handle)
    : window.clearTimeout(handle);
  const auditCabsWhenIdle = (deadline: IdleDeadline) => {
    for (const cabMirror of [1, -1]) {
      if (cabSightlineAudits.has(cabMirror)) continue;
      if (!measureCabSightline(cabMirror, deadline)) break;
    }
    if (!cabSightlineAudits.has(1) || !cabSightlineAudits.has(-1)) cabAuditIdleHandle = idle(auditCabsWhenIdle);
  };
  let cabAuditIdleHandle = idle(auditCabsWhenIdle);

  /** 運転席にいるあいだは、運転しているcabの答えを出す。ほかの視点では判定を持ち越さない。 */
  const update = (inCab: boolean, cabMirror: number): CabSightlineState => {
    if (inCab && cabAuditKey !== cabMirror) {
      cabAuditKey = cabMirror;
      const audit = cabSightlineAudits.get(cabMirror) ?? measureCabSightline(cabMirror)!;
      state.geometryClear = audit.geometryClear;
      state.firstHit = audit.firstHit;
      state.opticalClear = isCabGlassOpticallyClear(frontGlassContract);
      state.clear = state.geometryClear && state.opticalClear;
    } else if (!inCab) {
      // 運転席から離れたら判定は持ち越さない。前回の結果が残っていると、
      // 戻ってきたときに古い答えを見ることになる。
      cabAuditKey = null;
      state.clear = true;
      state.geometryClear = true;
      state.opticalClear = true;
      state.firstHit = "none";
    }
    return state;
  };
  return { update, sampleCount: cabSightlineSamples.length, dispose: () => cancelIdle(cabAuditIdleHandle) };
}
