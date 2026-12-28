import { defineConfig, globalIgnores } from "eslint/config";
import eslint from "@eslint/js";
import next from "@next/eslint-plugin-next";
import jsxA11y from "eslint-plugin-jsx-a11y";
import react from "eslint-plugin-react";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";

const eslintConfig = defineConfig([
  globalIgnores([
    ".next/**",
    "dist/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  react.configs.flat.recommended,
  react.configs.flat["jsx-runtime"],
  reactHooks.configs.flat["recommended-latest"],
  jsxA11y.flatConfigs.recommended,
  next.configs["core-web-vitals"],
  {
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.node,
        ...globals.serviceworker,
      },
    },
    settings: {
      react: {
        version: "detect",
      },
    },
  },
  {
    // 言葉と名前（docs/words-and-names.md）に合わせて直した古い名前を、もう一度書かないため。
    // 名前の一族を直したコミットで、その一族の古い名前をここへ足す。
    files: ["content/**/*.{ts,tsx,js,mjs}", "tests/**/*.mjs"],
    rules: {
      "id-denylist": [
        "error",
        // 街が生える波 → growthWave
        "eraTransition", "eraTransitionRef", "eraSweepRef", "runEraWave", "withEraGrowth",
        "applyEraGrowthNodes", "EraGrowthUniforms", "wipeFrontM", "wipeFeatherM",
        "sweepOutgoing", "retireOutgoing", "__tamadenEraWave",
        // 版を切り替える → changeEdition
        "applyEdition", "applyEditionRef",
        // 層から見た版 → EditionLayerContext の edition 1つ（generation・attach・followAlong・reach_m・tileWindow・layers）
        "editionGeneration", "addEditionObject", "registerEditionUpdater", "editionReachM", "editionTileWindow",
        "currentEditionLayers",
        // 年代の層の名前は版の年で呼ぶ（modern・historical は版の名前に使わない）。ファイルも layers/*2025.ts・assets1969.ts へ。
        "buildModernFabricLayer", "buildModernBuildingsLayer", "buildModernElevatedLayer", "buildModernLandmarksLayer",
        "buildHistoricalAssetsLayer",
        // 軌道中心間隔 → trackCentreSpacing_m
        "TRACK_SPACING",
        // 電車線 → contactLine（overheadLine.ts → contactLine.ts）。canvas の dataset の overhead* と予算の JSON はデータなのでまだ。
        "createOverheadLine", "OverheadLineLayout", "OverheadLineStats", "OverheadSupport", "planOverheadSupports",
        "OVERHEAD_SPAN_PITCH_M", "OVERHEAD_MIN_SPAN_M", "OVERHEAD_POLE_HEIGHT_M", "OVERHEAD_GHOST_OPACITY", "overheadLineStats",
        "overheadStructureMat", "overheadPortalMat", "overheadGhosts",
        // 他列車 → otherTrain・trainService（oncomingService.ts → trainService.ts、oncomingLod.ts → otherTrainLod.ts）。
        // canvas の dataset の oncoming* と、mesh・読み込みの段の名前の文字列はデータなのでまだ。
        "ONCOMING_CRUISE_KMH", "ONCOMING_CUTOFF_M", "ONCOMING_CYCLE_SECONDS", "ONCOMING_DRAWN_MAX", "ONCOMING_FADE_M",
        "ONCOMING_HEADWAY_S", "ONCOMING_HIDDEN_INTERIOR_MATERIALS", "ONCOMING_LEGS", "ONCOMING_LOD_HYSTERESIS",
        "ONCOMING_LOD_MIN_PX", "ONCOMING_ON_ROUTE_SECONDS", "ONCOMING_POOL_SIZE", "ONCOMING_RENDER_POOL",
        "ONCOMING_SERVICE_ID", "ONCOMING_SERVICE_SOURCE_ID", "ONCOMING_UNIT_COUNT", "ONCOMING_WEIGHT",
        "OncomingDispatchState", "OncomingLodLevel", "OncomingLodRig", "OncomingServiceState", "OncomingStripResult",
        "applyOncomingLod", "createOncomingDispatcher", "createOncomingLodRig", "mergeOncomingBodies",
        "nearestOncoming", "oncomingClockS", "oncomingFarOpacity", "oncomingFarPaints", "oncomingFleet",
        "oncomingLateral", "oncomingLodLevel", "oncomingLodRigs", "oncomingPose", "oncomingService",
        "oncomingServiceStatesAt", "oncomingUnits", "oncomingView", "peekOncoming", "previousOncoming",
        "shownOncoming", "stripOncomingUnit",
        // 安全地帯 → safetyZone（439b45e で直した）。PLATEAU の交通島の island と、build-street-surface.mjs の
        // islandPaths（バス乗り場の中の島）は安全地帯ではないので、ここに入れない。
        "safetyIsland", "safetyIslands", "createSafetyIslands", "safetyIslandDocument", "downSafetyIsland",
        "islandSpan", "islandsByStop", "islandStops", "islandBulgeAt", "aroundIslands", "beyondIslandM",
        "islandOuterM", "gapFromIslandEndM", "islandSlabTexture",
        // 開発モード（2026-09-09 に廃止）。全機能を URL flag 無しで使う。
        "scenarioDevMode", "developmentMode", "developmentOnly",
        // 走っていない年代の先読み → warmTileUrls（窓だけを読む）。年代を丸ごと組んで読むのをやめた。
        "warmOtherEditions", "warmEditionRef",
      ],
    },
  },
  {
    // 材質の差し込みは TSL のノードで載せる（nodeMaterialHooks.ts）。プログラムの鍵はノードの形から
    // 決まる。手で組む customProgramCacheKey は WebGPURenderer では毎 frame 物ごとに呼ばれて重く、
    // 旧来の GLSL 版では鍵に入れ忘れた値で別の材質のプログラムが使い回されて壊れた。
    files: ["content/**/*.{ts,tsx,js,mjs}"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "AssignmentExpression > MemberExpression.left[property.name=/^(customProgramCacheKey|onBeforeCompile)$/]",
          message: "材質の差し込みは TSL のノード（nodeMaterialHooks.ts）で載せる。",
        },
        {
          // 塗り分けの境界と色を二箇所に書いて、扉の白帯がずれた。車体の塗色は材質契約
          // （deha200Materials.ts）から作る。
          selector: "Literal[raw=/^0x(3f7043|d8cba5)$/i]",
          message: "車体の塗色は材質契約（deha200Materials.ts）から作る。直書きしない。",
        },
      ],
    },
  },
]);

export default eslintConfig;
