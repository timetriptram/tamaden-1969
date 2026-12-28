// 配るデータ（public/tamaden-1969/）の URL に、中身の印を付ける。
//
// 印はフォルダごとで、組み立てるときに中身から作る（build/data-manifest-vite-plugin.ts）。`public/_headers` が
// `/tamaden-1969/` の下を7日持たせるので、**印の無い URL で読むと、差し替えた後も古い物が残る**。
// データを読む所は、必ずここを通す（tileFetch.ts・compressedTextures.ts は中で通している）。

/** フォルダ（`/tamaden-1969/` から後ろ。直下は空の字）ごとの印。 */
export type DataVersions = Readonly<Record<string, string>>;

export const DATA_ROOT_URL = "/tamaden-1969/";

declare const __DATA_VERSIONS__: DataVersions | undefined;
/** node で動かすテストでは空（印を付けない）。 */
export const DATA_VERSIONS: DataVersions = typeof __DATA_VERSIONS__ === "undefined" ? {} : __DATA_VERSIONS__;

export function dataUrl(url: string, versions: DataVersions = DATA_VERSIONS): string {
  if (!url.startsWith(DATA_ROOT_URL) || url.includes("?")) return url;
  const path = url.slice(DATA_ROOT_URL.length);
  const version = versions[path.slice(0, Math.max(0, path.lastIndexOf("/")))];
  return version ? `${url}?v=${version}` : url;
}
