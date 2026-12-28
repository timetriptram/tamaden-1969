import * as THREE from "three";
import { withRecipe } from "./frozenTree.ts";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import layout from "../reference/annotations/REF-VEH-DEHA200-INTERIOR-LAYOUT.json" with { type: "json" };
import { bodyRoofYAtX, bodySideXAt, bodySurfaceStationAt } from "./deha200Geometry.ts";
import { shellHalfWidthAt, stationSamples } from "./deha200Interior.ts";
import { bellowsCanvasGeometry } from "./deha200Gangway.ts";

/*
 * デハ200の屋根（二重屋根の上屋根・屋根肩のルーバーと連接側の端の箱・第2車体の薄型通風器）と
 * 連接部の布の幌。
 *
 * 抵抗器は第2車体の下屋根と上屋根の間に入っていて外からは見えない。外に見える
 * のは、上屋根の灰色の屋根布と、その縁の下で放熱・換気をする横向きのルーバー
 * だけである（Wikipedia、1969年のSassy 0110・0117、作者が撮った保存車の写真5）。
 * 寸法の正本は REF-VEH-DEHA200-INTERIOR-LAYOUT.json。
 * 座標は deha200Interior.ts と同じ（第1車体のlocal、z = tipZ + station）。
 */

const louvers = layout.roofLouvers;
const endBox = layout.roofEndBox;
const upperRoof = layout.upperRoof;
const vents = layout.roofVents;
const bellows = layout.bellows;

export function createLouverTexture(anisotropy: number) {
  const width = 128;
  const height = 64;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas 2D is unavailable");
  // 屋根の灰色はルーバー（スリット）の下端から始まる（2026-10-09 作者指摘、Sassy 0110・0117）。
  // ルーバーの枠・羽根は上屋根と同じ灰色で塗る。
  // canvasはsRGBの値で描くので、JSONの16進をそのまま読む（THREE.Colorはlinearになる）。
  const hex = parseInt(upperRoof.color.slice(1), 16);
  const [r, g, b] = [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
  context.fillStyle = `rgb(${r},${g},${b})`;
  context.fillRect(0, 0, width, height);
  // Sassy 0110・0117では、ルーバーは暗い開口の帯に明るい羽根の縁が横に並んで見える。
  // 枠の左右は縦の桟（車体色）。
  context.fillStyle = "#121614";
  context.fillRect(6, 3, width - 12, height - 6);
  const pitch = (height - 6) / louvers.slats;
  for (let slat = 0; slat < louvers.slats; slat += 1) {
    const top = 3 + slat * pitch;
    context.fillStyle = `rgb(${Math.min(255, r + 55)},${Math.min(255, g + 55)},${Math.min(255, b + 55)})`;
    context.fillRect(6, top, width - 12, pitch * 0.22);
    context.fillStyle = `rgb(${Math.round(r * 0.55)},${Math.round(g * 0.55)},${Math.round(b * 0.55)})`;
    context.fillRect(6, top + pitch * 0.22, width - 12, pitch * 0.14);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.ClampToEdgeWrapping;
  map.anisotropy = anisotropy;
  return withRecipe(map, "louver");
}

/**
 * stationでの外板の上面の高さ。外板は (x, y) → station の一価関数
 * （bodySurfaceStationAt）なので、額のR2000で屋根が下がる区間も含めて、
 * 与えたstationに外板が来る高さを二分法で求める。全幅区間では断面の屋根そのもの。
 */
function roofYAt(station: number, x: number) {
  const ax = Math.abs(x);
  const stationAtY = (y: number) => bodySurfaceStationAt(Math.min(1, ax / Math.max(1e-6, bodySideXAt(y))), y);
  const crownY = bodyRoofYAtX(Math.min(ax, bodySideXAt(louvers.topY)));
  if (stationAtY(crownY) <= station) return crownY;
  let low = louvers.topY - 0.3;
  let high = crownY;
  for (let iteration = 0; iteration < 30; iteration += 1) {
    const middle = (low + high) / 2;
    if (stationAtY(middle) <= station) low = middle;
    else high = middle;
  }
  return low;
}

/** 両側の屋根肩のルーバー。外板の上へ6 mm浮かせた帯で、羽根はtextureで描く。 */
function createLouverGeometry(tipZ: number) {
  const stations = stationSamples(louvers.fromStation, louvers.toStation, 0.25);
  const rows = [louvers.bottomY, (louvers.bottomY + louvers.topY) / 2, louvers.topY];
  const positions: number[] = [];
  const uvs: number[] = [];
  ([-1, 1] as const).forEach((side) => {
    const vertex = (station: number, row: number) => {
      const y = rows[row];
      // 屋根肩は傾いているので、横へずらすだけでは面からほとんど離れず外板に
      // 隠れる（z-fight）。断面の法線の向きへ浮かせる。
      const x = shellHalfWidthAt(station, y);
      const slope = (shellHalfWidthAt(station, y + 0.01) - shellHalfWidthAt(station, y - 0.01)) / 0.02;
      const length = Math.hypot(1, slope);
      const lift = 0.012;
      return { p: [side * (x + lift / length), y - (slope * lift) / length, tipZ + station], uv: [station / louvers.ribPitchM, 1 - row / (rows.length - 1)] };
    };
    for (let index = 0; index < stations.length - 1; index += 1) {
      for (let row = 0; row < rows.length - 1; row += 1) {
        const a = vertex(stations[index], row);
        const b = vertex(stations[index + 1], row);
        const c = vertex(stations[index + 1], row + 1);
        const d = vertex(stations[index], row + 1);
        // 外向き（±x）の面になるよう、側ごとに巻き方向を変える。
        (side > 0 ? [a, c, b, a, d, c] : [a, b, c, a, c, d]).forEach((v) => {
          positions.push(...v.p);
          uvs.push(...v.uv);
        });
      }
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * 上屋根の連接側の端の箱（形式図の側面図・Sassy 0117）。ルーバーの帯と同じ高さの
 * 範囲を、外板から liftM だけ浮かせた灰色の板で覆い、前後と下の縁は外板まで
 * 閉じる。前後の下の角は丸める。両面で描くので巻きは問わない。
 */
function createRoofEndBoxGeometry(tipZ: number) {
  const positions: number[] = [];
  const radius = 0.08;
  const steps = 16;
  const from = endBox.fromStation;
  const to = endBox.toStation;
  // 板の下端の高さ。前後の端では角の丸みのぶん上がる。
  const bottomAt = (station: number) => {
    const d = Math.min(station - from, to - station);
    return d >= radius ? louvers.bottomY : louvers.bottomY + radius - Math.sqrt(Math.max(0, radius * radius - (radius - d) ** 2));
  };
  const point = (side: number, station: number, y: number, lift: number) => {
    const x = shellHalfWidthAt(station, y);
    const slope = (shellHalfWidthAt(station, y + 0.01) - shellHalfWidthAt(station, y - 0.01)) / 0.02;
    const length = Math.hypot(1, slope);
    return [side * (x + lift / length), y - (slope * lift) / length, tipZ + station];
  };
  const quad = (a: number[], b: number[], c: number[], d: number[]) => positions.push(...a, ...b, ...c, ...a, ...c, ...d);
  ([-1, 1] as const).forEach((side) => {
    for (let i = 0; i < steps; i += 1) {
      const s0 = from + ((to - from) * i) / steps;
      const s1 = from + ((to - from) * (i + 1)) / steps;
      const b0 = bottomAt(s0);
      const b1 = bottomAt(s1);
      // 外面（下端から上端まで2段）と、下の縁を外板へ閉じる面。
      const m0 = (b0 + louvers.topY) / 2;
      const m1 = (b1 + louvers.topY) / 2;
      quad(point(side, s0, b0, endBox.liftM), point(side, s1, b1, endBox.liftM), point(side, s1, m1, endBox.liftM), point(side, s0, m0, endBox.liftM));
      quad(point(side, s0, m0, endBox.liftM), point(side, s1, m1, endBox.liftM), point(side, s1, louvers.topY, endBox.liftM), point(side, s0, louvers.topY, endBox.liftM));
      quad(point(side, s0, b0, 0), point(side, s1, b1, 0), point(side, s1, b1, endBox.liftM), point(side, s0, b0, endBox.liftM));
    }
    // 前後の縁。
    [from, to].forEach((station) => {
      const b = bottomAt(station);
      quad(point(side, station, b, 0), point(side, station, louvers.topY, 0), point(side, station, louvers.topY, endBox.liftM), point(side, station, b, endBox.liftM));
    });
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * 上屋根。ルーバーの上端から頂部までを覆う布張りの面で、縁はルーバーの上へ
 * 張り出す。表裏どちらから見えてもよい薄い面なので両面で描く。
 */
function createUpperRoofGeometry(tipZ: number) {
  const stations = stationSamples(upperRoof.fromStation, upperRoof.toStation, 0.2);
  const lateralSteps = 24;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  stations.forEach((station) => {
    // 額の区間では外板の肩がルーバーの上端より低い所で終わるので、縁はその高さの半幅。
    const edgeX = Math.max(0.05, shellHalfWidthAt(station, louvers.topY));
    for (let step = 0; step <= lateralSteps + 2; step += 1) {
      let x: number;
      let y: number;
      if (step === 0 || step === lateralSteps + 2) {
        // 軒先：縁の下端を外へ張り出す。
        const side = step === 0 ? -1 : 1;
        x = side * (edgeX + upperRoof.eaveM);
        y = louvers.topY + upperRoof.raiseM * 0.4;
      } else {
        const t = (step - 1) / lateralSteps;
        x = -edgeX + 2 * edgeX * t;
        y = Math.max(louvers.topY, roofYAt(station, x)) + upperRoof.raiseM;
      }
      positions.push(x, y, tipZ + station);
      uvs.push(station, x);
    }
  });
  const row = lateralSteps + 3;
  for (let index = 0; index < stations.length - 1; index += 1) {
    for (let step = 0; step < row - 1; step += 1) {
      const a = index * row + step;
      const b = a + row;
      indices.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/** 上屋根の色。額の屋根の色の範囲（deha200FrontFittings.ts）も同じ色で塗る。 */
export const UPPER_ROOF_COLOR = upperRoof.color;

export type Deha200Roof = { front: THREE.Group; rear: THREE.Group };

/** 両車体の上屋根とルーバー。第2車体は第1車体を連接中心まわりに180°回したもの。 */
export function createDeha200Roof({ tipZ, anisotropy = 1 }: { tipZ: number; anisotropy?: number }): Deha200Roof {
  const louverMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55, metalness: 0.06, map: createLouverTexture(anisotropy) });
  louverMaterial.name = "deha200-roof-louver";
  const roofMaterial = new THREE.MeshStandardMaterial({ color: UPPER_ROOF_COLOR, roughness: 0.95, metalness: 0, side: THREE.DoubleSide });
  roofMaterial.name = "deha200-upper-roof-canvas";
  const front = new THREE.Group();
  front.name = "deha200-roof-first-body";
  ([
    ["roof-louver", createLouverGeometry(tipZ), louverMaterial],
    ["upper-roof", createUpperRoofGeometry(tipZ), roofMaterial],
  ] as const).forEach(([name, geometry, material]) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    // 薄い両面の屋根布に影を落とさせると、自分の影で斑になる。車体の影は外板が落とす。
    mesh.castShadow = false;
    // 上屋根は外板の3.5 cm上にほぼ平行に載るので、外板の影を受けると縞（shadow acne）が出る。
    mesh.receiveShadow = name !== "upper-roof";
    mesh.userData.partClass = "vehicle-exterior";
    front.add(mesh);
  });
  const endBoxMesh = new THREE.Mesh(createRoofEndBoxGeometry(tipZ), roofMaterial);
  endBoxMesh.name = "roof-end-box";
  endBoxMesh.castShadow = false;
  // 上屋根と同じく外板の数cm上に平行に載るので、影を受けると縞（shadow acne）が出る。
  endBoxMesh.receiveShadow = false;
  endBoxMesh.userData.partClass = "vehicle-exterior";
  front.add(endBoxMesh);
  const rear = front.clone(true);
  rear.name = "deha200-roof-second-body";
  rear.rotation.y = Math.PI;
  front.userData.bodyAssembly = "front";
  rear.userData.bodyAssembly = "rear";
  return { front, rear };
}

/** 上屋根の上面の高さと傾き（全幅区間）。通風器を載せるのに使う。 */
export function upperRoofYAtX(x: number) {
  return bodyRoofYAtX(Math.abs(x)) + upperRoof.raiseM;
}

/**
 * 第2車体の上屋根の薄型通風器6個（3か所×左右）。1つのgeometryにまとめる。
 * 車体中心をz=0とした座標で返す。各通風器は上屋根の傾きに沿わせて置く。
 */
export function createSecondBodyRoofVents() {
  const shape = new THREE.Shape();
  const halfLength = vents.lengthM / 2;
  const radius = vents.widthM / 2;
  const straight = halfLength - radius;
  shape.moveTo(-radius, -straight);
  shape.lineTo(-radius, straight);
  shape.absarc(0, straight, radius, Math.PI, 0, true);
  shape.lineTo(radius, -straight);
  shape.absarc(0, -straight, radius, 0, Math.PI, true);
  const parts: THREE.BufferGeometry[] = [];
  vents.offsetsFromCarCenterM.forEach((offset) => {
    [-vents.lateralM, vents.lateralM].forEach((x) => {
      const geometry = new THREE.ExtrudeGeometry(shape, { depth: 0.035, bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.01, bevelSegments: 2, curveSegments: 12 });
      // shapeのxy平面を屋根の上へ寝かせる（形のyが車体のz、押し出しが上）。
      geometry.rotateX(-Math.PI / 2);
      const slope = (upperRoofYAtX(x + 0.01) - upperRoofYAtX(x - 0.01)) / 0.02;
      geometry.rotateZ(Math.atan(slope));
      geometry.translate(x, upperRoofYAtX(x) - 0.004, offset);
      parts.push(geometry.index ? geometry.toNonIndexed() : geometry);
    });
  });
  const merged = mergeGeometries(parts, false);
  if (!merged) throw new Error("deha200Exterior: 通風器をまとめられない");
  return merged;
}

/** 連接部の幌の材質。布の幌は内側からも見える（作者が撮った保存車の写真6）ので両面で描く。 */
export function createBellowsMaterials() {
  const canvas = new THREE.MeshStandardMaterial({ color: bellows.color, roughness: 0.97, metalness: 0, side: THREE.DoubleSide });
  canvas.name = "deha200-bellows-canvas";
  const frame = new THREE.MeshStandardMaterial({ color: bellows.frameColor, roughness: 0.8, metalness: 0.1 });
  frame.name = "deha200-bellows-frame";
  return { canvas, frame };
}

/**
 * 連接部の布の幌。車体断面より少し小さい輪を、長さの中ほどで内へ垂らし、周に
 * 沿って浅い縦じわを付ける。長さ方向の両端は車体端の枠に合う。
 */
export function createBellowsCanvasGeometry(depth: number) {
  // 布の形は deha200Gangway（車体の断面を法線方向に内へ寄せた線、下は裾の持ち上げで開く）。
  return bellowsCanvasGeometry(depth);
}
