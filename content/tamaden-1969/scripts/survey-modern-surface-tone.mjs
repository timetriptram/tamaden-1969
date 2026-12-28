// 現代版の面の色を、PLATEAUの実写テクスチャから実測する。
//
// LOD1の押し出しにも高架にも色の情報は無い。これまでは建物を明度0.86の灰色、
// 高架を `#b9b7b0` で描いていたが、どちらも**発明した色**で出典が無く、実画面
// では「白ばかりで不自然」「高速道路の色が不自然」になっていた。
//
// 同じ回廊のLOD2には実写テクスチャがある。`bldg` の外壁と `brid` の面種ごとの
// 平均色を測れば、この街と高架が実際に何色かを**測った値**で言える。
//
//   node content/tamaden-1969/scripts/survey-modern-surface-tone.mjs [--write]
//
// 方法：
//   1. `bldg` は出荷済みLOD2（public/tamaden-1969/modern/landmarks/）のアトラスを、
//      壁の面（鉛直に近い三角形）に貼られた所だけ拾う。`brid` は原本zipの
//      appearance をそのまま読む（brid のテクスチャはファイル名に面種が入って
//      いるので、面種ごとに分けられる）。
//   2. macOSの `sips` でPNGへ変換し、`lib/png.mjs` で復号する。JPEGの復号器を
//      持っていないための回り道で、画素そのものは再符号化していない。
//   3. 外壁は1棟1票（棟の中は面積で重みづけ、linearで平均）。brid の `roles` は
//      1枚ごとの平均sRGBを1枚1票で数える。
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, resolve, join } from "node:path";

import { decodePng } from "./lib/png.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONTENT_ROOT = resolve(__dirname, "..");
const LANDMARK_DIR = resolve(CONTENT_ROOT, "../../public/tamaden-1969/modern/landmarks");
const RAW_DIR = resolve(CONTENT_ROOT, "reference/raw/geospatial/plateau-2025");
const SHIBUYA_ZIP = resolve(RAW_DIR, "13113_shibuya-ku_pref_2025_citygml_1_op.zip");
const BRID_MESHES = ["53393585", "53393586", "53393595", "53393596"];
const OUT_PATH = resolve(CONTENT_ROOT, "reference/annotations/REF-WRD-MODERN-SURFACE-TONE.json");
const WRITE = process.argv.includes("--write");

const luminance = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const hex = (c) => `#${c.map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("")}`;
const round = (c) => c.map((v) => Number(v.toFixed(4)));

/** 1枚の平均sRGB。`sips` でPNGへ通してから読む。 */
function meanColour(file, work) {
  const png = join(work, `${file.replace(/[^\w.-]/g, "_")}.png`);
  const converted = spawnSync("sips", ["-s", "format", "png", file, "--out", png], { encoding: "utf8" });
  if (converted.status !== 0) return null;
  const { width, height, rgb } = decodePng(readFileSync(png));
  const pixels = width * height;
  let r = 0;
  let g = 0;
  let b = 0;
  for (let i = 0; i < rgb.length; i += 3) { r += rgb[i]; g += rgb[i + 1]; b += rgb[i + 2]; }
  return [r / pixels / 255, g / pixels / 255, b / pixels / 255];
}

const work = mkdtempSync(join(tmpdir(), "surface-tone-"));

// ---- bldg の外壁、壁に貼られている所だけ（2026-11-04） ----
//
// 前は外壁テクスチャ1枚の全画素を平均していた。出荷がアトラス（1棟1枚）に替わった
// 今は、余白と屋根が混ざる。高架の `rolesAsMapped` と同じく、出荷済みLOD2のUVで
// 壁の三角形（法線の鉛直成分が0.3未満）の上に一様に点を落として拾う。前の表
// （2026-09-10、27枚）は中央値 #3b454a で、測り直すと #636c70 になった——余白で
// 約4割暗く、青みも強く出ていた（2026-11-04、作者「建物の灰青」）。
const toLinear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toSrgb = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
// 決定的な乱数（毎回同じ値になるように）。
let seed = 1;
const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
/** 三角形の上に面積に比例した数の点を落とし、画素を linear で足す。 */
function sampleTriangle(image, p, uv, perM2, onSample) {
  const a = p[1].map((v, i) => v - p[0][i]);
  const b = p[2].map((v, i) => v - p[0][i]);
  const normal = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const area = Math.hypot(...normal) / 2;
  if (area <= 0) return { area: 0, vertical: 0 };
  const n = Math.max(1, Math.round(area * perM2));
  for (let i = 0; i < n; i += 1) {
    let s1 = random(); let s2 = random();
    if (s1 + s2 > 1) { s1 = 1 - s1; s2 = 1 - s2; }
    const u = uv[0][0] + s1 * (uv[1][0] - uv[0][0]) + s2 * (uv[2][0] - uv[0][0]);
    const v = uv[0][1] + s1 * (uv[1][1] - uv[0][1]) + s2 * (uv[2][1] - uv[0][1]);
    // three.js は画像を上下反転して読む（flipY）。vは下から。
    const x = Math.min(image.width - 1, Math.max(0, Math.floor(u * image.width)));
    const y = Math.min(image.height - 1, Math.max(0, Math.floor((1 - v) * image.height)));
    const o = (y * image.width + x) * 3;
    onSample([0, 1, 2].map((c) => toLinear(image.rgb[o + c] / 255) * (area / n)));
  }
  return { area, vertical: Math.abs(normal[1]) / (2 * area) };
}
const decodedTextures = new Map();
const decodeTexture = (dir, name) => {
  const key = `${dir}/${name}`;
  if (!decodedTextures.has(key)) {
    const png = join(work, `${name.replace(/[^\w.-]/g, "_")}.mapped.png`);
    const converted = spawnSync("sips", ["-s", "format", "png", join(dir, name), "--out", png], { encoding: "utf8" });
    decodedTextures.set(key, converted.status === 0 ? decodePng(readFileSync(png)) : null);
  }
  return decodedTextures.get(key);
};

if (!existsSync(LANDMARK_DIR)) throw new Error(`${LANDMARK_DIR} が無い。先にLOD2を出荷すること。`);
const WALL_MAX_VERTICAL = 0.3;
const MIN_WALL_AREA_M2 = 20;
const walls = [];
for (const name of readdirSync(LANDMARK_DIR).filter((n) => n.endsWith(".json") && !/^(index|textures)/.test(n))) {
  const pkg = JSON.parse(readFileSync(join(LANDMARK_DIR, name), "utf8"));
  const uvScale = 1 / Number(String(pkg.quantisation?.uv ?? "1/65536").split("/")[1]);
  const linear = [0, 0, 0];
  let areaM2 = 0;
  for (const group of pkg.groups ?? []) {
    if (!group.texture) continue;
    const image = decodeTexture(LANDMARK_DIR, group.texture);
    if (!image) continue;
    const P = group.positions; const U = group.uvs;
    for (let t = 0; t < group.triangleCount; t += 1) {
      const p = [0, 1, 2].map((k) => [P[(t * 3 + k) * 3], P[(t * 3 + k) * 3 + 1], P[(t * 3 + k) * 3 + 2]].map((v) => v / 100));
      const uv = [0, 1, 2].map((k) => [U[(t * 3 + k) * 2] * uvScale, U[(t * 3 + k) * 2 + 1] * uvScale]);
      // 壁かどうかは点を落とす前に決める（屋根の画素を混ぜない）。
      const a = p[1].map((v, i) => v - p[0][i]); const b = p[2].map((v, i) => v - p[0][i]);
      const ny = a[2] * b[0] - a[0] * b[2];
      const len = Math.hypot(a[1] * b[2] - a[2] * b[1], ny, a[0] * b[1] - a[1] * b[0]);
      if (len === 0 || Math.abs(ny) / len >= WALL_MAX_VERTICAL) continue;
      areaM2 += sampleTriangle(image, p, uv, 2, (value) => { for (let c = 0; c < 3; c += 1) linear[c] += value[c]; }).area;
    }
  }
  if (areaM2 >= MIN_WALL_AREA_M2) walls.push({ name, colour: linear.map((v) => toSrgb(v / areaM2)), areaM2 });
}
if (walls.length === 0) throw new Error("外壁を1棟も測れなかった");
walls.sort((a, b) => luminance(a.colour) - luminance(b.colour));
const at = (p) => walls[Math.min(walls.length - 1, Math.max(0, Math.round((walls.length - 1) * p)))];
const facadePalette = [0.05, 0.2, 0.35, 0.5, 0.65, 0.8, 0.95].map((quantile) => {
  const sample = at(quantile);
  return {
    quantile,
    rgb: round(sample.colour),
    hex: hex(sample.colour),
    luminance: Number(luminance(sample.colour).toFixed(4)),
    from: sample.name,
  };
});
const facadeMean = [0, 1, 2].map((i) => walls.reduce((sum, w) => sum + w.colour[i], 0) / walls.length);

// ---- brid の面種ごと ----
const bridDir = mkdtempSync(join(tmpdir(), "brid-appearance-"));
for (const mesh of BRID_MESHES) {
  spawnSync("unzip", ["-o", "-j", "-q", SHIBUYA_ZIP, `udx/brid/${mesh}_brid_6697_appearance/*`, "-d", bridDir]);
}
const byRole = new Map();
for (const name of readdirSync(bridDir)) {
  if (!/\.(jpe?g|png)$/i.test(name)) continue;
  // brid のテクスチャはファイル名に面種が入っている（Texture_136_WallSurface_jpg.jpg）。
  const role = name.match(/_([A-Za-z]+Surface|BridgeConstructionElement)_/)?.[1] ?? "other";
  const colour = meanColour(join(bridDir, name), work);
  if (!colour) continue;
  if (!byRole.has(role)) byRole.set(role, []);
  byRole.get(role).push(colour);
}
rmSync(bridDir, { recursive: true, force: true });

// ---- brid の面種ごと、貼られている所だけ（2026-10-07） ----
//
// 上の「1枚1票の平均」は、テクスチャ画像の**全画素**を数えている。brid の
// テクスチャはアトラスで、面に貼られない余白（暗い）が広く、首都高3号線の床版
// （Texture_131）では全画素の平均が sRGB 0.27 なのに、面に貼られている所だけを
// 面積で重みづけると 0.38 ある。前者で外挿した桁を塗ると、隣の写真の桁より
// 3割暗く、つなぎ目で高架が終わったように見えた（2026-10-07 レビュー）。
//
// 出荷済みの構造物パッケージ（public/tamaden-1969/modern/elevated/）のUVで、
// 面の上に一様に点を落として画素を拾う。点の数は面の実面積に比例させ、色は
// linearで足してからsRGBへ戻す（画面で混ざるのはlinearなので）。
const ELEVATED_DIR = resolve(CONTENT_ROOT, "../../public/tamaden-1969/modern/elevated");
const SAMPLES_PER_M2 = 4;
// 高架の値が前と同じ点から拾われるよう、乱数はここから振り直す。
seed = 1;
const asMapped = new Map(); // role -> { linear:[r,g,b], areaM2, structures:Set }
// 名前の分かる構造物ごとにも同じものを持つ。外挿した桁は首都高3号線の続きなので、
// 全構造物（ランプ・歩道橋を含む）の平均より3号線そのものの色に揃える。
const asMappedByStructure = new Map(); // structureId -> { name, roles: Map }
const elevatedIndex = JSON.parse(readFileSync(join(ELEVATED_DIR, "index.json"), "utf8"));
for (const spec of elevatedIndex.structures) {
  const pkg = JSON.parse(readFileSync(join(ELEVATED_DIR, spec.path), "utf8"));
  const uvScale = 4096; // quantisation.uv = 1/4096
  for (const group of pkg.groups) {
    if (!group.texture) continue;
    const image = decodeTexture(ELEVATED_DIR, group.texture);
    if (!image) continue;
    const entry = asMapped.get(group.role) ?? { linear: [0, 0, 0], areaM2: 0, structures: new Set() };
    asMapped.set(group.role, entry);
    entry.structures.add(spec.id);
    let own = null;
    if (spec.identifiedAs?.name) {
      if (!asMappedByStructure.has(spec.id)) asMappedByStructure.set(spec.id, { name: spec.identifiedAs.name, roles: new Map() });
      const roles = asMappedByStructure.get(spec.id).roles;
      own = roles.get(group.role) ?? { linear: [0, 0, 0], areaM2: 0 };
      roles.set(group.role, own);
    }
    const P = group.positions; const U = group.uvs;
    for (let t = 0; t < group.triangleCount; t += 1) {
      const p = [0, 1, 2].map((k) => [P[(t * 3 + k) * 3], P[(t * 3 + k) * 3 + 1], P[(t * 3 + k) * 3 + 2]].map((v) => v / 100));
      const uv = [0, 1, 2].map((k) => [U[(t * 3 + k) * 2] / uvScale, U[(t * 3 + k) * 2 + 1] / uvScale]);
      const a = p[1].map((v, i) => v - p[0][i]); const b = p[2].map((v, i) => v - p[0][i]);
      const area = Math.hypot(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]) / 2;
      const n = Math.max(1, Math.round(area * SAMPLES_PER_M2));
      for (let i = 0; i < n; i += 1) {
        let s1 = random(); let s2 = random();
        if (s1 + s2 > 1) { s1 = 1 - s1; s2 = 1 - s2; }
        const u = uv[0][0] + s1 * (uv[1][0] - uv[0][0]) + s2 * (uv[2][0] - uv[0][0]);
        const v = uv[0][1] + s1 * (uv[1][1] - uv[0][1]) + s2 * (uv[2][1] - uv[0][1]);
        // three.js は画像を上下反転して読む（flipY）。vは下から。
        const x = Math.min(image.width - 1, Math.max(0, Math.floor(u * image.width)));
        const y = Math.min(image.height - 1, Math.max(0, Math.floor((1 - v) * image.height)));
        const o = (y * image.width + x) * 3;
        for (let c = 0; c < 3; c += 1) {
          const value = toLinear(image.rgb[o + c] / 255) * (area / n);
          entry.linear[c] += value;
          if (own) own.linear[c] += value;
        }
      }
      entry.areaM2 += area;
      if (own) own.areaM2 += area;
    }
  }
}
const elevatedRolesAsMapped = {};
for (const [role, entry] of [...asMapped].sort()) {
  const srgb = entry.linear.map((v) => toSrgb(v / entry.areaM2));
  elevatedRolesAsMapped[role] = {
    texturedAreaM2: Math.round(entry.areaM2),
    structureCount: entry.structures.size,
    rgb: round(srgb),
    hex: hex(srgb),
    luminance: Number(luminance(srgb).toFixed(4)),
  };
}
const elevatedByStructure = {};
for (const [id, { name, roles }] of [...asMappedByStructure].sort()) {
  elevatedByStructure[id] = { name, roles: {} };
  for (const [role, entry] of [...roles].sort()) {
    const srgb = entry.linear.map((v) => toSrgb(v / entry.areaM2));
    elevatedByStructure[id].roles[role] = { texturedAreaM2: Math.round(entry.areaM2), rgb: round(srgb), hex: hex(srgb), luminance: Number(luminance(srgb).toFixed(4)) };
  }
}
rmSync(work, { recursive: true, force: true });

const elevatedRoles = {};
for (const [role, list] of [...byRole].sort()) {
  const mean = [0, 1, 2].map((i) => list.reduce((sum, c) => sum + c[i], 0) / list.length);
  elevatedRoles[role] = {
    sampleCount: list.length,
    rgb: round(mean),
    hex: hex(mean),
    luminance: Number(luminance(mean).toFixed(4)),
  };
}

console.log(`bldg 外壁 ${walls.length} 枚  平均 ${hex(facadeMean)}  輝度 ${luminance(facadeMean).toFixed(3)}`);
console.log("分位  輝度    色");
for (const entry of facadePalette) console.log(`${String(entry.quantile).padStart(5)}  ${entry.luminance.toFixed(3)}  ${entry.hex}`);
console.log("\nbrid 面種ごと");
for (const [role, entry] of Object.entries(elevatedRoles)) {
  console.log(`  ${role.padEnd(28)} ${String(entry.sampleCount).padStart(3)}枚  ${entry.hex}  輝度${entry.luminance.toFixed(3)}`);
}
console.log("\nbrid 面種ごと（貼られている所を面積で重みづけ）");
for (const [role, entry] of Object.entries(elevatedRolesAsMapped)) {
  console.log(`  ${role.padEnd(28)} ${String(entry.texturedAreaM2).padStart(6)} m²  ${entry.hex}  輝度${entry.luminance.toFixed(3)}`);
}

const doc = {
  schemaVersion: "0.1.0",
  id: "REF-WRD-MODERN-SURFACE-TONE",
  displayName: "現代edition 面の色の実測（外壁・高架）",
  targetDate: "2025",
  status: "measured",
  purpose: "LOD1の押し出しで描く建物と、高架の色を、発明ではなく実測から決める。PLATEAUのLOD1と brid のジオメトリには色の情報が無いが、同じ回廊のLOD2には実写テクスチャがあるので、その平均色を代表色にする。",
  frame: "sRGB",
  sourceMasterId: "REF-GEO-PLATEAU-13113-2025",
  basis: "measured",
  method: {
    note: "テクスチャをmacOSの `sips` でPNGへ変換し `lib/png.mjs` で復号して測った。外壁は出荷済みLOD2のアトラスを壁の面に貼られた所だけ拾い、1棟1票（棟の中は面積で重みづけ、linearで平均）。高架の `roles` は1枚ごとの平均sRGBを1枚1票、`rolesAsMapped` は貼られた所を面積で重みづけた。画素は再符号化していない（測るだけ）。",
    measuredBy: "content/tamaden-1969/scripts/survey-modern-surface-tone.mjs",
    measuredAt: new Date().toISOString(),
    limitation: "テクスチャは渋谷区側（距離程 0–882 m）にしか無い。目黒区側が同じ色分布である保証は無く、そこは**この分布を当てはめている**——`derived` である。またLOD2のテクスチャは航空写真由来で、日陰や斜め入射を含む。したがってこれは『素材の反射率』ではなく『この街がPLATEAUでどう写っているか』の実測である。同じ画面にLOD2の建物が並ぶので、そろえる基準としてはこちらが正しい。",
  },
  facade: {
    note: "bldg LOD2 の壁の面に貼られた実写テクスチャ（2026-11-04 に測り直し。前は1枚の全画素の平均で、アトラスの余白により約4割暗く青みも強かった）。sampleCount は棟数。建物ごとの決定的なjitterでこの分位から1色を選ぶ。",
    sampleCount: walls.length,
    meanRgb: round(facadeMean),
    meanHex: hex(facadeMean),
    palette: facadePalette,
  },
  elevated: {
    note: "brid の面種ごと。テクスチャのファイル名に面種が入っているので分けられる。`OuterFloorSurface` が車道の路面、`OuterCeilingSurface` が桁の下面（常に日陰なので最も暗い）、`WallSurface` が桁の側面、`BridgeConstructionElement` が橋脚である。",
    roles: elevatedRoles,
    rolesAsMapped: {
      note: "面に貼られている画素だけを、面の実面積で重みづけて linear で平均した色（2026-10-07）。`roles` は画像の全画素の平均で、アトラスの余白を含むため暗い（床版で sRGB 0.28 に対しこちらは約0.38）。描画で写真の桁と並べて違和感が無いのはこちら。出荷済みの構造物パッケージのUVで測る。",
      roles: elevatedRolesAsMapped,
      byStructure: elevatedByStructure,
    },
  },
};
if (WRITE) {
  writeFileSync(OUT_PATH, `${JSON.stringify(doc, null, 2)}\n`, "utf8");
  console.log(`\nwrote ${OUT_PATH}`);
} else {
  console.log("\n--write を付けると annotation を書き込みます。");
}
