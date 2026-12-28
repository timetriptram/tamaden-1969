// 現代editionで「1969年の軌道がどこを通っていたか」を読ませる補助（2026-10-28）。
//
// A. 隠れた軌道（track trace）
//    建物に隠れた区間だけ、複線の道床と2組4本のレールを透かして描く。
//    隠れた区間の判定は `GreaterDepth`。2025年版にある1969年の物なので、透過ビューの
//    入・切によらず、電車を見る視点では常に出す（2026-11-12 作者「シルエットは廃止、軌道は出す」）。
//
// B1. 包み込む建物を薄くする（enclosure veil）
//    カメラが建物の中に入ったら、その棟の外皮と内側の殻を明るい
//    半透明の膜に替える。外の渋谷が透けて見え、それでも「建物の中に居る」
//    ことは膜と稜線で分かる。中にいるあいだは影も落とさない——膜にした建物が
//    軌道を暗く塗ったままだと、トンネルの中から明るい外を覗く絵になる。
//    判定は上下へ1本ずつ光線を飛ばし、どちらも殻の裏面に当たれば中。
//    軌道が中を通る棟（`portal`）は、中に入る前から、カメラか電車が近づくほど
//    外から見たままの姿から膜と稜線へ移す（2026-11-06）。以前は軌道の包絡で
//    くり抜いていたが、外から見ると暗い四角い口が開いて不自然だった。
import * as THREE from "three";
import { LineGeometry } from "three/examples/jsm/lines/LineGeometry.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";

import { keepArrays } from "./gpuOnlyGeometry.ts";
import { SLEEPER_LENGTH_M, SLEEPER_WIDTH_M } from "./trackGeometry.ts";

/**
 * TSL の差し込み（nodeMaterialHooks.ts）。レンダラを起こしたところで渡される
 * （three/webgpu と一緒に動的 import するため）。
 */
let nodeHooks: typeof import("./nodeMaterialHooks.ts") | null = null;
export function installNodeSightAids(hooks: typeof import("./nodeMaterialHooks.ts")) {
  nodeHooks = hooks;
}
const hooks = () => {
  if (!nodeHooks) throw new Error("installNodeSightAids を先に呼ぶこと");
  return nodeHooks;
};

export type SightAidCameraMode = "cab" | "passenger" | "follow" | "map" | "review" | string;

/**
 * 視点ごとの透かし（干渉の policy）。点検のあいだは何も透かさない。
 * - portal（軌道が中を通る棟の透かし、近づいたら膜）は電車を見る視点（運転席・客席・追尾・俯瞰）。
 *   レビューは街の形を見る視点なので、建物をそのまま描く。
 * - 全建物への視線の筒は、電車を外から見る視点（追尾・俯瞰・見どころ）だけ。
 * 電車のシルエット（`trainGhost`）は 2026-11-12 にやめた（作者「線画が発達した今いらない」）。
 * 線画（portal）は手動で切り替えること自体が作品の芯なので残す（同日）。
 *
 * `choice` は乗る人が透過ビューで入・切した物（2026-11-07「街を見せたい時も、中身が見たい
 * 時も、透明にしたい時もある」）。2026-11-12 に「自動」（視点ごとの既定へ戻す）をやめ、乗る人の
 * 入・切だけにした（作者「自動も要らなくなりそう」）。視点は、その物が意味を持つかだけを決める：
 * 線画は電車を見る視点、透過は電車を外から見る視点（運転席から筒を通しても何も変わらない）。
 * 始めはどちらも入（`DEFAULT_SIGHT_AID_CHOICE`）。動画の据え置きのカメラ（Halo Visual）は、
 * 求めた結果の上に同じ名前で上書きする。
 */
export type SightAids = { portal: boolean; sightTube: boolean };
export const DEFAULT_SIGHT_AID_CHOICE: SightAids = { portal: true, sightTube: true };

const watchesTrain = (mode: SightAidCameraMode) => mode === "cab" || mode === "passenger" || mode === "follow" || mode === "map" || mode === "sights";

export function sightAidsFor(mode: SightAidCameraMode, inspecting: boolean, choice: SightAids = DEFAULT_SIGHT_AID_CHOICE): SightAids {
  if (inspecting) return { portal: false, sightTube: false };
  const fromOutside = mode === "follow" || mode === "map" || mode === "sights";
  return { portal: choice.portal && watchesTrain(mode), sightTube: choice.sightTube && fromOutside };
}

/**
 * 隠れた軌道（A）を出すか。透過ビューのスイッチによらず、電車を見る視点では出す。
 * 点検とレビュー（街の形を見る視点）では出さない。
 */
export function trackTraceShownFor(mode: SightAidCameraMode, inspecting: boolean) {
  return !inspecting && watchesTrain(mode);
}

// ---------------------------------------------------------------------------
// A. track trace

/**
 * 図解の記号（色つきの破線）にしない。建物に隠れたところだけ、そこに在った
 * **軌道そのもの**——軌道の地と2組4本のレール——を透かして見せる
 * （2026-10-28「オレンジの破線は説明的すぎる、レール感と軌道エリアの見た目を」）。
 *
 * 軌道の地は1969年版と同じ区分にする（同日「併用軌道に枕木はおかしい」）。
 *   専用軌道・構内（`embeddedFromM` より手前）：1969年版と同じく、複線ぶん
 *   ±3.25 mの1枚の砕石に、線ごとの枕木（長さ2.1 m、0.6 mおき）。色も1969年版の
 *   砕石・枕木に合わせる（同日「専用軌道の見た目が悪すぎる、1969版を参考に」。
 *   以前は1線ずつ茶色の帯に太い縞を描いていて、泥の帯に見えた）。
 *   併用軌道（それより先）：複線ぶんを1枚のアスファルト舗装。1969年版の
 *   `embedded-track-paving` と同じ幅で、レールに沿った補修の帯も同じ読み。
 *
 * 描くのは**電車のまわりだけ**（同日「全線出ると絡まってごちゃごちゃする、
 * 現在地から既定の長さで」）。全線を出すと、渋谷の折り返しと遠くの曲線が
 * 画面の上で重なって糸くずになる。前方 `TRACE_AHEAD_M`、後方 `TRACE_BEHIND_M`
 * を描き、両端は薄れて消える。
 *
 * レールは1本の明るい線にしない。明るい線が4本並ぶと、遠くでは1枚の白い
 * リボンに見える（同日「リボンっぽいのはおかしい」）。暗い鋼の胴と、その上の
 * 細い光った頭の2本で描く。併用軌道ではレールは舗装に埋まって頭しか出て
 * いないので、頭だけ描く——専用軌道との違いはこれと地の模様だけで、色は変えない。
 */
/** 頭の色。車輪に磨かれた鋼。 */
const TRACE_RAIL_HEAD_COLOR = 0xb4b8bb;
/** 胴の色。錆と油で暗くなった鋼。 */
const TRACE_RAIL_BODY_COLOR = 0x4e4c48;
/** 太さ [px]。画面上で一定にして、引いても線が消えないようにする。 */
const TRACE_RAIL_HEAD_PX = 0.9;
const TRACE_RAIL_BODY_PX = 2.4;
/** 砕石の半幅 [m]。1969年版の `dedicatedBallast`（±3.25 m、外側のレールの1.15 m 外）と同じ。2026-11-01に3.45 mから。 */
const TRACE_BALLAST_HALF_WIDTH_M = 3.25;
/** 枕木の長さと間隔 [m]。1969年版と同じ（間隔は TrainSimulator.tsx の `SLEEPER_PITCH_M`）。 */
const TRACE_SLEEPER_LENGTH_M = SLEEPER_LENGTH_M;
const TRACE_SLEEPER_PITCH_M = 0.6;
/** 枕木の幅のピッチに対する割合。 */
const TRACE_SLEEPER_FILL = SLEEPER_WIDTH_M / TRACE_SLEEPER_PITCH_M;
/** 軌道の地の不透明度。建物越しに見える「軌道エリア」の濃さ。舗装は地味なので少し下げる。 */
const TRACE_BED_OPACITY = 0.6;
const TRACE_PAVING_OPACITY = 0.5;
/**
 * 描く範囲 [m]。電車の先頭側と後ろ側。端の `TRACE_FADE_*_M` で消える。
 *
 * 前は 200 m、100 m から薄れる（2026-11-12 作者「今は長すぎる、変に見えない最短距離で」）。
 * 隠れた所だけを描く判定（GreaterDepth）は奥行きを問わず手前のビルの上に描き、霧もかけず、
 * レールの太さも画面の上で一定なので、遠い軌道ほど手前に浮いて見える。それまでの 800 m では、
 * 運転席から先の曲線の軌道が、沿道のビルの面に貼りついて見えた。
 * 200 m は、長く隠れる所（渋谷の駅ビル約150 m）を抜けきる長さ。首都高の下は桁の透かしが受け持つ。
 * 運転席の広角では、200 m 先のレールはもう数 px で、それより先を描いても読めない。
 */
const TRACE_AHEAD_M = 200;
const TRACE_BEHIND_M = 80;
const TRACE_FADE_AHEAD_M = 100;
const TRACE_FADE_BEHIND_M = 40;
/**
 * レール面からの浮かせ量。見えている実際の道床・レールより上に置くので、
 * 隠れていないところでは `GreaterDepth` に通らず、重ねて描かれない。
 */
const TRACE_BED_LIFT_M = 0.25;
const TRACE_RAIL_LIFT_M = 0.3;
/** 透ける物の向こうで線を消す下塗りを重ねる回数。1回ごとに、隠している物の不透明度を2乗する。 */
const TRACE_SEE_THROUGH_PASSES = 2;

/**
 * 複線ぶんの砕石に、線ごとの枕木が並ぶ1枚。uは砕石の幅（0..1）、vは枕木1本ぶん。
 * `sleeperU` は各線の中心のu、`sleeperHalfU` は枕木の半分の長さ。
 * 色は1969年版（砕石の地 0x9a9186 × 砕石の写真、枕木 0x453a2d）を、光を当てた
 * あとの見えに近い値で直に塗る（膜の材質は光を受けない）。
 */
function createTrackBedTexture(sleeperU: number[], sleeperHalfU: number) {
  const width = 256;
  const height = 32;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (context) {
    context.fillStyle = "#6b655b";
    context.fillRect(0, 0, width, height);
    // 砕石の粒。明るい面と影の面を1粒ずつ。
    for (let i = 0; i < 900; i += 1) {
      const x = Math.random() * width;
      const y = Math.random() * height;
      const tone = 92 + Math.floor(Math.random() * 60);
      context.fillStyle = `rgb(${tone},${tone - 4},${tone - 11})`;
      context.fillRect(x, y, 2, 1.5);
      context.fillStyle = "rgba(40,36,30,0.35)";
      context.fillRect(x, y + 1.5, 2, 0.8);
    }
    // 枕木。木口の影を下に1px。
    const top = height * (0.5 - TRACE_SLEEPER_FILL / 2);
    const sleeperHeight = height * TRACE_SLEEPER_FILL;
    for (const u of sleeperU) {
      const x0 = (u - sleeperHalfU) * width;
      const x1 = (u + sleeperHalfU) * width;
      context.fillStyle = "#4a3f33";
      context.fillRect(x0, top, x1 - x0, sleeperHeight);
      context.fillStyle = "rgba(30,25,20,0.5)";
      context.fillRect(x0, top + sleeperHeight - 1, x1 - x0, 1);
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 8;
  return texture;
}

/** 併用軌道の舗装。uは舗装の幅（0..1）、vは距離程。`railU` の位置に補修の帯。 */
function createPavingTexture(railU: number[]) {
  const width = 128;
  const height = 32;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (context) {
    context.fillStyle = "#6f706b";
    context.fillRect(0, 0, width, height);
    for (let i = 0; i < 400; i += 1) {
      const shade = 96 + Math.floor(Math.random() * 30);
      context.fillStyle = `rgb(${shade},${shade},${shade - 4})`;
      context.fillRect(Math.random() * width, Math.random() * height, 1, 1);
    }
    // レールの両脇の補修の帯（少し明るい）。
    context.fillStyle = "rgba(150,150,143,0.45)";
    for (const u of railU) context.fillRect(u * width - 3, 0, 6, height);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 8;
  return texture;
}

export interface TrackTrace {
  group: THREE.Group;
  /** `trainM` は電車の距離程、`direction` は走る向き（+1 = 距離程が増える向き）。 */
  /** `visible` は `trackTraceShownFor`。 */
  update(renderer: THREE.WebGLRenderer, visible: boolean, trainM: number, direction: number): void;
}

/** 隠れた軌道（1.4〜1.7）のあと、膜（3.9〜）の前。 */
const AFTER_TRACK_TRACE_ORDER = 3;

/**
 * `root` の下を、隠れた軌道のあとに描く。隠れた軌道は `GreaterDepth` で「先に描いた物より奥」を塗るので、
 * 先に描いた物は建物と同じに扱われ、その上に道床とレールが重なる。電車や安全地帯のように、軌道のそばに
 * 立っていて透かす相手ではない物に付ける。
 */
export function drawAfterTrackTrace(root: THREE.Object3D) {
  root.traverse((object) => {
    if (object instanceof THREE.Mesh) object.renderOrder = Math.max(object.renderOrder, AFTER_TRACK_TRACE_ORDER);
  });
}

/**
 * `sample(d)` は軌道中心（複線のまんなか、レール面の高さ）。
 * 各線の中心は ±`trackOffsetM`、レールはそこから ±`halfGaugeM`。
 * `embeddedFromM` から先が併用軌道（1969年版の `EMBEDDED_FROM_M`）。
 */
export function createTrackTrace(
  sample: (distanceM: number) => THREE.Vector3,
  lengthM: number,
  trackOffsetM: number,
  halfGaugeM: number,
  embeddedFromM: number,
  stepM = 3,
): TrackTrace {
  const count = Math.max(2, Math.ceil(lengthM / stepM) + 1);
  const centres: THREE.Vector3[] = [];
  const distances: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const d = Math.min(lengthM, i * stepM);
    centres.push(sample(d));
    distances.push(d);
  }
  // 水平の法線（進行方向の左）。前後の点の差から取る。
  const normals = centres.map((_, i) => {
    const a = centres[Math.max(0, i - 1)];
    const b = centres[Math.min(count - 1, i + 1)];
    return new THREE.Vector3(-(b.z - a.z), 0, b.x - a.x).normalize();
  });

  // 隠れた区間だけを描く材質の共通設定。描く順は建物（0・1）のあと、電車（3、
  // 対向列車も）の前。電車の上に軌道が載らない。
  // 不透明の列に置いたまま混ぜたいので、`transparent` ではなく CustomBlending。
  // 透明の列へ回すと電車のあとに描かれ、電車の上に道床が重なる。
  // 霧はかけない。描くのは電車のまわり数百 mだけで、霧をかけると渋谷の濃い霧の
  // 色に塗られ、鋼の胴も頭も同じ白に揃って1枚のリボンに戻る。
  //
  // 混ぜる割合は、先に描いた物の不透明度（画の α）。透ける物の向こうには本物の軌道が見えているので、
  // そこに重ねると、レールの脇にもう1本、色の違う細い線が出る（下の hideMaterial）。自分の濃さは、
  // 割合に使えないので、MSAA のサンプルの覆いで出す。
  const hiddenOnly = <T extends THREE.Material>(material: T) => {
    material.depthFunc = THREE.GreaterDepth;
    material.depthWrite = false;
    material.transparent = false;
    material.alphaToCoverage = true;
    material.blending = THREE.CustomBlending;
    material.blendSrc = THREE.DstAlphaFactor;
    material.blendDst = THREE.OneMinusDstAlphaFactor;
    // 道床のあとにレールを重ねるので、α は変えない。
    material.blendSrcAlpha = THREE.ZeroFactor;
    material.blendDstAlpha = THREE.OneFactor;
    return material;
  };
  // 透ける物の向こうで線を消すための下塗り。軌道の帯の形で、画の色は変えず、隠している物の α だけを
  // 2乗する。TRACE_SEE_THROUGH_PASSES 回重ねると、0.45 は 0.04 に、0.28 は 0.006 になり、不透明（1）は
  // 1 のまま残る。首都高の出入口の坂（いつも 0.28）、近づいて透けた棟、追尾で透かした壁が、深度だけは
  // 書くので GreaterDepth を通り、運転席から見るとレールの1本だけ色が違って見えていた（作者 2026-12-26）。
  // この α は、このあと車内の印（vehicleLookMask.ts、1 より大きい値）を読むだけなので、下げてよい。
  // 自分の不透明度を 0 にするのは、AO に「ここは透ける面」と伝える印（法線の α、nodePostProcessing.ts の
  // aoDepth）を、1 で上書きしないため。色と画の α の混ぜ方には、自分の不透明度は入らない。
  const hideMaterial = new THREE.MeshBasicMaterial({ opacity: 0, fog: false });
  hideMaterial.depthFunc = THREE.GreaterDepth;
  hideMaterial.depthWrite = false;
  hideMaterial.blending = THREE.CustomBlending;
  hideMaterial.blendSrc = THREE.ZeroFactor;
  hideMaterial.blendDst = THREE.OneFactor;
  hideMaterial.blendSrcAlpha = THREE.ZeroFactor;
  hideMaterial.blendDstAlpha = THREE.DstAlphaFactor;

  const group = new THREE.Group();
  group.name = "track-trace";
  group.userData = { partClass: "track-trace" };

  const ballastU = (lateral: number) => (lateral + TRACE_BALLAST_HALF_WIDTH_M) / (2 * TRACE_BALLAST_HALF_WIDTH_M);
  const bedMaterial = hiddenOnly(new THREE.MeshBasicMaterial({
    map: createTrackBedTexture([ballastU(-trackOffsetM), ballastU(trackOffsetM)], TRACE_SLEEPER_LENGTH_M / 2 / (2 * TRACE_BALLAST_HALF_WIDTH_M)),
    opacity: TRACE_BED_OPACITY, vertexColors: true, fog: false,
  }));
  const pavingHalfWidthM = trackOffsetM + halfGaugeM + 0.5;
  const railLaterals = [-trackOffsetM - halfGaugeM, -trackOffsetM + halfGaugeM, trackOffsetM - halfGaugeM, trackOffsetM + halfGaugeM];
  const pavingMaterial = hiddenOnly(new THREE.MeshBasicMaterial({
    map: createPavingTexture(railLaterals.map((lateral) => (lateral + pavingHalfWidthM) / (2 * pavingHalfWidthM))),
    opacity: TRACE_PAVING_OPACITY, vertexColors: true, fog: false,
  }));
  // 頂点色の赤を不透明度として読む（端で薄れる）。nodeMaterialHooks.ts の createFadingLineMaterial。
  const railMaterial = (color: number, widthPx: number) => hiddenOnly(hooks().createFadingLineMaterial(color, widthPx));
  const bodyMaterial = railMaterial(TRACE_RAIL_BODY_COLOR, TRACE_RAIL_BODY_PX);
  const headMaterial = railMaterial(TRACE_RAIL_HEAD_COLOR, TRACE_RAIL_HEAD_PX);

  // いま描いている区間 [firstIndex, lastIndex]。電車が1刻み動くたびに作り直す。
  let shown: [number, number] = [-1, -1];
  // 端で薄れる係数（0..1）。
  let fadeAt: (distanceM: number) => number = () => 1;

  const clear = () => {
    for (const child of [...group.children]) {
      group.remove(child);
      (child as THREE.Mesh).geometry.dispose();
    }
  };

  // 帯を1本作る。[fromM, toM] の区間、横位置 [leftM, rightM]、vは距離程を `vPitchM` で割った値。
  const addRibbon = (name: string, material: THREE.Material, first: number, last: number, leftM: number, rightM: number, vPitchM: number) => {
    const positions: number[] = [];
    const uvs: number[] = [];
    const colours: number[] = [];
    const index: number[] = [];
    let row = 0;
    for (let i = first; i <= last; i += 1) {
      const point = centres[i];
      const fade = fadeAt(distances[i]);
      for (const [lateral, u] of [[leftM, 0], [rightM, 1]] as const) {
        positions.push(point.x + normals[i].x * lateral, point.y + TRACE_BED_LIFT_M, point.z + normals[i].z * lateral);
        uvs.push(u, distances[i] / vPitchM);
        colours.push(1, 1, 1, fade);
      }
      if (row > 0) {
        const a = (row - 1) * 2;
        index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
      row += 1;
    }
    if (row < 2) return;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(colours, 4));
    geometry.setIndex(index);
    const add = (label: string, mat: THREE.Material, renderOrder: number) => {
      const mesh = new THREE.Mesh(geometry, mat);
      mesh.name = label;
      mesh.renderOrder = renderOrder;
      mesh.frustumCulled = false;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.raycast = () => {};
      group.add(mesh);
    };
    for (let i = 0; i < TRACE_SEE_THROUGH_PASSES; i += 1) add(`${name}-hide`, hideMaterial, 1.4);
    add(name, material, 1.5);
  };

  const addRail = (name: string, material: THREE.Material, first: number, last: number, lateralM: number, renderOrder: number) => {
    if (last - first < 1) return;
    const positions: number[] = [];
    const colours: number[] = [];
    for (let i = first; i <= last; i += 1) {
      const point = centres[i];
      positions.push(point.x + normals[i].x * lateralM, point.y + TRACE_RAIL_LIFT_M, point.z + normals[i].z * lateralM);
      const fade = fadeAt(distances[i]);
      colours.push(fade, fade, fade);
    }
    const geometry = new LineGeometry();
    geometry.setPositions(positions);
    geometry.setColors(colours);
    const rail = new (hooks().NodeLine2)(geometry, material as never) as unknown as THREE.Mesh;
    rail.name = name;
    rail.renderOrder = renderOrder;
    rail.frustumCulled = false;
    // 場面への光線（客席の歩行・カメラの当たり）から外す。Line2の当たり判定は
    // `raycaster.camera` を要求し、無いと例外になる。描くだけの線である。
    rail.raycast = () => {};
    group.add(rail);
  };

  const rebuild = (first: number, last: number) => {
    clear();
    const embeddedIndex = Math.min(count - 1, Math.ceil(embeddedFromM / stepM));
    // 専用軌道・構内：複線ぶん1枚の砕石と枕木。vは枕木のピッチで繰り返す。
    const bedLast = Math.min(last, embeddedIndex);
    if (bedLast > first) {
      addRibbon("track-trace-ballast", bedMaterial, first, bedLast,
        -TRACE_BALLAST_HALF_WIDTH_M, TRACE_BALLAST_HALF_WIDTH_M, TRACE_SLEEPER_PITCH_M);
      // 胴は専用軌道だけ。併用軌道のレールは舗装に埋まり、頭しか見えない。
      for (const lateral of railLaterals) addRail("track-trace-rail-body", bodyMaterial, first, bedLast, lateral, 1.6);
    }
    // 併用軌道：複線ぶんを1枚の舗装。幅は1969年版の舗装と同じ。
    const pavingFirst = Math.max(first, embeddedIndex);
    if (last > pavingFirst) {
      addRibbon("track-trace-paving", pavingMaterial, pavingFirst, last, -pavingHalfWidthM, pavingHalfWidthM, 4);
    }
    for (const lateral of railLaterals) addRail("track-trace-rail-head", headMaterial, first, last, lateral, 1.7);
  };

  return {
    group,
    update(renderer, visible, trainM, direction) {
      group.visible = visible;
      if (!visible || !Number.isFinite(trainM)) return;
      const ahead = direction >= 0 ? 1 : -1;
      const fromM = Math.max(0, Math.min(trainM - TRACE_BEHIND_M * ahead, trainM + TRACE_AHEAD_M * ahead));
      const toM = Math.min(lengthM, Math.max(trainM - TRACE_BEHIND_M * ahead, trainM + TRACE_AHEAD_M * ahead));
      const first = Math.max(0, Math.floor(fromM / stepM));
      const last = Math.min(count - 1, Math.ceil(toM / stepM));
      if (first !== shown[0] || last !== shown[1]) {
        shown = [first, last];
        fadeAt = (d) => {
          const along = (d - trainM) * ahead;
          const front = THREE.MathUtils.clamp((TRACE_AHEAD_M - along) / TRACE_FADE_AHEAD_M, 0, 1);
          const back = THREE.MathUtils.clamp((TRACE_BEHIND_M + along) / TRACE_FADE_BEHIND_M, 0, 1);
          return Math.min(front, back);
        };
        rebuild(first, last);
      }
    },
  };
}

// ---------------------------------------------------------------------------
// B1. enclosure veil

/** 膜の色。殻の地色（0x4a4a47）より明るく、空に寄せた冷たい灰。 */
const VEIL_COLOR = 0xdfe7ee;
/** 壁の不透明度。中にいるときの外の見えやすさを優先して低く取る。 */
const VEIL_OPACITY = 0.1;
/**
 * 透けるだけだと「建物の中」ではなく「霧の中」に見える（2026-10-28「Bは建物感も
 * ほしい」）。建物らしさは2つで出す。
 *
 * 1. 頭の上の床・天井は濃く残す。壁は透けたまま。外の渋谷は横に見えるので
 *    見通しは落ちず、「上に建物が載っている」ことが分かる。判定は面の向き
 *    （水平）とカメラより上か、の2つで、殻の天井にも歩行者デッキの床裏にも効く。
 * 2. 外壁の実写を薄く残す。無地の膜だと何の建物かが消える。看板と窓が
 *    うっすら透けると、どの棟の中を通っているかが分かる。中からは外壁を
 *    裏から見ることになるので文字は裏返る——壁越しに見ている、という読みの
 *    ままにしてある。
 */
const VEIL_CEILING_OPACITY = 0.25;
const VEIL_CEILING_COLOR = 0xe6e3dc;
/** 実写のある外壁の不透明度。無地の膜より少し濃くしないと写真が読めない。 */
const VEIL_PHOTO_OPACITY = 0.2;
/**
 * 軌道が中を通る棟を、外の離れた所から見るときの壁の濃さ（2026-11-16）。膜の濃さは
 * 中から外を見通すために決めた値（無地0.1・実写0.2）で、カメラが外で遠いときも同じだと、
 * 電車が中に居るあいだ棟がほとんど消え、俯瞰や地上の定点からマークシティがどの棟か
 * 読めなかった。カメラが外接箱から `VEIL_FAR_NEAR_M` より近ければ今のまま、
 * `VEIL_FAR_FAR_M` で濃くなりきる。中の電車はこの濃さの残り（約4分の1）で透けて見える。
 * 今の濃さと 0.75 を、南西の高い所（地上80 m）からの俯瞰で並べ、作者が 0.75 を選んだ。
 *
 * 離れるほど、膜の明るい色・階の線も引いて、写真と日なた・日陰を残す（作者 2026-12-24
 * 「テクスチャが残るが透けた感じも良かった」）。膜の色と階の線は、中に居ることを読ませる
 * ための物で、遠くから見ると棟が白い線の束になり、写真が読めない。
 */
const VEIL_FAR_OPACITY = 0.75;
const VEIL_FAR_NEAR_M = 10;
const VEIL_FAR_FAR_M = 120;
/** 実写を膜の色へ寄せる割合。暗い外壁が暗いまま残ると視界をふさぐ。 */
const VEIL_PHOTO_TINT = 0.3;

/**
 * B6. 階ごとの光の線（2026-10-28）。照明パネルの天井は地下鉄の駅に見えて、
 * いまどこを走っているかを取り違えさせる（同日「照明パネルは変、地下鉄っぽい」）。
 * 建物らしさは天井ではなく壁で出す：外壁の膜に、床の高さごとに細い線を引き、
 * 線のすぐ下を薄く光らせる（上の階の天井の明かりが壁を洗う）。冷たい白にするのは、
 * 暖色だと「古い屋内」に沈むから。
 *
 * PLATEAUの棟は中の床を持たないので、床の高さは棟の足元（地盤）から棟ごとの
 * 階高で割る（`register` に渡す。実測高 ÷ 地上階数）。斜面に建つ棟は、下の
 * 何階かの床の標高を宣言で渡し（`levelsM`）、その上を階高で割る。床は水平。線はB5の稜線と同じ色の
 * 1 pxで、外形の折れ目と同じ線の仲間として読ませる（同日「細めのシャープ、
 * 外観稜線と一致」）。壁（水平でない面）だけに引き、デッキ・高架には引かない。
 */
/** 線の太さ [px]。距離によらず一定。 */
const FLOOR_LINE_PX = 1.1;
const FLOOR_LINE_ALPHA = 0.75;
/** 線の下に光がにじむ深さ [m] と、その濃さ。 */
const FLOOR_GLOW_M = 1.4;
const FLOOR_GLOW_COLOR = 0xe8f1ff;
const FLOOR_GLOW_ALPHA = 0.22;
/** 宣言できる床の標高の数（足元を含む）。 */
const FLOOR_LEVEL_SLOTS = 6;

/** 棟の床。`levelsM` は足元から昇順の床の標高で、最後の床から上は `heightM` ごと。 */
export interface VeilFloors {
  heightM: number;
  levelsM: readonly number[] | null;
}

/** 出入りのフェード時間 [s]。 */
const VEIL_FADE_S = 0.45;
/** 殻と外皮の当たりを同じ面と見なす距離の差 [m]。 */
const SAME_FACE_M = 0.01;
/** 中かどうかを調べる間隔 [s]。光線2本×近くの数棟なので軽いが、毎frameは要らない。 */
const VEIL_PROBE_INTERVAL_S = 0.2;
/**
 * 中にいるあいだ、一緒に膜にする範囲 [m]（外接箱からの距離）。渋谷の駅ビルは
 * 何棟もの建物と歩行者デッキがひと続きになっていて、入った1棟だけを薄くしても
 * 隣の棟とデッキの壁が視界を閉じたままになる（起点：右4 mにデッキの側壁）。
 */
const VEIL_NEIGHBOUR_M = 40;
/** 電車がめり込んだかを調べる高さ [m]（レール面から。車体の中ほど）。 */
const TRAIN_PROBE_ABOVE_RAIL_M = 2;
/**
 * 軌道が中を通る棟を膜へ移しはじめる距離と、膜になりきる距離 [m]（外接箱から）。
 * 40 km/h（約11 m/s）で走ると約4.5秒かけて移る。運転席から見て、入口の手前で
 * もう中の線路が透けて見えている距離にする。
 */
const APPROACH_FAR_M = 60;
const APPROACH_NEAR_M = 10;
/** 外接箱からの距離での膜の効き（0〜1）。 */
export function approachAmount(distanceM: number) {
  const x = THREE.MathUtils.clamp((APPROACH_FAR_M - distanceM) / (APPROACH_FAR_M - APPROACH_NEAR_M), 0, 1);
  return x * x * (3 - 2 * x);
}

/**
 * B5. 膜だけだと、外がよく見えるかわりに「建物の中に居る」ことが読めなくなる
 * （不透明度0.1では、壁の在りかが霧と見分けられない）。形の折れ目だけを細い線で
 * 残す。面は透けたまま、箱の輪郭と階の段が分かる。
 */
const EDGE_COLOR = 0xf4f8fb;
const EDGE_OPACITY = 0.6;
/** 手前の壁（膜）の向こうに隠れた稜線の不透明度。箱の奥行きと重なりを読ませる。 */
const EDGE_HIDDEN_OPACITY = 0.2;
/**
 * 手前の稜線は、隠れた稜線（全部の稜線を引く）の上に重ねて引く。重ねた濃さが
 * `EDGE_OPACITY` になる不透明度。
 */
const EDGE_FRONT_OPACITY = 1 - (1 - EDGE_OPACITY) / (1 - EDGE_HIDDEN_OPACITY);
/** 稜線の太さ [px]。WebGPU の LineBasicMaterial は1px固定なので、太線で描く。 */
const EDGE_PX = 3;
/** これより緩い折れ目は線にしない [deg]。PLATEAUの壁は三角形に割られているので、同一平面の継ぎ目を拾わない値。 */
const EDGE_THRESHOLD_DEG = 30;
/**
 * 膜を描く順。奥行きだけを書く面（3.9）のあと、稜線（4）の前。先に棟の
 * いちばん手前の面の奥行きを書いておくので、膜はその1枚だけが描かれ、
 * 奥の面・柱・桁の膜は重ならない（重なった所だけ濃くなり縞に見えていた）。
 */
const VEIL_RENDER_ORDER = 3.95;

interface VeilPart {
  mesh: THREE.Mesh;
  original: THREE.Material | THREE.Material[];
  /** 元の材質と同じ並び（グループごとの材質）。 */
  veil: VeilMaterial | VeilMaterial[];
  /** 効ききったときの壁・天井の不透明度。 */
  wall: number;
  ceiling: number;
  /** B6の階の線を引くか。 */
  floors: boolean;
  /** 元の描く順。膜のあいだだけ `VEIL_RENDER_ORDER` にする。 */
  renderOrder: number;
}

interface Veiled {
  parts: VeilPart[];
  /** 膜の効き（0 = 元の材質、1 = 膜）。フェード込み。 */
  amount: number;
  /** 影を落とす元の設定。品質切替で書き換わるので、膜にする瞬間に控える。 */
  castShadow: boolean | null;
  box: THREE.Box3;
  /** 中を判定できる棟（外皮と内側の殻）。デッキ・高架は持たない。 */
  shell: { exterior: THREE.Mesh; interior: THREE.Mesh } | null;
  inside: boolean;
  /** 電車がめり込んでいる（軌道が通る棟ではないのに、電車の車体の中ほどが殻の中にある）。 */
  trainInside: boolean;
  /**
   * 軌道が中を通る棟（`portal`）。カメラか電車が近づくほど、外から見たままの姿から
   * 膜へ移す（`APPROACH_FAR_M` → `APPROACH_NEAR_M`）。ほかの棟は中に入ったときだけ膜にする。
   */
  approach: boolean;
  /** いつも膜（1969年の建物を2025年版に残す、ghost-1969）。視点・スイッチ・距離によらない。 */
  pinned: boolean;
  /** 軌道が通る棟を、外の離れた所から見ている割合（0 = 近いか中、1 = `VEIL_FAR_FAR_M` より遠い）。 */
  far: number;
  /**
   * B5の稜線。初めて膜にするときに作る（全棟ぶんを先に作ると重い）。
   * `back` は全部の稜線を薄く（隠れた稜線の濃さ）、`front` は手前に見えている
   * 稜線だけをその上に重ねる。`depth` は膜より先に棟の奥行きだけを書く（色は
   * 書かない）——膜は奥行きを書かないので、これが無いと手前と奥の稜線を
   * 見分けられず、膜も何枚も重なる。
   */
  edges: { front: THREE.Object3D; back: THREE.Object3D; depth: THREE.Mesh; materials: THREE.Material[] } | null;
}

/** 稜線の描けた割合と濃さ、膜の濃さ（どれも 0〜1）。 */
export interface PinnedLook { lines: number; ink: number; veil: number }
const PINNED_SHOWN: PinnedLook = { lines: 1, ink: 1, veil: 1 };

export interface EnclosureVeil {
  /**
   * 内側の殻を持つ棟を登録する。`approach` は軌道が中を通る棟（`portal`）で、
   * 近づくほど膜にする。
   */
  register(id: string, exterior: THREE.Mesh, interior: THREE.Mesh, floors: VeilFloors, approach?: boolean, pinned?: boolean): void;
  /** 中に入る対象ではないが、中にいるあいだ一緒に薄くする構造物（デッキ・高架）。 */
  registerNeighbour(id: string, mesh: THREE.Mesh): void;
  unregister(id: string): void;
  /**
   * `subject` は電車の位置（レール面）。`approachActive` は軌道が中を通る棟を近づくほど
   * 膜にするかで、`sightAidsFor` の portal（画面の「線画」）。カメラが中に入った棟と、
   * 電車がめり込んだ棟は、これと視点によらず膜にする（2026-11-08 作者）。切ると、
   * 中にいるのに無地の殻が画面を埋めるか、電車が壁に埋まるだけで、見せ方にならない。
   */
  /** `pinned`：いつも膜の棟（1969年の玉電ビル）の見せ方。開いた直後の画（openingFilm.ts）だけが変える。 */
  update(cameraPosition: THREE.Vector3, approachActive: boolean, dtS: number, subject?: THREE.Vector3, pinned?: PinnedLook): void;
  /** いま中にいる棟のid（計測・確認用）。 */
  insideIds(): string[];
  /** 膜になっているもののid（計測・確認用）。 */
  veiledIds(): string[];
}

type VeilMaterial = THREE.MeshStandardMaterial & {
  userData: { startColour: THREE.Color; uniforms: { veilUnlit: { value: number }; veilCeiling: { value: number }; veilTint: { value: number }; veilTintColour: { value: THREE.Color }; veilCeilingColour: { value: THREE.Color }; veilLevels: { value: number[] }; veilLevelCount: { value: number }; veilFloors: { value: number }; veilFloorM: { value: number } } };
};

/**
 * 膜の材質。`map` があれば外壁の実写を貼る。面ごとに、水平でカメラより上の
 * 面（天井・床裏）は `veilCeiling` の濃さと色、それ以外は `opacity`。
 * 面の向きは位置の微分から取る（PLATEAUの形に法線が無い棟もある）。
 *
 * 光の当たり方は `veilUnlit` で、元の外皮と同じ照らされ方（0）から、光に
 * よらない明るい膜（1）へ移す。外から近づく棟は元の姿から膜へ続けて変わるので、
 * 膜へ差し替えた瞬間に明るさが跳ばないよう、はじめは元と同じに照らす。
 * `startColour` は膜へ移る前の色（元の外皮の色）。
 */
const makeVeil = (side: THREE.Side, map: THREE.Texture | null, startColour: THREE.Color): VeilMaterial => {
  const material = new THREE.MeshStandardMaterial({
    color: map ? 0xffffff : VEIL_COLOR,
    map,
    roughness: 0.85,
    metalness: 0.02,
    transparent: true,
    opacity: VEIL_OPACITY,
    depthWrite: false,
    side,
    fog: true,
  }) as VeilMaterial;
  material.userData.startColour = startColour.clone();
  const uniforms = {
    veilUnlit: { value: 1 },
    veilCeiling: { value: VEIL_CEILING_OPACITY },
    veilTint: { value: 0 },
    veilTintColour: { value: new THREE.Color(VEIL_COLOR) },
    veilCeilingColour: { value: new THREE.Color(VEIL_CEILING_COLOR) },
    veilLevels: { value: new Array<number>(FLOOR_LEVEL_SLOTS).fill(0) },
    veilLevelCount: { value: 1 },
    veilFloors: { value: 0 },
    veilFloorM: { value: 3.3 },
    veilLineColour: { value: new THREE.Color(EDGE_COLOR) },
    veilGlowColour: { value: new THREE.Color(FLOOR_GLOW_COLOR) },
  };
  material.userData.uniforms = uniforms;
  hooks().applyVeilNodes(material, uniforms, {
    lineHalfPx: FLOOR_LINE_PX / 2, glowM: FLOOR_GLOW_M, glowAlpha: FLOOR_GLOW_ALPHA, lineAlpha: FLOOR_LINE_ALPHA,
  });
  return material;
};

const firstMap = (material: THREE.Material) => (material as THREE.MeshStandardMaterial).map ?? null;
const colourOf = (material: THREE.Material) => (material as THREE.MeshStandardMaterial).color ?? new THREE.Color(VEIL_COLOR);

/** 元の材質の並びに合わせて膜を作る。 */
const veilsFor = (original: THREE.Material | THREE.Material[], side: THREE.Side, photo: boolean) => (
  Array.isArray(original)
    ? original.map((material) => makeVeil(side, photo ? firstMap(material) : null, colourOf(material)))
    : makeVeil(side, photo ? firstMap(original) : null, colourOf(original))
);
const eachVeil = (veil: VeilMaterial | VeilMaterial[], fn: (material: VeilMaterial) => void) => {
  if (Array.isArray(veil)) veil.forEach(fn);
  else fn(veil);
};

/**
 * 膜にしているあいだ影を止めている印（mesh の userData）。影を落とす物を揃える
 * `syncShadowCasters`（renderPipeline.ts）は、影を受ける物に影も落とさせるので、
 * 印が無いと0.5秒ごとに1 frame だけ膜の棟が影を落とす。渋谷の駅ビルでは軌道が
 * 中を通るので、その1 frame は画面の地面がみな影になり、2025年版の運転台で
 * 0.5秒おきに暗く瞬いていた（2026-11-08、Android・iPhone）。
 */
export const SHADOW_CAST_HELD = "shadowCastHeldByVeil";

export function createEnclosureVeil(): EnclosureVeil {
  const records = new Map<string, Veiled>();
  const raycaster = new THREE.Raycaster();
  const up = new THREE.Vector3(0, 1, 0);
  const down = new THREE.Vector3(0, -1, 0);
  const shellColour = new THREE.Color(0x4a4a47);
  const veilColour = new THREE.Color(VEIL_COLOR);
  const white = new THREE.Color(0xffffff);
  let probeClock = 0;
  const trainProbe = new THREE.Vector3();

  // 殻の裏面（BackSide）に当たり、外皮の表面には当たらない向き。
  // 光線は元の材質の面の向きで当てる。膜にしているあいだは外皮も裏面向きに
  // なるので、そのまま当てると殻と同じ面に当たって「外」と判定し、膜が
  // 表と裏を行き来する。
  const hitsShellFirst = (record: Veiled, origin: THREE.Vector3, direction: THREE.Vector3) => {
    const shell = record.shell;
    if (!shell) return false;
    const current = record.parts.map((part) => part.mesh.material);
    for (const part of record.parts) part.mesh.material = part.original;
    try {
      raycaster.set(origin, direction);
      raycaster.far = 400;
      const hits = raycaster.intersectObject(shell.interior, false);
      if (!hits.length) return false;
      // 外皮の表面が殻より手前にあれば、それは別の張り出しの外から見ている。
      // 同じ距離なら中。PLATEAU の棟は箱を積んだ形が多く、下の箱の屋根と上の
      // 箱の床裏が同じ高さで重なる。そこで「外」と取ると、中にいるのに膜に
      // ならず、殻の暗い内側が画面を埋めていた（2026-11-02、駅ビル低層部 b-27afc0e5）。
      const front = raycaster.intersectObject(shell.exterior, false);
      return !front.length || front[0].distance > hits[0].distance - SAME_FACE_M;
    } finally {
      record.parts.forEach((part, i) => { part.mesh.material = current[i]; });
    }
  };

  const edgeMaterial = (opacity: number): THREE.Material => {
    const material = hooks().createEdgeLineMaterial(EDGE_COLOR, EDGE_PX);
    material.transparent = true;
    material.opacity = opacity;
    material.depthWrite = false;
    return material;
  };
  const depthOnly = new THREE.MeshBasicMaterial({
    colorWrite: false, depthWrite: true, transparent: true, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
  });
  /** 稜線を低い順に並べる。いつも膜の棟は、下から描き上がる（openingFilm.ts）。 */
  const sortUpward = (points: Float32Array) => {
    const lines = Array.from({ length: points.length / 6 }, (_, i) => points.slice(i * 6, i * 6 + 6));
    lines.sort((a, b) => a[1] + a[4] - b[1] - b[4]).forEach((line, i) => points.set(line, i * 6));
  };
  const edgesFor = (record: Veiled) => {
    if (record.edges) return record.edges;
    const owner = record.parts[0].mesh;
    const outline = new THREE.EdgesGeometry(owner.geometry, EDGE_THRESHOLD_DEG);
    if (record.pinned) sortUpward(outline.getAttribute("position").array as Float32Array);
    const geometry = new LineSegmentsGeometry().fromEdgesGeometry(outline);
    outline.dispose();
    // 稜線ごとに不透明度を変えるので材質は棟ごと。
    const materials = [edgeMaterial(EDGE_FRONT_OPACITY), edgeMaterial(EDGE_HIDDEN_OPACITY)];
    const [front, back] = materials.map((material, i) => {
      const line = new (hooks().NodeLineSegments2)(geometry, material as never) as unknown as THREE.Object3D;
      line.name = `${owner.name}-veil-edges-${i ? "back" : "front"}`;
      line.raycast = () => {};
      line.castShadow = false;
      line.frustumCulled = false;
      // 隠れた稜線は棟の奥行きを書く前（3.85）に全部引き、不透明な物（電車・
      // 運転台）にだけ隠させる。`GreaterDepth` で「膜より奥」を選ぶと、運転台の
      // ように膜より手前にある物の上にも線が出る。手前の稜線は膜のあと（4）。
      line.renderOrder = i ? 3.85 : 4;
      owner.add(line);
      return line;
    });
    const depth = new THREE.Mesh(owner.geometry, depthOnly);
    depth.name = `${owner.name}-veil-depth`;
    depth.raycast = () => {};
    depth.castShadow = false;
    depth.renderOrder = 3.9;
    owner.add(depth);
    owner.updateMatrixWorld(true);
    record.edges = { front, back, depth, materials };
    return record.edges;
  };

  /** 稜線を、先頭から `amount` の分だけ描く。 */
  const drawLines = (line: THREE.Mesh, amount: number) => {
    const geometry = line.geometry as THREE.InstancedBufferGeometry;
    const total = geometry.getAttribute("instanceStart").count;
    geometry.instanceCount = amount >= 1 ? total : Math.floor(total * amount);
  };

  const apply = (record: Veiled, pinned = PINNED_SHOWN) => {
    // いつも膜の棟は、線と膜を別々に出し入れする。
    const shown = record.amount;
    const t = record.pinned ? pinned.veil : shown;
    if (record.edges) for (const part of [record.edges.front, record.edges.back, record.edges.depth]) part.visible = shown > 0.001;
    // いつも膜の棟は、膜に替わる前の姿を持たない。消えているあいだは描かず、濃さだけで浮かばせる。
    if (record.pinned && record.shell) record.shell.exterior.visible = shown > 0.001;
    if (shown <= 0.001) {
      if (record.castShadow === null) return;
      for (const part of record.parts) {
        part.mesh.material = part.original;
        part.mesh.renderOrder = part.renderOrder;
        part.mesh.castShadow = record.castShadow && part.mesh === record.parts[0].mesh;
        delete part.mesh.userData[SHADOW_CAST_HELD];
      }
      record.castShadow = null;
      return;
    }
    if (record.castShadow === null) record.castShadow = record.parts[0].mesh.castShadow;
    for (const part of record.parts) {
      // 影も落とさない。膜にした建物が軌道を暗く塗ったままだと、トンネルの
      // 中から明るい外を覗く絵になる。
      part.mesh.castShadow = false;
      part.mesh.userData[SHADOW_CAST_HELD] = true;
      part.mesh.material = part.veil;
      part.mesh.renderOrder = VEIL_RENDER_ORDER;
      // 入る瞬間は殻の地色・濃さから、効ききったら明るい膜へ。
      // 外皮の膜は片面だけ。両面にすると壁1枚が2層になり、駅ビルのように
      // 何枚も重なるところで前が灰色の壁に戻る（実測：起点の前方）。中にいる棟は
      // 裏面（内から見た壁と天井）、隣の棟は表面（外壁と張り出しの床裏）。
      const side = part.mesh === record.shell?.exterior ? (record.inside ? THREE.BackSide : THREE.FrontSide) : null;
      // 中へ入って膜にする棟は、殻の地色・濃さから始める（中から見えていたのは殻）。
      // 外から近づいて膜にする棟（`approach`）は、外から見たままの外皮から始め、
      // 殻は外皮の陰にあって見えないので0から始める。
      const fromOutside = record.approach && !record.inside;
      const isShell = part.mesh === record.shell?.interior;
      const start = fromOutside ? (isShell ? 0 : 1) : 0.9;
      const isExterior = part.mesh === record.shell?.exterior;
      const wall = isExterior ? THREE.MathUtils.lerp(part.wall, VEIL_FAR_OPACITY, record.far) : part.wall;
      // 外の離れた所からは、写真と日なた・日陰を残した透ける建物にする（VEIL_FAR_OPACITY の注）。
      const drawn = isExterior ? t * (1 - record.far) : t;
      eachVeil(part.veil, (veil) => {
        if (side !== null) veil.side = side;
        veil.opacity = record.pinned ? wall * t : THREE.MathUtils.lerp(start, wall, t);
        veil.userData.uniforms.veilUnlit.value = record.pinned ? 1 : drawn;
        veil.userData.uniforms.veilCeiling.value = THREE.MathUtils.lerp(start, part.ceiling, t);
        veil.userData.uniforms.veilFloors.value = part.floors ? (record.pinned ? 1 : drawn) : 0;
        if (veil.map) {
          veil.color.copy(fromOutside ? white : shellColour).lerp(white, t);
          veil.userData.uniforms.veilTint.value = VEIL_PHOTO_TINT * drawn;
        } else {
          veil.color.copy(fromOutside ? veil.userData.startColour : shellColour).lerp(veilColour, record.pinned ? 1 : drawn);
        }
      });
    }
    const edges = edgesFor(record);
    edges.materials[0].opacity = EDGE_FRONT_OPACITY * (record.pinned ? pinned.ink : t);
    edges.materials[1].opacity = EDGE_HIDDEN_OPACITY * (record.pinned ? pinned.ink : t);
    if (record.pinned) drawLines(edges.front as THREE.Mesh, pinned.lines);
  };

  const remove = (id: string) => {
    const record = records.get(id);
    if (!record) return;
    record.amount = 0;
    apply(record);
    for (const part of record.parts) eachVeil(part.veil, (veil) => veil.dispose());
    if (record.edges) {
      for (const part of [record.edges.front, record.edges.back, record.edges.depth]) part.removeFromParent();
      (record.edges.front as THREE.Mesh).geometry.dispose();
      for (const material of record.edges.materials) material.dispose();
    }
    records.delete(id);
  };

  const isLive = (record: Veiled) => {
    // editionを替えると棟ごと場面から外れる（パークされたeditionの棟）。
    let root: THREE.Object3D = record.parts[0].mesh;
    while (root.parent) root = root.parent;
    return (root as THREE.Scene).isScene === true;
  };

  return {
    register(id, exterior, interior, floors, approach = false, pinned = false) {
      remove(id);
      // 中に入ったかの判定（ray）と稜線が、描いたあとに位置を読む。
      for (const { geometry } of [exterior, interior]) keepArrays(geometry, ["position", "index"]);
      const box = new THREE.Box3().setFromObject(exterior);
      // 宣言が無ければ、階は棟の足元から数える。
      const levels = (floors.levelsM?.length ? floors.levelsM : [box.min.y]).slice(0, FLOOR_LEVEL_SLOTS);
      const exteriorVeil = veilsFor(exterior.material, THREE.FrontSide, true);
      eachVeil(exteriorVeil, (veil) => {
        const uniforms = veil.userData.uniforms;
        // 同じ配列の中身を書き換える。TSL の uniformArray はこの配列を指している。
        uniforms.veilLevels.value.fill(0);
        levels.forEach((level, index) => { uniforms.veilLevels.value[index] = level; });
        uniforms.veilLevelCount.value = levels.length;
        uniforms.veilFloorM.value = floors.heightM;
      });
      records.set(id, {
        // 外皮に実写の膜を張り、壁も天井もこれ1枚で受け持つ。殻は同じ形なので
        // 描かない——両方に描くと二重に濃くなる。面の向きは `apply` で決める。
        parts: [
          // いつも膜の棟（1969年の玉電ビル）は写真を持たないので、壁も天井も無地の膜の濃さ。天井を
          // 0.25 にすると、ホームの上の階の下に入る引いた追尾で画面の上半分が白く霞んだ（2026-11-13）。
          { mesh: exterior, original: exterior.material, veil: exteriorVeil, wall: pinned ? VEIL_OPACITY : VEIL_PHOTO_OPACITY, ceiling: pinned ? VEIL_OPACITY : VEIL_CEILING_OPACITY, floors: true, renderOrder: exterior.renderOrder },
          { mesh: interior, original: interior.material, veil: veilsFor(interior.material, THREE.BackSide, false), wall: 0, ceiling: 0, floors: false, renderOrder: interior.renderOrder },
        ],
        amount: pinned ? 1 : 0, castShadow: null,
        box: box.clone().expandByScalar(0.5),
        shell: { exterior, interior },
        inside: false,
        trainInside: false,
        approach,
        pinned,
        far: 0,
        edges: null,
      });
    },
    registerNeighbour(id, mesh) {
      remove(id);
      keepArrays(mesh.geometry, ["position", "index"]); // 稜線が、描いたあとに位置を読む
      records.set(id, {
        parts: [{
          mesh, original: mesh.material, veil: veilsFor(mesh.material, THREE.DoubleSide, true),
          wall: firstMap(Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) ? VEIL_PHOTO_OPACITY : VEIL_OPACITY,
          ceiling: VEIL_CEILING_OPACITY,
          floors: false,
          renderOrder: mesh.renderOrder,
        }],
        amount: 0, castShadow: null,
        box: new THREE.Box3().setFromObject(mesh),
        shell: null,
        inside: false,
        trainInside: false,
        approach: false,
        pinned: false,
        far: 0,
        edges: null,
      });
    },
    unregister: remove,
    update(cameraPosition, approachActive, dtS, subject, pinned = PINNED_SHOWN) {
      probeClock += dtS;
      const probe = probeClock >= VEIL_PROBE_INTERVAL_S;
      if (probe) probeClock = 0;
      // 電車は車体の中ほど（レール面から2 m）で調べる。レール面のままだと、地面と
      // 同じ高さの床の下から当たり、中に居ても外と取る。
      if (subject) trainProbe.copy(subject).y += TRAIN_PROBE_ABOVE_RAIL_M;
      let anyInside = false;
      for (const record of records.values()) {
        if (!isLive(record)) continue;
        // いつも膜の棟（1969年の玉電ビル）は、中に入っても「中」と取らない。取ると周り40 m の
        // 2025年の棟まで膜にし、天井を濃くするので、引いた追尾で画面が白く霞む（2026-11-13）。
        // 中からは稜線だけが見える（膜は表の面だけなので、中から見る壁は描かれない）。
        if (probe && record.shell && !record.pinned) {
          record.inside = record.box.containsPoint(cameraPosition)
            && hitsShellFirst(record, cameraPosition, up)
            && hitsShellFirst(record, cameraPosition, down);
          // 軌道が通る棟は近づくほど膜にする方（`approachActive`）で受け持つ。
          record.trainInside = !record.approach && Boolean(subject)
            && record.box.containsPoint(trainProbe)
            && hitsShellFirst(record, trainProbe, up)
            && hitsShellFirst(record, trainProbe, down);
        }
        anyInside ||= record.inside;
      }
      const step = dtS / VEIL_FADE_S;
      for (const record of records.values()) {
        if (!isLive(record)) continue;
        const near = anyInside && record.box.distanceToPoint(cameraPosition) <= VEIL_NEIGHBOUR_M;
        let target = record.pinned || record.inside || record.trainInside || near ? 1 : 0;
        if (record.approach && approachActive) {
          // カメラと電車の近いほう。運転席では同じ所、追尾・俯瞰では電車が中に居れば
          // カメラが外でも膜にする（外から見て、どの棟の中を走っているかが読める）。
          const distanceM = Math.min(
            record.box.distanceToPoint(cameraPosition),
            subject ? record.box.distanceToPoint(subject) : Number.POSITIVE_INFINITY,
          );
          target = Math.max(target, approachAmount(distanceM));
        }
        record.far = record.approach && !record.inside
          ? THREE.MathUtils.clamp((record.box.distanceToPoint(cameraPosition) - VEIL_FAR_NEAR_M) / (VEIL_FAR_FAR_M - VEIL_FAR_NEAR_M), 0, 1)
          : 0;
        if (record.pinned) {
          record.amount = Math.max(pinned.veil, Math.min(pinned.lines, pinned.ink));
          apply(record, pinned);
          continue;
        }
        const next = target > record.amount ? Math.min(target, record.amount + step) : Math.max(target, record.amount - step);
        // 「線画」を切った（レビュー・点検に入った）ときは、待たずに戻す。
        record.amount = record.approach && !approachActive && target === 0 ? 0 : next;
        apply(record);
      }
    },
    insideIds() {
      return [...records].filter(([, record]) => record.inside).map(([id]) => id);
    },
    veiledIds() {
      return [...records].filter(([, record]) => record.amount > 0).map(([id]) => id);
    },
  };
}
