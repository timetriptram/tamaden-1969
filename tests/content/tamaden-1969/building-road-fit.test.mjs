// 出荷される建物が、出荷される道路・軌道の上に立っていないこと。
//
// この検査が無かったために、buildings-runtime-v1.json は fit-buildings-to-roads
// を一度も通さないまま出荷されていた（provenance.position が無く、
// REF-WRD-BUILDING-FIT-REPORT.json も存在しなかった）。街路レイヤは2026-09-03に
// 作り直され、建物は2026-08-27のままで、542棟が舗装の上に、うち98棟は半分以上を
// 車道へ埋めて立っていた。棟数の指紋では捉えられない種類の破綻である。
//
// 判定はここで独立に組み直してある。fit側の関数を呼べば「道具が自分の答えを
// 採点する」ことになり、実際その道具の帯判定には2026-09-04まで欠陥があった
// （spanの端で帯が終わらず、無限に伸びた道路として当たっていた）。
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { routeX, routeZ, ROUTE_LENGTH } from "../../../content/tamaden-1969/runtime/tamadenRoute.ts";

const repoRoot = new URL("../../../", import.meta.url);
const readJson = async (rel) => JSON.parse(await readFile(new URL(rel, repoRoot), "utf8"));

/** 帯（中心線a→b、半幅half、横offset）の中に点があるか。spanの端で終わる。 */
function inBand(x, z, ax, az, bx, bz, half, offset) {
  const dx = bx - ax;
  const dz = bz - az;
  const len = Math.hypot(dx, dz);
  if (len === 0) return false;
  const ux = dx / len;
  const uz = dz / len;
  const along = (x - ax) * ux + (z - az) * uz;
  if (along < 0 || along > len) return false;
  return Math.abs((x - ax) * -uz + (z - az) * ux - offset) <= half;
}

function pointInPolygon(x, z, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
    const [xi, zi] = poly[i];
    const [xj, zj] = poly[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * 建物の footprint を0.6m格子で刻んだ点。
 *
 * 基底はruntimeの `buildBuildingMeshes` と同じ：headingDegは奥行き軸の方位角で、
 * 奥行き (sin h, −cos h)、幅 (−cos h, −sin h)。2026-10-16まではここも
 * fit-buildings-to-roads.mjs も鏡像（−h）の基底で刻んでいたので、当てはめも
 * この検査も、画面に描かれる建物ではなくその鏡像を採点していた。
 */
function samplesOf(b) {
  const rad = (b.headingDeg * Math.PI) / 180;
  const dx = Math.sin(rad);
  const dz = -Math.cos(rad);
  const nx = Math.max(2, Math.ceil(b.w / 0.6));
  const nz = Math.max(2, Math.ceil(b.d / 0.6));
  const out = [];
  for (let i = 0; i < nx; i += 1) {
    for (let j = 0; j < nz; j += 1) {
      const lx = -b.w / 2 + (b.w * (i + 0.5)) / nx;
      const lz = -b.d / 2 + (b.d * (j + 0.5)) / nz;
      out.push([b.x + lx * dz + lz * dx, b.z - lx * dx + lz * dz]);
    }
  }
  return out;
}

async function loadWorld() {
  const [pkg, streets, envelope] = await Promise.all([
    readJson("public/tamaden-1969/buildings-runtime-v1.json"),
    readJson("public/tamaden-1969/corridor-streets-osm-v1.json"),
    readJson("content/tamaden-1969/reference/annotations/REF-INT-CLEARANCE-ENVELOPE-1969.json"),
  ]);
  const buildings = pkg.buildings.map(([x, z, headingHalf, w, d], index) => ({
    index,
    x: x / 100,
    z: z / 100,
    headingDeg: headingHalf / 2,
    w: w / 100,
    d: d / 100,
  }));
  // 25m格子で帯を引く。回廊全体で3,600本ほどなので、これで十分速い。
  const CELL = 25;
  const cells = new Map();
  const push = (cx, cz, band) => {
    const key = `${cx},${cz}`;
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(band);
  };
  const addBand = (ax, az, bx, bz, half, offset) => {
    const reach = half + Math.abs(offset);
    for (let cx = Math.floor((Math.min(ax, bx) - reach) / CELL); cx <= Math.floor((Math.max(ax, bx) + reach) / CELL); cx += 1) {
      for (let cz = Math.floor((Math.min(az, bz) - reach) / CELL); cz <= Math.floor((Math.max(az, bz) + reach) / CELL); cz += 1) {
        push(cx, cz, [ax, az, bx, bz, half, offset]);
      }
    }
  };
  for (const road of streets.roads) {
    const half = Math.max(1.2, road.widthM / 2);
    const offset = road.lateralOffsetM ?? 0;
    for (let i = 1; i < road.polyline.length; i += 1) {
      addBand(road.polyline[i - 1][0], road.polyline[i - 1][1], road.polyline[i][0], road.polyline[i][1], half, offset);
    }
  }
  const trackHalfM = envelope.envelope.halfWidthM;
  const STEP_M = 4;
  const trackBands = [];
  for (let distance = 0; distance + STEP_M <= ROUTE_LENGTH; distance += STEP_M) {
    const band = [routeX(distance), routeZ(distance), routeX(distance + STEP_M), routeZ(distance + STEP_M), trackHalfM, 0];
    trackBands.push(band);
    addBand(...band);
  }
  const junctions = (streets.junctions ?? []).filter((junction) => junction.polygon?.length >= 3);
  const jcells = new Map();
  for (const junction of junctions) {
    const px = junction.polygon.map((p) => p[0]);
    const pz = junction.polygon.map((p) => p[1]);
    for (let cx = Math.floor(Math.min(...px) / CELL); cx <= Math.floor(Math.max(...px) / CELL); cx += 1) {
      for (let cz = Math.floor(Math.min(...pz) / CELL); cz <= Math.floor(Math.max(...pz) / CELL); cz += 1) {
        const key = `${cx},${cz}`;
        if (!jcells.has(key)) jcells.set(key, []);
        jcells.get(key).push(junction);
      }
    }
  }
  const pavedAt = (x, z) => {
    const cx = Math.floor(x / CELL);
    const cz = Math.floor(z / CELL);
    const key = `${cx},${cz}`;
    for (const band of cells.get(key) ?? []) if (inBand(x, z, ...band)) return true;
    for (const junction of jcells.get(key) ?? []) if (pointInPolygon(x, z, junction.polygon)) return true;
    return false;
  };
  const coveredFraction = (b) => {
    const points = samplesOf(b);
    let hits = 0;
    for (const [x, z] of points) if (pavedAt(x, z)) hits += 1;
    return hits / points.length;
  };
  return { pkg, buildings, trackBands, coveredFraction };
}

test("出荷される1969年の建物は、出荷される道路の舗装の上に立っていない", async () => {
  const { buildings, coveredFraction } = await loadWorld();
  const offenders = [];
  for (const b of buildings) {
    const covered = coveredFraction(b);
    // 0ではなく5%を閾値にする。B6は建物を縁石まで切り戻すので、残った壁は
    // 縁石に接して立つのが正しい姿であり、0.6m刻みのsampleでは接した辺の
    // 一列がどちらに転ぶかは丸めの問題になる。5%を超えるのは「接している」
    // ではなく「入り込んでいる」。
    if (covered > 0.05) offenders.push({ index: b.index, covered: Number(covered.toFixed(2)) });
  }
  assert.deepEqual(
    offenders,
    [],
    `舗装の上に立っている建物が ${offenders.length} 棟ある。`
    + " content/tamaden-1969/scripts/fit-buildings-to-roads.mjs --write を街路レイヤの作り直しの後に走らせること。",
  );
});

test("出荷される1969年の建物は、軌道の建築限界を侵していない", async () => {
  const { buildings, trackBands } = await loadWorld();
  const inside = buildings.filter((b) => samplesOf(b).some(([x, z]) => trackBands.some((band) => inBand(x, z, ...band))));
  assert.deepEqual(
    inside.map((b) => b.index),
    [],
    "電車の通る空間（REF-INT-CLEARANCE-ENVELOPE-1969）に建物が立っている",
  );
});

test("建物パッケージは道路網へ当てはめた事実と、その代償を宣言している", async () => {
  const [pkg, report, extensionReport] = await Promise.all([
    readJson("public/tamaden-1969/buildings-runtime-v1.json"),
    readJson("content/tamaden-1969/reference/annotations/REF-WRD-BUILDING-FIT-REPORT.json"),
    readJson("content/tamaden-1969/reference/annotations/REF-WRD-BUILDING-FIT-REPORT-EXTENSION.json"),
  ]);
  // 当てはめを通さないまま出荷された、というのが元の破綻だった。
  assert.equal(pkg.provenance.position.basis, "aerial-trace-fitted-to-road-network");
  assert.equal(pkg.provenance.footprintClip.basis, "measured-then-clipped-to-the-road-network");
  // 渋谷—大橋の行のあとに、延伸区間の行が別の当てはめで続く。
  // 2026-10-16から、当てはめの後に「道路へ向きをそろえ、めり込みを削る」段がある。
  // そこで描かなくなった渋谷—大橋の行の数だけ、当てはめの記録より少ない。
  assert.equal(pkg.provenance.regularize.basis, "rule-squared-to-street-and-cleared-of-neighbours");
  assert.equal(pkg.provenance.regularize.after.overlappingPairs, 0);
  // 2026-10-28から、銀座線の高架・車庫の床の下の行も外している（layer Aが優先）。
  const underContextRail = pkg.provenance.underContextRail?.droppedCount ?? 0;
  // 2026-11-01から、写真で建物が無いと確かめた所の行も外している（REF-WRD-BUILDING-OVERRIDES の removals）。
  // 2026-11-28から、延伸区間の行（目黒川の水路の上）も外すことがある。その数は渋谷—大橋の行の数に入らない。
  const reviewedRemovals = (pkg.provenance.reviewedRemovals?.droppedCount ?? 0) - (pkg.provenance.reviewedRemovals?.droppedInExtensionCount ?? 0);
  // 写真に写っていて航空写真のtraceに無い建物（REF-WRD-PHOTO-MATCHED-BUILDINGS）は渋谷—大橋の行の末尾に足してある。
  const photoMatched = pkg.provenance.photoMatched?.addedCount ?? 0;
  // 1棟ずつ作った目印の建物と道玄坂の駐車場に、半分以上入る行も外している（どれも渋谷—大橋の行）。
  const underLandmarks = pkg.provenance.underLandmarks?.droppedCount ?? 0;
  // 道を引き直したとき（上通の先のクランクなど）に、新しい車道に入って残らなくなった行。
  const redrawn = pkg.provenance.roadRedrawnClip;
  const roadRedrawn = (redrawn?.droppedCount ?? 0) - (redrawn?.droppedInExtensionCount ?? 0);
  // 玉川通りの建物線に立つ奥行 4 m 未満の行（影の帯・空いた地面を屋根と取った物）も外している（merge-frontage-slivers.mjs）。
  const frontageSlivers = pkg.provenance.frontageSlivers?.droppedBeforeExtensionCount ?? 0;
  assert.equal(pkg.provenance.footprintClip.keptCount - pkg.provenance.regularize.droppedBeforeExtension - underContextRail - reviewedRemovals - underLandmarks - roadRedrawn - frontageSlivers + photoMatched, pkg.extension.fromIndex);
  assert.equal(pkg.extension.fromIndex + pkg.extension.count, pkg.buildings.length);
  assert.equal(pkg.extension.fit.report, "reference/annotations/REF-WRD-BUILDING-FIT-REPORT-EXTENSION.json");
  for (const r of [report, extensionReport]) {
    // 切り戻し・不描画は実測を引く決定なので、1棟ずつ原寸が残っていること。
    assert.equal(r.trimmed.length, r.trimmedCount);
    assert.equal(r.dropped.length, r.droppedCount);
    assert.ok(r.trimmed.every((row) => row.widthM > 0 && row.depthM > 0 && row.trimmedWidthM > 0));
    assert.equal(r.stillOverlapping, 0);
  }
});

test("建物の高さは、写真で測った棟はその高さ、ほかは類型ごとの較正済み階高から出ている", async () => {
  const [pkg, typology, calibration, photoMatched] = await Promise.all([
    readJson("public/tamaden-1969/buildings-runtime-v1.json"),
    readJson("content/tamaden-1969/reference/annotations/REF-WRD-BUILDING-TYPOLOGY.json"),
    readJson("content/tamaden-1969/reference/annotations/REF-WRD-STOREY-HEIGHT-CALIBRATION.json"),
    readJson("content/tamaden-1969/reference/annotations/REF-WRD-PHOTO-MATCHED-BUILDINGS.json"),
  ]);
  // 較正表と類型ファイルが食い違ったまま出荷されないこと。
  for (const row of calibration.derivation) {
    for (const id of row.typeIds) {
      const type = typology.types.find((t) => t.id === id);
      assert.ok(type, `${id} が類型ファイルに無い`);
      assert.equal(type.storeyHeightM, row.storeyHeightM, `${id} の階高が較正と違う`);
    }
  }
  // 出荷された高さが階高の整数倍であること（接道なしで階数が落ちた個体を含む）。
  const heights = new Map(typology.types.map((t) => [t.id, t.storeyHeightM]));
  // 写真で高さを測った棟（heightM）は、注記の高さのまま、注記の位置に出荷されていること。
  const measured = photoMatched.groups.flatMap((g) => g.buildings).filter((b) => b.heightM);
  const isMeasured = (row) => measured.some((b) => Math.hypot(row[0] / 100 - b.x, row[1] / 100 - b.z) < 0.02);
  for (const b of measured) {
    const row = pkg.buildings.find((r) => Math.hypot(r[0] / 100 - b.x, r[1] / 100 - b.z) < 0.02);
    assert.ok(row, `${b.id} が出荷パッケージに無い`);
    assert.equal(row[7] / 10, b.heightM, `${b.id} の高さが注記と違う`);
  }
  for (const row of pkg.buildings) {
    if (isMeasured(row)) continue;
    const [, , , , , , typeIndex, heightDm] = row;
    const id = pkg.types[typeIndex].id;
    const storeyHeightM = heights.get(id);
    const storeys = (heightDm / 10) / storeyHeightM;
    assert.ok(
      Math.abs(storeys - Math.round(storeys)) < 0.02 && Math.round(storeys) >= 1,
      `${id} の高さ ${heightDm / 10} m が階高 ${storeyHeightM} m の整数倍でない`,
    );
  }
  // 較正前の3.2m時代の高さが残っていないこと。木造2階は6.4mではなく5.8m。
  // 切妻の型（timber-2f）は、写真に合わせた平屋の棟（道玄坂上の木造の棟、2.9 m）にも使うので、
  // 高さが5.8 mだけであることではなく、3.2 m時代の値が無いことを確かめる（整数倍は上で確かめた）。写真で高さを測った棟は、ここでも除く。
  const timber2f = pkg.types.findIndex((t) => t.id === "timber-2f");
  const timberHeights = new Set(pkg.buildings.filter((r) => r[6] === timber2f && !isMeasured(r)).map((r) => r[7] / 10));
  assert.ok(timberHeights.has(5.8), "木造2階の 5.8 m が無い");
  assert.ok(![...timberHeights].some((h) => Math.abs(h / 3.2 - Math.round(h / 3.2)) < 0.01 && Math.abs(h / 2.9 - Math.round(h / 2.9)) > 0.02), `3.2 m時代の高さが残っている: ${[...timberHeights]}`);
});
