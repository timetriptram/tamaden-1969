// 車内の画素の印。色の見え方（ルック、colorLook.ts）の彩度の持ち上げを、車内だけ別の強さにするために使う。
//
// ルックの彩度は街の画で合わせてあり、霧で色の抜けた街をちょうどよく鮮やかにする。車内は霧を
// 挟まず、淡い色（壁・モケット・木）が多いので、同じ持ち上げでは派手になりすぎる（2026-12-20 作者）。
// 車内の色は保存車から測った色なので、彩度だけは車内の画素で別に決める。
//
// 印は、場面の色の α に書く。車内の材質の部品だけが α を INTERIOR_ALPHA 倍で出し（applyInteriorAlphaNodes）、
// 後処理は、場面を描いた結果の α が1より大きく超えていれば車内と読む（nodePostProcessing.ts）。場面の色は
// 16ビット浮動小数なので、1を超える値が持てる。どの部品が手前にあるかは、場面を描くときの奥行きの比べで
// 決まるので、外板・建物・ほかの車に隠れた所には付かない。描き足す物も、描く先も要らない。
// 場面の MRT を使わないので、AO を切った描画でも同じに効く。
//
// 2026-12-25 までは、車両の部品を白と黒でもう一度（追尾で 262 draw・124万三角形）、縦横半分の大きさで描いていた。
import * as THREE from "three";
import { applyInteriorAlphaNodes } from "./nodeMaterialHooks.ts";
import { VIEW_ONLY_LAYER } from "./vehicleShadowPass.ts";

/**
 * 車内の材質の名前の頭。内装と運転台（deha200Interior.ts・deha200CabDetail.ts）、仕切の枠と禁煙の札
 * （`deha200-cab-`）、扉と窓枠の車内の側（deha200Body.ts）。窓枠の外の側のように外板と同じ材質の
 * 部品は、車内から見えても入らない。
 */
const INTERIOR_MATERIAL_PREFIXES = ["deha200-interior", "deha200-cab-", "deha200-door-inside", "deha200-side-sash-inside"];

export const isInteriorMaterial = (material: THREE.Material) => INTERIOR_MATERIAL_PREFIXES.some((prefix) => material.name.startsWith(prefix));

/** 下の画に混ぜて描く材質（ガラス・札・段の影）。透過のガラス（車体検査）は、下の画を写した物で上から塗る。 */
const isSeeThrough = (material: THREE.Material) => material.transparent || ((material as THREE.MeshPhysicalMaterial).transmission ?? 0) > 0;

/**
 * 透ける材質に、下の画の α をそのまま残させる。色の混ぜ方は変えない。ふつうの混ぜ方は α も混ぜるので、
 * ガラスや札の向こうの車内の印が、その不透明度の分だけ薄れる。
 */
export function keepLookMaskBehind(material: THREE.Material) {
  if (material.blending === THREE.NormalBlending) {
    material.blending = THREE.CustomBlending;
    material.blendEquation = THREE.AddEquation;
    // 透過の材質は `transparent` が立っておらず、混ぜずに上から塗る。
    material.blendSrc = material.transparent ? THREE.SrcAlphaFactor : THREE.OneFactor;
    material.blendDst = material.transparent ? THREE.OneMinusSrcAlphaFactor : THREE.ZeroFactor;
  }
  material.blendSrcAlpha = THREE.ZeroFactor;
  material.blendDstAlpha = THREE.OneFactor;
}

/**
 * 1編成の車内の部品に、印を付ける。材質は対向列車と共有しているので、材質ではなく部品（userData）に付け、
 * 自分の乗る編成だけにする。複製は userData も写すので、対向列車を複製したあとで呼ぶ。返すのは付けた数。
 */
export function addVehicleLookMask(root: THREE.Object3D) {
  const interiorMaterials = new Set<THREE.Material>();
  const seeThroughMaterials = new Set<THREE.Material>();
  let marked = 0;
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh) || Array.isArray(object.material)) return;
    // 描くカメラが見る layer（0 と VIEW_ONLY_LAYER）に無い物は、まとめた元の部品や影の写し。
    if ((object.layers.mask & (1 | (1 << VIEW_ONLY_LAYER))) === 0) return;
    const material = object.material as THREE.Material;
    if (isSeeThrough(material)) {
      seeThroughMaterials.add(material);
      return;
    }
    if (!isInteriorMaterial(material)) return;
    interiorMaterials.add(material);
    object.userData.lookMaskInterior = true;
    marked += 1;
  });
  interiorMaterials.forEach(applyInteriorAlphaNodes);
  seeThroughMaterials.forEach(keepLookMaskBehind);
  return marked;
}
