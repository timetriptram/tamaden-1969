// 1969年版のハチ公前の広場：噴水の池と噴き上げ、ハチ公像と台・石の床・碑・後ろの植え込み、輪の形の鉢、
// 二股の街灯、小屋（hachikoPlazaSheds1969.ts）。
//
// 位置・大きさと、値ごとの根拠・確かさは data/world/hachiko-plaza-1969.json。位置は、玉電ビルの足元の壁を
// 物差しに、東急フォトミュージアム 品番02088001168・品番02088001169・品番02088001170（1967年）と、
// ANNnewsCH の1968年1月の空撮から解いた。
// 像は hachikoStatue1969.ts。
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { receiveShadowOnly } from "../shadowReceiverOnly.ts";
import { paintVertices } from "../sharedPaint.ts";
import { block, FOOTING_M, painted, yawOf, type GroundAt, type PlazaParts, type Span } from "./hachikoPlazaParts.ts";
import { addMallEntrance, addNorthBox, addStairShelter } from "./hachikoPlazaSheds1969.ts";
import { hachikoStatueParts } from "./hachikoStatue1969.ts";
import plaza from "../../data/world/hachiko-plaza-1969.json" with { type: "json" };

// 色は、カラーで写った映画の場面（data の pond.note）を、同じ画の舗装との比で読んだ値。?look=none で合わせた。
const COLOURS = {
  brick: 0xa87150,
  brickJoint: 0xccb79c,
  brickEnd: 0x8f6046,
  tile: 0xb3a68e,
  tileJoint: 0x877b65,
  coping: 0xbab09d,
  waterCurb: 0xb8b1a2,
  soil: 0x3b352c,
  ringSeat: 0xa9a59b,
  ringBase: 0x4d4a45,
  pedestal: 0xa09480,
  pedestalPlate: 0x2f2e2b,
  floor: 0x838079,
  floorSide: 0x5f5d59,
  planterWall: 0x656361,
  steleFrame: 0xa49a86,
  stelePanel: 0x56554f,
  rail: 0x2c2d2b,
  lampPost: 0xaeafa8,
  lampHead: 0xe6e3d6,
  hedge: [0x2f3f26, 0x7da354],
  bedShrub: [0x2c3c24, 0x728f50],
} as const;

function at(geometry: THREE.BufferGeometry, x: number, y: number, z: number, yaw = 0) {
  if (yaw) geometry.rotateY(yaw);
  return geometry.translate(x, y, z);
}

/** 中心が原点の、長方形の枠。外の辺が half（東西・南北の半分）から inset だけ内側、枠の幅 wall、底 bottom・上端 top。 */
function frameRing(half: readonly [number, number], inset: number, wall: number, bottom: number, top: number) {
  const [hx, hz] = [half[0] - inset, half[1] - inset];
  const h = top - bottom;
  const y = (top + bottom) / 2;
  return [
    at(new THREE.BoxGeometry(hx * 2, h, wall), 0, y, -hz + wall / 2),
    at(new THREE.BoxGeometry(hx * 2, h, wall), 0, y, hz - wall / 2),
    at(new THREE.BoxGeometry(wall, h, (hz - wall) * 2), -hx + wall / 2, y, 0),
    at(new THREE.BoxGeometry(wall, h, (hz - wall) * 2), hx - wall / 2, y, 0),
  ];
}

/** 四角く刈り込んだ低木。面を細かく割り、場所で決まる量だけ揺らして、刈り跡の凹凸にする。 */
function clippedHedge(east: Span, south: Span, height: Span) {
  const size = [east[1] - east[0], height[1] - height[0], south[1] - south[0]];
  const [nx, ny, nz] = size.map((length) => Math.max(2, Math.round(length / 0.28)));
  const geometry = new THREE.BoxGeometry(size[0], size[1], size[2], nx, ny, nz).toNonIndexed()
    .translate((east[0] + east[1]) / 2, (height[0] + height[1]) / 2, (south[0] + south[1]) / 2);
  const { position } = geometry.attributes;
  for (let v = 0; v < position.count; v += 1) {
    const [x, y, z] = [position.getX(v), position.getY(v), position.getZ(v)];
    const wave = (a: number, b: number) => 0.035 * Math.sin(a * 9.1 + b * 5.3) * Math.cos(b * 11.7 - a * 3.1);
    position.setXYZ(v, x + wave(y, z), y + wave(x, z), z + wave(x, y + 2));
  }
  // 刈った面は平らに見えるので、面の向きは凹凸の向きを少しだけ混ぜる。
  const flat = geometry.attributes.normal.clone();
  geometry.computeVertexNormals();
  const { normal } = geometry.attributes;
  for (let v = 0; v < normal.count; v += 1) {
    const n = new THREE.Vector3().fromBufferAttribute(flat, v).lerp(new THREE.Vector3().fromBufferAttribute(normal, v), 0.4).normalize();
    normal.setXYZ(v, n.x, n.y, n.z);
  }
  return geometry;
}

/** 番号から決まる 0〜1 の散らばった値。毎回同じ形になる。 */
const scatter = (i: number, salt = 0) => { const x = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453; return x - Math.floor(x); };

/**
 * 池の土の帯にひと続きに茂る低木。四辺をひと回りする帯の断面を、列ごとに高さを変えて並べる。
 * 柵の棒より外（笠石の側）は棒の下までに抑え、高い所は棒より内側だけに置く。局所の −z が辺の外。
 */
function bedThicket(sides: ReadonlyArray<{ along: number; place: (part: THREE.BufferGeometry) => THREE.BufferGeometry }>, root: number) {
  const { bushTopM: [low, high], bushSpacingM, bushOutsideRailTopM: outside, railInsetM: rail, wallThicknessM: from, waterCurbFromFaceM: to } = plaza.pond;
  const counts = sides.map(({ along }) => Math.round((along * 2) / 0.15));
  const total = counts.reduce((sum, count) => sum + count, 0);
  // 茂みの高い所・低い所。bushSpacingM おきに散らした高さを、なめらかにつなぐ。四辺を回って元へ戻る。
  const knots = Math.round((total * 0.15) / bushSpacingM);
  const swell = (k: number, salt: number) => {
    const at = (k / total) * knots;
    const [knot, t] = [Math.floor(at), at - Math.floor(at)];
    return THREE.MathUtils.lerp(scatter(knot, salt), scatter((knot + 1) % knots, salt), t * t * (3 - 2 * t));
  };
  // 1列の断面：壁の面からの奥行きと高さ。列の番号は四辺を通して数え、角で隣の辺と同じ形になる。
  const section = (column: number) => {
    const k = column % total;
    const clump = swell(k, 5);
    const jag = (salt: number, size: number) => (scatter(k, salt) - 0.5) * size;
    const crest = low + (high - low) * (0.15 + 0.85 * clump);
    return [
      [from + 0.012, root],
      [from + 0.03, root + (outside - root) * 0.55 + jag(1, 0.05)],
      [rail - 0.05, outside - 0.03 - scatter(k, 2) * 0.05],
      [rail + 0.04, outside - scatter(k, 3) * 0.04],
      [rail + 0.16, crest - 0.03 + jag(4, 0.06)],
      [(rail + to) / 2 + 0.1, crest + jag(5, 0.06)],
      [to - 0.05 - 0.06 * swell(k, 7), low - 0.06 + (crest - low) * 0.5 + jag(6, 0.06)],
      [to - 0.012, root],
    ];
  };
  let first = 0;
  return sides.map(({ along, place }, side) => {
    const [count, start] = [counts[side], first];
    first += count;
    const position: number[] = [];
    const index: number[] = [];
    const rows = section(0).length;
    for (let i = 0; i <= count; i += 1) {
      section(start + i).forEach(([depth, y]) => position.push(-(1 - (2 * i) / count) * (along - depth), y, depth));
      if (i === count) break;
      for (let j = 0; j < rows - 1; j += 1) {
        const [p, q] = [i * rows + j, (i + 1) * rows + j];
        index.push(p, p + 1, q + 1, p, q + 1, q);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array((position.length / 3) * 2), 2));
    geometry.setIndex(index);
    geometry.computeVertexNormals();
    return place(leafy(geometry.toNonIndexed(), side, COLOURS.bedShrub, 0.5));
  });
}

/**
 * 低木の色。側面は枝のあいだが透けて下ほど暗く、上を向く面は葉が密で明るい（film-1967 のカラーの場面）。
 * 葉の粒の絵（leafTexture）は、1枚を tile（m）の大きさで割り付ける。
 */
function leafy(geometry: THREE.BufferGeometry, seed: number, [dark, light]: readonly number[], tile: number) {
  paintVertices(geometry, new THREE.Color(0xffffff), false);
  geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox!;
  const { position, normal, color, uv } = geometry.attributes;
  const [low, high] = [new THREE.Color(dark), new THREE.Color(light)];
  for (let v = 0; v < position.count; v += 1) {
    const t = 0.4 * ((position.getY(v) - min.y) / Math.max(1e-6, max.y - min.y)) ** 1.5 + 0.6 * Math.max(0, normal.getY(v));
    const c = low.clone().lerp(high, t);
    color.setXYZ(v, c.r, c.g, c.b);
  }
  // 三角形ごとに、いちばん向いている面へ平らに写す（絵が伸びない）。
  for (let v = 0; v < position.count; v += 3) {
    const facing = [0, 0, 0];
    for (let k = 0; k < 3; k += 1) [normal.getX(v + k), normal.getY(v + k), normal.getZ(v + k)].forEach((n, i) => { facing[i] += n; });
    const [ax, ay, az] = facing.map(Math.abs);
    for (let k = v; k < v + 3; k += 1) {
      const [x, y, z] = [position.getX(k), position.getY(k), position.getZ(k)];
      const [a, b] = ay >= ax && ay >= az ? [x, z] : ax >= az ? [z, y] : [x, y];
      uv.setXY(k, a / tile + seed * 0.37, b / tile + seed * 0.61);
    }
  }
  return geometry;
}

/** 葉の粒の絵。小さな楕円の葉を、向きと明るさを散らして敷き詰める。葉と葉のあいだは暗い。 */
function leafTexture() {
  const size = 256;
  const tone = new Float32Array(size * size).fill(0.3);
  for (let i = 0; i < 2600; i += 1) {
    const [cx, cy] = [scatter(i, 1) * size, scatter(i, 2) * size];
    const angle = scatter(i, 3) * Math.PI * 2;
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    // 枝先のかたまりごとの明暗。絵の端でつながるように、1枚で割り切れる波にする。
    const [px, py] = [(cx / size) * Math.PI * 2, (cy / size) * Math.PI * 2];
    const clump = 0.5 + 0.25 * Math.sin(px * 3 + Math.sin(py * 2) * 1.5) + 0.25 * Math.sin(py * 4 + Math.sin(px) * 2);
    const light = 0.36 + 0.34 * scatter(i, 4) + 0.3 * clump;
    const reach = 6;
    for (let dy = -reach; dy <= reach; dy += 1) {
      for (let dx = -reach; dx <= reach; dx += 1) {
        const [u, w] = [(dx * cos + dy * sin) / 5.2, (dy * cos - dx * sin) / 2.4];
        if (u * u + w * w > 1) continue;
        const [x, y] = [(Math.floor(cx) + dx + size) % size, (Math.floor(cy) + dy + size) % size];
        tone[y * size + x] = light * (1 - 0.25 * Math.abs(w));
      }
    }
  }
  const data = new Uint8Array(size * size * 4);
  tone.forEach((t, i) => data.set([t * 255, t * 255, t * 255, 255], i * 4));
  return tiled(new THREE.DataTexture(data, size, size));
}

function tiled(texture: THREE.DataTexture) {
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

/**
 * 壁の積み方の絵。下の6段が池のれんが（1段 16 画素）、上の39段が北の棟の淡いタイル（1段 4 画素）。横に4個、半分ずらし。
 * れんがは横の目地だけが明るく、縦の目地は細く暗い（東急フォトミュージアム 品番02088001169）。1個ずつの濃淡は弱い。
 */
const COURSES = { width: 128, height: 256, brick: { from: 0, course: 16 }, tile: { from: 100, course: 4 } } as const;
function coursesTexture() {
  const { width, height, tile } = COURSES;
  const rgb = (srgb: number) => [srgb >> 16, (srgb >> 8) & 255, srgb & 255];
  const [brick, bed, end, pale, groove] = [COLOURS.brick, COLOURS.brickJoint, COLOURS.brickEnd, COLOURS.tile, COLOURS.tileJoint].map(rgb);
  const data = new Uint8Array(width * height * 4);
  const cw = width / 4;
  for (let y = 0; y < height; y += 1) {
    const isTile = y >= tile.from;
    const row = isTile ? y - tile.from : y;
    const course = Math.floor(row / (isTile ? tile.course : COURSES.brick.course));
    for (let x = 0; x < width; x += 1) {
      const along = (x + (course % 2) * (cw / 2)) % width;
      const tone = 0.965 + 0.07 * scatter(Math.floor(along / cw) + course * 7);
      const face = (isTile ? pale : brick).map((c) => Math.min(255, c * tone));
      const joint = isTile ? (row % tile.course < 1 || along % cw < 1 ? groove : null)
        : row % COURSES.brick.course < 3 ? bed : along % cw < 1 ? end : null;
      data.set([...(joint ?? face), 255], (y * width + x) * 4);
    }
  }
  return tiled(new THREE.DataTexture(data, width, height));
}

/** 箱の側面に、積み方の絵を寸法（m）で割り付ける。y0 は段の切れ目の高さで、そこを絵の画素の行 row0 に合わせる。 */
function layCourses(geometry: THREE.BufferGeometry, y0: number, row0: number, coursePixels: number, length: number, courseHeight: number) {
  const { position, normal, uv } = geometry.attributes;
  for (let v = 0; v < position.count; v += 1) {
    const along = Math.abs(normal.getX(v)) > 0.5 ? position.getZ(v) : position.getX(v);
    if (Math.abs(normal.getY(v)) > 0.5) { uv.setXY(v, along / (length * 4), (row0 + coursePixels / 2) / COURSES.height); continue; }
    uv.setXY(v, along / (length * 4), (row0 + ((position.getY(v) - y0) / courseHeight) * coursePixels) / COURSES.height);
  }
  return geometry;
}
/** 池のれんが。top は壁の上端。 */
const layBricks = (geometry: THREE.BufferGeometry, top: number) => layCourses(geometry, top, COURSES.brick.course * 6, COURSES.brick.course, plaza.pond.brickLengthM, plaza.pond.courseHeightM);
/** 北の棟のタイル。bottom は張り始めの高さ。 */
const layTiles = (geometry: THREE.BufferGeometry, bottom: number) => layCourses(geometry, bottom, COURSES.tile.from, COURSES.tile.course, plaza.northBox.tileLengthM, plaza.northBox.tileCourseM);

/** 輪の形の壁（外径 outer、壁の幅 wall、高さ h）。底は y 0。 */
function roundRing(outer: number, wall: number, h: number) {
  const shape = new THREE.Shape().absarc(0, 0, outer / 2, 0, Math.PI * 2, false);
  shape.holes.push(new THREE.Path().absarc(0, 0, outer / 2 - wall, 0, Math.PI * 2, true));
  return new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false, curveSegments: 20 }).rotateX(-Math.PI / 2);
}

function merged(name: string, parts: THREE.BufferGeometry[], material: THREE.Material, shadow = true) {
  // 箱・押し出し・管を混ぜるので、index をそろえてからまとめる。
  const geometry = mergeGeometries(parts.map((part) => (part.index ? part.toNonIndexed() : part)))!;
  for (const part of parts) part.dispose();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  if (!shadow) receiveShadowOnly(mesh);
  return mesh;
}

/** `groundAt` は広場の舗装の面の高さ（無い所は置かない）。 */
export function buildHachikoPlaza1969(groundAt: GroundAt): THREE.Group | null {
  const pondY = groundAt(plaza.pond.x, plaza.pond.z);
  if (pondY === null) return null;
  const group = new THREE.Group();
  group.name = "hachiko-plaza-1969";

  const spray: THREE.BufferGeometry[] = [];
  const brick: THREE.BufferGeometry[] = [];
  const leaves: THREE.BufferGeometry[] = [];
  const parts: PlazaParts = { matte: [], sheen: [], darkGlass: [], clearGlass: [] };
  const { matte, sheen } = parts;

  // 噴水の池。外から順に、れんが積みの壁と笠石、低木を植えた土の帯、水ぎわの縁石、水面。帯の中に低い柵。
  const { pond, fountain } = plaza;
  const placePond = (part: THREE.BufferGeometry) => part.rotateY(yawOf(pond.headingDeg)).translate(pond.x, pondY, pond.z);
  const pondHalf = [pond.sizeM[0] / 2, pond.sizeM[1] / 2] as const;
  const wallTop = pond.wallHeightM - pond.copingHeightM;
  for (const part of frameRing(pondHalf, 0, pond.wallThicknessM, -FOOTING_M, wallTop)) brick.push(placePond(layBricks(part, wallTop)));
  for (const part of frameRing(pondHalf, -pond.copingOverhangM, pond.copingWidthM, wallTop, pond.wallHeightM)) matte.push(placePond(painted(part, COLOURS.coping)));
  const bedWidth = pond.waterCurbFromFaceM - pond.wallThicknessM;
  for (const part of frameRing(pondHalf, pond.wallThicknessM, bedWidth, 0, pond.wallHeightM - 0.05)) matte.push(placePond(painted(part, COLOURS.soil)));
  for (const part of frameRing(pondHalf, pond.waterCurbFromFaceM, pond.waterCurbWidthM, 0, pond.wallHeightM)) matte.push(placePond(painted(part, COLOURS.waterCurb)));
  const waterInset = pond.waterCurbFromFaceM + pond.waterCurbWidthM;
  const waterY = pondY + pond.wallHeightM - pond.waterBelowRimM;
  const water = new THREE.Mesh(
    placePond(new THREE.PlaneGeometry((pondHalf[0] - waterInset) * 2, (pondHalf[1] - waterInset) * 2).rotateX(-Math.PI / 2).translate(0, waterY - pondY, 0)),
    new THREE.MeshStandardMaterial({ color: 0x2f4a4c, roughness: 0.2, metalness: 0, envMapIntensity: 0.4 }),
  );
  water.name = "hachiko-plaza-pond-water";
  receiveShadowOnly(water);
  group.add(water);
  // 四辺を、北・東・南・西の順にひと回りする。inset は壁の外の面から。
  const pondSides = (inset: number) => [0, 1, 2, 3].map((side) => {
    const [across, along] = side % 2 ? [pondHalf[0] - inset, pondHalf[1] - inset] : [pondHalf[1] - inset, pondHalf[0] - inset];
    return { along, place: (part: THREE.BufferGeometry) => placePond(part.translate(0, 0, -across).rotateY((-side * Math.PI) / 2)) };
  });
  leaves.push(...bedThicket(pondSides(0), pond.wallHeightM - 0.06));
  for (const { along, place } of pondSides(pond.railInsetM)) {
    const barY = pond.railTopM - pond.railBarHeightM / 2;
    sheen.push(place(painted(new THREE.BoxGeometry(along * 2 + 0.03, pond.railBarHeightM, 0.03).translate(0, barY, 0), COLOURS.rail)));
    const posts = Math.round((along * 2) / pond.railPostSpacingM);
    for (let i = 0; i < posts; i += 1) {
      const root = pond.wallHeightM - 0.05;
      sheen.push(place(painted(new THREE.BoxGeometry(0.03, barY - root, 0.03).translate(-along + (i / posts) * along * 2, (barY + root) / 2, 0), COLOURS.rail)));
    }
  }

  // 噴き上げ：中央は太く白い水しぶきの柱で、上でほどけて、下へ行くほど広がって落ちる（東急フォトミュージアム 品番02088001168・
  // 品番02088001186・品番02088001187）。
  // まわりに、輪に並ぶ弧。柱は、縁の乱れた半透明の錐を3枚重ねて、芯ほど白くする。
  const h = fountain.centreJetHeightM;
  const r = fountain.columnRadiusM;
  for (const [scale, top] of [[0.5, 1], [0.85, 0.95], [1.25, 0.88]]) {
    const cone = new THREE.LatheGeometry([[1.7, 0], [1.45, 0.2], [1.15, 0.45], [0.85, 0.7], [0.52, 0.9], [0.3, 0.97], [0.02, 1]].map(([k, y]) => new THREE.Vector2(r * k * scale, h * top * y)), 20);
    const position = cone.attributes.position;
    for (let v = 0; v < position.count; v += 1) {
      const [x, y, z] = [position.getX(v), position.getY(v), position.getZ(v)];
      // 水面に着く所は乱さない（縁の角が、水面に多角形で見える）。
      const ruffle = 1 + 0.16 * Math.min(1, y / (h * 0.3)) * Math.sin(Math.round(Math.atan2(z, x) * (7 / Math.PI)) * 2.4 + y * 3.1 + scale * 5);
      position.setXYZ(v, x * ruffle, y, z * ruffle);
    }
    cone.computeVertexNormals();
    spray.push(cone.translate(pond.x, waterY, pond.z));
  }
  // 柱の足元の、白く泡立つ水面。
  const foam = new THREE.CircleGeometry(r * 2.4, 24).rotateX(-Math.PI / 2);
  const rim = foam.attributes.position;
  for (let v = 1; v < rim.count; v += 1) {
    const spread = 0.8 + 0.3 * scatter((v - 1) % 24, 9);
    rim.setXYZ(v, rim.getX(v) * spread, 0, rim.getZ(v) * spread);
  }
  spray.push(foam.translate(pond.x, waterY + 0.012, pond.z));
  // 弧：滑らかな曲線で、根元が太く先が細い（4つに分けて細くしていく）。
  const arcRadii = [0.028, 0.022, 0.016, 0.01];
  for (let i = 0; i < fountain.ringJets; i += 1) {
    const angle = (i / fountain.ringJets) * Math.PI * 2;
    const dir = new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle));
    const from = dir.clone().multiplyScalar(fountain.ringRadiusM);
    const to = dir.clone().multiplyScalar(r * 1.2);
    const apex = dir.clone().multiplyScalar((fountain.ringRadiusM + r * 1.2) / 2).setY(fountain.ringApexM * 2);
    const arc = new THREE.QuadraticBezierCurve3(from, apex, to);
    const points = arc.getPoints(16);
    arcRadii.forEach((radius, piece) => {
      const part = new THREE.CatmullRomCurve3(points.slice(piece * 4, piece * 4 + 5));
      spray.push(new THREE.TubeGeometry(part, 4, radius, 5, false).translate(pond.x, waterY, pond.z));
    });
  }

  // ハチ公像の台と、そのまわり。局所の原点は台の中心の足元（舗装の面）、+x が東、+z が南。像は載せない。
  const { pedestal, statueFloor, stele, planterWall } = plaza;
  const courtY = groundAt(pedestal.x, pedestal.z) ?? pondY;
  const placeCourt = (part: THREE.BufferGeometry) => part.rotateY(yawOf(pedestal.facingDeg)).translate(pedestal.x, courtY, pedestal.z);
  const court = (list: THREE.BufferGeometry[], part: THREE.BufferGeometry, hex: number) => list.push(placeCourt(painted(part, hex)));
  // 一段高い石の床。ふちの明るい縁石は、北・東・西の3辺（南は後ろの壁に突き当たる）。
  const [floorEast, floorSouth, floorTop, kerb] = [statueFloor.eastM, statueFloor.southM, statueFloor.heightM, statueFloor.kerbWidthM];
  court(matte, block(floorEast, floorSouth, [-FOOTING_M, floorTop - 0.04]), COLOURS.floorSide);
  court(sheen, block([floorEast[0] + kerb, floorEast[1] - kerb], [floorSouth[0] + kerb, floorSouth[1]], [floorTop - 0.04, floorTop]), COLOURS.floor);
  court(matte, block(floorEast, [floorSouth[0], floorSouth[0] + kerb], [floorTop - 0.04, floorTop]), COLOURS.coping);
  for (const x of [floorEast[0], floorEast[1] - kerb]) court(matte, block([x, x + kerb], [floorSouth[0] + kerb, floorSouth[1]], [floorTop - 0.04, floorTop]), COLOURS.coping);
  // 台は1つの直方体。正面（北）に縦長の板。
  const [halfWidth, halfDepth] = [pedestal.sizeM[0] / 2, pedestal.sizeM[1] / 2];
  const pedestalTop = floorTop + pedestal.heightM;
  court(matte, block([-halfWidth, halfWidth], [-halfDepth, halfDepth], [floorTop, pedestalTop]), COLOURS.pedestal);
  // 像は、台の板と同じ材質へまとめる（描く回数を増やさない）。
  for (const part of hachikoStatueParts()) sheen.push(placeCourt(part.translate(0, pedestalTop, 0)));
  const { plate } = pedestal;
  court(sheen, block([-plate.widthM / 2, plate.widthM / 2], [-halfDepth - 0.012, -halfDepth], [pedestalTop - plate.belowTopM - plate.heightM, pedestalTop - plate.belowTopM]), COLOURS.pedestalPlate);
  // 碑：植え込みの壁と同じ暗い石から前へ出た棚（上の縁は明るい笠石）の上で、後ろ（南）へ寝た横長の板。
  // 明るい枠の中が、くぼんだ暗い面。字は入れない。
  const [steleWest, steleEast] = stele.eastM;
  const { ledge } = stele;
  const ledgeUnder = stele.bottomM - planterWall.copingHeightM;
  court(matte, block([ledge.eastM[0] + 0.03, ledge.eastM[1] - 0.03], [stele.faceSouthM - ledge.outM + 0.03, floorSouth[1]], [floorTop, ledgeUnder]), COLOURS.planterWall);
  court(matte, block(ledge.eastM, [stele.faceSouthM - ledge.outM, floorSouth[1]], [ledgeUnder, stele.bottomM]), COLOURS.coping);
  const lean = THREE.MathUtils.degToRad(stele.leanDeg);
  const steleLength = (stele.topM - stele.bottomM) / Math.cos(lean);
  // 立てた板として組んでから、前の面の下端を軸に寝かせる。
  const leaned = (part: THREE.BufferGeometry) => part.rotateX(lean).translate(0, stele.bottomM, stele.faceSouthM);
  const { frame } = stele;
  court(matte, leaned(block([steleWest, steleEast], [0.02, stele.thicknessM], [0, steleLength])), COLOURS.steleFrame);
  court(matte, leaned(block([steleWest, steleEast], [0, 0.02], [0, frame.bottomM])), COLOURS.steleFrame);
  court(matte, leaned(block([steleWest, steleEast], [0, 0.02], [steleLength - frame.topM, steleLength])), COLOURS.steleFrame);
  for (const x of [steleWest, steleEast - frame.sideM]) court(matte, leaned(block([x, x + frame.sideM], [0, 0.02], [frame.bottomM, steleLength - frame.topM])), COLOURS.steleFrame);
  court(matte, leaned(block([steleWest + frame.sideM, steleEast - frame.sideM], [0.015, 0.02], [frame.bottomM, steleLength - frame.topM])), COLOURS.stelePanel);
  // コの字の低い石の壁。前へ出た東西の箱と、床の後ろの奥まった壁で、ひと続きの植え込みを囲む。
  const wall = planterWall;
  const t = wall.thicknessM;
  const coping = wall.heightM - wall.copingHeightM;
  const [west, east] = [wall.westBoxEastM, wall.eastBoxEastM];
  const runs: [Span, Span][] = [
    [west, [wall.frontSouthM, wall.frontSouthM + t]],
    [east, [wall.frontSouthM, wall.frontSouthM + t]],
    [[west[1] - t, west[1]], [wall.frontSouthM + t, wall.recessSouthM + t]],
    [[east[0], east[0] + t], [wall.frontSouthM + t, wall.recessSouthM + t]],
    [[west[1], east[0]], [wall.recessSouthM, wall.recessSouthM + t]],
    [[west[0], west[0] + t], [wall.frontSouthM + t, wall.rearSouthM - t]],
    [[east[1] - t, east[1]], [wall.frontSouthM + t, wall.rearSouthM - t]],
    [[west[0], east[1]], [wall.rearSouthM - t, wall.rearSouthM]],
  ];
  for (const [x, z] of runs) {
    court(matte, block(x, z, [-FOOTING_M, coping]), COLOURS.planterWall);
    court(matte, block(x, z, [coping, wall.heightM]), COLOURS.coping);
  }
  const inset = t * 0.6;
  const hedgeHeight = [wall.heightM - 0.08, wall.hedgeTopM];
  // 奥の箱は、東西の箱へ差し込み、面が重なってちらつかないよう上と後ろを 1.5 cm 下げる。
  const hedges: [Span, Span, Span][] = [
    [[west[0] + inset, west[1] - inset], [wall.frontSouthM + inset, wall.rearSouthM - inset], hedgeHeight],
    [[east[0] + inset, east[1] - inset], [wall.frontSouthM + inset, wall.rearSouthM - inset], hedgeHeight],
    [[west[1] - inset - 0.15, east[0] + inset + 0.15], [wall.recessSouthM + t + 0.05, wall.rearSouthM - inset - 0.015], [hedgeHeight[0], hedgeHeight[1] - 0.015]],
  ];
  for (const [x, z, y] of hedges) leaves.push(placeCourt(leafy(clippedHedge(x, z, y), 0, COLOURS.hedge, 1.1)));

  // 輪の形の鉢：明るい薄い座面が、奥へ引っ込んだ暗い台から張り出す。中は土。
  const rings = plaza.ringPlanters;
  for (const [x, z] of rings.centres) {
    const y = groundAt(x, z) ?? pondY;
    const underSeat = rings.heightM - rings.seatThicknessM;
    matte.push(painted(roundRing(rings.outerDiameterM, rings.wallWidthM, rings.seatThicknessM).translate(x, y + underSeat, z), COLOURS.ringSeat));
    matte.push(painted(roundRing(rings.outerDiameterM - rings.baseInsetM * 2, rings.wallWidthM - rings.baseInsetM, underSeat + FOOTING_M).translate(x, y - FOOTING_M, z), COLOURS.ringBase));
    matte.push(painted(new THREE.CircleGeometry(rings.outerDiameterM / 2 - rings.wallWidthM, 20).rotateX(-Math.PI / 2).translate(x, y + rings.heightM - 0.08, z), COLOURS.soil));
  }

  addMallEntrance(parts, groundAt);
  addNorthBox(parts, groundAt, (part, bottom) => { brick.push(part); return layTiles(part, bottom); });
  addStairShelter(parts, groundAt);

  // 二股の街灯：柱は腕の分かれ目で終わり、2本の腕がまっすぐ斜め上へ開いて、先に灯具（Y の字）。
  const { lamps } = plaza;
  const fork = lamps.poleHeightM - lamps.armRiseM;
  for (const post of lamps.posts) {
    const y = groundAt(post.x, post.z) ?? pondY;
    const armYaw = yawOf(post.armAxisDeg);
    const bars: THREE.BufferGeometry[] = [new THREE.CylinderGeometry(0.06, 0.11, fork, 10).translate(0, fork / 2, 0)];
    const heads: THREE.BufferGeometry[] = [];
    for (const side of [-1, 1]) {
      // 腕は局所の z（方位 0 で南北）に沿う。
      const arm = new THREE.LineCurve3(new THREE.Vector3(0, fork - 0.05, 0), new THREE.Vector3(0, lamps.poleHeightM, side * lamps.armReachM));
      bars.push(new THREE.TubeGeometry(arm, 1, 0.04, 6, false));
      heads.push(new THREE.BoxGeometry(0.24, 0.14, 0.62).translate(0, lamps.poleHeightM + 0.02, side * (lamps.armReachM + 0.2)));
    }
    for (const part of bars) sheen.push(painted(part.rotateY(armYaw).translate(post.x, y, post.z), COLOURS.lampPost));
    for (const head of heads) sheen.push(painted(head.rotateY(armYaw).translate(post.x, y, post.z), COLOURS.lampHead));
  }

  group.add(merged("hachiko-plaza-brick", brick, new THREE.MeshStandardMaterial({ map: coursesTexture(), roughness: 0.9 })));
  group.add(merged("hachiko-plaza-matte", matte, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92 })));
  group.add(merged("hachiko-plaza-sheen", sheen, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.2 })));
  // 奥の暗いガラス。空と地面の映り込みを弱める（そのままでは不透明な灰色の板に見える）。
  group.add(merged("hachiko-plaza-dark-glass", parts.darkGlass, new THREE.MeshPhysicalMaterial({ color: 0x0b0d0c, roughness: 0.25, metalness: 0, specularIntensity: 0.2 })));
  group.add(merged("hachiko-plaza-clear-glass", parts.clearGlass, new THREE.MeshStandardMaterial({ color: 0x46524f, roughness: 0.12, metalness: 0, envMapIntensity: 0.6, transparent: true, opacity: 0.3, depthWrite: false }), false));
  // 葉には光沢を持たせない。標準の材質だと、日の当たる面を斜めから見たときに、反射が白い四角に見えた。
  group.add(merged("hachiko-plaza-shrub", leaves, new THREE.MeshPhysicalMaterial({ map: leafTexture(), vertexColors: true, roughness: 0.95, specularIntensity: 0 })));
  group.add(merged("hachiko-plaza-fountain-spray", spray, new THREE.MeshStandardMaterial({ color: 0xf2f5f5, roughness: 0.6, transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide }), false));
  group.userData = { partClass: "plaza-furniture", source: plaza.id, basis: "aerial-video-and-ground-photo" };
  return group;
}
