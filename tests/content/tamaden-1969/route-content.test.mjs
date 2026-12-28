import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const routesDirectory = new URL("../../../content/tamaden-1969/data/routes/", import.meta.url);
const scenariosDirectory = new URL("../../../content/tamaden-1969/data/scenarios/", import.meta.url);
const annotationsDirectory = new URL("../../../content/tamaden-1969/reference/annotations/", import.meta.url);
const readJson = async (relativeUrl) => JSON.parse(await readFile(new URL(relativeUrl, routesDirectory), "utf8"));
const readScenario = async (relativeUrl) => JSON.parse(await readFile(new URL(relativeUrl, scenariosDirectory), "utf8"));
const readAnnotation = async (relativeUrl) => JSON.parse(await readFile(new URL(relativeUrl, annotationsDirectory), "utf8"));

test("route indexは圧縮routeを廃止しPLATEAU統合routeをruntimeへ一意に接続する", async () => {
  const index = await readJson("index.json");
  assert.equal(index.schemaVersion, "0.1.0");
  assert.equal(index.routes.length, 3);
  assert.equal(index.routes.filter((route) => route.runtimeStatus === "active-legacy-deprecated").length, 0);
  assert.equal(index.routes.filter((route) => route.runtimeStatus === "active-provisional-rec2").length, 1);
  for (const entry of index.routes) {
    const route = await readJson(entry.path);
    assert.equal(route.id, entry.id);
    assert.match(route.$schema, /route\.schema\.json$/);
    assert.ok(route.stops.length >= 2);
  }
});

test("渋谷—大橋routeは実長3D線形・不確実度・専用併用境界を保持する", async () => {
  const route = await readJson("tamagawa-shibuya-ohashi-georeferenced.json");
  assert.equal(route.status, "provisional");
  assert.equal(route.coordinateMode, "georeferenced");
  // 2026-08-16のCP-000再較正で1,635.7m→1,684.3m、2026-08-20の渋谷スロート
  // 再traceで1,691.7mへ伸びた
  assert.ok(route.lengthM > 1650 && route.lengthM < 1700);
  assert.equal(route.geometry.sourceCrs, "EPSG:6697");
  assert.equal(route.geometry.runtimeFrame, "tamaden-local-enu-v1");
  assert.equal(route.geometry.interpolation, "segmented");
  // 2026-08-20: 渋谷スロートをCP-T000〜CP-T007へ差し替えた。直線と曲線が
  // 交互に並ぶのは、区間種別をreviewerが打点時に宣言し、継ぎ目を接線点として
  // 解いた結果であり、線形設計そのままの構成になっている。
  assert.deepEqual(route.geometry.horizontalSegments.map(({ interpolation }) => interpolation), [
    // 差し替えたCP-T000〜CP-T006、道玄坂の出口から上通の停留場を過ぎるまでの直線
    "linear", "arc", "linear", "arc", "linear", "arc", "linear",
    // 上通の先のクランクと、大坂上へ戻る円2つ（CP-K01〜CP-K06、2026-12-24）
    "arc", "linear", "arc", "linear", "arc", "arc",
    // CP-R001以降（2026-10-15 F03-R1）：R1245、目黒川R834
    "linear", "arc", "linear", "arc", "linear",
  ]);
  assert.ok(route.geometry.horizontalSegments.every(({ interpolation }) => interpolation !== "catmull-rom"));
  assert.ok(route.geometry.controlPoints.every((point) => point.reconstructionLevel === "REC-2"));
  assert.ok(route.geometry.controlPoints.every((point) => point.horizontalUncertaintyM > 0 && point.verticalUncertaintyM > 0));
  assert.deepEqual(route.alignmentSegments.map((segment) => segment.trackForm), ["exclusive", "shared-street"]);
  assert.equal(route.alignmentSegments[0].endM, route.sharedTrackStartM);
  assert.equal(route.alignmentSegments.at(-1).endM, route.lengthM);
  // 大橋は線の終わり（lengthM）ではなく、その手前の停留場。
  // 場所から投影した距離を持つ。
  const ohashi = route.stops.at(-1);
  assert.equal(ohashi.id, "ohashi");
  assert.ok(ohashi.distanceM < route.lengthM);
  assert.ok(Number.isFinite(ohashi.place.latitudeDeg) && Number.isFinite(ohashi.place.longitudeDeg));
});

test("下高井戸線候補は対象日名称と10停留場を保持し、未確定距離を捏造しない", async () => {
  const route = await readJson("shimotakaido-1969-candidate.json");
  assert.equal(route.historicalName, "下高井戸線");
  assert.equal(route.modernReferenceName, "現・世田谷線");
  assert.equal(route.targetDate, "1969-05-09");
  assert.equal(route.status, "research-candidate");
  assert.equal(route.coordinateMode, "unresolved");
  assert.equal(route.stops.length, 10);
  assert.deepEqual(route.stops.map((stop) => stop.name), [
    "三軒茶屋",
    "西太子堂",
    "玉電若林",
    "松陰神社前",
    "世田谷",
    "上町",
    "宮の坂",
    "玉電山下",
    "玉電松原",
    "下高井戸",
  ]);
  assert.ok(route.stops.every((stop) => stop.distanceM === null));
  for (const name of ["玉電若林", "玉電山下", "玉電松原"]) {
    assert.equal(route.stops.find((stop) => stop.name === name)?.validTo, "1969-05-10");
  }
  assert.equal(route.junctions[0].stopId, "sangenjaya");
  // F03-2b（2026-10-15）：三軒茶屋の分岐は大橋—三軒茶屋routeが持つ
  assert.equal(route.junctions[0].connectsToRouteId, "tamagawa-ohashi-sangenjaya-georeferenced");
});

test("歴史版と現代PLATEAU版scenarioは同じgeoreference契約で年代を分離する", async () => {
  const [index, contentPack] = await Promise.all([
    readScenario("index.json"),
    readFile(new URL("../../../content/tamaden-1969/content-pack.json", import.meta.url), "utf8").then(JSON.parse),
  ]);
  assert.equal(contentPack.schemaVersion, "0.2.0");
  await readFile(new URL("../../../packages/content-schema/scenario.schema.json", import.meta.url), "utf8");
  assert.equal(index.defaultScenarioId, "tamaden-2025");
  assert.equal(index.scenarios.length, 2);

  const scenarios = await Promise.all(index.scenarios.map((entry) => readScenario(entry.path)));
  const historical = scenarios.find((scenario) => scenario.edition === "1969");
  const modern = scenarios.find((scenario) => scenario.edition === "2025");
  assert.ok(historical);
  assert.ok(modern);
  assert.equal(historical.worldProfile.historicalOverlayRequired, true);
  assert.equal(historical.status, "active");
  assert.equal(historical.runtime.selectable, true);
  assert.equal(modern.worldProfile.historicalOverlayRequired, false);
  // 2026-09-06に公開した。年代の分離は routePolicy と worldLayers
  // が守る——公開したのは選べることであって、年代を混ぜることではない。
  assert.equal(modern.status, "active");
  assert.equal(modern.runtime.selectable, true);
  assert.equal(modern.routePolicy.alignmentEdition, "historical-1969");
  // レイヤ目録が現代の層だけを名指し、1969年のレイヤを含まないこと。
  // 2026-09-08に `modern-landmarks`（LOD2実写テクスチャ）を、2026-10-07に
  // `modern-road-lod3`（tran LOD3.0の実測路面）を、2026-12-24に `road-area-2025`（その先の
  // 玉川通りを PLATEAU の道路の区域から作った路面）を追加した。
  assert.deepEqual(modern.worldLayers.map((layer) => layer.builder), ["modern-fabric", "modern-road-lod3", "road-area-2025", "modern-buildings", "modern-elevated", "modern-landmarks"]);
  assert.ok(scenarios.every((scenario) => scenario.routePolicy.alignmentEdition === "historical-1969"));
  assert.ok(scenarios.every((scenario) => scenario.routePolicy.coordinateMode === "georeferenced"));
  assert.ok(scenarios.every((scenario) => scenario.routePolicy.compressedRouteAllowed === false));
  assert.ok(scenarios.every((scenario) => scenario.worldProfile.geospatialBaseMasterIds.includes("REF-GEO-PLATEAU-13113-2025")));
  assert.ok(scenarios.every((scenario) => scenario.worldProfile.geospatialBaseMasterIds.includes("REF-GEO-PLATEAU-13110-2025")));
  assert.ok(scenarios.every((scenario) => scenario.worldProfile.administrativeAreas.some((area) => area.code === "13112" && area.status === "planned")));
});

test("下高井戸線の航空写真coverageは完全性情報を持つがruntime採用を宣言しない", async () => {
  const annotation = await readAnnotation("REF-RTE-SHIMOTAKAIDO-GEOSPATIAL-COVERAGE.json");
  const { coverage, source, storage } = annotation;
  const expectedFiles = (coverage.xRange[1] - coverage.xRange[0] + 1)
    * (coverage.yRange[1] - coverage.yRange[0] + 1);

  assert.equal(annotation.routeId, "shimotakaido-1969-candidate");
  assert.equal(annotation.status, "coverage-acquired-route-not-traced");
  assert.equal(source.provider, "国土地理院");
  assert.match(source.tileUrlTemplate, /^https:\/\/cyberjapandata\.gsi\.go\.jp\/xyz\/ort_old10\//);
  assert.equal(coverage.fileCount, expectedFiles);
  assert.equal(coverage.reusedFileCount + coverage.downloadedFileCount, coverage.fileCount);
  assert.match(coverage.aggregateSha256, /^[a-f0-9]{64}$/);
  assert.equal(storage.repositoryIncludesBinary, false);
  assert.equal(storage.publicBuildIncludesBinary, false);
});

test("下高井戸線の現在線形controlは10駅と複線形状を持つが1969年Masterへ混入しない", async () => {
  const [route, control] = await Promise.all([
    readJson("shimotakaido-1969-candidate.json"),
    readAnnotation("REF-RTE-SHIMOTAKAIDO-CURRENT-CONTROL.geojson"),
  ]);
  const tracks = control.features.filter((feature) => feature.geometry.type === "LineString");
  const stops = control.features.filter((feature) => feature.properties.role === "current-stop-control");

  assert.equal(control.status, "modern-control-not-historical-master");
  assert.equal(control.source.attribution, "© OpenStreetMap contributors");
  assert.equal(control.source.license, "ODbL 1.0");
  assert.equal(tracks.length, 4);
  assert.equal(tracks.reduce((count, feature) => count + feature.geometry.coordinates.length, 0), 705);
  assert.equal(stops.length, 10);
  assert.deepEqual(stops.map((feature) => feature.properties.stopId), route.stops.map((stop) => stop.id));
  assert.deepEqual(stops.map((feature) => feature.properties.historicalCandidateName), route.stops.map((stop) => stop.name));
  assert.ok(control.features.every((feature) => feature.properties.runtimeAdopted === false));
  assert.equal(route.coordinateMode, "unresolved");
  assert.ok(route.stops.every((stop) => stop.distanceM === null));
});

test("下高井戸線10駅のz17航空写真areaは揃うが位置校正済みとは宣言しない", async () => {
  const [route, coverage] = await Promise.all([
    readJson("shimotakaido-1969-candidate.json"),
    readAnnotation("REF-RTE-SHIMOTAKAIDO-STOP-AERIAL-COVERAGE.json"),
  ]);

  assert.equal(coverage.status, "stop-area-coverage-acquired-not-calibrated");
  assert.equal(coverage.seedControlId, "REF-RTE-SHIMOTAKAIDO-CURRENT-CONTROL");
  assert.equal(coverage.tileMatrix.zoom, 17);
  assert.equal(coverage.tileMatrix.uniqueFileCount, 66);
  assert.equal(coverage.tileMatrix.reusedFileCount + coverage.tileMatrix.downloadedFileCount, 66);
  assert.match(coverage.tileMatrix.aggregateSha256, /^[a-f0-9]{64}$/);
  assert.deepEqual(coverage.stationAreas.map((area) => area.stopId), route.stops.map((stop) => stop.id));
  assert.ok(coverage.stationAreas.every((area) => area.files === 9));
  assert.ok(coverage.stationAreas.every((area) => area.xRange[1] - area.xRange[0] === 2));
  assert.ok(coverage.stationAreas.every((area) => area.yRange[1] - area.yRange[0] === 2));
  assert.equal(coverage.storage.repositoryIncludesBinary, false);
  assert.equal(coverage.storage.publicBuildIncludesBinary, false);
  assert.equal(route.coordinateMode, "unresolved");
});

test("下高井戸線centerline draftは実長候補と単調距離を持つがruntime採用しない", async () => {
  const [route, draft] = await Promise.all([
    readJson("shimotakaido-1969-candidate.json"),
    readAnnotation("REF-RTE-SHIMOTAKAIDO-1969-ALIGNMENT-DRAFT.geojson"),
  ]);
  const centerline = draft.features.find((feature) => feature.properties.role === "historical-centerline-draft");
  const stops = draft.features.filter((feature) => feature.properties.role === "historical-stop-position-draft");
  const distances = stops.map((feature) => feature.properties.distanceAlongDraftM);

  assert.equal(draft.status, "historical-alignment-draft-visually-compared");
  assert.equal(centerline.geometry.coordinates.length, 243);
  assert.ok(centerline.properties.lengthM >= 4800 && centerline.properties.lengthM <= 5100);
  assert.equal(centerline.properties.runtimeAdopted, false);
  assert.deepEqual(stops.map((feature) => feature.properties.stopId), route.stops.map((stop) => stop.id));
  assert.ok(distances.every((distance, index) => index === 0 || distance > distances[index - 1]));
  assert.equal(distances.at(-1), centerline.properties.lengthM);
  assert.ok(stops.every((feature) => feature.properties.currentControlOffsetM <= 2));
  assert.ok(stops.every((feature) => feature.properties.uncertaintyM >= 35));
  assert.ok(stops.every((feature) => feature.properties.runtimeAdopted === false));
  assert.equal(route.coordinateMode, "unresolved");
  assert.ok(route.stops.every((stop) => stop.distanceM === null));
});
