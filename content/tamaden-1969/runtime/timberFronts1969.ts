import * as THREE from "three";
import { bakedOrDrawn } from "./bakedTextures.ts";
import { detailFbm, detailNoise, seededRandom } from "./proceduralTextures.ts";

// 1969年の木造の店の、道に面した2階の正面。1軒ぶんを1枚（1列）に描き、仕上げと建具の違う列を並べて、
// 家ごとに1列を選ぶ（corridorFabric.ts）。
//
// 2026-12-24 まで、幅2.9 m の同じ絵（淡い漆喰と細かい格子の窓）を全部の家の横にくり返していた。作者「面が白
// ばかりなのは木造の板張りが多かった当時として違和感がある」「2階の建具がパターンすぎる」「みんな白くて均一」。
// 1軒を1枚で描くと、戸袋が片側だけにある、戸の1枚だけ開いている、といった左右で違う正面になる。
//
// 色は表示の色（sRGB）のまま描く。壁と窓で明るさが違うので、壁の色を棟の色で掛ける作り（看板建築）にすると、
// 焦茶の板の家で障子まで焦茶になる。

/** 絵の下端は2階の床の0.85 m 下（店先の庇の上）、上端は床から2.9 m（軒の下）。 */
export const TIMBER_FRONT_TILE_M = 3.75;
export const TIMBER_FRONT_BELOW_FLOOR_M = 0.85;
/** この幅（m）より狭い正面には狭い家の絵、広い正面には広い家の絵を貼る。 */
export const TIMBER_FRONT_WIDE_FROM_M = 4.9;

type Rgb = readonly [number, number, number];
type Behind = "shoji" | "dark" | "curtain" | "frosted" | "boards";
interface TimberFrontWindow {
  /** 正面の左端を0、右端を1とした位置。 */
  from: number;
  to: number;
  /** 2階の床からの高さ（m）。 */
  sillM: number;
  headM: number;
  sashes: number;
  /** ガラス戸1枚の割り：横の桟の位置（下から、0〜1）と、縦の桟の数。 */
  bars: number[];
  mullions: number;
  /** 腰板の高さ（戸の高さに対して）。 */
  kick: number;
  /** 下のこの割合が、明るいすりガラス（紙）。 */
  pale?: number;
  /** 戸の奥に見える物。左から順に、足りなければくり返す。 */
  behind: Behind[];
}
export interface TimberFront {
  name: string;
  /** 幅の狭い家（4.9 m 未満）の絵か、広い家の絵か。 */
  width: "narrow" | "wide";
  weight: number;
  wall: "lap" | "vertical" | "plaster";
  colour: Rgb;
  windows: TimberFrontWindow[];
  /** 戸袋（雨戸をしまう板の箱）：正面の左端を0とした範囲。 */
  shutterBoxes?: Array<[number, number]>;
  rail?: "wood" | "iron";
  /** 窓の上の小庇（霧除け）。 */
  hood?: boolean;
}

const css = ([r, g, b]: Rgb, k = 1, alpha = 1) => `rgba(${Math.round(r * k)},${Math.round(g * k)},${Math.round(b * k)},${alpha})`;

function drawTimberFront(context: CanvasRenderingContext2D, W: number, H: number, front: TimberFront, seed: number) {
  const spanM = front.width === "narrow" ? 3.9 : 5.6;
  const kx = W / spanM;
  const ky = H / TIMBER_FRONT_TILE_M;
  const rnd = (k: number) => seededRandom(seed * 97 + k);
  /** 床からの高さ（m）を画素に。 */
  const Y = (m: number) => H - (m + TIMBER_FRONT_BELOW_FLOOR_M) * ky;
  const rect = (x: number, y: number, w: number, h: number, style: string | CanvasGradient) => {
    context.fillStyle = style;
    context.fillRect(x, y, w, h);
  };
  const [r, g, b] = front.colour;

  // 壁の地。ほかの壁の絵と違い、α に粗さを入れない（焼いた大きさが1.6倍になり、αの小さい所の色も濁る）。
  const image = context.createImageData(W, H);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const patch = detailFbm(x / W, y / H, 4, seed) - 0.5;
      const run = detailNoise((x / W) * 26, (y / H) * 3, 26, seed + 5) - 0.5;
      const k = 1 + patch * (front.wall === "plaster" ? 0.22 : 0.34) + run * (front.wall === "plaster" ? 0.06 : 0.12);
      const at = (y * W + x) * 4;
      image.data[at] = r * k;
      image.data[at + 1] = g * k;
      image.data[at + 2] = b * k;
      image.data[at + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);

  if (front.wall === "lap") {
    // 下見板：板の幅15〜21 cm。1枚ずつ明るさが違い、重ねの下に影。押縁は約0.9 m おき。
    let y = H;
    for (let board = 0; y > 0; board += 1) {
      const h = (0.15 + rnd(board * 7) * 0.06) * ky;
      const tone = (rnd(board * 7 + 1) - 0.5) * 0.34;
      for (let x = 0; x < W; x += 24) {
        const local = tone + (detailNoise(x / 70 + board * 3.1, 0.5, 1e6, seed + 40) - 0.5) * 0.2;
        rect(x, y - h, 24, h, local > 0 ? `rgba(214,200,178,${local * 0.7})` : `rgba(14,11,8,${-local})`);
      }
      rect(0, y - 4, W, 4, "rgba(12,9,7,0.5)");
      rect(0, y - 5, W, 1, "rgba(220,208,186,0.14)");
      y -= h;
    }
    for (let x = 0.12 * kx, k = 0; x < W; x += (0.8 + rnd(k + 60) * 0.2) * kx, k += 1) {
      const w = 0.035 * kx;
      rect(x + w, 0, 2, H, "rgba(10,8,6,0.45)");
      rect(x, 0, w, H, css(front.colour, 1.22, 0.75));
    }
  } else if (front.wall === "vertical") {
    // 縦板張り：板の幅18〜24 cm、継ぎ目に押縁。
    for (let x = 0, k = 0; x < W; k += 1) {
      const w = (0.18 + rnd(k * 5) * 0.06) * kx;
      const tone = (rnd(k * 5 + 1) - 0.5) * 0.36;
      rect(x, 0, w, H, tone > 0 ? `rgba(214,200,178,${tone * 0.7})` : `rgba(14,11,8,${-tone})`);
      rect(x, 0, 0.03 * kx, H, css(front.colour, 1.2, 0.7));
      rect(x + 0.03 * kx, 0, 2, H, "rgba(10,8,6,0.5)");
      x += w;
    }
  } else {
    // 塗り壁：しみと、軒から垂れた雨の跡（毎階の筋にはしない。長さも濃さもまちまち）。
    for (let k = 0; k < 9; k += 1) {
      const x = rnd(k * 5 + 80) * W;
      const y = rnd(k * 5 + 81) * H;
      const radius = 30 + rnd(k * 5 + 82) * 90;
      const stain = context.createRadialGradient(x, y, 0, x, y, radius);
      stain.addColorStop(0, `rgba(58,48,36,${0.05 + rnd(k * 5 + 83) * 0.12})`);
      stain.addColorStop(1, "rgba(58,48,36,0)");
      rect(x - radius, y - radius, radius * 2, radius * 2, stain);
    }
    for (let k = 0; k < 7; k += 1) {
      const x = rnd(k * 4 + 130) * W;
      const length = (0.2 + rnd(k * 4 + 131) * 1.1) * ky;
      const run = context.createLinearGradient(0, 0, 0, length);
      run.addColorStop(0, `rgba(48,40,30,${0.08 + rnd(k * 4 + 132) * 0.14})`);
      run.addColorStop(1, "rgba(48,40,30,0)");
      rect(x, 0, 4 + rnd(k * 4 + 133) * 14, length, run);
    }
  }

  const wood: Rgb = front.wall === "plaster" ? [74, 60, 46] : [r * 0.72, g * 0.72, b * 0.72];
  const sash: Rgb = [92 + rnd(3) * 26, 76 + rnd(3) * 22, 58 + rnd(3) * 18];

  for (const window of front.windows) {
    const x0 = window.from * W;
    const x1 = window.to * W;
    const top = Y(window.headM);
    const bottom = Y(window.sillM);
    // 枠（鴨居・敷居・方立）と開口の陰。
    rect(x0 - 0.07 * kx, top - 0.1 * ky, x1 - x0 + 0.14 * kx, bottom - top + 0.17 * ky, css(wood));
    rect(x0, top, x1 - x0, bottom - top, "rgb(30,27,25)");
    const sashW = (x1 - x0) / window.sashes;
    for (let s = 0; s < window.sashes; s += 1) {
      const px = x0 + s * sashW;
      const stile = 0.045 * kx;
      const behind = window.behind[s % window.behind.length];
      const inner: [number, number, number, number] = [px + stile, top + 0.05 * ky, sashW - stile * 2, bottom - top - 0.1 * ky];
      const paper = 0.86 + rnd(s + 200) * 0.2;
      if (behind === "shoji") {
        rect(...inner, css([176, 168, 148], paper));
        context.fillStyle = "rgba(92,78,60,0.6)";
        for (let k = 1; k < 4; k += 1) context.fillRect(inner[0] + (k * inner[2]) / 4 - 0.7, inner[1], 1.6, inner[3]);
        for (let k = 1; k < 7; k += 1) context.fillRect(inner[0], inner[1] + (k * inner[3]) / 7 - 0.7, inner[2], 1.6);
      } else if (behind === "curtain") {
        const cloth: Rgb = rnd(s + 210) < 0.5 ? [168, 150, 122] : [138, 142, 132];
        rect(...inner, css(cloth, paper));
        for (let k = 0; k < 7; k += 1) rect(inner[0] + (k * inner[2]) / 7, inner[1], inner[2] / 16, inner[3], "rgba(40,34,26,0.22)");
      } else if (behind === "boards") {
        // 雨戸か板戸。
        rect(...inner, css([128, 116, 100], paper));
        for (let k = 0; k <= 4; k += 1) rect(inner[0] + (k * inner[2]) / 4, inner[1], 1.6, inner[3], "rgba(24,18,12,0.5)");
      } else if (behind === "frosted") {
        const pane = context.createLinearGradient(0, inner[1], 0, inner[1] + inner[3]);
        pane.addColorStop(0, "rgb(134,142,142)");
        pane.addColorStop(1, "rgb(98,104,104)");
        rect(...inner, pane);
      } else {
        const room = context.createLinearGradient(0, inner[1], 0, inner[1] + inner[3]);
        room.addColorStop(0, "rgb(70,76,80)");
        room.addColorStop(1, "rgb(42,42,42)");
        rect(...inner, room);
      }
      if (window.pale && behind !== "boards") rect(inner[0], bottom - window.pale * (bottom - top), inner[2], window.pale * (bottom - top), css([178, 176, 164], paper));
      // 鴨居の下の陰（ガラス戸は壁の面より引っ込む）。
      const shade = context.createLinearGradient(0, top, 0, top + 0.4 * ky);
      shade.addColorStop(0, "rgba(14,12,10,0.6)");
      shade.addColorStop(1, "rgba(14,12,10,0)");
      rect(px, top, sashW, 0.4 * ky, shade);
      // 戸の框と桟、腰板。引き違いの内側の戸は少し暗い。
      const tone = s % 2 === 0 ? 1 : 0.84;
      const frame = css(sash, tone);
      rect(px, top, stile, bottom - top, frame);
      rect(px + sashW - stile, top, stile, bottom - top, frame);
      rect(px, top, sashW, 0.045 * ky, frame);
      rect(px, bottom - 0.07 * ky, sashW, 0.07 * ky, frame);
      if (window.kick > 0) rect(px, bottom - window.kick * (bottom - top), sashW, window.kick * (bottom - top), css(sash, tone * 0.82));
      for (const bar of window.bars) rect(px, bottom - bar * (bottom - top) - 0.013 * ky, sashW, 0.026 * ky, frame);
      for (let m = 1; m <= window.mullions; m += 1) rect(px + (m * sashW) / (window.mullions + 1) - 0.012 * kx, top, 0.024 * kx, (bottom - top) * (1 - window.kick), frame);
      rect(px + sashW - 1, top, 2, bottom - top, "rgba(12,10,8,0.5)");
    }
    if (front.hood) {
      rect(x0 - 0.18 * kx, top - 0.24 * ky, x1 - x0 + 0.36 * kx, 0.08 * ky, css(wood, 1.2));
      rect(x0 - 0.18 * kx, top - 0.16 * ky, x1 - x0 + 0.36 * kx, 0.1 * ky, "rgba(12,10,8,0.45)");
    }
  }

  for (const [from, to] of front.shutterBoxes ?? []) {
    const window = front.windows[0];
    const x = from * W;
    const w = (to - from) * W;
    const top = Y(window.headM + 0.08);
    const h = Y(window.sillM - 0.06) - top;
    rect(x + w, top + 4, 5, h, "rgba(10,8,6,0.4)");
    rect(x, top, w, h, css(wood, front.wall === "plaster" ? 1.35 : 1.5));
    const boards = Math.max(3, Math.round(w / kx / 0.2));
    for (let k = 0; k <= boards; k += 1) rect(x + (k * w) / boards - 1, top, 2, h, "rgba(14,11,8,0.5)");
    rect(x, top, w, 0.05 * ky, css(wood, 1.1));
    rect(x, top + h - 0.05 * ky, w, 0.05 * ky, css(wood, 1.1));
  }

  if (front.rail) {
    const window = front.windows[0];
    const x0 = window.from * W - 0.05 * kx;
    const w = (window.to - window.from) * W + 0.1 * kx;
    const top = Y(window.sillM + 0.42);
    const base = Y(window.sillM - 0.04);
    const colour = front.rail === "wood" ? css(wood, 1.15) : "rgb(66,72,72)";
    rect(x0, top, w, (front.rail === "wood" ? 0.05 : 0.028) * ky, colour);
    rect(x0, base, w, 0.04 * ky, colour);
    const step = (front.rail === "wood" ? 0.3 : 0.12) * kx;
    for (let x = x0; x <= x0 + w; x += step) rect(x, top, (front.rail === "wood" ? 0.032 : 0.014) * kx, base - top, colour);
    if (front.rail === "wood") rect(x0, (top + base) / 2, w, 0.026 * ky, colour);
  }

  // 胴差し（階の境の横材）と、その下の幕板の陰。両端の柱。上は軒の影。
  rect(0, Y(0.02), W, 0.13 * ky, css(wood, 1.05));
  rect(0, Y(-0.11), W, 0.05 * ky, "rgba(12,10,8,0.4)");
  for (const x of [0, W - 0.1 * kx]) rect(x, 0, 0.1 * kx, H, css(wood, 1.05));
  const eaves = context.createLinearGradient(0, 0, 0, 0.75 * ky);
  eaves.addColorStop(0, "rgba(14,12,10,0.62)");
  eaves.addColorStop(1, "rgba(14,12,10,0)");
  rect(0, 0, W, 0.75 * ky, eaves);
}

export function createTimberFrontTexture(anisotropy: number, fronts: readonly TimberFront[]) {
  const texture = bakedOrDrawn("facade-detail-timber-front", () => {
    const W = 512;
    const H = 512;
    const sheet = document.createElement("canvas");
    sheet.width = W * fronts.length;
    sheet.height = H;
    const target = sheet.getContext("2d");
    const cell = document.createElement("canvas");
    cell.width = W;
    cell.height = H;
    const context = cell.getContext("2d", { willReadFrequently: true });
    if (!target || !context) throw new Error("Canvas 2D is unavailable");
    fronts.forEach((front, column) => {
      drawTimberFront(context, W, H, front, column + 1);
      target.putImageData(context.getImageData(0, 0, W, H), column * W, 0);
    });
    return sheet;
  });
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = anisotropy;
  return texture;
}
