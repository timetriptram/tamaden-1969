// 2025年版の年代の層（layers/*.ts）を、本物の索引とタイルで組んで確かめる。
// 文脈（EditionLayerContext）と fetch は editionLayerHarness.mjs の代わりを使う。
import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";

import { createEditionLayerContext, servePublicFiles, settle } from "./editionLayerHarness.mjs";
import { loadRuntime } from "./runtimeModule.mjs";

const requested = servePublicFiles();
const MODERN = "tamaden-2025";
const { buildBuildings2025Layer } = await loadRuntime("layers/buildings2025.ts");
const { buildLandmarks2025Layer } = await loadRuntime("layers/landmarks2025.ts");
const { sightAidsFor, trackTraceShownFor } = await loadRuntime("modernSightAids.ts");
const { buildFabric2025Layer } = await loadRuntime("layers/fabric2025.ts");
const { buildElevated2025Layer } = await loadRuntime("layers/elevated2025.ts");
const { createEditionChange } = await loadRuntime("editionChange.ts");

const tilesOf = (group) => group.children.map((mesh) => mesh.userData.routeRangeM);

test("建物のタイルは、電車の居る所を言われるまで読まず、言われた所の前後を読む", async () => {
  const harness = await createEditionLayerContext(MODERN);
  buildBuildings2025Layer(harness.ctx, harness.spec("modern-buildings"));
  await settle();
  const group = harness.worldRoot.getObjectByName("modern-buildings");
  assert.ok(group, "建物の group が無い");
  // 起点（渋谷）で決め打ちに読むと、大橋に居ても渋谷のタイルが載る。
  assert.deepEqual(group.children, [], "走行位置を知る前にタイルを読んでいる");
  assert.equal(harness.updaters.length, 1, "走行位置の更新を登録していない");

  harness.updaters[0](1600);
  await settle();
  const near = tilesOf(group);
  assert.ok(near.some(([from, to]) => from <= 1600 && 1600 <= to), `1,600 m のタイルが無い：${JSON.stringify(near)}`);
  assert.ok(near.every(([from, to]) => to > 1600 - 600 && from < 1600 + 600), `遠いタイルまで読んでいる：${JSON.stringify(near)}`);

  // ワープ：新しい所の前後に入れ替わる。
  harness.updaters[0](3000);
  await settle();
  const after = tilesOf(group);
  assert.ok(after.some(([from, to]) => from <= 3000 && 3000 <= to));
  assert.ok(after.every(([, to]) => to > 3000 - 600), `前の所のタイルが残っている：${JSON.stringify(after)}`);
});

test("軌道が中を通る建物は別の材質へ回り、運転席・客席でも透ける。ほかの棟は追尾・俯瞰の視線の筒だけ。どれもくり抜かない", async () => {
  const harness = await createEditionLayerContext(MODERN);
  buildBuildings2025Layer(harness.ctx, harness.spec("modern-buildings"));
  await settle();
  const group = harness.worldRoot.getObjectByName("modern-buildings");
  // 全線を一度ずつ読んで、portal の棟を持つタイルを探す。
  const withPortal = [];
  for (let distanceM = 0; distanceM < 3400; distanceM += 250) {
    harness.updaters[0](distanceM);
    await settle();
    for (const mesh of group.children) if (mesh.userData.portalCount > 0 && !withPortal.includes(mesh)) withPortal.push(mesh);
  }
  assert.ok(withPortal.length > 0, "軌道が中を通る棟を持つタイルが無い");
  for (const mesh of withPortal) {
    const materials = mesh.material;
    const portalIndex = materials.length - 1;
    const portal = harness.portalFade.get(materials[portalIndex]);
    assert.equal(portal.carve, undefined, "portal の棟をくり抜いている");
    assert.notEqual(portal.sightOnly, true, "portal の棟が運転席・客席で透けない");
    assert.equal(materials[portalIndex].side, THREE.DoubleSide);
    for (const material of materials.slice(0, portalIndex)) {
      const fade = harness.portalFade.get(material);
      assert.equal(fade.carve, undefined, "ふつうの棟までくり抜く");
      assert.equal(fade.sightOnly, true);
    }
    // portal の棟の三角形は、portal の材質で描く。
    assert.ok(mesh.geometry.groups.some((group) => group.materialIndex === portalIndex && group.count > 0), `${mesh.name} に portal の面が無い`);
  }
});

test("ランドマークの外皮は実写を片面で描き、中には無地の殻を裏面で足す", async () => {
  const harness = await createEditionLayerContext(MODERN);
  buildLandmarks2025Layer(harness.ctx, harness.spec("modern-landmarks"));
  await settle();
  const group = harness.worldRoot.getObjectByName("modern-landmarks");
  const seen = new Set();
  const approaching = new Set();
  // 全線を順に読む。窓の外の棟は外れるので、読むたびにそのとき載っている棟を見る。
  for (let distanceM = 0; distanceM < 3400; distanceM += 200) {
    harness.updaters[0](distanceM);
    await settle();
    const skins = group.children.filter((mesh) => mesh.userData.partClass !== "modern-landmark-interior");
    const interiors = group.children.filter((mesh) => mesh.userData.partClass === "modern-landmark-interior");
    // 全棟に殻を足す。帯±40 mの建物は、脇をかすめるときにカメラが中へ入る。
    assert.equal(interiors.length, skins.length);
    for (const skin of skins) {
      if (seen.has(skin.name)) continue;
      seen.add(skin.name);
      const interior = group.getObjectByName(`${skin.name}-interior`);
      assert.ok(interior, `${skin.name} に殻が無い`);
      // 殻は外皮と同じ形を裏から描く。実写は内側へ回さない（「中はこう見える」と言ったことになる）。
      assert.equal(interior.geometry, skin.geometry);
      assert.equal(interior.material.side, THREE.BackSide);
      assert.equal(interior.material.map, null);
      // 外皮は片面。両面にすると、中で壁の裏に同じ実写が鏡像で見える。
      const skinMaterials = Array.isArray(skin.material) ? skin.material : [skin.material];
      for (const material of skinMaterials) assert.equal(material.side, THREE.FrontSide);
      const skinFade = harness.portalFade.get(skinMaterials[0]);
      const interiorFade = harness.portalFade.get(interior.material);
      // 殻は消えるところまで落とす（0.16 のままだと暗い面が残る）。稜線は残さない。
      assert.equal(interiorFade.minAlpha, 0);
      assert.equal(interiorFade.rimAlpha, 0);
      // どの棟もくり抜かず、視線の筒で透かす。
      assert.equal(skinFade.carve, undefined, `${skin.name} をくり抜いている`);
      assert.equal(interiorFade.carve, undefined);
      assert.equal(skinFade.sightOnly, true);
      assert.equal(interiorFade.sightOnly, true);
      const registration = harness.veilRegistrations.get(skin);
      assert.ok(registration, `${skin.name} を膜に登録していない`);
      assert.equal(registration.interior, interior);
      if (registration.approach) approaching.add(skin.name);
    }
  }
  assert.ok(seen.size > 0, "ランドマークを1棟も読んでいない");
  // 近づくと膜にするのは軌道が中を通る棟（portal）だけ。脇に建っているだけの棟まで膜にすると、通り過ぎるたびに街が消える。
  assert.ok(approaching.size > 0 && approaching.size < seen.size, `近づくと膜にする棟 ${approaching.size} / ${seen.size}`);
  assert.ok(approaching.has("modern-landmark-shibuya-station-block"), "渋谷の駅ビルを近づくと膜にする棟にしていない");
  assert.ok(requested.some((path) => /\/modern\/landmarks\//.test(path)));
});

test("透かしは電車を見る視点だけで開き、レビューと点検では建物をそのまま描く", () => {
  // 線画（portal）は運転席・客席・追尾・俯瞰・見どころ。透過（視線の筒）は外から見る視点だけ。
  assert.deepEqual(sightAidsFor("cab", false), { portal: true, sightTube: false });
  assert.deepEqual(sightAidsFor("passenger", false), { portal: true, sightTube: false });
  assert.deepEqual(sightAidsFor("follow", false), { portal: true, sightTube: true });
  assert.deepEqual(sightAidsFor("map", false), { portal: true, sightTube: true });
  assert.deepEqual(sightAidsFor("sights", false), { portal: true, sightTube: true });
  assert.deepEqual(sightAidsFor("review", false), { portal: false, sightTube: false });
  for (const mode of ["cab", "passenger", "follow", "map", "review"]) {
    assert.deepEqual(sightAidsFor(mode, true), { portal: false, sightTube: false }, `点検中の ${mode}`);
  }
});

test("作者が切った物は、どの視点でも効かない。点検では入れていても透かさない", () => {
  // 追尾で街を見せたい：線画と透過を切る。
  assert.deepEqual(sightAidsFor("follow", false, { portal: false, sightTube: false }), { portal: false, sightTube: false });
  // 線画だけ残す。
  assert.deepEqual(sightAidsFor("map", false, { portal: true, sightTube: false }), { portal: true, sightTube: false });
  // 透過を入れていても、運転席から筒を通しても意味が無いので効かない。
  assert.deepEqual(sightAidsFor("cab", false, { portal: false, sightTube: true }), { portal: false, sightTube: false });
  // 車体の点検は車体を見るので透かさない。
  assert.deepEqual(sightAidsFor("follow", true, { portal: true, sightTube: true }), { portal: false, sightTube: false });
});

test("隠れた軌道は、透過ビューによらず電車を見る視点で出し、レビューと点検では出さない", () => {
  for (const mode of ["cab", "passenger", "follow", "map", "sights"]) assert.equal(trackTraceShownFor(mode, false), true, mode);
  assert.equal(trackTraceShownFor("review", false), false);
  assert.equal(trackTraceShownFor("follow", true), false);
});

test("LOD2で立っている棟を記録し、外れたら消す。そのたびに LOD1 から同じ棟を外し直す", async () => {
  const harness = await createEditionLayerContext(MODERN);
  buildLandmarks2025Layer(harness.ctx, harness.spec("modern-landmarks"));
  await settle();
  const group = harness.worldRoot.getObjectByName("modern-landmarks");
  const loadedIds = () => new Set(group.children
    .filter((mesh) => mesh.userData.partClass !== "modern-landmark-interior")
    .map((mesh) => mesh.name.replace(/^modern-landmark-/, "")));
  harness.updaters[0](300);
  await settle();
  const atShibuya = loadedIds();
  assert.ok(atShibuya.size > 0);
  assert.deepEqual([...harness.standing().ids].sort(), [...atShibuya].sort());
  const recomposes = harness.lod1Recomposes.count;
  assert.ok(recomposes > 0);
  harness.updaters[0](3000);
  await settle();
  const atSangenjaya = loadedIds();
  assert.deepEqual([...harness.standing().ids].sort(), [...atSangenjaya].sort(), "外れた棟が LOD2 の記録に残っている");
  assert.ok(harness.lod1Recomposes.count > recomposes);
});

test("高架の桁は、OSM の layer から出した道（首都高）だけから作り、地面の道としては描かない", async () => {
  const harness = await createEditionLayerContext(MODERN);
  buildFabric2025Layer(harness.ctx, harness.spec("modern-fabric"));
  await settle();
  harness.updaters[0](1600);
  await settle();
  const readTile = async (path) => JSON.parse(await (await fetch(`/tamaden-1969/modern/${path}`)).text());
  const index = await readTile("streets-index.json");
  const base = await readTile("streets-base.json");
  const loaded = index.tiles.filter((tile) => requested.includes(`/tamaden-1969/modern/${tile.path}`) && tile.fromM <= 1600 + 600 && tile.toM >= 1600 - 600);
  const roads = [...base.roads, ...(await Promise.all(loaded.map((tile) => readTile(tile.path)))).flatMap((tile) => tile.roads ?? [])];
  const expected = new Set(roads.filter((road) => road.layer > 0 && road.deckSource === "derived-from-osm-layer").map((road) => road.id));
  const decks = new Set();
  harness.worldRoot.traverse((object) => {
    // 1969年の建築限界へ入る床（三軒茶屋入口・池尻出口の、地面から上がる区間）は、全部が半透明の側（phase）に入る。
    const match = /^modern-elevated-deck-(.+)-(?:\d+|undefined|measured|walls|underside|marking|barriers)$/.exec(object.name)
      ?? /^modern-elevated-phase-(.+)-\d+$/.exec(object.name);
    if (match) decks.add(match[1]);
  });
  assert.ok(expected.size > 0, "この窓に首都高の道が無い");
  assert.deepEqual([...decks].sort(), [...expected].sort());
  // PLATEAU の高架の上の縁の壁（点群で測った高さ）は、床・桁を作らず壁だけ。
  const parapets = roads.filter((road) => road.deckSource === "plateau-brid-parapet");
  for (const road of parapets) {
    const mesh = harness.worldRoot.getObjectByName(`modern-elevated-parapet-${road.id}`);
    assert.ok(mesh, `${road.id} の壁が無い`);
    assert.equal(harness.worldRoot.getObjectByName(`modern-elevated-deck-${road.id}-walls`), undefined);
  }
  // 歩道と交差点は、載っているタイルの道を合わせてから組む（タイルの境で切れない）。
  assert.ok(harness.worldRoot.getObjectByName("modern-footways"), "歩道が無い");
  assert.ok(harness.worldRoot.getObjectByName("modern-junctions"), "交差点が無い");
});

test("2025年版の地形は、LOD3路面の下だけを下げて、道玄坂上の手前で軌道に合わせる所のほかは上げない", async () => {
  const harness = await createEditionLayerContext(MODERN);
  buildFabric2025Layer(harness.ctx, harness.spec("modern-fabric"));
  await settle();
  assert.ok(requested.includes("/tamaden-1969/modern/road-lod3/index.json"), "modern-fabric が LOD3 の索引を読んでいない");
  const { makeHeightSampler } = await loadRuntime("corridorFabric.ts");
  const pkg = JSON.parse(await (await fetch("/tamaden-1969/corridor-runtime-v1.json")).text());
  const rawHeightAt = makeHeightSampler(pkg.heightGrid);
  // 道玄坂上の手前は、地面を1969年の道床の高さへ寄せる（modernTrackConform.ts、作者 2026-11-17）。
  // 道床より低い所は上がる。寄せる範囲にかかる三角形は細かく割り、割った点は三角形の面の上にあって
  // 格子の補間（rawHeightAt）とは少し違うので、割った三角形が届く所（範囲から格子の対角＋重心まで）は除く。
  const { createTrackConform } = await loadRuntime("modernTrackConform.ts");
  const conform = createTrackConform();
  const terrain = harness.worldRoot.getObjectByName("modern-terrain");
  terrain.updateMatrixWorld(true);
  const position = terrain.geometry.getAttribute("position");
  const vertex = new THREE.Vector3();
  let lowered = 0;
  for (let index = 0; index < position.count; index += 1) {
    vertex.fromBufferAttribute(position, index).applyMatrix4(terrain.matrixWorld);
    const raw = rawHeightAt(vertex.x, vertex.z);
    if (raw === null || raw === undefined) continue;
    if (conform.touches(vertex.x, vertex.z, 30)) continue;
    assert.ok(vertex.y <= raw + 1e-3, `地形が (${vertex.x.toFixed(1)}, ${vertex.z.toFixed(1)}) で ${(vertex.y - raw).toFixed(3)} m 上がっている`);
    if (vertex.y < raw - 0.01) lowered += 1;
  }
  assert.ok(lowered > 0, "LOD3路面の下を下げていない");
});

test("2025年版の渋谷の線描きに、玉電ビルの外形と東急文化会館が、1969年版と同じ高さで入る", async () => {
  // 1969年版の駅を一時に組むので、波板の模様を描く canvas が要る。
  const { installFakeDom } = await import("./fakeDom.mjs");
  installFakeDom();
  const { createTamadenTerminalGhost } = await loadRuntime("sites/shibuyaTerminalGhost.ts");
  const { SHIBUYA_TERMINAL } = await loadRuntime("terminalDatum.ts");
  const { shibuyaStationStreetY } = await loadRuntime("sites/shibuya1969.ts");
  const ghost = createTamadenTerminalGhost(new THREE.LineBasicMaterial());
  const boundsOf = (name) => {
    const box = new THREE.Box3();
    for (const lines of ghost.children.filter((child) => child.name === name)) {
      lines.geometry.computeBoundingBox();
      box.union(lines.geometry.boundingBox);
    }
    return box;
  };
  const streetY = shibuyaStationStreetY();
  const asset = (id) => SHIBUYA_TERMINAL.assets.find((a) => a.id === id);
  // 玉電ビル：線の上の端は、時計の台の上（rearUpperBlock.clock.topM、街路から）。
  const building = boundsOf("tamaden-building-1969-ghost-edges");
  assert.ok(!building.isEmpty(), "玉電ビルの外形の線が無い");
  const tamaden = asset("shibuya-tamaden-building");
  const clockTopM = tamaden.rearUpperBlock?.clock?.topM ?? tamaden.heightM;
  assert.ok(Math.abs(building.max.y - streetY - clockTopM) < 0.5, `玉電ビルの線の上端 ${(building.max.y - streetY).toFixed(2)} m、資料 ${clockTopM} m`);
  // 東急文化会館：線の上の端はドームの頂部より低くない所（台座とドームの縁まで描く）、本体の高さ以上。
  const bunka = boundsOf("tokyu-bunka-kaikan-1969-ghost-edges");
  assert.ok(!bunka.isEmpty(), "東急文化会館の線が無い");
  const bunkaAsset = asset("shibuya-tokyu-bunka-kaikan");
  assert.ok(bunka.max.y - streetY >= bunkaAsset.heightM - 0.01, `文化会館の線の上端 ${(bunka.max.y - streetY).toFixed(2)} m、本体 ${bunkaAsset.heightM} m`);
  // 駅（ホーム・上屋・改札）は前のまま残る。
  assert.ok(!boundsOf("tamaden-terminal-1969-ghost-edges").isEmpty());
});

test("2025年版の玉電ビルの膜は、街路から時計の台の上まで1つの面で、階は街路・ホームの階・上の階の床から数える", async () => {
  const { installFakeDom } = await import("./fakeDom.mjs");
  installFakeDom();
  const { createTamadenTerminalGhost } = await loadRuntime("sites/shibuyaTerminalGhost.ts");
  const { SHIBUYA_TERMINAL } = await loadRuntime("terminalDatum.ts");
  const { shibuyaStationStreetY } = await loadRuntime("sites/shibuya1969.ts");
  let veiled = null;
  const ghost = createTamadenTerminalGhost(new THREE.LineBasicMaterial(), (exterior, interior, floors) => { veiled = { exterior, interior, floors }; });
  assert.ok(veiled, "膜の棟が渡されない");
  // 膜のときは、外形の線を別に描かない（稜線は膜が引く）。
  assert.equal(ghost.children.filter((child) => child.name === "tamaden-building-1969-ghost-edges").length, 0);
  assert.equal(veiled.interior.visible, false, "殻を描くと、中から見て画面が白く霞む");
  const streetY = shibuyaStationStreetY();
  const tamaden = SHIBUYA_TERMINAL.assets.find((a) => a.id === "shibuya-tamaden-building");
  veiled.exterior.geometry.computeBoundingBox();
  const box = veiled.exterior.geometry.boundingBox;
  const clockTopM = tamaden.rearUpperBlock?.clock?.topM ?? tamaden.heightM;
  assert.ok(Math.abs(box.min.y - streetY) < 0.05, `膜の足元 ${(box.min.y - streetY).toFixed(2)} m`);
  assert.ok(Math.abs(box.max.y - streetY - clockTopM) < 0.5, `膜の上端 ${(box.max.y - streetY).toFixed(2)} m、資料 ${clockTopM} m`);
  const [street, hall, upper] = veiled.floors.levelsM;
  assert.ok(Math.abs(street - streetY) < 0.05);
  assert.ok(Math.abs(veiled.floors.heightM - tamaden.floorHeightM) < 0.01, `階高 ${veiled.floors.heightM}、資料 ${tamaden.floorHeightM}`);
  assert.ok(Math.abs(hall - street - tamaden.floorHeightM) < 0.01, "ホームの階の床は街路から1階分上");
  assert.ok(upper > hall + tamaden.floorHeightM, "上の階の床は、2層吹き抜けのホームの天井の上");
  // 膜は外形だけ。小窓のような細かい物が入ると、稜線が網になって見える。軒より上に、短い稜線は無い。
  const edges = new THREE.EdgesGeometry(veiled.exterior.geometry, 30).getAttribute("position");
  const at = (i) => new THREE.Vector3().fromBufferAttribute(edges, i);
  let short = 0;
  for (let i = 0; i < edges.count; i += 2) if (at(i).y - streetY > tamaden.heightM + 0.5 && at(i).distanceTo(at(i + 1)) < 0.8) short += 1;
  assert.equal(short, 0, `膜の軒より上に、短い稜線が ${short} 本ある（小窓などが外形に混ざっている）`);
});

// ---- LOD2 の棟の遠景用（layers/landmarksFar2025.ts） ----

const { buildLandmarksFar2025Layer, buildModernLandmarkFarGeometry, unpackModernLandmarkFarMesh } = await loadRuntime("layers/landmarksFar2025.ts");
const { lod1HiddenIds } = await loadRuntime("layers/editionLayerContext.ts");
const { buildModernLandmarkGeometry } = await loadRuntime("corridorFabric.ts");
const readModern = async (path) => JSON.parse(await (await fetch(`/tamaden-1969/modern/${path}`)).text());
const readFarArrays = async (spec) => unpackModernLandmarkFarMesh(await (await fetch(`/tamaden-1969/modern/landmarks-far/${spec.mesh.path}`)).arrayBuffer(), spec);

test("遠景用のタイルは、LOD2 の棟（帯の中と渋谷駅の円）を1度ずつ持ち、建物のタイルと同じ区切りで並ぶ", async () => {
  const far = await readModern("landmarks-far/index.json");
  // 円まで入れた索引。どの端末も、遠くではこの全部が写真で立つ。
  const all = await readModern("landmarks/index-station.json");
  const buildings = await readModern("buildings-index.json");
  // 窓を建物のタイルと同じにする。区切りが違うと、LOD1 を抜いたのに遠景用が載っていない所ができる。
  assert.equal(far.tileLengthM, buildings.tileLengthM);
  assert.equal(far.tileCount, buildings.tiles.length);
  const seen = [];
  for (const spec of far.tiles) {
    const tile = await readModern(`landmarks-far/${spec.path}`);
    const { indices } = await readFarArrays(spec);
    assert.deepEqual([spec.fromM, spec.toM], [buildings.tiles[spec.id].fromM, buildings.tiles[spec.id].toM]);
    seen.push(...tile.landmarkIds);
    // 棟の index の範囲は、すき間も重なりも無く並ぶ（抜くときに、ほかの棟の三角形を巻き込まない）。
    let cursor = 0;
    tile.landmarkIds.forEach((_id, i) => {
      assert.equal(tile.indexRanges[i * 2], cursor, `${spec.path} の ${i} 番目の棟`);
      cursor += tile.indexRanges[i * 2 + 1];
    });
    assert.equal(cursor, indices.length);
    assert.equal(indices.length, spec.triangleCount * 3);
    // 棟は頁（写真）の順に並ぶ。前から詰めたときに、頁ごとにひと続きになる。
    assert.deepEqual(tile.landmarkPages, [...tile.landmarkPages].sort((a, b) => a - b), spec.path);
    assert.equal(Math.max(...tile.landmarkPages), tile.groups.length - 1, spec.path);
  }
  assert.equal(new Set(seen).size, seen.length, "同じ棟が2つのタイルにある");
  assert.deepEqual([...seen].sort(), all.landmarks.map((landmark) => landmark.id).sort());
});

test("遠景用の形は、1棟ずつの LOD2 と同じ場所に同じ大きさで立ち、渡した棟だけを抜く", async () => {
  const far = await readModern("landmarks-far/index.json");
  const tile = await readModern(`landmarks-far/${far.tiles[0].path}`);
  const { indices, ...rest } = await readFarArrays(far.tiles[0]);
  const built = buildModernLandmarkFarGeometry(tile, { indices, ...rest });
  const position = built.geometry.getAttribute("position");
  const boxOf = (indices) => {
    const box = new THREE.Box3();
    for (const index of indices) box.expandByPoint(new THREE.Vector3().fromBufferAttribute(position, index));
    return box;
  };
  for (const at of [0, Math.floor(tile.landmarkIds.length / 2), tile.landmarkIds.length - 1]) {
    const id = tile.landmarkIds[at];
    const [start, count] = [tile.indexRanges[at * 2], tile.indexRanges[at * 2 + 1]];
    const own = indices.slice(start, start + count);
    // 1棟ずつの package から組んだ形と、外接箱が同じ（cm の丸めの分だけ違ってよい）。
    const near = buildModernLandmarkGeometry(await readModern(`landmarks/${id}.json`));
    near.geometry.computeBoundingBox();
    const farBox = boxOf(own);
    assert.ok(farBox.min.distanceTo(near.geometry.boundingBox.min) < 0.02, `${id} の位置が違う`);
    assert.ok(farBox.max.distanceTo(near.geometry.boundingBox.max) < 0.02, `${id} の大きさが違う`);
    assert.equal(count / 3, near.triangleCount, `${id} の三角形の数が違う`);

    built.setHidden(new Set([id]));
    assert.equal(built.geometry.drawRange.count, indices.length - count);
    const drawn = new Set(Array.from(built.geometry.index.array.subarray(0, built.geometry.drawRange.count)));
    assert.ok(own.every((index) => !drawn.has(index)), `${id} の面が残っている`);
    // 描く範囲は、頁ごとの group がすき間なく覆う（group の外は描かれない）。
    const groups = [...built.geometry.groups].sort((a, b) => a.start - b.start);
    assert.equal(groups.reduce((sum, group) => sum + group.count, 0), built.geometry.drawRange.count);
    groups.reduce((at, group) => { assert.equal(group.start, at); return at + group.count; }, 0);
    // 残った棟の三角形は、その棟の頁の材質で描く。
    const other = (at + 1) % tile.landmarkIds.length;
    const probe = indices[tile.indexRanges[other * 2]];
    const live = Array.from(built.geometry.index.array.subarray(0, built.geometry.drawRange.count));
    const where = live.indexOf(probe);
    assert.equal(groups.find((group) => where >= group.start && where < group.start + group.count).materialIndex, tile.landmarkPages[other]);
  }
  built.setHidden(new Set());
  assert.equal(built.geometry.drawRange.count, indices.length, "戻したのに全部の棟が立たない");
  assert.deepEqual(Array.from(built.geometry.index.array), Array.from(indices));
  assert.equal(built.geometry.groups.length, tile.groups.length);
});

test("遠景用の棟は、GPU へ送ったあとでも抜ける", async () => {
  const far = await readModern("landmarks-far/index.json");
  for (const spec of far.tiles.slice(0, 3)) {
    const tile = await readModern(`landmarks-far/${spec.path}`);
    const arrays = await readFarArrays(spec);
    const { geometry, setHidden } = buildModernLandmarkFarGeometry(tile, arrays);
    // three の WebGPU が、送るときにすること（WebGPUAttributeUtils.createAttribute）。
    geometry.index.array = new Uint32Array(geometry.index.array);
    setHidden(new Set([tile.landmarkIds[0]]));
    const [start, count] = tile.indexRanges;
    const own = new Set(arrays.indices.slice(start, start + count));
    const drawn = geometry.index.array.subarray(0, geometry.drawRange.count);
    assert.ok(drawn.every((index) => !own.has(index)), `タイル ${spec.id}：抜いた棟が残っている`);
  }
});

test("遠景用のタイルが載っている棟は LOD1 から抜き、外れたら戻す", async () => {
  const harness = await createEditionLayerContext(MODERN);
  buildLandmarksFar2025Layer(harness.ctx);
  await settle();
  const group = harness.worldRoot.getObjectByName("modern-landmarks-far");
  assert.ok(group, "遠景用の group が無い");
  assert.deepEqual(group.children, [], "走行位置を知る前にタイルを読んでいる");
  harness.updaters[0](300);
  await settle();
  // 窓は前後1枚（harness の tileWindow）。route 300 m はタイル1で、0〜2 が載る。
  assert.deepEqual(group.children.map((mesh) => mesh.name).sort(), [0, 1, 2].map((id) => `modern-landmarks-far-tile-${id}`));
  const standing = harness.standing();
  const carried = group.children.flatMap((mesh) => mesh.userData.landmarkIds);
  assert.deepEqual([...standing.farIds].sort(), [...carried].sort());
  // 1棟ずつの LOD2 が立った棟も、遠景用のタイルの棟も、LOD1 から抜く。
  standing.ids.add("b-near-only");
  const hidden = lod1HiddenIds(standing);
  assert.ok(hidden.has("b-near-only") && carried.every((id) => hidden.has(id)));
  standing.ids.delete("b-near-only");
  for (const mesh of group.children) {
    // 材質は写真（頁）ごとに1つ。
    assert.equal(mesh.material.length, mesh.geometry.groups.length);
    for (const material of mesh.material) {
      assert.equal(material.side, THREE.FrontSide);
      assert.equal(harness.portalFade.get(material).sightOnly, true);
    }
    assert.equal(mesh.castShadow, false);
  }
  // LOD2 の無い区間（目黒区）へ行くと、載っていたタイルは外れ、記録も消える。
  const recomposes = harness.lod1Recomposes.count;
  harness.updaters[0](2000);
  await settle();
  assert.deepEqual(group.children, []);
  assert.equal(standing.farIds.size, 0, "外れたタイルの棟が記録に残っている");
  assert.equal(standing.farTiles.size, 0);
  assert.ok(harness.lod1Recomposes.count > recomposes);
});

/** 版の切り替えは本物を使う。`街` は、先に届いていた層の代わり（これがあるので、版は捨てられずに眠る）。 */
async function modernEditionWithTown() {
  const harness = await createEditionLayerContext(MODERN);
  const change = createEditionChange({ worldRoot: harness.worldRoot, dispose: () => {} });
  change.begin(MODERN);
  change.attach(change.instanceId(), new THREE.Group());
  harness.ctx.renderer.domElement = { dataset: {} };
  Object.assign(harness.ctx.edition, {
    generation: change.instanceId,
    attach: change.attach,
    followAlong: change.followAlong,
  });
  return { ...harness, change };
}

for (const [what, name, build] of [
  ["高架", "modern-elevated", (h) => buildElevated2025Layer(h.ctx, h.spec("modern-elevated"))],
  ["近くの棟", "modern-landmarks", (h) => buildLandmarks2025Layer(h.ctx, h.spec("modern-landmarks"))],
  ["遠くの棟", "modern-landmarks-far", (h) => buildLandmarksFar2025Layer(h.ctx)],
]) {
  test(`${what}の索引が1969年版のあいだに届いたら、${what}の欠けた2025年版を眠らせたままにしない`, async () => {
    const onTime = await modernEditionWithTown();
    build(onTime);
    await settle();
    assert.ok(onTime.worldRoot.getObjectByName(name), "替えなければ載る");

    const late = await modernEditionWithTown();
    build(late);
    late.change.begin("tamaden-1969"); // 索引はまだ届いていない
    late.change.attach(late.change.instanceId(), new THREE.Group());
    await settle();
    late.change.begin(MODERN);
    // 起こせるなら載っていること。起こせなければ、呼ぶ側が一から組み直す。
    assert.ok(!late.change.wake(MODERN) || late.worldRoot.getObjectByName(name), `${what}が無いまま起きた`);
  });
}

test("大橋のループが1969年版のあいだに届いても、2025年版へ戻ったら立っている", async (t) => {
  const harness = await modernEditionWithTown();
  const served = globalThis.fetch;
  let deliver;
  const held = new Promise((resolve) => { deliver = resolve; });
  t.after(() => { globalThis.fetch = served; });
  globalThis.fetch = async (url, init) => {
    if (String(url).includes("ohashi-loop")) await held;
    return served(url, init);
  };
  buildFabric2025Layer(harness.ctx, harness.spec("modern-fabric"));
  await settle();
  assert.ok(harness.worldRoot.getObjectByName("modern-fabric"));
  harness.change.begin("tamaden-1969");
  harness.change.attach(harness.change.instanceId(), new THREE.Group());
  deliver();
  await settle();
  assert.equal(harness.worldRoot.getObjectByName("modern-ohashi-loop-walls"), undefined, "1969年版には出ない");
  harness.change.begin(MODERN);
  assert.ok(harness.change.wake(MODERN));
  assert.ok(harness.worldRoot.getObjectByName("modern-ohashi-loop-walls"));
});
