// 恒久の路盤。両方の版で共有し、版を替えても作り直さない物：併用軌道の車道の帯、
// 渋谷の駅の床と専用軌道の道床・枕木・レール、併用軌道の舗装と敷石、縁石、区画線。
// 年代の層（layers/*.ts）は後から届いて、このうち車道を隠したり切ったりする。そのために、
// 作った物を createScene の入れ物（carriagewayParts・continuousEdging・
// eraGhosts・roadPaint）へ入れておく。
import * as THREE from "three";
import { createSettTexture, createSleeperTexture, detailNoise, seededRandom } from "./proceduralTextures";
import { addMesh } from "./sceneShared";
import { BASE_ROUTE_LENGTH, SHARED_TRACK_START, SPINE_LENGTH, STOPS, trackCentreSpacing_m, trackStations } from "./tamadenRoute";
import { CENTRE_LINE_WIDTH_M, crosswalkSpan, LANE_LINE_WIDTH_M, TRACK_BED_EDGE_LINE_WIDTH_M, TRACK_BED_HALF_WIDTH_M, centreLineSpans, laneLineDashes, laneLineLateralAt, trackBedEdgeLineLateralAt, trackBedEdgeLineSpans } from "./roadMarkings1969.ts";
import { receiveShadowOnly } from "./shadowReceiverOnly.ts";
import { ROAD_PAINT_LIFT_M } from "./roadPaintDrape.ts";
import { SHIBUYA_TERMINAL } from "./terminalDatum";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import {
  EMBEDDED_PAVING,
  embeddedSettGeometry,
  embeddedSurfaceOffsetM,
  embeddedTrackGeometries,
  flatBottomRailParts,
  FLAT_BOTTOM_RAIL_HEIGHT_M,
  framesAtStations,
  RAIL_HALF_GAUGE_M,
  RAIL_TOP_Y,
  SLEEPER_LENGTH_M,
  SLEEPER_WIDTH_M,
  GROOVE_COLOR,
} from "./trackGeometry.ts";
import { STATION_TRACK_FLOOR_DROP_M, createRailFasteningMaterial, railFasteningDistances, railFasteningGeometry } from "./directFixationTrack.ts";
import { RAIL_TREAD_MATERIAL } from "./linesideFittings";
import { PRIVATE_TRACK_BRIDGE, SIGNAL_CABIN_EAST_END_M } from "./sites/shibuya1969";
import { DEDICATED_TRACK_END_M, createRouteCurve, createRouteRibbonGeometry, kerbGeometry, orientLocalZ, trackPoint, worldPoint } from "./routeFrame";
import { DEPOT_CUTTING_WEST, depotLipScale, stopPavingAtCuttingWest } from "./depotCutting.ts";
import type { EditionLayerContext } from "./layers/editionLayerContext";

/** 専用軌道の犬走りの外縁の半幅 [m]（砂利の帯は ±3.25 m、その外が犬走り）。北の擁壁と銀座線の高架の縁の手前まで。2025年版で地面を透かす帯もこの幅。 */
export const DEDICATED_BED_HALF_WIDTH_M = 5.3;

export type RouteBedContext = Pick<EditionLayerContext,
  | "worldRoot" | "anisotropy" | "withSurfaceDetail" | "groundDetail"
  | "roadMat" | "railMat" | "curbMat" | "CARRIAGEWAY_HALF_M"
  | "carriagewayParts" | "continuousEdging" | "roadPaint" | "drapeRoadPaint"> & {
  ballastMat: THREE.Material;
  railRepairMat: THREE.Material;
  /** 2025年版で名残として薄く描く物（敷石）。1969年版の材質と名残の材質の組を入れる。 */
  eraGhosts: Array<{ mesh: THREE.Mesh; solid: THREE.Material; ghost: THREE.Material }>;
};

/**
 * 専用軌道の道床（砂利の帯）。uv はメートル、頂点色で場所ごとの色の差を持つ。
 *
 * 2026-10-30 作者「写真だと砂利の色は全部同じでない」。東急フォトミュージアム 品番02088001741（渋谷の出口、
 * 1969-04）の手前で帯ごとに測った明るさ（白黒の値）：2線の間 80、レールの間
 * 91–101、外側の肩・犬走り 92–107（まだら）。同日作者の読み：レールの近くは保線で
 * 入れ替えた新しい砂利。新旧の差は明るさだけで、石は無彩色の灰（二子玉川のカラー
 * 写真）。鉄粉の錆茶はレールの両脇の狭い帯だけ。比は測った値から、新しい砂利と錆の
 * 帯の幅、区間の長さは宣言値。
 */
function createBallastBedGeometry(leftOffset: number, rightOffset: number, yOffset: number, start: number, end: number, liftAt?: (distanceM: number, lateralM: number) => number) {
  const STEP_LATERAL_M = 0.1;
  const STEP_ALONG_M = liftAt ? 0.15 : 2.5;
  const columns = Math.max(1, Math.round((rightOffset - leftOffset) / STEP_LATERAL_M));
  const rows = Math.max(1, Math.round((end - start) / STEP_ALONG_M));
  const smooth = (edge0: number, edge1: number, x: number) => {
    const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
    return t * t * (3 - 2 * t);
  };
  // 新しさ（0＝古い、1＝保線で入れ替えた新しい砂利）と、明るさ。
  // 2026-10-30 作者：レールの近くは保線で砂利を入れ替えるので新しい砂利。新しい砕石は
  // 明るく、古い所は細粒と汚れで暗い。1741でもレールの間（91–101）が2線の間（80）より
  // 明るい。色味は付けない：二子玉川のカラー写真（1969年頃、ホームのコンクリートで
  // 白を合わせて測る）で砂利そのものは赤/青0.91–1.02の無彩色、明るさはコンクリートの
  // 0.6–0.8倍。暖色が乗るのはレールの脇と枕木だけ（1.11–1.15）。
  const freshAt = (lateralM: number) => {
    const nearTrack = Math.min(...[-trackCentreSpacing_m / 2, trackCentreSpacing_m / 2].map((track) => Math.abs(lateralM - track)));
    return 1 - smooth(0.9, 1.35, nearTrack);
  };
  const toneAt = (lateralM: number, distanceM: number, fresh: number) => {
    const a = Math.abs(lateralM);
    // 2線の間（|横| < 約0.6 m）は最も古く暗い。
    const centre = 1 - 0.12 * (1 - smooth(0.35, 0.7, a));
    // 長手の区間ごとの濃淡（約30 m、入れ替えた時期の違い）と、肩のまだら（約3 m）。
    const stretch = 1 + (detailNoise(distanceM / 30, 0.5, 1e6, 61) - 0.5) * 0.24;
    const mottle = 1 + (detailNoise(distanceM / 3, lateralM / 1.5, 1e6, 67) - 0.5) * 0.3 * smooth(2.5, 3.1, a);
    return (0.76 + 0.56 * fresh) * centre * stretch * mottle;
  };
  // 鉄粉と錆：レールの両脇の狭い帯（片側約0.25 m）にだけ錆茶を乗せる。車輪とレール、
  // 鋳鉄の制輪子から出る鉄粉はレールの近くに落ちて溜まる（二子玉川1969頃の比1.15、
  // 現代の世田谷線でもレールと分岐のまわりに集まる）。帯の濃さの区間ごとの差も付ける。
  const rails = [-trackCentreSpacing_m / 2, trackCentreSpacing_m / 2].flatMap((track) => [track - RAIL_HALF_GAUGE_M, track + RAIL_HALF_GAUGE_M]);
  const rustAt = (lateralM: number, distanceM: number) => {
    const nearest = Math.min(...rails.map((rail) => Math.abs(lateralM - rail)));
    const band = 1 - smooth(0.1, 0.32, nearest);
    return band * (0.75 + 0.5 * detailNoise(distanceM / 12, lateralM, 1e6, 71));
  };
  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  for (let r = 0; r <= rows; r += 1) {
    const distance = start + ((end - start) * r) / rows;
    for (let c = 0; c <= columns; c += 1) {
      const lateral = leftOffset + ((rightOffset - leftOffset) * c) / columns;
      const p = worldPoint(distance, lateral);
      positions.push(p.x, p.y + yOffset + (liftAt?.(distance, lateral) ?? 0), p.z);
      uvs.push(lateral, distance);
      const tone = toneAt(lateral, distance, freshAt(lateral));
      const rust = rustAt(lateral, distance);
      // 錆の帯は赤/青を約1.15へ（表示で詰まるので頂点色ではそれより強く）、わずかに暗く。
      colors.push(tone * (1 + 0.06 * rust), tone * (1 - 0.06 * rust), tone * (1 - 0.26 * rust));
      if (r < rows && c < columns) {
        const a = r * (columns + 1) + c;
        const b = a + columns + 1;
        indices.push(a, b, a + 1, b, b + 1, a + 1);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  // 巻き方の向きは線形の向きによるので、上を向いていなければ裏返す。
  if (geometry.getAttribute("normal").getY(0) < 0) {
    const index = geometry.getIndex()!;
    for (let i = 0; i < index.count; i += 3) {
      const t = index.getX(i + 1);
      index.setX(i + 1, index.getX(i + 2));
      index.setX(i + 2, t);
    }
    geometry.computeVertexNormals();
  }
  return geometry;
}

/**
 * 路面に塗る帯（距離程 [d0, d1]、幅 `widthM`）。1 mごとに割り、割り目ごとに中心の横位置
 * `centreAt` を引くので、横へ寄る線も1本につながる。各点の (距離程, 横位置) を `routeDL` に残す。高さはまず併用軌道の舗装の横断形と道路の帯
 * （−0.18 m）の高い方。街路が読めたら、描いている路面へ載せ直す（roadPaintDrape.ts）。
 */
export function roadPaintStrip(d0: number, d1: number, centreAt: (distanceM: number) => number, widthM: number) {
  const nd = Math.max(1, Math.ceil(Math.abs(d1 - d0)));
  const position: number[] = [];
  const routeDL: number[] = [];
  const corner = (d: number, l: number) => {
    const p = worldPoint(d, l);
    position.push(p.x, p.y + Math.max(RAIL_TOP_Y + embeddedSurfaceOffsetM(l, trackCentreSpacing_m), -0.18) + ROAD_PAINT_LIFT_M, p.z);
    routeDL.push(d, l);
  };
  for (let i = 0; i < nd; i += 1) {
    const a = d0 + ((d1 - d0) * i) / nd;
    const b = d0 + ((d1 - d0) * (i + 1)) / nd;
    const [a0, a1] = [centreAt(a) - widthM / 2, centreAt(a) + widthM / 2];
    const [b0, b1] = [centreAt(b) - widthM / 2, centreAt(b) + widthM / 2];
    // 正の横位置は距離程の増える向きの左。上向きの面になる巻き方。
    corner(a, a0); corner(a, a1); corner(b, b1);
    corner(a, a0); corner(b, b1); corner(b, b0);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute("routeDL", new THREE.Float32BufferAttribute(routeDL, 2));
  geometry.computeVertexNormals();
  if (geometry.getAttribute("normal").getY(0) < 0) {
    // 巻き方が逆なら裏返す（線形の向きによる）。
    const p = geometry.getAttribute("position").array as Float32Array;
    const q = geometry.getAttribute("routeDL").array as Float32Array;
    for (let t = 0; t < p.length / 9; t += 1) {
      for (let k = 0; k < 3; k += 1) [p[t * 9 + 3 + k], p[t * 9 + 6 + k]] = [p[t * 9 + 6 + k], p[t * 9 + 3 + k]];
      for (let k = 0; k < 2; k += 1) [q[t * 6 + 2 + k], q[t * 6 + 4 + k]] = [q[t * 6 + 4 + k], q[t * 6 + 2 + k]];
    }
    geometry.computeVertexNormals();
  }
  return geometry;
}

export function buildRouteBed(bed: RouteBedContext) {
  const {
    worldRoot,
    anisotropy,
    withSurfaceDetail,
    groundDetail,
    roadMat,
    ballastMat,
    railMat,
    railRepairMat,
    curbMat,
    CARRIAGEWAY_HALF_M,
    carriagewayParts,
    continuousEdging,
    eraGhosts,
    roadPaint,
    drapeRoadPaint,
  } = bed;
  // The carriageway the tram runs in, swept route-relative.
  //
  // This used to be the whole story: one ribbon from SHARED_TRACK_START to the
  // depot, plus a 14.4 m "approach road" that began 110 m earlier at no
  // particular place. Both were inventions. The approach road started where a
  // constant said so and stopped where the ribbon began, which is what the
  // 2026-08-26 review saw as the road simply ending; and before it, from 182 m,
  // two pavements ran across open ground with no carriageway between them at
  // all.
  //
  // Since B13 the streets come from the OSM-mastered network, so this ribbon is
  // needed only where that network leaves the tram's own axis bare - the
  // stretches the package measures and reports as `routeRibbonSpans`. There is
  // no approach road any more: before SHARED_TRACK_START the tram is on its own
  // formation, and what is beside it is whatever the network says is there.
  const sharedRoad = addMesh(worldRoot, createRouteRibbonGeometry(-CARRIAGEWAY_HALF_M, CARRIAGEWAY_HALF_M, -0.18, 500, SHARED_TRACK_START, BASE_ROUTE_LENGTH, undefined, true), roadMat, [0, 0, 0], [0, 0, 0], "route-carriageway-ribbon");
  sharedRoad.castShadow = false;
  carriagewayParts.ribbon = sharedRoad;

  // 枕木の上面は平底レールの底（レール面から FLAT_BOTTOM_RAIL_HEIGHT_M 下）。
  // 道床はその8 mm下まで——枕木の上面がわずかに見える。
  const SLEEPER_HEIGHT_M = 0.145;
  const sleeperTopY = RAIL_TOP_Y - FLAT_BOTTOM_RAIL_HEIGHT_M;
  // 道床は門形の柱の外まで（Sassy 0046：砕石が柱の根元を越えて構造物の際まで広がる）。
  // 駅のホームのあいだは砕石も枕木も見えず、平らな床にレールをじかに留める
  // （Sassy 0043・0044・0050 と建設史の断面図。directFixationTrack.ts）。
  // 2026-10-29、平らな床は信号所の東の端まで延ばした。Sassy 0050（route 約78 mから東）と
  // 0049（信号所の脇から西）では、ホームの西の端の先の渡り線のあたりも、平らな床にレールが
  // タイプレートで留められている。砕石の上の軌道は信号所から西（Sassy 0047）。
  const stationTrackFloorToM = SIGNAL_CABIN_EAST_END_M;
  const stationFloorMat = new THREE.MeshStandardMaterial({ color: 0x67655f, roughness: 0.97 });
  // 床の幅はホームの線路側の縁まで（2026-11-01、軌道中心間隔を2.8 mにしてホームが内へ寄ったので、±3.05 mの直書きをやめた）。
  const platformInnerEdgeM = Math.min(...SHIBUYA_TERMINAL.platforms.map((p) => Math.abs(p.centerLateralM) - p.widthM / 2));
  const stationFloor = addMesh(worldRoot, createRouteRibbonGeometry(-platformInnerEdgeM, platformInnerEdgeM, RAIL_TOP_Y - STATION_TRACK_FLOOR_DROP_M, 30, 0, stationTrackFloorToM), stationFloorMat, [0, 0, 0], [0, 0, 0], "station-track-floor");
  stationFloor.castShadow = false;
  // 道床の面は枕木の上面より約4 cm下（Sassy 0047：枕木が石のあいだに浮き出て見える）。幅は門形の柱の外まで（Sassy 0046）。
  // 石の色・大きさ・まだらは createBallastBedGeometry と createBallastTexture。
  // 砂利は枕木と同じ所で終える。以前は交差点まで敷いていて、舗装の両脇に砂利の帯が20 m残っていた。
  //
  // 幅は専用軌道の全長で同じ（2026-11-04、作者「玉電は全部同じでは」）。外側のレールの1.15 m 外（±3.25 m）。
  // 1961–69年の航空写真（ort_old10、0.93 m/画素）を route の横に並べて明るさを取ると、明るい砂利の帯は
  // route 80〜405 m のどこでも横 約 −2.7〜+2.3 m で、変わる所が無い。東急フォトミュージアム 品番02088001741（route 約234 m）でも、砂利は
  // 外側のレールの約1〜1.5 m 外で終わり、その外は擁壁・壁の際まで平らな犬走り。
  // 以前は区間で変えていた：±5.3 m（門形の柱の外まで、Sassy 0046 の読み）から 200〜220 m（のち 112〜125 m）で
  // 狭めていて、楽天ブログ「気になる広場」の1969年2月の写真の撮影位置から、南の線と銀座線の高架のあいだが境の東で広く空いて見えた
  // （作者指摘）。航空写真では門形の区間（route 80〜100 m）でも帯は −3〜+2 m で、±5.3 m の裏付けは無い。
  // 2026-11-01、軌道中心間隔を3.2 mから2.8 mにして、±3.45 mから±3.25 mになった。
  const ballastHalfM = 3.25;
  /** 犬走りの外縁（route の中心から）。北の擁壁（5.45 m）と銀座線の高架の縁（5.6 m）の手前まで。 */
  const cessOuterHalfM = DEDICATED_BED_HALF_WIDTH_M;
  // 併用軌道の始まりでは、砂利を最後の約1.5 m で舗装の面まで上げてすり付け、舗装の下へ少し入れる。縁の石や段があったかは
  // 写真の細かさでは分からないので、段の面を見せない（高さの差約0.16 m を、そのまま見せると縁石に見えた）。すり付けの長さは assumed。
  const ballastTopY = sleeperTopY - 0.04;
  const BALLAST_RAMP_M = 1.5;
  const ballastRampAt = (distanceM: number, lateralM: number) => {
    const rise = RAIL_TOP_Y + embeddedSurfaceOffsetM(lateralM, trackCentreSpacing_m) - 0.012 - ballastTopY;
    const ramp = rise * THREE.MathUtils.smoothstep(distanceM, DEDICATED_TRACK_END_M - BALLAST_RAMP_M, DEDICATED_TRACK_END_M);
    return ramp - 0.15 * Math.max(0, distanceM - DEDICATED_TRACK_END_M);
  };
  // 鉄橋（sites/shibuya1969.ts の PRIVATE_TRACK_BRIDGE、開床式）の上は砂利を敷かない。
  const dedicatedBallast = addMesh(worldRoot, mergeGeometries([
    createBallastBedGeometry(-ballastHalfM, ballastHalfM, sleeperTopY - 0.04, 0, PRIVATE_TRACK_BRIDGE.fromM),
    createBallastBedGeometry(-ballastHalfM, ballastHalfM, ballastTopY, PRIVATE_TRACK_BRIDGE.toM, DEDICATED_TRACK_END_M - BALLAST_RAMP_M),
    createBallastBedGeometry(-ballastHalfM, ballastHalfM, ballastTopY, DEDICATED_TRACK_END_M - BALLAST_RAMP_M, DEDICATED_TRACK_END_M + 0.3, ballastRampAt),
  ])!, ballastMat, [0, 0, 0], [0, 0, 0], "dedicated-track-ballast");
  dedicatedBallast.castShadow = false;
  // 犬走り：砂利の外、±5.3 m まで。信号所の東の端（平らな床の終わり）から道玄坂上まで。踏み固めた土と細かい砂利で平ら、砂利より少し低い。
  // 色は東急フォトミュージアム 品番02088001741の肩・犬走りの明るさ（砂利の2線の間よりわずかに明るい無彩色の灰）からの宣言値。
  // 0x9a958c では日の光で砂利と別物のベージュに見えたので、砂利に近い灰に寄せた。
  // 2026-11-04、0x7f7f7c から約0.86倍に下げた。楽天ブログ「気になる広場」の1969年2月の写真の route 255〜285 m（1画素約0.2 m）で、
  // 犬走り（横 ±3.2〜5 m）は2線の上の砂利の約1.1倍の明るさ、同じ撮影位置の模型は約1.3倍だった
  // （1961–69年の航空写真ではむしろ砂利より暗い、約0.8倍）。明るい帯が、南の線と銀座線の高架の
  // あいだを広く空いて見せていた。
  {
    const cessMat = withSurfaceDetail(new THREE.MeshStandardMaterial({ color: 0x6d6d6b, roughness: 0.97 }), { ...groundDetail, albedoStrength: 0.5 });
    for (const [from, to] of [[-cessOuterHalfM, -ballastHalfM + 0.15], [ballastHalfM - 0.15, cessOuterHalfM]] as const) {
      // 南の犬走りは、銀座線の車庫の掘割（depotCutting.ts）の手前まで。その先は年代で幅が違う。
      const endM = from < 0 ? DEDICATED_TRACK_END_M : DEPOT_CUTTING_WEST.taperFromM;
      const cess = addMesh(worldRoot, createRouteRibbonGeometry(from, to, sleeperTopY - 0.07, 140, stationTrackFloorToM, endM), cessMat, [0, 0, 0], [0, 0, 0], `dedicated-track-cess-${from < 0 ? "n" : "s"}`);
      cess.castShadow = false;
      cess.receiveShadow = true;
    }
    // 1969年は掘割の縁までに狭まる。2025年版には掘割が無いので、もとの幅のまま（createScene の applyEraGhosts が入れ替える）。
    const cuttingFromM = DEPOT_CUTTING_WEST.taperFromM;
    // 1969年は、敷石の始まりの先も、掘割の西の端の壁まで縁を残す（敷石のすり付けの下へ入る）。
    const cuttingToM = Math.max(DEDICATED_TRACK_END_M, DEPOT_CUTTING_WEST.toM);
    const southCess = (name: string, toM: number, widthAt?: (t: number) => number) => {
      const mesh = addMesh(worldRoot, createRouteRibbonGeometry(ballastHalfM - 0.15, cessOuterHalfM, sleeperTopY - 0.07, 60, cuttingFromM, toM, widthAt), cessMat, [0, 0, 0], [0, 0, 0], name);
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      return mesh;
    };
    carriagewayParts.southCess = {
      historical: southCess("dedicated-track-cess-s-cutting", cuttingToM, (t) => depotLipScale(cuttingFromM + t * (cuttingToM - cuttingFromM), cessOuterHalfM)),
      modern: southCess("dedicated-track-cess-s-modern", DEDICATED_TRACK_END_M),
    };
    carriagewayParts.southCess.modern.visible = false;
    // もとの幅の犬走りの外の縁石も、掘割に掛かる所からは2025年版だけ（1969年版では掘割の上に浮いていた）。
    const southKerb = addMesh(worldRoot, kerbGeometry(createRouteCurve(5.25, -0.04, 60, cuttingFromM, DEDICATED_TRACK_END_M), 60), curbMat, [0, 0, 0]);
    southKerb.name = "dedicated-track-kerb-s-modern";
    carriagewayParts.southCess.modern.add(southKerb);
  }
  // 枕木が終わるところから先は併用軌道：レールを舗装に埋める（trackGeometry.ts）。
  const EMBEDDED_FROM_M = DEDICATED_TRACK_END_M;

  // Sleepers, one set per track.
  //
  // Previously this laid a single 6.25 m beam across BOTH tracks every 3.8 m,
  // which is not how track is built: each track sits on its own sleepers, and
  // the spacing is a fraction of a metre, not several metres. 0.6 m is
  // standard sleeper pitch; at 3.8 m the rails had nothing under them for most
  // of their length. The author's 1969 platform photograph shows exactly this —
  // dense timber sleepers, independent per track, with ballast between.
  //
  // ~1160 sleepers over the exclusive section, so they are instanced. This
  // follows the catenary poles above, which already use InstancedMesh for the
  // same reason.
  const SLEEPER_PITCH_M = 0.6;
  // 風化した防腐木（createSleeperTexture）。2026-10-30まで無地の茶色（0x453a2d）で、
  // 約2,300本が同じ箱に見えていた。1本ずつ明るさを散らし、半分は180°回して木目を
  // 逆向きにする（同じ柄が並ばないように）。
  const sleeperTexture = createSleeperTexture(anisotropy, SLEEPER_LENGTH_M, SLEEPER_WIDTH_M, [-RAIL_HALF_GAUGE_M, RAIL_HALF_GAUGE_M]);
  // 2026-12-23：色の掛け目をわずかに青い灰にした（0xc2bdb6 → 0xb6b8ba）。砂利（ballastMat）と同じ理由：
  // 太陽の光が暖かく、無彩色でも画面では茶に寄る。二子玉川のカラー写真で、枕木の赤/青は砂利の1.06倍。
  const sleeperMat = new THREE.MeshStandardMaterial({ color: 0xb6b8ba, map: sleeperTexture.map, normalMap: sleeperTexture.normalMap, roughness: 0.95 });
  // 平らな床の区間には枕木を出さない（directFixationTrack.ts）。並びの位置は前のまま（2 m から0.6 m おき）。
  const sleeperFrom = 2 + Math.ceil((stationTrackFloorToM - 2) / SLEEPER_PITCH_M) * SLEEPER_PITCH_M;
  const sleeperTo = EMBEDDED_FROM_M;
  const sleeperCount = Math.max(0, Math.floor((sleeperTo - sleeperFrom) / SLEEPER_PITCH_M));
  const sleeperMesh = new THREE.InstancedMesh(
    new THREE.BoxGeometry(SLEEPER_LENGTH_M, SLEEPER_HEIGHT_M, SLEEPER_WIDTH_M),
    sleeperMat,
    sleeperCount * 2,
  );
  sleeperMesh.name = "dedicated-track-sleepers";
  sleeperMesh.castShadow = false;
  sleeperMesh.receiveShadow = true;
  // タイプレート（レールと枕木のあいだの鉄の板、Sassy 0047の手前）。
  const tiePlateMesh = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.3, 0.016, 0.17),
    new THREE.MeshStandardMaterial({ color: 0x3f3b37, roughness: 0.8, metalness: 0.3 }),
    sleeperCount * 4,
  );
  tiePlateMesh.name = "dedicated-track-tie-plates";
  // 枕木の上の薄い板で、影は枕木の影に隠れる。
  receiveShadowOnly(tiePlateMesh);
  {
    const matrix = new THREE.Matrix4();
    const quaternion = new THREE.Quaternion();
    const scale = new THREE.Vector3(1, 1, 1);
    const carrier = new THREE.Object3D();
    const sleeperTint = new THREE.Color();
    let instance = 0;
    let plates = 0;
    for (let i = 0; i < sleeperCount; i += 1) {
      const distance = sleeperFrom + i * SLEEPER_PITCH_M;
      const ahead = worldPoint(distance + 0.5);
      for (const trackOffset of [-trackCentreSpacing_m / 2, trackCentreSpacing_m / 2]) {
        const k = trackOffset < 0 ? 0 : 1;
        // 枕木は1本ずつ、わずかに位置がばらつく（Sassy 0047）。色と向きのばらつきは
        // 下の木目・風化の差。ばらつきの幅は写真の見えからの宣言値。
        const seed = i * 2 + k;
        const along = (seededRandom(seed * 7 + 1) - 0.5) * 0.03;
        const here = worldPoint(distance + along, trackOffset + (seededRandom(seed * 7 + 2) - 0.5) * 0.03);
        orientLocalZ(carrier, ahead.clone().sub(worldPoint(distance)));
        quaternion.copy(carrier.quaternion);
        // 半分は鉛直軸まわりに180°（左右対称の箱なので形は同じ、木目と割れが逆になる）、
        // 全部にごくわずかな振れ（±0.6°、手で並べた枕木は揃いきらない）。
        const yaw = (seededRandom(seed + 5100) < 0.5 ? Math.PI : 0) + (seededRandom(seed + 5200) - 0.5) * 0.021;
        quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw));
        matrix.compose(new THREE.Vector3(here.x, here.y + sleeperTopY - SLEEPER_HEIGHT_M / 2, here.z), quaternion, scale);
        sleeperMesh.setMatrixAt(instance, matrix);
        // 1本ずつの風化の差（明るさ ±12%、新しめの枕木はわずかに暖かく暗い）。
        const tone = 0.88 + seededRandom(seed + 5300) * 0.24;
        const fresh = seededRandom(seed + 5400) < 0.08;
        sleeperTint.setRGB(tone * (fresh ? 0.82 : 1), tone * (fresh ? 0.74 : 1), tone * (fresh ? 0.66 : 1));
        sleeperMesh.setColorAt(instance, sleeperTint);
        instance += 1;
        scale.set(1, 1, 1);
        for (const rail of [-RAIL_HALF_GAUGE_M, RAIL_HALF_GAUGE_M]) {
          const p = worldPoint(distance + along, trackOffset + rail);
          matrix.compose(new THREE.Vector3(p.x, p.y + sleeperTopY + 0.008, p.z), quaternion, scale);
          tiePlateMesh.setMatrixAt(plates, matrix);
          plates += 1;
        }
      }
    }
    sleeperMesh.count = instance;
    sleeperMesh.instanceMatrix.needsUpdate = true;
    if (sleeperMesh.instanceColor) sleeperMesh.instanceColor.needsUpdate = true;
    tiePlateMesh.count = plates;
    tiePlateMesh.instanceMatrix.needsUpdate = true;
  }
  worldRoot.add(sleeperMesh);
  worldRoot.add(tiePlateMesh);

  // 駅の平らな床の留め具。玉電ビルの中（route 0 まで）は shibuyaTerminalFittings.ts が同じ並びで置く。
  {
    const distances = railFasteningDistances(SHIBUYA_TERMINAL.terminalEnvelope.bufferStopRouteDistanceM, 0, stationTrackFloorToM);
    const rails = [-trackCentreSpacing_m / 2, trackCentreSpacing_m / 2].flatMap((track) => [track - RAIL_HALF_GAUGE_M, track + RAIL_HALF_GAUGE_M]);
    const fastenings = new THREE.InstancedMesh(railFasteningGeometry(), createRailFasteningMaterial(), distances.length * rails.length);
    fastenings.name = "dedicated-track-rail-fastenings";
    receiveShadowOnly(fastenings);
    const carrier = new THREE.Object3D();
    distances.forEach((distance, i) => {
      orientLocalZ(carrier, worldPoint(distance + 0.5).sub(worldPoint(distance)));
      rails.forEach((lateral, k) => {
        carrier.position.copy(worldPoint(distance, lateral));
        carrier.position.y += RAIL_TOP_Y;
        carrier.updateMatrix();
        fastenings.setMatrixAt(i * rails.length + k, carrier.matrix);
      });
    });
    fastenings.instanceMatrix.needsUpdate = true;
    worldRoot.add(fastenings);
  }

  // 専用軌道の平底レール（4本を1つの geometry に）。
  // 踏面と横で材質を分けるので、2つの geometry にまとめる。
  const dedicatedRailParts = [-trackCentreSpacing_m / 2, trackCentreSpacing_m / 2].flatMap((trackOffset) =>
    [-RAIL_HALF_GAUGE_M, RAIL_HALF_GAUGE_M].map((railOffset) =>
      flatBottomRailParts(framesAtStations(trackPoint, trackStations(0, EMBEDDED_FROM_M, 1), trackOffset + railOffset, RAIL_TOP_Y))));
  const dedicatedRails = mergeGeometries(dedicatedRailParts.map((part) => part.side));
  const dedicatedTreads = mergeGeometries(dedicatedRailParts.map((part) => part.tread));
  if (dedicatedRails) addMesh(worldRoot, dedicatedRails, railMat, [0, 0, 0], [0, 0, 0], "dedicated-track-rails");
  if (dedicatedTreads) addMesh(worldRoot, dedicatedTreads, RAIL_TREAD_MATERIAL, [0, 0, 0], [0, 0, 0], "dedicated-track-rail-treads");

  // 併用軌道。舗装はレール面の高さで複線を覆い、外側2.5 mで道路へすり付ける。
  // 1969年5月の写真では、軌道のまわりの舗装は道路と同じアスファルトで、レール
  // に沿って補修の跡のような少し違う色の帯がある（旧実装の補修帯と同じ読み）。
  {
    const embedded = embeddedTrackGeometries(
      framesAtStations(trackPoint, trackStations(EMBEDDED_FROM_M, SPINE_LENGTH, 2), 0, RAIL_TOP_Y),
      [-trackCentreSpacing_m / 2, trackCentreSpacing_m / 2],
      { pavingHalfWidthM: trackCentreSpacing_m / 2 + RAIL_HALF_GAUGE_M + EMBEDDED_PAVING.marginM, skirtM: EMBEDDED_PAVING.skirtM, skirtDropM: EMBEDDED_PAVING.skirtDropM },
    );
    stopPavingAtCuttingWest(embedded.paving);
    // 道玄坂上の軌道敷は敷石（createSettTexture の考証）。舗装の上2 mmに、レールの
    // 頭・溝の所を抜いて重ねる。範囲は専用軌道の出口（枕木の終わり。東急フォトミュージアム
    // 品番02088001900）から、上通の横断歩道の手前の縁まで（Sassy 0185、1969年5月。そこで
    // 敷石がまっすぐ切れ、横断歩道から先はアスファルト）。
    {
      const uemichi = STOPS.find((stop) => stop.id === "uemichi")!;
      const settsToM = crosswalkSpan(uemichi)?.[0] ?? uemichi.distance;
      const { map, normalMap } = createSettTexture(anisotropy);
      // 敷石は舗装の2 mm 上に重なる。離れて見ると深度の精度が足りず、2つの面が奪い合って
      // まだらに見えた（俯瞰や、運転席から遠くを見るとき）。舗装より必ず手前に出す。
      // 色：絵（createSettTexture）は灰色。この色は、日なたの光の黄みを打ち消すための青み。灰色の材質
      // （0xc9c8c3）のままだと、画面の日なたで黄土色（R/B 1.64、彩度 0.39）になった。写真では、敷石は
      // 白い物（ガードレール・白い車、R/B 1.0）と同じ色みの灰色か、わずかに青い（東急フォトミュージアム
      // 品番02088001900 で R/B 0.91・彩度 0.09、8ミリ V7GWmHzqnMo の t029 で R/B 0.94）。同じ視点で測って、
      // 画面の日なたで R/B 1.02・彩度 0.04 になる色を選んだ（明るさは変えていない）。光の色が変われば、
      // ここも合わせ直す。
      const settMat = withSurfaceDetail(new THREE.MeshStandardMaterial({
        color: 0xbcd2ea, map, normalMap, roughness: 0.88, metalness: 0,
        polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
      }), { ...groundDetail, albedoStrength: 0.45 });
      const settGeometry = embeddedSettGeometry(
        framesAtStations(trackPoint, trackStations(EMBEDDED_FROM_M, settsToM, 1), 0, RAIL_TOP_Y),
        [-trackCentreSpacing_m / 2, trackCentreSpacing_m / 2],
        trackCentreSpacing_m / 2 + RAIL_HALF_GAUGE_M + EMBEDDED_PAVING.marginM,
      );
      const settMesh = addMesh(worldRoot, settGeometry, settMat, [0, 0, 0], [0, 0, 0], "embedded-track-setts-dogenzaka");
      settMesh.castShadow = false;
      // 2025年版：同じ石の色のまま薄くする（もう無い敷石）。
      const settGhostMat = withSurfaceDetail(new THREE.MeshStandardMaterial({
        color: 0xbcd2ea, map, normalMap, roughness: 0.88, metalness: 0,
        transparent: true, opacity: 0.4, depthWrite: false,
        polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
      }), { ...groundDetail, albedoStrength: 0.45 });
      eraGhosts.push({ mesh: settMesh, solid: settMat, ghost: settGhostMat });
    }
    // 車輪が当たる幅は踏まれて地肌が出て光る（踏面、RAIL_TREAD_MATERIAL を平底レールと共有）。
    // 頭の縁と溝の縁は錆と汚れで暗い。溝の底は砂と油。
    // 2026-10-30：踏面を一度、舗装と同じくらいの鈍い灰まで落としたが、作者指摘で「銀に
    // 寄っている」は専用軌道のレールの横の意図が主で、踏面は光ってよい、とのこと。
    // 踏面だけ光沢を戻し（以前の鏡ほどではない）、横の鈍さは残した。
    const runningMat = RAIL_TREAD_MATERIAL;
    const railSteelMat = new THREE.MeshStandardMaterial({ color: 0x4a4540, metalness: 0.4, roughness: 0.78 });
    const grooveMat = new THREE.MeshStandardMaterial({ color: GROOVE_COLOR, metalness: 0, roughness: 0.96 });
    ([
      ["embedded-track-paving", embedded.paving, railRepairMat],
      ["embedded-track-running-band", embedded.running, runningMat],
      ["embedded-track-rail-steel", embedded.steel, railSteelMat],
      ["embedded-track-groove", embedded.groove, grooveMat],
    ] as const).forEach(([name, geometry, material]) => {
      const mesh = addMesh(worldRoot, geometry, material, [0, 0, 0], [0, 0, 0], name);
      mesh.castShadow = false;
    });
  }

  // 北の縁石は、道玄坂上の出口の家並み（dogenzakaExitNorth.ts）の手前で終わる。家と店が線路の際まで建ち、
  // その先へ延ばすと、壁の中を通って立て看板の塀の前に端だけが出る。
  const NORTH_KERB_END_M = 386;
  ([[-5.25, NORTH_KERB_END_M], [5.25, DEPOT_CUTTING_WEST.taperFromM]] as const).forEach(([offset, endM]) => {
    addMesh(
      worldRoot,
      kerbGeometry(createRouteCurve(offset, -0.04, 180, 0, endM), 260),
      curbMat,
      [0, 0, 0],
    );
  });
  // The fixed ±12 m road furniture below (ribbon, kerbs, lane lines) is the
  // 渋谷—大橋 street. Past 大橋 the 1962-widened 玉川通り is 30 m and comes
  // from the street network alone, so this stops at the old line end.
  [-12.15, 12.15].forEach((offset) => {
    const mesh = addMesh(worldRoot, kerbGeometry(createRouteCurve(offset, -0.04, 480, SHARED_TRACK_START, BASE_ROUTE_LENGTH), 680), curbMat, [0, 0, 0], [0, 0, 0], "route-kerb");
    const entry = { mesh, kind: "kerb" as const, lateralFrom: offset, lateralTo: offset, y: -0.04, startM: SHARED_TRACK_START, endM: BASE_ROUTE_LENGTH, material: curbMat };
    continuousEdging.push(entry);
    carriagewayParts.kerbs.push(entry);
  });
  // 区画線（REF-RTE-ROAD-MARKINGS-1969、roadMarkings1969.ts）：車線の境界の破線は走る車の
  // 2本の車線のちょうど間、破線も軌道敷の縁の実線も安全地帯の前後だけ。寸法は標識令の図の範囲。
  // 2026-11-02まで、破線は軌道中心から±6.4 mの固定で（内側の車線の中を通り、バスが踏んで
  // いた）、渋谷—大橋だけだった。
  const laneMat = new THREE.MeshStandardMaterial({ color: 0xd8d2bd, roughness: 0.85, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  {
    const dashes: THREE.BufferGeometry[] = [];
    for (const side of [1, -1] as const) {
      for (const [d0, d1] of laneLineDashes(side)) {
        // 島の前後では車線が寄るので、線も一緒に寄せる。
        dashes.push(roadPaintStrip(d0, d1, (d) => laneLineLateralAt(side, d), LANE_LINE_WIDTH_M));
      }
      for (const [d0, d1] of trackBedEdgeLineSpans(side)) {
        const edge = trackBedEdgeLineLateralAt(side, (d0 + d1) / 2);
        dashes.push(roadPaintStrip(d0, d1, () => edge, TRACK_BED_EDGE_LINE_WIDTH_M));
      }
    }
    for (const { from, to, lateral } of centreLineSpans()) dashes.push(roadPaintStrip(from, to, () => lateral, CENTRE_LINE_WIDTH_M));
    const merged = mergeGeometries(dashes, false);
    dashes.forEach((g) => g.dispose());
    if (merged) {
      const laneMesh = addMesh(worldRoot, merged, laneMat, [0, 0, 0], [0, 0, 0], "route-lane-markings");
      laneMesh.castShadow = false;
      roadPaint.lane = laneMesh;
      drapeRoadPaint();
    }
  }
}
