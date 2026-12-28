// デハ200形の側扉のステップの断面を1コマ描く（SVG の部品）。寸法は runtime の機構から取り、ファイルには触らない。
// scripts/plot-door-step.mjs（記事の図）と、3D の画に並べる動画の両方が使う。
import { doorStepLinkage, doorStepPoseAt } from "../../runtime/deha200Door.ts";
import { BODY_MAX_HALF_WIDTH, DOOR_STEP_LINKAGE as K, DOOR_STEP_PANEL, bodySideXAt, doorStepBoardEdges } from "../../runtime/deha200Geometry.ts";

const { bottomY, topY } = doorStepBoardEdges();
const link = doorStepLinkage(bodySideXAt(bottomY), bottomY, bodySideXAt(topY), topY, BODY_MAX_HALF_WIDTH);
const S = 680;
/** 1コマに入れる範囲 [m]（車体の中心から外へ x、レール面から上へ y）と、1 m の画素。 */
export const STEP_SECTION = { x0: 0.5, x1: 1.19, yTop: 0.66, yLow: 0.22, scale: S, floorTop: 0.59, widest: BODY_MAX_HALF_WIDTH };
const { x0, x1, yTop, yLow, floorTop: FLOOR_TOP } = STEP_SECTION;
export const STEP_LEGEND = [["#7fb58b", "板（裾の外板）"], ["#c0522d", "吊り棒"], ["#5b7fa8", "受けの梁"], ["#777", "シリンダの棒"]];

/** 出具合 t（0＝しまった、1＝出た）の断面を、左上の角 (ox, oy) に描く。id は clipPath の名前。 */
export function stepSectionPanel(t, ox, oy, id) {
  let svg = "";
  const X = (x) => (ox + (x - x0) * S).toFixed(1), Y = (y) => (oy + (yTop - y) * S).toFixed(1);
  const line = (pts, close) => pts.map(([x, y], n) => `${n ? "L" : "M"}${X(x)},${Y(y)}`).join(" ") + (close ? "Z" : "");
  const skin = (a, b) => Array.from({ length: 25 }, (_, n) => { const y = a + ((b - a) * n) / 24; return [bodySideXAt(y), y]; });
  const p = doorStepPoseAt(link, t);
  // 部品は床の奥へ続くので、コマの左の端で切る
  svg += `<clipPath id="${id}"><rect x="${X(x0)}" y="${Y(yTop)}" width="${((x1 - x0) * S).toFixed(1)}" height="${((yTop - yLow) * S).toFixed(1)}"/></clipPath><g clip-path="url(#${id})">`;
  // 車体のいちばん広い所の真下
  svg += `<path d="M${X(BODY_MAX_HALF_WIDTH)},${Y(yTop)}V${Y(yLow)}" stroke="#bbb" stroke-dasharray="6 5"/>`;
  // 床と外板（板の入る穴の上と下）
  svg += `<rect x="${X(x0)}" y="${Y(FLOOR_TOP)}" width="${((bodySideXAt(FLOOR_TOP) - x0) * S).toFixed(1)}" height="${((FLOOR_TOP - K.bayCeilingY) * S).toFixed(1)}" fill="#d9d4c8"/>`;
  svg += `<path d="${line(skin(DOOR_STEP_PANEL.topY, FLOOR_TOP))}" fill="none" stroke="#3f7a4d" stroke-width="5"/>`;
  // 案内・レール・シリンダの棒
  const gx = link.pivotStowedX - K.guide.outerFromPivot;
  svg += `<rect x="${X(gx - K.guide.length)}" y="${Y(link.pivotY + K.guide.height / 2)}" width="${K.guide.length * S}" height="${K.guide.height * S}" fill="#eee" stroke="#aaa"/>`;
  const railOffset = K.crosshead.height / 2 + K.railThickness / 2 + 0.002, railEnd = link.crossheadStowedX + link.stroke + K.crosshead.length / 2 + 0.01;
  for (const sign of [-1, 1]) svg += `<path d="${line([[x0, K.railY + sign * railOffset], [railEnd, K.railY + sign * railOffset]])}" stroke="#aaa" stroke-width="${(K.railThickness * S).toFixed(1)}"/>`;
  svg += `<path d="${line([[x0, K.railY], [p.crosshead[0], K.railY]])}" stroke="#777" stroke-width="6"/>`;
  // 受け梁
  svg += `<path d="${line([[Math.max(x0, p.pivot[0] - K.beam.length), link.pivotY], [p.pivot[0], link.pivotY]])}" stroke="#5b7fa8" stroke-width="${(K.beam.height * S * 0.7).toFixed(1)}"/>`;
  // 板：しまった姿の外板の面を、板の軸のピンのまわりに回して運ぶ
  const turn = p.angle - link.stowedAngle, c = Math.cos(turn), s = Math.sin(turn);
  const board = skin(bottomY, topY).map(([x, y]) => { const dx = x - link.pivotStowedX, dy = y - link.pivotY; return [p.pivot[0] + dx * c - dy * s, p.pivot[1] + dx * s + dy * c]; });
  svg += `<path d="${line(board, true)}" fill="#7fb58b" stroke="#2f6a3d" stroke-width="2.5" stroke-linejoin="round"/>`;
  // 板の裏の金具（板の面から、板に直角にピンまで）
  const nx = -Math.sin(p.angle) * K.pinHeight, ny = Math.cos(p.angle) * K.pinHeight;
  for (const q of [p.hangerPin, p.pivot]) svg += `<path d="${line([q, [q[0] - nx, q[1] - ny]])}" stroke="#2f6a3d" stroke-width="7"/>`;
  // 吊り棒とピン
  svg += `<path d="${line([p.crosshead, p.hangerPin])}" stroke="#c0522d" stroke-width="7" stroke-linecap="round"/>`;
  for (const q of [p.crosshead, p.hangerPin, p.pivot]) svg += `<circle cx="${X(q[0])}" cy="${Y(q[1])}" r="6.5" fill="#fff" stroke="#333" stroke-width="2.5"/>`;
  svg += `</g>`;
  const hangerMm = Math.round(Math.hypot(p.crosshead[0] - p.hangerPin[0], p.crosshead[1] - p.hangerPin[1]) * 1000);
  return { svg, hangerMm, angleDeg: Math.round((p.angle * 180) / Math.PI) };
}
