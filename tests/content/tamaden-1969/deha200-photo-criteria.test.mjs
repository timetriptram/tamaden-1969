import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import * as THREE from "three";
import {
  FRONT_LOWER_GREEN_Y,
  FRONT_PAINT_SPLIT_Y,
  FRONT_PILLAR_HALF_WIDTH,
  FRONT_WINDOW_ROLL_DEGREES,
  FRONT_CONNECTION_BOARD,
  FRONT_DESTINATION_BOARD,
  FRONT_FLEET_NUMBER_CENTER_X,
  FRONT_FLEET_NUMBER,
  bodySideXAt,
  cabQuarterWindowCorners,
  frontCreamLobeBoundaryPointsAt,
  frontCreamUpperBoundaryYAt,
  frontPaneDepthAt,
  frontWindowCorners,
  frontWindowFrameOuterCorners3D,
  nosePaintRegionAt,
  noseSurfaceNormalAt,
} from "../../../content/tamaden-1969/runtime/deha200Geometry.ts";
import { drawnText, installFakeDom } from "./fakeDom.mjs";
import { loadRuntime } from "./runtimeModule.mjs";

installFakeDom();
const { DESTINATION_BOARD_PHOTO_URL, FRONT_FLEET_NUMBER_STYLE, createTrain } = await loadRuntime("deha200Body.ts");

const criteriaUrl = new URL("../../../content/tamaden-1969/tests/criteria/DEHA200_FRONT_PHOTO_CRITERIA.json", import.meta.url);
const criteria = JSON.parse(await readFile(criteriaUrl, "utf8"));

function within(name, value) {
  const range = criteria.numericCriteria[name];
  assert.ok(value >= range.min && value <= range.max, `${name}=${value.toFixed(4)} outside ${range.min}..${range.max}`);
}

test("写真criteriaは合格条件だけを持ち、日付付き判定をevidenceへ分離する", async () => {
  assert.equal(criteria.version, 6);
  assert.equal("currentImplementationAssessment" in criteria, false);
  assert.ok(criteria.visualCriteria.some((criterion) => criterion.includes("黒い太縁")));
  assert.ok(criteria.visualCriteria.some((criterion) => criterion.includes("正面窓上と中央灯下")));
  assert.ok(criteria.visualCriteria.some((criterion) => criterion.includes("完全上面view")));
  assert.ok(criteria.visualCriteria.some((criterion) => criterion.includes("中央灯下")));
  const geometry = JSON.parse(await readFile(new URL("../../../content/tamaden-1969/data/vehicles/deha200.geometry.json", import.meta.url), "utf8"));
  const geometrySchema = JSON.parse(await readFile(new URL("../../../packages/content-schema/vehicle-geometry.schema.json", import.meta.url), "utf8"));
  for (const key of geometrySchema.required) assert.ok(key in geometry, `geometry.${key}`);
  assert.equal(geometry.schemaVersion, geometrySchema.properties.schemaVersion.const);
  assert.equal(geometry.unit, geometrySchema.properties.unit.const);
  for (const [name, measurement] of Object.entries(geometry.dimensions)) {
    for (const key of geometrySchema.$defs.measurement.required) assert.ok(key in measurement, `dimensions.${name}.${key}`);
  }
  assert.equal(geometry.status, "adopted");
  assert.equal(geometry.runtimeAdopted, true);
  // 正本は『工芸ニュース』1955-09 の図、tecs の図は補い（2026-12-16 作者判断）。
  assert.deepEqual(geometry.masterRefs, ["kogei-news-1955-09"]);
  assert.equal(geometry.source.masterId, "kogei-news-1955-09");
  const sourceIds = new Set([geometry.source.masterId, ...geometry.supplementarySources.map((entry) => entry.sourceId)]);
  for (const [name, measurement] of Object.entries(geometry.dimensions)) {
    assert.ok(sourceIds.has(measurement.sourceRef), `dimensions.${name}.sourceRef ${measurement.sourceRef}`);
  }
  assert.equal(geometry.dimensions.overallLength.value, 21000);
  assert.equal(geometry.dimensions.bodyWidth.value, 2300);
  assert.equal(geometry.dimensions.articulationCenterToEndBogieCenter.value, 6985);
  assert.equal(geometry.dimensions.trackGauge.value, 1372);
  // 2026-10-10：正面図の点線枠をvectorで再採取（REF-VEH-FRONT-PAINT-TRACE）。
  assert.equal(geometry.dimensions.destinationBoardWidth.value, 682);
  assert.equal(geometry.dimensions.destinationBoardHeight.value, 174);
  // 2026-10-20：連結板は1969年のSassy 0070から（旧値340×150は作者が撮った保存車の写真4）。
  assert.equal(geometry.dimensions.connectionBoardWidth.value, 355);
  assert.equal(geometry.dimensions.connectionBoardHeight.value, 130);
});

test("前面窓の写真照合比率・後退角・V字角を満たす", () => {
  const pane = frontWindowCorners(1);
  const averageWidth = ((pane[1].x - pane[0].x) + (pane[2].x - pane[3].x)) / 2;
  const averageHeight = ((pane[3].y - pane[0].y) + (pane[2].y - pane[1].y)) / 2;
  const centerY = pane.reduce((sum, point) => sum + point.y, 0) / pane.length;
  const pairSpan = 2 * Math.max(...pane.map((point) => point.x));
  const bodyWidth = 2 * bodySideXAt(centerY);
  const rearwardRake = Math.atan(Math.abs(
    (frontPaneDepthAt(0.42, 1.62) - frontPaneDepthAt(0.42, 2.57)) / (2.57 - 1.62),
  )) * 180 / Math.PI;
  const vHalfAngle = Math.atan(Math.abs(
    (frontPaneDepthAt(0.82, 2.55) - frontPaneDepthAt(0.04, 2.55)) / (0.82 - 0.04),
  )) * 180 / Math.PI;

  within("frontWindowAspectRatio", averageWidth / averageHeight);
  within("frontWindowPairSpanOverBodyWidth", pairSpan / bodyWidth);
  within("centerPillarWidthOverWindowPairSpan", (FRONT_PILLAR_HALF_WIDTH * 2) / pairSpan);
  within("windscreenRearwardRakeDegrees", rearwardRake);
  within("frontVHalfAngleDegrees", vHalfAngle);
  // 面内rollはV半角と後退角から解いた値（2026-10-23、V半角16度で約−5.41度）。
  assert.ok(Math.abs(FRONT_WINDOW_ROLL_DEGREES + 5.4095) < 1e-3);
  const left = frontWindowCorners(-1);
  const right = frontWindowCorners(1);
  assert.ok(Math.abs(left[3].x - left[0].x) < 1e-12, "left centre-pillar edge must project vertical");
  assert.ok(Math.abs(right[3].x - right[0].x) < 1e-12, "right centre-pillar edge must project vertical");
});

test("図面どおりの上下境界を持つlobes・中央spear・三角quarter windowのdatumを満たす", () => {
  within("paintSplitY", FRONT_PAINT_SPLIT_Y);
  // 左右のローブは中心から約25 mmまで寄って合流する（正面図の点線、2026-10-10）。
  const meeting = frontCreamLobeBoundaryPointsAt(0);
  within("creamLobeMeetingHalfWidth", meeting.lower.x);
  within("creamLobeMeetingY", meeting.lower.y);
  assert.ok(Math.hypot(meeting.upper.x - meeting.lower.x, meeting.upper.y - meeting.lower.y) < 1e-9, "upper and lower outlines start at the same meeting point");
  assert.equal(nosePaintRegionAt(0, 1.2), "green");
  assert.equal(nosePaintRegionAt(0.75, 1.2), "cream");
  assert.equal(nosePaintRegionAt(0.75, FRONT_LOWER_GREEN_Y - 0.01), "green");

  within("creamUpperBoundaryWindowZoneY", frontCreamUpperBoundaryYAt(0.5));
  within("creamUpperBoundarySideY", frontCreamUpperBoundaryYAt(1));
  assert.ok(Math.abs(frontCreamUpperBoundaryYAt(1) - FRONT_PAINT_SPLIT_Y) < 0.002);
  const lowestFrameY = Math.min(...frontWindowFrameOuterCorners3D(1).map((point) => point.y));
  assert.ok(frontCreamUpperBoundaryYAt(0.82) < lowestFrameY, "cream upper boundary must clear the lowest front-window frame corner");
  within("creamLowerBoundaryOuterY", frontCreamLobeBoundaryPointsAt(1).lower.y);
  const lowerBoundary = Array.from({ length: 65 }, (_, index) => frontCreamLobeBoundaryPointsAt(index / 64).lower.y);
  assert.ok(lowerBoundary.every((value, index) => index === 0 || value <= lowerBoundary[index - 1] + 0.001), "cream lower boundary must descend monotonically outward (1 mm tolerance for the traced dashes)");
  // 2026-10-09：下の境界は保存車スキャンの前面の色から採り直した（緑は約1.0 mまで細い軸、
  // そこからU字に開く）。旧条件 > 0.35 は内側の下端1.24 mの旧い弧に合わせた値だった。
  assert.ok(lowerBoundary[0] - lowerBoundary[32] > 0.25, "lower boundary, not the upper waist line, must carry the large lobe sweep");
  assert.ok(lowerBoundary[0] < 1.1, "the green stem stays narrow down to about 1.0 m before the U opens (scan)");
  assert.equal(nosePaintRegionAt(0.2, 0.95), "cream", "at 0.95 m the green is still a narrow stem");

  const quarter = cabQuarterWindowCorners();
  assert.equal(quarter.length, 3, "cab quarter window must be a triangle, matching the 2D side elevation");
  const ys = quarter.map((point) => point.y);
  within("quarterWindowHeight", Math.max(...ys) - Math.min(...ys));
  within("quarterWindowBottomSpan", quarter[2].inset - quarter[0].inset);
});

test("表示類は外板曲面へ投影され、表面法線を共有する", async () => {
  // 主行先板は 作者が撮った保存車の写真4から作ったテクスチャ（2026-10-24）。自前の絵は読み込むまでの代わり。
  const requested = [];
  const load = THREE.TextureLoader.prototype.load;
  THREE.TextureLoader.prototype.load = function (url, ...rest) { requested.push(url); return load.call(this, url, ...rest); };
  drawnText.length = 0;
  let train;
  try {
    train = createTrain(1);
  } finally {
    THREE.TextureLoader.prototype.load = load;
  }
  assert.ok(requested.includes(DESTINATION_BOARD_PHOTO_URL), "主行先板の写真を読んでいない");
  // 読み込むまでの代わりの板（始発は1字ずつ書く）と、連結板。
  for (const text of ["渋谷", "二子玉川園", "連結2人のり"]) assert.ok(drawnText.join("").includes(text), `「${text}」を描いていない`);
  train.updateMatrixWorld(true);

  // 外板の開口の縁の点は、継ぎ足した外板の面（front-window-skin、外板と同じ塗り）の外の縁と同じ点（隙間が無い）。
  // その内の縁は、戸の枠の塗りの面（丸い縁）の外の縁と同じ点。
  for (const [car, carIndex] of [[train.userData.frontCar, 1], [train.userData.rearCar, 2]]) {
    const loops = car.getObjectByName(`vehicle-body-${carIndex}`).geometry.userData.frontWindowLoops;
    for (const [paneSide, sideName] of [[1, "right"], [-1, "left"]]) {
      const frame = car.getObjectByName(`front-window-skin-${carIndex}-${sideName}`);
      const position = frame.geometry.getAttribute("position");
      const vertices = Array.from({ length: position.count }, (_, index) => new THREE.Vector3().fromBufferAttribute(position, index));
      const paint = car.getObjectByName(`front-window-frame-${carIndex}-${sideName}`).geometry.getAttribute("position");
      const count = loops[paneSide].length;
      for (let index = 0; index < count; index += 1) {
        const inner = vertices[2 * count + index];
        const lip = new THREE.Vector3().fromBufferAttribute(paint, index);
        assert.ok(inner.distanceTo(lip) < 1e-5, `継ぎ足した面と丸い縁が ${inner.distanceTo(lip).toFixed(4)} m 離れる`);
      }
      for (const point of loops[paneSide]) {
        const nearest = Math.min(...vertices.map((vertex) => vertex.distanceTo(point)));
        assert.ok(nearest < 1e-5, `${frame.name} の外縁が外板の開口から ${nearest.toFixed(4)} m 離れる`);
      }
    }
  }

  // 前面の部品（灯・取手・蓋・ワイパー・連結板）は、group のままではなく車体の直下へほどいて
  // 足す。描画のまとめ（vehicleRenderMerge）で材質ごとに1つになる（group のままだと追尾で +726 draw call）。
  // 側扉の部品と戸口の小口も fittingClass を持つが、前面の組ではないので bodyAssembly で分ける。
  // 2つの端は同じ組を y 軸まわりに180°回したもの（鏡に映したものではない）。
  const fittings = { front: [], rear: [] };
  train.traverse((object) => {
    if (object instanceof THREE.Mesh && object.userData.fittingClass && object.userData.bodyAssembly) fittings[object.userData.bodyAssembly].push(object);
  });
  assert.ok(fittings.front.length > 0 && fittings.front.length === fittings.rear.length);
  for (const mesh of [...fittings.front, ...fittings.rear]) {
    const car = mesh.userData.bodyAssembly === "front" ? train.userData.frontCar : train.userData.rearCar;
    assert.equal(mesh.parent, car, `${mesh.userData.fittingClass} が車体の直下に無い`);
  }
  const boxOf = (mesh) => {
    mesh.geometry.computeBoundingBox();
    return mesh.geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld);
  };
  const turned = (box) => new THREE.Box3(new THREE.Vector3(-box.max.x, box.min.y, -box.max.z), new THREE.Vector3(-box.min.x, box.max.y, -box.min.z));
  fittings.front.forEach((mesh, index) => {
    const partner = fittings.rear[index];
    assert.equal(partner.userData.fittingClass, mesh.userData.fittingClass);
    const front = turned(boxOf(mesh));
    const rear = boxOf(partner);
    assert.ok(front.min.distanceTo(rear.min) < 1e-4 && front.max.distanceTo(rear.max) < 1e-4, `${mesh.userData.fittingClass} の2つの端が180°回した形になっていない`);
  });
  const boardPng = await readFile(new URL("../../../public/tamaden-1969/vehicle/deha200-destination-shibuya-futakotamagawaen.png", import.meta.url));
  assert.equal(boardPng.readUInt32BE(16), 1024);
  assert.equal(boardPng.readUInt32BE(20), Math.round(1024 * 174 / 682));

  const front = noseSurfaceNormalAt(1, 0.62, 1.06);
  const rear = noseSurfaceNormalAt(-1, 0.62, 1.06);
  assert.ok(Math.abs(front[0] - rear[0]) < 1e-12);
  assert.ok(Math.abs(front[1] - rear[1]) < 1e-12);
  assert.ok(Math.abs(front[2] + rear[2]) < 1e-12);

  within("destinationBoardCenterOffsetOverBodyWidth", Math.abs(FRONT_DESTINATION_BOARD.centerX) / 2.3);
  within("connectionBoardWidthOverDestinationBoardWidth", FRONT_CONNECTION_BOARD.width / FRONT_DESTINATION_BOARD.width);
  assert.ok(
    Math.abs(FRONT_CONNECTION_BOARD.centerX) - FRONT_CONNECTION_BOARD.width / 2
      > Math.abs(FRONT_DESTINATION_BOARD.centerX) + FRONT_DESTINATION_BOARD.width / 2,
    "connection board must be the smaller, lateral secondary sign",
  );
  assert.equal(FRONT_DESTINATION_BOARD.width, 0.682);
  assert.equal(FRONT_DESTINATION_BOARD.centerY, 1.255);
  assert.ok(FRONT_CONNECTION_BOARD.centerX < 0, "small board must appear on viewer right of the leading front");
  assert.ok(FRONT_FLEET_NUMBER_CENTER_X < 0, "fleet number must appear on viewer right of the leading front");
  // 連結板は主行先板と下端をそろえる（Sassy 0070）。
  assert.ok(Math.abs((FRONT_CONNECTION_BOARD.centerY - FRONT_CONNECTION_BOARD.height / 2) - (FRONT_DESTINATION_BOARD.centerY - FRONT_DESTINATION_BOARD.height / 2)) < 0.001);
  // 車番は標識灯の高さではなく、標識灯と前面窓の上端の間（Sassy 0070、正面図の「201」）。
  assert.ok(FRONT_FLEET_NUMBER.centerY > 2.45 && FRONT_FLEET_NUMBER.centerY < 2.62);
});

test("排障器は帯と支柱だけの枠で、レール幅までまっすぐ、外板に刺さらない（2026-10-20）", async () => {
  const { LIFEGUARD, LIFEGUARD_BAND_DEPTH, createLifeguardGeometries } = await import("../../../content/tamaden-1969/runtime/deha200Lifeguard.ts");
  const { bodySideXAt, bodySurfaceStationAt } = await import("../../../content/tamaden-1969/runtime/deha200Geometry.ts");
  const { bandGeometry, strutGeometries } = createLifeguardGeometries();
  // 中は空洞：支柱の間（長円の穴）と両端の尖りの近くには面が無い（Sassy 0070・保存車の写真）。
  assert.equal(strutGeometries.length, 3);
  const band = bandGeometry.getAttribute("position");
  for (let index = 0; index < band.count; index += 1) {
    const x = band.getX(index);
    const y = band.getY(index);
    const station = band.getZ(index);
    assert.ok(Math.abs(x) <= LIFEGUARD.halfWidth + 0.02, "排障器が幅の外へ出る");
    assert.ok(Math.abs(y - LIFEGUARD.centerY) <= LIFEGUARD.halfHeight + 1e-6, "排障器が高さの外へ出る");
    // 帯は上下の帯の内縁の外にだけある（中は空洞）。まっすぐな区間で確かめる。
    if (Math.abs(x) < LIFEGUARD.straightHalfWidth) {
      assert.ok(Math.abs(y - LIFEGUARD.centerY) >= LIFEGUARD.innerHalfHeight - 1e-6, "帯の間が埋まっている");
      assert.ok(station >= LIFEGUARD.frontStation - 1e-6 && station <= LIFEGUARD.frontStation + LIFEGUARD_BAND_DEPTH + 1e-6, "まっすぐな区間の前の縁が平らでない");
    }
    // 側面の輪郭の先端は車端から0.597 m（側面図、帯の奥行きを含む）。
    assert.ok(station <= 0.6 + 1e-3, "排障器の奥行きが図と違う");
    const side = bodySideXAt(y);
    if (Math.abs(x) < side) assert.ok(station < bodySurfaceStationAt(Math.abs(x) / side, y), `排障器が外板に刺さる（x ${x.toFixed(3)}, y ${y.toFixed(3)}）`);
  }
  assert.equal(LIFEGUARD.straightHalfWidth * 2, 1.372, "まっすぐな区間はレール幅");
});

test("車番と社紋の字は自前の字形で描ける（端末の書体に依らない）", async () => {
  const { letteringWidth } = await import("../../../content/tamaden-1969/runtime/vehicleLettering.ts");
  const style = { weight: 0.18, tracking: 0.12 };
  for (const text of ["0123456789", "201", "204", "206", "T.K.K."]) assert.ok(letteringWidth(text, style) > 0);
  assert.throws(() => letteringWidth("A", style), /字形が無い/);
  // 2026-10-24：数字「2・0・4」は作者が撮った保存車の写真4から描き直した塗りの字形を持ち、正面の車番はそれで描く。
  const { hasFilledGlyphs } = await import("../../../content/tamaden-1969/runtime/vehicleLettering.ts");
  assert.ok(hasFilledGlyphs("204"));
  const filledRow = letteringWidth("204", { weight: 0, tracking: 0.18, filled: true });
  assert.ok(filledRow > 2.6 && filledRow < 3.1, `塗りの字の並びの幅（字の高さ1あたり） ${filledRow.toFixed(2)}`);
});

test("前面の灯の筒・取手・蓋・ワイパー（Sassy 0070と形式図の正面図）", async () => {
  const THREE = await import("three");
  const { createFrontFittings } = await import("../../../content/tamaden-1969/runtime/deha200FrontFittings.ts");
  const { FRONT_FITTINGS, noseSurfaceDepthAt } = await import("../../../content/tamaden-1969/runtime/deha200Geometry.ts");
  const paint = new THREE.MeshBasicMaterial();
  const metal = new THREE.MeshBasicMaterial();
  const tailLens = new THREE.MeshBasicMaterial();
  const markerLens = new THREE.MeshBasicMaterial();
  const headlampGlass = new THREE.MeshBasicMaterial();
  const headlampReflector = new THREE.MeshBasicMaterial();
  const headlampBulb = new THREE.MeshBasicMaterial();
  const roof = new THREE.MeshBasicMaterial();
  const dark = new THREE.MeshBasicMaterial();
  const lamps = [-1, 1].flatMap((side) => [
    { x: side * 0.641, y: 2.67, length: FRONT_FITTINGS.lampPod.upperLength },
    { x: side * 0.752, y: 0.743, length: FRONT_FITTINGS.lampPod.lowerLength },
  ]);
  const group = createFrontFittings({ paintAt: () => paint, roof, metal, tailLens, markerLens, headlampGlass, headlampReflector, headlampBulb, dark }, lamps);
  const meshes = [];
  group.traverse((object) => { if (object.isMesh) meshes.push(object); });
  const byClass = (name) => meshes.filter((mesh) => mesh.userData.partClass === name);
  // 灯の筒は4つ。レンズの面は、筒の縁のどこでも外板より前（外板に埋もれない）。
  assert.equal(byClass("front-lamp-pod").length, 4);
  for (const lamp of lamps) {
    const lensMesh = meshes.find((mesh) => mesh.material === (lamp.y < 1.5 ? tailLens : markerLens) && Math.abs(mesh.position.x - lamp.x) < 1e-9 && Math.abs(mesh.position.y - lamp.y) < 1e-9);
    lensMesh.geometry.computeBoundingBox();
    const lensBack = lensMesh.geometry.boundingBox.min.z;
    for (let step = 0; step < 16; step += 1) {
      const angle = (step / 16) * Math.PI * 2;
      const r = FRONT_FITTINGS.lampPod.radius;
      assert.ok(lensBack > noseSurfaceDepthAt(lamp.x + r * Math.cos(angle), lamp.y + r * Math.sin(angle)), "灯の面が外板に埋もれる");
    }
  }
  // 取手：額2・行先板の下2・尾灯の上2・中央柱1・蓋1。脚の端は外板の中へ入らない（運転台から見えない）。
  assert.equal(byClass("front-handle").length, 8);
  for (const handle of byClass("front-handle")) {
    const position = handle.geometry.getAttribute("position");
    for (let index = 0; index < position.count; index += 1) {
      const x = position.getX(index);
      const y = position.getY(index);
      assert.ok(position.getZ(index) > noseSurfaceDepthAt(x, y) - FRONT_FITTINGS.handleBarRadius - 1e-3, "取手が外板の中へ入る");
    }
  }
  // 灯の筒と前照灯の筒は、外板の中へ入った部分を外板の上へ出してある。
  for (const housing of [...byClass("front-lamp-pod"), ...byClass("front-headlamp-housing")]) {
    const position = housing.geometry.getAttribute("position");
    for (let index = 0; index < position.count; index += 1) {
      const x = position.getX(index);
      const y = position.getY(index);
      if (y >= 3.045) continue;
      assert.ok(position.getZ(index) >= noseSurfaceDepthAt(x, y), `筒が外板の中へ入る（${housing.userData.partClass}）`);
    }
  }
  // 前照灯：正面図の外の輪 r 0.178 m・中心2.868 m、面は車端から0.42 m（側面図）。筒は屋根の頂の
  // 高さ（3.046 m）まで。
  const [headlamp] = byClass("front-headlamp-housing");
  headlamp.geometry.computeBoundingBox();
  const headBox = headlamp.geometry.boundingBox;
  assert.ok(Math.abs(headBox.max.y - (2.868 + 0.178)) < 0.002);
  assert.ok(Math.abs(headBox.max.z - (0.95 - 0.42)) < 0.002, `前照灯の面 ${headBox.max.z.toFixed(3)}`);
  // 額の屋根の色の範囲：下の縁は正面図の一点鎖線（前照灯の脇2.866 m、外は2.574 m）。
  const { foreheadRoofCapBoundaryY } = await import("../../../content/tamaden-1969/runtime/deha200FrontFittings.ts");
  assert.equal(foreheadRoofCapBoundaryY(0.1), 2.866);
  assert.equal(foreheadRoofCapBoundaryY(-0.9), 2.574);
  assert.ok(foreheadRoofCapBoundaryY(0.641) < 2.6, "標識灯は屋根の色の範囲に入る");
  assert.ok(foreheadRoofCapBoundaryY(FRONT_FITTINGS.foreheadHandle.x) > FRONT_FITTINGS.foreheadHandle.y, "額の取手は緑の上");
  // 描画の重さ（2026-10-23）：前面の部品は1端あたり15,000三角形まで。車体の直下へほどいて
  // 足すので、描画のまとめ（vehicleRenderMerge）で材質ごとに1つになる（group のままだと
  // 部品の数だけ draw call が増え、追尾視点で +726 だった）。
  const triangles = meshes.reduce((sum, mesh) => sum + (mesh.geometry.index ? mesh.geometry.index.count : mesh.geometry.getAttribute("position").count) / 3, 0);
  assert.ok(triangles <= 15000, `前面の部品の三角形 ${triangles}`);
  assert.equal(byClass("front-lower-lid").length, 1);
  // 屋根肩の取手は左右に上下2段（形式図の側面図・正面図、作者が撮った保存車の写真4）。
  assert.equal(byClass("front-shoulder-handle").length, 4);
  // ワイパーは運転台の側（x > 0、向かって右）だけ。
  const wiper = byClass("front-wiper");
  assert.ok(wiper.length > 0);
  for (const part of wiper) {
    part.geometry.computeBoundingBox();
    const box = part.geometry.boundingBox.clone().applyMatrix4(part.matrix.compose(part.position, part.quaternion, part.scale));
    assert.ok(box.min.x > 0.5, "ワイパーが運転台の側の窓の外にある");
  }
});

test("正面の車番は横に広く、端を平らに切った字（Sassy 0070・0110）", async () => {
  const style = FRONT_FLEET_NUMBER_STYLE;
  assert.equal(style.cap, "butt");
  const { widthScale, weight, tracking } = style;
  const { letteringWidth } = await import("../../../content/tamaden-1969/runtime/vehicleLettering.ts");
  // Sassy 0070（縦の縮みを直した値）：1字の外形の幅は高さの約0.8、字と字の隙間は約0.22。
  const inkWidth = 0.6 * widthScale + weight;
  assert.ok(inkWidth > 0.7 && inkWidth < 0.9, `1字の外形の幅 ${inkWidth.toFixed(2)}`);
  assert.ok(tracking - weight > 0.15 && tracking - weight < 0.3, `字の隙間 ${(tracking - weight).toFixed(2)}`);
  const rowWidth = letteringWidth("206", { weight, tracking, widthScale }) * FRONT_FLEET_NUMBER.letterHeight;
  // Sassy 0070の並びの幅は約0.27 m。
  assert.ok(rowWidth > 0.24 && rowWidth < 0.30, `並びの幅 ${rowWidth.toFixed(3)} m`);
});
