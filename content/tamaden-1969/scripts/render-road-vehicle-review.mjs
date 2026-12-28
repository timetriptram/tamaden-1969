// 道路の車の外形レビュー図。
//
// runtimeが使う `runtime/periodRoadVehicles.ts` の関数をそのまま呼び、型ごとに
// 側面・正面・平面を同じ縮尺の平行投影でSVGへ描く。形を検査用に再実装すると
// それ自体が二重定義になるので、ここでは描くだけにする（render-vehicle-views.mjs
// と同じ方針）。写真との並べ比べは個人調査用の画像を使うのでリポジトリに
// 入れず、このSVGだけを出す。
//
//   node content/tamaden-1969/scripts/render-road-vehicle-review.mjs

import { mkdir, writeFile } from "node:fs/promises";

import {
  ROAD_VEHICLE_ARCHETYPES,
  axlesOf,
  frontProfile,
  frontWindows,
  planOutlines,
  resolveVariant,
  sideProfile,
  sideWindows,
  tyreRadiusOf,
} from "../runtime/periodRoadVehicles.ts";

const PX = 60; // 1 m の幅（px）
const ROW_GAP = 70;
const COLUMN_GAP = 60;
const LEFT = 330;

const outputDirectory = new URL("../tests/views/road-vehicles/", import.meta.url);

const path = (points, map) => `M${points.map((point) => map(point).map((value) => value.toFixed(1)).join(" ")).join(" L")} Z`;

function row(vehicle, top, columns) {
  const { lengthM, widthM, heightM, wheelbaseM } = vehicle.dimensions;
  const base = top + heightM * PX;
  const parts = [];
  // 側面。前を左に。
  const sideX = LEFT;
  const side = ([x, z]) => [sideX + x * PX, base - z * PX];
  parts.push(`<path d="${path(sideProfile(vehicle), side)}" fill="#c9c6bd" stroke="#333" stroke-width="1.2"/>`);
  for (const window of sideWindows(vehicle)) parts.push(`<path d="${path(window, side)}" fill="#4b5a60"/>`);
  for (const axle of axlesOf(vehicle)) {
    const [cx, cy] = side([axle, tyreRadiusOf(vehicle)]);
    parts.push(`<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${(tyreRadiusOf(vehicle) * PX).toFixed(1)}" fill="#222"/>`);
  }
  if (vehicle.roofLamp) {
    const lamp = vehicle.roofLamp;
    const [x0, y0] = side([lamp.centerX - lamp.lengthM / 2, heightM + lamp.heightM]);
    parts.push(`<rect x="${x0.toFixed(1)}" y="${y0.toFixed(1)}" width="${(lamp.lengthM * PX).toFixed(1)}" height="${(lamp.heightM * PX).toFixed(1)}" fill="#e8e2c8" stroke="#333" stroke-width="1"/>`);
  }
  parts.push(`<line x1="${sideX}" y1="${base}" x2="${sideX + lengthM * PX}" y2="${base}" stroke="#999"/>`);
  // 正面。
  const frontX = columns.front + (widthM / 2) * PX;
  const front = ([y, z]) => [frontX + y * PX, base - z * PX];
  parts.push(`<path d="${path(frontProfile(vehicle), front)}" fill="#c9c6bd" stroke="#333" stroke-width="1.2"/>`);
  for (const window of frontWindows(vehicle)) parts.push(`<path d="${path(window, front)}" fill="#4b5a60"/>`);
  // 平面。前を左に。
  const planTop = top + (heightM * PX) / 2 - (widthM * PX) / 2;
  const plan = ([x, y]) => [columns.plan + x * PX, planTop + (widthM / 2 + y) * PX];
  const { body, roof } = planOutlines(vehicle);
  parts.push(`<path d="${path(body, plan)}" fill="#c9c6bd" stroke="#333" stroke-width="1.2"/>`);
  parts.push(`<path d="${path(roof, plan)}" fill="#b0ada4" stroke="#555" stroke-width="0.8"/>`);
  // 見出しと寸法。
  const label = [
    `<text x="16" y="${top + 16}" font-size="15" font-weight="bold">${vehicle.variantLabel ? `　└ 派生：${vehicle.variantLabel}` : vehicle.label}</text>`,
    `<text x="16" y="${top + 36}" font-size="12">${vehicle.variantLabel ? "上の型から屋根・後部・行灯だけを変える" : vehicle.representative}</text>`,
    `<text x="16" y="${top + 54}" font-size="12">全長${lengthM.toFixed(3)} 全幅${widthM.toFixed(3)}</text>`,
    `<text x="16" y="${top + 70}" font-size="12">全高${heightM.toFixed(3)} 軸距${wheelbaseM.toFixed(3)} m</text>`,
    `<text x="16" y="${top + 86}" font-size="11" fill="#666">寸法：${vehicle.dimensions.basis}</text>`,
  ];
  return { svg: [...label, ...parts].join("\n"), height: Math.max(heightM * PX, 96) };
}

export function buildBoard() {
  const maxLength = Math.max(...ROAD_VEHICLE_ARCHETYPES.map((vehicle) => vehicle.dimensions.lengthM));
  const maxWidth = Math.max(...ROAD_VEHICLE_ARCHETYPES.map((vehicle) => vehicle.dimensions.widthM));
  const columns = { front: LEFT + maxLength * PX + COLUMN_GAP };
  columns.plan = columns.front + maxWidth * PX + COLUMN_GAP;
  const width = columns.plan + maxLength * PX + 20;
  let top = 70;
  const rows = [];
  for (const base of ROAD_VEHICLE_ARCHETYPES) {
    for (const vehicle of [base, ...(base.variants ?? []).map((variant) => resolveVariant(base, variant.id))]) {
      const built = row(vehicle, top, columns);
      rows.push(built.svg);
      top += built.height + ROW_GAP;
    }
  }
  const scale = `<g><line x1="${LEFT}" y1="40" x2="${LEFT + 5 * PX}" y2="40" stroke="#000" stroke-width="2"/><text x="${LEFT + 5 * PX + 8}" y="44" font-size="12">5 m</text></g>`;
  const heads = [
    `<text x="16" y="30" font-size="18" font-weight="bold">B08-1 道路の車の型5種と派生2種（平行投影・全車同じ縮尺）</text>`,
    `<text x="${LEFT}" y="62" font-size="13">側面（前が左）</text>`,
    `<text x="${columns.front}" y="62" font-size="13">正面</text>`,
    `<text x="${columns.plan}" y="62" font-size="13">平面（前が左）。濃い面は屋根</text>`,
  ];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width.toFixed(0)}" height="${top.toFixed(0)}" viewBox="0 0 ${width.toFixed(0)} ${top.toFixed(0)}" font-family="Hiragino Sans, sans-serif">\n<rect width="100%" height="100%" fill="#fff"/>\n${[...heads, scale, ...rows].join("\n")}\n</svg>\n`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await mkdir(outputDirectory, { recursive: true });
  await writeFile(new URL("board.svg", outputDirectory), buildBoard());
  console.log("wrote tests/views/road-vehicles/board.svg");
}
