// 色だけが違う材質を1つにまとめ、色は頂点に持たせる。
//
// 1969年の沿道の棟は、壁・屋根・看板の色ごとに材質を1つずつ持つ。場面に816個あったが、色を除いた中身は76通り
// だった（2026-12-27）。材質が違うと、形をまとめられず、描く用意（uniform の置き場・bind group）も1つずつ要る。
// 色を頂点へ移せば、1つの材質で塗れる。明るさの計算は同じ（材質の色 × 頂点の色）なので、見え方は変わらない。
//
// シェーダの差し込み（nodeMaterialHooks.ts）は、まとめたあとの材質に掛ける。差し込んだ材質を写すと、使い回しの鍵が
// 写らず、別の材質のシェーダで描かれて棟が消える（試したときに起きた）。だから `prepare` で受け取って、ここで掛ける。
import * as THREE from "three";

export interface Paint {
  /** まとめた形を描く材質。 */
  material: THREE.Material;
  /** 頂点に塗る色。無ければ、頂点には触らない。 */
  colour: THREE.Color | null;
  /** まとめずに残る部品の材質。色は材質が持つ。 */
  own: () => THREE.Material;
}
export type PaintOf = (material: THREE.Material) => Paint;

/** 材質の持ち物のうち、見え方に関わらない物と、頂点へ移す物。 */
const NOT_LOOK = new Set(["uuid", "name", "version", "userData", "color", "vertexColors"]);
const LOOK_KEYS = Object.keys(new THREE.MeshStandardMaterial()).filter((key) => !NOT_LOOK.has(key));

const written = (value: unknown): unknown => {
  if (value instanceof THREE.Texture) return value.uuid;
  if (value instanceof THREE.Color) return value.toArray();
  return value;
};

/** 色のほかの見え方が同じなら、同じ文字。まとめられない材質は null。 */
function lookOf(material: THREE.Material): string | null {
  if (material.type !== "MeshStandardMaterial" || material.transparent || Object.keys(material.userData).length > 0) return null;
  return JSON.stringify(LOOK_KEYS.map((key) => written((material as unknown as Record<string, unknown>)[key])));
}

/** 差し込みを持つ材質か（three が元から持たないノードの持ち物がある）。 */
const isHooked = (material: THREE.Material) => Object.entries(material).some(([key, value]) => key.endsWith("Node") && value)
  || Object.hasOwn(material, "customProgramCacheKey");

/**
 * 材質を、まとめた材質と色に読み替える。`prepare` は、写した材質に差し込みを掛ける所。無ければ、差し込みを持つ材質は
 * そのまま使う（写すと差し込みが落ちる）。
 */
export function createPaints(prepare?: (copy: THREE.Material) => THREE.Material): PaintOf {
  const shared = new Map<string, THREE.Material>();
  const paints = new Map<THREE.Material, Paint>();
  const paint = (material: THREE.Material): Paint => {
    const look = !prepare && isHooked(material) ? null : lookOf(material);
    let kept: THREE.Material | null = null;
    const own = () => (kept ??= prepare ? prepare(material.clone()) : material);
    if (look === null) return { material: own(), colour: null, own };
    let one = shared.get(look);
    if (!one) {
      const copy = material.clone() as THREE.MeshStandardMaterial;
      copy.name = "";
      copy.color.set(0xffffff);
      copy.vertexColors = true;
      shared.set(look, one = prepare ? prepare(copy) : copy);
    }
    return { material: one, colour: (material as THREE.MeshStandardMaterial).color, own };
  };
  return (material) => {
    let found = paints.get(material);
    if (!found) paints.set(material, found = paint(material));
    return found;
  };
}

/** 形の頂点に `colour` を塗る。もとの材質が頂点の色を使っていたら（`keeps`）、掛け合わせる。 */
export function paintVertices(geometry: THREE.BufferGeometry, colour: THREE.Color, keeps: boolean) {
  const own = keeps ? geometry.getAttribute("color") : undefined;
  const { count } = geometry.getAttribute("position");
  const array = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) {
    array[i * 3] = colour.r * (own ? own.getX(i) : 1);
    array[i * 3 + 1] = colour.g * (own ? own.getY(i) : 1);
    array[i * 3 + 2] = colour.b * (own ? own.getZ(i) : 1);
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(array, 3));
}
