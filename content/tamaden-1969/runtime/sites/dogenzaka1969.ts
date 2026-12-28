// 1969年版の道玄坂：専用軌道から併用軌道へ移るところ（出口の南東の縁石を含む）と、商店街のゲート。
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { SHARED_TRACK_START, elevationFor } from "../tamadenRoute";
import { EMBEDDED_PAVING, RAIL_TOP_Y } from "../trackGeometry.ts";
import { routeReferenceFor } from "../worldPlacement";
import { DEDICATED_TRACK_END_M, createRouteRibbonGeometry, worldPoint, orientLocalZ, setPlanarUv, kerbGeometry } from "../routeFrame";
import { DEPOT_CUTTING_WEST, stopPavingAtCuttingWest } from "../depotCutting";
import SAFETY_ZONE_DOC from "../../data/world/safety-zone-1969.json" with { type: "json" };
import DOGENZAKA_LOT from "../../data/world/dogenzaka-lot-1968.json" with { type: "json" };

import CORNER_SHOP from "../../data/world/dogenzaka-corner-shop-1968.json" with { type: "json" };
import { cornerShopParts } from "../dogenzakaCornerShop.ts";
import EXIT_NORTH from "../../data/world/dogenzaka-exit-north-1968.json" with { type: "json" };
import SIGN_TOWER from "../../data/world/shibuya-east-sign-tower-1968.json" with { type: "json" };
import { exitNorthParts, exitNorthPavement, exitNorthYard, prism } from "../dogenzakaExitNorth.ts";

/**
 * 出口の南東の角の縁石の線（軌道中心から南へ、m）。作者が真上の図に引いた線から（2026-10-30）：
 * 擁壁の端から411.4 mまでは砂利・犬走りの外（3.6 m）で線路に平行、そこから斜めに開いて、424.1 mで
 * 7.3 m、428.3 mで8.0 m、433.5 mで交差する道の縁石（8.9 m）に当たる。歩道・車道の帯とガードレールは
 * この線に沿い、街路の面の歩道のうち、この線より車道の側に出る所は描かない。
 */
export const DOGENZAKA_EXIT_SE_KERB: ReadonlyArray<readonly [number, number]> = [
  [SHARED_TRACK_START - 13, 3.6], [411.4, 3.6], [424.1, 7.3], [428.3, 8.0], [433.5, 8.9],
];
export const DOGENZAKA_EXIT_SE_KERB_END_M = DOGENZAKA_EXIT_SE_KERB[DOGENZAKA_EXIT_SE_KERB.length - 1][0];
export function dogenzakaExitSeKerbAt(d: number) {
  const k = DOGENZAKA_EXIT_SE_KERB;
  if (d <= k[0][0]) return k[0][1];
  for (let i = 1; i < k.length; i += 1) {
    if (d <= k[i][0]) return k[i - 1][1] + ((k[i][1] - k[i - 1][1]) * (d - k[i - 1][0])) / (k[i][0] - k[i - 1][0]);
  }
  return k[k.length - 1][1];
}

export function createDogenzakaTransition(
  scene: THREE.Object3D,
  concrete: THREE.Material,
  road: THREE.Material,
  footway: THREE.Material,
  kerb: THREE.Material,
  ballast: THREE.Material,
) {
  const group = new THREE.Group();
  group.name = "dogenzaka-transition-1969";
  scene.add(group);

  // 部材は、それぞれ自分の距離程へ置く（worldPoint）。1つの剛体のフレームに吊るすと、曲線と勾配のせいで、
  // フレームから離れた部材ほど軌道へ寄る。長い部材は分割する——1本の直方体は曲線に沿えない。

  // 舗装・街路の面の無い所を埋める、アスファルトの下敷き。併用軌道の始まり（DEDICATED_TRACK_END_M）から交差点の先まで、
  // 線路に沿う1枚の帯。上面は、併用軌道の舗装のすり付けの下端より下（板の上面が舗装より上にあると、軌道の脇で
  // 舗装から最大10 cm飛び出していた。2026-10-29 実測）。
  // 2026-12-24 まで、9 m の平らな板6枚を route 391 m から置いていた。分け目より渋谷側の犬走りと、車庫の掘割の上に
  // アスファルトの板が残り、板の端が線路に斜めに出ていた。
  const underlay = new THREE.Mesh(
    setPlanarUv(stopPavingAtCuttingWest(createRouteRibbonGeometry(-4.9, 4.9, RAIL_TOP_Y - EMBEDDED_PAVING.skirtDropM - 0.03, 24, DEDICATED_TRACK_END_M, SHARED_TRACK_START + 29))),
    road,
  );
  underlay.name = "transition-paving-underlay";
  underlay.receiveShadow = true;
  underlay.userData = { partClass: "world" };
  group.add(underlay);
  // 道玄坂上の安全地帯（旧い仮置きの島と横長の名板）は2026-10-28 作者指示で撤去した。
  // 道玄坂上は停留場一覧（STOPS）に無く、置くなら createSafetyZones の作りで置き直す。

  // 線路をまたぐ縞の横断歩道（route 約440 m）は外した（2026-10-29）。東急フォトミュージアム 品番02088001900（交差点から
  // 出口を見る）と sassy 1969-05 0195（出口のすぐ先を西へ）のどちらにも、軌道敷を横切る縞は写って
  // いない。道玄坂を横切る横断歩道は、1968年の空撮で位置が決まったので createDogenzakaUeCrosswalk で置く。
  //
  // 線路の上を渡る信号の桁（route 438 m）と、下がる箱2つ、両脇の細い足も外した（2026-12-25）。資料の無い物で、
  // 品番02088001900 の画角に入るのに写っていない。信号機は在ったが、立っていた位置が読めていないので置いていない。

  // 線路の南の擁壁（線路の中心から6.9 m、route 367〜403 m）は外した（2026-12-24）。『よみがえる玉電』26頁下
  // （1968年10月）と8mm（o227aCP1UUk 0:18〜0:30）では、そこは銀座線の車庫の掘割で、線路の脇から地面が
  // 落ち込む（depotCutting.ts）。北（−6.9）は 2026-11-09 に外してある。

  // 出口の南東の角の歩道（2026-10-29、東急フォトミュージアム 品番02088001900の右）。実写では、擁壁が終わったところから
  // 角の洋菓子店の前まで、明るい灰色の歩道が続き、その車道側の縁に白いガードレールが立つ。
  // 歩道の高さは車道より0.10 m上（道玄坂の歩道と同じ）。route 425 mの先は交差する道の歩道
  // （街路の面、軌道より約0.3 m低い）につながるので、最後の4 mで下げる。
  //
  // 縁石の線（2026-10-30）。以前は擁壁の面（軌道中心から6.6 m）に平行に引き、その内側1.7 mを
  // 車道にしていた。作者の指摘で、車道の縁を、敷石の南の端（切り替わりのすぐ先）から角へ斜めに
  // 開く線にそろえた。東急フォトミュージアム 品番02088001900でも、ガードレールは擁壁の端で電車のすぐ右脇から始まり、線路から
  // 離れるように右へ延びる（平行なら線路と一緒に奥へすぼまって写る）。線は作者が真上の図に引いた線
  // から：route 411.4 mで3.6 m（敷石の外0.8 m）、424.1 mで7.3 m、そこから角まで。擁壁の端から
  // 411.4 mまでは、砂利・犬走りの外0.15 mで線路に平行。
  // 2026-10-30：縁石の線は DOGENZAKA_EXIT_SE_KERB（交差する道の縁石まで延ばした）。歩道は425 mの先で
  // 交差する道の歩道の高さ（軌道より約0.3 m低い）まで下げ、そのまま角まで続ける。
  // 歩道は、車庫の掘割の西の端（洋菓子店の擁壁の線）から。2026-12-24 まで route 403 m から敷いていたが、
  // 『よみがえる玉電』26頁下では、そこは掘割の縁で歩道は無い。
  // 渋谷側の端は、掘割の西の端の壁。敷石の始まり（DEDICATED_TRACK_END_M）はその約1 m 手前で、そこは掘割の縁なので歩道も縁石も無い。
  // 縁石の端が壁の足もとから出ないよう、壁の厚みを越えた所から始める。
  const sidewalkFrom = Math.max(DEDICATED_TRACK_END_M, DEPOT_CUTTING_WEST.toM + CORNER_SHOP.retainingWall.thicknessM + 0.15);
  // 裏の端は、擁壁の厚みの中ほどまで（壁は線から西へ thicknessM）。線の上で止めると、垂れが掘割の側へ突き抜けて、
  // 壁に穴が開いたように見えた。曲線の内側では距離程が飛ぶので、壁の線は細かく取る。
  const wallPoints = CORNER_SHOP.retainingWall.points;
  const wallLine = wallPoints.slice(1).flatMap(([x, z], i) => [1, 2, 3, 4, 5, 6].map((k) => {
    const [px, pz] = wallPoints[i];
    return routeReferenceFor(px + ((x - px) * k) / 6 - CORNER_SHOP.retainingWall.thicknessM / 2, pz + ((z - pz) * k) / 6);
  }));
  const wallLateralAt = (d: number) => {
    const i = wallLine.findIndex((p) => p.distanceM >= d);
    if (i < 0) return 17;
    if (i === 0) return wallLine[0].lateralM;
    const [p, q] = [wallLine[i - 1], wallLine[i]];
    return p.lateralM + ((q.lateralM - p.lateralM) * (d - p.distanceM)) / (q.distanceM - p.distanceM);
  };
  const sidewalkTo = DOGENZAKA_EXIT_SE_KERB_END_M;
  const dropFromM = SHARED_TRACK_START + 5;
  const dropToM = SHARED_TRACK_START + 9;
  const kerbAt = dogenzakaExitSeKerbAt;
  const sidewalkDrop = (d: number) => -0.01 - 0.3 * THREE.MathUtils.smoothstep(d, dropFromM, dropToM);
  const strip = (fromLat: (d: number) => number, toLat: (d: number) => number, y: (d: number) => number, skirtM = 0) => {
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    const n = 62;
    for (let i = 0; i <= n; i += 1) {
      const d = sidewalkFrom + ((sidewalkTo - sidewalkFrom) * i) / n;
      const fromM = fromLat(d);
      const toM = Math.max(fromM, toLat(d));
      const a = worldPoint(d, fromM);
      const b = worldPoint(d, toM);
      positions.push(a.x, a.y + y(d), a.z, b.x, b.y + y(d), b.z, b.x, b.y + y(d) - skirtM, b.z);
      // uv はメートル（横位置、距離程）。歩道の模様（createSidewalkTexture）は実寸で繰り返す。
      uvs.push(fromM, d, toM, d, toM, d + skirtM);
      if (i < n) {
        const k = i * 3;
        indices.push(k, k + 3, k + 1, k + 3, k + 4, k + 1);
        if (skirtM > 0) indices.push(k + 1, k + 4, k + 2, k + 4, k + 5, k + 2);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    return geometry;
  };
  const addStrip = (geometry: THREE.BufferGeometry, material: THREE.Material, name: string) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.receiveShadow = true;
    mesh.userData = { partClass: "world" };
    group.add(mesh);
  };
  // 車道：敷石のすり付けの外（4.85 m）から縁石まで。縁石が内へ寄る所（411 m手前）では幅0。
  addStrip(strip((d) => Math.min(4.85, kerbAt(d)), kerbAt, (d) => -0.11 + Math.min(0, sidewalkDrop(d) + 0.01)), road, "dogenzaka-exit-roadway-southeast");
  // 歩道の面と、建物の側の切れ目を隠す0.8 mの垂れ。材質は街路の歩道と同じ。
  addStrip(strip(kerbAt, wallLateralAt, sidewalkDrop, 0.8), footway, "dogenzaka-exit-footway-southeast");
  // 縁石は街路と同じ角のある石（kerbGeometry、上面は線の+0.10 m）。歩道が下がる最後の4 mの手前まで。
  {
    const kerbPoints = Array.from({ length: 80 }, (_, i) => {
      const d = sidewalkFrom + ((sidewalkTo - sidewalkFrom) * i) / 79;
      const p = worldPoint(d, kerbAt(d));
      p.y += sidewalkDrop(d) - 0.1;
      return p;
    });
    const mesh = new THREE.Mesh(kerbGeometry(new THREE.CatmullRomCurve3(kerbPoints, false, "centripetal"), 80), kerb);
    mesh.name = "dogenzaka-exit-kerb-southeast";
    mesh.receiveShadow = true;
    mesh.userData = { partClass: "world" };
    group.add(mesh);
  }

  // ガードレールは縁石の0.3 m内に、角の手前まで。始まりは、東急フォトミュージアム 品番02088001900で
  // 左の端が見える方位が縁石の線と交わる route 約420 m。『よみがえる玉電』26頁下でも、その手前には無い。縁石の線に沿って約3 mずつの
  // 板に割り、支柱は約2 mおき。支柱は歩道が下がる所でも浮かないよう、下へ長くとる。
  const guardrailPaint = new THREE.MeshStandardMaterial({ color: 0xe6e3da, roughness: 0.55, metalness: 0.2 });
  {
    const railAt = (d: number) => {
      const p = worldPoint(d, kerbAt(d) + 0.3);
      p.y += sidewalkDrop(d) + 0.01;
      return p;
    };
    const fromM = 420;
    const toM = sidewalkTo - 1.5;
    const pieces = Math.ceil((toM - fromM) / 3);
    for (let i = 0; i < pieces; i += 1) {
      const a = railAt(fromM + ((toM - fromM) * i) / pieces);
      const b = railAt(fromM + ((toM - fromM) * (i + 1)) / pieces);
      const mid = a.clone().add(b).multiplyScalar(0.5);
      const beam = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.31, a.distanceTo(b) + 0.02), guardrailPaint);
      beam.position.set(mid.x, mid.y + 0.62, mid.z);
      orientLocalZ(beam, b.clone().sub(a));
      beam.name = `dogenzaka-guardrail-${i}`;
      beam.userData = { partClass: "world" };
      group.add(beam);
    }
    for (let d = fromM; d <= toM + 0.01; d += (toM - fromM) / Math.round((toM - fromM) / 2)) {
      const p = worldPoint(d, kerbAt(d) + 0.38);
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.95, 0.1), guardrailPaint);
      post.position.set(p.x, p.y + sidewalkDrop(d) + 0.01 + 0.245, p.z);
      post.userData = { partClass: "world" };
      group.add(post);
    }
  }

  createDogenzakaUeCrosswalk(scene);
  createDogenzakaLotDeck(scene, concrete, footway);
  createDogenzakaCornerShop(scene);
  createDogenzakaExitNorth(scene, footway, kerb, ballast);
  createEastSignTower(scene);
}

// 道玄坂の10階のビルの脇の駐車場の面（2026-11-09「車の列は線路のすぐ際まで並ぶ」）。
// 外形と高さは data/world/dogenzaka-lot-1968.json。地形は10 m の格子で、線路の切り下げ（中心から
// 15.3 m まで）とのあいだが斜面になるので、外形どおりの平らな板を上面 levelM に張り、線路の側の縁
// （線路の北 6 m）を、玉電の掘割の擁壁として下まで立てる。板の下の地形（上げた所と斜面）は隠れる。
function createDogenzakaLotDeck(scene: THREE.Object3D, wall: THREE.Material, surface: THREE.Material) {
  const polygon = DOGENZAKA_LOT.polygon as number[][];
  const top = DOGENZAKA_LOT.levelM + 0.02;
  const bottom = DOGENZAKA_LOT.levelM - 5;
  const contour = polygon.map(([x, z]) => new THREE.Vector2(x, z));
  const faces = THREE.ShapeUtils.triangulateShape(contour, []);
  const ccw = THREE.ShapeUtils.isClockWise(contour);
  const topPositions: number[] = [];
  for (const [a, b, c] of faces) {
    // 上を向く面にする（x・z の平面で、y が上のとき時計回りの順）。
    const [p, q, r] = ccw ? [a, b, c] : [a, c, b];
    for (const k of [p, q, r]) topPositions.push(polygon[k][0], top, polygon[k][1]);
  }
  const deck = new THREE.BufferGeometry();
  deck.setAttribute("position", new THREE.Float32BufferAttribute(topPositions, 3));
  deck.computeVertexNormals();
  setPlanarUv(deck);
  const sides: number[] = [];
  for (let k = 0; k < polygon.length; k += 1) {
    const [ax, az] = polygon[k];
    const [bx, bz] = polygon[(k + 1) % polygon.length];
    sides.push(ax, top, az, bx, top, bz, bx, bottom, bz, ax, top, az, bx, bottom, bz, ax, bottom, az);
  }
  const side = new THREE.BufferGeometry();
  side.setAttribute("position", new THREE.Float32BufferAttribute(sides, 3));
  side.computeVertexNormals();
  const surfaceMaterial = (surface as THREE.MeshStandardMaterial).clone();
  surfaceMaterial.side = THREE.DoubleSide;
  const deckMesh = new THREE.Mesh(deck, surfaceMaterial);
  deckMesh.name = "dogenzaka-lot-deck";
  deckMesh.receiveShadow = true;
  deckMesh.userData = { partClass: "world" };
  scene.add(deckMesh);
  const wallMaterial = (wall as THREE.MeshStandardMaterial).clone();
  wallMaterial.side = THREE.DoubleSide;
  const wallMesh = new THREE.Mesh(side, wallMaterial);
  wallMesh.name = "dogenzaka-lot-retaining-wall";
  wallMesh.castShadow = true;
  wallMesh.receiveShadow = true;
  wallMesh.userData = { partClass: "world" };
  scene.add(wallMesh);
}

// 道玄坂上の交差点のすぐ北で道玄坂を渡る、はしご型の横断歩道（2026-11-09、空撮の赤ペン「はしご」）。
// 1968年1月の空撮（k112 のコマ300・320、2:22・2:24）で、縁線2本のあいだに横棒の並ぶ縞が道を横切る。
// 四隅を2コマで地面に落とすと、中心は道玄坂（OSM w907042282）の中心線から2.2 m、道にほぼ直角
// （86°）で、長さ12.1・13.1 m（車道の幅。道の幅19 mは両側の歩道を含む）。幅と縞の寸法は停留場の
// 横断歩道と同じ（REF-RTE-SAFETY-ZONE-1969 の crosswalk）。高さは路面に載せる（drapeRoadPaint）。
// 道に沿う位置は、落とした点（−339.4, 112.1）では2コマとも空撮より約65画素北に描けた。道玄坂上では
// 登録が10 m ほどずれるので、すぐ南の玉電の出口との位置関係で合わせ、道に沿って6 m 南へ置いた
// （空撮では縞の東の端が玉電の線路のすぐ手前で止まる。10 m では線路にかかった）。
const DOGENZAKA_UE_CROSSWALK = {
  // 道玄坂の中心線の上の点（作品の座標 x, z）と、道の向き（中心線の折れ点 −331.99, 100.98 → −344.07, 119.11）。
  centre: [-342.69, 117.05] as const,
  roadDirection: [-12.08, 18.13] as const,
  lengthM: 13,
};

function createDogenzakaUeCrosswalk(scene: THREE.Object3D) {
  const { widthM, edgeLineWidthM, barWidthM, barGapM } = SAFETY_ZONE_DOC.crosswalk;
  const [dx, dz] = DOGENZAKA_UE_CROSSWALK.roadDirection;
  const len = Math.hypot(dx, dz);
  const along = [dx / len, dz / len];
  const across = [-along[1], along[0]];
  const [cx, cz] = DOGENZAKA_UE_CROSSWALK.centre;
  const y = worldPoint(SHARED_TRACK_START).y;
  const half = DOGENZAKA_UE_CROSSWALK.lengthM / 2;
  const positions: number[] = [];
  // a は道に沿う向き、b は道を横切る向き（m、中心から）。路面に沿わせるので 0.5 m 以下に刻む。
  const quad = (a0: number, a1: number, b0: number, b1: number) => {
    const na = Math.max(1, Math.ceil((a1 - a0) / 0.5));
    const nb = Math.max(1, Math.ceil((b1 - b0) / 0.5));
    const at = (a: number, b: number) => [cx + along[0] * a + across[0] * b, y, cz + along[1] * a + across[1] * b];
    for (let i = 0; i < na; i += 1) {
      for (let j = 0; j < nb; j += 1) {
        const p = (u: number, v: number) => at(a0 + ((a1 - a0) * u) / na, b0 + ((b1 - b0) * v) / nb);
        const p00 = p(i, j), p10 = p(i + 1, j), p11 = p(i + 1, j + 1), p01 = p(i, j + 1);
        positions.push(...p00, ...p01, ...p11, ...p00, ...p11, ...p10);
      }
    }
  };
  // 縁線2本は道を横切り、横棒はそのあいだを道に沿って渡る。
  quad(-widthM / 2, -widthM / 2 + edgeLineWidthM, -half, half);
  quad(widthM / 2 - edgeLineWidthM, widthM / 2, -half, half);
  const pitch = barWidthM + barGapM;
  const count = Math.floor((2 * half + barGapM) / pitch);
  const start = -half + (2 * half - (count * pitch - barGapM)) / 2;
  for (let k = 0; k < count; k += 1) {
    quad(-widthM / 2 + edgeLineWidthM, widthM / 2 - edgeLineWidthM, start + k * pitch, start + k * pitch + barWidthM);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  const paint = new THREE.MeshStandardMaterial({ color: 0xd8d2bd, roughness: 0.85, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const mesh = new THREE.Mesh(geometry, paint);
  mesh.name = "dogenzaka-crosswalk-paint";
  mesh.receiveShadow = true;
  mesh.userData = { partClass: "world" };
  scene.add(mesh);
}

/**
 * 道玄坂商店の入口の看板（2026-10-29、東急フォトミュージアム 品番02088001900の左）。
 *
 * 写真：白っぽい横長の板に、太い丸みのあるゴシックの黒い字が、広めの間隔で並ぶ
 * （字の幅は一字分の約7割）。「坂」の位置に赤い輪の丸い印が重なるが、商店会の紋章と
 * みられるので図柄は写さず、印そのものも置いていない。字は作者の選んだ Zen Maru Gothic
 * Black（SIL OFL 1.1）。配る画面に書体があるとは限らないので、5字の輪郭だけを
 * `assets/fonts/sign-glyphs-zen-maru-gothic-black.json` に入れて後から読む
 * （scripts/build-stop-name-glyphs.py）。
 *
 * 位置：道玄坂の南東の歩道をまたぎ、交差点（南西）を向く。2026-12-24 に、東急フォトミュージアム 品番02088001900 の新しい撮影位置
 *で板の左右の端の方位を取り、右の端を家並みの表の線、左の端を歩道の縁石の内に
 * 置いて、幅と高さを決めた（±1.5 m。前は近似の撮影位置で、2.6×0.7 m としていた）。右の端は立て看板に隠れる。
 */
const DOGENZAKA_GATE = {
  centre: [-329.98, 114.89] as const,
  /** 板の面が向く向き（交差点の側、道玄坂を上る向き）。 */
  facing: [-0.5634, 0.8262] as const,
  widthM: 3.5,
  heightM: 1.1,
  bottomM: 2.95,
  text: "道玄坂商店",
};
type SignGlyphs = { unitsPerEm: number; ascent: number; glyphs: Record<string, { advance: number; d: string }> };
let signGlyphsPromise: Promise<SignGlyphs> | null = null;
const loadSignGlyphs = () => (signGlyphsPromise ??= import("../../assets/fonts/sign-glyphs-zen-maru-gothic-black.json").then((module) => module.default as SignGlyphs));

export function createDogenzakaShoppingGate(scene: THREE.Object3D, metal: THREE.Material) {
  const g = DOGENZAKA_GATE;
  const group = new THREE.Group();
  group.name = "dogenzaka-shopping-street-gate-1969";
  group.userData = { partClass: "historical-landmark", reconstructionLevel: "REC-3" };
  const ref = routeReferenceFor(g.centre[0], g.centre[1]);
  group.position.set(g.centre[0], elevationFor(ref.distanceM), g.centre[1]);
  group.rotation.y = Math.atan2(g.facing[0], g.facing[1]);
  scene.add(group);
  // 板の字：白っぽい地に黒。字は板の高さの約55%、送りは板幅の約1/5.4（写真の見えから）。
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = Math.round((canvas.width * g.heightM) / g.widthM);
  const ctx = canvas.getContext("2d")!;
  const paint = () => {
    ctx.fillStyle = "#ecebe4";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  };
  paint();
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  void loadSignGlyphs().then((font) => {
    paint();
    ctx.fillStyle = "#1b1b19";
    const chars = [...g.text];
    const pitch = canvas.width / (chars.length + 0.4);
    const em = canvas.height * 0.62;
    const scale = em / font.unitsPerEm;
    const emCentreY = font.ascent - font.unitsPerEm * 0.38;
    chars.forEach((char, i) => {
      const glyph = font.glyphs[char];
      if (!glyph) throw new Error(`看板の字「${char}」の字形が無い。scripts/build-stop-name-glyphs.py を回し直す`);
      ctx.save();
      ctx.translate(canvas.width / 2 + (i - (chars.length - 1) / 2) * pitch, canvas.height / 2);
      ctx.scale(scale, scale);
      ctx.translate(-glyph.advance / 2, -emCentreY);
      ctx.fill(new Path2D(glyph.d));
      ctx.restore();
    });
    texture.needsUpdate = true;
  });
  const face = new THREE.MeshStandardMaterial({ map: texture, roughness: 0.8 });
  const edge = new THREE.MeshStandardMaterial({ color: 0xdedcd3, roughness: 0.8 });
  // 箱の6面のうち、前と後ろ（局所 ±z）にだけ字を貼る。
  const board = new THREE.Mesh(new THREE.BoxGeometry(g.widthM, g.heightM, 0.08), [edge, edge, edge, edge, face, face]);
  board.position.y = g.bottomM + g.heightM / 2;
  board.castShadow = true;
  board.name = "dogenzaka-gate-board";
  group.add(board);
  for (const x of [-g.widthM / 2 + 0.1, g.widthM / 2 - 0.1]) {
    // 柱の根元は歩道の面（軌道の高さより下）へ0.2 m埋める。
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.1, g.bottomM + g.heightM + 0.2, 0.1), metal);
    post.position.set(x, (g.bottomM + g.heightM) / 2 - 0.1, -0.08);
    post.castShadow = true;
    group.add(post);
  }
  return group;
}

/**
 * 道玄坂上の出口の南東の角の洋菓子店と、その左の擁壁・板塀（東急フォトミュージアム 品番02088001900）。
 * 寸法と根拠は data/world/dogenzaka-corner-shop-1968.json、形は dogenzakaCornerShop.ts。
 */
function createDogenzakaCornerShop(scene: THREE.Object3D) {
  const group = new THREE.Group();
  group.name = "dogenzaka-corner-shop-1968";
  group.userData = { partClass: "historical-landmark" };
  scene.add(group);
  for (const part of cornerShopParts(CORNER_SHOP)) {
    const mesh = new THREE.Mesh(part.geometry, new THREE.MeshStandardMaterial(
      part.glass ? { color: 0x1d2426, roughness: 0.18, metalness: 0.1 } : { color: part.colorHex, roughness: 0.86 },
    ));
    mesh.name = `dogenzaka-corner-shop-${part.name}`;
    mesh.castShadow = !part.glass;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
}

/** 出口の北の、白い切妻の家と隣の店（data/world/dogenzaka-exit-north-1968.json、形は dogenzakaExitNorth.ts）。 */
function createDogenzakaExitNorth(scene: THREE.Object3D, footway: THREE.Material, kerb: THREE.Material, ballast: THREE.Material) {
  const group = new THREE.Group();
  group.name = "dogenzaka-exit-north-1968";
  group.userData = { partClass: "historical-landmark" };
  scene.add(group);
  for (const part of exitNorthParts(EXIT_NORTH)) {
    const mesh = new THREE.Mesh(part.geometry, new THREE.MeshStandardMaterial({ color: part.colorHex, roughness: 0.9 }));
    mesh.name = `dogenzaka-exit-north-${part.name}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  const { surface, kerbLine } = exitNorthPavement(EXIT_NORTH);
  // 縁石の上面は線の+0.10 m（kerbGeometry）。歩道の面と1 cm の差でそろえる。
  const curve = new THREE.CatmullRomCurve3(kerbLine.map((p) => p.clone().setY(p.y - 0.09)), false, "centripetal");
  for (const [name, geometry, material] of [["pavement", surface, footway], ["kerb", kerbGeometry(curve, 60), kerb], ["yard", exitNorthYard(EXIT_NORTH), ballast]] as const) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `dogenzaka-exit-north-${name}`;
    mesh.receiveShadow = true;
    mesh.userData = { partClass: "world" };
    group.add(mesh);
  }
}

/** 出口から線路の奥に見える、渋谷駅の東の青い広告塔（data/world/shibuya-east-sign-tower-1968.json）。距離と、受ける建物は仮。 */
function createEastSignTower(scene: THREE.Object3D) {
  const group = new THREE.Group();
  group.name = "shibuya-east-sign-tower-1968";
  group.userData = { partClass: "historical-landmark" };
  scene.add(group);
  for (const name of ["box", "base", "host"] as const) {
    const part = SIGN_TOWER[name];
    const geometry = mergeGeometries(prism(part.plan, part.y[0], part.y[1]))!;
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: part.colorHex, roughness: 0.9 }));
    mesh.name = `shibuya-east-sign-tower-${name}`;
    group.add(mesh);
  }
}
