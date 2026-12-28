// この画面の版（例 20261225-9cb750d）。組み立てるときに vite.config.ts が埋め込む（build/work-version.ts）。
declare const __WORK_VERSION__: string | null;

export const WORK_VERSION: string | null = typeof __WORK_VERSION__ === "undefined" ? null : __WORK_VERSION__;

/** 配る版（`pnpm run build:static`）か。作り手の道具（右上のメニューの「ツール」）を出さない。 */
declare const __PUBLIC_BUILD__: boolean;
export const PUBLIC_BUILD: boolean = typeof __PUBLIC_BUILD__ === "undefined" ? false : __PUBLIC_BUILD__;
