// write the Ohashi–Sangenjaya route document from the approved
// alignment (Review 1) and the approved stops and junction (Review 2).
//
//   node content/tamaden-1969/scripts/extract-plateau-dem-f03.mjs   # once
//   node content/tamaden-1969/scripts/build-ohashi-sangenjaya-route.mjs
//   node content/tamaden-1969/scripts/fit-vertical-profile.mjs --write   # then, always
//
// The route is its own document, not an edit of the running 渋谷—大橋 route
// (Review 2 decision 3): until F03-4 composes the two, the runtime keeps
// stopping at Ohashi. Since F03-R1 both come out of one traced
// chain cut at Ohashi, so this route starts exactly at the running route's
// CP-010 on its own tangent and `continuesFrom` simply appends.
//
// Stops and junction parts are stored as PLACES (the positions approved in
// Review 2) and projected onto the chain here, so a re-trace moves their
// distances, never the places.
//
// Elevations here are the raw PLATEAU DEM under each control point; this
// script does not write a vertical profile. fit-vertical-profile.mjs has to
// run after it to add the running profile and bring the control points onto it.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import { enuFromGeo } from "../runtime/worldPlacement.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONTENT_ROOT = resolve(__dirname, "..");
const PROPOSAL_PATH = resolve(CONTENT_ROOT, "reference/geospatial-derived/tamaden-ohashi-sangenjaya-alignment-proposal.json");
const DEM_PATH = resolve(CONTENT_ROOT, "reference/geospatial-derived/tamaden-ohashi-sangenjaya-dem-v1.json");
// The Ohashi end lies in 53393585, which the running corridor's DEM already
// covers; the F03 slice only adds the four F03 meshes.
const CORRIDOR_DEM_PATH = resolve(CONTENT_ROOT, "reference/geospatial-derived/tamaden-corridor-dem-v1.json");
const BASE_ROUTE_PATH = resolve(CONTENT_ROOT, "data/routes/tamagawa-shibuya-ohashi-georeferenced.json");
const OUT_PATH = resolve(CONTENT_ROOT, "data/routes/tamagawa-ohashi-sangenjaya-georeferenced.json");
const INDEX_PATH = resolve(CONTENT_ROOT, "data/routes/index.json");
const JUNCTION_PATH = resolve(CONTENT_ROOT, "reference/annotations/REF-RTE-SANGENJAYA-JUNCTION-REC3.json");
const SHIMOTAKAIDO_PATH = resolve(CONTENT_ROOT, "data/routes/shimotakaido-1969-candidate.json");

const ROUTE_ID = "tamagawa-ohashi-sangenjaya-georeferenced";
const proposal = JSON.parse(readFileSync(PROPOSAL_PATH, "utf8"));
const base = JSON.parse(readFileSync(BASE_ROUTE_PATH, "utf8"));
const ORIGIN_M = base.lengthM; // CP-010, the running route's Ohashi end
const round1 = (v) => Math.round(v * 10) / 10;
// Distance along this route of a place: project onto the traced chain and
// subtract where the chain is cut at Ohashi.
const chainSamples = proposal.segments.flatMap((sg) => {
  const n = Math.max(2, Math.ceil(sg.lengthM * 4));
  return Array.from({ length: n + 1 }, (_, k) => {
    const t = k / n;
    if (sg.type === "line") return [[sg.start[0] + (sg.end[0] - sg.start[0]) * t, sg.start[1] + (sg.end[1] - sg.start[1]) * t], sg.fromM + sg.lengthM * t];
    const a0 = Math.atan2(sg.start[1] - sg.center[1], sg.start[0] - sg.center[0]);
    let d = Math.atan2(sg.end[1] - sg.center[1], sg.end[0] - sg.center[0]) - a0;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    return [[sg.center[0] + Math.cos(a0 + d * t) * sg.radiusM, sg.center[1] + Math.sin(a0 + d * t) * sg.radiusM], sg.fromM + sg.lengthM * t];
  });
});
const localAt = ([lat, lon]) => {
  const e = enuFromGeo(lat, lon);
  let best = [Infinity, 0];
  for (const [[x, z], m] of chainSamples) { const d = Math.hypot(x - e.x, z - e.z); if (d < best[0]) best = [d, m]; }
  if (best[0] > 3) throw new Error(`place (${lat}, ${lon}) is ${best[0].toFixed(1)} m off the chain`);
  return round1(best[1] - proposal.ohashiSplit.fromStartM);
};

// ---- elevation under each control point -----------------------------------
const dem = {
  triangles: [
    ...JSON.parse(readFileSync(DEM_PATH, "utf8")).triangles,
    ...JSON.parse(readFileSync(CORRIDOR_DEM_PATH, "utf8")).triangles,
  ],
};
const CELL = 20;
const grid = new Map();
dem.triangles.forEach((t, i) => {
  const minX = Math.min(t[0], t[3], t[6]), maxX = Math.max(t[0], t[3], t[6]);
  const minZ = Math.min(t[2], t[5], t[8]), maxZ = Math.max(t[2], t[5], t[8]);
  for (let gx = Math.floor(minX / CELL); gx <= Math.floor(maxX / CELL); gx += 1) {
    for (let gz = Math.floor(minZ / CELL); gz <= Math.floor(maxZ / CELL); gz += 1) {
      const k = `${gx},${gz}`;
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(i);
    }
  }
});
function groundAt(x, z) {
  for (const i of grid.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`) ?? []) {
    const t = dem.triangles[i];
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = t;
    const det = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
    if (Math.abs(det) < 1e-9) continue;
    const l1 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / det;
    const l2 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / det;
    const l3 = 1 - l1 - l2;
    if (l1 < -1e-6 || l2 < -1e-6 || l3 < -1e-6) continue;
    return l1 * ay + l2 * by + l3 * cy;
  }
  return null;
}

// ---- control points and segments, from the approved patch -----------------
const SOURCES = ["REF-RTE-OHASHI-SANGENJAYA-ALIGNMENT-PROPOSAL", "REF-GEO-PLATEAU-13112-2025", "GEO-GSI-ORT-02", "GEO-KTGIS-MAP-01"];
const cp010 = base.geometry.controlPoints.find((cp) => cp.id === "CP-010");
const controlPoints = proposal.extensionPatch.controlPoints.map((cp, i) => {
  if (i === 0) {
    // The attachment point is the running route's CP-010 itself; keep its
    // provenance rather than restating it.
    return { ...cp010 };
  }
  const e = enuFromGeo(cp.latitudeDeg, cp.longitudeDeg);
  const ground = groundAt(e.x, e.z);
  if (ground === null) throw new Error(`${cp.id}: no DEM under (${e.x.toFixed(1)}, ${e.z.toFixed(1)})`);
  return {
    id: cp.id,
    longitudeDeg: cp.longitudeDeg,
    latitudeDeg: cp.latitudeDeg,
    elevationM: Math.round(ground * 100) / 100,
    reconstructionLevel: "REC-2",
    horizontalUncertaintyM: 4,
    verticalUncertaintyM: 1.5,
    sourceIds: [...SOURCES, "REF-GEO-PLATEAU-DEM-OHASHI-SANGENJAYA-V1", "REF-GEO-PLATEAU-DEM-CORRIDOR-V1"],
  };
});

// ---- stops (Review 2, 2026-10-15) -------------------------------------------
// Places on the track centre as approved in Review 2 (lat, lon).
const STOPS = [
  { id: "ohashi", name: "大橋", sub: "大橋車庫前", at: null, historicalStatus: "provisional-rec2", note: "渋谷—大橋routeの停留場と同じ場所（終端CP-010）。約1,560 mへ移す予定だった" },
  { id: "tamaden-ikejiri", name: "玉電池尻", sub: "玉川通り", at: [35.6492106, 139.6817983], alongM: 394.5, historicalStatus: "provisional-rec3", aliases: ["池尻"], note: "2026-10-28：安全地帯の中心 394.5 m（渋谷から2,087.0 m）。島は太子堂道との十字路の口（2,107.96 m）の手前、1 m空けて横断歩道4 m、1 m空けて30 m。atは元の目印。鉄道歴史地図の目印。池尻の交差点（太子堂道）の約35 m大橋寄り。池尻大橋駅が大橋と玉電池尻の『ほぼ中間』という記述（Wikipedia 池尻大橋駅）と矛盾しない。±40 m" },
  { id: "mishuku", name: "三宿", sub: "玉川通り", at: [35.6470198, 139.6776719], alongM: 826.7, historicalStatus: "provisional-rec3", aliases: ["世田谷", "池尻"], note: "2026-10-28：安全地帯の中心 826.7 m（渋谷から2,519.2 m）。島は三宿交差点（鮫洲大山線）の口の終わり（2,498.22 m）から1 m空けて横断歩道4 m、1 m空けて30 m。atは元の目印。『三宿交差点から少し三軒茶屋寄り』（Wikipedia 三宿）。鉄道歴史地図とrail.blueの座標が約30 m先で一致。±25 m" },
  { id: "sangenjaya", name: "三軒茶屋", sub: "玉川線分岐", at: [35.643044, 139.6706226], historicalStatus: "provisional-rec3", note: "分岐の約70 m先の玉川通り上。下り（二子玉川方面）だけ安全地帯、上りは道路から直接乗降（Wikipedia 三軒茶屋駅）。±20 m。シミュレーターの終端（折り返し）" },
];
// alongM があればそれを使う（安全地帯の中心として決めた距離程）。無ければ目印 at を線形へ投影する。
for (const st of STOPS) { st.distanceM = st.alongM ?? (st.at ? localAt(st.at) : 0); st.shibuyaM = round1(st.distanceM + ORIGIN_M); }
const stops = STOPS.map((s) => ({
  id: s.id, name: s.name, sub: s.sub, distanceM: s.distanceM, historicalStatus: s.historicalStatus,
  validFrom: null, validTo: "1969-05-10",
  aliases: s.aliases ?? [],
}));

const lengthM = round1(proposal.extensionPatch.lengthM);
const route = {
  $schema: "../../../../packages/content-schema/route.schema.json",
  schemaVersion: "0.1.0",
  id: ROUTE_ID,
  displayName: "玉川線 大橋—三軒茶屋（PLATEAU道路区域の中央から引いた延長区間）",
  historicalName: "玉川線",
  targetDate: "1969-05-09",
  status: "provisional",
  coordinateMode: "georeferenced",
  lengthM,
  trackSpacingM: base.trackSpacingM,
  sharedTrackStartM: 0,
  trainStartOffsetM: null,
  trafficSide: "left",
  continuesFrom: { routeId: base.id, controlPointId: "CP-010", distanceM: ORIGIN_M, replacesAfterControlPoint: false },
  geometry: {
    sourceCrs: "EPSG:6697",
    runtimeFrame: "tamaden-local-enu-v1",
    interpolation: "segmented",
    horizontalSegments: proposal.extensionPatch.horizontalSegments,
    controlPoints,
  },
  alignmentSegments: [
    {
      id: "SEG-246-SHARED-OHASHI-SANGENJAYA",
      startM: 0,
      endM: lengthM,
      trackForm: "shared-street",
      reconstructionLevel: "REC-2",
      horizontalUncertaintyM: 4,
      verticalUncertaintyM: 1.5,
      cantM: 0,
      sourceIds: SOURCES,
    },
  ],
  notes: [
    "F03-2b（2026-10-15 Review 2承認）。runtimeへはまだ接続しない。F03-4で渋谷—大橋routeの終端CP-010に続けて1本にする。F03-R1以降、両routeは大坂（CP-006）から続く1本のtraceを大橋で切ったもので、継ぎ目は接線連続。",
    `distanceMはCP-010（渋谷から${ORIGIN_M} m、大橋）からの距離。渋谷からの距離は continuesFrom.distanceM を足す：${STOPS.map((s) => `${s.name} ${s.shibuyaM} m`).join("、")}。`,
    "全区間が玉川通り（1962年拡幅後の幅40 m道路区域）上の併用軌道。軌道中心は道路区域の中央（Review 1決定1a、道路内の左右位置はREC-3）。",
    "制御点の標高はPLATEAU DEMの地表そのもの（平滑化前）。走行用の縦断はF03-2cで作る。",
    "三軒茶屋の先（Shibuyaから約3,400 m以遠）の駒沢方面の先端は、trace点の一部がOSM案内線そのもの（PLATEAU道路区域が交差点で測れなかった15点）。先端は見せるだけで、走行区間ではない。",
    ...STOPS.map((s) => `${s.name}: ${s.note}`),
  ],
  junctions: [
    { id: "sangenjaya-tamagawa-shimotakaido-junction", stopId: "sangenjaya", connectsToRouteId: "shimotakaido-1969-candidate", status: "provisional" },
  ],
  stops,
};
writeFileSync(OUT_PATH, `${JSON.stringify(route, null, 2)}\n`, "utf8");

// ---- Sangenjaya junction: what the route schema has no field for ---------------
const junction = {
  schemaVersion: "0.1.0",
  id: "REF-RTE-SANGENJAYA-JUNCTION-REC3",
  displayName: "三軒茶屋の分岐・渡り線・下高井戸線の先端（1969年、推定を含む）",
  routeId: ROUTE_ID,
  distanceBasis: "routeのdistanceM（CP-010から）。渋谷からは +" + ORIGIN_M,
  reviewedAt: "2026-10-15 F03-2b Review 2",
  turnout: {
    distanceM: localAt([35.6436186, 139.671351]),
    reconstructionLevel: "REC-3",
    note: "Wikipedia 三軒茶屋駅『駅の手前に分岐器を設け』。1939年線路平面図をもとにした復元図（tamaden_now_sancha.png）の黒い太線＝分岐器（信号塔）は分岐の渋谷側にある。分岐（世田谷通りが分かれる位置）は渋谷から約3,234 m",
  },
  crossover: {
    distanceM: localAt([35.6437496, 139.6716158]),
    kind: "single",
    reconstructionLevel: "REC-3",
    basis: "declared",
    note: "Wikipedia 東急玉川線『渡り線は大橋、三軒茶屋、玉電中里、駒沢、用賀』。三軒茶屋のどこにあったかの資料はない。分岐器の渋谷側に片渡り線を置くのは宣言値。折り返しの動きはF05-1と同じで、この渡り線を走ることはしない",
  },
  mainLineStop: {
    stopId: "sangenjaya",
    downSafetyZone: true,
    upBoardsFromRoad: true,
    note: "Wikipedia 三軒茶屋駅『二子玉川方面は下り線に安全地帯があるだけで、上り線は廃線時まで道路上から直接乗降していた』",
  },
  shimotakaidoStub: {
    connectsToRouteId: "shimotakaido-1969-candidate",
    trackCount: 2,
    follows: "世田谷通り（分岐から西へ）",
    endsAt: "1969年の支線ホーム（相対式2面2線、現在の三茶パティオへの連絡通路の位置）の手前",
    approxLengthM: 100,
    reconstructionLevel: "REC-3",
    drivable: false,
    note: "形はF03-3でPLATEAUの世田谷通りの道路区域から作る。OSMの線形は写さない",
  },
  komazawaStub: { approxLengthM: 250, drivable: false, note: "駒沢方面の本線。見せるだけ" },
  throughService: {
    status: "unresolved",
    evidence: "1966年 デハ202の方向幕『渋谷⇔下高井戸』（東急フォトミュージアム 品番02088000575）",
    question: "渋谷—下高井戸の直通が1969年5月まで続いていたか。F03-4の方向幕で再確認する",
  },
};
writeFileSync(JUNCTION_PATH, `${JSON.stringify(junction, null, 2)}\n`, "utf8");

// ---- route index and the branch's back-reference ----------------------------
const index = JSON.parse(readFileSync(INDEX_PATH, "utf8"));
if (!index.routes.some((r) => r.id === ROUTE_ID)) {
  index.routes.splice(1, 0, { id: ROUTE_ID, path: `${ROUTE_ID}.json`, runtimeStatus: "planned-f03-not-connected" });
  writeFileSync(INDEX_PATH, `${JSON.stringify(index, null, 2)}\n`, "utf8");
}
// The branch file is hand-formatted (one stop per line); change only the one
// value rather than re-serialising it.
const shimoText = readFileSync(SHIMOTAKAIDO_PATH, "utf8");
writeFileSync(SHIMOTAKAIDO_PATH, shimoText.replace(`"connectsToRouteId": "${base.id}"`, `"connectsToRouteId": "${ROUTE_ID}"`), "utf8");

console.log(`wrote ${OUT_PATH}: ${controlPoints.length} control points, ${lengthM} m, stops ${stops.map((s) => `${s.name}@${s.distanceM}`).join(" ")}`);
console.log(`elevation ${Math.min(...controlPoints.map((c) => c.elevationM))}–${Math.max(...controlPoints.map((c) => c.elevationM))} m`);
console.log(`wrote ${JUNCTION_PATH}`);
