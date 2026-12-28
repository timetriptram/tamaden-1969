import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { enuFromGeo, routeReferenceFor } from "../../../content/tamaden-1969/runtime/worldPlacement.ts";

const contentDirectory = new URL("../../../content/tamaden-1969/", import.meta.url);
const readJson = async (path) => JSON.parse(await readFile(new URL(path, contentDirectory), "utf8"));

// F03-2a（2026-10-15 Review 1）とF03-R1（同日 Review R1）。大坂の
// 旧CP-006から三軒茶屋の先までを1本でtraceし、大橋で切って、手前を走行中の
// 渋谷—大橋routeへ反映し、先を延伸区間のrouteにした。
const proposalPath = "reference/geospatial-derived/tamaden-ohashi-sangenjaya-alignment-proposal.json";

test("大坂—三軒茶屋の線形案は接線連続で、PLATEAU道路区域の中央に写真の分解能で乗る", async () => {
  const proposal = await readJson(proposalPath);
  assert.equal(proposal.status, "approved-r1-applied-running-route");
  assert.equal(proposal.startControlPointId, "CP-006");
  assert.ok(proposal.continuity.worstKinkDeg < 1e-3, `折れ角 ${proposal.continuity.worstKinkDeg}°`);
  assert.ok(proposal.continuity.worstGapM < 1e-3, `隙間 ${proposal.continuity.worstGapM} m`);
  // GEO-GSI-ORT-02 は 0.97 m/px。trace点へのRMSが1画素を超えたら読み直す。
  assert.ok(proposal.fitToTracePoints.rmsM <= 0.97, `RMS ${proposal.fitToTracePoints.rmsM} m`);
  assert.ok(proposal.fitToTracePoints.maxM <= 2.5, `最大 ${proposal.fitToTracePoints.maxM} m`);
  // 全区間が玉川通りの併用軌道。曲線は路面電車として置ける半径に収まる。
  for (const s of proposal.segments.filter((seg) => seg.type === "arc")) {
    assert.ok(s.radiusM >= 150, `R${s.radiusM}`);
  }
});

test("走行中のrouteはCP-R001から先が線形案そのもので、終端CP-010で延伸区間に接線連続でつながる", async () => {
  const proposal = await readJson(proposalPath);
  const route = await readJson("data/routes/tamagawa-shibuya-ohashi-georeferenced.json");
  const extension = await readJson("data/routes/tamagawa-ohashi-sangenjaya-georeferenced.json");
  assert.equal(proposal.routePatch.replacesFromControlPointId, "CP-006");
  const ids = route.geometry.controlPoints.map((cp) => cp.id);
  // 案の最初の曲線（CP-006〜CP-R001）は、2026-12-24 に上通の先のクランクから戻る線に置き換えた。
  assert.deepEqual(ids.slice(ids.indexOf("CP-R001")), proposal.routePatch.controlPoints.slice(1).map((cp) => cp.id));
  for (const g of proposal.routePatch.horizontalSegments.slice(1)) assert.deepEqual(route.geometry.horizontalSegments.find((h) => h.id === g.id), g);
  // F03-R0の測定：大坂で最大約9 m動いた。（クランクを入れる前の線での測り）
  assert.ok(proposal.currentRouteChange.maxShiftM < 10, `${proposal.currentRouteChange.maxShiftM} m`);
  // 測り始めはCP-006（913.8 m）の直後で、そこではまだ離れていない。
  assert.ok(Math.abs(proposal.currentRouteChange.fromRouteM - 913.8) < 0.5);
  assert.ok(proposal.currentRouteChange.profile[0].shiftM < 0.5);
  // 大橋の終端：走行中routeの最後の区間の終わりの向き＝延伸区間の最初の区間の向き
  assert.equal(ids.at(-1), "CP-010");
  assert.equal(extension.geometry.controlPoints[0].id, "CP-010");
  const end = proposal.routePatch.controlPoints.at(-1);
  const start = proposal.extensionPatch.controlPoints[0];
  assert.deepEqual([end.latitudeDeg, end.longitudeDeg, end.tangentDeg], [start.latitudeDeg, start.longitudeDeg, start.tangentDeg]);
});

// 三軒茶屋では軌道が道路の中央から北西へ寄る（2026-12-23 作者。東急フォトミュージアム 品番02088000793 と1963年ごろの空中写真）。
test("三軒茶屋の停留場では、軌道が東急フォトミュージアム 品番02088000793 のとおり北西の縁石に寄り、手前の三宿までは道路の中央を走る", async () => {
  const { roadAreaCentreLateralAt } = await import("../../../content/tamaden-1969/scripts/lib/road-area-centre.mjs");
  const { axisKerbsAt } = await import("../../../content/tamaden-1969/runtime/axisKerbs.ts");
  const { STOPS, SPINE_LENGTH } = await import("../../../content/tamaden-1969/runtime/tamadenRoute.ts");
  const stop = STOPS.find(({ id }) => id === "sangenjaya").distance;
  const island = [stop - 15, stop, stop + 15];
  for (const d of island) {
    // 写真では、複線の中心から北西の歩道の柵まで 5.37 m（5.22〜5.53）。柵は縁石の約0.35 m 奥。
    const { rightM } = axisKerbsAt(d);
    assert.ok(rightM + 0.35 >= 5.22 && rightM + 0.35 <= 5.53, `${d} m：縁石まで ${rightM} m`);
  }
  for (let d = 1690; d <= 3130; d += 50) assert.equal(roadAreaCentreLateralAt(d), 0, `${d} m`);
  // 寄り方は戻らずに増える側で、旧道より外へ行き過ぎない（空中写真の読みは約8 m、±1.5 m）。
  for (let d = 3140; d < SPINE_LENGTH; d += 10) {
    const lateral = roadAreaCentreLateralAt(d);
    assert.ok(lateral > 0 && lateral < 8.5, `${d} m：${lateral}`);
  }
});

test("TRACE-OHASHI-SANGENJAYAが記録され、案と同じscriptから出ている", async () => {
  const proposal = await readJson(proposalPath);
  const traces = await readJson("reference/annotations/REF-RTE-AERIAL-TRACK-TRACE.json");
  const trace = traces.traces["TRACE-OHASHI-SANGENJAYA"];
  assert.ok(trace);
  assert.equal(trace.method, proposal.generatedBy);
  assert.ok(trace.centre.length > 300);
});

// F03-2b（2026-10-15 Review 2承認）。延長区間は別のroute文書で、runtimeには
// まだつながない（F03-4で渋谷—大橋routeのCP-009以降と置き換える）。
test("大橋—三軒茶屋routeは承認した線形と停留場の場所を持ち、runtimeには接続していない", async () => {
  const proposal = await readJson(proposalPath);
  const index = await readJson("data/routes/index.json");
  const route = await readJson("data/routes/tamagawa-ohashi-sangenjaya-georeferenced.json");
  const base = await readJson("data/routes/tamagawa-shibuya-ohashi-georeferenced.json");
  // F03-4（2026-10-16）から運転に接続した。runtimeは渋谷—大橋routeとこのrouteを
  // 1本につなぐ（tamadenRoute.ts）。
  assert.equal(index.routes.find((r) => r.id === route.id).runtimeStatus, "active-provisional-rec2-continues-shibuya-ohashi");
  assert.equal(base.lengthM, 1690.5);
  assert.deepEqual(route.continuesFrom, { routeId: base.id, controlPointId: "CP-010", distanceM: base.lengthM, replacesAfterControlPoint: false });
  assert.deepEqual(route.geometry.horizontalSegments, proposal.extensionPatch.horizontalSegments);
  assert.deepEqual(route.geometry.controlPoints[0], base.geometry.controlPoints.find((cp) => cp.id === "CP-010"));
  // 渋谷からの距離（Review 2の場所を、F03-R1の線形に当て直したもの）。
  // Review 2時点の値（大橋1,691.7、玉電池尻≈2,082、三宿≈2,528、三軒茶屋≈3,307）から1 m以内。
  // 玉電池尻・三宿は2026-10-28に安全地帯の中心へ動かした（2,087.0・2,519.2）。
  // 2026-11-02 に島と横断歩道の間を5 mにし、交差点から4 m離した（2,083.0・2,523.2）。
  // 2026-12-23 に三軒茶屋の手前から線路を北西へ寄せ、三軒茶屋の距離程が3 m 延びた（場所は同じ）。
  // 2026-12-24 に上通の先のクランクで、どれも 2.6 m 減り、同じ日に線路を空撮へ合わせ直して 0.5 m 増えた（場所は同じ）。
  const expected = [["大橋", 1690.5], ["玉電池尻", 2081], ["三宿", 2521.2], ["三軒茶屋", 3308.3]];
  route.stops.forEach((s, i) => {
    assert.equal(s.name, expected[i][0]);
    assert.ok(Math.abs(s.distanceM + route.continuesFrom.distanceM - expected[i][1]) <= 1, `${s.name} ${s.distanceM + route.continuesFrom.distanceM}`);
  });
  assert.ok(route.stops.at(-1).distanceM < route.lengthM - 200, "三軒茶屋の先に駒沢方面の先端がある");
  for (const cp of route.geometry.controlPoints) assert.ok(cp.elevationM > 10 && cp.elevationM < 45, `${cp.id} ${cp.elevationM}`);
  assert.equal(route.alignmentSegments.every((s) => s.trackForm === "shared-street"), true);
});

test("三軒茶屋の分岐・渡り線・先端は、根拠の強さを区別して記録されている", async () => {
  const route = await readJson("data/routes/tamagawa-ohashi-sangenjaya-georeferenced.json");
  const junction = await readJson("reference/annotations/REF-RTE-SANGENJAYA-JUNCTION-REC3.json");
  const sangenjaya = route.stops.find((s) => s.id === "sangenjaya");
  assert.ok(junction.turnout.distanceM < sangenjaya.distanceM, "分岐器は停留場の渋谷側");
  assert.ok(junction.crossover.distanceM < junction.turnout.distanceM);
  // 渡り線は、写真2枚（東急フォトミュージアム 品番02088000708、『よみがえる玉電』46頁）を解いた
  // 約3,132 m。解く条件を変えても 3,131〜3,137 m に収まり、分岐器のすぐ手前には写らない。
  assert.equal(junction.crossover.confidence, "inferred");
  assert.ok(junction.crossover.sourcePhotos.length >= 2);
  const crossoverM = junction.crossover.distanceM + route.continuesFrom.distanceM;
  assert.ok(Math.abs(crossoverM - 3132) <= junction.crossover.uncertaintyM, `渡り線 ${crossoverM}`);
  assert.equal(junction.geometry.crossoverRouteM, Math.round(crossoverM * 100) / 100, "形と注記の位置が同じ");
  assert.equal(junction.geometry.crossoverLengthM, junction.crossover.lengthM);
  assert.equal(junction.shimotakaidoStub.drivable, false);
  assert.equal(junction.mainLineStop.upBoardsFromRoad, true);
  // 行き先は当時の系統の端（2026-12-28 作者）。下高井戸への直通は、昭和44年4月号の時刻表の要約欄に下高井戸行が載っている。
  assert.equal(junction.throughService.status, "decided");
  assert.match(junction.throughService.decision, /二子玉川園/);
  assert.match(junction.throughService.decision, /REF-RTE-TAMAGAWA-1969-TIMETABLE/);
  // 見せるだけの線路：下高井戸線の先端2線と渡り線の形がある。
  assert.equal(junction.geometry.shimotakaidoStubTracks.length, 2);
  // 下高井戸線は、本線の2線から分かれ始め、世田谷通りの歩道より北の線路敷を走る
  // （『よみがえる玉電』52・53頁、1961〜69年の空中写真）。
  const starts = junction.geometry.shimotakaidoStubTracks.map(([[x, z]]) => routeReferenceFor(x, z));
  for (const [i, lateralM] of [1.4, -1.4].entries()) {
    assert.ok(Math.abs(starts[i].distanceM - junction.geometry.turnoutRouteM) < 1.5, `分かれ始め ${starts[i].distanceM}`);
    assert.ok(Math.abs(starts[i].lateralM - lateralM) < 0.1, `本線の軌道からの横のずれ ${starts[i].lateralM}`);
  }
  const { roads, footway } = JSON.parse(await readFile(new URL("../../../public/tamaden-1969/corridor-streets-osm-v1.json", import.meta.url), "utf8"));
  const setagaya = roads.filter((r) => /世田谷通り/.test(r.name ?? "") && r.osmKind === "primary");
  for (const [x, z] of junction.geometry.stripCentre) {
    for (const r of setagaya) {
      const reach = r.widthM / 2 + Math.abs(r.lateralOffsetM ?? 0) + footway.kerbStandoffM + (r.footwayWidthM ?? footway.widthM);
      for (let i = 1; i < r.polyline.length; i += 1) {
        const [[ax, az], [bx, bz]] = [r.polyline[i - 1], r.polyline[i]];
        const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / ((bx - ax) ** 2 + (bz - az) ** 2)));
        const away = Math.hypot(x - ax - (bx - ax) * t, z - az - (bz - az) * t);
        assert.ok(away > reach, `線路敷 (${x}, ${z}) が世田谷通りの歩道の中：${away.toFixed(1)} m、歩道の外の縁 ${reach.toFixed(1)} m`);
      }
    }
  }
  assert.ok(junction.geometry.stubMinRadiusM >= 20, `先端の曲線 R${junction.geometry.stubMinRadiusM}`);
});

// 世田谷通りの口：1963・66・71年の空中写真で、歩道込みの帯が約18 m（±2 m）。車道は『よみがえる玉電』52頁の縁石とガードレール。
test("世田谷通りの口は、1969年の帯の幅（歩道込み約18 m）で、中心は今の中心線より南", async () => {
  const { roads, footway } = JSON.parse(await readFile(new URL("../../../public/tamaden-1969/corridor-streets-osm-v1.json", import.meta.url), "utf8"));
  const setagaya = roads.filter((r) => /世田谷通り/.test(r.name ?? "") && r.osmKind === "primary");
  assert.ok(setagaya.length > 0);
  for (const r of setagaya) {
    assert.ok(r.widthM >= footway.minStreetWidthM, `${r.id} に歩道が付く`);
    const band = r.widthM + 2 * (footway.kerbStandoffM + (r.footwayWidthM ?? footway.widthM));
    assert.ok(Math.abs(band - 18) <= 2, `${r.id} の帯 ${band.toFixed(1)} m`);
    // 中心の寄りは進む向きの左が＋。南（z が増える向き）へ寄っていること。
    const eastward = r.polyline.at(-1)[0] > r.polyline[0][0];
    if (/^road-w/.test(r.id)) assert.ok((eastward ? -1 : 1) * (r.lateralOffsetM ?? 0) > 0, `${r.id} の寄り ${r.lateralOffsetM}`);
  }
});

// 延伸区間の縦断は、渋谷—大橋routeと1本の線として当てはめたもの
// （scripts/fit-vertical-profile.mjs）。大橋で高さが途切れないこと。
test("大橋—三軒茶屋の縦断は大橋で走行中のrouteとつながり、勾配の上限を守る", async () => {
  const route = await readJson("data/routes/tamagawa-ohashi-sangenjaya-georeferenced.json");
  const base = await readJson("data/routes/tamagawa-shibuya-ohashi-georeferenced.json");
  const profile = route.geometry.verticalProfile;
  assert.equal(profile.method, "content/tamaden-1969/scripts/fit-vertical-profile.mjs");
  assert.equal(profile.distancesM[0], 0);
  assert.equal(profile.distancesM.at(-1), route.lengthM);
  assert.equal(profile.distancesM.length, profile.elevationsM.length);
  assert.equal(profile.elevationsM[0], base.geometry.verticalProfile.elevationsM.at(-1));
  // 池尻・三宿の坂を上って台地へ出る：大橋より三軒茶屋が高い
  assert.ok(profile.elevationsM.at(-1) - profile.elevationsM[0] > 10);
  for (let i = 1; i < profile.distancesM.length; i += 1) {
    const grade = Math.abs((profile.elevationsM[i] - profile.elevationsM[i - 1]) / (profile.distancesM[i] - profile.distancesM[i - 1]));
    // 軌道建設規程 第16条：特殊な所でも67‰ まで。
    assert.ok(grade <= 0.067, `${profile.distancesM[i]} m: ${(grade * 1000).toFixed(1)}‰`);
  }
});
