// Apply the alignment proposal produced by propose-route-from-trace.mjs to the
// route Master.
//
//   node content/tamaden-1969/scripts/apply-route-proposal.mjs --phase=measure
//   node content/tamaden-1969/scripts/apply-route-proposal.mjs --phase=apply
//   node content/tamaden-1969/scripts/apply-route-proposal.mjs --phase=rechain
//
// --proposal=<path under content/tamaden-1969> picks the proposal; the default
// is the 2026-08-20 Shibuya throat one. A proposal whose routePatch has
// `replacesFromControlPointId` replaces the route's TAIL from that control
// point on instead of its head.
//
// Three phases because tamadenRoute.ts builds its sample table once at import:
// the old chainages have to be read before the file changes, and the new ones
// after, which cannot happen in one process.
//
// The reason chainage needs this care at all: stops, the 専用軌道/併用軌道
// boundary and the route length are all stored as distances along the route,
// but what they actually denote are PLACES. Changing the alignment changes the
// distance to a place without moving the place. Carrying the old numbers over
// would slide 上通 and 大橋 along the line; carrying the old WORLD POSITIONS
// over and re-deriving the distances keeps them where they are.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import { routeX, routeZ, BASE_ROUTE_LENGTH as ROUTE_LENGTH } from "../runtime/tamadenRoute.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONTENT_ROOT = resolve(__dirname, "..");
const ROUTE_PATH = resolve(CONTENT_ROOT, "data/routes/tamagawa-shibuya-ohashi-georeferenced.json");
const proposalArg = process.argv.find((a) => a.startsWith("--proposal="));
const PROPOSAL_PATH = resolve(CONTENT_ROOT, proposalArg ? proposalArg.split("=")[1] : "reference/geospatial-derived/tamaden-throat-alignment-proposal.json");
const ANCHORS_PATH = resolve(CONTENT_ROOT, "reference/geospatial-derived/route-rechain-anchors.json");

// World files hold chainages too, and they denote places for exactly the same
// reason the route's own do. `legacyAnchor.*` is deliberately excluded: those
// are the audit record of the pre-migration values and are supposed to stay
// frozen at what they were.
const WORLD_FILES = ["data/world/uemichi-world-pilot-rec3.json", "data/world/uemichi-ohashi-world-rec3.json"];
const worldDistanceFields = (doc) => {
  const out = [];
  const push = (owner, key) => { if (typeof owner?.[key] === "number") out.push({ owner, key }); };
  push(doc.routeRangeM, "start");
  push(doc.routeRangeM, "end");
  for (const r of doc.supplementalRanges ?? []) { push(r, "startM"); push(r, "endM"); }
  for (const z of doc.zones ?? []) { push(z, "startM"); push(z, "endM"); push(z, "anchorM"); }
  for (const v of doc.traffic?.vehicles ?? []) push(v, "distanceM");
  for (const v of doc.supplementalTraffic?.vehicles ?? []) push(v, "distanceM");
  return out;
};

const phase = (process.argv.find((a) => a.startsWith("--phase=")) ?? "--phase=measure").split("=")[1];
const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));
const writeJson = (p, v) => writeFileSync(p, `${JSON.stringify(v, null, 2)}\n`, "utf8");

const at = (d) => {
  const c = Math.max(0, Math.min(ROUTE_LENGTH, d));
  return { x: routeX(c), z: routeZ(c) };
};
function chainageOf(x, z) {
  // Walk the route as 1 m chords plus whatever fraction of a metre is left at
  // the end. Stepping only to the last whole metre left the final 0.7 m
  // unsampled, so a point at the true end projected onto the previous chord
  // and reported a 0.71 m offset that was an artefact of this loop rather
  // than a change in the geometry.
  const stations = [0];
  for (let d = 1; d < ROUTE_LENGTH; d += 1) stations.push(d);
  stations.push(ROUTE_LENGTH);
  let best = Infinity;
  let bestAt = 0;
  for (let i = 1; i < stations.length; i += 1) {
    const d0 = stations[i - 1];
    const d1 = stations[i];
    const p0 = { x: routeX(d0), z: routeZ(d0) };
    const p1 = { x: routeX(d1), z: routeZ(d1) };
    const ax = p1.x - p0.x;
    const az = p1.z - p0.z;
    const L = ax * ax + az * az || 1;
    const u = Math.max(0, Math.min(1, ((x - p0.x) * ax + (z - p0.z) * az) / L));
    const dist = Math.hypot(x - (p0.x + ax * u), z - (p0.z + az * u));
    if (dist < best) { best = dist; bestAt = d0 + u * (d1 - d0); }
  }
  return { distanceM: bestAt, offsetM: best };
}

// ---------------------------------------------------------------------------
if (phase === "measure") {
  const route = readJson(ROUTE_PATH);
  const anchors = {
    note: "反映前のrouteで測った、距離ではなく場所としての基準点。反映後にここから距離を引き直す。",
    measuredAt: new Date().toISOString(),
    routeLengthM: ROUTE_LENGTH,
    sharedTrackStart: { oldDistanceM: route.sharedTrackStartM, world: at(route.sharedTrackStartM) },
    routeEnd: { oldDistanceM: ROUTE_LENGTH, world: at(ROUTE_LENGTH) },
    stops: route.stops.map((s) => ({ id: s.id, oldDistanceM: s.distanceM, world: at(s.distanceM) })),
    alignmentSegments: route.alignmentSegments.map((s) => ({
      id: s.id, oldStartM: s.startM, oldEndM: s.endM,
      startWorld: at(s.startM), endWorld: at(s.endM),
    })),
  };
  anchors.world = WORLD_FILES.map((file) => {
    const doc = readJson(resolve(CONTENT_ROOT, file));
    return { file, values: worldDistanceFields(doc).map(({ owner, key }) => ({ key, oldDistanceM: owner[key], world: at(owner[key]) })) };
  });
  writeJson(ANCHORS_PATH, anchors);
  console.log(`測定した基準点を ${ANCHORS_PATH} に保存`);
  for (const w of anchors.world) console.log(`  ${w.file}: 距離値 ${w.values.length} 個`);
  for (const s of anchors.stops) console.log(`  停留場 ${s.id}: ${s.oldDistanceM} m -> (${s.world.x.toFixed(2)}, ${s.world.z.toFixed(2)})`);
  console.log(`  併用軌道の始まり: ${anchors.sharedTrackStart.oldDistanceM} m -> (${anchors.sharedTrackStart.world.x.toFixed(2)}, ${anchors.sharedTrackStart.world.z.toFixed(2)})`);
}

// ---------------------------------------------------------------------------
if (phase === "apply") {
  const route = readJson(ROUTE_PATH);
  const proposal = readJson(PROPOSAL_PATH);
  const patch = proposal.routePatch;
  const profile = route.geometry.verticalProfile;

  // Provisional elevations, so the file stays schema-valid between here and
  // the DEM re-run. Each new control point takes the elevation the current
  // profile holds at the OLD chainage of the same place - the vertical profile
  // is rebuilt from the DEM straight afterwards, which is what actually
  // settles these.
  const elevationAtOld = (d) => {
    const { distancesM, elevationsM } = profile;
    if (d <= distancesM[0]) return elevationsM[0];
    for (let i = 1; i < distancesM.length; i += 1) {
      if (d <= distancesM[i]) {
        const t = (d - distancesM[i - 1]) / (distancesM[i] - distancesM[i - 1]);
        return elevationsM[i - 1] + (elevationsM[i] - elevationsM[i - 1]) * t;
      }
    }
    return elevationsM.at(-1);
  };

  if (patch.replacesFromControlPointId) {
    // Tail replacement. The patch's first control point is the kept one it
    // starts from; everything after it in the route is replaced. Elevations
    // follow the same rule as below - the current profile at the OLD chainage
    // of the same place - and the DEM re-run settles them.
    const startId = patch.replacesFromControlPointId;
    const keepUpTo = route.geometry.controlPoints.findIndex((cp) => cp.id === startId);
    if (keepUpTo < 0) throw new Error(`${startId} not in route`);
    const keptCps = route.geometry.controlPoints.slice(0, keepUpTo + 1);
    const tailCps = patch.controlPoints.slice(1).map((cp) => ({
      id: cp.id,
      longitudeDeg: cp.longitudeDeg,
      latitudeDeg: cp.latitudeDeg,
      elevationM: Math.round(elevationAtOld(chainageOf(cp.localEnu[0], cp.localEnu[1]).distanceM) * 100) / 100,
      reconstructionLevel: "REC-2",
      // The running route's source registry holds every REC-2 control point to
      // at least 6 m (route-geometry test); the proposal's own ±4 m is the
      // lateral position inside the road and stays recorded there.
      horizontalUncertaintyM: Math.max(6, proposal.reconstruction?.horizontalUncertaintyM ?? 6),
      verticalUncertaintyM: 2,
      sourceIds: [proposal.id, "REF-GEO-PLATEAU-13113-2025", "REF-GEO-PLATEAU-13110-2025", "GEO-GSI-ORT-02", "GEO-KTGIS-MAP-01"],
    }));
    const keptIds = new Set(keptCps.map((cp) => cp.id));
    route.geometry.controlPoints = [...keptCps, ...tailCps];
    route.geometry.horizontalSegments = [
      ...route.geometry.horizontalSegments.filter((g) => keptIds.has(g.startControlPointId) && keptIds.has(g.endControlPointId)),
      ...patch.horizontalSegments,
    ];
    route.notes = route.notes ?? [];
    route.notes.push(
      `2026-10-15: ${startId}以降（大坂・目黒川・大橋）を ${proposal.id} から引き直した。2026-08-13のOpenCVトレースは拡幅工事中の航空写真の縁を拾っており、大坂で道路区域の中央から5〜9 m北、目黒川で5〜8 m南にずれていた。1962年拡幅後の道路区域（PLATEAU tran、幅40 m）の中央を測って直線・円曲線で当てはめ、継ぎ目は接線連続。導出は content/tamaden-1969/scripts/trace-ohashi-sangenjaya.mjs。`,
    );
    writeJson(ROUTE_PATH, route);
    console.log(`${startId}以降の制御点 ${patch.replacesControlPointIds.join(", ")} を ${tailCps.map((c) => c.id).join(", ")} に置換`);
    console.log(`水平区間 ${patch.horizontalSegments.length} 本を差し替え`);
    console.log("次: --phase=rechain");
    process.exit(0);
  }

  const newCps = patch.controlPoints.map((cp, i) => ({
    id: cp.id,
    longitudeDeg: cp.longitudeDeg,
    latitudeDeg: cp.latitudeDeg,
    elevationM: Math.round(elevationAtOld(proposal.controlPoints[i].nearestCurrentRouteM) * 100) / 100,
    reconstructionLevel: cp.reconstructionLevel,
    horizontalUncertaintyM: cp.horizontalUncertaintyM,
    verticalUncertaintyM: 2,
    sourceIds: cp.sourceIds,
  }));

  const keptCps = route.geometry.controlPoints.filter((cp) => !patch.replacesControlPointIds.includes(cp.id));
  route.geometry.controlPoints = [...newCps, ...keptCps];

  const keptSegments = route.geometry.horizontalSegments.filter(
    (s) => !patch.replacesControlPointIds.includes(s.startControlPointId) && !patch.replacesControlPointIds.includes(s.endControlPointId),
  );
  route.geometry.horizontalSegments = [...patch.horizontalSegments, ...keptSegments];

  // The splice hands the traced alignment back to CP-004 at 118.517 deg while
  // CP-004's own hermite still starts at 119.335, which would leave a 0.818 deg
  // kink - a NEW discontinuity, created by the very pass whose purpose is to
  // remove them. The old tangent was set by the old straight and carries no
  // independent measurement, so it follows the new one.
  const firstKeptSegment = route.geometry.horizontalSegments.find((s) => s.startControlPointId === patch.keepsControlPointIds[0]);
  if (firstKeptSegment && firstKeptSegment.startTangentDeg !== undefined) {
    const before = firstKeptSegment.startTangentDeg;
    firstKeptSegment.startTangentDeg = patch.splice.headingDeg;
    console.log(`  ${firstKeptSegment.id}.startTangentDeg ${before} -> ${firstKeptSegment.startTangentDeg}（継ぎ戻しの折れ ${patch.splice.kinkAtKeptControlPointDeg}° を解消）`);
  }

  route.notes = route.notes ?? [];
  route.notes.push(
    `2026-08-20: 渋谷スロート(CP-000〜CP-003)を REF-RTE-AERIAL-TRACK-TRACE / TRACE-SHIBUYA-THROAT から引き直し、CP-T000〜CP-T007 に置換した。ホーム出口の接線は 161.620° から 171.256° になった。従来この区間は 2026-08-13 のOpenCVエッジ検証の対象外で、route内で唯一その検証を経ていなかった。導出は content/tamaden-1969/scripts/propose-route-from-trace.mjs、根拠と手順は ${proposal.id} を参照。`,
  );

  writeJson(ROUTE_PATH, route);
  console.log(`制御点 ${newCps.length} 点で ${patch.replacesControlPointIds.join(", ")} を置換`);
  console.log(`水平区間 ${patch.horizontalSegments.length} 本を差し替え`);
  console.log("次: --phase=rechain");
}

// ---------------------------------------------------------------------------
if (phase === "rechain") {
  const route = readJson(ROUTE_PATH);
  const anchors = readJson(ANCHORS_PATH);
  console.log(`route長 ${anchors.routeLengthM} m -> ${ROUTE_LENGTH} m`);

  const end = chainageOf(anchors.routeEnd.world.x, anchors.routeEnd.world.z);
  route.lengthM = Math.round(ROUTE_LENGTH * 10) / 10;
  console.log(`  lengthM ${anchors.routeEnd.oldDistanceM} -> ${route.lengthM}（終点のずれ ${end.offsetM.toFixed(2)} m）`);

  const shared = chainageOf(anchors.sharedTrackStart.world.x, anchors.sharedTrackStart.world.z);
  const oldShared = route.sharedTrackStartM;
  route.sharedTrackStartM = Math.round(shared.distanceM * 100) / 100;
  console.log(`  sharedTrackStartM ${oldShared} -> ${route.sharedTrackStartM}（同じ場所、ずれ ${shared.offsetM.toFixed(2)} m）`);

  for (const stop of route.stops) {
    const a = anchors.stops.find((s) => s.id === stop.id);
    if (!a) continue;
    if (a.oldDistanceM === 0) {
      // 渋谷 is the route's origin, not a place measured along it. The traced
      // alignment starts at the platform, so the origin moves WITH the datum
      // rather than being re-derived against the old one.
      const moved = Math.hypot(a.world.x - routeX(0), a.world.z - routeZ(0));
      console.log(`  停留場 ${stop.id} は起点のため 0 のまま（旧起点からの移動 ${moved.toFixed(2)} m）`);
      continue;
    }
    const c = chainageOf(a.world.x, a.world.z);
    const before = stop.distanceM;
    stop.distanceM = Math.round(c.distanceM * 100) / 100;
    console.log(`  停留場 ${stop.id} ${before} -> ${stop.distanceM}（同じ場所、ずれ ${c.offsetM.toFixed(2)} m）`);
  }

  for (const seg of route.alignmentSegments) {
    const a = anchors.alignmentSegments.find((s) => s.id === seg.id);
    if (!a) continue;
    seg.startM = Math.round(chainageOf(a.startWorld.x, a.startWorld.z).distanceM * 100) / 100;
    seg.endM = Math.round(chainageOf(a.endWorld.x, a.endWorld.z).distanceM * 100) / 100;
    console.log(`  ${seg.id} ${a.oldStartM}..${a.oldEndM} -> ${seg.startM}..${seg.endM}`);
  }
  // Both ends are anchored to places, and the route's own ends are exact.
  route.alignmentSegments[0].startM = 0;
  route.alignmentSegments.at(-1).endM = route.lengthM;

  writeJson(ROUTE_PATH, route);

  // World corridor ranges, zone anchors and parked traffic all sit along the
  // route. Left alone they would slide relative to the ground: the corridor
  // would stop 7.4 m short of the new route end, and the 目黒川 zone anchor
  // would no longer agree with the river's own absolute placement.
  for (const w of anchors.world ?? []) {
    const path = resolve(CONTENT_ROOT, w.file);
    const doc = readJson(path);
    const fields = worldDistanceFields(doc);
    if (fields.length !== w.values.length) throw new Error(`${w.file}: 距離値の数が測定時と違う (${fields.length} != ${w.values.length})`);
    let moved = 0;
    let worstOffset = 0;
    fields.forEach(({ owner, key }, i) => {
      const a = w.values[i];
      if (a.key !== key) throw new Error(`${w.file}: 測定時と順序が違う (${a.key} != ${key})`);
      const c = chainageOf(a.world.x, a.world.z);
      worstOffset = Math.max(worstOffset, c.offsetM);
      const next = Math.round(c.distanceM * 100) / 100;
      if (next !== owner[key]) moved += 1;
      owner[key] = next;
    });
    writeJson(path, doc);
    console.log(`  ${w.file}: ${moved}/${fields.length} 個を更新（旧位置からの横ずれ最大 ${worstOffset.toFixed(2)} m）`);
  }
  console.log("次: fit-vertical-profile.mjs で縦断を作り直す");
}
