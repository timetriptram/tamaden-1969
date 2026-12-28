import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import {
  CAB_CLEAR_VOLUME,
  D_VEH_EYE,
  FRONT_GLASS_RECESS,
  FRONT_GLASS_THICKNESS,
  FRONT_PAINT_SPLIT_Y,
  FRONT_PILLAR_HALF_WIDTH,
  FRONT_WINDOW_CLEAR_HEIGHT,
  FRONT_WINDOW_CLEAR_WIDTH,
  FOREHEAD_LOWER_RADIUS,
  FOREHEAD_UPPER_RADIUS,
  NOSE_LOWER_RADIUS,
  DOUBLE_LEAF_DOOR_WIDTH,
  SIDE_WINDOW_CLEAR_HEIGHT,
  SINGLE_LEAF_DOOR_WIDTH,
  bodySideXAt,
  bodyRoofYAtX,
  frontPaneDepthAt,
  frontCreamLobeBoundaryPointsAt,
  frontCreamUpperBoundaryYAt,
  frontWindowCorners,
  frontWindowFrameOuterCorners3D,
  frontWindowGlassCorners3D,
  isCabEyeInsideVehicle,
  PLAN_TAPER_END_STATION,
  noseSurfaceDepthAt,
} from "../../../content/tamaden-1969/runtime/deha200Geometry.ts";
import {
  BOGIE_CENTER_OFFSET,
  PANTOGRAPH_Z,
  SIDE_LAYOUT_A,
  SIDE_LAYOUT_B,
  VEHICLE_HEIGHT,
  VEHICLE_LENGTH,
  VEHICLE_WIDTH,
  sideFeaturesFor,
} from "../../../content/tamaden-1969/runtime/deha200SideLayout.ts";
import {
  ROUTE_LENGTH,
  SHARED_TRACK_START,
  STOPS,
  TAMAGAWA_GEOREFERENCED_ROUTE,
  trackCentreSpacing_m,
  TRAIN_TRACK_OFFSET,
  elevationFor,
  routeX,
  routeZ,
} from "../../../content/tamaden-1969/runtime/tamadenRoute.ts";
import { loadRuntime } from "./runtimeModule.mjs";


async function render() {
  const workerUrl = new URL("../../../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  return worker.fetch(
    new Request("http://localhost/", { headers: { accept: "text/html" } }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
}

test("玉電シミュレーターと主要操作をSSRする", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);
  const html = await response.text();

  assert.match(html, /TimeTripTram/);
  assert.match(html, /デハ200形 運転画面/);
  // 車体検査・計測は道具ドロワーへ移り、既定では描かれない。
  // ワープは2026-10-21の作者指示で、行き先の隣（速度計の上）へ戻った。
  // 2026-10-31（08c8be4）に行き先と停留場を主幹制御器の上の1つのボタンにまとめ、
  // ワープはそのメニューの路線図で停留場を押して移る形になった。
  assert.match(html, /aria-label="行き先と停留場"/);
  assert.match(html, /aria-label="停留場へ移る"/);
  assert.match(html, /aria-label="三軒茶屋へ移る"/);
  assert.doesNotMatch(html, /車体検査モードを開始/);
  assert.match(html, /ツールパネルを開く/);
  assert.match(html, /aria-controls="tool-drawer"/);
  assert.doesNotMatch(html, />路線図</);
  // 出典を常に出す。書き方は1969年版と2025年版で同じ（principles.md「画面の出典の書き方」）。
  // 句ごとに span で包むので、タグを除いた字の並びで確かめる。
  const creditText = html.replace(/<[^>]+>/g, "");
  assert.match(creditText, /PLATEAU（国土交通省）を加工/);
  assert.match(html, /© OpenStreetMap/);
  assert.match(html, /運転席/);
  assert.match(html, /追尾/);
  assert.match(html, /俯瞰/);
  // 出発ボタンは無い。力行で走り出し、止めるのは一時停止（2026-10-04）。
  assert.doesNotMatch(html, />出発</);
  assert.match(html, /aria-label="一時停止"/);
  assert.match(html, /力行/);
  assert.match(html, /制動/);
  assert.match(html, /aria-label="速度計"/);
  assert.match(html, /aria-label="主幹制御器"/);
  // 寄り引きは焦点距離で言う（ズームの倍率ではない）。
  assert.match(html, /data-focal-length-mm="[\d.]+"/);
  assert.doesNotMatch(html, /ズーム|data-zoom-level/);
  // 題字・課業・進行図・説明文の帯は運転画面に出さない。
  assert.doesNotMatch(html, /TOKYO · SHOWA 44|運転士課業|玉川線 進行図|1969年史料考証 · /);
  assert.doesNotMatch(html, /Your site is taking shape|Building your site|codex-preview/i);
});

test("運転・資料・道具の3層：トップバーは運転と資料だけで、道具と年代は触れて開ける", async () => {
  const html = await (await render()).text();
  // 運転に要らないものがトップバーに並ぶと、どれが運転用なのか画面から読めない。
  const topbarStart = html.indexOf('<nav class="top-actions"');
  const topbar = html.slice(topbarStart, html.indexOf("</nav>", topbarStart));
  assert.ok(topbar.length > 0, "トップバーが無い");
  for (const stray of ["停留場へワープ", "描画品質", "車体検査", "計測", "検査視点", "開発"]) {
    assert.ok(!topbar.includes(stray), `トップバーに「${stray}」がある`);
  }
  // リセットは 2026-11-12 にやめた（行き先の渋谷と、視点の一覧の今の視点で戻す）。
  for (const kept of ["走行音", "出典"]) {
    assert.ok(topbar.includes(kept), `トップバーに「${kept}」が無い`);
  }
  // 道具への入口は、タッチで押せるボタン（キーボードだけにするとタブレットで届かない）。
  // 名前は「ツール」で、開発者向けの隠し機能ではない。
  assert.match(topbar, /<button[^>]*class="menu-tile tool-toggle"[^>]*aria-controls="tool-drawer"[^>]*aria-label="ツールパネルを開く"/);
  // 年代は1タップのトグル。メニューから選ぶ select ではない。
  // 開いたときは2025年版。その右、同じ枠の中に透過ビューの入・切（2026-11-11 作者）。
  assert.match(html, /<div class="era-switch" role="group" aria-label="年代切り替え"><button[^>]*aria-pressed="false">1969<\/button><button[^>]*aria-pressed="true">2025<\/button><button[^>]*class="sight-aid-button[^"]*"[^>]*aria-pressed="(true|false)"/);
  assert.doesNotMatch(html, /<select/);
  // 行き先と停留場は主幹制御器の上（2026-10-31 作者）。
  const masterColumn = html.slice(html.indexOf('class="handle-instruments master-instruments"'));
  const routeMenuAt = masterColumn.indexOf('aria-label="行き先と停留場"');
  assert.ok(routeMenuAt >= 0 && routeMenuAt < masterColumn.indexOf('aria-label="主幹制御器"'), "行き先と停留場が主幹制御器の上に無い");
  // 版の切り替えの状態を、外から読める。
  assert.match(html, /data-world-lifecycle="idle"/);
});

test("下高井戸線の線形は調べている途中の案で、運転には使わない", async () => {
  const draft = JSON.parse(await readFile(new URL("../../../content/tamaden-1969/reference/annotations/REF-RTE-SHIMOTAKAIDO-1969-ALIGNMENT-DRAFT.geojson", import.meta.url), "utf8"));
  assert.equal(draft.status, "historical-alignment-draft-visually-compared");
  assert.ok(draft.features.every((feature) => feature.properties.runtimeAdopted === false));
});

test("史実の路線区分・停留場・扉と窓の配置を固定している", () => {
  assert.equal(SHARED_TRACK_START, 416.0);
  for (const stop of ["渋谷", "上通", "大橋"]) {
    assert.ok(STOPS.some((candidate) => candidate.name === stop), stop);
  }
  const doors = [...SIDE_LAYOUT_A, ...SIDE_LAYOUT_B].filter((feature) => feature.kind !== "window" && feature.kind !== "pocket");
  assert.ok(doors.every((door) => door.width === (door.kind === "singleDoor" ? SINGLE_LEAF_DOOR_WIDTH : DOUBLE_LEAF_DOOR_WIDTH)));
  assert.equal(SINGLE_LEAF_DOOR_WIDTH, 1.06);
  assert.equal(DOUBLE_LEAF_DOOR_WIDTH, 1.42);
  assert.equal(SIDE_WINDOW_CLEAR_HEIGHT, 0.9);
  // The cab-end door/window/quarter-light spacing itself (including the
  // pillar to the quarter-light and clearance to the first passenger
  // window) is checked against the live SIDE_LAYOUT_A/glazingForFeature
  // source in cab-end-geometry-feasibility.test.mjs, which also verifies
  // every cutout stays within shell geometry that actually exists at that
  // height — a stale hand-computed single-door z here previously drifted
  // out of sync with that real check.
  const count = (layout, kind) => layout.filter((feature) => feature.kind === kind).length;
  assert.equal(count(SIDE_LAYOUT_A, "window"), 5);
  assert.equal(count(SIDE_LAYOUT_A, "singleDoor"), 1);
  assert.equal(count(SIDE_LAYOUT_A, "doubleDoor"), 1);
  assert.equal(count(SIDE_LAYOUT_B, "window"), 6);
  assert.equal(count(SIDE_LAYOUT_B, "singleDoor"), 0);
  assert.equal(count(SIDE_LAYOUT_B, "doubleDoor"), 1);
  // 反対側は連接中心まわりの180度回転：A/Bを入れ替えてzを反転する。
  assert.equal(sideFeaturesFor(0, -1), SIDE_LAYOUT_A);
  assert.equal(sideFeaturesFor(1, -1), SIDE_LAYOUT_B);
  assert.deepEqual(sideFeaturesFor(0, 1), SIDE_LAYOUT_B.map((feature) => ({ ...feature, z: -feature.z })));
  assert.deepEqual(sideFeaturesFor(1, 1), SIDE_LAYOUT_A.map((feature) => ({ ...feature, z: -feature.z })));
});

test("画面の操作はつかんで引け、ブラウザに流されない（CSS）", async () => {
  // 描画の canvas は指で引いてもページが流れず、引いているあいだはつかむカーソルになる。
  const css = await readFile(new URL("../../../app/globals.css", import.meta.url), "utf8");
  const declarations = (selector) => {
    const rule = css.split("}").find((block) => block.split("{")[0].trim().split("\n").pop().trim() === selector);
    assert.ok(rule, `${selector} の規則が無い`);
    return Object.fromEntries(rule.split("{")[1].split(";").map((pair) => pair.split(":").map((part) => part.trim())).filter(([key]) => key));
  };
  assert.equal(declarations(".three-canvas")["touch-action"], "none");
  assert.equal(declarations('.three-canvas[data-dragging="true"]').cursor, "grabbing");
});

test("先頭は腰下が最前で、V字前面窓と中央ピラーがdatum対称になる", () => {
  assert.equal(NOSE_LOWER_RADIUS, 0.95);
  assert.equal(FOREHEAD_LOWER_RADIUS, 0.5);
  assert.equal(FOREHEAD_UPPER_RADIUS, 2);
  assert.equal(bodyRoofYAtX(0), 3.045);
  const centerSamples = Array.from({ length: 242 }, (_, index) => {
    const y = 0.59 + index * 0.01;
    return { y, depth: noseSurfaceDepthAt(0, y) };
  });
  const frontmost = centerSamples.reduce((best, sample) => sample.depth > best.depth ? sample : best);
  assert.ok(frontmost.y < FRONT_PAINT_SPLIT_Y, `frontmost y=${frontmost.y.toFixed(2)} must be below the waist datum`);
  assert.ok(frontmost.depth > noseSurfaceDepthAt(0, 2.59) + 0.2);

  // 2026-08-21: 外板と先頭を平端面で切るのをやめたので、継ぎ目は
  // 平端面ではなく絞り終端(PLAN_TAPER_END_STATION)にある。そこは平面輪郭が
  // 平らになる位置で、全高さで同じstationになる＝継ぎ目が平面であることを見る。
  // 旧assertionは「平端面で張り出し0」という、稜線の原因そのものを固定していた。
  for (const y of [0.78, 1.15, 1.62, 2.2, 2.75]) {
    const sideX = bodySideXAt(y);
    const joinStationM = NOSE_LOWER_RADIUS - noseSurfaceDepthAt(sideX, y);
    assert.ok(
      Math.abs(joinStationM - PLAN_TAPER_END_STATION) < 1e-6,
      `nose must join the flat run on one plane at y=${y} (got ${joinStationM.toFixed(4)} m)`,
    );
  }

  const left = frontWindowCorners(-1);
  const right = frontWindowCorners(1);
  for (let index = 0; index < left.length; index += 1) {
    assert.equal(left[index].x, -right[index].x);
    assert.equal(left[index].y, right[index].y);
    assert.ok(noseSurfaceDepthAt(left[index].x, left[index].y) >= frontPaneDepthAt(left[index].x, left[index].y));
  }
  const leftOuterFrame = frontWindowFrameOuterCorners3D(-1);
  const rightOuterFrame = frontWindowFrameOuterCorners3D(1);
  // 柱の半幅は外板の開口の柱の側の縁（2026-10-23。正面図のvectorで0.049 m）。
  const averageInnerHalfWidth = (Math.abs(rightOuterFrame[0].x) + Math.abs(rightOuterFrame[3].x)) / 2;
  assert.ok(Math.abs(averageInnerHalfWidth - FRONT_PILLAR_HALF_WIDTH) < 0.005);
  const glassGap = Math.min(...right.map((point) => point.x)) - Math.max(...left.map((point) => point.x));
  const frameGap = Math.min(...rightOuterFrame.map((point) => point.x)) - Math.max(...leftOuterFrame.map((point) => point.x));
  assert.ok(Math.abs(glassGap - 0.15) < 0.006, `front glass interval=${glassGap.toFixed(3)} m`);
  assert.ok(Math.abs(frameGap - 0.1) < 0.006, `front frame interval=${frameGap.toFixed(3)} m`);

  const pane = frontWindowGlassCorners3D(1);
  const ab = { x: pane[1].x - pane[0].x, y: pane[1].y - pane[0].y, z: pane[1].z - pane[0].z };
  const ac = { x: pane[2].x - pane[0].x, y: pane[2].y - pane[0].y, z: pane[2].z - pane[0].z };
  const bc = { x: pane[2].x - pane[1].x, y: pane[2].y - pane[1].y, z: pane[2].z - pane[1].z };
  const cd = { x: pane[3].x - pane[2].x, y: pane[3].y - pane[2].y, z: pane[3].z - pane[2].z };
  const normal = {
    x: ab.y * ac.z - ab.z * ac.y,
    y: ab.z * ac.x - ab.x * ac.z,
    z: ab.x * ac.y - ab.y * ac.x,
  };
  const ad = { x: pane[3].x - pane[0].x, y: pane[3].y - pane[0].y, z: pane[3].z - pane[0].z };
  assert.ok(Math.abs(normal.x * ad.x + normal.y * ad.y + normal.z * ad.z) < 1e-12, "all four windscreen vertices must be coplanar");
  const length = (vector) => Math.hypot(vector.x, vector.y, vector.z);
  const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
  assert.ok(Math.abs(length(ab) - FRONT_WINDOW_CLEAR_WIDTH) < 1e-12);
  assert.ok(Math.abs(length(ad) - FRONT_WINDOW_CLEAR_HEIGHT) < 1e-12);
  assert.ok(Math.abs(dot(ab, ad)) < 1e-12, "windscreen width and height axes must remain perpendicular in 3D");
  assert.ok(Math.abs(length(cd) - FRONT_WINDOW_CLEAR_WIDTH) < 1e-12, "opposite horizontal edges must be equal");
  assert.ok(Math.abs(length(bc) - FRONT_WINDOW_CLEAR_HEIGHT) < 1e-12, "opposite vertical edges must be equal");
  assert.ok(Math.abs(ab.x + cd.x) < 1e-12 && Math.abs(ab.y + cd.y) < 1e-12 && Math.abs(ab.z + cd.z) < 1e-12, "horizontal edges must be parallel");
  assert.ok(Math.abs(ad.x - bc.x) < 1e-12 && Math.abs(ad.y - bc.y) < 1e-12 && Math.abs(ad.z - bc.z) < 1e-12, "vertical edges must be parallel");
  assert.ok(FRONT_GLASS_RECESS > 0);
  assert.ok(FRONT_GLASS_THICKNESS > 0);
  // 2026-10-10：上の境界は正面図の点線のvector（REF-VEH-FRONT-PAINT-TRACE）。側面の端で
  // 塗り分けdatumに一致し、窓の下（x約0.65）で最も高い。
  assert.ok(Math.abs(frontCreamUpperBoundaryYAt(1) - FRONT_PAINT_SPLIT_Y) < 0.002);
  assert.ok(frontCreamUpperBoundaryYAt(0.6) > FRONT_PAINT_SPLIT_Y);
  const glass = frontWindowGlassCorners3D(1);
  const glassBottomAt = (x) => glass[0].y + ((glass[1].y - glass[0].y) * (x - glass[0].x)) / (glass[1].x - glass[0].x);
  for (let index = 0; index <= 40; index += 1) {
    const { upper } = frontCreamLobeBoundaryPointsAt(index / 40);
    if (upper.x < glass[0].x || upper.x > glass[1].x) continue;
    assert.ok(upper.y < glassBottomAt(upper.x), "cream upper boundary must remain clear of the front windows");
  }

  // The monocoque skin remains smooth independently of the recessed window
  // planes, especially across the forehead above the glazing.
  const epsilon = 0.002;
  const normalAt = (x, y) => {
    const dx = (noseSurfaceDepthAt(x + epsilon, y) - noseSurfaceDepthAt(x - epsilon, y)) / (epsilon * 2);
    const dy = (noseSurfaceDepthAt(x, y + epsilon) - noseSurfaceDepthAt(x, y - epsilon)) / (epsilon * 2);
    const length = Math.hypot(dx, dy, 1);
    return [-dx / length, -dy / length, 1 / length];
  };
  const angleDegrees = (a, b) => Math.acos(Math.max(-1, Math.min(1,
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  ))) * 180 / Math.PI;
  for (const fractionAcrossHalfBody of [0.25, 0.5, 0.75, 0.9]) {
    let prior;
    for (let y = 0.3; y <= 2.95; y += 0.01) {
      const normal = normalAt(bodySideXAt(y) * fractionAcrossHalfBody, y);
      if (prior) assert.ok(angleDegrees(prior, normal) < 8, `normal wrinkle at y=${y.toFixed(2)}`);
      prior = normal;
    }
  }
  for (const y of [1.5, 1.9, 2.35, 2.55, 2.75, 2.91]) {
    const sideX = bodySideXAt(y);
    let prior = noseSurfaceDepthAt(0, y);
    for (let index = 1; index <= 100; index += 1) {
      const current = noseSurfaceDepthAt((sideX * index) / 100, y);
      assert.ok(current <= prior + 1e-10, `local nose bulge at x-step=${index}, y=${y}`);
      prior = current;
    }
  }
});

test("左側通行・複線・実距離の基本値を固定している", async () => {
  const { createRuntimeControls } = await loadRuntime("runtimeControls.ts");
  // 2026-08-16のCP-000再較正で1,635.7m→1,684.3mへ伸び、2026-10-16から
  // 運転は三軒茶屋（3,307.3 m）まで。
  assert.ok(ROUTE_LENGTH > 3250 && ROUTE_LENGTH < 3350);
  // 2026-11-01、写真4枚の交差比の測り（2.77〜2.88 m）から3.2 mを2.8 mにした。
  assert.equal(trackCentreSpacing_m, 2.8);
  assert.equal(TRAIN_TRACK_OFFSET, trackCentreSpacing_m / 2);
  assert.equal(TAMAGAWA_GEOREFERENCED_ROUTE.trafficSide, "left");
  assert.equal(TAMAGAWA_GEOREFERENCED_ROUTE.status, "provisional");
  assert.equal(TAMAGAWA_GEOREFERENCED_ROUTE.coordinateMode, "georeferenced");
  assert.ok(STOPS.every((stop, index) => index === 0 || stop.distance > STOPS[index - 1].distance));
  assert.deepEqual(STOPS.map((stop) => stop.name), ["渋谷", "上通", "大橋", "玉電池尻", "三宿", "三軒茶屋"]);
  // 2026-08-16のCP-000再較正で、CP-000はTAMADEN_LOCAL_ORIGIN（PLATEAU統合用に
  // B03で固定した原点、この再較正では変更していない）から東へ約49.7m・北へ約
  // 4.9mの位置へ移動した。routeX(0)/routeZ(0)はもう原点近傍ではない。
  // 2026-08-20、渋谷スロートを航空写真traceから引き直した際に起点もCP-T000へ
  // 置き換わり、さらに5.45m移動した（(50.06,-4.99)→(54.87,-2.43)）。起点は
  // ホーム位置そのものなので、traceのdatumと一緒に動くのが正しい。
  assert.ok(Math.abs(routeX(0) - 54.87) < 1);
  assert.ok(Math.abs(routeZ(0) - -2.43) < 1);
  // 起点は玉電ビルの2階（周りの地面15.77 m＋3.91 m）。
  assert.ok(elevationFor(0) > 19 && elevationFor(0) < 20.5);
  // 三軒茶屋は渋谷の西南西約3.2 km。
  assert.ok(routeX(ROUTE_LENGTH) < -2600);
  assert.ok(routeZ(ROUTE_LENGTH) > 1650);
  assert.equal(VEHICLE_LENGTH, 21);
  assert.equal(VEHICLE_WIDTH, 2.3);
  assert.equal(VEHICLE_HEIGHT, 3.635);
  assert.equal(BOGIE_CENTER_OFFSET, 6.985);
  assert.equal(PANTOGRAPH_Z, -7.09);
  // 模擬の時間は実時間と同じ速さで始まる。
  assert.equal(createRuntimeControls(false).sim.timeScale, 1);
});

test("運転士眼点とcab clear volumeを車両datumとして固定している", () => {
  assert.equal(isCabEyeInsideVehicle(), true);
  assert.ok(Math.abs(D_VEH_EYE.z) > 8.8 && Math.abs(D_VEH_EYE.z) < 10.5);
  // 立って運転する成人の目の高さ（床＋約1.53 m、2026-10-10）。床は形式図の0.59 m（2026-10-24）。
  assert.equal(D_VEH_EYE.y, 2.12);
  assert.ok(Math.abs(D_VEH_EYE.x) < 0.5);
  assert.ok(Math.abs(CAB_CLEAR_VOLUME.nearZ) <= Math.abs(D_VEH_EYE.z));
  assert.ok(Math.abs(CAB_CLEAR_VOLUME.farZ) > 10.5);
  assert.ok(CAB_CLEAR_VOLUME.halfWidthFar > CAB_CLEAR_VOLUME.halfWidthNear);
  assert.ok(CAB_CLEAR_VOLUME.bottomY < D_VEH_EYE.y);
  assert.ok(CAB_CLEAR_VOLUME.topY > D_VEH_EYE.y);
});

test("タイトル画像は実シミュレーター描画の1200×630 PNGを使う", async () => {
  const png = await readFile(new URL("../../../public/og.png", import.meta.url));
  assert.equal(png.subarray(1, 4).toString("ascii"), "PNG");
  assert.equal(png.readUInt32BE(16), 1200);
  assert.equal(png.readUInt32BE(20), 630);
});

test("配信フォントはローカル絶対パスに依存しない", async () => {
  // next/font を使うと、build したマシンのフォントのパスが server の bundle に入る。
  const serverBundle = await readFile(new URL("../../../dist/server/index.js", import.meta.url), "utf8");
  assert.doesNotMatch(serverBundle, /\.vinext\/fonts|Codex\/20\d\d-\d\d-\d\d/);
});

test("手元の原本のパスを配信しない", async () => {
  const chunksDirectory = new URL("../../../dist/client/_next/static/chunks/", import.meta.url);
  const chunks = await Promise.all((await readdir(chunksDirectory)).filter((name) => name.endsWith(".js"))
    .map((name) => readFile(new URL(name, chunksDirectory), "utf8")));
  const bundle = chunks.join("\n");
  // 出典の窓は地図の出典・謝辞・書体とソフトウェアだけにした（2026-11-02 作者）。資料の一つずつの出典は窓に出さない。
  assert.ok(!bundle.includes("REF-VEH-MASTER-001_deha200-form-drawing.pdf"), "手元の原本のパスを配信している");
  // 資料の原本の置き場（git の外）のパスは、どれも配信しない。
  assert.ok(!bundle.includes("reference/raw/"), "資料の原本のパスを配信している");
});
