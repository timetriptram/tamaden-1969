// デハ200形の車内の薄い段（戸板の帯、戸の脇の横の板、客窓の下の桟、柱）を、線を描かずに見せるための部品。
//
// 車内の塗りの面は、自分で光る色（INTERIOR_FILL_INTENSITY）で明るさのほとんどが決まり、面の向きで
// 明るさが変わらない。しかも段は 2〜13 mm で、縁の面は画面の1画素に届かない。保存車の写真
// （DSC02346・IMG_20261220_113759）で段を見せているのは、(1) 上を向いた縁が天井の光で明るいこと、
// (2) 段のすぐ下と柱の脇に落ちる、芯が濃くて裾がぼけた影、の2つ（値は REF-VEH-DEHA200-INTERIOR-LAYOUT.json
// の reliefShading）。
//
// (1) は、段の形（面取り・丸い肩）を作り、面の向きから決めた明るさを頂点の色に持たせる。車内の光は
//     車体に付いて動くので、作るときに決めてよい。材質は頂点の色を、自分で光る色にも掛ける
//     （nodeMaterialHooks.ts の applyVertexShadeNodes）。
// (2) は、段の下の面に重ねる薄い板（contact shade）。下の色に頂点の色を掛ける（乗算）ので、下が戸板でも
//     内張りの塗り分けでも同じに暗くなる。
import * as THREE from "three";


/** 面の法線の上向きの成分から、上からの光での明るさ（垂直の面で 1）。 */
export function topLightShade(normalY: number, light: { up: number; down: number }) {
  return normalY >= 0 ? 1 + light.up * normalY : 1 + light.down * normalY;
}

/** 向きをそろえた四角を集めて、頂点の色（明るさ）つきの geometry にする。 */
export class ShadedQuads {
  private positions: number[] = [];
  private shades: number[] = [];

  get empty() {
    return this.positions.length === 0;
  }

  /**
   * p0→p1→p2→p3 は輪の順。面の表が want の側を向くように並べ直す。shade は面の明るさ（数1つ）か、
   * 頂点ごとの明るさ（4つ）。
   */
  quad(points: ReadonlyArray<ReadonlyArray<number>>, want: ReadonlyArray<number>, shade: number | ReadonlyArray<number> = 1) {
    const [p0, p1, p2, p3] = points;
    const s = typeof shade === "number" ? [shade, shade, shade, shade] : shade;
    const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2];
    const vx = p2[0] - p0[0], vy = p2[1] - p0[1], vz = p2[2] - p0[2];
    const facing = (uy * vz - uz * vy) * want[0] + (uz * vx - ux * vz) * want[1] + (ux * vy - uy * vx) * want[2];
    const order = facing >= 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
    for (const k of order) {
      this.positions.push(points[k][0], points[k][1], points[k][2]);
      this.shades.push(s[k], s[k], s[k]);
    }
  }

  /** uv を付けると、uv を持つほかの geometry とまとめられる（値は使わない）。 */
  geometry(withUv = false) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(this.shades, 3));
    if (withUv) geometry.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array((this.positions.length / 3) * 2), 2));
    geometry.computeVertexNormals();
    return geometry;
  }
}

/** 頂点の色を持たない geometry に、白（明るさ 1）を持たせる。頂点の色を持つ geometry とまとめるため。 */
export function withWhiteShade(geometry: THREE.BufferGeometry) {
  const count = geometry.getAttribute("position").count;
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(new Float32Array(count * 3).fill(1), 3));
  return geometry;
}

/**
 * 段の下・脇の影の材質。下の色に頂点の色を掛ける。奥行きは書かない。光も霧も受けない
 * （掛ける相手が、もう光と霧を受けた色）。
 */
export function createContactShadeMaterial() {
  const material = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    fog: false,
    toneMapped: false,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.DstColorFactor,
    blendDst: THREE.ZeroFactor,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneFactor,
    side: THREE.FrontSide,
  });
  material.name = "deha200-interior-contact-shade";
  return material;
}

export type ShadeStops = ReadonlyArray<{ atM: number; shade: number }>;
