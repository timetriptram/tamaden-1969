import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  BODY_SECTION_BOTTOM_Y,
  CANONICAL_VEHICLE_VIEWS,
  BODY_SECTION_TOP_Y,
  DOUBLE_LEAF_DOOR_WIDTH,
  FOREHEAD_LOWER_RADIUS,
  FOREHEAD_UPPER_RADIUS,
  FRONT_CONNECTION_BOARD,
  FRONT_DESTINATION_BOARD,
  FRONT_PAINT_SPLIT_Y,
  FRONT_WINDOW_CLEAR_WIDTH,
  NOSE_LOWER_RADIUS,
  PANTOGRAPH_CONTACT_SHOE_TOP_Y,
  PANTOGRAPH_DIAMOND_HALF_LENGTH,
  SIDE_WINDOW_CENTER_Y,
  SIDE_WINDOW_CLEAR_HEIGHT,
  SINGLE_LEAF_DOOR_WIDTH,
  bodyPaintColorAt,
  cabQuarterWindowCorners,
  frontWindowFrameOuterCorners3D,
} from "../../../content/tamaden-1969/runtime/deha200Geometry.ts";
import {
  BOGIE_CENTER_OFFSET,
  CAR_BODY_LENGTH,
  SIDE_LAYOUT_A,
  VEHICLE_HEIGHT,
  VEHICLE_LENGTH,
  VEHICLE_WIDTH,
  sideFeaturesFor,
} from "../../../content/tamaden-1969/runtime/deha200SideLayout.ts";
import { installFakeDom } from "./fakeDom.mjs";
import { loadRuntime } from "./runtimeModule.mjs";

// このsuiteが検出する「嘘」は、2026-08-20に実在した次の食い違いである:
// 要求書VEH-GLZ-006とMASTER_INDEXとgeometry.jsonのnoteが運転台脇窓を
// 「上辺が狭い四辺形・車端inset 630/780/1150 mm・柱幅85 mm」と書き続けたまま、
// runtimeだけが2026-08-13/08-18のreviewを反映して「三角形・600/1000 mm・
// 柱幅200 mm」へ移っていた。数値がdataとruntimeと散文の三箇所に複製されて
// いたため、一箇所だけ更新しても誰も落ちなかった。
//
// 対策として、runtimeの各値は deha200.geometry.json の測定値と一致しなければ
// ならない（数値の正本をdataへ一本化する）。文書に数値を写さないことは、文書の
// 書式を確かめるテストにはせず、書く側の決まりにした（2026-12-16 に消した）。

const contentDirectory = new URL("../../../content/tamaden-1969/", import.meta.url);
const geometryUrl = new URL("data/vehicles/deha200.geometry.json", contentDirectory);

const CANONICAL_VIEW_IDS = [...CANONICAL_VEHICLE_VIEWS];
const sha256Of = (text) => createHash("sha256").update(text).digest("hex");

const geometry = JSON.parse(await readFile(geometryUrl, "utf8"));

assert.equal(geometry.unit, "mm", "この照合はgeometry.jsonがmm単位であることを前提にする");

// SIDE_LAYOUT_Aの片開き戸だけを使う。配置そのものは
// cab-end-geometry-feasibility.test.mjsが検査する。
const singleDoor = SIDE_LAYOUT_A.find((feature) => feature.kind === "singleDoor");
assert.ok(singleDoor, "SIDE_LAYOUT_Aに片開き戸が無い");
assert.equal(singleDoor.width, SINGLE_LEAF_DOOR_WIDTH);
const singleDoorCenterZ = singleDoor.z;

// facing = -1 の車体で、D-VEH-END（ノーズ最前点）はflat cap planeより
// NOSE_LOWER_RADIUSだけ前方にある。TrainSimulator.tsxのnoseZと同じ式。
const noseTipZ = -CAR_BODY_LENGTH / 2 - NOSE_LOWER_RADIUS;
const singleDoorLeadingEdgeInset = Math.abs(noseTipZ - (singleDoorCenterZ - SINGLE_LEAF_DOOR_WIDTH / 2));

const quarterCorners = cabQuarterWindowCorners();
const quarterInsets = quarterCorners.map((corner) => corner.inset);
const quarterHeights = quarterCorners.map((corner) => corner.y);
const frameLowestY = Math.min(
  ...[...frontWindowFrameOuterCorners3D(1), ...frontWindowFrameOuterCorners3D(-1)].map((point) => point.y),
);

/**
 * JSONのkey -> runtimeが実際に使っている値(m)。
 * toleranceMmは、図面読み取りに幅がある値や、他の拘束から解いた結果として
 * 端数が出る値にだけ与える。既定は0.5 mm（floatの丸め相当）。
 */
const running = await import("../../../content/tamaden-1969/runtime/deha200Running.ts");
const geometryModule = await import("../../../content/tamaden-1969/runtime/deha200Geometry.ts");
const lifeguardModule = await import("../../../content/tamaden-1969/runtime/deha200Lifeguard.ts");

const BINDINGS = [
  { key: "wheelDiameter", runtime: () => running.WHEEL_RADIUS * 2 },
  { key: "endBogieWheelbase", runtime: () => running.TS302_WHEELBASE },
  { key: "overallLength", runtime: () => VEHICLE_LENGTH },
  { key: "bodyWidth", runtime: () => VEHICLE_WIDTH },
  { key: "overallHeightDrawingConfiguration", runtime: () => VEHICLE_HEIGHT },
  { key: "sweptSideShellLength", runtime: () => CAR_BODY_LENGTH },
  { key: "articulationCenterToEndBogieCenter", runtime: () => BOGIE_CENTER_OFFSET },

  { key: "roofCrownHeightAboveRail", runtime: () => BODY_SECTION_TOP_Y },
  { key: "bodyBottomHeightAboveRail", runtime: () => BODY_SECTION_BOTTOM_Y },
  { key: "noseLowerRadius", runtime: () => NOSE_LOWER_RADIUS },
  { key: "foreheadLowerRadius", runtime: () => FOREHEAD_LOWER_RADIUS },
  { key: "foreheadUpperRadius", runtime: () => FOREHEAD_UPPER_RADIUS },

  // 2026-10-23：「900」は外板の開口の面内の幅。ガラスはその内の窓枠の内。
  { key: "frontWindowClearWidth", runtime: () => geometryModule.FRONT_WINDOW_FRAME_OUTER_WIDTH },
  { key: "frontWindowOpeningHeight", runtime: () => geometryModule.FRONT_WINDOW_FRAME_OUTER_HEIGHT },
  { key: "frontWindowGlassWidth", runtime: () => FRONT_WINDOW_CLEAR_WIDTH },
  { key: "frontWindowGlassHeight", runtime: () => geometryModule.FRONT_WINDOW_CLEAR_HEIGHT },
  { key: "frontWindowOpeningCornerRadius", runtime: () => geometryModule.FRONT_WINDOW_FRAME_OUTER_CORNER_RADIUS },
  { key: "frontWindowGlassCornerRadius", runtime: () => geometryModule.FRONT_WINDOW_GLASS_CORNER_RADIUS },
  { key: "frontPillarHalfWidth", runtime: () => geometryModule.FRONT_PILLAR_HALF_WIDTH },
  {
    key: "frontWindowFrameLowestPointHeightAboveRail",
    runtime: () => frameLowestY,
    toleranceMm: 1,
    note: "面内rollを解いた結果の端数（2026-10-23、V半角16度で実測1362.6 mm）",
  },
  { key: "frontPaintSplitHeightAboveRail", runtime: () => FRONT_PAINT_SPLIT_Y },

  { key: "singleLeafDoorSourceWidth", runtime: () => SINGLE_LEAF_DOOR_WIDTH },
  { key: "doubleLeafDoorSourceWidth", runtime: () => DOUBLE_LEAF_DOOR_WIDTH },
  { key: "sideWindowClearHeight", runtime: () => SIDE_WINDOW_CLEAR_HEIGHT },
  { key: "sideWindowSillHeightAboveRail", runtime: () => SIDE_WINDOW_CENTER_Y - SIDE_WINDOW_CLEAR_HEIGHT / 2 },

  { key: "cabQuarterWindowFrontEdgeInset", runtime: () => Math.min(...quarterInsets) },
  { key: "cabQuarterWindowRearEdgeInset", runtime: () => Math.max(...quarterInsets) },
  { key: "cabQuarterWindowApexHeightAboveRail", runtime: () => Math.max(...quarterHeights) },
  { key: "cabEndSingleDoorLeadingEdgeInset", runtime: () => singleDoorLeadingEdgeInset },
  {
    key: "cabQuarterWindowToDoorPillarWidth",
    runtime: () => singleDoorLeadingEdgeInset - Math.max(...quarterInsets),
  },

  // 図面読み取りが約値なので、data側のconfidenceに合わせて許容を持たせる。
  { key: "pantographRaisedContactHeight", runtime: () => PANTOGRAPH_CONTACT_SHOE_TOP_Y, toleranceMm: 10,
    note: "confidence medium。舟上端の読み取り誤差を含む" },
  { key: "pantographDiamondLongitudinalLength", runtime: () => PANTOGRAPH_DIAMOND_HALF_LENGTH * 2 },

  { key: "destinationBoardWidth", runtime: () => FRONT_DESTINATION_BOARD.width },
  { key: "destinationBoardHeight", runtime: () => FRONT_DESTINATION_BOARD.height },
  { key: "destinationBoardCenterHeightAboveRail", runtime: () => FRONT_DESTINATION_BOARD.centerY },
  { key: "connectionBoardWidth", runtime: () => FRONT_CONNECTION_BOARD.width },
  { key: "connectionBoardHeight", runtime: () => FRONT_CONNECTION_BOARD.height },

  // 2026-10-20：側扉の外形・ガラスと、裾の切り欠き・戸の下の板。
  { key: "sideDoorOutlineBottomHeightAboveRail", runtime: () => geometryModule.SIDE_DOOR_OUTLINE_BOTTOM_Y },
  { key: "sideDoorOutlineTopHeightAboveRail", runtime: () => geometryModule.SIDE_DOOR_OUTLINE_TOP_Y },
  { key: "sideDoorGlassBottomHeightAboveRail", runtime: () => geometryModule.SIDE_DOOR_GLASS_BOTTOM_Y },
  { key: "sideDoorGlassTopHeightAboveRail", runtime: () => geometryModule.SIDE_DOOR_GLASS_TOP_Y },
  { key: "doubleDoorGlassBottomHeightAboveRail", runtime: () => geometryModule.DOUBLE_DOOR_GLASS_BOTTOM_Y },
  { key: "doubleDoorGlassTopHeightAboveRail", runtime: () => geometryModule.DOUBLE_DOOR_GLASS_TOP_Y },
  { key: "singleDoorGlassWidth", runtime: () => geometryModule.SINGLE_DOOR_GLASS_WIDTH },
  { key: "doubleDoorGlassWidth", runtime: () => geometryModule.DOUBLE_DOOR_GLASS_WIDTH },
  { key: "endToEndBogieCenter", runtime: () => geometryModule.END_BOGIE_CENTER_STATION },
  { key: "endBogieSkirtCutoutLength", runtime: () => geometryModule.END_BOGIE_SKIRT_CUTOUT.halfLength * 2 },
  { key: "endBogieSkirtCutoutTopHeightAboveRail", runtime: () => geometryModule.END_BOGIE_SKIRT_CUTOUT.topY },
  { key: "endBogieSkirtCutoutCornerRadius", runtime: () => geometryModule.END_BOGIE_SKIRT_CUTOUT.topRadius },
  { key: "articulationSkirtLiftLength", runtime: () => geometryModule.ARTICULATION_SKIRT_LIFT.length },
  { key: "articulationSkirtLiftBottomHeightAboveRail", runtime: () => geometryModule.ARTICULATION_SKIRT_LIFT.bottomY },
  { key: "doorStepPanelBottomHeightAboveRail", runtime: () => geometryModule.DOOR_STEP_PANEL.bottomY },
  { key: "doorStepPanelTopHeightAboveRail", runtime: () => geometryModule.DOOR_STEP_PANEL.topY },
  { key: "doorStepHangerRodDiameter", runtime: () => geometryModule.DOOR_STEP_PANEL.hangerRodDiameter },
  { key: "doorStepHangerRodEndInset", runtime: () => geometryModule.DOOR_STEP_PANEL.hangerEndInset },
  { key: "doorStepFitGap", runtime: () => geometryModule.DOOR_STEP_PANEL.fitGap },
  { key: "doorStepPinHeightAboveTread", runtime: () => geometryModule.DOOR_STEP_LINKAGE.pinHeight },
  { key: "doorStepHangerFromPivot", runtime: () => geometryModule.DOOR_STEP_LINKAGE.hangerFromPivot },
  { key: "doorStepHangerLength", runtime: () => geometryModule.DOOR_STEP_LINKAGE.hangerLength },
  { key: "doorStepRailHeightAboveRail", runtime: () => geometryModule.DOOR_STEP_LINKAGE.railY },
  { key: "bodyWallThickness", runtime: () => geometryModule.BODY_WALL_THICKNESS },
  { key: "doorLeafThickness", runtime: () => geometryModule.DOOR_LEAF_THICKNESS },
  { key: "doorLeafOuterRecess", runtime: () => geometryModule.DOOR_LEAF_OUTER_RECESS },

  // 2026-10-20：正面の車番・連結板の下端、側面の車番と社紋、排障器。
  { key: "connectionBoardBottomHeightAboveRail", runtime: () => FRONT_CONNECTION_BOARD.centerY - FRONT_CONNECTION_BOARD.height / 2 },
  { key: "frontFleetNumberCenterHeightAboveRail", runtime: () => geometryModule.FRONT_FLEET_NUMBER.centerY },
  { key: "frontFleetNumberCenterOffset", runtime: () => Math.abs(geometryModule.FRONT_FLEET_NUMBER.centerX) },
  { key: "frontFleetNumberLetterHeight", runtime: () => geometryModule.FRONT_FLEET_NUMBER.letterHeight },
  { key: "sideMarkingCenterHeightAboveRail", runtime: () => geometryModule.SIDE_MARKINGS.centerY },
  { key: "sideMarkingLetterHeight", runtime: () => geometryModule.SIDE_MARKINGS.letterHeight },
  { key: "sideCarNumberStationFromBodyTip", runtime: () => geometryModule.SIDE_MARKINGS.carNumberStationFromTip },
  { key: "sideMonogramStationFromBodyTip", runtime: () => geometryModule.SIDE_MARKINGS.monogramStationFromTip },
  { key: "lifeguardWidth", runtime: () => lifeguardModule.LIFEGUARD.halfWidth * 2 },
  { key: "lifeguardCenterHeightAboveRail", runtime: () => lifeguardModule.LIFEGUARD.centerY },
  { key: "lifeguardHalfHeight", runtime: () => lifeguardModule.LIFEGUARD.halfHeight },
  { key: "lifeguardFrontSetbackFromBodyTip", runtime: () => lifeguardModule.LIFEGUARD.frontStation },
  { key: "lifeguardApexDepth", runtime: () => lifeguardModule.LIFEGUARD.apexDepth },
  { key: "lifeguardSideStrutOffset", runtime: () => lifeguardModule.LIFEGUARD.bracketX },
  { key: "lifeguardInnerHalfHeight", runtime: () => lifeguardModule.LIFEGUARD.innerHalfHeight },
  {
    key: "lifeguardInnerMergeStation",
    runtime: () => lifeguardModule.LIFEGUARD.frontStation + lifeguardModule.LIFEGUARD.apexDepth * lifeguardModule.LIFEGUARD.innerMergeFraction ** 1.5,
    toleranceMm: 3,
    note: "曲がった端の上の割合から計算した位置",
  },
  { key: "lifeguardBandDepth", runtime: () => lifeguardModule.LIFEGUARD_BAND_DEPTH },
  { key: "lifeguardStraightWidth", runtime: () => lifeguardModule.LIFEGUARD.straightHalfWidth * 2 },
  { key: "lifeguardStrutDepth", runtime: () => lifeguardModule.LIFEGUARD.strutDepth },
  { key: "lifeguardArmWidth", runtime: () => lifeguardModule.LIFEGUARD_ARM.width },

  // 2026-10-22：前面の灯の筒・取手・蓋。
  { key: "frontLampPodRadius", runtime: () => geometryModule.FRONT_FITTINGS.lampPod.radius },
  { key: "frontLampInnerRingRadius", runtime: () => geometryModule.FRONT_FITTINGS.lampPod.innerRingRadius },
  { key: "frontLowerLampPodLength", runtime: () => geometryModule.FRONT_FITTINGS.lampPod.lowerLength },
  { key: "frontUpperLampPodLength", runtime: () => geometryModule.FRONT_FITTINGS.lampPod.upperLength },
  { key: "foreheadHandleCenterOffset", runtime: () => geometryModule.FRONT_FITTINGS.foreheadHandle.x },
  { key: "foreheadHandleWidth", runtime: () => geometryModule.FRONT_FITTINGS.foreheadHandle.width },
  { key: "boardHandleCenterOffset", runtime: () => geometryModule.FRONT_FITTINGS.boardHandle.x },
  { key: "boardHandleHeightAboveRail", runtime: () => geometryModule.FRONT_FITTINGS.boardHandle.y },
  { key: "lowerLampHandleHeightAboveRail", runtime: () => geometryModule.FRONT_FITTINGS.lampHandle.y },
  { key: "lowerLidHeightAboveRail", runtime: () => geometryModule.FRONT_FITTINGS.lowerLid.y },
  { key: "lowerLidSize", runtime: () => geometryModule.FRONT_FITTINGS.lowerLid.size },
  // 2026-10-23：前照灯と額の屋根の色。
  { key: "headlampRadius", runtime: () => geometryModule.FRONT_FITTINGS.headlamp.radius },
  { key: "headlampLensRadius", runtime: () => geometryModule.FRONT_FITTINGS.headlamp.lensRadius },
  { key: "headlampFaceStationFromBodyTip", runtime: () => geometryModule.FRONT_FITTINGS.headlamp.faceStationFromTip },
  {
    key: "foreheadRoofCapSideHeightAboveRail",
    runtime: () => geometryModule.FRONT_FITTINGS.foreheadRoofCap.boundary.at(-1)[1],
  },
];

/**
 * runtimeがまだ読んでいない測定値。「未束縛である」こと自体を明示的に承認する
 * ための表であり、空欄を許さないことで、新しい測定値を足したときに
 * 「runtimeへ繋ぐ／繋がない」の判断を必ず一度させる。
 */
const UNBOUND = {
  articulationPassageClearWidth: "連接の端の通路の開口の幅。runtime の開口は内張りから枠の幅（REF-VEH-DEHA200-INTERIOR-LAYOUT の gangway.portal.frameWidthM）だけ内で、いちばん広い所が約 1.891 m。値を直に読んではいない。",
  articulationConduitLength: "連結管の読み（守谷の記事の図-6）。管は内幌と外の幌の間にあって見えないので、runtime は作らない（2026-12-19 作者）。",
  articulationConduitRubberLength: "連結管の読み（守谷の記事の図-6）。管は内幌と外の幌の間にあって見えないので、runtime は作らない（2026-12-19 作者）。",
  articulationConduitSteelPipeLength: "連結管の読み（守谷の記事の図-6）。管は内幌と外の幌の間にあって見えないので、runtime は作らない（2026-12-19 作者）。",
  articulationConduitRubberOuterDiameter: "連結管の読み（守谷の記事の図-6）。管は内幌と外の幌の間にあって見えないので、runtime は作らない（2026-12-19 作者）。",
  articulationConduitRubberBoreDiameter: "連結管の読み（守谷の記事の図-6）。管は内幌と外の幌の間にあって見えないので、runtime は作らない（2026-12-19 作者）。",
  articulationConduitSteelPipeDiameter: "連結管の読み（守谷の記事の図-6）。管は内幌と外の幌の間にあって見えないので、runtime は作らない（2026-12-19 作者）。",
  articulationConduitFlangeDiameter: "連結管の読み（守谷の記事の図-6）。管は内幌と外の幌の間にあって見えないので、runtime は作らない（2026-12-19 作者）。",
  articulationConduitCenterHeightAboveRail: "連結管の読み（守谷の記事の図-6）。管は内幌と外の幌の間にあって見えないので、runtime は作らない（2026-12-19 作者）。",
  articulationConduitEndPlateThickness: "連結管の読み（守谷の記事の図-6）。管は内幌と外の幌の間にあって見えないので、runtime は作らない（2026-12-19 作者）。",
  doorStepRiserFromPlanOutline: "平面図の戸口の内の網目の奥の線。室内の踏段と読んだのは誤りで（守谷の記事：室内に固定のステップは無い）、網目が何かは未詳。runtime は読まない（deha200Geometry.ts）。",
  bodySectionHeight: "派生値。屋根頂部と底面がそれぞれ束縛済みで、差は自動的に一致する。",
  bodyUnitReferenceLength: "派生の入力値。sweptSideShellLengthとnoseLowerRadiusが束縛済み。",
  trackGauge: "軌道側の値。車体geometryは参照しない。",
  articulationReferenceLength: "連接部長。runtimeは幌depthを別のlocal値で持つ（未parameter化）。",
  pantographEnvelopeUpperDashedHeight: "実体geometryから意図的に除外する値。runtimeに対応物を持たない。",
  frontWindscreenBandWidthInPlan: "runtime未実装。平坦区間の絞りは入れたが、この帯があるノーズ帽の平面形は外板の面定義待ち。",
  planNoseCornerRadius: "同上。ノーズ帽が半楕円のままで、平面図の隅Rに対応する形を持たない。",
};

test("runtime定数はdeha200.geometry.jsonの測定値と一致する", () => {
  for (const { key, runtime, toleranceMm = 0.5, note } of BINDINGS) {
    const measurement = geometry.dimensions[key];
    assert.ok(measurement, `deha200.geometry.jsonに測定値 ${key} がない`);
    const actualMm = runtime() * 1000;
    const deltaMm = Math.abs(actualMm - measurement.value);
    assert.ok(
      deltaMm <= toleranceMm,
      `${key}: data ${measurement.value} mm に対し runtime ${actualMm.toFixed(2)} mm（差 ${deltaMm.toFixed(2)} mm > 許容 ${toleranceMm} mm）`
        + `${note ? `。${note}` : ""}`,
    );
  }
});

test("運転台脇窓は三角形で、下辺datumを客窓と共有する", () => {
  // F6の直接の再発防止。四辺形へ戻した瞬間にここが落ちる。
  assert.equal(quarterCorners.length, 3, "運転台脇窓は上辺を持たない三角形でなければならない");
  assert.equal(
    Math.min(...quarterHeights) * 1000,
    geometry.dimensions.sideWindowSillHeightAboveRail.value,
    "脇窓の下辺は客窓のsill datumと同一でなければならない",
  );
});

test("すべての測定値はruntimeへ束縛されるか、未束縛の理由を持つ", () => {
  // 台車の値は、runtime が geometry.json から直に読む。形を作らせて、読んだ値の名前を集める。
  const runningMaterials = running.createRunningMaterials();
  running.createTs302Frame(runningMaterials);
  running.createTs501Frame(runningMaterials);
  const bound = new Set([...BINDINGS.map((binding) => binding.key), ...running.RUNNING_GEAR_DATA_KEYS]);
  const unexplained = Object.keys(geometry.dimensions)
    .filter((key) => !bound.has(key) && !(key in UNBOUND));
  assert.deepEqual(
    unexplained,
    [],
    `測定値 ${unexplained.join(", ")} がruntimeへ束縛されておらず、未束縛の理由も登録されていない。`
      + "BINDINGSへ追加するか、UNBOUNDへ理由を書くこと。",
  );
  const stale = Object.keys(UNBOUND).filter((key) => !(key in geometry.dimensions) || bound.has(key));
  assert.deepEqual(stale, [], `UNBOUNDの ${stale.join(", ")} は不要になっている。削除すること。`);
});

test("2D照合boardは現在のruntime sourceから再生成でき、古いcaptureを混ぜない", async () => {
  // 2026-08-20まで、canonical viewを作り直す手段が
  // リポジトリに無かった。evidenceのPNGは手作業で、runtimeを変えてもcaptureが
  // 古いままであることを誰も検出できず、先頭の形・扉・窓・屋根の機器を図と見比べる確かめが
  // 実行不能だった。ここでは生成器を実際に走らせ、committed boardが今の
  // sourceと同じ出力であることを確かめる。
  const { buildViews } = await import("../../../content/tamaden-1969/scripts/render-vehicle-views.mjs");
  const { manifest, views } = await buildViews();
  const storedManifest = JSON.parse(await readFile(new URL("tests/views/manifest.json", contentDirectory), "utf8"));

  for (const view of views) {
    const committed = await readFile(new URL(`tests/views/${view.file}`, contentDirectory), "utf8");
    assert.equal(
      sha256Of(committed),
      view.sha256,
      `${view.id}: committed boardが生成器の出力と一致しない。手で編集していないか確認し、再生成すること`,
    );
    assert.equal(
      storedManifest.views.find((entry) => entry.id === view.id)?.sha256,
      view.sha256,
      `${view.id}: manifestのhashが生成器の出力と一致しない。再生成すること`,
    );
    assert.equal(view.projection, "orthographic", `${view.id}: 正射でないviewをboardへ入れない`);
  }

  // 斜視4面は透視投影で、この生成器では作れない。未生成であることを黙らず、
  // 残件として宣言しているかを確かめる。
  assert.deepEqual(
    [...manifest.pendingViews.ids].sort(),
    ["left-15", "left-30", "right-15", "right-30"],
    "斜視viewの残件宣言が canonical view と食い違っている",
  );
  const covered = new Set([...views.map((view) => view.id), ...manifest.pendingViews.ids]);
  const uncovered = CANONICAL_VIEW_IDS.filter((id) => !covered.has(id));
  assert.deepEqual(uncovered, [], `boardにも残件にも現れないcanonical view: ${uncovered.join(", ")}`);
});

test("車体の塗り分けは1つの定義から焼かれ、部品ごとに再定義されない", async () => {
  // 2026-08-21まで、塗り分けの境界が二箇所に別々に書かれていた。
  // 外板は頂点カラーで720-1280 mmをクリームにし、側扉は「窓下の戸板」という
  // 造作の寸法(590-1590 mm)そのままを単色クリーム材質で塗っていたため、
  // 扉のところだけ白帯が上へ310 mm・下へ130 mmはみ出して不連続になっていた。

  // 境界はdatumのすぐ上下で切り替わる。datumを動かせば塗りも動く。
  const split = geometry.dimensions.frontPaintSplitHeightAboveRail.value / 1000;
  const cream = bodyPaintColorAt(split - 0.01);
  const green = bodyPaintColorAt(split + 0.01);
  assert.ok(cream[0] > green[0] && cream[2] > green[2], "塗り分けdatumの上下で色が変わらない");
  assert.deepEqual(
    bodyPaintColorAt(split + 0.01),
    bodyPaintColorAt(BODY_SECTION_TOP_Y),
    "帯より上は屋根と同じ緑であること",
  );

  // 塗装は頂点カラーではなくuv+maskで乗る。頂点カラーは境界が分割密度へ
  // 量子化され、側扉の戸板ではySegments 12で1段83 mmになっていた。
  // 塗色を runtime の他所へ直書きしないことは eslint の no-restricted-syntax が止める。
  installFakeDom();
  const { createTrain, createEggBodyGeometry, createSideWindowGeometry, createRoundedTopSideGeometry } = await loadRuntime("deha200Body.ts");
  const train = createTrain(1);
  const bodyMaterial = train.getObjectByName("vehicle-body-1").material;
  assert.ok(bodyMaterial.map, "外板が塗装maskを使っていない");
  assert.equal(bodyMaterial.vertexColors, false, "外板が頂点カラーへ戻っている。塗り分けはuvのvで解決すること");
  assert.equal(train.getObjectByName("vehicle-body-2").material, bodyMaterial);
  // 側扉の戸板が外板と同じ塗装材質・塗り分けで描かれることは deha200-door.test.mjs が戸板を作って確かめる。
  // 塗装の材質で描く形は、どれも塗装用の uv を持つ。
  for (const [name, geometry] of [
    ["createEggBodyGeometry", createEggBodyGeometry(CAR_BODY_LENGTH, 0)],
    ["createSideWindowGeometry", createSideWindowGeometry(1, 1.06, 1.0, 1.09, -0.012)],
    ["createRoundedTopSideGeometry", createRoundedTopSideGeometry(1, 0.8, 1.2, 2.0, 0.1, 0)],
  ]) assert.ok(geometry.getAttribute("uv"), `${name} が塗装用のuvを持たない`);
  for (const mesh of train.getObjectsByProperty("isMesh", true).filter((candidate) => candidate.material === bodyMaterial)) {
    assert.ok(mesh.geometry.getAttribute("uv"), `${mesh.name || mesh.userData.partClass} が塗装用のuvを持たない`);
  }
});

