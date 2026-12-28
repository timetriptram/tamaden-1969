// デハ200形の側扉のステップの断面図（しまった姿・途中・出た姿）を、機構の寸法から描く。
//
// 板の角度は「吊り棒の長さが変わらない」から解いた値で、絵のために置いた線は無い。資料の図をなぞった物でもない。
// 寸法を変えたら描き直す。notes/moving-parts.md の図と動画は、
// これと同じ断面（lib/door-step-section.mjs）を、同じ姿の 3D の画に並べた物。
//
//   node content/tamaden-1969/scripts/plot-door-step.mjs
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { STEP_LEGEND, STEP_SECTION as R, stepSectionPanel } from "./lib/door-step-section.mjs";

const out = process.argv[2] ?? fileURLToPath(new URL("../docs/areas/figures/door-step-section.svg", import.meta.url));
const PW = 500, W = PW * 3 + 20, H = 480, TOP = 90;
let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Hiragino Sans, sans-serif" font-size="16" fill="#333"><rect width="100%" height="100%" fill="#fff"/>`;
[["しまった姿", 0], ["途中", 0.5], ["出た姿", 1]].forEach(([title, t], i) => {
  const ox = 40 + i * PW;
  const panel = stepSectionPanel(t, ox, TOP, `panel${i}`);
  svg += panel.svg + `<text x="${ox}" y="44" font-size="22" font-weight="600">${title}</text>`;
  svg += `<text x="${ox}" y="68" font-size="15" fill="#c0522d">吊り棒 ${panel.hangerMm} mm・板の傾き ${panel.angleDeg}°</text>`;
});
svg += `<text x="40" y="${TOP + (R.yTop - R.floorTop - 0.014) * R.scale}">床</text>`;
svg += `<text x="${40 + 2 * PW + (R.widest - R.x0) * R.scale - 8}" y="${TOP + (R.yTop - 0.625) * R.scale}" text-anchor="end" font-size="14" fill="#777">車体のいちばん広い所</text>`;
STEP_LEGEND.forEach(([color, name], n) => { const x = 40 + n * 200; svg += `<rect x="${x}" y="${H - 28}" width="26" height="12" fill="${color}"/><text x="${x + 34}" y="${H - 16}">${name}</text>`; });
writeFileSync(out, svg + "</svg>\n");
console.log(out);
