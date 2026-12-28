// LOD2（実写テクスチャつき）で描く建物の候補を、実測から順位づけする。
//
// 選定そのものは `REF-WRD-LANDMARK-LOD2-SELECTION` が宣言するもので、この
// scriptはその**根拠を出す**ためにある。「大きいから」ではなく「運転席から
// どれだけ長く視野を占めるか」で並べる。
//
//   node content/tamaden-1969/scripts/survey-landmark-candidates.mjs [--top 20] [--lod2]
//
// 順位の定義（宣言値。ここを変えたら annotation の `criteria` も直すこと）：
//
//   運転席の目の高さ（D-VEH-EYE の 1.65 m）から見て、建物の頂部が
//   **20°以上の仰角**を占める距離程の長さ [m]。
//
// 20°は「フロントガラスの上半分が埋まる」あたりで、高さ48 mなら約130 m先、
// 高さ10 mなら約27 m先で満たす。大きさと近さの両方が効く量になる。
//
// `--lod2` を付けると、上位候補についてPLATEAUのLOD2とテクスチャの有無まで
// 調べる（原本を1 meshにつき2回流すので時間がかかる）。
import { spawn } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import { routeX, routeZ, elevationFor, BASE_ROUTE_LENGTH as ROUTE_LENGTH } from "../runtime/tamadenRoute.ts";
import { routeReferenceFor } from "../runtime/worldPlacement.ts";
import { pointInRing } from "./lib/geometry2d.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONTENT_ROOT = resolve(__dirname, "..");
const RAW_DIR = resolve(CONTENT_ROOT, "reference/raw/geospatial/plateau-2025");
const WARD_ZIP = {
  "13113": "13113_shibuya-ku_pref_2025_citygml_1_op.zip",
  "13110": "13110_meguro-ku_pref_2025_citygml_1_op.zip",
};

/** 運転席の目の高さ（`D_VEH_EYE.y`）。 */
const EYE_HEIGHT_M = 1.65;
/** 「視野を占める」とみなす仰角。 */
const PROMINENT_ANGLE_DEG = 20;
/** 判定する距離程の刻み。 */
const STEP_M = 5;
/** 建物から見て、この距離程より遠いところは見ない。 */
const REACH_M = 200;

const argv = process.argv.slice(2);
const top = Number(argv[argv.indexOf("--top") + 1]) || 20;
const withLod2 = argv.includes("--lod2");

const source = JSON.parse(readFileSync(
  resolve(CONTENT_ROOT, "reference/geospatial-derived/tamaden-corridor-bldg-2025-v1.json"), "utf8",
));

/** 点から多角形までの距離。中に入っていたら0。 */
function distanceToRing(px, pz, ring) {
  if (pointInRing(px, pz, ring)) return 0;
  let best = Infinity;
  for (let i = 0; i < ring.length; i += 1) {
    const [ax, az] = ring[i];
    const [bx, bz] = ring[(i + 1) % ring.length];
    const vx = bx - ax;
    const vz = bz - az;
    const t = Math.max(0, Math.min(1, ((px - ax) * vx + (pz - az) * vz) / (vx * vx + vz * vz || 1)));
    const d = Math.hypot(px - (ax + t * vx), pz - (az + t * vz));
    if (d < best) best = d;
  }
  return best;
}

const threshold = Math.tan((PROMINENT_ANGLE_DEG * Math.PI) / 180);
const candidates = [];
for (const building of source.buildings) {
  const ring = building.rings?.[0];
  if (!ring || ring.length < 4 || building.topElevationM === null) continue;
  let cx = 0;
  let cz = 0;
  for (const [x, z] of ring) { cx += x; cz += z; }
  cx /= ring.length;
  cz /= ring.length;
  const centre = routeReferenceFor(cx, cz);
  if (centre.offsetM > REACH_M) continue;

  let prominentM = 0;
  let lo = Infinity;
  let hi = -Infinity;
  let nearest = Infinity;
  for (let d = Math.max(0, centre.distanceM - REACH_M); d <= Math.min(ROUTE_LENGTH, centre.distanceM + REACH_M); d += STEP_M) {
    const distance = distanceToRing(routeX(d), routeZ(d), ring);
    if (distance < nearest) nearest = distance;
    const rise = building.topElevationM - (elevationFor(d) + EYE_HEIGHT_M);
    if (rise <= 0) continue;
    if (rise / Math.max(distance, 1) < threshold) continue;
    prominentM += STEP_M;
    if (d < lo) lo = d;
    if (d > hi) hi = d;
  }
  if (prominentM <= 0) continue;
  candidates.push({
    id: building.id,
    mesh: building.mesh,
    districtCode: building.districtCode,
    heightM: Number((building.topElevationM - building.groundElevationM).toFixed(1)),
    storeys: building.storeysAboveGround ?? 0,
    routeM: Number(centre.distanceM.toFixed(1)),
    lateralM: Number(centre.offsetM.toFixed(1)),
    nearestM: Number(nearest.toFixed(1)),
    prominentM,
    prominentRangeM: [Number(lo.toFixed(1)), Number(hi.toFixed(1))],
  });
}
candidates.sort((a, b) => b.prominentM - a.prominentM);

console.log(`corridor buildings: ${source.buildings.length}`);
console.log(`仰角${PROMINENT_ANGLE_DEG}°以上を占めるものが ${candidates.length} 棟`);
console.log("");
console.log("順位  距離程    長さ  高さ  階  最近接  mesh      id");
for (const [index, c] of candidates.slice(0, top).entries()) {
  console.log(
    `${String(index + 1).padStart(3)}  ${String(c.routeM).padStart(7)}  ${String(c.prominentM).padStart(5)}  ${String(c.heightM).padStart(5)}  ${String(c.storeys).padStart(2)}  ${String(c.nearestM).padStart(6)}  ${c.mesh}  ${c.id}`,
  );
}

if (!withLod2) {
  console.log("\n--lod2 を付けると、上位候補のLOD2とテクスチャの有無まで調べます。");
  process.exit(0);
}

// ---- LOD2 とテクスチャを原本で確かめる ----
function streamMember(zipPath, member, onChunk) {
  return new Promise((res, rej) => {
    const proc = spawn("unzip", ["-p", zipPath, member], { stdio: ["ignore", "pipe", "pipe"] });
    const decoder = new StringDecoder("utf8");
    proc.stdout.on("data", (chunk) => onChunk(decoder.write(chunk)));
    proc.on("error", rej);
    proc.on("close", () => { onChunk(decoder.end()); res(); });
  });
}

const wanted = new Map();
for (const c of candidates.slice(0, top)) {
  if (!wanted.has(c.mesh)) wanted.set(c.mesh, []);
  wanted.get(c.mesh).push(c);
}

for (const [mesh, list] of wanted) {
  const zip = resolve(RAW_DIR, WARD_ZIP[list[0].districtCode]);
  const member = `udx/bldg/${mesh}_bldg_6697_op.gml`;
  if (!existsSync(zip)) { console.log(`  ${zip} が無い`); continue; }

  // pass 1: 対象の建物ごとに、lod2の多角形idを集める
  //
  // `<bldg:Building gml:id="...">` を順に切り出して読む。候補が何棟あっても
  // 原本を流すのは1回で済む（候補ごとに indexOf すると棟数の分だけ遅くなる）。
  const polygonOwner = new Map();
  const ids = new Set(list.map((c) => c.id));
  {
    let buffer = "";
    let current = null;
    await streamMember(zip, member, (chunk) => {
      buffer += chunk;
      for (;;) {
        if (current === null) {
          const open = /<bldg:Building\s+gml:id="([^"]+)"/.exec(buffer);
          if (!open) { buffer = buffer.slice(-4000); return; }
          buffer = buffer.slice(open.index + open[0].length);
          // 候補でない棟も、閉じタグまで読み飛ばす必要があるので "" で開けておく。
          current = ids.has(open[1]) ? open[1] : "";
        }
        const close = buffer.indexOf("</bldg:Building>");
        const scan = close === -1 ? buffer : buffer.slice(0, close);
        if (current) {
          for (const m of scan.matchAll(/<gml:Polygon gml:id="([^"]+)"/g)) polygonOwner.set(m[1], current);
        }
        // 途切れたタグを取りこぼさないよう、少しだけ重ねて残す。Mapなので重複は無害。
        if (close === -1) { buffer = buffer.slice(-200); return; }
        buffer = buffer.slice(close + "</bldg:Building>".length);
        current = null;
      }
    });
  }

  // pass 2: appearance を流して、拾った多角形を指すテクスチャを数える
  const images = new Map();
  {
    let buffer = "";
    await streamMember(zip, member, (chunk) => {
      buffer += chunk;
      for (;;) {
        const start = buffer.indexOf("<app:ParameterizedTexture");
        if (start === -1) { buffer = buffer.slice(-2000); break; }
        const end = buffer.indexOf("</app:ParameterizedTexture>", start);
        if (end === -1) { buffer = buffer.slice(start); break; }
        const block = buffer.slice(start, end);
        buffer = buffer.slice(end + 27);
        const uri = block.match(/<app:imageURI>([^<]+)</)?.[1];
        if (!uri) continue;
        for (const m of block.matchAll(/<app:target uri="#([^"]+)"/g)) {
          const owner = polygonOwner.get(m[1]);
          if (!owner) continue;
          if (!images.has(owner)) images.set(owner, new Set());
          images.get(owner).add(uri);
        }
      }
    });
  }

  // テクスチャの容量はzipの目録から読む（展開しない）
  const sizes = new Map();
  await new Promise((res, rej) => {
    const proc = spawn("unzip", ["-Z", zip, `udx/bldg/${mesh}_bldg_6697_appearance/*`], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    proc.stdout.on("data", (c) => { out += c; });
    proc.on("error", rej);
    proc.on("close", () => {
      for (const line of out.split("\n")) {
        const parts = line.trim().split(/\s+/);
        if (parts.length < 9) continue;
        const bytes = Number(parts[3]);
        const path = parts[parts.length - 1];
        if (Number.isFinite(bytes)) sizes.set(path.replace(/^udx\/bldg\//, ""), bytes);
      }
      res();
    });
  });

  for (const c of list) {
    const set = images.get(c.id);
    c.textureCount = set ? set.size : 0;
    c.textureBytes = set ? [...set].reduce((sum, uri) => sum + (sizes.get(uri) ?? 0), 0) : 0;
  }
}

console.log("");
console.log("LOD2とテクスチャ（上位候補）");
console.log("順位  距離程    長さ  高さ  枚数     texture bytes  mesh      id");
for (const [index, c] of candidates.slice(0, top).entries()) {
  console.log(
    `${String(index + 1).padStart(3)}  ${String(c.routeM).padStart(7)}  ${String(c.prominentM).padStart(5)}  ${String(c.heightM).padStart(5)}  ${String(c.textureCount ?? 0).padStart(4)}  ${String((c.textureBytes ?? 0).toLocaleString()).padStart(14)}  ${c.mesh}  ${c.id}`,
  );
}

// 全域に配るには「どの距離程に、テクスチャつきの候補が居るか」が要る。
// 上の順位表は距離程がばらばらなので、距離程順にもう一度並べる。
console.log("");
console.log("テクスチャつき候補（距離程順）");
console.log("距離程    長さ  高さ  枚数     texture bytes  mesh      id");
const textured = candidates.slice(0, top).filter((c) => (c.textureBytes ?? 0) > 0);
for (const c of [...textured].sort((a, b) => a.routeM - b.routeM)) {
  console.log(
    `${String(c.routeM).padStart(7)}  ${String(c.prominentM).padStart(5)}  ${String(c.heightM).padStart(5)}  ${String(c.textureCount).padStart(4)}  ${String(c.textureBytes.toLocaleString()).padStart(14)}  ${c.mesh}  ${c.id}`,
  );
}

// 200 m ごとに、テクスチャの有無を数える。空白の区間がそのまま
// 「LOD2で描けない距離程」になる。
console.log("");
console.log("200 mごとの候補数（テクスチャあり / 候補）");
const BUCKET_M = 200;
for (let start = 0; start < ROUTE_LENGTH; start += BUCKET_M) {
  const inBucket = candidates.slice(0, top).filter((c) => c.routeM >= start && c.routeM < start + BUCKET_M);
  const withTexture = inBucket.filter((c) => (c.textureBytes ?? 0) > 0);
  const meshes = [...new Set(inBucket.map((c) => c.mesh))].sort().join(" ");
  console.log(
    `${String(start).padStart(5)}–${String(Math.min(start + BUCKET_M, Math.round(ROUTE_LENGTH))).padStart(5)}  ${String(withTexture.length).padStart(3)} / ${String(inBucket.length).padStart(3)}  ${meshes}`,
  );
}
