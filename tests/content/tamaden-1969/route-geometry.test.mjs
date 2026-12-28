import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  BASE_ROUTE_LENGTH,
  ROUTE_LENGTH,
  SHARED_TRACK_START,
  SPINE_LENGTH,
  STOPS,
  elevationFor,
  gradeFor,
  routeControlPointDistancesM,
  routeRuntimeSamples,
  routeX,
  routeZ,
} from "../../../content/tamaden-1969/runtime/tamadenRoute.ts";
import { plateauToRuntime } from "../../../content/tamaden-1969/runtime/geospatialTransform.ts";

const contentDirectory = new URL("../../../content/tamaden-1969/", import.meta.url);
const readJson = async (path) => JSON.parse(await readFile(new URL(path, contentDirectory), "utf8"));

test("runtime線形は渋谷—三軒茶屋・6停留場・416.0m軌道境界を一意にする", () => {
  // 2026-10-15: CP-006以降（大坂・目黒川・大橋）をPLATEAU
  // 道路区域の中央から引き直し、1,691.7m→1,692.5m。大橋は同じ場所で、そこへ至る
  // 距離が変わった（終端の場所は旧CP-010から3.48 m、道路の中央へ寄った）。
  // 2026-11-11: 曲線をエルミート曲線の近似から円曲線にした。道玄坂の出口（R 96.5 m）の
  // 長さが 67.95 m → 68.02 m になり、その先の距離程が 0.07 m 伸びた（1,692.51 → 1,692.58 m）。
  // 2026-12-24: 上通の先に拡幅のクランクを入れ、線が 2.6 m 短くなった（shift-uemichi-crank.mjs）。大坂上から
  // 先は、停留場も終端も場所はそのままで、距離程だけが 2.6 m 減った。
  // 同じ日に、道玄坂の直線からクランクまでを1968年の空撮に合わせて引き直し、0.5 m 長くなった。
  assert.equal(BASE_ROUTE_LENGTH, 1690.5);
  // 2026-10-16: 運転は三軒茶屋まで。ROUTE_LENGTH は三軒茶屋の停留場で、
  // 線はその先の駒沢方面の先端まで続く（SPINE_LENGTH）。
  assert.equal(ROUTE_LENGTH, STOPS.at(-1).distance);
  assert.ok(SPINE_LENGTH > ROUTE_LENGTH);
  // 2026-08-20: 渋谷スロートをREF-RTE-AERIAL-TRACK-TRACEから引き直した。
  // 併用軌道境界も停留場も「距離」ではなく「場所」なので、旧routeでの世界座標を
  // 測ってから新線形上で距離を引き直している（apply-route-proposal.mjs --phase=rechain）。
  // 364.38m→369.29m、上通654m→661.4m、大橋1,684.3m→1,691.7mはいずれも
  // 場所が動いたのではなく、そこへ至る距離が変わった結果である。
  // 2026-08-27（道の網の人手レビュー）: 369.29m -> 416.0m。作者の写真判定「道玄坂と
  // 合流するまで専用軌道」と、OSMの道玄坂車道へ軌道軸が入る位置の実測が一致した。
  // 旧境界では軌道軸はまだ道玄坂の縁石の25.4m外側にあり、369-416mが「併用軌道と
  // 宣言しながら走る街路が無い」区間になっていた。
  assert.equal(SHARED_TRACK_START, 416.0);
  // 大橋は鉄道歴史地図の目印へ移した（1,692.5 m → 1,558.9 m）。延伸区間の
  // 停留場は場所から投影した値。2026-10-28に大橋・玉電池尻・三宿を
  // 安全地帯の中心へ動かした：交差点の口に接する横断歩道から島を置き、その中心。
  // 2026-11-02 に島と横断歩道の間を1 m → 5 m（Sassy 0115）にし、島ごと4 m交差点から離した。
  // 2026-11-28 に大橋の島の西の端を、東向きの車庫線の分岐まで3.2 m縮め、中心が1.6 m東へ動いた。
  // 2026-12-23 に大橋の距離程を、2つの島のあいだの横断歩道の中心（1,578 m）にした。島は向きごとに
  // 前後にずれ、電車はその向きの島の中心に停まる（safetyZoneLayout.ts、Sassy 0114・0115・0123）。
  // 2026-12-23 に三軒茶屋の手前から線路を北西へ寄せ、距離程が3 m 延びた（停留場の場所は同じ）。
  // 2026-12-24 に上通を、2つの島のあいだ（576 m）へ動かした（REF-RTE-SAFETY-ZONE-1969 の islandEndsBasis）。
  // 大橋も同じ日に、停留場の全体を 20 m 西へ動かした（1966年の空中写真で横断歩道の中心 1,598.4 m、±2 m）。
  assert.deepEqual(STOPS.map(({ name, distance }) => [name, distance]), [
    ["渋谷", 0],
    ["上通", 576],
    ["大橋", 1595.9],
    ["玉電池尻", 2081],
    ["三宿", 2521.2],
    ["三軒茶屋", 3308.3],
  ]);
  assert.ok(Math.hypot(routeX(ROUTE_LENGTH) - routeX(0), routeZ(ROUTE_LENGTH) - routeZ(0)) > 3200);
});

// 上通の先は、拡幅した道の中へ線路が北西へ折れて入る（2026-12-24 作者。8ミリ・1969年の写真・1966年の空中写真）。
test("道玄坂上の出口から上通の先のクランクまでは、測った幅に入り、大坂上で前の線に接して戻る", async () => {
  const record = await readJson("reference/geospatial-derived/tamaden-uemichi-crank-alignment.json");
  const route = await readJson("data/routes/tamagawa-shibuya-ohashi-georeferenced.json");
  const along = (segments, d) => {
    const s = segments.findLast(({ fromM }) => fromM <= d) ?? segments[0];
    const t = Math.min(1, (d - s.fromM) / s.lengthM);
    if (s.type === "line") return [s.start[0] + (s.end[0] - s.start[0]) * t, s.start[1] + (s.end[1] - s.start[1]) * t];
    const a0 = Math.atan2(s.start[1] - s.center[1], s.start[0] - s.center[0]);
    const turn = Math.atan2(Math.sin(Math.atan2(s.end[1] - s.center[1], s.end[0] - s.center[0]) - a0), Math.cos(Math.atan2(s.end[1] - s.center[1], s.end[0] - s.center[0]) - a0));
    return [s.center[0] + s.radiusM * Math.cos(a0 + turn * t), s.center[1] + s.radiusM * Math.sin(a0 + turn * t)];
  };
  // 走る線が、記録した線そのもの。
  for (let d = record.segments[0].fromM; d <= record.routeRangeM.to; d += 5) {
    const [x, z] = along(record.segments, d);
    assert.ok(Math.hypot(routeX(d) - x, routeZ(d) - z) < 0.05, `${d} m`);
  }
  // 逆向きの円は、直線をはさむ。
  const { segments } = record;
  for (let i = 1; i < segments.length; i += 1) {
    if (segments[i].type === "arc" && segments[i - 1].type === "arc") assert.ok(segments[i].sweepDeg * segments[i - 1].sweepDeg > 0, `${segments[i].fromM} m`);
  }
  // 道玄坂上の出口の円は、始まりと半径を変えない（2026-10-29 作者）。曲がる角は、その先の直線の向きから決まる（±0.15°）。
  const [exit, street, first, between, second] = segments;
  assert.equal(exit.radiusM, 96.5);
  assert.ok(Math.abs(exit.fromM - 400.79) < 0.05, `${exit.fromM}`);
  assert.ok(Math.abs(Math.abs(exit.sweepDeg) - 41.88) <= 0.15, `${exit.sweepDeg}`);
  assert.ok(street.type === "line" && between.type === "line");
  // 測りの幅（1968年の空撮のレール、1963年と1966年の空中写真、1969年の写真）：始まり 618〜630 m、終わり 680〜700 m、
  // 半径は1つ目 65〜90 m（90 m 以上は合わない）・2つ目 80〜100 m（100 m 以上は合わない）、あいだの直線は 0〜約10 m。
  assert.ok(first.sweepDeg > 0 && second.sweepDeg < 0, "右へ折れてから左へ戻る");
  assert.ok(first.fromM >= 618 && first.fromM <= 630, `${first.fromM}`);
  assert.ok(second.fromM + second.lengthM >= 680 && second.fromM + second.lengthM <= 700);
  assert.ok(first.radiusM >= 65 && first.radiusM < 90, `1つ目の半径 ${first.radiusM} m`);
  assert.ok(second.radiusM >= 80 && second.radiusM < 100, `2つ目の半径 ${second.radiusM} m`);
  assert.ok(between.lengthM > 0 && between.lengthM <= 10.5, `${between.lengthM}`);
  // 740 m の横は、クランクを入れる前の線から北西へ 13 ± 2 m。
  const [x, z] = along(record.beforeSegments, 740);
  let north = Infinity;
  for (let d = 700; d < 780; d += 0.5) north = Math.min(north, Math.hypot(routeX(d) - x, routeZ(d) - z));
  assert.ok(north >= 11 && north <= 15, `${north} m`);
  // 終わりは前の線の CP-R001 で、そこから先は動かない。長さの差は記録のとおり。
  const last = segments.at(-1);
  const old = record.beforeSegments.at(-1);
  assert.ok(Math.hypot(last.end[0] - old.end[0], last.end[1] - old.end[1]) < 1e-3);
  assert.ok(Math.abs(last.fromM + last.lengthM - old.fromM - old.lengthM - record.lengthChangeM) < 1e-3);
  assert.ok(route.geometry.controlPoints.some(({ id }) => id === "CP-R001"));
});


test("曲線区間に鉄道として実在しない逆曲率(negative R)がない", () => {
  // 3-point circumradius curvature along the 2m runtime sample grid (the
  // nodes of `SAMPLE_INTERVAL_M` in tamadenRoute.ts: routeX/routeZ are linear
  // between them, so these are the vertices the train actually runs on). A real
  // track never reverses curvature sign without a straight tangent length in
  // between; any sign flip at a tight radius is either a modelling defect or
  // a missing straight. Flips are only tolerated where both sides already
  // have effectively no curvature (radius > 1,000 m is indistinguishable
  // from dead straight at this scale and shows up as sign noise around zero).
  //
  // The grid is also read at three intermediate phases: a flip near the
  // 1,000 m threshold can fall between the nodes at one phase and show at another.
  //
  // 窓は前後 4 m（2点ずつ）。逆向きの曲線のあいだの直線は、短い所で 10 m（上通の先のクランク。測りの幅は 0〜10 m）
  // なので、窓がそれより広いと、直線があっても両側の曲線をまたいで読む。直線の上の点が1つでもあれば、向きは数え直す。
  const step = 2;
  const window = 2;
  const STRAIGHT_RADIUS_M = 10_000;
  const sampleGrid = (phase) => {
    const distances = [];
    for (let d = phase; d <= ROUTE_LENGTH; d += step) distances.push(d);
    return { distances, samples: distances.map((d) => ({ x: routeX(d), z: routeZ(d) })) };
  };
  const radiusAt = (samples, index) => {
    if (index - window < 0 || index + window >= samples.length) return null;
    const a = samples[index - window];
    const b = samples[index];
    const c = samples[index + window];
    const d = 2 * (a.x * (b.z - c.z) + b.x * (c.z - a.z) + c.x * (a.z - b.z));
    if (Math.abs(d) < 1e-9) return Infinity;
    const ux = ((a.x ** 2 + a.z ** 2) * (b.z - c.z) + (b.x ** 2 + b.z ** 2) * (c.z - a.z) + (c.x ** 2 + c.z ** 2) * (a.z - b.z)) / d;
    const uz = ((a.x ** 2 + a.z ** 2) * (c.x - b.x) + (b.x ** 2 + b.z ** 2) * (a.x - c.x) + (c.x ** 2 + c.z ** 2) * (b.x - a.x)) / d;
    const radius = Math.hypot(a.x - ux, a.z - uz);
    const cross = (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
    return cross >= 0 ? radius : -radius;
  };
  const badFlips = [];
  for (const phase of [0, 0.5, 1, 1.5]) {
    const { distances, samples } = sampleGrid(phase);
    let previousSign;
    let previousRadius;
    for (let index = 0; index < samples.length; index += 1) {
      const radius = radiusAt(samples, index);
      if (radius === null) continue;
      if (Math.abs(radius) >= STRAIGHT_RADIUS_M) {
        previousSign = undefined;
        continue;
      }
      const sign = radius > 0 ? 1 : -1;
      if (previousSign !== undefined && sign !== previousSign && (Math.abs(radius) < 1000 || Math.abs(previousRadius) < 1000)) {
        badFlips.push({ distanceM: distances[index], fromRadiusM: previousRadius, toRadiusM: radius });
      }
      previousSign = sign;
      previousRadius = radius;
    }
  }
  assert.deepEqual(badFlips, [], `negative-R reversal(s): ${JSON.stringify(badFlips)}`);
  const { samples } = sampleGrid(0);
  const finiteRadii = [];
  for (let index = 0; index < samples.length; index += 1) {
    const radius = radiusAt(samples, index);
    if (radius !== null && Number.isFinite(radius)) finiteRadii.push(Math.abs(radius));
  }
  assert.ok(Math.min(...finiteRadii) > 15, `minimum curve radius ${Math.min(...finiteRadii).toFixed(1)}m`);
});

test("円曲線の区間は半径が一定で、前後の直線と向きがつながる", async () => {
  // principles の「線路と道の形」：平面は直線と円曲線の並びで持ち、曲率は直線で0、円曲線で一定。
  // 2026-11-11 までは円曲線を区間ごとのエルミート曲線で近似していて、道玄坂の出口では半径が
  // 86 m（両端）〜103 m（中ほど）と変わっていた。
  const documents = [
    await readJson("data/routes/tamagawa-shibuya-ohashi-georeferenced.json"),
    await readJson("data/routes/tamagawa-ohashi-sangenjaya-georeferenced.json"),
  ];
  const headingDeg = (fromM, toM) => Math.atan2(routeZ(toM) - routeZ(fromM), routeX(toM) - routeX(fromM)) * 180 / Math.PI;
  const foldDeg = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
  let arcs = 0;
  for (const document of documents) {
    const segments = document.geometry.horizontalSegments;
    segments.forEach((segment, index) => {
      if (segment.interpolation !== "arc") return;
      arcs += 1;
      const startM = routeControlPointDistancesM[segment.startControlPointId];
      const endM = routeControlPointDistancesM[segment.endControlPointId];
      // 半径：両端の制御点を通る半径 radiusM の円の中心から、弧の上の点までの距離が radiusM。
      // runtime は 2 m ごとの折れ線なので、弦の矢高（4 / 8R）までは内側に入る。
      const [p1, p2] = [segment.startControlPointId, segment.endControlPointId]
        .map((id) => plateauToRuntime(document.geometry.controlPoints.find((point) => point.id === id)));
      const chordM = Math.hypot(p2.x - p1.x, p2.z - p1.z);
      const side = ((segment.endTangentDeg - segment.startTangentDeg + 540) % 360) - 180 >= 0 ? 1 : -1;
      const toCentreM = Math.sqrt(segment.radiusM ** 2 - (chordM / 2) ** 2);
      const centre = {
        x: (p1.x + p2.x) / 2 - side * (p2.z - p1.z) / chordM * toCentreM,
        z: (p1.z + p2.z) / 2 + side * (p2.x - p1.x) / chordM * toCentreM,
      };
      for (let distanceM = startM; distanceM <= endM; distanceM += 1) {
        const offM = Math.hypot(routeX(distanceM) - centre.x, routeZ(distanceM) - centre.z) - segment.radiusM;
        assert.ok(offM < 0.002 && offM > -(4 / (8 * segment.radiusM) + 0.002), `${segment.id} ${distanceM.toFixed(0)} m で円から ${offM.toFixed(4)} m`);
      }
      // 向き：弧の長さと半径から、曲がる角が data の両端の向きの差と合う。
      const sweepDeg = (endM - startM) / segment.radiusM * 180 / Math.PI;
      assert.ok(Math.abs(sweepDeg - foldDeg(segment.endTangentDeg, segment.startTangentDeg)) < 0.03, `${segment.id} 曲がる角 ${sweepDeg.toFixed(3)}°`);
      // 前後が直線なら、その直線の向きが弧の端の向きと合う（制御点の座標は 1e-7°、約1 cm の丸め。
      // 20 m の弦で 0.03° まで）。
      const before = segments[index - 1];
      const after = segments[index + 1];
      if (before?.interpolation === "linear") {
        const fromM = routeControlPointDistancesM[before.startControlPointId];
        assert.ok(foldDeg(headingDeg(fromM, startM), segment.startTangentDeg) < 0.03, `${segment.id} 始まりの折れ`);
      }
      if (after?.interpolation === "linear") {
        const toM = routeControlPointDistancesM[after.endControlPointId];
        assert.ok(foldDeg(headingDeg(endM, toM), segment.endTangentDeg) < 0.03, `${segment.id} 終わりの折れ`);
      }
    });
  }
  assert.ok(arcs > 0);
});

test("玉電ビルを出た直後は直線で、そこから曲線へ接線連続に接続する。Catmull-Romは使用しない", async () => {
  const route = await readJson("data/routes/tamagawa-shibuya-ohashi-georeferenced.json");
  assert.equal(route.geometry.interpolation, "segmented");
  assert.ok(
    route.geometry.horizontalSegments.every(({ interpolation }) => interpolation !== "catmull-rom"),
    "2026-08-13の全区間OpenCVエッジtrace再構築でCatmull-Romを廃止した。線形要素は直線(linear)と円曲線(arc)で表現する",
  );
  // この区間はかつて「CP-000からCP-001まで364.38mが一本の直線」と固定されていた。
  // 2026-08-20の航空写真traceでそれが誤りと判明した: ホーム出口の接線は161.620°では
  // なく171.256°で、最初の150mで7.85°+4.40°の右カーブを消化している。直線なのは
  // 最初のCP-T000-CP-T001間だけである。
  const straightEndM = routeControlPointDistancesM["CP-T001"];
  assert.ok(straightEndM > 50 && straightEndM < 70, `straightEndM ${straightEndM}`);
  const start = { x: routeX(0), z: routeZ(0) };
  const end = { x: routeX(straightEndM), z: routeZ(straightEndM) };
  const dx = end.x - start.x;
  const dz = end.z - start.z;
  const length = Math.hypot(dx, dz);
  const deviations = Array.from({ length: Math.floor(straightEndM) + 1 }, (_, distance) => {
    const x = routeX(distance);
    const z = routeZ(distance);
    return Math.abs(dx * (start.z - z) - (start.x - x) * dz) / length;
  });
  assert.ok(Math.max(...deviations) < 0.01, `straight deviation ${Math.max(...deviations)}m`);

  const tangent = (fromM, toM) => [routeX(toM) - routeX(fromM), routeZ(toM) - routeZ(fromM)];
  const before = tangent(straightEndM - 2, straightEndM);
  const after = tangent(straightEndM, straightEndM + 2);
  const cosine = (before[0] * after[0] + before[1] * after[1])
    / (Math.hypot(...before) * Math.hypot(...after));
  const angleDeg = Math.acos(Math.max(-1, Math.min(1, cosine))) * 180 / Math.PI;
  assert.ok(angleDeg < 1, `terminal transition tangent discontinuity ${angleDeg}deg`);
});

test("2m runtime sampleは単調距離・有限座標・連続間隔を保つ", () => {
  assert.ok(routeRuntimeSamples.length >= 800);
  for (let index = 0; index < routeRuntimeSamples.length; index += 1) {
    const sample = routeRuntimeSamples[index];
    assert.ok([sample.distanceM, sample.x, sample.y, sample.z].every(Number.isFinite));
    if (index === 0) continue;
    const previous = routeRuntimeSamples[index - 1];
    assert.ok(sample.distanceM > previous.distanceM);
    assert.ok(sample.distanceM - previous.distanceM <= 2.01);
  }
});

test("縦断の勾配は軌道建設規程の上限の中にある", () => {
  // 軌道建設規程 第16条：本線路の勾配は40‰ まで、特殊な所は67‰ まで。
  // 渋谷の専用軌道と道玄坂の上は約45‰（勾配標と写真、DEM）で、特殊な所に当たる。
  const grades = Array.from({ length: Math.ceil(ROUTE_LENGTH) + 1 }, (_, distance) => gradeFor(distance));
  assert.ok(Math.max(...grades.map(Math.abs)) <= 6.7, `max |grade| ${Math.max(...grades.map(Math.abs)).toFixed(2)}%`);
  // 渋谷は玉電ビルの2階から出る。1階の床を周りの地面（DEM、15.77 m）に置き、
  // 2階の床（floorHeightM 3.91 m）をレール面とする。DEMは今の地面なので、ここは
  // geometry.authoredVerticalSpans（記録から引いた勾配）で置き換えている。
  assert.ok(Math.abs(elevationFor(0) - 19.68) < 0.2);
  // 大橋（旧終端）は目黒川の谷、三軒茶屋は台地の上。1965〜68年の地形図の標高点
  // （大橋の脇16 m 台）と合う。
  assert.ok(Math.abs(elevationFor(BASE_ROUTE_LENGTH) - 16) < 0.3);
  assert.ok(elevationFor(ROUTE_LENGTH) > 31 && elevationFor(ROUTE_LENGTH) < 35);
});

test("縦断は、宣言した区間の外では PLATEAU の DEM に沿う", async () => {
  // DEM は道が地面の上にある所では今の路面をよく表す（30 m の直線からのずれ rms 0.04 m）。
  // 縦断はそこに一定の勾配と縦曲線を許容差0.35 m で当てはめてある
  // （scripts/fit-vertical-profile.mjs）。DEM が1969年のレール面でない区間は、route の
  // 文書が理由付きで宣言する：渋谷（authoredVerticalSpans）と、大坂の道の橋
  // （verticalExclusions。DEM は橋の下の道を拾う）。
  const { buildTerrainIndex, heightAtLenient } = await import("../../../content/tamaden-1969/runtime/terrainMesh.ts");
  let triangles = [];
  for (const name of ["tamaden-corridor-dem-v1.json", "tamaden-ohashi-sangenjaya-dem-v1.json"]) {
    const dem = JSON.parse(await readFile(new URL(`../../../content/tamaden-1969/reference/geospatial-derived/${name}`, import.meta.url), "utf8"));
    triangles = triangles.concat(dem.triangles);
  }
  const index = buildTerrainIndex({ triangles });
  const route = JSON.parse(await readFile(new URL("../../../content/tamaden-1969/data/routes/tamagawa-shibuya-ohashi-georeferenced.json", import.meta.url), "utf8"));
  const declared = [
    ...(route.geometry.authoredVerticalSpans ?? []).map((span) => [span.pviM[0][0], span.pviM.at(-1)[0]]),
    ...(route.geometry.verticalExclusions ?? []).map((span) => [span.fromM, span.toM]),
  ];
  const residuals = [];
  for (let distance = 0; distance <= ROUTE_LENGTH; distance += 5) {
    if (declared.some(([from, to]) => distance >= from && distance <= to)) continue;
    const real = heightAtLenient(index, routeX(distance), routeZ(distance));
    if (real === null) continue;
    residuals.push(elevationFor(distance) - real);
  }
  assert.ok(residuals.length > 500, `too few DEM-covered samples (${residuals.length})`);
  const rms = Math.sqrt(residuals.reduce((sum, r) => sum + r * r, 0) / residuals.length);
  const maxAbs = Math.max(...residuals.map(Math.abs));
  assert.ok(rms < 0.2, `rms residual vs DEM ${rms.toFixed(3)} m`);
  assert.ok(maxAbs < 0.5, `max residual vs DEM ${maxAbs.toFixed(3)} m`);
});

test("REC-2 source registryは全route source IDと不確実度を追跡する", async () => {
  const [route, registry] = await Promise.all([
    readJson("data/routes/tamagawa-shibuya-ohashi-georeferenced.json"),
    readJson("reference/annotations/REF-RTE-SHIBUYA-OHASHI-SOURCE-REGISTRY.json"),
  ]);
  const registered = new Set(registry.sources.map((source) => source.id));
  const referenced = new Set([
    ...route.geometry.controlPoints.flatMap((point) => point.sourceIds),
    ...route.alignmentSegments.flatMap((segment) => segment.sourceIds),
  ]);
  assert.equal(registry.status, "adopted-provisional-rec2-source-registry");
  assert.equal(registry.adoption.runtimeAdopted, true);
  assert.ok([...referenced].every((id) => registered.has(id)), [...referenced].filter((id) => !registered.has(id)).join(", "));
  assert.ok(route.geometry.controlPoints.every((point) => point.horizontalUncertaintyM >= 6));
  assert.ok(route.geometry.controlPoints.every((point) => point.verticalUncertaintyM >= 1.5));
});
