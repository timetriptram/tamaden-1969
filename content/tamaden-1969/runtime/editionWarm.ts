// 走っていない年代を、いま居る場所の分だけ先に読む。
//
// 年代を切り替えた直後に要るのは、走行位置の前後のタイルと各レイヤの目次
// （index）だけである。それを先に読んでおけば、タッチの端末でも切り替えは
// ネットワークを待たない。全部を先に読むと、1969年版だけを走る人にも2025年版の
// 街が丸ごと届く（2026-10-31の計測で、起動＋20秒の883,492 byteのうち534,566 byte）。
//
// ここは three.js にも場面にも触れない。URLを決めるだけで、読むのは呼ぶ側。

import { routeTileWindow } from "./tileStreamer.ts";

/** 先読みの対象になるレイヤの宣言（`worldLayers.ts` の spec のうち使う欄）。 */
export interface WarmLayerSpec {
  package?: string;
  chunked?: string;
  /** 1969年の回廊の街路・建物のタイルの置き場（`corridorFabricLayer.ts` の `tilesBase`）。 */
  tiles?: string;
}

/**
 * 1969年の回廊のタイルの目次。宣言の `package` は地形の1ファイルで、街路・街路の面・
 * 建物は `tiles` の下に、それぞれ 250 m のタイルと目次で置いてある。
 */
export const HISTORICAL_TILE_INDEX_NAMES = ["streets-index.json", "surface-index.json", "buildings-index.json"] as const;

/** `route-250m` のレイヤの目次。`base` は2枚以上のタイルにまたがる街路で、常に読む。 */
export interface WarmTileIndex {
  tileLengthM: number;
  base?: { path: string };
  tiles: readonly { id: number; path: string }[];
}

/**
 * 先に読むタイルの窓（走行位置のタイルと、前後に何枚）の上限。切り替えたあとの
 * 窓は見ている範囲で広がる（運転席・追尾で1〜2枚）。俯瞰で引いたときの広い窓
 * までは読まない——切り替えたあと、足りない分はふつうに読む。
 */
export const EDITION_WARM_MAX_HALF_WIDTH = 2;

/** 目次そのもの（タイルに分かれていないレイヤはパッケージ全体）。 */
export function warmPackageUrl(layer: WarmLayerSpec): string | null {
  return layer.package ?? null;
}

/**
 * 250 m のタイルに分かれた目次の URL。2025年版は `route-250m` と宣言した層の
 * `package`。1969年の回廊は `tiles` の下の3つ（2026-12-01 まで先読みしておらず、
 * 走りながら初めて1969年へ替えると、窓のタイルを全部その場で取りに行っていた）。
 * 近接で読むもの（`route-proximity`：高架・LOD2の棟）は入れない。
 */
export function warmTileIndexUrls(layer: WarmLayerSpec): string[] {
  if (layer.chunked === "route-250m" && layer.package) return [layer.package];
  if (layer.tiles) return HISTORICAL_TILE_INDEX_NAMES.map((name) => `${layer.tiles}${name}`);
  return [];
}

/**
 * 目次 `indexUrl` のタイルのうち、この走行位置のときに先に読むものの URL。近い順。
 * 近接で読むもの（高架・LOD2の棟）は目次だけにする。LOD2は 1棟で1.5 MBを
 * 超えるものがあり、先に読むと先読みの意味が無くなる。
 */
export function warmTileUrls(indexUrl: string, index: WarmTileIndex | null, routeDistanceM: number, halfWidth: number): string[] {
  if (!index?.tiles?.length) return [];
  const directory = indexUrl.replace(/[^/]+$/, "");
  const byId = new Map(index.tiles.map((tile) => [tile.id, tile]));
  const tiles = routeTileWindow(routeDistanceM, index.tileLengthM, Infinity, Math.min(EDITION_WARM_MAX_HALF_WIDTH, halfWidth))
    .map((id) => byId.get(id))
    .filter((tile): tile is { id: number; path: string } => Boolean(tile))
    .map((tile) => `${directory}${tile.path}`);
  return index.base?.path ? [`${directory}${index.base.path}`, ...tiles] : tiles;
}
