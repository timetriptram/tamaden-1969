// 年代の層（layers/*.ts）が createScene から受け取るもの。createScene が組んだ edition の道具・材質・場面の部品への参照で、
// 状態の置き場所は createScene のまま。途中で変わる値（世代の番号、先読みの距離、今のレイヤ）は関数で読む。
import type { TrafficUpdate } from "../periodTrafficLayer";
import type * as THREE from "three";
import type { StreetRail } from "../roadPaintDrape.ts";
import type { SurfaceDetail } from "../sceneShared";
import type { EnclosureVeil, TrackTrace } from "../modernSightAids";
import type { WorldLayerSpec } from "../worldLayers";
import type { RoadLod3Class } from "../corridorFabric";
import type { IntersectionAsset } from "../worldAssetTypes";

/** withPortalFade の効かせ方。軌道が中を通る棟の扱いは 作業のノート（公開していない）。 */
export type PortalFadeOptions = {
  /** 斜めから見る面を残す濃さ（D）。裏面だけの殻は0。 */
  rimAlpha?: number;
  /** 両面材質の裏側（建物の中から見た壁）の上限。 */
  backFaceAlpha?: number;
  /** 追尾・俯瞰のときだけ効かせる（視線の筒のみ）。軌道が中を通らない建物用。 */
  sightOnly?: boolean;
  /**
   * どの視点でも不透明度をこの値より上げない（既定 1）。1969年の建築限界へ入る首都高の面（phase）は、
   * 電車がその中を通るので、いつも薄く描いたうえで、電車を見る視点では視線の筒でさらに抜く。
   */
  maxAlpha?: number;
};

/**
 * 1969年の建築限界へ入る首都高の面（軌道に立つ橋脚、玉川通りの真ん中の坂。phase）の不透明度の上限。
 * 電車がその中を通るので、どの視点でもこの薄さで描く（作者 2026-11-26）。αブレンドで描いていたころは
 * 床・桁の側面・裏・壁の4枚が重なって 1 − 0.72⁴ ≈ 0.73 まで濃くなり、視線の筒も効かず、電車の影絵だけが
 * 透けて見えた（2026-12-01 作者「丸く広がらずにシルエットだけ透ける」）。今はほかの面と同じ MSAA の
 * サンプルの覆いで透かす。重なっても同じ sample を覆うので、濃さは重なりの数で増えない。
 */
export const EXPRESSWAY_PHASE_ALPHA = 0.28;

/** 層から見た、いま組んでいる版（createScene の editionChange と見ている範囲から作る）。 */
export interface EditionHandle {
  /** いま描いている版の実体の番号。非同期の読み込みが古い世代のものかを見分ける。 */
  generation: () => number;
  /** 層の根を world に掛ける。その間に版が替わっていたら掛けずに false。 */
  attach: (generation: number, object: THREE.Object3D) => boolean;
  /** 走行位置を見る層はこれで登録する。 */
  followAlong: (generation: number, update: (along_m: number) => void) => void;
  /** 先読みする距離。追尾の後ろへの距離と、俯瞰で引いた距離で広がる（cameraControls.ts の `heldReach`）。 */
  reach_m: () => number;
  /** タイルの窓（前後に何枚）。タイル1枚＋見ている範囲ぶん。 */
  tileWindow: (tileLength_m: number) => number;
  /** いまの版が並べる層の一覧。 */
  layers: () => readonly WorldLayerSpec[];
}

/**
 * LOD2 で立っている棟の記録（版の実体ごとに1つ）。同じ棟は LOD1・遠景用・1棟ずつの LOD2 の
 * 3つにあり、立つのは1つだけにする（layers/landmarksFar2025.ts の頭の注）。
 */
export interface Lod2Standing {
  generation: number;
  /** 1棟ずつの LOD2 が立っている棟。遠景用の形から抜く。 */
  ids: Set<string>;
  /** 載っている遠景用のタイルが持つ棟。 */
  farIds: Set<string>;
  /** LOD1 のタイルの組み直し。渡すのは LOD1 から抜く棟（`lod1HiddenIds`）。 */
  tiles: Set<(hidden: ReadonlySet<string>) => void>;
  /** 遠景用のタイルの組み直し。渡すのは `ids`。 */
  farTiles: Set<(hidden: ReadonlySet<string>) => void>;
  timer: number;
}

/** LOD1 から抜く棟：1棟ずつの LOD2 が立っている棟と、遠景用のタイルが載っている棟。 */
export function lod1HiddenIds(standing: Pick<Lod2Standing, "ids" | "farIds">): ReadonlySet<string> {
  if (!standing.farIds.size) return standing.ids;
  const hidden = new Set(standing.farIds);
  for (const id of standing.ids) hidden.add(id);
  return hidden;
}

export interface EditionLayerContext {
  /** いま組んでいる版。層はこれを通して世代を見分け、物を掛け、走行位置を受け取る。 */
  edition: EditionHandle;
  /** 2025年版の軌道の線（TrackTrace）を、描画ループが毎frame進めるよう渡す。 */
  setTrackTrace: (value: { generation: number; trace: TrackTrace } | null) => void;
  renderer: THREE.WebGLRenderer;
  /** GPU で圧縮したまま持つテクスチャ（KTX2）を読む（compressedTextures.ts）。 */
  loadCompressedTexture: (url: string) => Promise<THREE.Texture>;
  groundDetail: SurfaceDetail;
  anisotropy: number;
  enclosureVeil: EnclosureVeil;
  withSurfaceDetail: <T extends THREE.Material>(material: T, detail: SurfaceDetail) => T;
  /** 車道の材質に、日の光の黄みの打ち消しを付ける。 */
  withCarriagewaySun: <T extends THREE.Material>(material: T) => T;
  withRoofSurface: <T extends THREE.Material>(material: T, spec: { map: THREE.Texture; normalMap: THREE.Texture }) => T;
  lod2StandingFor: (generation: number) => Lod2Standing;
  requestLod1Recompose: () => void;
  withPortalFade: (material: THREE.Material, minAlpha?: number | null, options?: PortalFadeOptions) => THREE.Material;
  earthMat: THREE.MeshStandardMaterial;
  /** 2025年版の地面。1969年の軌道を埋めている所が透ける（nodeMaterialHooks.ts の applyBuriedTrackRevealNodes）。 */
  modernEarthMat: THREE.MeshStandardMaterial;
  ballastMat: THREE.Material;
  roadMat: THREE.MeshStandardMaterial;
  elevatedDeckMat: THREE.MeshStandardMaterial;
  elevatedWallMat: THREE.MeshStandardMaterial;
  elevatedCeilingMat: THREE.MeshStandardMaterial;
  elevatedMarkingMat: THREE.MeshStandardMaterial;
  /** 首都高の路面より上の縁の壁（遮音壁・高欄）。 */
  elevatedBarrierMat: THREE.MeshStandardMaterial;
  curbMat: THREE.MeshStandardMaterial;
  roadLod3Mats: Record<RoadLod3Class | "kerb" | "edge", THREE.Material>;
  disposeSubtree: (root: THREE.Object3D) => void;
  asphaltTexture: THREE.Texture;
  asphaltNormalMap: THREE.Texture;
  sidewalkTexture: { map: THREE.CanvasTexture; normalMap: THREE.Texture };
  drapeRoadPaint: () => void;
  /**
   * 電柱と配電線・架線の柱に付けた街灯（utilityLines.ts）。1969年の層が中身を入れ、drapeRoadPaint が
   * 街路の入れ替わりのたびに脇道の口を避けて組み直す。
   */
  utilityLines: {
    group: THREE.Group | null;
    lamps: Array<{ distance: number; lateral: number }>;
    materials: { pole: THREE.Material; hardware: THREE.Material; insulator: THREE.Material; wire: THREE.Material } | null;
    lampGroup: THREE.Group | null;
    lampMaterials: [THREE.Material, THREE.Material] | null;
  };
  CARRIAGEWAY_HALF_M: number;
  /** `southCess` は、道玄坂上の手前の南の犬走り（1969年は掘割の縁まで、2025年はもとの幅）。 */
  carriagewayParts: { southCess?: { historical: THREE.Mesh; modern: THREE.Mesh }; ribbon: THREE.Mesh | null; kerbs: { mesh: THREE.Mesh; lateralFrom: number; lateralTo: number; y: number; startM: number; endM: number }[] };
  continuousEdging: { mesh: THREE.Mesh; kind: "footway" | "kerb"; lateralFrom: number; lateralTo: number; y: number; startM: number; endM: number; material: THREE.Material }[];
  worldRoot: THREE.Group;
  crossStreetSlabs: { asset: IntersectionAsset; slab: THREE.Mesh; material: THREE.Material }[];
  facadeDetail: SurfaceDetail;
  railMat: THREE.MeshStandardMaterial;
  /** 路面に塗る物（車線・横断歩道）と路面に埋めたレール、それを路面の高さへ合わせ直す相手（drapeRoadPaint）。 */
  roadPaint: { lane: THREE.Mesh | null; historical: THREE.Mesh[]; streetRails: StreetRail[]; guardrailParent: THREE.Object3D | null; guardrail: THREE.Mesh | null };
  /** 道路の車を時計に合わせて動かす関数を渡す。 */
  setTrafficUpdate: (update: TrafficUpdate | null) => void;
}
