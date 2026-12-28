// デハ200形の力行の性能曲線を、運動モデル（runtime/tractionModel.ts）から描く。
//
// 描くのは、架線600 V・全界磁で抵抗を抜き切った最終段の引張力と1台の電流、P4 で
// 起動したときのカム軸20段の鋸歯、平坦・1%・3% の上りの走行抵抗、つり合い速度。
// モデルの数を変えたら描き直す（作業のノート（公開していない） が参照する）。
//
//   node content/tamaden-1969/scripts/plot-traction-curve.mjs
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as T from "../runtime/tractionModel.ts";

const out = process.argv[2] ?? fileURLToPath(new URL("../docs/areas/figures/traction-curve.svg", import.meta.url));
const W = 1000, H = 640, L = 70, Rm = 70, Tp = 60, B = 60;
const vMax = 80, fMax = 24, aMax = 400;
const x = (v) => L + (v / vMax) * (W - L - Rm);
const y = (f) => H - B - (f / fMax) * (H - Tp - B);
const ya = (a) => H - B - (a / aMax) * (H - Tp - B);
const path = (pts, fy) => pts.map(([v, f], i) => `${i ? "L" : "M"}${x(v).toFixed(1)},${fy(f).toFixed(1)}`).join(" ");
const mass = T.TRACTION_CONSTANTS.massKg, g = 9.80665;
const full = [], amps = [], res0 = [], res1 = [], res3 = [];
for (let v = 0; v <= vMax; v += 0.5) {
  const f = T.motorForceN(20, v) / 1000;
  if (f <= fMax) full.push([v, f]);
  const a = T.motorCurrentA(20, v);
  if (a <= aMax) amps.push([v, a]);
  const r = T.runningResistanceMs2(v) * mass / 1000;
  res0.push([v, r]); res1.push([v, r + mass * g * 0.01 / 1000]); res3.push([v, r + mass * g * 0.03 / 1000]);
}
// P4 start on level: the sawtooth actually followed
const s = T.createTractionState(); s.bcKpa = 0; const saw = [];
for (let t = 0; t < 120 && s.speedKmh < vMax; t += 0.02) { T.stepTraction(s, { notch: 4, brakeCommand: 0, emergency: false, gradePercent: 0, direction: 1 }, 0.02); if (s.tractionN > 0) saw.push([s.speedKmh, s.tractionN / 1000]); }
const balance = (() => { for (let v = 1; v < 120; v += 0.1) if (T.motorForceN(20, v) / 1000 < T.runningResistanceMs2(v) * mass / 1000) return v; })();
const rpmV = (rpm) => rpm / 60 / T.motorRps(1);
let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" font-family="Hiragino Sans, sans-serif" font-size="13"><rect width="100%" height="100%" fill="#fff"/>`;
svg += `<text x="${L}" y="28" font-size="17" font-weight="600">デハ200形 力行の性能曲線（モデル）：架線600 V・全界磁・P4</text>`;
svg += `<text x="${L}" y="47" fill="#555">磁化曲線は Richey 1915 の GE 3機種を定格点で割った形、定格は 275 V・160 A・1,500 rpm・1,880 kg（29.3 km/h）</text>`;
for (let v = 0; v <= vMax; v += 10) svg += `<line x1="${x(v)}" y1="${y(0)}" x2="${x(v)}" y2="${y(fMax)}" stroke="#eee"/><text x="${x(v)}" y="${y(0) + 18}" text-anchor="middle">${v}</text>`;
for (let f = 0; f <= fMax; f += 4) svg += `<line x1="${x(0)}" y1="${y(f)}" x2="${x(vMax)}" y2="${y(f)}" stroke="#eee"/><text x="${x(0) - 8}" y="${y(f) + 4}" text-anchor="end">${f}</text>`;
for (let a = 0; a <= aMax; a += 100) svg += `<text x="${x(vMax) + 8}" y="${ya(a) + 4}" fill="#b5651d">${a}</text>`;
svg += `<text x="${(L + W - Rm) / 2}" y="${H - 18}" text-anchor="middle">速度 km/h</text>`;
svg += `<text transform="translate(20 ${(Tp + H - B) / 2}) rotate(-90)" text-anchor="middle">引張力・抵抗 kN</text>`;
svg += `<text transform="translate(${W - 16} ${(Tp + H - B) / 2}) rotate(90)" text-anchor="middle" fill="#b5651d">電動機1台の電流 A（最終段）</text>`;
const vline = (v, label, color) => `<line x1="${x(v)}" y1="${y(0)}" x2="${x(v)}" y2="${y(fMax)}" stroke="${color}" stroke-dasharray="5 4"/><text x="${x(v) + 4}" y="${y(fMax) + 14}" fill="${color}">${label}</text>`;
svg += vline(40, "最高運転速度 40", "#c0392b");
svg += vline(rpmV(3000), `定格の2倍 3,000 rpm（${rpmV(3000).toFixed(1)}）`, "#7d3c98");
svg += `<path d="${path(saw, y)}" fill="none" stroke="#9db7d5" stroke-width="1.2"/>`;
svg += `<path d="${path(full, y)}" fill="none" stroke="#1f4e8c" stroke-width="2.5"/>`;
svg += `<path d="${path(amps, ya)}" fill="none" stroke="#b5651d" stroke-width="1.8" stroke-dasharray="6 3"/>`;
for (const [pts, label] of [[res0, "平坦の走行抵抗"], [res1, "1% の上り"], [res3, "3% の上り"]]) {
  svg += `<path d="${path(pts, y)}" fill="none" stroke="#444" stroke-width="1.3"/>`;
  const [v, f] = pts[pts.length - 1]; svg += `<text x="${x(v) - 4}" y="${y(f) - 6}" text-anchor="end" fill="#444">${label}</text>`;
}
svg += `<circle cx="${x(29.3)}" cy="${y(18.44)}" r="4" fill="#1f4e8c"/><text x="${x(29.3) + 8}" y="${y(18.44) - 6}" fill="#1f4e8c">1時間定格 18.4 kN・29.3 km/h（端子275 V）</text>`;
svg += `<circle cx="${x(balance)}" cy="${y(T.motorForceN(20, balance) / 1000)}" r="4" fill="#c0392b"/><text x="${x(balance) + 6}" y="${y(T.motorForceN(20, balance) / 1000) - 10}" fill="#c0392b">平坦のつり合い ${balance.toFixed(1)} km/h</text>`;
const lx = x(46), ly = y(17.5);
svg += `<rect x="${lx - 8}" y="${ly - 16}" width="300" height="62" fill="#fff" stroke="#ddd"/>`;
svg += `<line x1="${lx}" y1="${ly}" x2="${lx + 28}" y2="${ly}" stroke="#1f4e8c" stroke-width="2.5"/><text x="${lx + 34}" y="${ly + 4}">最終段（抵抗を抜き切り）の引張力</text>`;
svg += `<line x1="${lx}" y1="${ly + 18}" x2="${lx + 28}" y2="${ly + 18}" stroke="#9db7d5" stroke-width="1.5"/><text x="${lx + 34}" y="${ly + 22}">P4 起動の鋸歯（カム軸20段）</text>`;
svg += `<line x1="${lx}" y1="${ly + 36}" x2="${lx + 28}" y2="${ly + 36}" stroke="#b5651d" stroke-width="1.8" stroke-dasharray="6 3"/><text x="${lx + 34}" y="${ly + 40}">最終段の電流（1台）</text>`;
svg += `</svg>`;
writeFileSync(out, svg);
console.log(`wrote ${out}（平坦のつり合い ${balance.toFixed(1)} km/h）`);
