import * as THREE from "three";

/*
 * デハ200の排障器（前頭部の裾の下）。
 *
 * 形式図（REF-VEH-MASTER-001）の正面図・側面図を600 dpiで走査し、1969年のSassy 0070
 * （206号を真正面から）と保存車のカラー写真で確かめた（2026-10-20、作者指摘で作り直し）。
 *   - 上下2本の平鋼の帯と、それをつなぐ縦の支柱3本だけの枠で、中は空洞。写真の「長円の穴」
 *     は支柱と支柱の間の空洞で、支柱の上下が丸く広がるので長円に見える。両端の尖りの近くも空洞。
 *   - 帯はレール幅（1,372 mm、±0.686 m）いっぱいまで水平にまっすぐで、その外の約0.26 mで
 *     曲がって細くなる。上下の帯の内縁は先端の手前（車端から0.535 m）で合わさって高さ約0.1 m
 *     の一体の棒になり、その端は側面では丸く、正面では高さ約0.11 mの縦の縁に見える
 *     （両図の先端の形は同じものの見え方で、矛盾しない）。
 *   - 帯は高さ約0.05 m・奥行き約0.048 mの角棒（側面図の端面）。
 *   - 支柱：左右は中心から±0.548 m（ボス付き、くびれ0.085 m・端0.118 m）、中央はくびれ
 *     0.11 m・端0.195 m。
 *   - 側面図の「く」の字：まっすぐな区間の前の縁は車端（D-VEH-END）から0.33 m後ろ、曲がった
 *     端の先端はそのさらに0.23 m後ろ。曲がり方（平面）は図に無く、側面図の弧から推定。
 * 色は保存車（写真）と1969年の写真の濃淡から車体の緑。
 *
 * 座標は車端の下の中心が原点で、x は横、y はレール面からの高さ、z は車端から
 * 後ろへの距離（station）。呼び出し側が車体の向きへ回して置く。
 */

export const LIFEGUARD = Object.freeze({
  /** 先端の横位置。 */
  halfWidth: 0.944,
  /** まっすぐな区間の半分（レール幅の半分）。 */
  straightHalfWidth: 0.686,
  // 高さは側面図（上の帯0.286〜0.334 m・下の帯0.089〜0.138 m）。正面図の下の帯の線は
  // 約25 mm低く読めるが、形式図は1/100で線の太さが実寸8〜21 mmあり、差は線1〜3本分
  // （紙の上で0.25 mm）で図の精度の内。合流部の形が見える側面図にそろえた（2026-10-20）。
  centerY: 0.212,
  /** 帯の外縁の半分の高さ（まっすぐな区間）。 */
  halfHeight: 0.1225,
  /** 帯の内縁の半分の高さ（まっすぐな区間）。 */
  innerHalfHeight: 0.0741,
  /** 帯の内縁が合わさる、曲がった端の上の位置（側面図で station 約0.535）。その先は一体の帯。 */
  innerMergeFraction: 0.93,
  frontStation: 0.33,
  // 帯の前面の後退。帯の奥行き（0.048 m）を含めた側面の輪郭の先端は車端から0.597 m（側面図）。
  apexDepth: 0.228,
  bracketX: 0.548,
  /** 支柱の奥行き（側面図の二重線）。 */
  strutDepth: 0.053,
});

/**
 * 取付の腕（側面図の平行四辺形、600 dpiを4倍で読んだ（station, 高さ））。左右の支柱の後ろ、
 * 排障器の軸の高さから約23°で後ろ上へ上がる角棒で、手前の曲がった帯に隠れて station 0.52
 * から見え、斜めに切れた端（0.64〜0.72）が前頭部の裾へ入る。正面図では帯の上に幅約58 mmの
 * 上端だけが出る。
 */
export const LIFEGUARD_ARM = Object.freeze({
  outline: [[0.383, 0.155], [0.719, 0.311], [0.64, 0.348], [0.383, 0.245]] as ReadonlyArray<readonly [number, number]>,
  width: 0.058,
});

/** 帯の奥行き（側面図の帯の端面、約48 mm）。 */
export const LIFEGUARD_BAND_DEPTH = 0.048;
const BAND_THICKNESS = LIFEGUARD_BAND_DEPTH;

/** まっすぐな区間の外での、曲がった端の上の位置（0〜1）。まっすぐな区間では0。 */
function endFraction(x: number) {
  const ax = Math.abs(x);
  if (ax <= LIFEGUARD.straightHalfWidth) return 0;
  return Math.min(1, (ax - LIFEGUARD.straightHalfWidth) / (LIFEGUARD.halfWidth - LIFEGUARD.straightHalfWidth));
}

/**
 * 帯の外縁の半分の高さ。端では側面図の外の弧に沿って下がり、先端で丸く尖る。
 * 側面図を station ごとに走査した値（t 0.42・0.60・0.77・0.91・0.99 で 0.95・0.85・0.69・
 * 0.43・0.22 倍）に合う式。
 */
function outerHalfHeight(x: number) {
  const t = endFraction(x);
  return LIFEGUARD.halfHeight * Math.sqrt(Math.max(0, 1 - t ** 2.4));
}

/** 帯の内縁の半分の高さ。側面図の内の弧に沿って下がり、先端の手前（innerMergeFraction）で0。 */
function innerHalfHeight(x: number) {
  const t = endFraction(x) / LIFEGUARD.innerMergeFraction;
  return t >= 1 ? 0 : LIFEGUARD.innerHalfHeight * (1 - t ** 3.5);
}

/**
 * 平面の前の縁の station。まっすぐな区間は一定で、端は t^1.5 で後ろへ下がる（まっすぐな
 * 区間と接線が続き、側面では外へふくらむ弧になる）。
 */
function stationAt(x: number) {
  return LIFEGUARD.frontStation + LIFEGUARD.apexDepth * endFraction(x) ** 1.5;
}

/** 平面の、帯の厚みの向き（後ろ・内向きの単位ベクトル (dx, ds)）。 */
function bandNormal(x: number) {
  const h = 0.001;
  const slope = (stationAt(x + h) - stationAt(x - h)) / (2 * h);
  const length = Math.hypot(slope, 1);
  return [-slope / length, 1 / length];
}

/** 縦の支柱の正面形（くびれた板）。中心 xc、くびれの幅 waist、上下の端の幅 end。 */
function strutShape(xc: number, waist: number, end: number) {
  const top = LIFEGUARD.centerY + LIFEGUARD.innerHalfHeight + 0.01;
  const bottom = LIFEGUARD.centerY - LIFEGUARD.innerHalfHeight - 0.01;
  const half = (y: number) => {
    const r = Math.min(1, Math.abs(y - LIFEGUARD.centerY) / LIFEGUARD.innerHalfHeight);
    return waist / 2 + ((end - waist) / 2) * r ** 3;
  };
  const steps = 16;
  const shape = new THREE.Shape();
  for (let i = 0; i <= steps; i += 1) {
    const y = bottom + ((top - bottom) * i) / steps;
    if (i === 0) shape.moveTo(xc + half(y), y);
    else shape.lineTo(xc + half(y), y);
  }
  for (let i = steps; i >= 0; i -= 1) {
    const y = bottom + ((top - bottom) * i) / steps;
    shape.lineTo(xc - half(y), y);
  }
  shape.closePath();
  return shape;
}

/** 上下の帯と縦の支柱と取付の金具を作る。中は空洞。 */
export function createLifeguardGeometries() {
  const segments = 96;
  const bands: number[] = [];
  const quad = (a: number[], b: number[], c: number[], d: number[]) => bands.push(...a, ...b, ...c, ...a, ...c, ...d);
  const at = (x: number, y: number, depth: number) => {
    const [nx, ns] = bandNormal(x);
    return [x + nx * depth, y, stationAt(x) + ns * depth];
  };
  for (let i = 0; i < segments; i += 1) {
    const x0 = -LIFEGUARD.halfWidth + (2 * LIFEGUARD.halfWidth * i) / segments;
    const x1 = -LIFEGUARD.halfWidth + (2 * LIFEGUARD.halfWidth * (i + 1)) / segments;
    ([1, -1] as const).forEach((side) => {
      const outer0 = LIFEGUARD.centerY + side * outerHalfHeight(x0);
      const outer1 = LIFEGUARD.centerY + side * outerHalfHeight(x1);
      const inner0 = LIFEGUARD.centerY + side * innerHalfHeight(x0);
      const inner1 = LIFEGUARD.centerY + side * innerHalfHeight(x1);
      // 前面・裏面・外縁・内縁。
      quad(at(x0, inner0, 0), at(x1, inner1, 0), at(x1, outer1, 0), at(x0, outer0, 0));
      quad(at(x0, inner0, BAND_THICKNESS), at(x1, inner1, BAND_THICKNESS), at(x1, outer1, BAND_THICKNESS), at(x0, outer0, BAND_THICKNESS));
      quad(at(x0, outer0, 0), at(x1, outer1, 0), at(x1, outer1, BAND_THICKNESS), at(x0, outer0, BAND_THICKNESS));
      quad(at(x0, inner0, 0), at(x1, inner1, 0), at(x1, inner1, BAND_THICKNESS), at(x0, inner0, BAND_THICKNESS));
    });
  }
  const bandGeometry = new THREE.BufferGeometry();
  bandGeometry.setAttribute("position", new THREE.Float32BufferAttribute(bands, 3));
  bandGeometry.computeVertexNormals();

  // 縦の支柱3本（まっすぐな区間の中なので、帯と同じ前の縁の面に置く）。
  const strutGeometries = [
    strutShape(-LIFEGUARD.bracketX, 0.085, 0.118),
    strutShape(0, 0.11, 0.195),
    strutShape(LIFEGUARD.bracketX, 0.085, 0.118),
  ].map((shape) => {
    const geometry = new THREE.ExtrudeGeometry(shape, { depth: LIFEGUARD.strutDepth, bevelEnabled: false, curveSegments: 4 });
    geometry.translate(0, 0, LIFEGUARD.frontStation);
    return geometry.toNonIndexed();
  });

  // 取付：左右の支柱の後ろから前頭部の裾へ上がる腕（LIFEGUARD_ARM）と、ボス。
  const armShape = new THREE.Shape(LIFEGUARD_ARM.outline.map(([station, y]) => new THREE.Vector2(station, y)));
  const fittings = ([-1, 1] as const).flatMap((side) => {
    const x = side * LIFEGUARD.bracketX;
    // 形の (station, 高さ) を (z, y) へ、押し出しを横（x）へ向ける。
    const arm = new THREE.ExtrudeGeometry(armShape, { depth: LIFEGUARD_ARM.width, bevelEnabled: false });
    arm.rotateY(-Math.PI / 2);
    arm.translate(x + LIFEGUARD_ARM.width / 2, 0, 0);
    // ボスは支柱の前面から6 mmだけ出る（側面図では前の縁より前に何も描かれない）。
    const boss = new THREE.CylinderGeometry(0.028, 0.028, 0.012, 12);
    boss.rotateX(Math.PI / 2);
    boss.translate(x, LIFEGUARD.centerY, LIFEGUARD.frontStation);
    return [arm.toNonIndexed(), boss.toNonIndexed()];
  });
  return { bandGeometry, strutGeometries, fittings };
}

/** 位置だけのgeometryを1つにまとめる（少数の箱・円柱・板）。 */
function mergePositions(geometries: THREE.BufferGeometry[]) {
  const positions: number[] = [];
  geometries.forEach((geometry) => positions.push(...(geometry.getAttribute("position").array as Float32Array)));
  const merged = new THREE.BufferGeometry();
  merged.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  merged.computeVertexNormals();
  return merged;
}

/**
 * 排障器を1つのGroupに作る。facing は車体の前の向き（第1車体は −1）。tipZ は車端の
 * z（車体localではなく編成のz）。
 */
export function createLifeguard(paint: THREE.Material, facing: -1 | 1, tipZ: number) {
  const { bandGeometry, strutGeometries, fittings } = createLifeguardGeometries();
  const doubleSided = paint.clone();
  doubleSided.side = THREE.DoubleSide;
  const group = new THREE.Group();
  group.name = "lifeguard";
  const bands = new THREE.Mesh(bandGeometry, doubleSided);
  bands.name = "lifeguard-bands";
  const struts = new THREE.Mesh(mergePositions([...strutGeometries, ...fittings]), doubleSided);
  struts.name = "lifeguard-struts";
  [bands, struts].forEach((mesh) => {
    mesh.castShadow = true;
    // 両面の薄い板は自分の影で斑（shadow acne）になる。
    mesh.receiveShadow = false;
    mesh.userData.partClass = "vehicle-exterior";
    group.add(mesh);
  });
  // 第1車体（facing −1）は z が車端から後ろへ増える。第2車体は180°回す。
  group.position.z = tipZ;
  if (facing > 0) group.rotation.y = Math.PI;
  return group;
}
