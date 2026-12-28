// 1969年の家の屋根の明るさを、空中写真（国土地理院「空中写真（1961〜1969年）」、白黒、約1 m/画素）から1棟ずつ測る。
//
//   node content/tamaden-1969/scripts/measure-roof-tones.mjs [--write]
//
// 屋根の外形を75%に縮めた四角の中を0.5 m おきに拾い、その真ん中の値（0〜255）を、棟の位置（cm）と組で書く。
// 縮めるのは、軒の影と隣の家を拾わないため。写真の無い所は書かない。
// 写真は玉川通りの拡幅工事の途中で、模型の家の場所がまだ更地や庭の所がある。輪郭の内と外の明るさを辺ごとに比べ、
// 屋根の縁が読めない棟は null（読めない）と書く。明るい地面を、明るい屋根と取り違えないため。
// 建物の位置を動かしたら走らせ直し、続けて build-runtime-historical-tiles.mjs で配る形にする。
// 写真の原本（reference/raw/maps）は手元だけにあり、配らない。
import { readFileSync, writeFileSync } from "node:fs";

import { luminanceAt } from "./lib/aerial-sampler.mjs";

const OUT = new URL("../reference/geospatial-derived/tamaden-roof-tones-v1.json", import.meta.url);
const { buildings } = JSON.parse(readFileSync(new URL("../../../public/tamaden-1969/buildings-runtime-v1.json", import.meta.url), "utf8"));
const INSET = 0.75;
const STEP_M = 0.5;
/** 輪郭の内（1〜1.8 m）と外（1.2〜2.2 m）の明るさの差が、これを超えた辺を、屋根の縁と見る。 */
const EDGE_STEP = 12;
/** 車道より明るい面は地面かもしれないので、3辺で外より明るく、中のむらも小さい棟だけを屋根と読む。 */
const BRIGHT_TONE = 135;
const BRIGHT_MAX_SPREAD = 16;

const median = (values) => values.sort((a, b) => a - b)[values.length >> 1];

const roofs = buildings.flatMap(([xCm, zCm, headingHalf, widthCm, depthCm]) => {
  const rad = (headingHalf / 2 / 180) * Math.PI;
  const hx = Math.sin(rad);
  const hz = -Math.cos(rad);
  const halfW = (widthCm / 200) * INSET;
  const halfD = (depthCm / 200) * INSET;
  const at = (u, v) => luminanceAt(xCm / 100 + hz * u + hx * v, zCm / 100 - hx * u + hz * v);
  const tones = [];
  for (let u = -halfW; u <= halfW; u += STEP_M) {
    for (let v = -halfD; v <= halfD; v += STEP_M) {
      const tone = at(u, v);
      if (tone !== null) tones.push(tone);
    }
  }
  if (!tones.length) return [];
  // 辺ごとの、内から外を引いた明るさ。端の15%は、隣の角を拾うので見ない。
  const w = widthCm / 200;
  const d = depthCm / 200;
  const edges = [[1, 0, w, d], [-1, 0, w, d], [0, 1, d, w], [0, -1, d, w]].map(([nu, nv, reach, half]) => {
    const strip = (offsets) => {
      const values = [];
      for (let t = -0.7 * half; t <= 0.7 * half; t += STEP_M) {
        for (const o of offsets) {
          const tone = at(nu * (reach + o) + (nu ? 0 : t), nv * (reach + o) + (nv ? 0 : t));
          if (tone !== null) values.push(tone);
        }
      }
      return values.length ? median(values) : NaN;
    };
    return strip([-1, -1.8]) - strip([1.2, 2.2]);
  });
  const tone = median(tones);
  const mean = tones.reduce((sum, v) => sum + v, 0) / tones.length;
  const spread = Math.sqrt(tones.reduce((sum, v) => sum + (v - mean) ** 2, 0) / tones.length);
  const readable = tone > BRIGHT_TONE
    ? edges.filter((step) => step > EDGE_STEP).length >= 3 && spread < BRIGHT_MAX_SPREAD
    : edges.filter((step) => Math.abs(step) > EDGE_STEP).length >= 2;
  return [[xCm, zCm, readable ? Math.round(tone) : null]];
});

const sorted = roofs.map((r) => r[2]).filter((tone) => tone !== null).sort((a, b) => a - b);
console.log(`${buildings.length} 棟のうち ${roofs.length} 棟を測り、${sorted.length} 棟で屋根の縁が読めた（うち車道より明るい屋根 ${sorted.filter((t) => t > BRIGHT_TONE).length} 棟）。明るさの5・25・50・75・95%点：${[0.05, 0.25, 0.5, 0.75, 0.95].map((q) => sorted[Math.floor(q * (sorted.length - 1))]).join("・")}`);

if (process.argv.includes("--write")) {
  writeFileSync(OUT, `${JSON.stringify({
    schemaVersion: "1.0.0",
    id: "tamaden-roof-tones-v1",
    provenance: {
      basis: "observed",
      source: "国土地理院 地理院タイル「空中写真（1961〜1969年）」（白黒、ズーム17）を参照して作成",
      note: "屋根の外形を75%に縮めた中の、写真の明るさの真ん中の値（0〜255）。null は、輪郭に屋根の縁が読めない棟（写真は玉川通りの拡幅工事の途中で、模型の家の場所がまだ更地や庭の所がある）。測ったのは写真の明るさで、材料と色は読めない。写真は撮った年と日の当たり方が場所で違い、切妻は日の当たる面と陰の面を合わせた値になる。",
    },
    fields: ["xCm", "zCm", "tone"],
    roofs,
  })}\n`);
}
