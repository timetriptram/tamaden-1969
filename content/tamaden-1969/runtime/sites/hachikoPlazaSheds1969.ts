// 1969年版のハチ公前の広場の小屋：渋谷地下商店街の入口（明るい平らな屋根の棟）と、その北の交番とみる棟、
// 玉電ビルの足元の、地下へ降りる階段のガラスの上屋。
//
// 位置・大きさと、値ごとの根拠・確かさは data/world/hachiko-plaza-1969.json の mallEntrance・northBox・stairShelter。
// 字の入る板は、板の形だけを置く。入口の中の階段は、向きの分かる写真が無いので作らず、ガラスの奥を暗くする。
import * as THREE from "three";
import { block, FOOTING_M, painted, yawOf, type GroundAt, type PlazaParts, type Span } from "./hachikoPlazaParts.ts";
import plaza from "../../data/world/hachiko-plaza-1969.json" with { type: "json" };

// 色は、カラーで写った映画の場面を、同じ画の舗装との比で読んだ値（data の note）。?look=none で合わせた。
const COLOURS = {
  roof: 0xb4b1aa,
  roofSeam: 0x98958f,
  fascia: 0x9db7b6,
  soffit: 0x8d8f8a,
  column: 0x74797a,
  board: 0xc9c6bb,
  boxRoof: 0x7d7a73,
  plinth: 0x45433f,
  windowFrame: 0x5b5a55,
  shelterFascia: 0xc4c2ba,
  shelterRoof: 0x8d908b,
  shelterBeam: 0x34352f,
  shelterMetal: 0x7f827f,
  shelterStep: 0xaaa79d,
  tread: 0x8c8982,
} as const;

interface Footprint { x: number; z: number; headingDeg: number; sizeM: number[] }

/** 棟の足元の高さ（4隅の舗装のいちばん高い所）と、局所（+x が東、+z が南）から街へ置く手順。 */
export function placeOnPaving({ x, z, headingDeg, sizeM }: Footprint, groundAt: GroundAt) {
  const yaw = yawOf(headingDeg);
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([e, s]) => new THREE.Vector3((e * sizeM[0]) / 2, 0, (s * sizeM[1]) / 2).applyAxisAngle(THREE.Object3D.DEFAULT_UP, yaw));
  const levels = corners.map((corner) => groundAt(x + corner.x, z + corner.z)).filter((y) => y !== null);
  if (!levels.length) return null;
  const y = Math.max(...levels);
  return {
    /** 足元の高さと、いちばん低い隅との差。壁はここまで下げる。 */
    footing: y - Math.min(...levels) + FOOTING_M,
    place: (part: THREE.BufferGeometry) => part.rotateY(yaw).translate(x, y, z),
  };
}

/** 縁の回った平らな屋根。鼻の板が縁に立ち、中の面は少し低い。 */
function rimmedRoof(half: Span, top: number, fascia: number, sunk: number, add: Record<"fascia" | "roof" | "soffit", (part: THREE.BufferGeometry) => void>) {
  const [hx, hz] = half;
  const rim = 0.12;
  for (const z of [[-hz, -hz + rim], [hz - rim, hz]]) add.fascia(block([-hx, hx], z, [top - fascia, top]));
  for (const x of [[-hx, -hx + rim], [hx - rim, hx]]) add.fascia(block(x, [-hz + rim, hz - rim], [top - fascia, top]));
  add.roof(block([-hx + rim, hx - rim], [-hz + rim, hz - rim], [top - sunk - 0.05, top - sunk]));
  add.soffit(block([-hx + rim, hx - rim], [-hz + rim, hz - rim], [top - fascia + 0.02, top - fascia + 0.05]));
}

/** 明るい平らな屋根の棟。四方が細い柱とガラスで、中は暗い。 */
export function addMallEntrance(parts: PlazaParts, groundAt: GroundAt) {
  const shed = plaza.mallEntrance;
  const site = placeOnPaving(shed, groundAt);
  if (!site) return;
  const matte = (part: THREE.BufferGeometry, hex: number) => { parts.matte.push(site.place(painted(part, hex))); };
  const sheen = (part: THREE.BufferGeometry, hex: number) => { parts.sheen.push(site.place(painted(part, hex))); };
  const [hx, hz] = [shed.sizeM[0] / 2, shed.sizeM[1] / 2];
  const top = shed.roofTopM;
  rimmedRoof([hx, hz], top, shed.fasciaHeightM, 0.03, { fascia: (part) => matte(part, COLOURS.fascia), roof: (part) => matte(part, COLOURS.roof), soffit: (part) => matte(part, COLOURS.soffit) });
  // 屋根の面の、東西に走る細い筋と、東西の縁に沿う帯。
  const band = shed.roofEdgeBandM;
  const seams = Math.round((hz * 2 - 0.4) / shed.roofSeamPitchM);
  for (let i = 0; i <= seams; i += 1) {
    const z = -hz + 0.2 + (i / seams) * (hz * 2 - 0.4);
    matte(block([-hx + band, hx - band], [z - 0.025, z + 0.025], [top - 0.04, top - 0.012]), COLOURS.roofSeam);
  }
  for (const x of [-hx + band, hx - band]) matte(block([x - 0.05, x + 0.05], [-hz + 0.12, hz - 0.12], [top - 0.03, top + 0.04]), COLOURS.fascia);
  // 四方の柱とガラス。西は軒が深い。
  const eave = shed.eaveM;
  const walls = { west: -hx + eave.west, east: hx - eave.others, north: -hz + eave.others, south: hz - eave.others };
  const under = top - shed.fasciaHeightM + 0.03;
  const glass = (east: Span, south: Span) => parts.darkGlass.push(site.place(painted(block(east, south, [-site.footing, under]), 0xffffff)));
  glass([walls.west + 0.04, walls.east - 0.04], [walls.north + 0.04, walls.south - 0.04]);
  const row = (from: number, to: number, put: (along: number) => [Span, Span]) => {
    const bays = Math.round((to - from) / shed.columnPitchM);
    for (let i = 0; i <= bays; i += 1) {
      const [east, south] = put(from + (i / bays) * (to - from));
      sheen(block(east, south, [-site.footing, under]), COLOURS.column);
    }
  };
  const c = shed.columnWidthM / 2;
  for (const x of [walls.west, walls.east]) row(walls.north, walls.south, (z) => [[x - c, x + c], [z - c, z + c]]);
  for (const z of [walls.north, walls.south]) row(walls.west, walls.east, (x) => [[x - c, x + c], [z - c, z + c]]);
  // 腰の高さの横桟と、足元の框。
  for (const [low, high] of [[shed.midRailM - 0.04, shed.midRailM + 0.04], [-site.footing, 0.1]]) {
    for (const x of [walls.west, walls.east]) sheen(block([x - 0.03, x + 0.03], [walls.north, walls.south], [low, high]), COLOURS.column);
    for (const z of [walls.north, walls.south]) sheen(block([walls.west, walls.east], [z - 0.03, z + 0.03], [low, high]), COLOURS.column);
  }
  // 西の軒の、南寄りの下に下がる横長の板（字は入れない）。
  const { board } = shed;
  const boardWest = -hx + board.fromEaveM;
  matte(block([boardWest, boardWest + 0.05], [hz - board.fromSouthM - board.widthM, hz - board.fromSouthM], [under - 0.04 - board.heightM, under - 0.04]), COLOURS.board);
}

/**
 * 入口の北の、厚い鼻の付いた淡い黄土色のタイルの棟。北に引っ込んだ戸口、窓は上下2段。
 * layTiles は、タイルの絵を bottom の高さから上へ割り付けて、壁の絵の材質へ集める。
 */
export function addNorthBox(parts: PlazaParts, groundAt: GroundAt, layTiles: (part: THREE.BufferGeometry, bottom: number) => THREE.BufferGeometry) {
  const shed = plaza.northBox;
  const site = placeOnPaving(shed, groundAt);
  if (!site) return;
  const matte = (part: THREE.BufferGeometry, hex: number) => { parts.matte.push(site.place(painted(part, hex))); };
  const glass = (part: THREE.BufferGeometry) => { parts.darkGlass.push(site.place(painted(part, 0xffffff))); };
  const tiled = (part: THREE.BufferGeometry, bottom = shed.plinthM) => { site.place(layTiles(part, bottom)); };
  const [hx, hz] = [shed.sizeM[0] / 2, shed.sizeM[1] / 2];
  const top = shed.roofTopM;
  rimmedRoof([hx, hz], top, shed.fasciaHeightM, 0.2, { fascia: (part) => tiled(part, top - shed.fasciaHeightM), roof: (part) => matte(part, COLOURS.boxRoof), soffit: (part) => matte(part, COLOURS.soffit) });
  const [wx, wz] = [shed.wallsM[0] / 2, shed.wallsM[1] / 2];
  const under = top - shed.fasciaHeightM + 0.03;
  const { door, windows } = shed;
  const doorHalf = door.widthM / 2;
  // 腰から上の壁。戸口の所だけ、北の面を奥へ引っ込める。
  tiled(block([-wx, wx], [-wz + door.recessM, wz], [shed.plinthM, under]));
  for (const x of [[-wx, -doorHalf], [doorHalf, wx]]) tiled(block(x, [-wz, -wz + door.recessM], [shed.plinthM, under]));
  tiled(block([-doorHalf, doorHalf], [-wz, -wz + door.recessM], [door.heightM, under]));
  glass(block([-doorHalf, doorHalf], [-wz + door.recessM - 0.03, -wz + door.recessM], [-site.footing, door.heightM]));
  matte(block([-door.boardWidthM / 2, door.boardWidthM / 2], [-wz - 0.05, -wz], [door.heightM + 0.05, door.heightM + 0.05 + door.boardHeightM]), COLOURS.board);
  // 足元の暗い腰。
  matte(block([-wx - 0.02, wx + 0.02], [-wz + door.recessM, wz + 0.02], [-site.footing, shed.plinthM]), COLOURS.plinth);
  for (const x of [[-wx - 0.02, -doorHalf + 0.02], [doorHalf - 0.02, wx + 0.02]]) matte(block(x, [-wz - 0.02, -wz + door.recessM], [-site.footing, shed.plinthM]), COLOURS.plinth);
  // 窓：北の面は戸口の左右に、西の面は中央に、上下2段。
  const wing = (doorHalf + wx) / 2;
  const half = windows.widthM / 2;
  const bar = 0.05;
  for (const sill of windows.sillsM) {
    const head = sill + windows.heightM;
    // face は、壁に沿う向きの範囲と壁からの出の範囲から、直方体を作る。枠は4本の棒で、ガラスより前に出る。
    const put = (face: (along: Span, out: Span, height: Span) => THREE.BufferGeometry) => {
      glass(face([-half, half], [0, 0.008], [sill, head]));
      for (const height of [[sill - bar, sill], [head, head + bar]]) matte(face([-half - bar, half + bar], [0, 0.03], height), COLOURS.windowFrame);
      for (const along of [[-half - bar, -half], [half, half + bar]]) matte(face(along, [0, 0.03], [sill, head]), COLOURS.windowFrame);
    };
    for (const x of [-wing, wing]) put((along, out, height) => block([x + along[0], x + along[1]], [-wz - out[1], -wz - out[0]], height));
    put((along, out, height) => block([-wx - out[1], -wx - out[0]], along, height));
  }
}

/**
 * 地下へ降りる階段の、ガラスの上屋。東の開いた口は、舗装から2段上がった床で、そこから西へ降りる。
 * 舗装の面に穴は開けず、東から西へ暗くなる段の面を敷いて、手すりがその中へ消える形にする。
 */
export function addStairShelter(parts: PlazaParts, groundAt: GroundAt) {
  const shed = plaza.stairShelter;
  const site = placeOnPaving(shed, groundAt);
  if (!site) return;
  const matte = (part: THREE.BufferGeometry, hex: number) => { parts.matte.push(site.place(painted(part, hex))); };
  const sheen = (part: THREE.BufferGeometry, hex: number) => { parts.sheen.push(site.place(painted(part, hex))); };
  const [hx, hz] = [shed.sizeM[0] / 2, shed.sizeM[1] / 2];
  const top = shed.roofTopM;
  const { fasciaHeightM: fascia, stepUnderFasciaM: lip } = shed;
  rimmedRoof([hx, hz], top, fascia, 0.04, { fascia: (part) => matte(part, COLOURS.shelterFascia), roof: (part) => matte(part, COLOURS.shelterRoof), soffit: (part) => matte(part, COLOURS.shelterStep) });
  matte(block([-hx + 0.12, hx - 0.12], [-hz + 0.12, hz - 0.12], [top - fascia - lip, top - fascia + 0.02]), COLOURS.shelterStep);
  // 柱の列は南北に1つずつ。東の端は開き、西の端は明るい低い壁。
  const east = hx - shed.eastOverhangM;
  const west = -hx + shed.westWallInsetM;
  const side = shed.clearWidthM / 2 + 0.05;
  const under = top - fascia - lip;
  const beam = under - 0.14;
  // 2本組の柱：組の中心から1本の中心までと、外の面まで。
  const pair = 0.075;
  const pairOut = pair + 0.03;
  for (const z of [-side, side]) {
    const line = (low: number, high: number, half: number): [Span, Span, Span] => [[west, east], [z - half, z + half], [low, high]];
    // 梁は、2本組の柱の外の面まで。
    sheen(block([west - pairOut, east + pairOut], [z - 0.05, z + 0.05], [beam, under + 0.01]), COLOURS.shelterBeam);
    sheen(block(...line(shed.midRailM - 0.05, shed.midRailM + 0.05, 0.03)), COLOURS.shelterMetal);
    sheen(block(...line(shed.sillM - 0.08, shed.sillM, 0.05)), COLOURS.shelterMetal);
    // 下枠の下は暗い腰、いちばん下に、外へ少し出た明るい段。
    matte(block(...line(-site.footing, shed.sillM - 0.08, 0.04)), COLOURS.shelterBeam);
    const outward = Math.sign(z) * 0.12;
    matte(block([west, east], [Math.min(z, z + outward), Math.max(z, z + outward)], [-site.footing, shed.curbM]), COLOURS.shelterStep);
    parts.clearGlass.push(site.place(painted(block(...line(shed.sillM, beam, 0.006)), 0xffffff)));
    // 細い2本組の柱。下枠の上に立つ。
    for (let i = 0; i <= shed.bays; i += 1) {
      const x = east - (i / shed.bays) * (east - west);
      for (const dx of [-pair, pair]) sheen(block([x + dx - 0.03, x + dx + 0.03], [z - 0.045, z + 0.045], [shed.sillM - 0.08, beam]), COLOURS.shelterMetal);
    }
  }
  const { westWall } = shed;
  matte(block([west - pairOut - 0.12, west - pairOut + 0.02], [-westWall.widthM / 2, westWall.widthM / 2], [-site.footing, westWall.heightM]), COLOURS.shelterFascia);
  // 東の口：舗装から低い段、床の順に上がる。低い段の高さは、両脇の明るい段と続く。
  const { entrance } = shed;
  const floor = entrance.floorM;
  const brink = east - 0.15;
  matte(block([brink, east + entrance.stepOutM], [-side - 0.12, side + 0.12], [-site.footing, shed.curbM]), COLOURS.shelterStep);
  matte(block([brink, east + entrance.floorOutM], [-side - 0.05, side + 0.05], [-site.footing, floor]), COLOURS.shelterStep);
  // 降りる段：床から舗装の高さまでは段の形で、その先は舗装の面に敷いた、1段ごとに暗くなる面。奥は闇。
  const slope = Math.tan(THREE.MathUtils.degToRad(shed.stairSlopeDeg));
  const tread = shed.stairTreadM;
  const steps = 8;
  for (let i = 0; i < steps; i += 1) {
    const x = brink - i * tread;
    const level = Math.max(0.012, floor - (i + 1) * tread * slope);
    const shade = new THREE.Color(COLOURS.tread).multiplyScalar(0.8 * (1 - i / steps) ** 2);
    matte(block([x - tread * 0.82, x], [-side + 0.05, side - 0.05], [-0.02, level]), shade.getHex());
    matte(block([x - tread, x - tread * 0.82], [-side + 0.05, side - 0.05], [-0.02, level]), shade.multiplyScalar(0.35).getHex());
  }
  matte(block([west, brink - steps * tread], [-side + 0.05, side - 0.05], [-0.02, 0.012]), 0x050505);
  // 手すり：東の柱のすぐ西から、段と同じ傾きで下がり、暗い面へ消える。
  const handrail = floor + shed.handrailHeightM;
  const run = handrail / slope;
  for (const z of [-side + shed.handrailInsetM, side - shed.handrailInsetM]) {
    const from = new THREE.Vector3(east - 0.2, handrail, z);
    const to = new THREE.Vector3(east - 0.2 - run, 0, z);
    const bar = new THREE.CylinderGeometry(0.022, 0.022, from.distanceTo(to), 8)
      .rotateZ(Math.atan2(run, handrail) * -1)
      .translate((from.x + to.x) / 2, (from.y + to.y) / 2, z);
    sheen(bar.toNonIndexed(), COLOURS.shelterMetal);
    sheen(block([east - 0.222, east - 0.178], [z - 0.022, z + 0.022], [floor - tread * slope, handrail]), COLOURS.shelterMetal);
  }
}
