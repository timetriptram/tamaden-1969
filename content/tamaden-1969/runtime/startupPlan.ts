// 起動のあいだに読む物の一覧。電車を組み立てている間に先に取っておくため（startupPrefetch.ts）。
//
// 何を読むかの決まりは、それぞれの層の `wanted` と同じにする（tileStreamer.ts の窓の計算をそのまま使う）。
// ここが外れても画面は変わらない。足りなければ層が自分で取りに行き、余れば読んだ分が無駄になるだけ。

import { type DeviceKind, TRAIN_ASSETS, readsLandmarkAlone } from "./deviceBudget.ts";
import { routeRangeProximity, routeTileWindow } from "./tileStreamer.ts";

/** ファイル（`/tamaden-1969/` から後ろ）ごとの、通信での byte 数と、一緒に使う物（写真・詰めた形。同じフォルダの名前と byte 数）。 */
export type StartupFiles = Record<string, [bytes: number, companions?: [name: string, bytes: number][]]>;

export interface StartupPlanInput {
  distanceM: number;
  /** 読む LOD2 の索引の名前（corridorFabric.ts の `modernLandmarkIndexName`）。 */
  landmarkIndexName: string;
  /** 開いたときの端末の種類（deviceBudget.ts）。1棟ずつ読む棟の範囲が変わる。 */
  deviceKind: DeviceKind;
}

/**
 * 窓の広さ（前後に何枚）。開いたときの視点は追尾で、引いている分だけ1枚広い（createScene.ts の `tileWindow`）。
 * 1枚にすると、足りない分を電車を組み終わってから読み、通信の量も「完了」のあとで増える。
 */
const WINDOW_HALF_WIDTH = 2;
/** 窓で読むタイルの索引。 */
const WINDOW_INDEXES = [
  "modern/streets-index.json", "modern/road-lod3/index.json", "modern/road-area/index.json", "modern/buildings-index.json",
  "historical/streets-index.json", "historical/surface-index.json", "historical/buildings-index.json",
] as const;
const FAR_INDEX = "modern/landmarks-far/index.json";
const ELEVATED_INDEX = "modern/elevated/index.json";
const SINGLE_FILES = ["corridor-runtime-v1.json", "modern/streets-base.json", "modern/ohashi-loop-v1.json", "historical/streets-base.json"] as const;
/** landmarks2025.ts・elevated2025.ts と同じ、索引に無いときの距離。 */
const LANDMARK_APPROACH_M = 300;
const ELEVATED_APPROACH_M = 200;

const folderOf = (path: string) => path.slice(0, path.lastIndexOf("/") + 1);

/** 街より先に要る物：焼いた絵と、組んだ電車（trainAsset.ts）。 */
export function startupFirst(input: StartupPlanInput, files: StartupFiles): string[] {
  return Object.keys(files).filter((path) => path.startsWith("baked/") || path === TRAIN_ASSETS[input.deviceKind].path);
}

/** 中を見ないと先が決まらないので、先に読む索引。 */
export function startupIndexes(input: StartupPlanInput): string[] {
  return [...WINDOW_INDEXES, FAR_INDEX, ELEVATED_INDEX, `modern/landmarks/${input.landmarkIndexName}`];
}

type Ranged = { path: string; routeRangeM: readonly [number, number] };
type TileIndex = { tileLengthM: number; tileCount?: number; tiles: { id: number; path: string }[] };

/** 索引を読んだあとに取りに行く物を、使う順に並べる。小さな物を先に、写真つきの大きな物は近い順。 */
export function startupPlan(input: StartupPlanInput, files: StartupFiles, indexes: ReadonlyMap<string, unknown>): string[] {
  const { distanceM } = input;
  const withCompanions = (path: string) => [path, ...(files[path]?.[1] ?? []).map(([name]) => `${folderOf(path)}${name}`)];
  const windowed = (indexPath: string) => {
    const index = indexes.get(indexPath) as TileIndex | null | undefined;
    if (!index) return [];
    const byId = new Map(index.tiles.map((tile) => [tile.id, tile.path]));
    const count = index.tileCount ?? Math.max(...byId.keys(), -1) + 1;
    return routeTileWindow(distanceM, index.tileLengthM, count, WINDOW_HALF_WIDTH).flatMap((id) => byId.has(id) ? [`${folderOf(indexPath)}${byId.get(id)}`] : []);
  };
  const nearby = (indexPath: string, key: "landmarks" | "structures", reachM: number, reads: (item: Ranged) => boolean = () => true) => {
    const index = indexes.get(indexPath) as Record<typeof key, Ranged[]> | null | undefined;
    return index ? routeRangeProximity(index[key], distanceM, reachM).filter(reads).map((item) => `${folderOf(indexPath)}${item.path}`) : [];
  };
  const landmarkIndex = `modern/landmarks/${input.landmarkIndexName}`;
  const elevatedReach_m = (indexes.get(ELEVATED_INDEX) as { approachM?: number } | undefined)?.approachM ?? ELEVATED_APPROACH_M;
  const landmarkReach_m = (indexes.get(landmarkIndex) as { area?: { approachM?: number } } | undefined)?.area?.approachM ?? LANDMARK_APPROACH_M;
  const plan = [
    ...SINGLE_FILES,
    ...WINDOW_INDEXES.flatMap(windowed),
    ...nearby(ELEVATED_INDEX, "structures", elevatedReach_m).flatMap(withCompanions),
    ...windowed(FAR_INDEX).flatMap(withCompanions),
    ...nearby(landmarkIndex, "landmarks", landmarkReach_m, (item) => readsLandmarkAlone(input.deviceKind, item)).flatMap(withCompanions),
  ];
  return [...new Set(plan)];
}

/** ファイルごとの通信の byte 数。写真と詰めた形は、それを使うファイルの欄に入っている。 */
export function startupFileBytes(files: StartupFiles): Map<string, number> {
  const bytes = new Map<string, number>();
  for (const [path, [own, companions]] of Object.entries(files)) {
    bytes.set(path, own);
    for (const [name, size] of companions ?? []) bytes.set(`${folderOf(path)}${name}`, size);
  }
  return bytes;
}
