// 影マップに描く車両部品を、車体の簡略形（shadow proxy）の外へ
// 出ているものだけに絞る。
//
// 影を受ける物は影も落とす（renderPipeline.ts の syncShadowCasters）ので、castShadow か
// receiveShadow のどちらかが立っている mesh は全部影マップへ描かれる。車体の部品は1編成で約430個がこれに当たり、影の
// pass の約9割を占めていた（渋谷・追尾、2026-10-18）。そのほとんどは窓枠・
// ガラス・扉・手すりのように外板の上に載る部品で、影の形は車体の簡略形が
// すでに描いている。影マップの1 texelは高精細で約37 mm、標準で約73 mmあり、
// 外板から数cm出た部品の影はその中に収まる。
//
// 残すのは簡略形の外へ出る部品：屋根上の機器・パンタグラフ（上へ出る）、
// 床下機器（下へ出る）、台車・車輪（車体の group の外）。判定は車体の group
// の座標で、部品の外接箱が簡略形の外接箱（＋余裕）に収まるかどうか。
// 外した部品は影マップを描くあいだだけ隠れ、本描画では今までどおり影を受ける。
import * as THREE from "three";

/**
 * 影のカメラだけが見るレイヤ（簡略形）と、描くカメラだけが見るレイヤ（簡略形に
 * 代わってもらう外板・内張り・外板に載る部品）。WebGPURenderer は影マップを描くときに
 * `object.layers` を影のカメラの `layers` と照らすので、描くあいだだけ visible を
 * 入れ替える仕掛けが要らない。1 は vehicleRenderMerge が使う。
 */
export const SHADOW_PROXY_LAYER = 2;
export const VIEW_ONLY_LAYER = 3;

/** 簡略形の外接箱に足す余裕。高精細の影マップ約1.5 texel。 */
export const BODY_MOUNTED_MARGIN_M = 0.06;

/**
 * `root`（1編成）の中で、影マップでは簡略形に代わってもらえる部品。
 * 簡略形そのもの、すでに外板と入れ替えている部品、影にかかわらない部品は
 * 含めない。
 */
export function bodyMountedShadowParts(root: THREE.Object3D, marginM = BODY_MOUNTED_MARGIN_M): THREE.Mesh[] {
  root.updateMatrixWorld(true);
  const parts: THREE.Mesh[] = [];
  const proxies: THREE.Mesh[] = [];
  root.traverse((object) => {
    if (object instanceof THREE.Mesh && object.userData.shadowProxy) proxies.push(object);
  });
  const toBody = new THREE.Matrix4();
  const box = new THREE.Box3();
  for (const proxy of proxies) {
    const body = proxy.parent;
    if (!body) continue;
    const inverseBody = new THREE.Matrix4().copy(body.matrixWorld).invert();
    proxy.geometry.computeBoundingBox();
    const envelope = proxy.geometry.boundingBox!.clone()
      .applyMatrix4(toBody.multiplyMatrices(inverseBody, proxy.matrixWorld))
      .expandByScalar(marginM);
    body.traverse((object) => {
      if (!(object instanceof THREE.Mesh) || object === proxy) return;
      // 外接箱が instance を含まないものと、子に mesh を持つもの（隠すと子も
      // 消える）は判定しない。
      if (object instanceof THREE.InstancedMesh) return;
      if (object.children.some((child) => child.getObjectByProperty("isMesh", true))) return;
      if (object.userData.shadowProxy || object.userData.shadowFullDetail) return;
      if (!object.castShadow && !object.receiveShadow) return;
      if (!object.geometry.boundingBox) object.geometry.computeBoundingBox();
      box.copy(object.geometry.boundingBox!).applyMatrix4(toBody.multiplyMatrices(inverseBody, object.matrixWorld));
      if (envelope.containsBox(box)) parts.push(object);
    });
  }
  return parts;
}

/**
 * 車体の影を簡略形で描く。外板と内張りは1両あたり約17万三角形あり、
 * 影を受ける面も影マップへ描かれる（syncShadowCasters）ので、自列車と対向列車で毎回約70万三角形が影マップに
 * 入っていた。影マップには外板と内張りの代わりに簡略形を入れ、本描画・透過・GTAOは元の
 * 外板のまま描く。
 *
 * WebGPURenderer の影は**影のカメラ**のレイヤで選ぶ（ShadowNode）。描画ごとの入れ替えは
 * 要らず、影のカメラだけが見る複製（SHADOW_PROXY_LAYER）と、描くカメラだけが見る
 * 外板（VIEW_ONLY_LAYER）に分ける。簡略形そのものは layer 0 に残す：対向列車の LOD は
 * 遠いとき簡略形を本描画に出し（otherTrainLod.ts）、追尾のシルエットも同じ形を使う。
 * 描くカメラには VIEW_ONLY_LAYER を足しておく（createScene.ts）。
 */
export function splitVehicleShadowLayers(roots: THREE.Object3D[], shadowCamera: THREE.Camera) {
  const shadowFullDetail: THREE.Object3D[] = [];
  const shadowProxies: THREE.Object3D[] = [];
  roots.forEach((root) => root.traverse((object) => {
    if (object.userData.shadowProxy) shadowProxies.push(object);
    else if (object.userData.shadowFullDetail) shadowFullDetail.push(object);
  }));
  shadowCamera.layers.enable(SHADOW_PROXY_LAYER);
  for (const proxy of shadowProxies) {
    if (!(proxy instanceof THREE.Mesh)) continue;
    const twin = new THREE.Mesh(proxy.geometry, proxy.material);
    twin.name = `${proxy.name}-shadow-caster`;
    twin.position.copy(proxy.position);
    twin.quaternion.copy(proxy.quaternion);
    twin.scale.copy(proxy.scale);
    twin.matrixAutoUpdate = proxy.matrixAutoUpdate;
    twin.updateMatrix();
    twin.castShadow = true;
    twin.receiveShadow = false;
    twin.layers.set(SHADOW_PROXY_LAYER);
    twin.userData.partClass = "shadow-caster";
    proxy.parent?.add(twin);
    proxy.castShadow = false;
  }
  // visible を切れば子も隠れたが、レイヤは子へ伝わらない。描かれている子孫ごと移す。
  for (const object of shadowFullDetail) object.traverse((child) => {
    if (child.layers.isEnabled(0) && !child.userData.shadowProxy) child.layers.set(VIEW_ONLY_LAYER);
  });
}
