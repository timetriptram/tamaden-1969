import historicalScenario from "../data/scenarios/tamaden-1969.json" with { type: "json" };
import modernScenario from "../data/scenarios/tamaden-2025.json" with { type: "json" };

/**
 * What each edition's world is made of. Kept here rather than only in the
 * scenario JSON because the two files disagree in shape - the reserved modern
 * scenario has no layers at all - and a union of two JSON imports cannot be
 * read for a field only one of them has. Declaring it explicitly also makes the
 * modern world's emptiness a statement rather than an omission.
 */
const WORLD_LAYERS = Object.freeze({
  [historicalScenario.id]: historicalScenario.worldLayers,
  // streets, terrain and PLATEAU LOD1 buildings. Still not the finished
  // modern world - the elevated structures and the interference
  // treatment are missing, and the layers say so by their absence
  // rather than by a flag.
  [modernScenario.id]: modernScenario.worldLayers,
});

/** 版の id（docs/words-and-names.md の「版」）。id は再現する年。 */
export type EditionId = "1969" | "2025";
const editionId = (value: string): EditionId => {
  if (value === "1969" || value === "2025") return value;
  throw new Error(`知らない版の id: ${value}`);
};

export const WORLD_LIFECYCLE_STATES = ["idle", "loading", "ready", "unloading", "disposed", "error"] as const;
export type WorldLifecycleState = (typeof WORLD_LIFECYCLE_STATES)[number];
export type ScenarioId = typeof historicalScenario.id | typeof modernScenario.id;

// 開いたときは2025年版（2026-11-11 作者）。いまの街の中を1969年の電車が走る絵から入り、
// 年代のボタンで1969年へ戻る。
export const DEFAULT_SCENARIO_ID: ScenarioId = modernScenario.id;
export const SCENARIO_RUNTIME_PROFILES = Object.freeze([
  Object.freeze({
    ...historicalScenario,
    edition: editionId(historicalScenario.edition),
    worldLayers: WORLD_LAYERS[historicalScenario.id],
    shortLabel: "1969 歴史復元",
    representedYearLabel: "1969",
    worldImplementation: "procedural-migration-b05-b07",
  }),
  Object.freeze({
    ...modernScenario,
    edition: editionId(modernScenario.edition),
    worldLayers: WORLD_LAYERS[modernScenario.id],
    shortLabel: "現代 PLATEAU",
    representedYearLabel: "2025",
    // 公開した（2026-09-06）。街路・建物・高架が入り、建物タイルは走行位置に
    // 応じて読むので初回転送が抑えられる。未実装（939m以西の高架、portal）は
    // 隠すのではなくUIに書く。
    worldImplementation: "f01b-streets-buildings-elevated",
  }),
]);

export const scenarioProfile = (id: string) => (
  SCENARIO_RUNTIME_PROFILES.find((profile) => profile.id === id) ?? SCENARIO_RUNTIME_PROFILES[0]
);

/**
 * そのIDのeditionを選べるか。
 *
 * 2026-09-09、**開発モードという概念をやめた**。以前は
 * `developmentOnly` のeditionを `?dev=1` のときだけ選べるようにしていたが、
 * 隠す対象がもう無い。未完成なところは隠すのではなくUIに書く（識別板の
 * 「939m以西の高架は未再現」）という方針に、ゲートは合わない——見えない
 * ものは直しようがないし、指摘ももらえない。存在するeditionは常に選べる。
 */
export const canSelectScenario = (id: string) => (
  SCENARIO_RUNTIME_PROFILES.some((candidate) => candidate.id === id)
);

export type PreservedRuntimeState = Readonly<{
  routeDistanceM: number;
  speedKmh: number;
  cameraMode: string;
  cameraFocalLengthMm: number;
}>;

export function preserveRuntimeState(state: PreservedRuntimeState): PreservedRuntimeState {
  return Object.freeze({
    routeDistanceM: state.routeDistanceM,
    speedKmh: state.speedKmh,
    cameraMode: state.cameraMode,
    cameraFocalLengthMm: state.cameraFocalLengthMm,
  });
}

export const worldSwapLifecycle = (fromId: ScenarioId, toId: ScenarioId) => Object.freeze({
  fromId,
  toId,
  states: Object.freeze<WorldLifecycleState[]>(["unloading", "disposed", "loading", "ready"]),
  abortStaleLoad: true,
  singleResidentWorldEdition: true,
});
