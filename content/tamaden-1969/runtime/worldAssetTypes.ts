import type { AbsolutePlacement } from "./worldPlacement.ts";

/** 桁の下の壁の仕上げ。明るさは、淡い手すり壁の帯に対する比で持つ。 */
export interface ScreenCladding {
  /** ［桁の下端からの深さ m、明るさの比］。深さの順。 */
  shadeByDepthM: Array<[number, number]>;
  /** 細い柱。`postAtM` は1本の位置（床の折れ線の道のり）で、そこから `postPitchM` ごとに立つ。 */
  postAtM: number;
  postPitchM: number;
  postWidthM: number;
  postShade: number;
  note?: string;
}

export type ReconstructionLevel = "REC-1" | "REC-2" | "REC-3";

/**
 * The pre-B12 anchor, kept only as an audit trail on assets that were frozen
 * from a route-relative position rather than re-traced from the aerial photo.
 * Delete it from an asset once its placement carries `source: "aerial-trace"`.
 */
export interface LegacyAnchor {
  distanceM?: number;
  lateralM?: number;
  rotationDeg?: number;
  centerDistanceM?: number;
  centerLateralM?: number;
  frozenAgainstRouteLengthM: number;
  note?: string;
}

export interface WorldAssetBase {
  id: string;
  reconstructionLevel: ReconstructionLevel;
  sourceIds: string[];
  eraValidFromDate: string | null;
  eraValidToDate: string | null;
  /**
   * Absolute local-ENU position. B12 replaced `anchor: { distanceM, lateralM }`
   * here: a building does not move when we re-measure where the track ran, so
   * the route must not be the coordinate authority for one. Route distance is
   * available as a derived value via `routeReferenceFor(placement.x,
   * placement.z)`.
   */
  placement: AbsolutePlacement;
  legacyAnchor?: LegacyAnchor;
  note?: string;
}

/**
 * Local coordinates on every asset below are metres in the placement's own
 * frame: +Z along `placement.headingDeg`, +X to its right-hand side. Use
 * `placeLocal(placement, x, z)` to resolve them; do not re-derive the basis.
 */
export interface BuildingAsset extends WorldAssetBase {
  type: "building";
  footprint: Array<[number, number]> | null;
  heightM: number;
  widthM: number;
  depthM: number;
  use: "commercial" | "residential" | "mixed" | "unknown";
  facadeMaterialId?: string;
}

/**
 * A cross street meeting the line. `placement.headingDeg` is the STREET's own
 * bearing (local +Z runs along the street), not the track's — the pre-B12
 * schema forced every crossing to a right angle with the track, which is one
 * reason the crossings did not line up with the aerial photo.
 */
export interface IntersectionAsset extends WorldAssetBase {
  type: "intersection";
  /** Carriageway width, across the street (local X). */
  crossStreetWidthM: number;
  /** How far the street is modelled either side of the track (local Z). */
  crossStreetExtentM: number;
  crosswalk: boolean;
  signal: "none" | "appearance-only";
}

export interface LandmarkStructureAsset extends WorldAssetBase {
  type: "landmark-structure";
  name: string;
  heightM: number;
  footprint: Array<[number, number]>;
  facadeDetail: "custom-asset" | "custom-texture";
}

/**
 * 駅前の「周辺の鉄道」（銀座線・井の頭線、2026-10-08に作り直した）。
 *
 * 形はすべて絶対座標（runtime frame の x, z）の折れ線で持つ。区間ごとに
 * 航空写真で読んだ線か、玉電の軌道中心（自前の実測）からの横ずれで、OSMの
 * 座標は写さない（ODbLを持ち込まないため。照合にだけ使う）。高さは駅前の
 * 街路面（玉電ビルの1階）からのレール面の高さで、1点ごとか一律。
 * 組み立ては `contextRail.ts`。
 */
export type ContextRailHeights = number | number[];

export interface ContextRailDeck {
  id: string;
  points: Array<[number, number]>;
  railHeightM: ContextRailHeights;
  widthM: number;
  girderDepthM: number;
  parapetHeightM: number;
  /** 0 なら橋脚を立てない。 */
  pierSpacingM: number;
  pierSizeM: number;
  /** 橋脚の列の数（床の縁から1.5 m内側のあいだに等分。既定1＝中心線）。幅の広い駅の高架。 */
  pierRows?: number;
  /**
   * 橋脚を立てない区間（床の折れ線に沿った [fromM, toM]）。下を他の線路が通る所（銀座線が
   * 国鉄の4線をまたぐ所）と、建物の中を抜ける所。
   */
  pierGapsM?: Array<[number, number]>;
  /**
   * 手すりを描かない区間。隣の床と並んで1枚の床になる所（銀座線の高架と車庫の床のあいだ）。
   * `side` は右手が +1。
   */
  parapetGapsM?: Array<{ side: 1 | -1; fromM: number; toM: number }>;
  /** 橋脚の下端（街路面から、既定0）。床の下の地面が街路面より低いところ（国道246の下）。 */
  pierBaseM?: number;
  /** 桁の材料。"metal" なら鉄の桁（宮益坂下のガード）。 */
  girderMaterial?: "metal";
  /** true なら桁の下を地面まで壁で埋める（築堤）。 */
  solidToGround?: boolean;
  /**
   * 桁の下の片側を、縁から少し奥へ下げた暗い壁と、縁に並ぶ柱型で閉じる
   * 区間（床の折れ線に沿った [fromM, toM]）。`side` は右手が +1。
   */
  screenWall?: { side: 1 | -1; fromM: number; toM: number; insetM: number; pilasterPitchM: number; parapetHeightM?: number; cladding?: ScreenCladding; note?: string };
  /** 格子の門形の架線柱を、床の折れ線に沿ってこの間隔で立てる。 */
  portalPitchM?: number;
  /** 格子の門形を、床の折れ線に沿ったこの位置にだけ立てる（`portalPitchM` の代わり）。 */
  portalAtM?: number[];
  /** 桁の上面を砕石の色にする（線路が載る盛土・掘割の床）。 */
  ballastTop?: boolean;
  /**
   * 片側の縁を吹き放しにする区間（床の折れ線に沿った [fromM, toM]）。手すりと
   * 橋脚を描かず、そこに立つ柱・手すり・看板は別に置く。`side` は右手が +1。
   */
  openFrontage?: { side: 1 | -1; fromM: number; toM: number; note?: string };
  /** 床の下へ回廊の地形を下げる（掘割）。地形は2025年のDEMで、この床より高いことがある。 */
  cutTerrain?: boolean;
  /** 片側の高い擁壁（掘割の縁）。床面から `heightM`、折れ線の区間 [fromM, toM]。 */
  sideWall?: { side: 1 | -1; heightM: number; fromM?: number; toM?: number; note?: string };
  /**
   * 頂点ごとの床の縁 [左, 右]（右手が正の横位置）。あれば `widthM` の代わりに使う
   * （構内の出口で細くなる床）。`widthM` はそのうちの最大の幅にしておく。
   */
  edgesM?: Array<[number, number]>;
  note?: string;
}

export interface ContextRailTrack {
  id: string;
  points: Array<[number, number]>;
  railHeightM: ContextRailHeights;
  gaugeM: number;
  /** 折れ線からの横ずれ（複線を1本の線で持つとき）。右手が正。 */
  lateralOffsetM?: number;
  /** 頂点ごとの横ずれ（分岐で開いていく側線）。`lateralOffsetM` に足す。 */
  lateralOffsetsM?: number[];
}

/**
 * 周辺の鉄道の架線。柱の位置は基準の線（`referenceTrack`）に沿った距離で持ち、
 * 横の位置は線路の名前で言う（「この2線のあいだ」「この線の外側へ何 m」）。
 */
export interface ContextRailCatenary {
  referenceTrack: string;
  /** レール面からトロリ線まで。 */
  contactHeightM: number;
  /** トロリ線からちょう架線まで。 */
  systemHeightM: number;
  /** 電線を張る線。 */
  wireTracks: string[];
  supports: Array<
    | {
      kind: "masts";
      fromM: number;
      toM: number;
      pitchM: number;
      /** 1か所に立つ柱の列。`between` は2線の中間、`outside` はその線から `offsetM`（右手が正）。`serves` は腕が届く線。 */
      masts: Array<{ between?: [string, string]; outside?: string; offsetM?: number; serves: string[] }>;
    }
    | {
      kind: "portals";
      /** 門形を立てる位置（基準の線に沿った距離）。 */
      atM: number[];
      /** 梁が渡る線（両端の線の外側へ `marginM` 出した所に柱）。 */
      spans: string[];
      marginM: number;
    }
  >;
  note?: string;
}

export interface ContextRailShed {
  id: string;
  /** どの床の上か、その床の折れ線に沿った区間 [fromM, toM]。`alongTrack` と二者択一。 */
  alongDeck?: string;
  /** 線路に沿って置く（床の中心線がホームと平行でないとき、国鉄の渋谷駅）。区間はその線路の始点から。 */
  alongTrack?: string;
  fromM: number;
  toM: number;
  /** 屋根の中心の横位置（基準の折れ線から、右手が正。既定0）。 */
  lateralM?: number;
  widthM: number;
  heightM: number;
  /**
   * "gable" は浅い切妻、"none" は屋根なし（ホームだけ）。"profile" は `roofProfile` の折れ線で
   * 妻の形を決める（井の頭線の渋谷駅：北の軒から谷へ下がり、谷から棟へ上がって南の軒へ下がる）。
   */
  roof: "ridge" | "flat" | "twin-gable" | "gable" | "profile" | "transverse-vaults" | "none";
  /**
   * `roof: "transverse-vaults"`（カマボコ屋根）の割り。線路と直角に軸を持つ円筒の屋根を、区間の長さを
   * `count` 等分して線路の向きに並べる。`riseM` は軒（`heightM`）から頂までの上がり。`sagM` があれば、
   * 両端の妻に、軒から下へ逆向きの円弧で垂れる幕（深さ `sagM`、色 `screenColorHex`）を張る。
   */
  vaults?: { count: number; riseM: number; sagM?: number; screenColorHex?: string };
  /**
   * `roof: "profile"` の妻の形。[横の割合（0＝右手と反対の軒、1＝右手の軒）, 軒の高さからの上がり m] を
   * 軒から軒へ並べる。上がりが0の内側の点（谷）には柱を1列立てる。
   */
  roofProfile?: Array<[number, number]>;
  /** 屋根の色（既定は灰色）。 */
  roofColorHex?: string;
  /**
   * `roof: "profile"` の、区間の終わり（`toM`）の側の妻の板。屋根の形から下へ、レール面の上 `bottomM` まで
   * 張り、その下は開いた口。`vent` は板の中の小さな角の通気口（横は右手が正、高さはレール面から）。
   */
  endBoard?: { bottomM: number; colorHex: string; vent?: { lateralM: number; centreM: number; sizeM: number } };
  /** 柱の列。"centre" は屋根の中心に1列（既定は両側）。 */
  columns?: "centre";
  /** 壁。"glazed" は鉄骨の枠にガラスの段（無ければ柱だけの吹き放し）。 */
  walls?: "glazed";
  platform?: { widthM: number; heightM: number };
  /** 複数のホーム。`lateralM` は床の折れ線からの横位置（右手が正）。`platform` の代わり。 */
  platforms?: Array<{
    lateralM: number;
    widthM: number;
    heightM: number;
    /**
     * 寄ってくる線路の id。線路に近い側の縁は動かさず、遠い側の縁をその線路の中心から `boundClearanceM`
     * （既定1.55 m）の所に沿わせる（寄ってくる線路に沿って細くなるホーム）。幅は `widthM` を超えない。
     */
    boundTrack?: string;
    boundClearanceM?: number;
  }>;
  note?: string;
}

export interface ContextRailVehicle {
  id: string;
  seriesLabel?: string;
  trackId: string;
  alongM: number;
  lengthM: number;
  widthM: number;
  heightM: number;
  bodyColorHex: string;
  roofColorHex?: string;
}

/**
 * 線路の上に置く編成（形を持つ車両、`eidan2000.ts`）。先頭車の前端が
 * `headAlongM` に来て、編成は線路の始点側へ並ぶ。先頭車は線路の進む向きを
 * 向き、最後尾は後ろ向きの先頭車。
 */
export interface ContextRailTrain {
  id: string;
  model: "eidan-2000";
  trackId: string;
  headAlongM: number;
  cars: number;
  /** 車番（先頭＝渋谷寄りから）。1968年の固定編成表の1本をそのまま持つ。 */
  formation?: string[];
  note?: string;
}

export interface ContextRailAsset extends WorldAssetBase {
  type: "context-rail";
  schema: "traced-lines-v2";
  name: string;
  drivable: false;
  decks: ContextRailDeck[];
  tracks: ContextRailTrack[];
  sheds?: ContextRailShed[];
  vehicles?: ContextRailVehicle[];
  trains?: ContextRailTrain[];
  /** 架線（トロリ線・ちょう架線と、それを持つ柱）。無ければ架線を張らない。 */
  catenary?: ContextRailCatenary;
  /** 地下へ入る端。地形を持たないので、桁の端を地面まで壁で閉じる。 */
  eastPortal?: { at: [number, number]; note?: string };
  westPortal?: { at: [number, number]; note?: string };
  /**
   * 建物の壁の、線路が入る黒い開口（玉電ビルの西の曲面に銀座線が入る所）。`at` は壁の上の
   * 開口の中心、`outward` は壁の外向きの法線。高さは街路面から。
   */
  buildingMouths?: Array<{ at: [number, number]; outward: [number, number]; widthM: number; bottomM: number; topM: number; note?: string }>;
}

export type WorldAsset = BuildingAsset | IntersectionAsset | LandmarkStructureAsset | ContextRailAsset;
