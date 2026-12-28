// 自分の乗る編成の、動かない部品をもう一段まとめる（描画のときだけ）。
//
// `mergeStaticVehicleParts`（vehicleRenderMerge.ts）は、材質の実体が同じ部品だけを、対向列車の
// 複製の前にまとめる。対向列車は部品の種類で段階を分けて隠す（otherTrainLod.ts）ので、その前に
// 種類をまたいでまとめると、隠す物と残す物が混ざる。ここは複製のあとに自列車だけへ掛けるので、
// 種類をまたいでよく、材質も中身が同じなら同じと見なす。
//
// まとめるのは**許可したものだけ**（`OWN_TRAIN_STATIC_CLASSES`、車体の group の直下）：
//   - 車内の group（座席・運転台の機器・ハンドル・計器の針）、戸板、踏み段、車番と標記の板、
//     幌、台車の枠には触らない。動く物、出し入れする物、書き換える物がある。
//   - 台車の所の奥の面（skirt-well）は、外板の裏と同じ所に重なり、描く順で見える方が替わるので触らない。
//   - 側窓のガラスは左右の側ごと。半透明は奥から順に描くので、左右を1つにすると、手前の側と
//     向こうの側の順が決まらない。車体検査では透過の材質になり、1枚ずつ奥から描く順が明るさに効くので、
//     そのあいだは元の1枚ずつへ戻す（`glassPanes`、cabView.ts の createCabViewGlass）。
//   - 車輪は、1本の車軸の左右と肉抜き穴。車軸の左右は一緒に回るので、片方の車輪の子にする。
// 三角形の数と、部品の材質・影の受け方・描く順は変えない。元の部品は `VEHICLE_SOURCE_LAYER` に
// 残し、運転席の視界の点検（cabView.ts）はそちらへ当てる。
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { discardGeometry, markSoleArrays } from "./arrayMemory.ts";
import { bakedGeometry, MERGED_RENDER_PART_CLASS, VEHICLE_SOURCE_LAYER } from "./vehicleRenderMerge.ts";

/** まとめてよい部品の partClass。新しい種類は、動かないと確かめてから足す。 */
export const OWN_TRAIN_STATIC_CLASSES: ReadonlySet<string> = new Set([
  "vehicle-part", MERGED_RENDER_PART_CLASS, "vehicle-exterior", "front-forehead-roof-cap",
  "body-end-face", "body-end-seam", "side-nameplate",
  "cab-quarter-reveal", "cab-quarter-frame", "front-window-frame",
]);

/** 材質の中身を文字列にする。中身を比べられない物（TSL のノードなど）を持つ材質は、実体で区別する。 */
export function materialContentKey(material: THREE.Material): string {
  if (Object.keys(material.userData).length > 0) return material.uuid;
  const parts: string[] = [];
  for (const [key, value] of Object.entries(material).sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (key === "uuid" || key === "version" || key === "userData" || key === "_listeners") continue;
    if (value === null || value === undefined) continue;
    if (typeof value !== "object" && typeof value !== "function") parts.push(`${key}=${value}`);
    else if (value instanceof THREE.Texture) parts.push(`${key}=${value.uuid}`);
    else if (value instanceof THREE.Color || value instanceof THREE.Vector2 || value instanceof THREE.Euler) {
      parts.push(`${key}=${value.toArray().join(",")}`);
    } else if (key === "defines") parts.push(`${key}=${JSON.stringify(value)}`);
    else return material.uuid;
  }
  return parts.join("~");
}

/**
 * 明るさを、部品自身の座標（positionLocal）から決める材質か（蛍光灯の管との位置など、nodeMaterialHooks.ts）。
 * 部品の置き場所を動かすと計算の原点が動いて明るさが変わるので、同じ置き場所の部品だけをまとめる。
 */
const shadesByOwnPosition = (material: THREE.Material) => Boolean(material.userData.interiorSkin);

/** uv は、無ければシェーダが 0 を読むので、0 で埋めて揃えてよい。ほかの属性の有無が違う形はまとめない。 */
const isUv = (name: string) => /^uv\d?$/.test(name);
const attributeKey = (geometry: THREE.BufferGeometry) => Object.keys(geometry.attributes).sort()
  .filter((name) => !isUv(name))
  .map((name) => `${name}:${geometry.attributes[name].itemSize}:${geometry.attributes[name].normalized}`)
  .join(",");

function aligned(geometries: THREE.BufferGeometry[]) {
  const uvs = new Map<string, number>();
  geometries.forEach((g) => Object.entries(g.attributes).forEach(([name, attribute]) => {
    if (isUv(name)) uvs.set(name, attribute.itemSize);
  }));
  geometries.forEach((g) => {
    const count = g.attributes.position.count;
    uvs.forEach((itemSize, name) => {
      if (!g.attributes[name]) g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(count * itemSize), itemSize));
    });
    // index の有無を揃える。index をほどくと頂点が増えるので、無い側に通し番号を付ける。
    if (!g.index) g.setIndex(new THREE.BufferAttribute(Uint32Array.from({ length: count }, (_, vertex) => vertex), 1));
  });
  return geometries;
}

/** `core` の中心から、`geometry` 全部を包む球。three は球の中心までの距離で描く順を決める。 */
function sphereAround(geometry: THREE.BufferGeometry, core: THREE.BufferGeometry) {
  if (!core.boundingSphere) core.computeBoundingSphere();
  const { center } = core.boundingSphere!;
  const point = new THREE.Vector3();
  const { position } = geometry.attributes;
  let radiusSq = 0;
  for (let i = 0; i < position.count; i += 1) radiusSq = Math.max(radiusSq, center.distanceToSquared(point.fromBufferAttribute(position, i)));
  return new THREE.Sphere(center.clone(), Math.sqrt(radiusSq));
}

const indexCount = ({ geometry }: THREE.Mesh) => geometry.index?.count ?? geometry.attributes.position.count;

/**
 * まとめた写し。`matrices` は、それぞれの部品を置く行列（写しの親から見た）。写しは、いちばん三角形の多い部品の
 * 置き場所に置く：その部品の頂点は1つも動かないので、同じ所に重なる面（床下の覆いの裏と内張り）の、
 * どちらが手前に描かれるかも変わらない。0 の近くへ焼き直すと、丸めの差だけで縞の形が変わった（2026-12-25）。
 * 描く順も、その部品の順のままにする（sphereAround）。
 */
function mergedMesh(parts: readonly THREE.Mesh[], matrices: readonly THREE.Matrix4[], name: string) {
  const largest = parts.reduce((best, part, index) => (indexCount(part) > indexCount(parts[best]) ? index : best), 0);
  const frame = matrices[largest];
  const toFrame = frame.clone().invert();
  const geometries = aligned(parts.map((part, index) => bakedGeometry(
    part.geometry,
    index === largest ? new THREE.Matrix4() : toFrame.clone().multiply(matrices[index]),
  )));
  const geometry = mergeGeometries(geometries, false);
  geometries.forEach(discardGeometry);
  if (!geometry) return null;
  markSoleArrays(geometry);
  geometry.computeBoundingBox();
  geometry.boundingSphere = sphereAround(geometry, parts[largest].geometry);
  const first = parts[0];
  const mesh = new THREE.Mesh(geometry, first.material);
  mesh.name = name;
  mesh.castShadow = first.castShadow;
  mesh.receiveShadow = first.receiveShadow;
  mesh.renderOrder = first.renderOrder;
  mesh.frustumCulled = first.frustumCulled;
  mesh.matrixAutoUpdate = false;
  mesh.matrix.copy(frame);
  frame.decompose(mesh.position, mesh.quaternion, mesh.scale);
  mesh.userData = {
    partClass: MERGED_RENDER_PART_CLASS,
    renderMerged: true,
    mergedPartCount: parts.length,
    mergedNames: parts.map((part) => part.name || (part.material as THREE.Material).name || part.userData.partClass),
    ...(first.userData.shadowFullDetail ? { shadowFullDetail: true } : {}),
  };
  return mesh;
}

/** まとめた元を描かなくする。1段目の写しはもう要らないので外し、本物の部品は点検のために残す。 */
function retire(part: THREE.Mesh, into: string) {
  part.userData.renderMergedInto = into;
  if (part.userData.renderMerged) part.removeFromParent();
  else part.layers.set(VEHICLE_SOURCE_LAYER);
}

function isStaticPart(object: THREE.Object3D): object is THREE.Mesh {
  if (!(object instanceof THREE.Mesh) || object instanceof THREE.InstancedMesh || Array.isArray(object.material)) return false;
  if (!OWN_TRAIN_STATIC_CLASSES.has(object.userData.partClass)) return false;
  if (!object.visible || !object.layers.isEnabled(0) || object.userData.shadowProxy) return false;
  return object.children.length === 0 && Object.keys(object.geometry.morphAttributes).length === 0;
}

export interface OwnTrainMergeResult {
  /** 描く部品の数（まとめる前と後）。触らなかった部品は数えない。 */
  before: number;
  after: number;
  merged: THREE.Mesh[];
  /** まとめた元のうち、もう描かず、誰の親でもない車体の部品。 */
  unusedSources: THREE.Mesh[];
}

/** 自列車の車体と車輪をまとめる。対向列車を複製したあと、影の layer と車内の印を付ける前に呼ぶ。 */
export function mergeOwnTrain(bodies: readonly THREE.Object3D[], wheels: readonly THREE.Mesh[]): OwnTrainMergeResult {
  const result: OwnTrainMergeResult = { before: 0, after: 0, merged: [], unusedSources: [] };
  const materialKeys = new Map<THREE.Material, string>();
  const keyOf = (material: THREE.Material) => {
    const known = materialKeys.get(material) ?? materialContentKey(material);
    materialKeys.set(material, known);
    return known;
  };
  const replace = (parts: THREE.Mesh[], matrices: THREE.Matrix4[], parent: THREE.Object3D, name: string) => {
    result.before += parts.length;
    const mesh = parts.length > 1 ? mergedMesh(parts, matrices, name) : null;
    if (!mesh) {
      result.after += parts.length;
      return;
    }
    parts.forEach((part) => retire(part, name));
    if ((mesh.material as THREE.MeshPhysicalMaterial).transmission > 0) mesh.userData.glassPanes = parts;
    // 車輪は、まとめた形の親になるので外せない。
    else if (bodies.includes(parent)) result.unusedSources.push(...parts);
    parent.add(mesh);
    result.merged.push(mesh);
    result.after += 1;
  };

  for (const body of bodies) {
    const buckets = new Map<string, THREE.Mesh[]>();
    for (const part of body.children) {
      if (!isStaticPart(part)) continue;
      part.updateMatrix();
      const material = part.material as THREE.Material;
      if (!part.geometry.boundingSphere) part.geometry.computeBoundingSphere();
      const side = material.transparent || (material as THREE.MeshPhysicalMaterial).transmission > 0
        ? Math.sign(Math.round(part.geometry.boundingSphere!.center.clone().applyMatrix4(part.matrix).x * 10))
        : "";
      const inShadowMap = part.userData.shadowFullDetail ? "proxy" : part.castShadow;
      const placed = shadesByOwnPosition(material) ? part.matrix.elements.map((e) => e.toFixed(6)).join(",") : "";
      const key = [keyOf(material), side, placed, inShadowMap, part.receiveShadow, part.renderOrder, part.frustumCulled, attributeKey(part.geometry)].join("|");
      buckets.set(key, [...(buckets.get(key) ?? []), part]);
    }
    let serial = 0;
    for (const parts of buckets.values()) replace(parts, parts.map((part) => part.matrix), body, `${body.name}-own-${(serial += 1)}`);
  }

  // 車軸ごと：同じ台車の、前後の位置が同じ車輪。片方の車輪の子にして、一緒に回す。
  const axles = new Map<string, THREE.Mesh[]>();
  for (const wheel of wheels) {
    wheel.updateMatrix();
    const key = `${wheel.parent?.uuid}|${wheel.position.z.toFixed(3)}`;
    axles.set(key, [...(axles.get(key) ?? []), wheel]);
  }
  let axle = 0;
  for (const pair of axles.values()) {
    axle += 1;
    const toFirst = pair[0].matrix.clone().invert();
    const onFirst = pair.map((wheel, index) => (index === 0 ? new THREE.Matrix4() : toFirst.clone().multiply(wheel.matrix)));
    const holes: THREE.Mesh[] = [];
    const holeMatrices: THREE.Matrix4[] = [];
    pair.forEach((wheel, index) => wheel.children.forEach((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      child.updateMatrix();
      holes.push(child);
      holeMatrices.push(onFirst[index].clone().multiply(child.matrix));
    }));
    replace(holes, holeMatrices, pair[0], `axle-${axle}-holes`);
    replace(pair, onFirst, pair[0], `axle-${axle}-wheels`);
  }
  return result;
}
