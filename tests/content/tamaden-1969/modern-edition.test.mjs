import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const publicDirectory = new URL("../../../public/tamaden-1969/", import.meta.url);
const readJson = async (path) => JSON.parse(await readFile(new URL(path, publicDirectory), "utf8"));

const modern = await readJson("modern/streets-osm-v1.json");
const historical = await readJson("corridor-streets-osm-v1.json");

test("現代editionの街路は1969年editionと同じ road graph から出る", () => {
  // The branch point is the claim this whole edition rests on: if the two
  // layers ever come off different upstreams, "1969年化として何をしたか" stops
  // being a diff and becomes a guess.
  assert.equal(modern.provenance.branchPoint.sharedUpstream, "REF-GEO-OSM-ROAD-GRAPH-V1");
  assert.deepEqual(modern.provenance.geometry, historical.provenance.geometry);
  assert.deepEqual(modern.provenance.topology, historical.provenance.topology);
  assert.equal(modern.provenance.width.basis, historical.provenance.width.basis);
});

test("現代editionに1969年化の痕跡が無い", () => {
  // Each of these is a 1969 statement, and every one of them is present in the
  // historical layer. Their absence here is what makes this file 2025.
  assert.equal(modern.roads.every((road) => road.level === undefined), true, "復元レベルを持つ道路がある");
  assert.equal(modern.roads.every((road) => road.centrelineSource === undefined), true, "軌道trace由来の中心線がある");
  // 横ずれを持ってよいのは、2025年の PLATEAU の道路の面を地面の道どうしで分けた取り分から置いた帯だけ
  // （2026-12-23。1969年版の、中央分離帯を埋めて寄せる横ずれではない）。
  const measuredIn2025 = new Set(["plateau-surface-at-grade-share"]);
  assert.equal(modern.roads.every((road) => road.lateralOffsetM === undefined || measuredIn2025.has(road.widthBasis)), true, "中央分離帯規則の横移動が残っている");
  assert.equal(modern.carriagewaySegments, undefined, "併用区間の車道復元が混入している");
  assert.equal(modern.routeRibbonSpans, undefined, "route相対リボンの区間が混入している");
  assert.equal(modern.mainline, undefined, "1969年の246本線が混入している");
  assert.equal(modern.representedYear, 2025);
  assert.equal(modern.edition, "2025");
});

test("1969年editionが却下した後世の道路を現代editionは持つ", () => {
  // The expressway opened in 1971, two years after the line closed. It is the
  // clearest single case of the two editions disagreeing for a reason, so it is
  // asserted in both directions rather than counted.
  const modernNames = new Set(modern.roads.map((road) => road.name).filter(Boolean));
  const historicalNames = new Set(historical.roads.map((road) => road.name).filter(Boolean));
  assert.equal(modernNames.has("首都高速3号渋谷線"), true);
  assert.equal(historicalNames.has("首都高速3号渋谷線"), false);
  assert.ok(modern.provenance.branchPoint.motorwayEdges >= 59);
  assert.ok(modern.provenance.branchPoint.keptButRejectedFor1969 > modern.provenance.branchPoint.motorwayEdges);
});

test("現代editionの街路網はODbL表示と交差点面を持つ", () => {
  assert.equal(modern.licence.licenceId, "ODbL-1.0");
  assert.equal(modern.licence.attribution, "© OpenStreetMap contributors");
  assert.equal(modern.licence.licenceId, historical.licence.licenceId);
  assert.ok(modern.roads.length > 1500);
  assert.ok(modern.junctions.length > 500);
  // A junction is a surface, not a point. Without the polygon the
  // renderer is back to butting strips of tarmac against each other.
  assert.equal(modern.junctions.every((junction) => Array.isArray(junction.polygon) && junction.polygon.length >= 3), true);
});

test("幅は実測と宣言を取り違えない", () => {
  const measured = modern.roads.filter((road) => road.widthBasis === "plateau-surface-measured");
  assert.ok(measured.length > 1000, "PLATEAU実測幅の道路が少なすぎる");
  assert.equal(measured.every((road) => road.widthM > 0), true);
  // The fallback is a declared assumption and has to say so on every road that
  // uses it, not only in the provenance block.
  assert.equal(modern.roads.every((road) => typeof road.widthBasis === "string"), true);
  assert.equal(modern.provenance.declaredFallbackWidth.basis, "assumed");
});

test("地形は2つのeditionで共有し、二重に配布しない", () => {
  assert.match(modern.provenance.terrain, /corridor-runtime-v1\.json/);
  assert.equal(modern.heightGrid, undefined);
});

test("現代建物は多角形から押し出され、タイルあたり最大4 draw callへまとまる", async () => {
  // 配布しているのは多角形であって三角形ではない（build-runtime-modern-buildings.mjs）。
  // 押し出しがruntime側にある以上、その結果をNodeで直接確かめる。browserの
  // screenshotではcameraとGPUが混ざるうえ、pane非表示だとrAFが止まって何も
  // 進まない。
  const { buildModernBuildingGeometry, makeHeightSampler } = await import("../../../content/tamaden-1969/runtime/corridorFabric.ts");
  const corridor = await readJson("corridor-runtime-v1.json");
  const heightAt = makeHeightSampler(corridor.heightGrid);
  const index = await readJson("modern/buildings-index.json");

  let buildings = 0;
  let triangles = 0;
  const perTile = [];
  let footprintVertices = 0;
  let minY = Infinity;
  let maxY = -Infinity;
  let nonFinite = 0;

  for (const spec of index.tiles) {
    const tile = await readJson(`modern/${spec.path}`);
    const built = buildModernBuildingGeometry(tile, heightAt);
    // facade band（最大3）＋屋根＋portal。棟数ではなくbandの数で決まり、
    // bandに1棟も無いタイルではその分だけ減る。portalは軌道がその中を通る
    // 建物があるタイルにだけ増える。
    assert.ok(built.geometry.groups.length >= 2 && built.geometry.groups.length <= 5, `${spec.path}: group ${built.geometry.groups.length}`);
    assert.equal(built.buildingCount, spec.buildingCount);
    const position = built.geometry.getAttribute("position").array;
    for (let i = 0; i < position.length; i += 3) {
      if (!Number.isFinite(position[i]) || !Number.isFinite(position[i + 1]) || !Number.isFinite(position[i + 2])) nonFinite += 1;
      minY = Math.min(minY, position[i + 1]);
      maxY = Math.max(maxY, position[i + 1]);
    }
    for (const ring of tile.rings) footprintVertices += ring.length / 2;
    buildings += built.buildingCount;
    triangles += built.triangleCount;
    perTile.push(built.triangleCount);
  }

  assert.equal(nonFinite, 0, "NaN/Infinity の頂点がある");
  // 2026-09-08、回廊を120→250 mへ広げて 869 → 2,339 棟。2026-09-09、LOD2の
  // 宣言を面へ変えて棟がLOD2側へ移った。LOD2は高さ12 m・底面積150 m²で
  // 足切りするので27棟で、LOD1は 2,312。
  // 2026-10-15大坂・目黒川で軌道が道路区域の中央へ寄り、
  // 回廊の帯に入る建物が2,620→2,624棟になった。
  // 2026-10-16延伸区間（大橋—三軒茶屋、世田谷区）を現代版へ入れた。
  assert.equal(buildings, 6222);
  // 壁は辺あたり2三角形、屋根は耳切りで n-2。扇形分割だと凹な footprint で
  // 建物の外へ三角形が出るので、この式と一致することが耳切りが効いている証拠。
  assert.equal(triangles, footprintVertices * 2 + (footprintVertices - 2 * buildings));
  // 予算に対して桁が違うことを固定しておく（計画書§1.6の「律速は転送であって
  // 描画ではない」の根拠）。測るのは同時に載る量：走行中は前後1枚ずつ、3枚の
  // タイルが窓に入る。F03-5までは回廊全体（渋谷—大橋、7枚）の合計で6万未満を
  // 見ていたが、線が延びると合計は延長に比例して増えるだけで、描画の重さとは
  // 関係が無い。2026-10-16の実測は最大の3枚で29,469、最も重い1枚は渋谷の11,648。
  const window3 = Math.max(...perTile.map((_, i) => (perTile[i - 1] ?? 0) + perTile[i] + (perTile[i + 1] ?? 0)));
  assert.ok(window3 < 60000, `${window3} triangles in the heaviest 3-tile window`);
  // 地盤はrouteの標高域（約13–36m）に収まり、最も高い建物で160m弱。
  assert.ok(minY > 5 && minY < 20, `minY ${minY}`);
  // 250 mへ広げて渋谷駅東側の超高層（45階・高さ220 m、地盤14.6 m）が入った。
  assert.ok(maxY > 100 && maxY < 260, `maxY ${maxY}`);
});

test("現代建物タイルはroute距離で分割され、初回転送が小さい", async () => {
  const index = await readJson("modern/buildings-index.json");
  assert.equal(index.tileLengthM, 250);
  // 渋谷—三軒茶屋の線全体（3,569 m）を250 mで切って15枚。
  assert.equal(index.tiles.length, 15);
  assert.equal(index.attribution.credit, "3D都市モデル（Project PLATEAU）国土交通省");
  // ODbLはOSM由来のファイルにだけ及ぶ。建物はPLATEAU由来なので別ファイルにある。
  assert.match(index.attribution.licence, /ODbL は及ばない/);
  for (const [i, tile] of index.tiles.entries()) {
    assert.equal(tile.fromM, i * 250);
    assert.ok(tile.buildingCount > 0, `tile ${i} が空`);
  }
  assert.equal(index.tiles.reduce((sum, tile) => sum + tile.buildingCount, 0), 6222);
  assert.equal(index.corridorHalfWidthM, 250);
});

test("現代建物の壁は外を向く（内側を向くと街が消える）", async () => {
  // 2026-09-04、実画面で「面がない」と報告された。原因は巻き方向の反転で、
  // 壁の100%が内向きだった。外から見ると街が無く、中に入ると自分の壁の裏が
  // 見える。符号の取り違え1つで街全体が消えるので、法線の向きを固定する。
  const THREE = await import("three");
  const { buildModernBuildingGeometry, makeHeightSampler, MODERN_FACADE_BANDS } = await import("../../../content/tamaden-1969/runtime/corridorFabric.ts");
  const corridor = await readJson("corridor-runtime-v1.json");
  const heightAt = makeHeightSampler(corridor.heightGrid);
  const index = await readJson("modern/buildings-index.json");

  const inRing = (x, z, ring) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, zi] = ring[i];
      const [xj, zj] = ring[j];
      if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
    }
    return inside;
  };

  const distanceToSegment = (p, a, b) => {
    const vx = b[0] - a[0];
    const vz = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * vx + (p[1] - a[1]) * vz) / (vx * vx + vz * vz || 1)));
    return Math.hypot(p[0] - (a[0] + t * vx), p[1] - (a[1] + t * vz));
  };

  const PROBE_M = 0.05;
  let wallsOutward = 0;
  let wallsInward = 0;
  // 自分以外の壁が探り針より近くにある壁。PLATEAUの外形には幅3 cmの尖りが
  // あって（2026-09-08、2,339棟のうち1棟）、5 cmの探り針が向こう側の壁を
  // 越えてしまう。そこでは「外を向いているか」に5 cm解像度での答えが無いので、
  // 内向きとして数えず、数だけ見る。
  let wallsAmbiguous = 0;
  let roofsUp = 0;
  let roofsDown = 0;

  for (const spec of index.tiles) {
    const tile = await readJson(`modern/${spec.path}`);
    const { geometry } = buildModernBuildingGeometry(tile, heightAt);
    const position = geometry.getAttribute("position").array;
    const indices = geometry.getIndex().array;
    // 屋根は材質番号で引く。**最後のgroupではない**——portalがあるタイルでは
    // それが最後に来る。
    const roofs = geometry.groups.find((group) => group.materialIndex === MODERN_FACADE_BANDS.length);

    const normalOf = (i) => {
      const a = new THREE.Vector3().fromArray(position, indices[i] * 3);
      const b = new THREE.Vector3().fromArray(position, indices[i + 1] * 3);
      const c = new THREE.Vector3().fromArray(position, indices[i + 2] * 3);
      return { normal: new THREE.Vector3().crossVectors(b.clone().sub(a), c.clone().sub(a)).normalize(), a, b };
    };

    // 屋根は上を向いていること。
    for (let i = roofs.start; i < roofs.start + roofs.count; i += 3) {
      if (normalOf(i).normal.y > 0.5) roofsUp += 1; else roofsDown += 1;
    }

    // 壁は、自分の法線方向へ少し出た点が footprint の外にあること。凹な
    // footprint でも成立する判定で、重心からの向きでは足りない。
    tile.headers.forEach(([xCm, zCm], b) => {
      const cx = xCm / 100;
      const cz = zCm / 100;
      const flat = tile.rings[b];
      const ring = [];
      for (let k = 0; k + 1 < flat.length; k += 2) ring.push([cx + flat[k] / 100, cz + flat[k + 1] / 100]);
      if (ring.length < 3) return;
      let area = 0;
      for (let i = 0; i < ring.length; i += 1) {
        const [ax, az] = ring[i];
        const [bx, bz] = ring[(i + 1) % ring.length];
        area += ax * bz - bx * az;
      }
      const oriented = area > 0 ? [...ring].reverse() : ring;
      for (let i = 0; i < oriented.length; i += 1) {
        const [ax, az] = oriented[i];
        const [bx, bz] = oriented[(i + 1) % oriented.length];
        const ex = bx - ax;
        const ez = bz - az;
        const len = Math.hypot(-ez, ex) || 1;
        const mx = (ax + bx) / 2 + (-ez / len) * PROBE_M;
        const mz = (az + bz) / 2 + (ex / len) * PROBE_M;
        let nearestOther = Infinity;
        for (let k = 0; k < oriented.length; k += 1) {
          if (k === i) continue;
          const d = distanceToSegment([mx, mz], oriented[k], oriented[(k + 1) % oriented.length]);
          if (d < nearestOther) nearestOther = d;
        }
        if (nearestOther < PROBE_M) wallsAmbiguous += 1;
        else if (inRing(mx, mz, oriented)) wallsInward += 1;
        else wallsOutward += 1;
      }
    });
  }

  // 面積ゼロや符号の反転した薄片は、出荷前にringから潰れた点を落として消す。
  // 回廊を250 mへ広げたときに2枚出たので、build側で cleanRingCm を通している。
  assert.equal(roofsDown, 0, `下を向いた屋根が ${roofsDown} 枚`);
  assert.ok(roofsUp > 10000);
  assert.equal(wallsInward, 0, `内を向いた壁が ${wallsInward} 枚`);
  assert.ok(wallsOutward > 15000);
  // 判定できない壁は、あっても源データの尖りぶんだけ。2026-09-08の実測は
  // 16,148枚のうち14枚（0.09%）、F03-5で世田谷区を入れて約4.2万枚のうち26枚
  // （0.06%）。数は回廊の長さで増えるので、割合で見る。0.1%を超えたら形が壊れている。
  const walls = wallsOutward + wallsInward + wallsAmbiguous;
  assert.ok(wallsAmbiguous / walls <= 0.001, `判定できない壁が ${wallsAmbiguous} / ${walls} 枚`);
});

test("窓の割り付けは階数から決まり、全建物が同じにならない", async () => {
  // 「テクスチャが全てビルの窓で変」の中身は、3階建の店舗と40階の塔が同じ
  // 窓寸法で描かれていたこと。配布データに `storeysAboveGround` が入って
  // いるのに使っていなかった。高さ÷階数＝階高が窓の行間そのものなので、
  // 階高でfacade bandへ分け、band ごとにdetail textureのworld scaleを変える。
  const { buildModernBuildingGeometry, makeHeightSampler, MODERN_FACADE_BANDS, modernFacadeBand } =
    await import("../../../content/tamaden-1969/runtime/corridorFabric.ts");
  const corridor = await readJson("corridor-runtime-v1.json");
  const heightAt = makeHeightSampler(corridor.heightGrid);
  const index = await readJson("modern/buildings-index.json");

  const totals = MODERN_FACADE_BANDS.map(() => 0);
  for (const spec of index.tiles) {
    const tile = await readJson(`modern/${spec.path}`);
    const built = buildModernBuildingGeometry(tile, heightAt);
    built.bandCounts.forEach((count, band) => { totals[band] += count; });
  }

  // どのbandも実際に使われていること。1つに寄っていたら分けた意味がない。
  totals.forEach((count, band) => {
    assert.ok(count > 20, `band ${MODERN_FACADE_BANDS[band].id} が ${count} 棟しかない`);
  });
  // portal の建物は band に数えない（別の材質へ回すので）。合計はその分だけ
  // 少ない。
  //
  // 2026-09-09、LOD2の宣言を面へ変えた。軌道が中を通る7棟のうち3棟はLOD2側
  // （帯±40 m・高さ12 m・底面積150 m²）に入って抜け、小さい4棟はLOD1に残る。
  const portalTotal = index.tiles.reduce((sum, tile) => sum + tile.portalCount, 0);
  assert.equal(totals.reduce((a, b) => a + b, 0) + portalTotal, 6222);
  // LOD2でも描く棟もLOD1に残すので、portalはLOD2側と同じ7棟になる。
  // F03-5で延伸区間の軌道が中を通る現代の建物が2棟増えた。
  assert.equal(portalTotal, 9);
  // band は階高が決める。階数が無い建物は宣言値へ落ちる。
  assert.equal(modernFacadeBand(9, 3), 0);   // 3.0 m/階
  assert.equal(modernFacadeBand(40, 11), 1); // 3.6 m/階
  assert.equal(modernFacadeBand(30, 6), 2);  // 5.0 m/階
  assert.equal(modernFacadeBand(12, 0), 1);  // 階数不明 → 宣言値 3.3 m
  // scale は band ごとに違うこと。同じなら材質を分けた意味がない。
  const scales = new Set(MODERN_FACADE_BANDS.map((band) => band.floorHeightM));
  assert.equal(scales.size, MODERN_FACADE_BANDS.length);
});

test("建物の抽出は区の原本を読み、同じmeshを複数区がpublishしていたら一致を検査する", async () => {
  const extract = JSON.parse(await readFile(
    new URL("../../../content/tamaden-1969/reference/geospatial-derived/tamaden-corridor-bldg-2025-v1.json", import.meta.url),
    "utf8",
  ));
  const { provenance } = extract;
  // 回廊の10 meshすべてを読む（F03-5で世田谷区の3 meshを足した）。区界をまたぐ
  // meshは複数区がpublishしている。
  assert.equal(provenance.entries.length, 10);
  assert.deepEqual(
    provenance.entries.map((entry) => entry.mesh).sort(),
    ["53393563", "53393573", "53393574", "53393575", "53393583", "53393584", "53393585", "53393586", "53393595", "53393596"],
  );
  // 3区から読んでいる。どれかが抜けていない。
  assert.deepEqual(
    [...new Set(provenance.entries.map((entry) => entry.districtCode))].sort(),
    ["13110", "13112", "13113"],
  );
  // 複数区がpublishしているmeshは、SHA-256が一致することを毎回確かめている。
  // PLATEAUは区界をまたぐmeshを区ごとに切らず同じfileを入れる、という前提を
  // 表ではなく検査で持つ（切られるようになったら抽出が落ちる）。
  assert.ok(provenance.sharedMeshChecks.length >= 3);
  for (const check of provenance.sharedMeshChecks) {
    assert.equal(check.identical, true);
    assert.ok(check.districtCodes.length > 1);
    assert.match(check.sha256, /^[a-f0-9]{64}$/);
  }
  // 抽出のbboxも150→320 mへ広げた（帯250 mを地形と建物の双方が覆うため）。
  // F03-5で延伸区間の箱を足して 6,811 → 17,540棟。
  assert.equal(extract.buildingCount, 17540);
});

test("LOD2で描く建物は宣言した面の中の全部で、実写テクスチャと来歴を持つ", async () => {
  const selection = JSON.parse(await readFile(
    new URL("../../../content/tamaden-1969/reference/annotations/REF-WRD-LANDMARK-LOD2-SELECTION.json", import.meta.url),
    "utf8",
  ));
  const index = await readJson("modern/landmarks/index.json");
  const extract = JSON.parse(await readFile(
    new URL("../../../content/tamaden-1969/reference/geospatial-derived/tamaden-corridor-bldg-2025-v1.json", import.meta.url),
    "utf8",
  ));
  // 2025年版の棟は、道路の中央に沿った線で切り出す（軌道は三軒茶屋で中央から寄る）。
  const { roadAreaReferenceFor } = await import("../../../content/tamaden-1969/scripts/lib/road-area-centre.mjs");

  // 宣言は面である。1棟ずつ名前で挙げるのをやめたので、runtimeに「なんとなく
  // 大きいから」で足せないことは帯の幅が担保する。
  assert.equal(index.selectionId, selection.id);
  assert.equal(index.area.lateralHalfWidthM, selection.criteria.area.lateralHalfWidthM);
  assert.equal(index.area.approachM, selection.criteria.area.approachM);
  assert.equal(index.measured.buildingCount, index.landmarks.length);

  // 出荷した棟が全部その帯の中にあること。帯の外の建物が紛れていないこと。
  const half = index.area.lateralHalfWidthM;
  const shipped = new Set(index.landmarks.map((entry) => entry.gmlId));
  let inBand = 0;
  for (const building of extract.buildings) {
    const ring = building.rings?.[0];
    if (!ring || ring.length < 4) continue;
    let cx = 0;
    let cz = 0;
    for (const [x, z] of ring) { cx += x; cz += z; }
    const centre = roadAreaReferenceFor(cx / ring.length, cz / ring.length);
    if (centre.offsetM > half) {
      assert.ok(!shipped.has(building.id), `${building.id} は帯の外なのに出荷されている`);
      continue;
    }
    const heightM = building.topElevationM === null || building.groundElevationM === null
      ? null : building.topElevationM - building.groundElevationM;
    let footprintM2 = 0;
    for (let i = 0; i < ring.length; i += 1) {
      const [x1, z1] = ring[i];
      const [x2, z2] = ring[(i + 1) % ring.length];
      footprintM2 += x1 * z2 - x2 * z1;
    }
    footprintM2 = Math.abs(footprintM2 / 2);
    if (heightM !== null && heightM >= 12 && footprintM2 >= 150) inBand += 1;
  }
  // 帯の中で高さ12 m・底面積150 m²を満たす48棟のうち、PLATEAUにLOD2が
  // あった27棟だけが出る。小さい建物は数だけ増えてdraw callを食うので出さない。
  // 2026-10-15大坂で軌道が道路区域の中央へ寄り、帯に3棟
  // 入って45→48棟になった。3棟ともLOD2が無く、出荷する27棟は変わらない。
  assert.equal(index.area.minHeightM, 12);
  assert.equal(index.area.minFootprintAreaM2, 150);
  // 2026-10-16延伸区間を入れて48→142棟。
  assert.equal(inBand, 142);
  for (const entry of index.landmarks) {
    if (entry.named) continue;
    assert.ok(entry.heightM >= index.area.minHeightM, `${entry.id} が ${entry.heightM} m`);
    assert.ok(entry.footprintM2 >= index.area.minFootprintAreaM2, `${entry.id} が ${entry.footprintM2} m2`);
  }
  assert.equal(index.landmarks.length + index.measured.withoutLod2, inBand);

  // 名前で宣言したものは、理由つきで残っていること。固有名は主張しない。
  for (const landmark of selection.landmarks) {
    assert.ok(landmark.whySelected.length > 20, landmark.id);
    assert.equal(landmark.identifiedAs, null);
    assert.ok(landmark.identificationNote.length > 20, landmark.id);
    const entry = index.landmarks.find((candidate) => candidate.gmlId === landmark.gmlId);
    assert.ok(entry, `${landmark.id} が出荷されていない`);
    assert.equal(entry.named, true);
  }

  // どこまで届くかはPLATEAU側の整備が決める。実測した限界を記録してある。
  // F03-5で三軒茶屋まで延ばし、テクスチャのある区間は2つになった（間はLOD1だけ）。
  assert.deepEqual(selection.measuredExtent.texturedRouteRangesM, [[0.0, 882.0], [3073.0, 3569.0]]);
  assert.equal(selection.measuredExtent.withLod2, 2326);
  assert.equal(selection.measuredExtent.corridorBuildings, extract.buildings.length);
  // 出荷したLOD2は、どれもテクスチャのある区間の中にある。
  const ranges = selection.measuredExtent.texturedRouteRangesM;
  for (const entry of index.landmarks) {
    const at = entry.routeRangeM ?? entry.routeM;
    if (at === undefined) continue;
    const [lo, hi] = Array.isArray(at) ? at : [at, at];
    assert.ok(ranges.some(([a, b]) => lo >= a - 40 && hi <= b + 40), `${entry.id} がテクスチャのある区間の外（${lo}–${hi}）`);
  }

  // 読み込みは軌道の距離で決まる。edition初回転送には入らない。
  for (const entry of index.landmarks) {
    assert.equal(entry.routeRangeM.length, 2);
    assert.ok(entry.routeRangeM[1] >= entry.routeRangeM[0]);
    assert.ok(entry.textureCount > 0);
    assert.ok(entry.textureBytes > 0);
    assert.ok(entry.lateralM <= half || entry.named, `${entry.id} が帯の外`);
  }

  // 1枚ずつの目録は出荷indexから外してある（123棟ぶん載せるとindexだけで
  // 28 KBになり、初回転送の17%を目録が占めた）。証跡は別ファイルにある。
  const manifest = await readJson("modern/landmarks/textures.json");
  assert.equal(manifest.landmarks.length, index.landmarks.length);
  for (const entry of manifest.landmarks) {
    const shipped = index.landmarks.find((candidate) => candidate.id === entry.id);
    assert.ok(shipped, entry.id);
    assert.equal(entry.textures.length, shipped.textureCount);
    assert.equal(entry.textures.reduce((sum, texture) => sum + texture.bytes, 0), shipped.textureBytes);
    for (const texture of entry.textures) assert.match(texture.sha256, /^[a-f0-9]{64}$/);
  }
});

test("LOD2で描く建物はLOD1にも立ち、LOD2が立つあいだだけ外れる", async () => {
  // LOD2は軌道の前後200 mしか読まない。LOD1から最初から外していたころは、その
  // 外で建物が形ごと消えていた。LOD1は同じ棟を持ち、LOD2のidで外せる。
  const { buildModernBuildingGeometry, makeHeightSampler } = await import("../../../content/tamaden-1969/runtime/corridorFabric.ts");
  const extract = JSON.parse(await readFile(
    new URL("../../../content/tamaden-1969/reference/geospatial-derived/tamaden-corridor-bldg-2025-v1.json", import.meta.url),
    "utf8",
  ));
  const declared = await readJson("modern/landmarks/index.json");
  const all = await readJson("modern/landmarks/index-all.json");
  const station = await readJson("modern/landmarks/index-station.json");
  const buildingsIndex = await readJson("modern/buildings-index.json");
  const tiles = await Promise.all(buildingsIndex.tiles.map((tile) => readJson(`modern/${tile.path}`)));
  const marked = new Map();
  for (const [tileIndex, tile] of tiles.entries()) {
    assert.equal(tile.lod2Buildings.length, tile.lod2Ids.length);
    tile.lod2Ids.forEach((id, i) => marked.set(id, { tileIndex, building: tile.lod2Buildings[i] }));
  }
  for (const spec of [...declared.landmarks, ...all.landmarks, ...station.landmarks]) {
    const at = marked.get(spec.id);
    assert.ok(at, `${spec.id} がLOD1に印を持たない（窓の外で形ごと消える）`);
    // 印の付いたLOD1の建物は、そのLOD2と同じ外形（重心が1 m以内）である。
    const source = extract.buildings.find((building) => building.id === spec.gmlId);
    const ring = source.rings[0];
    let cx = 0;
    let cz = 0;
    for (const [x, z] of ring) { cx += x; cz += z; }
    const [xCm, zCm] = tiles[at.tileIndex].headers[at.building];
    assert.ok(Math.hypot(xCm / 100 - cx / ring.length, zCm / 100 - cz / ring.length) < 1, spec.id);
  }
  // 印は、いちばん広い索引（駅の円まで）の棟の数だけある。
  assert.equal(marked.size, station.landmarks.length);

  // 外すと三角形が減り、戻すと元に戻る。
  const corridor = await readJson("corridor-runtime-v1.json");
  const heightAt = makeHeightSampler(corridor.heightGrid);
  const built = buildModernBuildingGeometry(tiles[0], heightAt);
  // 描くのは drawRange の分だけ（index の配列は替えずに前から詰める）。
  const full = built.geometry.drawRange.count;
  built.setHiddenLandmarks(new Set(built.landmarkIds));
  const hidden = built.geometry.drawRange.count;
  // 起点タイルは渋谷駅の円で、LOD2を持つ棟だけになることがある（0まで減ってよい）。
  assert.ok(hidden < full, `${full} → ${hidden}`);
  const groupTotal = built.geometry.groups.reduce((sum, group) => sum + group.count, 0);
  assert.equal(groupTotal, hidden);
  built.setHiddenLandmarks(new Set());
  assert.equal(built.geometry.drawRange.count, full);
});

test("ランドマークの形は平面へ落として耳切りで割られ、UVが頂点に付いている", async () => {
  const THREE = await import("three");
  const { buildModernLandmarkGeometry } = await import("../../../content/tamaden-1969/runtime/corridorFabric.ts");
  const index = await readJson("modern/landmarks/index.json");
  // 2025年版の棟は、道路の中央に沿った線で切り出す（軌道は三軒茶屋で中央から寄る）。
  const { roadAreaReferenceFor } = await import("../../../content/tamaden-1969/scripts/lib/road-area-centre.mjs");

  for (const spec of index.landmarks) {
    const pkg = await readJson(`modern/landmarks/${spec.path}`);
    const { geometry, triangleCount } = buildModernLandmarkGeometry(pkg);
    assert.equal(triangleCount, spec.triangleCount);
    const position = geometry.getAttribute("position");
    const uv = geometry.getAttribute("uv");
    // 頂点は共有しない。3頂点で1三角形。
    assert.equal(position.count, triangleCount * 3);
    assert.equal(uv.count, position.count);
    let nonFinite = 0;
    for (let i = 0; i < position.count; i += 1) {
      if (!Number.isFinite(position.getX(i)) || !Number.isFinite(position.getY(i)) || !Number.isFinite(position.getZ(i))) nonFinite += 1;
    }
    assert.equal(nonFinite, 0);

    // 材質グループは画像の数だけ。面ごとに1枚ではない。
    assert.equal(geometry.groups.length, pkg.groups.length);
    assert.ok(pkg.groups.length <= 12, `${pkg.groups.length} groups`);

    // 建物は軌道の上に立っていること（干渉台帳が言う区間の中）。
    const [cxCm, , czCm] = pkg.centroid;
    const route = roadAreaReferenceFor(cxCm / 100, czCm / 100);
    // 区間は、棟を取り出したときの線で測った値。線を引き直すと距離程が少し動くので（2026-11-11 に
    // 円曲線にして最大 0.09 m）、1 m の余裕を見る。座標の基準を取り違えると何百 m も外れる。
    assert.ok(route.distanceM >= spec.routeRangeM[0] - 1 && route.distanceM <= spec.routeRangeM[1] + 1,
      `重心の距離程 ${route.distanceM} が ${spec.routeRangeM} の外`);

    // UVは0..1に収まる（PLATEAUのテクスチャ座標はatlas内の比率）。
    let outside = 0;
    for (let i = 0; i < uv.count; i += 1) {
      if (uv.getX(i) < -0.01 || uv.getX(i) > 1.01 || uv.getY(i) < -0.01 || uv.getY(i) > 1.01) outside += 1;
    }
    assert.ok(outside / uv.count < 0.05, `UVが範囲外の頂点が ${outside}/${uv.count}`);
    void THREE;
  }
});

test("地形の欠測は小さい穴だけ埋め、埋めた点はderivedと記録する", async () => {
  const corridor = await readJson("corridor-runtime-v1.json");
  const { noData } = corridor.heightGrid;
  assert.ok(noData, "heightGrid.noData が無い");
  // 埋めた点は測量値ではない。数と根拠が残っていること。
  assert.equal(noData.filledBasis, "derived");
  assert.ok(noData.filledSamples > 0);
  assert.equal(noData.remainingSamples, noData.samples - noData.filledSamples);
  // 半径を無制限にすると、資料の無い場所を作ってしまう。
  assert.ok(noData.fillRadiusCells <= 5, `fillRadiusCells ${noData.fillRadiusCells}`);

  // 走る帯（建物と同じ250 m）に穴が残っていないこと。ここが本題で、
  // 直す前は大橋の周り、軌道から21 mのところに地形が抜けていた。
  const { routeX, routeZ, ROUTE_LENGTH } = await import("../../../content/tamaden-1969/runtime/tamadenRoute.ts");
  const grid = corridor.heightGrid;
  const line = [];
  for (let d = 0; d <= ROUTE_LENGTH; d += 5) line.push([routeX(d), routeZ(d)]);
  let inBand = 0;
  let known = 0;
  for (let row = 0; row < grid.rows; row += 1) {
    for (let col = 0; col < grid.cols; col += 1) {
      const x = grid.originX + col * grid.stepM;
      const z = grid.originZ + row * grid.stepM;
      let nearest = Infinity;
      for (const [px, pz] of line) {
        const distance = Math.hypot(x - px, z - pz);
        if (distance < nearest) nearest = distance;
      }
      if (nearest > 250) continue;
      inBand += 1;
      if (grid.heightsM[row * grid.cols + col] !== null) known += 1;
    }
  }
  assert.equal(known, inBand, `帯250 m内に欠測が ${inBand - known} セル残っている`);
});

test("現代の街路はroute 250mタイルで、幹線だけがbaseとして常に読まれる", async () => {
  const index = await readJson("modern/streets-index.json");
  const base = await readJson("modern/streets-base.json");
  const tiles = await Promise.all(index.tiles.map((tile) => readJson(`modern/${tile.path}`)));
  const whole = await readJson("modern/streets-osm-v1.json");

  assert.equal(index.tileLengthM, 250);
  // 渋谷—三軒茶屋の線全体（3,569 m）を250 mで切って15枚。
  assert.equal(index.tiles.length, 15);
  assert.equal(index.base.roadCount, base.roads.length);
  // ODbLは分けたどのファイルにも付いてまわる。
  assert.equal(index.licence.licenceId, "ODbL-1.0");
  assert.equal(base.licence.licenceId, "ODbL-1.0");
  for (const tile of tiles) assert.equal(tile.licence.licenceId, "ODbL-1.0");

  // 道路は base とタイルに**ちょうど1回ずつ**現れる。落ちても重複してもいけない。
  const ids = [...base.roads, ...tiles.flatMap((tile) => tile.roads)].map((road) => road.id);
  assert.equal(ids.length, whole.roads.length);
  assert.equal(new Set(ids).size, ids.length, "同じ道路が2箇所にある");
  assert.deepEqual([...new Set(ids)].sort(), whole.roads.map((road) => road.id).sort());
  // 交差点も同じ。
  const junctionIds = tiles.flatMap((tile) => tile.junctions.map((junction) => junction.id));
  assert.equal(junctionIds.length, whole.junctions.length);
  assert.equal(new Set(junctionIds).size, junctionIds.length);

  // baseに入るのは2タイル以上にまたがる道路だけ。玉川通りのような幹線が窓から
  // 外れると、走っている道が消える。
  const { routeReferenceFor } = await import("../../../content/tamaden-1969/runtime/worldPlacement.ts");
  const spanTiles = (road) => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const [x, z] of road.polyline) {
      const { distanceM } = routeReferenceFor(x, z);
      if (distanceM < lo) lo = distanceM;
      if (distanceM > hi) hi = distanceM;
    }
    return Math.floor(hi / 250) - Math.floor(lo / 250) + 1;
  };
  // 例外は外挿した首都高の桁で、窓の外で消えると遠くの高架がそこで途切れる
  // ので常に読む（2026-10-07）。
  // PLATEAU の高架の上の縁の壁（plateau-brid-parapet）も同じ理由で常に読む。
  const alwaysLoaded = (road) => road.deckSource === "derived-from-osm-layer" || road.deckSource === "plateau-brid-parapet";
  for (const road of base.roads) assert.ok(spanTiles(road) > 1 || alwaysLoaded(road), `${road.id} は1タイルに収まるのにbaseにある`);
  for (const [id, tile] of tiles.entries()) {
    for (const road of tile.roads) {
      assert.notEqual(road.deckSource, "derived-from-osm-layer", `外挿した桁 ${road.id} がタイル ${id} にある`);
      assert.equal(spanTiles(road), 1, `${road.id} は複数タイルにまたがるのにタイル ${id} にある`);
    }
  }

  // 一括読みより初回転送が小さいこと。これがタイル化の目的そのもの。
  const { gzipSync } = await import("node:zlib");
  const gzip = (value) => gzipSync(JSON.stringify(value), { level: 9 }).length;
  const initial = gzip(index) + gzip(base) + gzip(tiles[0]) + gzip(tiles[1]);
  assert.ok(initial < gzip(whole) * 0.6, `初回 ${initial} が一括 ${gzip(whole)} の6割を超えている`);
});

test("高架は地面に描かず、実測した床面高から持ち上げる", async () => {
  const whole = await readJson("modern/streets-osm-v1.json");
  const elevated = whole.roads.filter((road) => (road.layer ?? 0) > 0);
  assert.ok(elevated.length > 20, `${elevated.length} 本しか高架が無い`);

  // 高さの根拠。OSMの layer は相対的な上下関係しか言わないので、メートルは
  // PLATEAUのbridから測った値を使う。
  const { elevation } = whole.provenance;
  assert.equal(elevation.basis, "osm-layer-plus-measured-deck-height");
  assert.equal(elevation.measuredDeckAboveTerrainM, 6.5);

  // 首都高はbridの床面の上なら描かず（plateau-brid）、外なら外挿する。首都高で
  // ない layer>0（川の橋など）は地面の道（at-grade）。回廊の地形の外にあって
  // 外挿できない首都高は道路として残して描かない（outside-terrain）。
  const sources = new Set(elevated.map((road) => road.deckSource));
  // 屋根の中を通る首都高（tunnel、大橋JCT のループ）は描かない（enclosed）。
  // 回廊の地形の外にあって高さを決められない首都高（outside-terrain）は、今のデータには無い。
  // PLATEAU の高架の上の縁の壁は plateau-brid-parapet（壁だけ）。
  for (const source of sources) assert.ok(["at-grade", "derived-from-osm-layer", "enclosed", "outside-terrain", "plateau-brid", "plateau-brid-parapet"].includes(source), source);
  assert.ok(sources.has("derived-from-osm-layer") && sources.has("plateau-brid"));
  for (const road of elevated) {
    const motorway = road.osmKind === "motorway" || road.osmKind === "motorway_link";
    assert.equal(road.deckSource === "at-grade", !motorway, `${road.id}（${road.osmKind}）`);
    assert.equal(road.deckSource === "enclosed", motorway && road.tunnel === true, `${road.id}（tunnel ${road.tunnel}）`);
  }

  // 首都高速3号渋谷線が939 m以西にも在ること——これが「高速が途中で途切れる」
  // の中身だった。
  const { routeReferenceFor } = await import("../../../content/tamaden-1969/runtime/worldPlacement.ts");
  let westernmost = 0;
  for (const road of elevated) {
    if (road.deckSource !== "derived-from-osm-layer") continue;
    for (const [x, z] of road.polyline) {
      const { distanceM, offsetM } = routeReferenceFor(x, z);
      if (offsetM < 40 && distanceM > westernmost) westernmost = distanceM;
    }
  }
  assert.ok(westernmost > 1600, `軌道沿いの高架が ${westernmost.toFixed(0)} m で終わっている`);
});

test("外挿した首都高はbridの終わる所から始まり、そこで床面高がつながる（2026-10-07）", async () => {
  // 区境（939 m）をまたぐ道路を中点で丸ごとbrid側へ入れていたので、bridが
  // 終わる x≈−630 から約260–290 mに高架が無かった。
  const whole = await readJson("modern/streets-osm-v1.json");
  // brid の床面は点群の路面へ動かした写し（scripts/lib/lidar-deck.mjs）。描く側と同じ物と継ぎ目を比べる。
  const { readLidarDeck, liftBridRoadSurface } = await import("../../../content/tamaden-1969/scripts/lib/lidar-deck.mjs");
  const brid = liftBridRoadSurface(
    JSON.parse(await readFile(new URL("../../../content/tamaden-1969/reference/geospatial-derived/tamaden-corridor-brid-2025-v1.json", import.meta.url), "utf8")),
    readLidarDeck(fileURLToPath(new URL("../../../content/tamaden-1969/reference/geospatial-derived/tamaden-expressway-deck-lidar-v1.json", import.meta.url))),
  );
  const floors = [];
  for (const bridge of brid.bridges) {
    for (const surface of bridge.surfaces) {
      if (surface.role !== "OuterFloorSurface") continue;
      for (const polygon of surface.polygons) {
        const ring = polygon.points.slice(0, -1);
        for (let i = 1; i + 1 < ring.length; i += 1) floors.push([ring[0], ring[i], ring[i + 1]]);
      }
    }
  }
  const floorAt = (x, z) => {
    let best = null;
    for (const [a, b, c] of floors) {
      const det = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
      if (Math.abs(det) < 1e-9) continue;
      const l1 = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / det;
      const l2 = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / det;
      const l3 = 1 - l1 - l2;
      if (l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6) continue;
      const y = l1 * a[1] + l2 * b[1] + l3 * c[1];
      if (best === null || y > best) best = y;
    }
    return best;
  };
  const derived = whole.roads.filter((road) => road.deckSource === "derived-from-osm-layer");
  assert.ok(derived.every((road) => Array.isArray(road.deckProfileM) && road.deckProfileM.length === road.polyline.length));
  // 3号線の上下線とも、区境側の外挿片がbridの床面の上から始まり、高さが一致する。
  let joined = 0;
  for (const road of derived.filter((r) => r.name === "首都高速3号渋谷線")) {
    for (const end of [0, road.polyline.length - 1]) {
      const [x, z] = road.polyline[end];
      let floor = null;
      for (const [dx, dz] of [[0, 0], [1.5, 0], [-1.5, 0], [0, 1.5], [0, -1.5]]) {
        floor = floorAt(x + dx, z + dz);
        if (floor !== null) break;
      }
      if (floor === null) continue;
      joined += 1;
      assert.ok(Math.abs(road.deckProfileM[end] - floor) < 0.05, `${road.id}: 継ぎ目で床面と ${(road.deckProfileM[end] - floor).toFixed(2)} m ずれる`);
    }
  }
  assert.ok(joined >= 2, `bridとつながる3号線の外挿片が ${joined} 本しかない`);

  // 縦断は滑らかで、ランプの降り口以外は地形から十分上にある。
  const grid = (await readJson("corridor-runtime-v1.json")).heightGrid;
  const { makeHeightSampler } = await import("../../../content/tamaden-1969/runtime/corridorFabric.ts");
  const terrain = makeHeightSampler(grid);
  for (const road of derived) {
    for (let v = 1; v < road.polyline.length; v += 1) {
      const run = Math.hypot(road.polyline[v][0] - road.polyline[v - 1][0], road.polyline[v][1] - road.polyline[v - 1][1]);
      if (run < 0.5) continue;
      const grade = Math.abs(road.deckProfileM[v] - road.deckProfileM[v - 1]) / run;
      // 段（以前は片ごとに決めて 160%）が無いことを見る。0.15 は測った値ではない：点群で測れない短いランプ
      // （上の床の下）が、両端の測れた高さを結ぶと 13% 近くになる所がある。
      assert.ok(grade < 0.15, `${road.id}: 勾配 ${(grade * 100).toFixed(1)}%`);
    }
    const grounded = road.deckBasis.anchoredEnds > 0 || road.osmKind === "motorway_link";
    if (grounded) continue;
    for (const [v, [x, z]] of road.polyline.entries()) {
      const ground = terrain(x, z);
      if (ground === null) continue;
      assert.ok(road.deckProfileM[v] - ground > 4, `${road.id}: 桁が地形から ${(road.deckProfileM[v] - ground).toFixed(1)} m`);
    }
  }
});

test("brid の無い所の首都高の床は、点群で測った高さにある（2026-11-25）", async () => {
  // 地面から6.5 m を地形に沿って延ばしていたときは、大坂を下る地面と一緒に床も下がり、route 1300 m で
  // 約10 m 低かった。点群（東京都 区部点群データ 2024年度）で測れた頂点は、その升の高さに合う。
  const whole = await readJson("modern/streets-osm-v1.json");
  const lidar = JSON.parse(await readFile(new URL("../../../content/tamaden-1969/reference/geospatial-derived/tamaden-expressway-deck-lidar-v1.json", import.meta.url), "utf8"));
  const cell = (x, z) => {
    const col = Math.floor((x - lidar.grid.originX) / lidar.grid.cellM); const row = Math.floor((z - lidar.grid.originZ) / lidar.grid.cellM);
    for (const [first, values] of lidar.heightsCm[row] ?? []) if (col >= first && col < first + values.length) return values[col - first] / 100;
    return null;
  };
  const near = (x, z) => {
    const values = [];
    for (let dx = -1.5; dx <= 1.5; dx += 0.5) for (let dz = -1.5; dz <= 1.5; dz += 0.5) { const h = cell(x + dx, z + dz); if (h !== null) values.push(h); }
    values.sort((a, b) => a - b);
    return values.length >= 6 ? values[Math.floor(values.length / 2)] : null;
  };
  const { routeReferenceFor } = await import("../../../content/tamaden-1969/runtime/worldPlacement.ts");
  const diffs = [];
  let measured = 0; let vertices = 0;
  for (const road of whole.roads.filter((r) => r.deckSource === "derived-from-osm-layer")) {
    for (const [v, [x, z]] of road.polyline.entries()) {
      // 線路から離れた所（終点の先 3 km まで延びる道がある）は点群を取っていない。
      const along = routeReferenceFor(x, z);
      if (along.offsetM > 60) continue;
      vertices += 1;
      if (!road.deckEdgeBasis?.[v]) continue;
      measured += 1;
      const h = near(x, z);
      if (h !== null) diffs.push(Math.abs(road.deckProfileM[v] - h));
      const [left, right] = road.deckEdgesM[v];
      // 縁は中心線から 14 m まで探す。ランプが合わさる所は、そこから点群の床が続くかぎり 9 m まで延ばす。
      assert.ok(left >= 1.5 && left <= 23 && right >= 1.5 && right <= 23, `${road.id}: 縁 ${left} / ${right} m`);
    }
  }
  assert.ok(measured / vertices > 0.6, `点群で測れた頂点が ${measured}/${vertices}`);
  diffs.sort((a, b) => a - b);
  // 車の屋根と継ぎ目を均した分、brid の継ぎ目と測れない区間の前後をなだらかにした分だけ、升の値から離れる。
  assert.ok(diffs[Math.floor(diffs.length / 2)] < 0.15, `点群との差の中央値 ${diffs[Math.floor(diffs.length / 2)].toFixed(2)} m`);
  assert.ok(diffs[Math.floor(diffs.length * 0.9)] < 1.5, `点群との差の9割 ${diffs[Math.floor(diffs.length * 0.9)].toFixed(2)} m`);
  // 大橋の手前（route 約1300 m）で、3号線の床は地面から 14 m より高い（点群で約 16 m）。
  const { makeHeightSampler } = await import("../../../content/tamaden-1969/runtime/corridorFabric.ts");
  const terrain = makeHeightSampler((await readJson("corridor-runtime-v1.json")).heightGrid);
  let checked = 0;
  for (const road of whole.roads.filter((r) => r.deckSource === "derived-from-osm-layer" && r.name === "首都高速3号渋谷線")) {
    for (const [v, [x, z]] of road.polyline.entries()) {
      const { distanceM, offsetM } = routeReferenceFor(x, z);
      if (offsetM > 15 || distanceM < 1277.4 || distanceM > 1317.4) continue;
      checked += 1;
      assert.ok(road.deckProfileM[v] - terrain(x, z) > 14, `${road.id}: route ${distanceM.toFixed(0)} m で地面から ${(road.deckProfileM[v] - terrain(x, z)).toFixed(1)} m`);
    }
  }
  assert.ok(checked > 0);
});

test("出入口の取付は、地面から上がって高架の端につながる（2026-11-26）", async () => {
  // OSM は池尻入口・三軒茶屋出口の「地面から高架へ上がる区間」を layer も bridge も無い道にしている。
  // 地面の道として描いていたときは坂が無く、高架の端（池尻入口で地面から 4.7 m）が宙で切れていた。
  const whole = await readJson("modern/streets-osm-v1.json");
  const { makeHeightSampler } = await import("../../../content/tamaden-1969/runtime/corridorFabric.ts");
  const terrain = makeHeightSampler((await readJson("corridor-runtime-v1.json")).heightGrid);
  const approaches = whole.roads.filter((road) => road.approach);
  assert.ok(approaches.some((road) => road.name === "池尻入口"), "池尻入口の取付がある");
  for (const road of approaches) {
    assert.equal(road.deckSource, "derived-from-osm-layer", road.id);
    const above = road.polyline.map(([x, z], v) => road.deckProfileM[v] - terrain(x, z));
    // 高い方の端が高架の側、低い方の端（足もと）は地面の道の高さ。
    const top = above[0] > above.at(-1) ? 0 : above.length - 1; const foot = top === 0 ? above.length - 1 : 0;
    assert.ok(Math.abs(above[foot]) < 0.3, `${road.id}: 足もとが地面から ${above[foot].toFixed(2)} m`);
    assert.ok(above[top] > 1.5, `${road.id}: 高架の側の端が地面から ${above[top].toFixed(2)} m`);
    // 高架の端と同じ高さでつながる。
    const node = top === 0 ? road.startNode : road.endNode;
    const next = whole.roads.find((other) => other !== road && other.deckSource === "derived-from-osm-layer" && (other.startNode === node || other.endNode === node));
    assert.ok(next, `${road.id}: つながる高架がある`);
    const joint = next.startNode === node ? next.deckProfileM[0] : next.deckProfileM.at(-1);
    assert.ok(Math.abs(joint - road.deckProfileM[top]) < 0.05, `${road.id}: 継ぎ目の段 ${(joint - road.deckProfileM[top]).toFixed(2)} m`);
    // 擁壁の坂なので、側壁は地面の下まで下りる。坂は 12% より急でない。
    for (const [v, [x, z]] of road.polyline.entries()) {
      assert.ok(road.deckProfileM[v] - road.deckDepthM[v] < terrain(x, z), `${road.id}: 頂点 ${v} の側壁が地面に届かない`);
      if (v === 0) continue;
      const run = Math.hypot(x - road.polyline[v - 1][0], z - road.polyline[v - 1][1]);
      if (run > 1) assert.ok(Math.abs(road.deckProfileM[v] - road.deckProfileM[v - 1]) / run < 0.12, `${road.id}: 頂点 ${v} の勾配`);
    }
  }
});

test("出入口の取付は、1969年の建築限界へ入る所を半透明の側へ分ける（2026-11-26）", async () => {
  // 取付は玉川通りの真ん中に立つ擁壁の坂で、実体のままだと電車が壁を通り抜ける。軌道に立つ橋脚と同じく、
  // 建築限界（REF-INT-CLEARANCE-ENVELOPE-1969）へ入る区間を出荷側で測り、描く側はそこを半透明に分ける。
  const whole = await readJson("modern/streets-osm-v1.json");
  const { buildDeckGirderGeometry, makeDeckHeightSampler, splitDeckGeometryByPhase } = await import("../../../content/tamaden-1969/runtime/corridorFabric.ts");
  const { routeReferenceFor } = await import("../../../content/tamaden-1969/runtime/worldPlacement.ts");
  const envelope = JSON.parse(await readFile(new URL("../../../content/tamaden-1969/reference/annotations/REF-INT-CLEARANCE-ENVELOPE-1969.json", import.meta.url), "utf8")).envelope;
  const approaches = whole.roads.filter((road) => road.approach);
  assert.ok(approaches.length > 0);
  for (const road of approaches) {
    assert.equal(road.deckPhase.length, road.polyline.length, road.id);
    const girder = buildDeckGirderGeometry(road, makeDeckHeightSampler(road.polyline, road.deckProfileM));
    const { solid, phased } = splitDeckGeometryByPhase(road, girder.walls);
    assert.ok(phased, `${road.id}: 半透明の側に面がある`);
    // 実体で残る側壁は、建築限界の幅の外にある（分けるのは中心線の頂点の間隔ごとなので、0.5 m のゆとり）。
    const positions = solid ? solid.getAttribute("position").array : [];
    for (let k = 0; k < positions.length; k += 3) {
      const reference = routeReferenceFor(positions[k], positions[k + 2]);
      assert.ok(Math.abs(reference.lateralM) > envelope.halfWidthM - 0.5, `${road.id}: 実体の側壁が軌道の中心から ${reference.lateralM.toFixed(2)} m`);
    }
  }
});

test("PLATEAU の高架は、1969年の建築限界の中を通る面を、実体の側に残さない（2026-12-24）", async () => {
  // 角がどれも限界の外でも、面の途中が中を通ることがある（渋谷入口の坂の側壁、route 655〜715 m）。
  const { routeReferenceFor } = await import("../../../content/tamaden-1969/runtime/worldPlacement.ts");
  const { elevationFor } = await import("../../../content/tamaden-1969/runtime/tamadenRoute.ts");
  const envelope = JSON.parse(await readFile(new URL("../../../content/tamaden-1969/reference/annotations/REF-INT-CLEARANCE-ENVELOPE-1969.json", import.meta.url), "utf8")).envelope;
  const index = await readJson("modern/elevated/index.json");
  // しぶにしデッキへ渡る歩行者デッキは、見え方を作者が決めるまで置いてある。
  const held = "brid_bd5e7fe1-da73-494d-83a9-2dfdb790bb3d";
  const edgeM = 0.2; // 限界の縁をかすめるだけの面と、測り方の刻みの差は数えない。
  let looked = 0;
  for (const structure of index.structures) {
    if (structure.id === held) continue;
    const pkg = await readJson(`modern/elevated/${structure.path}`);
    for (const group of pkg.groups) {
      if (group.phase) continue;
      for (let t = 0; t < group.positions.length; t += 9) {
        const [a, b, c] = [0, 3, 6].map((k) => [0, 1, 2].map((axis) => (group.positions[t + k + axis] + pkg.centroid[axis]) / 100));
        const longest = Math.max(...[[a, b], [b, c], [c, a]].map(([p, q]) => Math.hypot(...p.map((value, axis) => value - q[axis]))));
        if (routeReferenceFor(a[0], a[2]).offsetM > longest + envelope.halfWidthM) continue;
        looked += 1;
        const steps = Math.max(1, Math.ceil(longest));
        for (let i = 0; i <= steps; i += 1) {
          for (let j = 0; j <= steps - i; j += 1) {
            const [x, y, z] = a.map((value, axis) => value + ((b[axis] - value) * i + (c[axis] - value) * j) / steps);
            const reference = routeReferenceFor(x, z);
            const above = y - elevationFor(reference.distanceM);
            assert.ok(reference.offsetM > envelope.halfWidthM - edgeM || above < edgeM || above > envelope.heightM - edgeM,
              `${structure.identifiedAs?.name ?? structure.id}: ${reference.distanceM.toFixed(1)} m、横 ${reference.lateralM.toFixed(2)} m、レールの ${above.toFixed(2)} m 上に不透明な面`);
          }
        }
      }
    }
  }
  assert.ok(looked > 0);
});

test("桁の下面は、横の距離を u に持ち、筋の模様を縁から縁まで繰り返せる（2026-11-27）", async () => {
  // 下面の板の筋は道の向きに走る（写真：三宿交差点 2025）。模様は横の距離（m）で繰り返すので、
  // u は左の縁で +左の幅、右の縁で −右の幅。建築限界で分けたあとも uv が残る。
  const whole = await readJson("modern/streets-osm-v1.json");
  const { buildDeckGirderGeometry, makeDeckHeightSampler, splitDeckGeometryByPhase } = await import("../../../content/tamaden-1969/runtime/corridorFabric.ts");
  const road = whole.roads.find((r) => r.id === "road-w199152174-0");
  const girder = buildDeckGirderGeometry(road, makeDeckHeightSampler(road.polyline, road.deckProfileM));
  const position = girder.underside.getAttribute("position"); const uv = girder.underside.getAttribute("uv");
  assert.equal(uv.count, position.count);
  const edges = road.deckEdgesM;
  let minU = Infinity; let maxU = -Infinity;
  for (let k = 0; k < uv.count; k += 1) { minU = Math.min(minU, uv.getX(k)); maxU = Math.max(maxU, uv.getX(k)); }
  assert.ok(Math.abs(maxU - Math.max(...edges.map((e) => e[0]))) < 1e-6 && Math.abs(minU + Math.max(...edges.map((e) => e[1]))) < 1e-6, `u ${minU}..${maxU}`);
  // v は中心線に沿った長さ。
  let length = 0;
  for (let i = 1; i < road.polyline.length; i += 1) length += Math.hypot(road.polyline[i][0] - road.polyline[i - 1][0], road.polyline[i][1] - road.polyline[i - 1][1]);
  let maxV = 0;
  for (let k = 0; k < uv.count; k += 1) maxV = Math.max(maxV, uv.getY(k));
  assert.ok(Math.abs(maxV - length) < 1e-3, `v ${maxV} / ${length}`);
  // 縁の壁：遮音壁（2 m 以上）は v が 0〜0.5（帯の模様の下の半分）、低い高欄は 0.75（無地）。
  const { NOISE_BARRIER_MIN_M } = await import("../../../content/tamaden-1969/runtime/corridorFabric.ts");
  const barrierUv = girder.barriers.getAttribute("uv"); const barrierPosition = girder.barriers.getAttribute("position");
  assert.equal(barrierUv.count, barrierPosition.count);
  let tallQuads = 0;
  for (let q = 0; q < barrierUv.count; q += 6) {
    const vs = [0, 1, 2, 3, 4, 5].map((k) => barrierUv.getY(q + k));
    const ys = [0, 1, 2, 3, 4, 5].map((k) => barrierPosition.getY(q + k));
    const height = Math.max(...ys) - Math.min(...ys);
    if (Math.max(...vs) <= 0.5) { tallQuads += 1; assert.ok(height >= NOISE_BARRIER_MIN_M - 0.6, `遮音壁の帯の面が ${height.toFixed(2)} m`); assert.equal(Math.min(...vs), 0); }
    else assert.ok(vs.every((v) => v === 0.75));
  }
  assert.ok(tallQuads > 0, "遮音壁の面が無い");
  // ランプ（motorway_link）の壁は、高くても無地。
  const ramp = whole.roads.find((r) => r.osmKind === "motorway_link" && r.deckWallsM?.some((w) => Math.max(...w) >= NOISE_BARRIER_MIN_M) && !r.approach);
  const rampUv = buildDeckGirderGeometry(ramp, makeDeckHeightSampler(ramp.polyline, ramp.deckProfileM)).barriers.getAttribute("uv");
  for (let k = 0; k < rampUv.count; k += 1) assert.equal(rampUv.getY(k), 0.75, ramp.id);
  const phased = whole.roads.find((r) => r.id === "road-w227213867-0");
  const parts = splitDeckGeometryByPhase(phased, buildDeckGirderGeometry(phased, makeDeckHeightSampler(phased.polyline, phased.deckProfileM)).underside);
  for (const part of [parts.solid, parts.phased]) if (part) assert.equal(part.getAttribute("uv").count, part.getAttribute("position").count);
});

test("線路の真上で桁の下面が建築限界に入る床は、取付でなくても半透明の側に入る（2026-11-27）", async () => {
  // 三軒茶屋入口（route 2650〜2830 m）・池尻出口は、地面から上がった先も、路面がレールの 8 m 上に届くまで
  // 桁が建築限界（高さ 5.8 m）の中にある。取付だけを測っていたので、電車が実体の桁の中を通り抜けていた。
  const whole = await readJson("modern/streets-osm-v1.json");
  const { routeReferenceFor } = await import("../../../content/tamaden-1969/runtime/worldPlacement.ts");
  const { elevationFor } = await import("../../../content/tamaden-1969/runtime/tamadenRoute.ts");
  const envelope = JSON.parse(await readFile(new URL("../../../content/tamaden-1969/reference/annotations/REF-INT-CLEARANCE-ENVELOPE-1969.json", import.meta.url), "utf8")).envelope;
  let inside = 0;
  for (const road of whole.roads.filter((r) => r.deckSource === "derived-from-osm-layer" && r.deckProfileM && !r.approach)) {
    const depth = road.deckBasis?.girder?.depthM ?? 2.53;
    for (const [v, [x, z]] of road.polyline.entries()) {
      const reference = routeReferenceFor(x, z);
      if (reference.offsetM > envelope.halfWidthM) continue;
      const rail = elevationFor(reference.distanceM);
      const underside = road.deckProfileM[v] - (road.deckDepthM?.[v] ?? depth);
      if (underside > rail + envelope.heightM || road.deckProfileM[v] < rail) continue;
      inside += 1;
      assert.equal(road.deckPhase?.[v], 1, `${road.id}（${road.name}）頂点 ${v}：route ${reference.distanceM.toFixed(0)} m で下面がレールの ${(underside - rail).toFixed(1)} m 上`);
    }
  }
  assert.ok(inside > 10, `建築限界に入る頂点が ${inside}`);
});

test("目黒区・世田谷区側の首都高の橋脚は、道路台帳附図で読んだ位置に、地面から真上の床の下まで立つ（2026-11-26）", async () => {
  // PLATEAU に橋脚が無い所は、高架が宙に浮いていた。柱の位置は道路台帳附図（国道246号）から読み、
  // 高さは真上の床（点群で測った路面。三軒茶屋は PLATEAU の brid の床面）の下面まで。
  const base = await readJson("modern/streets-base.json");
  const whole = await readJson("modern/streets-osm-v1.json");
  const ledger = JSON.parse(await readFile(new URL("../../../content/tamaden-1969/reference/geospatial-derived/tamaden-expressway-piers-ledger-v1.json", import.meta.url), "utf8"));
  const { makeHeightSampler, makeDeckHeightSampler, buildExpresswayPierGeometry } = await import("../../../content/tamaden-1969/runtime/corridorFabric.ts");
  const { enuFromGeo } = await import("../../../content/tamaden-1969/runtime/worldPlacement.ts");
  const terrain = makeHeightSampler((await readJson("corridor-runtime-v1.json")).heightGrid);
  const decks = whole.roads.filter((road) => road.deckSource === "derived-from-osm-layer" && !road.approach).map((road) => ({ road, at: makeDeckHeightSampler(road.polyline, road.deckProfileM) }));
  // 三軒茶屋（世田谷区）の床は PLATEAU の brid。床面の多角形を扇の三角形に割り、点の真上の床面の高さを返す。
  const bridDoc = JSON.parse(await readFile(new URL("../../../content/tamaden-1969/reference/geospatial-derived/tamaden-corridor-brid-2025-v1.json", import.meta.url), "utf8"));
  const bridFloors = bridDoc.bridges.flatMap((bridge) => bridge.surfaces.filter((surface) => surface.role === "OuterFloorSurface").flatMap((surface) => surface.polygons.flatMap((polygon) => {
    const ring = polygon.points.slice(0, -1);
    return ring.slice(1, -1).map((point, i) => [ring[0], point, ring[i + 2]]);
  })));
  const bridFloorAbove = (x, z) => {
    let best = null;
    for (const [a, b, c] of bridFloors) {
      const det = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
      if (Math.abs(det) < 1e-9) continue;
      const l1 = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / det;
      const l2 = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / det;
      if (l1 < -1e-6 || l2 < -1e-6 || 1 - l1 - l2 < -1e-6) continue;
      const y = l1 * a[1] + l2 * b[1] + (1 - l1 - l2) * c[1];
      if (best === null || y > best) best = y;
    }
    return best;
  };
  const { bents, rangeM } = base.expresswayPiers;
  // beamOnly の記録は、もう1本の高い梁まで立つ柱を、低い方の梁の径間のために写した物（柱としては数えない）。
  const columns = bents.flatMap((bent) => bent.columns.filter((column) => !column.beamOnly).map((column) => ({ bent, column })));
  assert.ok(columns.length > 80, `柱 ${columns.length} 本`);
  assert.equal(new Set(columns.map(({ column }) => `${column.x},${column.z}`)).size, columns.length, "同じ柱を2回立てている");
  // 終点（三軒茶屋）の手前まで柱がある。
  assert.ok(Math.max(...bents.map((bent) => bent.routeM)) > rangeM[1] - 30);
  const read = ledger.columns.map(({ lat, lon }) => enuFromGeo(lat, lon));
  for (const { bent, column } of columns) {
    const where = `route ${bent.routeM} m の柱`;
    // 位置は台帳の値のまま（cm に丸めただけ）。ランプの真ん中へ寄せた柱（PIER_CENTRED_ON_RAMP_ROWS）だけは、台帳の値を
    // ledgerXZ に持ち、梁の軸に沿って、附図と点群の位置合わせの食い違いの内（1 m まで）で動く。
    const [lx, lz] = column.ledgerXZ ?? [column.x, column.z];
    assert.ok(read.some((point) => Math.hypot(point.x - lx, point.z - lz) < 0.02), `${where}: 道路台帳附図に無い位置`);
    if (column.ledgerXZ) {
      const [[ax, az], [bx, bz]] = bent.beam; const length = Math.hypot(bx - ax, bz - az);
      const along = ((column.x - lx) * (bx - ax) + (column.z - lz) * (bz - az)) / length;
      assert.ok(Math.hypot(column.x - lx, column.z - lz) <= 1 && Math.abs(Math.abs(along) - Math.hypot(column.x - lx, column.z - lz)) < 0.03, `${where}: 台帳から梁の軸の外へ、または 1 m より遠くへ動いている`);
    }
    assert.ok(Math.abs(column.groundM - terrain(column.x, column.z)) < 0.05, `${where}: 足もとが地面にない`);
    const beamBottom = bent.topM - bent.beamDepthM;
    assert.ok(beamBottom - column.groundM > 2.4, `${where}: 梁の下が地面から ${(beamBottom - column.groundM).toFixed(1)} m`);
    // 梁の天端は、真上のどれかの床の路面より下にある（床を突き抜けない）。
    const surfaces = decks.map(({ road, at }) => {
      const near = road.polyline.some(([x, z]) => Math.hypot(x - column.x, z - column.z) < 30);
      return near ? at(column.x, column.z) : null;
    }).filter((y) => y !== null && y > bent.topM);
    const bridFloor = bridFloorAbove(column.x, column.z);
    assert.ok(surfaces.length > 0 || (bridFloor !== null && bridFloor > bent.topM), `${where}: 梁の天端 ${bent.topM} m の上に床が無い`);
  }
  // 軌道に立つ柱（phase）は半透明の側に分かれる。
  const { solid, phased } = buildExpresswayPierGeometry(bents);
  assert.ok(solid);
  assert.equal(Boolean(phased), columns.some(({ column }) => column.phase));
  // 梁と柱の塗り分け：梁の下面より下へ出る面（柱）だけが、柱の色の倍率になる。梁の面は 1 のまま。
  const { tintExpresswayPierGeometry } = await import("../../../content/tamaden-1969/runtime/corridorFabric.ts");
  const one = bents.find((bent) => bent.columns.length === 2 && bent.columns.every((column) => !column.phase));
  const single = buildExpresswayPierGeometry([one]).solid;
  tintExpresswayPierGeometry([one], single, [0.5, 0.6, 0.7]);
  const position = single.getAttribute("position"); const colour = single.getAttribute("color");
  let beamVertices = 0; let columnVertices = 0;
  for (let v = 0; v < position.count; v += 3) {
    const lowest = Math.min(position.getY(v), position.getY(v + 1), position.getY(v + 2));
    const isColumn = lowest < one.topM - one.beamDepthM - 0.01;
    assert.equal(colour.getX(v), isColumn ? 0.5 : 1, `三角形 ${v / 3}`);
    if (isColumn) columnVertices += 3; else beamVertices += 3;
  }
  assert.ok(beamVertices > 0 && columnVertices > 0);
  // 下に鋼板を巻いた柱（三宿交差点の列）：鋼板の上の縁より下は鋼板の色、その上は梁と同じ色。
  const jacketed = bents.find((bent) => bent.columns.some((column) => column.jacketM));
  assert.ok(jacketed, "鋼板を巻いた柱の列がある");
  const wrapped = buildExpresswayPierGeometry([jacketed]).solid;
  tintExpresswayPierGeometry([jacketed], wrapped, [0.5, 0.6, 0.7], [0.2, 0.2, 0.2]);
  const wp = wrapped.getAttribute("position"); const wc = wrapped.getAttribute("color");
  const column = jacketed.columns.find((c) => c.jacketM);
  const seam = column.groundM + column.jacketM;
  let lower = 0; let upper = 0;
  for (let v = 0; v < wp.count; v += 3) {
    const ys = [wp.getY(v), wp.getY(v + 1), wp.getY(v + 2)];
    if (Math.min(...ys) >= jacketed.topM - jacketed.beamDepthM - 0.01) continue;
    if (Math.max(...ys) <= seam + 0.01) { assert.equal(Math.fround(wc.getX(v)), Math.fround(0.2)); lower += 1; } else { assert.equal(wc.getX(v), 1); upper += 1; }
  }
  assert.ok(lower > 0 && upper > 0);
});

test("首都高の橋脚の梁に載る柱は、その梁の軸の上に立つ（2026-11-29）", async () => {
  // 道路台帳附図の柱は、列の線の上に 0.1 m 以内で並ぶ。梁の軸を床の向きから決めていたので、床が列に斜めに入る大橋JCT で、
  // 梁に載るはずの柱が梁の軸から外れていた（route 1463 m で 14 m、1433 m で 7 m）。
  const base = await readJson("modern/streets-base.json");
  for (const bent of base.expresswayPiers.bents) {
    const [[ax, az], [bx, bz]] = bent.beam; const length = Math.hypot(bx - ax, bz - az);
    if (length < 0.5) continue;
    const ux = (bx - ax) / length; const uz = (bz - az) / length;
    for (const column of bent.columns) {
      const off = Math.abs(-(column.x - ax) * uz + (column.z - az) * ux);
      const along = (column.x - ax) * ux + (column.z - az) * uz;
      assert.ok(off <= column.sideM / 2, `route ${bent.routeM} m 天端 ${bent.topM} m：柱が梁の軸から ${off.toFixed(2)} m 外れる`);
      assert.ok(along >= -column.sideM / 2 && along <= length + column.sideM / 2, `route ${bent.routeM} m 天端 ${bent.topM} m：柱が梁の端の外に立つ`);
    }
  }
});

test("首都高の橋脚の梁は、同じ高さで続く床を受け、ほかの床の車の通る空間を横切らない（2026-11-27）", async () => {
  // 梁を柱の真上の床の縁までにしていたときは、上り・下りの2枚の床を1列の柱で受ける所で、隣の床の下に梁が無かった
  // （95 列のうち 51 列）。ランプが柱のあいだを通る所では、梁がランプの路面のすぐ上を横切っていた（10 列）。
  const base = await readJson("modern/streets-base.json");
  const decks = base.roads.filter((r) => r.deckSource === "derived-from-osm-layer" && r.deckProfileM);
  const normalAt = (p, i) => { const [px, pz] = p[Math.max(0, i - 1)]; const [nx, nz] = p[Math.min(p.length - 1, i + 1)]; const l = Math.hypot(nx - px, nz - pz) || 1; return [-(nz - pz) / l, (nx - px) / l]; };
  const quads = [];
  for (const r of decks) {
    const edge = r.polyline.map(([x, z], i) => { const [ox, oz] = normalAt(r.polyline, i); const [a, b] = r.deckEdgesM?.[i] ?? [r.widthM / 2, r.widthM / 2]; return [[x + ox * a, z + oz * a], [x - ox * b, z - oz * b]]; });
    for (let i = 0; i + 1 < edge.length; i += 1) {
      const depth = ((r.deckDepthM?.[i] ?? 2.53) + (r.deckDepthM?.[i + 1] ?? 2.53)) / 2;
      quads.push({ r, q: [edge[i][0], edge[i + 1][0], edge[i + 1][1], edge[i][1]], surface: (r.deckProfileM[i] + r.deckProfileM[i + 1]) / 2, depth });
    }
  }
  const inside = (q, x, z) => { let c = false; for (let i = 0, k = 3; i < 4; k = i, i += 1) { const [xi, zi] = q[i]; const [xk, zk] = q[k]; if ((zi > z) !== (zk > z) && x < ((xk - xi) * (z - zi)) / (zk - zi) + xi) c = !c; } return c; };
  const ROAD_CLEAR_M = 4.5; // 道路構造令の建築限界
  let unsupported = 0;
  for (const bent of base.expresswayPiers.bents) {
    const [[ax, az], [bx, bz]] = bent.beam; const length = Math.hypot(bx - ax, bz - az); const ux = (bx - ax) / length; const uz = (bz - az) / length;
    // 車の通る空間：路面が梁の天端より下で、梁の下面の 4.5 m 下より上。柱の立つ所（柱がランプの縁にかかる）を除いて、横切らない。
    let crossing = 0;
    for (let t = 0.25; t < length; t += 0.5) {
      const x = ax + ux * t; const z = az + uz * t;
      if (bent.columns.some((column) => Math.hypot(column.x - x, column.z - z) <= column.sideM)) continue;
      if (quads.some((quad) => quad.surface < bent.topM - 0.3 && quad.surface + ROAD_CLEAR_M > bent.topM - bent.beamDepthM && inside(quad.q, x, z))) crossing += 0.5;
    }
    // 点群に天端が写っている梁（topBasis が lidar）は実測なので、そのまま置く。下を通るランプの高さの方が、測れていない値。
    // 点群の面で「梁が通っている」と読んだ梁（throughBasis）も同じ：柱のあいだに、梁の天端の高さの面か、本線と同じ高さの
    // 床が写っている。横切るように見えるのは、縁と高さを測れていないランプの方（2026-11-28）。
    // 柱が一直線に並ぶ列で、径間に渡した低い梁も、ランプと重なる所は点群の面で読んで throughBasis を付ける（池尻大橋駅 北口の
    // 写真でも、梁がランプの上を通っている）。
    if (bent.topBasis !== "lidar" && bent.throughBasis !== "lidar-surface") assert.ok(crossing <= 0.5, `route ${bent.routeM} m の梁が、ほかの床の車の空間を ${crossing} m 横切る`);
    // 梁の端の 1 m 外に、同じ高さの床（取付でない）が残っていないか。段の付いた梁（2026-11-30）は、高さの違う切れ端が
    // 柱の上でつながる1本なので、端の外の床を同じ列の別の切れ端が受けていれば、残っていない。
    const otherCovers = (x, z) => base.expresswayPiers.bents.some((other) => {
      if (other === bent || Math.abs(other.routeM - bent.routeM) > 2.6) return false;
      const [[ox0, oz0], [ox1, oz1]] = other.beam; const l = Math.hypot(ox1 - ox0, oz1 - oz0); if (l < 0.5) return false;
      const vx = (ox1 - ox0) / l; const vz = (oz1 - oz0) / l; const s = (x - ox0) * vx + (z - oz0) * vz;
      return s >= -0.5 && s <= l + 0.5 && Math.abs(-(x - ox0) * vz + (z - oz0) * vx) <= 1.5;
    });
    const carried = (t) => quads.some((quad) => !quad.r.approach && quad.r.deckEdgesM && Math.abs(quad.surface - quad.depth - bent.topM) <= 1.2 && inside(quad.q, ax + ux * t, az + uz * t)) && !otherCovers(ax + ux * t, az + uz * t);
    if (carried(-1) || carried(length + 1)) unsupported += 1;
  }
  // 残る列：大橋JCT の広い床（張り出しの上限 11 m の先）、相手の柱を読めていない列、ランプの手前で切った梁。
  assert.ok(unsupported <= 12, `梁の外に同じ高さの床が残る列が ${unsupported}`);
  // 三宿の2本組（route 2537 m）：梁は上り・下りの両方の床の外の縁まで届く（約 26 m）。
  const mishuku = base.expresswayPiers.bents.find((bent) => Math.abs(bent.routeM - 2537.3) < 1 && bent.columns.length === 2);
  assert.ok(mishuku, "route 2537 m の2本組が無い");
  assert.ok(Math.hypot(mishuku.beam[1][0] - mishuku.beam[0][0], mishuku.beam[1][1] - mishuku.beam[0][1]) > 24, "route 2537 m の梁が片方の床にしか届かない");
});

test("首都高の橋脚の梁は、点群に写る所では測った天端の高さにある（2026-11-27）", async () => {
  // 梁が床の縁の外へはみ出す所では、航空レーザに梁の天端が写る（measure-pier-beams-lidar.py）。
  const base = await readJson("modern/streets-base.json");
  const measured = JSON.parse(await readFile(new URL("../../../content/tamaden-1969/reference/geospatial-derived/tamaden-expressway-pier-beams-lidar-v1.json", import.meta.url), "utf8"));
  const { bents } = base.expresswayPiers;
  const lidar = bents.filter((bent) => bent.topBasis === "lidar");
  assert.ok(lidar.length >= 15, `点群で測った梁 ${lidar.length} 本`);
  const beams = measured.rows.flatMap((row) => row.beams);
  for (const bent of lidar) {
    // 天端は測った値のまま。測った範囲は梁の中に入る。
    const [[ax, az], [bx, bz]] = bent.beam; const length = Math.hypot(bx - ax, bz - az);
    const within = ([x, z]) => {
      const t = ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / length; const off = Math.abs((x - ax) * (bz - az) - (z - az) * (bx - ax)) / length;
      return t > -0.6 && t < length + 0.6 && off < 2.6;
    };
    assert.ok(beams.some((beam) => Math.abs(beam.topM - bent.topM) < 0.011 && within(beam.from) && within(beam.to)), `route ${bent.routeM} m の梁（天端 ${bent.topM} m）: 測った梁に無い`);
  }
  // 大橋JCT（route 1623 m の列）：北の径間の低い梁（低い床を受ける）と、中央〜南の柱の高い梁（高い床を受ける）の2段。
  const row = lidar.filter((bent) => Math.abs(bent.routeM - 1620.1) < 1).map((bent) => bent.topM).sort((p, q) => p - q);
  assert.equal(row.length, 2);
  assert.ok(row[1] - row[0] > 6 && row[1] - row[0] < 10, `梁の段の差 ${(row[1] - row[0]).toFixed(1)} m`);
  // 2段の梁を受ける中央の柱は、高い方の梁まで立つ1本。
  const shared = bents.flatMap((bent) => bent.columns.filter((column) => column.beamOnly).map((column) => ({ bent, column })));
  assert.ok(shared.length > 0);
  for (const { bent, column } of shared) {
    const full = bents.find((other) => other.columns.some((c) => !c.beamOnly && c.x === column.x && c.z === column.z));
    assert.ok(full && full.topM > bent.topM, `route ${bent.routeM} m: beamOnly の柱を立てる高い梁が無い`);
  }
});

test("田園都市線の出入口の上屋は、点群で測った屋根の長方形で、歩道に立つ（2026-11-26）", async () => {
  // 新玉川線は 1977年開業で、上屋は 2025年版だけの物。位置と屋根の形は点群から、作りと口の向きは写真から。
  const base = await readJson("modern/streets-base.json");
  const measured = JSON.parse(await readFile(new URL("../../../content/tamaden-1969/reference/geospatial-derived/tamaden-station-entrance-lidar-v1.json", import.meta.url), "utf8"));
  const photo = JSON.parse(await readFile(new URL("../../../content/tamaden-1969/reference/annotations/tamaden-station-entrance-photo-v1.json", import.meta.url), "utf8"));
  const envelope = JSON.parse(await readFile(new URL("../../../content/tamaden-1969/reference/annotations/REF-INT-CLEARANCE-ENVELOPE-1969.json", import.meta.url), "utf8")).envelope;
  const { makeHeightSampler, buildStationEntranceGeometry } = await import("../../../content/tamaden-1969/runtime/corridorFabric.ts");
  const { routeReferenceFor } = await import("../../../content/tamaden-1969/runtime/worldPlacement.ts");
  const terrain = makeHeightSampler((await readJson("corridor-runtime-v1.json")).heightGrid);
  const { entrances, form } = base.stationEntrances;
  assert.ok(entrances.length > 0);
  for (const entrance of entrances) {
    const where = `${entrance.name}（route ${entrance.routeM} m）の上屋`;
    const source = measured.entrances.find((item) => item.rect && Math.hypot(item.rect.centreM[0] - entrance.x, item.rect.centreM[1] - entrance.z) < 0.02);
    assert.ok(source, `${where}: 点群で測った長方形に無い`);
    assert.ok(Math.abs(entrance.groundM - terrain(entrance.x, entrance.z)) < 0.05, `${where}: 足もとが地面にない`);
    assert.ok(Math.abs(entrance.roofM - entrance.groundM - source.roofAboveGroundM) < 0.02, `${where}: 屋根の高さが測った値でない`);
    // 電車の建築限界の外（歩道）に立つ。
    const half = Math.hypot(entrance.lengthM, entrance.widthM) / 2;
    assert.ok(Math.abs(routeReferenceFor(entrance.x, entrance.z).lateralM) - half > envelope.halfWidthM, `${where}: 軌道にかかる`);
    // 写真で口の向きが分かる所は、口がその向きの端にある。
    const seen = photo.mouths.find((item) => item.osmNode === source.osmNode);
    if (seen?.toward) {
      const along = (entrance.axis[0] * seen.toward[0] + entrance.axis[1] * seen.toward[1]) * entrance.mouth;
      assert.ok(along > 0.5, `${where}: 口が写真の向きにない`);
    }
    // 1か所ずつ形を作る：屋根は測った長方形の中、ガラスは腰壁の天端から屋根の縁の下端まで、柱と壁は屋根の下。
    const one = buildStationEntranceGeometry([entrance], form);
    const span = (geometry) => {
      const p = geometry.getAttribute("position").array;
      const out = { a: [Infinity, -Infinity], b: [Infinity, -Infinity], y: [Infinity, -Infinity] };
      for (let v = 0; v < p.length; v += 3) {
        const dx = p[v] - entrance.x; const dz = p[v + 2] - entrance.z;
        const a = (dx * entrance.axis[0] + dz * entrance.axis[1]) * entrance.mouth; const b = dz * entrance.axis[0] - dx * entrance.axis[1];
        for (const [key, value] of [["a", a], ["b", b], ["y", p[v + 1]]]) { out[key][0] = Math.min(out[key][0], value); out[key][1] = Math.max(out[key][1], value); }
      }
      return out;
    };
    const metal = span(one.metal); const glass = span(one.glass); const tile = span(one.tile); const sign = span(one.sign);
    assert.ok(Math.abs(metal.a[1] - metal.a[0] - entrance.lengthM) < 0.01 && Math.abs(metal.b[1] - metal.b[0] - entrance.widthM) < 0.01, `${where}: 屋根が測った長方形でない`);
    assert.ok(Math.abs(metal.y[1] - entrance.roofM) < 0.01, `${where}: 屋根の上端が測った高さでない`);
    assert.ok(Math.abs(glass.y[0] - (entrance.groundM + form.dadoHeightM)) < 0.01 && Math.abs(glass.y[1] - (entrance.roofM - form.fasciaDepthM)) < 0.01, `${where}: ガラスが腰壁と屋根の縁のあいだでない`);
    assert.ok(Math.abs(tile.y[1] - (entrance.groundM + form.dadoHeightM)) < 0.01 && tile.y[0] < entrance.groundM, `${where}: 腰壁が地面から立っていない`);
    // 口の側：ガラスは口の柱で終わり、腰壁はその少し先まで、屋根はさらに先まで張り出す。
    assert.ok(glass.a[1] < tile.a[1] && tile.a[1] < metal.a[1] - 0.3, `${where}: 口の側の張り出しが無い`);
    // 板は両端の屋根の縁に付く。
    assert.ok(sign.a[1] > metal.a[1] && sign.a[0] < metal.a[0], `${where}: 板が両端に無い`);
  }
});

test("大橋JCT のループは、点群の升から、輪の屋根と地面までの壁として立つ（2026-11-26）", async () => {
  // PLATEAU の目黒区（LOD1）には北側の一部しか無く、線路の約 45 m 南に立つ高さ 11〜35 m の輪が無かった。
  const loop = await readJson("modern/ohashi-loop-v1.json");
  const { buildOhashiLoopGeometry, makeHeightSampler } = await import("../../../content/tamaden-1969/runtime/corridorFabric.ts");
  const { routeReferenceFor } = await import("../../../content/tamaden-1969/runtime/worldPlacement.ts");
  const terrain = makeHeightSampler((await readJson("corridor-runtime-v1.json")).heightGrid);
  const [nx, nz] = loop.size;
  assert.equal(loop.cells.length, nx * nz);
  assert.equal(loop.cornerRoofCm.length, (nx + 1) * (nz + 1));
  // 輪：外接箱の真ん中（広場）は空いている。
  assert.equal(loop.cells[Math.floor(nz * 0.55) * nx + Math.floor(nx * 0.5)], "0");
  const { roof, walls } = buildOhashiLoopGeometry(loop);
  const roofPositions = roof.getAttribute("position").array;
  let lowest = Infinity; let highest = -Infinity; let nearest = Infinity;
  for (let v = 0; v < roofPositions.length; v += 3) {
    const above = roofPositions[v + 1] - terrain(roofPositions[v], roofPositions[v + 2]);
    lowest = Math.min(lowest, above); highest = Math.max(highest, above);
    nearest = Math.min(nearest, routeReferenceFor(roofPositions[v], roofPositions[v + 2]).offsetM);
  }
  assert.ok(lowest > 5 && highest > 30 && highest < 40, `屋根は地面から ${lowest.toFixed(1)}〜${highest.toFixed(1)} m`);
  assert.ok(nearest > 25 && nearest < 70, `線路からいちばん近い所で ${nearest.toFixed(0)} m`);
  // 壁は地面の下まで届く：壁のどの頂点の真下にも、地面より下の頂点がある（庇・窓・目地は壁から 0.5 m までしか出ない）。
  const wallPositions = walls.getAttribute("position").array;
  const column = (v) => `${Math.round(wallPositions[v] * 2)},${Math.round(wallPositions[v + 2] * 2)}`;
  const grounded = new Set();
  for (let v = 0; v < wallPositions.length; v += 3) if (wallPositions[v + 1] < terrain(wallPositions[v], wallPositions[v + 2])) grounded.add(column(v));
  assert.ok(grounded.size > 300, `地面に届く壁の柱 ${grounded.size}`);
  const near = (v) => {
    const x = Math.round(wallPositions[v] * 2); const z = Math.round(wallPositions[v + 2] * 2);
    for (let dx = -2; dx <= 2; dx += 1) for (let dz = -2; dz <= 2; dz += 1) if (grounded.has(`${x + dx},${z + dz}`)) return true;
    return false;
  };
  let floating = 0;
  for (let v = 0; v < wallPositions.length; v += 3) if (!near(v)) floating += 1;
  assert.equal(floating, 0, "真下に壁の足もとが無い頂点");
});

test("大橋JCT のループの外の壁は、上の打ち放しの帯・庇・2本1組の窓・下の板に分かれる（2026-11-27）", async () => {
  // 写真（Commons「Ohashi Junction 20130506 001・002」）：壁の天端から約 8.9 m が明るい打ち放しで、その下に庇が回り、
  // 庇の上に縦長の窓が2本1組で並ぶ。庇から下は筋の入った板で、打ち放しより暗い。
  const loop = await readJson("modern/ohashi-loop-v1.json");
  const { buildOhashiLoopGeometry, OHASHI_LOOP_WALL_FORM: form } = await import("../../../content/tamaden-1969/runtime/corridorFabric.ts");
  const asphalt = [0.3, 0.3, 0.3];
  const { walls } = buildOhashiLoopGeometry(loop, asphalt);
  const position = walls.getAttribute("position").array; const colour = walls.getAttribute("color").array; const normal = walls.getAttribute("normal").array;
  assert.equal(colour.length, position.length);
  // 写真の出入口の右の線（模型の x −1105、輪の南の外の壁）：点群の天端は標高 41.8 m、足もとのテラスは 16.4 m。
  const here = [];
  for (let v = 0; v < position.length; v += 9) {
    const xs = [position[v], position[v + 3], position[v + 6]]; const zs = [position[v + 2], position[v + 5], position[v + 8]];
    if (Math.min(...xs) > -1100 || Math.max(...xs) < -1110 || Math.min(...zs) < 925) continue;
    here.push({ ys: [position[v + 1], position[v + 4], position[v + 7]], ny: normal[v + 1], rgb: [colour[v], colour[v + 1], colour[v + 2]] });
  }
  assert.ok(here.length > 20, `南の壁の三角形 ${here.length}`);
  const wallTop = Math.max(...here.flatMap((t) => t.ys));
  assert.ok(Math.abs(wallTop - 41.8) < 1.0, `壁の天端 ${wallTop.toFixed(1)} m（点群の断面で 41.8 m）`);
  // 庇の上面（法線が上）は、天端から upperBandM 下。
  const ledgeTops = here.filter((t) => t.ny > 0.9).flatMap((t) => t.ys);
  assert.ok(ledgeTops.length > 0, "庇の上面が無い");
  const ledgeTop = ledgeTops.reduce((p, q) => p + q, 0) / ledgeTops.length;
  assert.ok(Math.abs(wallTop - ledgeTop - form.upperBandM) < 1.0, `天端から庇まで ${(wallTop - ledgeTop).toFixed(1)} m`);
  // 色：庇より上の面は、下の面より明るい。窓の中はどちらよりも暗い。
  const vertical = here.filter((t) => Math.abs(t.ny) < 0.1);
  const above = vertical.filter((t) => Math.min(...t.ys) >= ledgeTop - 0.01 && Math.max(...t.ys) - Math.min(...t.ys) > 3);
  const below = vertical.filter((t) => Math.max(...t.ys) <= ledgeTop - form.ledgeDepthM + 0.01 && Math.max(...t.ys) - Math.min(...t.ys) > 3);
  const brightest = Math.max(...above.map((t) => t.rgb[1]));
  assert.ok(brightest > Math.max(...below.map((t) => t.rgb[1])), "上の帯が下の板より明るくない");
  // 窓：庇の上面から slitSillM 上で始まり、丈が slitHeightM の、暗い縦長の面。輪を一回りすると何組もある。
  let slits = 0;
  for (let v = 0; v < position.length; v += 18) {
    const ys = []; for (let k = 1; k < 18; k += 3) ys.push(position[v + k]);
    const tall = Math.max(...ys) - Math.min(...ys);
    if (Math.abs(tall - form.slitHeightM) < 0.6 && colour[v + 1] < brightest * 0.6) slits += 1;
  }
  assert.ok(slits >= 40, `窓の面 ${slits}`);
});

test("渋谷区の brid の床面は、天端 − 2.00 m の作りの高架だけ点群の路面へ動かす（2026-11-25）", async () => {
  // PLATEAU の渋谷区の首都高は、床面を「壁の天端 − 2.00 m」に置いて作ってある（測った値ではない）。
  // 今の描画はそれを路面として描いていたので、点群の路面より 1〜2.7 m 低かった。
  const { readLidarDeck, liftBridRoadSurface } = await import("../../../content/tamaden-1969/scripts/lib/lidar-deck.mjs");
  const raw = JSON.parse(await readFile(new URL("../../../content/tamaden-1969/reference/geospatial-derived/tamaden-corridor-brid-2025-v1.json", import.meta.url), "utf8"));
  const lidar = readLidarDeck(fileURLToPath(new URL("../../../content/tamaden-1969/reference/geospatial-derived/tamaden-expressway-deck-lidar-v1.json", import.meta.url)));
  const lifted = liftBridRoadSurface(raw, lidar);
  const floorYs = (bridge, role) => bridge.surfaces.filter((s) => s.role === role).flatMap((s) => s.polygons.flatMap((p) => p.points));
  let moved = 0;
  for (const [i, bridge] of lifted.bridges.entries()) {
    const before = floorYs(raw.bridges[i], "OuterFloorSurface");
    const after = floorYs(bridge, "OuterFloorSurface");
    // 下面は動かさない。
    assert.deepEqual(floorYs(bridge, "OuterCeilingSurface"), floorYs(raw.bridges[i], "OuterCeilingSurface"));
    if (!bridge.roadSurface) { assert.deepEqual(after, before); continue; }
    moved += 1;
    // 動かした床面は点群の路面に合う。比べるのは床の三角形の中心：床面の頂点の多くは高架の縁にあり、
    // そこで点群を引くと縁の壁の天端を拾う。
    const medianDiff = (b) => {
      const diffs = [];
      for (const surface of b.surfaces.filter((s) => s.role === "OuterFloorSurface")) {
        for (const polygon of surface.polygons) {
          const q = polygon.points.slice(0, -1);
          for (let i = 1; i + 1 < q.length; i += 1) {
            const c = [0, 1, 2].map((axis) => (q[0][axis] + q[i][axis] + q[i + 1][axis]) / 3);
            const h = lidar.surfaceAt(c[0], c[2], 0.75);
            if (h !== null) diffs.push(Math.abs(h - c[1]));
          }
        }
      }
      diffs.sort((a, b) => a - b);
      return diffs.length >= 5 ? diffs[Math.floor(diffs.length / 2)] : null;
    };
    const diffAfter = medianDiff(bridge); const diffBefore = medianDiff(raw.bridges[i]);
    // 動かした後の方が、動かす前より点群の路面に近い。
    if (diffAfter !== null && diffBefore !== null) assert.ok(diffAfter < diffBefore, `${bridge.id}: 点群との差 ${diffBefore.toFixed(2)} → ${diffAfter.toFixed(2)} m`);
    // 3号線の本線（route 700〜900 m）は 0.5 m 未満。床の多角形が長さ100 m を超える細い三角形の高架
    // （渋谷出口など）は、三角形の中心が道の上に来るとは限らないので、この値では見ない。
    // 0.5 m は測った値ではない：頂点ごとの差を半径 8 m の中央値で均すので、車や継ぎ目の升の分は残る。
    if (bridge.id.endsWith("b53f3012")) assert.ok(diffAfter < 0.5, `${bridge.id}: 点群との差 ${diffAfter.toFixed(2)} m`);
    // 同じ位置の頂点は同じ高さ（隣り合う四角が割れない）。
    const byPosition = new Map();
    for (const [x, y, z] of after) {
      const k = `${Math.round(x * 100)},${Math.round(z * 100)}`;
      if (byPosition.has(k)) assert.equal(byPosition.get(k), y, `${bridge.id}: ${k} で床面が割れる`);
      byPosition.set(k, y);
    }
  }
  // 首都高3号線（route 700〜900 m の brid_91a2c62e）は動かす物に入る。世田谷区の brid（床面＝天端）は入らない。
  assert.ok(lifted.bridges.find((b) => b.id.endsWith("b53f3012"))?.roadSurface);
  assert.ok(!lifted.bridges.find((b) => b.id.endsWith("1fd8275a"))?.roadSurface);
  assert.ok(moved >= 5);
});

test("ランドマークの外皮は外向きに閉じている（片面で描ける根拠）", async () => {
  const { buildModernLandmarkGeometry } = await import("../../../content/tamaden-1969/runtime/corridorFabric.ts");
  const index = await readJson("modern/landmarks/index.json");
  for (const spec of index.landmarks) {
    const pkg = await readJson(`modern/landmarks/${spec.path}`);
    const { geometry } = buildModernLandmarkGeometry(pkg);
    const position = geometry.getAttribute("position");
    // 符号つき体積。閉じた殻が外向きに揃っていれば正で、実体積に等しい。
    // 巻きがばらばらなら0の近くになる。
    let volume = 0;
    for (let i = 0; i < position.count; i += 3) {
      const ax = position.getX(i); const ay = position.getY(i); const az = position.getZ(i);
      const bx = position.getX(i + 1); const by = position.getY(i + 1); const bz = position.getZ(i + 1);
      const cx = position.getX(i + 2); const cy = position.getY(i + 2); const cz = position.getZ(i + 2);
      volume += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
    }
    // 123棟のうち小さいものは6.6 m3しかない。閾値を絶対値で置くと形の検査に
    // ならないので、外接直方体との比で見る（実測の最小は0.152＝渋谷駅の
    // 街区複合体で、これは複雑な形だから低い）。
    assert.ok(volume > 0, `${spec.id} の符号つき体積が ${volume.toFixed(1)} m3`);
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    let z0 = Infinity;
    let z1 = -Infinity;
    for (let i = 0; i < position.count; i += 1) {
      x0 = Math.min(x0, position.getX(i)); x1 = Math.max(x1, position.getX(i));
      y0 = Math.min(y0, position.getY(i)); y1 = Math.max(y1, position.getY(i));
      z0 = Math.min(z0, position.getZ(i)); z1 = Math.max(z1, position.getZ(i));
    }
    const bbox = (x1 - x0) * (y1 - y0) * (z1 - z0);
    assert.ok(volume / bbox > 0.1, `${spec.id} の体積/外接直方体が ${(volume / bbox).toFixed(3)}`);
  }
});

test("軌道がその中を通る建物は別の材質へ回り、電車が近づくと透ける", async () => {
  const index = await readJson("modern/buildings-index.json");
  const { routeReferenceFor } = await import("../../../content/tamaden-1969/runtime/worldPlacement.ts");
  const { routeX, routeZ } = await import("../../../content/tamaden-1969/runtime/tamadenRoute.ts");

  // 判定は出荷側で済ませてある。runtimeが毎回やり直すものではない。
  assert.equal(index.provenance.portal.basis, "derived");
  assert.equal(index.provenance.portal.clearanceHalfWidthM, 2.95); // 2026-11-01、軌道中心間隔2.8 mで3.15 mから
  // 2026-09-09、LOD2の宣言を面（軌道中心±40 m・高さ12 m・底面積150 m²）へ
  // 変えた。軌道が中を通る7棟のうち大きい3棟はLOD2側へ移り、小さい4棟は
  // LOD1に残る。両側で同じ判定（`lib/route-footprint.mjs`）から出る。
  const portalTotal = index.tiles.reduce((sum, tile) => sum + tile.portalCount, 0);
  // F03-5で延伸区間の軌道が中を通る現代の建物が2棟増えた。
  assert.equal(portalTotal, 9);

  const inRing = (x, z, ring) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, zi] = ring[i];
      const [xj, zj] = ring[j];
      if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
    }
    return inside;
  };

  for (const spec of index.tiles) {
    const tile = await readJson(`modern/${spec.path}`);
    assert.equal(tile.portal.length, spec.portalCount);
    // 印の付いた建物は、本当に軌道が中を通るか包絡へ入っていること。
    for (const b of tile.portal) {
      const [xCm, zCm] = tile.headers[b];
      const cx = xCm / 100;
      const cz = zCm / 100;
      const flat = tile.rings[b];
      const ring = [];
      for (let k = 0; k + 1 < flat.length; k += 2) ring.push([cx + flat[k] / 100, cz + flat[k + 1] / 100]);
      let minOffset = Infinity;
      let lo = Infinity;
      let hi = -Infinity;
      for (const [x, z] of ring) {
        const reference = routeReferenceFor(x, z);
        if (reference.offsetM < minOffset) minOffset = reference.offsetM;
        if (reference.distanceM < lo) lo = reference.distanceM;
        if (reference.distanceM > hi) hi = reference.distanceM;
      }
      let crosses = minOffset <= 2.95;
      for (let d = Math.max(0, lo - 5); !crosses && d <= hi + 5; d += 2) {
        if (inRing(routeX(d), routeZ(d), ring)) crosses = true;
      }
      assert.ok(crosses, `tile ${spec.id} の建物 ${b} に portal の印があるが軌道は通らない`);
    }
  }

  // LOD2側にportalの印があること。判定はLOD1と同じ1つの実装から出る。
  const landmarks = await readJson("modern/landmarks/index.json");
  const portalLandmarks = landmarks.landmarks.filter((entry) => entry.portal);
  assert.equal(portalLandmarks.length, 3);
  const extract = JSON.parse(await readFile(
    new URL("../../../content/tamaden-1969/reference/geospatial-derived/tamaden-corridor-bldg-2025-v1.json", import.meta.url),
    "utf8",
  ));
  for (const entry of portalLandmarks) {
    const building = extract.buildings.find((candidate) => candidate.id === entry.gmlId);
    assert.ok(building, `${entry.id} が抽出に無い`);
    const ring = building.rings[0];
    let minOffset = Infinity;
    let lo = Infinity;
    let hi = -Infinity;
    for (const [x, z] of ring) {
      const reference = routeReferenceFor(x, z);
      if (reference.offsetM < minOffset) minOffset = reference.offsetM;
      if (reference.distanceM < lo) lo = reference.distanceM;
      if (reference.distanceM > hi) hi = reference.distanceM;
    }
    let crosses = minOffset <= 2.95;
    for (let d = Math.max(0, lo - 5); !crosses && d <= hi + 5; d += 2) {
      if (inRing(routeX(d), routeZ(d), ring)) crosses = true;
    }
    assert.ok(crosses, `${entry.id} に portal の印があるが軌道は通らない`);
  }
  // 印の無い棟は透かさない。脇を通るたびに街が消えることになる。
  const interiorLandmarks = landmarks.landmarks.filter((entry) => entry.interior);
  assert.equal(interiorLandmarks.length, 2);
  for (const entry of interiorLandmarks) assert.ok(entry.routeInsideM > 0, entry.id);
  for (const entry of landmarks.landmarks) {
    if (entry.interior) assert.equal(entry.portal, true, `${entry.id} は中を通るのに portal でない`);
    if (entry.routeInsideM === 0) assert.equal(entry.interior, false, entry.id);
  }
});

test("レビューの OSM の参照線は、出荷済みの街路パッケージを読むだけで、初回転送に入らない", async () => {
  const budget = JSON.parse(await readFile(
    new URL("../../../content/tamaden-1969/data/performance/basic-performance-budget.json", import.meta.url),
    "utf8",
  ));
  for (const edition of Object.values(budget.transferBudget.editions)) {
    for (const name of Object.keys(edition.packageBaselinesGzipBytes)) {
      assert.ok(!name.includes("osm-reference"), `${name} が初回転送に入っている`);
    }
  }
  // 新しいデータは取らない。読むのは出荷済みの街路パッケージ（OSM由来）だけ。
  const { loadOsmReference, OSM_REFERENCE_CLASSES } = await import("../../../content/tamaden-1969/runtime/corridorFabric.ts");
  const requested = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    requested.push(String(url));
    return new Response(await readFile(new URL(`../../../public${String(url)}`, import.meta.url)), { status: 200 });
  };
  try {
    assert.ok(await loadOsmReference(), "参照線を組めない");
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.ok(requested.length > 0 && requested.every((url) => /\/modern\/streets-[\w-]+\.json$/.test(url)), requested.join(", "));

  // ODbLの表示。派生データベースを配っている以上、画面にも出す。
  const streets = await readJson("modern/streets-index.json");
  assert.equal(streets.licence.licenceId, "ODbL-1.0");
  assert.equal(streets.licence.attribution, "© OpenStreetMap contributors");

  // 色分けは道路の格。1色だと重ねる意味が薄い。
  assert.ok(OSM_REFERENCE_CLASSES.length >= 4, "参照線の色分けが足りない");
});

test("LOD2の全棟プロファイルが既定で、宣言27棟と切り替えられる", async () => {
  // 2026-10-04、「データのある現代版ビルはテクスチャがほしい」「デフォルトは全表示で」。
  const { modernLandmarkProfile, MODERN_LANDMARK_PROFILES } = await import("../../../content/tamaden-1969/runtime/corridorFabric.ts");
  assert.equal(MODERN_LANDMARK_PROFILES[0].id, "all");
  assert.equal(modernLandmarkProfile(), "all");

  const declared = await readJson("modern/landmarks/index.json");
  const all = await readJson("modern/landmarks/index-all.json");
  assert.equal(all.profile, "all");
  assert.equal(all.area.lateralHalfWidthM, 120);
  assert.equal(all.area.minHeightM, 0);
  const allIds = new Set(all.landmarks.map((entry) => entry.gmlId));
  for (const entry of declared.landmarks) assert.ok(allIds.has(entry.gmlId), `${entry.id} が全棟に無い`);

});

test("PC は渋谷駅の円まで LOD2 を読み、スマホとタブレットは帯の中だけを読む", async () => {
  // 2026-12-13。円の 542 棟を足すと渋谷で持つ写真が約4倍になる。PC では走るが、
  // iPhone・iPad ではメモリが足りない。
  const { readsStationDiscLod2 } = await import("../../../content/tamaden-1969/runtime/corridorFabric.ts");
  const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
  assert.equal(readsStationDiscLod2(mac, 0), true);
  assert.equal(readsStationDiscLod2("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36", 10), true);
  // iPadOS は Macintosh を名乗る。
  assert.equal(readsStationDiscLod2(mac, 5), false);
  assert.equal(readsStationDiscLod2("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15", 5), false);
  assert.equal(readsStationDiscLod2("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36", 5), false);

  // 駅の円まで読む索引は、全棟の索引に、帯の外・円の中の棟を足した物。
  const all = await readJson("modern/landmarks/index-all.json");
  const station = await readJson("modern/landmarks/index-station.json");
  assert.equal(station.profile, "station");
  const stationById = new Map(station.landmarks.map((entry) => [entry.id, entry]));
  for (const entry of all.landmarks) assert.ok(stationById.has(entry.id), `${entry.id} が駅の円までの索引に無い`);
  const allIds = new Set(all.landmarks.map((entry) => entry.id));
  const extras = station.landmarks.filter((entry) => !allIds.has(entry.id));
  assert.ok(extras.length > 0);
  for (const entry of extras) assert.ok(entry.lateralM > all.area.lateralHalfWidthM, `${entry.id} は帯の中（${entry.lateralM} m）なのに全棟に無い`);
});

// ---- LOD3路面（PLATEAU tran LOD3.0、2026-10-07） ----

const lod3Index = await readJson("modern/road-lod3/index.json");
const lod3Tiles = await Promise.all(lod3Index.tiles.map((spec) => readJson(`modern/road-lod3/${spec.path}`)));

test("LOD3路面は渋谷区の原本から来て、出典と加工内容を持つ", () => {
  assert.equal(lod3Index.source.masterId, "REF-GEO-PLATEAU-13113-2025");
  assert.match(lod3Index.source.archiveSha256, /^[0-9a-f]{64}$/);
  assert.equal(lod3Index.attribution, "3D都市モデル（Project PLATEAU）国土交通省 を加工して作成");
  assert.equal(lod3Index.representedYear, 2025);
  // 原データに無いものを足していないことを、加工の記述が言っている。
  assert.match(lod3Index.processing, /縁石は含まない/);
  assert.deepEqual(Object.keys(lod3Index.classes).sort(), ["carriageway", "footway", "island", "junction"]);
  assert.deepEqual(lod3Index.stats.unknownFunction, {});
});

test("LOD3路面のタイルは区分ごとの三角形を持ち、件数がindexと一致する", async () => {
  const { decodeRoadLod3Tile, ROAD_LOD3_CLASSES } = await import("../../../content/tamaden-1969/runtime/corridorFabric.ts");
  assert.ok(lod3Tiles.length >= 4);
  for (const [k, tile] of lod3Tiles.entries()) {
    const spec = lod3Index.tiles[k];
    const { positions, classes } = decodeRoadLod3Tile(tile);
    assert.equal(positions.length / 3, spec.vertexCount);
    let triangles = 0;
    for (const cls of ROAD_LOD3_CLASSES) {
      assert.equal(classes[cls].length % 3, 0);
      for (const id of classes[cls]) assert.ok(id < spec.vertexCount, `tile ${spec.id} ${cls}: 頂点の添字が範囲外`);
      triangles += classes[cls].length / 3;
    }
    assert.equal(triangles, spec.triangleCount);
    assert.ok(tile.coverRuns.length > 0 && tile.coverRuns.length % 3 === 0);
  }
});

// 原本には同じ三角形が重なって入っている。重なったままだと、歩道の縁の辺を2枚の面が使う事になり、縁石の立ち上がりが
// 作られず、下の地面が見える（2026-12-24、上通）。
test("LOD3路面に同じ三角形は重ならず、歩道・島の縁の辺にはどれも縁石か裾が立つ", async () => {
  const { buildRoadLod3Geometry, decodeRoadLod3Tile, ROAD_LOD3_CLASSES } = await import("../../../content/tamaden-1969/runtime/corridorFabric.ts");
  for (const [k, tile] of lod3Tiles.entries()) {
    const { positions, classes } = decodeRoadLod3Tile(tile);
    const seen = new Set();
    for (const cls of ROAD_LOD3_CLASSES) {
      for (let i = 0; i < classes[cls].length; i += 3) {
        const face = [...classes[cls].slice(i, i + 3)].sort((a, b) => a - b).join(",");
        assert.ok(!seen.has(face), `tile ${k} ${cls}: 三角形 ${face} が重なっている`);
        seen.add(face);
      }
    }
    // 歩道・島の三角形のうち、向こう側に歩道・島が無い辺。
    const raised = [...classes.footway, ...classes.island];
    const uses = new Map();
    for (let i = 0; i < raised.length; i += 3) {
      for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) {
        const key = [raised[i + a], raised[i + b]].sort((x, y) => x - y).join(",");
        uses.set(key, (uses.get(key) ?? 0) + 1);
      }
    }
    const spot = (x, z) => `${x.toFixed(2)},${z.toFixed(2)}`;
    const span = (p, q) => [p, q].sort().join("|");
    const standing = new Set();
    const kerb = buildRoadLod3Geometry(tile).kerb.getAttribute("position");
    for (let i = 0; i < kerb.count; i += 6) standing.add(span(spot(kerb.getX(i), kerb.getZ(i)), spot(kerb.getX(i + 1), kerb.getZ(i + 1))));
    for (const [key, count] of uses) {
      if (count !== 1) continue;
      const [a, b] = key.split(",").map(Number);
      assert.ok(standing.has(span(spot(positions[a * 3], positions[a * 3 + 2]), spot(positions[b * 3], positions[b * 3 + 2]))), `tile ${k}: 歩道・島の縁 ${key} に縁石が無い`);
    }
  }
});

test("LOD3路面に高架の床版と掘割は入らない（bridと地形の担当）", async () => {
  const { decodeRoadLod3Tile, makeHeightSampler } = await import("../../../content/tamaden-1969/runtime/corridorFabric.ts");
  const grid = (await readJson("corridor-runtime-v1.json")).heightGrid;
  const heightAt = makeHeightSampler(grid);
  const { elevatedAboveTerrainM, sunkenBelowTerrainM, trackSettle } = lod3Index.parameters;
  assert.ok(lod3Index.stats.elevatedDropped > 1000, "首都高の床版が除かれていない");
  for (const tile of lod3Tiles) {
    const { positions } = decodeRoadLod3Tile(tile);
    for (let k = 0; k < positions.length; k += 3) {
      const ground = heightAt(positions[k], positions[k + 2]);
      assert.notEqual(ground, null);
      // 軌道へ寄せた分（最大で寄せる閾値の2倍）と量子化を許す。
      const slack = trackSettle.coreM ? 0.85 : 0.01;
      assert.ok(positions[k + 1] - ground <= elevatedAboveTerrainM + slack, `tile ${tile.tile}: 高架の高さの頂点`);
      assert.ok(ground - positions[k + 1] <= sunkenBelowTerrainM + slack, `tile ${tile.tile}: 掘割の深さの頂点`);
    }
  }
});

test("LOD3路面は軌道のレールを埋めない", async () => {
  const { decodeRoadLod3Tile, ROAD_LOD3_CLASSES } = await import("../../../content/tamaden-1969/runtime/corridorFabric.ts");
  const { routeX, routeZ, elevationFor, trackCentreSpacing_m } = await import("../../../content/tamaden-1969/runtime/tamadenRoute.ts");
  // 三角形を5 mのバケットへ。
  const buckets = new Map();
  for (const tile of lod3Tiles) {
    const { positions, classes } = decodeRoadLod3Tile(tile);
    for (const cls of ROAD_LOD3_CLASSES) {
      const ids = classes[cls];
      for (let k = 0; k < ids.length; k += 3) {
        const tri = [ids[k], ids[k + 1], ids[k + 2]].map((id) => [positions[id * 3], positions[id * 3 + 1], positions[id * 3 + 2]]);
        const xs = tri.map((p) => p[0]); const zs = tri.map((p) => p[2]);
        for (let i = Math.floor(Math.min(...xs) / 5); i <= Math.floor(Math.max(...xs) / 5); i += 1) {
          for (let j = Math.floor(Math.min(...zs) / 5); j <= Math.floor(Math.max(...zs) / 5); j += 1) {
            const key = `${i},${j}`;
            if (!buckets.has(key)) buckets.set(key, []);
            buckets.get(key).push(tri);
          }
        }
      }
    }
  }
  const surfaceAt = (x, z) => {
    const out = [];
    for (const [a, b, c] of buckets.get(`${Math.floor(x / 5)},${Math.floor(z / 5)}`) ?? []) {
      const det = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
      if (Math.abs(det) < 1e-9) continue;
      const l1 = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / det;
      const l2 = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / det;
      const l3 = 1 - l1 - l2;
      if (l1 >= -1e-6 && l2 >= -1e-6 && l3 >= -1e-6) out.push(l1 * a[1] + l2 * b[1] + l3 * c[1]);
    }
    return out;
  };
  // 4本のレールの位置で、軌道と同じ高さ帯にある路面がレール面より下か。
  let checked = 0;
  for (let d = 0; d <= 1000; d += 2) {
    const x = routeX(d); const z = routeZ(d);
    const tx = routeX(d + 0.5) - x; const tz = routeZ(d + 0.5) - z;
    const length = Math.hypot(tx, tz);
    const rail = elevationFor(d);
    for (const offset of [-trackCentreSpacing_m / 2 - 0.686, -trackCentreSpacing_m / 2 + 0.686, trackCentreSpacing_m / 2 - 0.686, trackCentreSpacing_m / 2 + 0.686]) {
      const px = x - (tz / length) * offset; const pz = z + (tx / length) * offset;
      for (const y of surfaceAt(px, pz)) {
        // 軌道と路面が離れている所（専用軌道の築堤の下を道がくぐる）は寄せない。
        if (Math.abs(y - rail) > 0.8) continue;
        checked += 1;
        assert.ok(y <= rail + 0.01, `距離程 ${d} m 横 ${offset.toFixed(2)} m: 路面がレール面より ${(y - rail).toFixed(2)} m 高い`);
      }
    }
  }
  // 併用軌道の舗装の中には LOD3 の面を書き出さない（次のテスト）ので、ここで見るのはその前後の区間。
  assert.ok(checked > 50, `軌道の近くを検査できていない（${checked}点）`);
});

test("併用軌道の舗装の中に LOD3 の面（島・歩道・車道）が無く、舗装の縁のすぐ外はレール面のすぐ下にそろう", async () => {
  const { buildRoadLod3Geometry } = await import("../../../content/tamaden-1969/runtime/corridorFabric.ts");
  const { routeX, routeZ, elevationFor } = await import("../../../content/tamaden-1969/runtime/tamadenRoute.ts");
  const { pavingEdge } = lod3Index.parameters;
  const triangles = [];
  for (const tile of lod3Tiles) {
    // 縁石の高さを持ち上げたあとの、実際に描く面で見る。
    for (const [cls, geometry] of buildRoadLod3Geometry(tile).surfaces) {
      const p = geometry.getAttribute("position");
      for (let k = 0; k < geometry.index.count; k += 3) triangles.push({ cls, p: [0, 1, 2].map((i) => geometry.index.getX(k + i)).map((i) => [p.getX(i), p.getY(i), p.getZ(i)]) });
    }
  }
  const at = (x, z) => triangles.flatMap(({ cls, p: [a, b, c] }) => {
    if (x < Math.min(a[0], b[0], c[0]) || x > Math.max(a[0], b[0], c[0]) || z < Math.min(a[2], b[2], c[2]) || z > Math.max(a[2], b[2], c[2])) return [];
    const det = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
    if (Math.abs(det) < 1e-9) return [];
    const u = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / det;
    const v = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / det;
    return u >= 0 && v >= 0 && u + v <= 1 ? [{ cls, y: u * a[1] + v * b[1] + (1 - u - v) * c[1] }] : [];
  });
  const [from, to] = [pavingEdge.routeRangeM[0] + pavingEdge.easeM + 5, pavingEdge.routeRangeM[1] - pavingEdge.easeM - 5];
  let beside = 0;
  for (let d = from; d <= to; d += 3) {
    const [x, z] = [routeX(d), routeZ(d)];
    const [tx, tz] = [routeX(d + 0.5) - x, routeZ(d + 0.5) - z];
    const length = Math.hypot(tx, tz);
    const surfaces = (lateral) => at(x + (tz / length) * lateral, z - (tx / length) * lateral).filter(({ y }) => Math.abs(y - elevationFor(d)) < 1);
    for (const lateral of [-2.3, -1.4, 0, 1.4, 2.3]) assert.deepEqual(surfaces(lateral), [], `${d.toFixed(0)} m 横 ${lateral} m：線路の舗装の中に路面がある`);
    for (const side of [-1, 1]) {
      for (const { cls, y } of surfaces(side * (pavingEdge.edgeM + 0.2))) {
        if (cls === "island" || cls === "footway") continue;
        beside += 1;
        const below = elevationFor(d) - y;
        assert.ok(below > 0 && below < 0.06, `${d.toFixed(0)} m：舗装の縁の外の路面がレール面から ${below.toFixed(3)} m 下`);
      }
    }
  }
  assert.ok(beside > 200, `舗装の縁の外を検査できていない（${beside}点）`);
});

test("歩道と島は縁石の高さだけ上がり、車道との境に立ち上がりが付く", async () => {
  const { buildRoadLod3Geometry, decodeRoadLod3Tile, ROAD_LOD3_KERB_M } = await import("../../../content/tamaden-1969/runtime/corridorFabric.ts");
  const annotation = JSON.parse(await readFile(new URL("../../../content/tamaden-1969/reference/annotations/REF-WRD-MODERN-ROAD-LOD3-SURFACE.json", import.meta.url), "utf8"));
  assert.equal(ROAD_LOD3_KERB_M, annotation.kerb.heightM);
  assert.equal(annotation.kerb.basis, "declared");
  const tile = lod3Tiles[0];
  const decoded = decodeRoadLod3Tile(tile);
  const built = buildRoadLod3Geometry(tile);
  assert.ok(built.kerb, "縁石のジオメトリが無い");
  assert.ok(built.kerbEdgeCount > 100);
  // 歩道の1頂点目は、復号した位置から縁石の高さだけ上。
  const footway = built.surfaces.get("footway");
  const first = decoded.classes.footway[0];
  assert.ok(Math.abs(footway.getAttribute("position").getY(footway.index.getX(0)) - (decoded.positions[first * 3 + 1] + ROAD_LOD3_KERB_M)) < 1e-4);
  // 車道は持ち上げない。
  const carriageway = built.surfaces.get("carriageway");
  const firstCar = decoded.classes.carriageway[0];
  assert.ok(Math.abs(carriageway.getAttribute("position").getY(carriageway.index.getX(0)) - decoded.positions[firstCar * 3 + 1]) < 1e-4);
  // 面はすべて上を向く（片面描画で穴にならない）。
  for (const geometry of built.surfaces.values()) {
    const normal = geometry.getAttribute("normal");
    let down = 0;
    for (let v = 0; v < normal.count; v += 1) if (normal.getY(v) < 0) down += 1;
    assert.equal(down, 0, "下を向いた頂点法線がある");
  }
});

test("LOD3が覆う所ではOSMの帯を外し、外したタイルを戻せば帯も戻る", async () => {
  const THREE = await import("three");
  const { RoadLod3Coverage, dropCoveredTriangles } = await import("../../../content/tamaden-1969/runtime/corridorFabric.ts");
  const coverage = new RoadLod3Coverage(lod3Index.cover);
  const tile = lod3Tiles[2];
  // タイルが覆うセルの中心を1つ取る。
  const [row, col] = tile.coverRuns;
  const x = lod3Index.cover.originX + (col + 0.5) * lod3Index.cover.cellM;
  const z = lod3Index.cover.originZ + (row + 0.5) * lod3Index.cover.cellM;
  assert.equal(coverage.covers(x, z), false);
  coverage.add(tile.tile, tile.coverRuns);
  assert.equal(coverage.covers(x, z), true);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute([
    x, 0, z, x + 0.5, 0, z, x, 0, z + 0.5, // 覆われた所
    9999, 0, 9999, 10000, 0, 9999, 9999, 0, 10000, // 回廊の外
  ], 3));
  const kept = dropCoveredTriangles(geometry, (px, pz) => coverage.covers(px, pz));
  assert.equal(kept.dropped, 1);
  assert.equal(kept.geometry.getAttribute("position").count, 3);
  coverage.remove(tile.tile);
  assert.equal(coverage.covers(x, z), false);
  assert.equal(dropCoveredTriangles(geometry, (px, pz) => coverage.covers(px, pz)).geometry, geometry);
});

test("地形はLOD3路面の下へ下げるだけで、上げない。下げる量には上限がある", async () => {
  const { clampHeightGrid, decodeRoadLod3Tile, makeHeightSampler } = await import("../../../content/tamaden-1969/runtime/corridorFabric.ts");
  const grid = (await readJson("corridor-runtime-v1.json")).heightGrid;
  const clamped = clampHeightGrid(grid, lod3Index.terrainClamp.nodes);
  let lowered = 0;
  for (let k = 0; k < grid.heightsM.length; k += 1) {
    if (grid.heightsM[k] === null) { assert.equal(clamped.heightsM[k], null); continue; }
    assert.ok(clamped.heightsM[k] <= grid.heightsM[k]);
    assert.ok(grid.heightsM[k] - clamped.heightsM[k] <= lod3Index.terrainClamp.maxTerrainLowerM + 0.011);
    if (clamped.heightsM[k] < grid.heightsM[k]) lowered += 1;
  }
  assert.equal(lowered, lod3Index.terrainClamp.nodeCount);
  // 元の格子は変えない（街路と建物はそちらで高さを測る）。
  assert.notDeepEqual(clamped.heightsM, grid.heightsM);
  // 下げた地形は路面の頂点のほとんどより下にある。
  const heightAt = makeHeightSampler(clamped);
  let above = 0; let total = 0;
  for (const tile of lod3Tiles) {
    const { positions } = decodeRoadLod3Tile(tile);
    for (let k = 0; k < positions.length; k += 3) {
      const ground = heightAt(positions[k], positions[k + 2]);
      if (ground === null) continue;
      total += 1;
      if (ground > positions[k + 1]) above += 1;
    }
  }
  assert.ok(above / total < 0.01, `地形が路面より上の頂点 ${above}/${total}`);
});

test("LOD3路面は現代editionだけが宣言し、modern-fabricの中で読む", async () => {
  const { KNOWN_WORLD_BUILDERS } = await import("../../../content/tamaden-1969/runtime/worldLayers.ts");
  const scenarios = new URL("../../../content/tamaden-1969/data/scenarios/", import.meta.url);
  const modernScenario = JSON.parse(await readFile(new URL("tamaden-2025.json", scenarios), "utf8"));
  const historicalScenario = JSON.parse(await readFile(new URL("tamaden-1969.json", scenarios), "utf8"));
  assert.ok(KNOWN_WORLD_BUILDERS.includes("modern-road-lod3"));
  const layer = modernScenario.worldLayers.find((entry) => entry.builder === "modern-road-lod3");
  assert.equal(layer.package, "/tamaden-1969/modern/road-lod3/index.json");
  assert.equal(historicalScenario.worldLayers.some((entry) => entry.builder === "modern-road-lod3"), false);
  // modern-fabric の中で読み、地形を下げることは edition-layers.test.mjs が組んで確かめる。
});

test("LOD3路面の色は、車道が実測、歩道・島・縁石が宣言と記録されている", async () => {
  const annotation = JSON.parse(await readFile(new URL("../../../content/tamaden-1969/reference/annotations/REF-WRD-MODERN-ROAD-LOD3-SURFACE.json", import.meta.url), "utf8"));
  const tone = JSON.parse(await readFile(new URL("../../../content/tamaden-1969/reference/annotations/REF-WRD-MODERN-SURFACE-TONE.json", import.meta.url), "utf8"));
  assert.equal(annotation.surfaces.carriageway.basis, "measured");
  assert.deepEqual(annotation.surfaces.carriageway.rgb, tone.elevated.roles.OuterFloorSurface.rgb);
  for (const key of ["footway", "island", "kerb"]) assert.equal(annotation.surfaces[key].basis, "declared", key);
});

test("首都高の色は写真の貼られている所の実測で、外挿した桁にも車線が引かれる（2026-10-07）", async () => {
  const THREE = await import("three");
  const { MODERN_ELEVATED_ROLE_TONE, buildDeckMarkingGeometry, makeDeckHeightSampler, DERIVED_DECK_MARKING } = await import("../../../content/tamaden-1969/runtime/corridorFabric.ts");
  const tone = JSON.parse(await readFile(new URL("../../../content/tamaden-1969/reference/annotations/REF-WRD-MODERN-SURFACE-TONE.json", import.meta.url), "utf8"));
  const asMapped = tone.elevated.rolesAsMapped.roles;
  // 画像の全画素の平均（roles）はアトラスの余白を含んで暗い。描画は貼られた所の平均。
  for (const role of ["OuterFloorSurface", "WallSurface"]) {
    assert.deepEqual([...MODERN_ELEVATED_ROLE_TONE[role]], asMapped[role].rgb);
    assert.ok(asMapped[role].luminance > tone.elevated.roles[role].luminance + 0.05, `${role} の貼られた所の平均が全画素の平均より明るくない`);
    assert.ok(asMapped[role].texturedAreaM2 > 10000, `${role} の測った面積が小さい`);
  }
  assert.equal(DERIVED_DECK_MARKING.basis, "declared");
  // 外挿した桁は首都高3号線の構造物そのものの色（床版・側壁）に揃える。
  const { MODERN_DERIVED_DECK_TONE } = await import("../../../content/tamaden-1969/runtime/corridorFabric.ts");
  const route3 = Object.values(tone.elevated.rolesAsMapped.byStructure).find((structure) => structure.name === "首都高速3号渋谷線");
  assert.ok(route3, "首都高3号線の構造物ごとの実測が無い");
  for (const role of ["OuterFloorSurface", "WallSurface"]) assert.deepEqual([...MODERN_DERIVED_DECK_TONE[role]], route3.roles[role].rgb);
  // 写真の面積が小さい桁下面は全体の値へ戻る。
  assert.ok(route3.roles.OuterCeilingSurface.texturedAreaM2 < 1000);
  assert.deepEqual([...MODERN_DERIVED_DECK_TONE.OuterCeilingSurface], asMapped.OuterCeilingSurface.rgb);
  // 3号線の外挿片に、外側線2本と車線境界の破線が引ける。
  const whole = await readJson("modern/streets-osm-v1.json");
  const deck = whole.roads.find((road) => road.deckSource === "derived-from-osm-layer" && road.name === "首都高速3号渋谷線" && road.polyline.length > 5);
  const geometry = buildDeckMarkingGeometry(deck, makeDeckHeightSampler(deck.polyline, deck.deckProfileM));
  assert.ok(geometry instanceof THREE.BufferGeometry);
  const position = geometry.getAttribute("position");
  // 標示は床面のすぐ上（3 cm）。床は横に傾く（deckEdgeRiseM、点群で測った値）ので、中心線の高さからは
  // 縁の高さの差の分まで離れてよい。
  const sampler = makeDeckHeightSampler(deck.polyline, deck.deckProfileM);
  const maxRise = Math.max(0, ...(deck.deckEdgeRiseM ?? []).flat().map(Math.abs));
  for (let v = 0; v < position.count; v += 37) {
    const floor = sampler(position.getX(v), position.getZ(v));
    assert.ok(Math.abs(position.getY(v) - floor - 0.03) < 0.2 + maxRise);
  }
});

test("LOD2が立った棟をLOD1から抜くとき、index の配列を替えずに書き直し、戻せば元の三角形に戻る", async () => {
  // 配列を替えると、three は古い index の GPU バッファを destroy しない（corridorFabric.ts の compose）。
  const { buildModernBuildingGeometry, makeHeightSampler } = await import("../../../content/tamaden-1969/runtime/corridorFabric.ts");
  const corridor = await readJson("corridor-runtime-v1.json");
  const heightAt = makeHeightSampler(corridor.heightGrid);
  const index = await readJson("modern/buildings-index.json");
  const drawn = (geometry) => {
    const array = geometry.getIndex().array;
    const triangles = [];
    for (const group of geometry.groups) {
      for (let k = group.start; k < group.start + group.count; k += 3) triangles.push(`${group.materialIndex}:${array[k]},${array[k + 1]},${array[k + 2]}`);
    }
    return triangles;
  };
  let tested = 0;
  for (const spec of index.tiles) {
    const tile = await readJson(`modern/${spec.path}`);
    const built = buildModernBuildingGeometry(tile, heightAt);
    if (!built.landmarkIds.length) continue;
    const { geometry } = built;
    const attribute = geometry.getIndex();
    const full = drawn(geometry);
    assert.equal(geometry.drawRange.count, full.length * 3, `${spec.path}: 描く範囲`);

    built.setHiddenLandmarks(new Set(built.landmarkIds));
    assert.equal(geometry.getIndex(), attribute, `${spec.path}: index の配列が替わった`);
    const hidden = drawn(geometry);
    assert.ok(hidden.length < full.length, `${spec.path}: 抜いても減らない`);
    assert.equal(geometry.drawRange.count, hidden.length * 3, `${spec.path}: 抜いたあとの描く範囲`);
    const remaining = new Map();
    for (const t of full) remaining.set(t, (remaining.get(t) ?? 0) + 1);
    for (const t of hidden) {
      assert.ok((remaining.get(t) ?? 0) > 0, `${spec.path}: 元に無い三角形 ${t}`);
      remaining.set(t, remaining.get(t) - 1);
    }

    built.setHiddenLandmarks(new Set());
    assert.equal(geometry.getIndex(), attribute);
    assert.deepEqual(drawn(geometry), full, `${spec.path}: 戻しても元に戻らない`);
    tested += 1;
  }
  assert.ok(tested > 0, "LOD2の棟を持つタイルが無い");
});
