import vinext from "vinext";
import { defineConfig } from "vite";
import { join } from "node:path";
import { dataManifest, dataVersions } from "./build/data-manifest-vite-plugin";
import { stripProvenance } from "./build/strip-provenance-vite-plugin";
import { workVersion } from "./build/work-version";

// macOS Seatbelt blocks FSEvents, so Codex previews need polling for HMR.
const isCodexSeatbeltSandbox = process.env.CODEX_SANDBOX === "seatbelt";

const localBindingConfig = {
  main: "./worker/index.ts",
  compatibility_flags: ["nodejs_compat"],
};

export default defineConfig(async () => {
  // Keep Wrangler and Miniflare state project-local. These are non-secret tool
  // settings; application environment belongs in ignored `.env*` files.
  process.env.WRANGLER_WRITE_LOGS ??= "false";
  process.env.WRANGLER_LOG_PATH ??= ".wrangler/logs";
  process.env.MINIFLARE_REGISTRY_PATH ??= ".wrangler/registry";

  // Wrangler snapshots its log path while the Cloudflare plugin is imported.
  const { cloudflare } = await import("@cloudflare/vite-plugin");

  const publicDirectory = join(import.meta.dirname, "public");
  return {
    define: {
      __WORK_VERSION__: JSON.stringify(workVersion(import.meta.dirname)),
      // 配る版（build:static）か。作り手の道具の入口を外す。
      __PUBLIC_BUILD__: JSON.stringify(process.env.STATIC_EXPORT === "1"),
      __DATA_VERSIONS__: JSON.stringify(dataVersions(publicDirectory)),
    },
    // データの JSON は、文字列のまま入れて実行のときに読ませる。物の書き方のまま（{ … }）だと、約 0.8 MB の
    // データがモジュールの本体という1つの関数の中身になり、Safari がそれを丸ごと機械語に直していた（16 MB の
    // 作業場が2つ、開いているあいだ残る。2026-12-27）。
    json: { stringify: true, namedExports: false },
    server: isCodexSeatbeltSandbox
      ? { watch: { useFsEvents: false, usePolling: true } }
      : undefined,
    plugins: [
      // 見比べるときだけ STRIP_PROVENANCE=0 で外す。
      ...(process.env.STRIP_PROVENANCE === "0" ? [] : [stripProvenance()]),
      dataManifest(publicDirectory),
      vinext(),
      cloudflare({
        viteEnvironment: { name: "rsc", childEnvironments: ["ssr"] },
        config: localBindingConfig,
      }),
    ],
  };
});
