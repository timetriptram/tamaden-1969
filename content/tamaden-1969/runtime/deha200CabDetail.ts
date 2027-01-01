import * as THREE from "three";
import { bakedOrDrawn, hasBakedTexture } from "./bakedTextures.ts";
import { withRecipe } from "./frozenTree.ts";

/*
 * 運転台の細部（計器盤の塗装・継ぎ目・ねじ、圧力計の文字板、銘板、ボタン、
 * 主幹制御器の上面の鋳出し、ブレーキ弁の台の塗装と錆）を1枚の絵（アトラス）に
 * 描き、1つの材質で描く。部品ごとに材質を分けるとdraw callが増えるので、
 * 色・粗さ・金属感はすべて絵の側で分ける（粗さはG、金属感はBのチャンネル）。
 *
 * 色は作者が撮った保存車の写真1（運転台、2026-10-07）から、光の当たり方を見て決めた。
 * 黄色いステッカーとブレーキ弁の把手の虎柄テープは博物館で付けたもので、1969年の
 * 姿には描かない。canvasの無い所（node:test）では、絵の無い灰色の材質になる。
 */

const SIZE = 2048;

type Rect = { x: number; y: number; w: number; h: number };

/** アトラスの区画（canvasの画素、上が0）。 */
export const CAB_ATLAS = {
  window: { x: 0, y: 0, w: 512, h: 288 },
  needleWhite: { x: 0, y: 288, w: 64, h: 64 },
  needleRed: { x: 64, y: 288, w: 64, h: 64 },
  masterTop: { x: 512, y: 0, w: 512, h: 384 },
  valveCover: { x: 1024, y: 0, w: 512, h: 352 },
  nameplateSmall: { x: 1536, y: 128, w: 128, h: 64 },
  nameplateLong: { x: 1664, y: 128, w: 256, h: 64 },
  socket: { x: 1792, y: 0, w: 128, h: 128 },
  ringButton: { x: 1920, y: 0, w: 128, h: 128 },
  ringButtonDark: { x: 128, y: 288, w: 128, h: 128 },
  whiteDisc: { x: 1920, y: 192, w: 128, h: 128 },
  leftPlate: { x: 1536, y: 224, w: 256, h: 128 },
  panelSkin: { x: 0, y: 1280, w: 1568, h: 768 },
  valveColumn: { x: 0, y: 1024, w: 128, h: 256 },
  chrome: { x: 128, y: 1024, w: 64, h: 64 },
  copper: { x: 192, y: 1024, w: 64, h: 64 },
  brass: { x: 320, y: 1024, w: 64, h: 64 },
  steel: { x: 384, y: 1024, w: 64, h: 64 },
  bolt: { x: 448, y: 1024, w: 64, h: 64 },
  rust: { x: 512, y: 1024, w: 64, h: 64 },
  black: { x: 576, y: 1024, w: 64, h: 64 },
  paint: { x: 640, y: 1024, w: 64, h: 64 },
  coverPaint: { x: 704, y: 1024, w: 64, h: 64 },
  frame: { x: 960, y: 1024, w: 64, h: 64 },
  greenStrip: { x: 1024, y: 1024, w: 64, h: 64 },
  openerCast: { x: 1088, y: 1024, w: 256, h: 128 },
  noSmoking: { x: 1344, y: 1024, w: 256, h: 128 },
  standPaint: { x: 1600, y: 1024, w: 64, h: 64 },
  panelPaint: { x: 1664, y: 1024, w: 64, h: 64 },
  overheadWindow: { x: 1728, y: 1024, w: 64, h: 64 },
  letterMae: { x: 768, y: 1024, w: 64, h: 64 },
  letterDan: { x: 832, y: 1024, w: 64, h: 64 },
  letterUshiro: { x: 896, y: 1024, w: 64, h: 64 },
} satisfies Record<string, Rect>;

export type CabAtlasRegion = keyof typeof CAB_ATLAS;

/** 区画の、UVでの範囲。縁から1画素内側（隣の区画がにじまないように）。 */
function uvRect(name: CabAtlasRegion) {
  const r = CAB_ATLAS[name];
  return {
    u0: (r.x + 1) / SIZE,
    u1: (r.x + r.w - 1) / SIZE,
    vTop: 1 - (r.y + 1) / SIZE,
    vBottom: 1 - (r.y + r.h - 1) / SIZE,
  };
}

/** geometryの0〜1のUVを区画へ写す（円・板・円柱の上面など）。 */
export function fitUv<T extends THREE.BufferGeometry>(geometry: T, name: CabAtlasRegion) {
  const r = uvRect(name);
  const uv = geometry.getAttribute("uv");
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, r.u0 + uv.getX(i) * (r.u1 - r.u0), r.vBottom + uv.getY(i) * (r.vTop - r.vBottom));
  }
  uv.needsUpdate = true;
  return geometry;
}

/** 区画の真ん中の1点のUV。 */
export function solidUvAt(name: CabAtlasRegion): [number, number] {
  const r = uvRect(name);
  return [(r.u0 + r.u1) / 2, (r.vTop + r.vBottom) / 2];
}

/** 区画の真ん中の1点だけを使う（一様な色・質感の部品）。 */
export function solidUv<T extends THREE.BufferGeometry>(geometry: T, name: CabAtlasRegion) {
  const r = uvRect(name);
  const u = (r.u0 + r.u1) / 2;
  const v = (r.vTop + r.vBottom) / 2;
  let uv = geometry.getAttribute("uv") as THREE.BufferAttribute | undefined;
  if (!uv) {
    uv = new THREE.Float32BufferAttribute(new Float32Array(geometry.getAttribute("position").count * 2), 2);
    geometry.setAttribute("uv", uv);
  }
  for (let i = 0; i < uv.count; i++) uv.setXY(i, u, v);
  uv.needsUpdate = true;
  return geometry;
}

/**
 * 上を向いた面は、平面の位置（x, z）を区画へ写す（区画の上がz0＝奥）。
 * それ以外の面（側面）は sideName の一様な色にする。
 */
export function planUv<T extends THREE.BufferGeometry>(geometry: T, name: CabAtlasRegion, bounds: { x0: number; x1: number; z0: number; z1: number }, sideName: CabAtlasRegion) {
  const r = uvRect(name);
  const side = uvRect(sideName);
  const position = geometry.getAttribute("position");
  const normal = geometry.getAttribute("normal");
  const uv = geometry.getAttribute("uv");
  for (let i = 0; i < position.count; i++) {
    if (normal.getY(i) > 0.5) {
      const s = (position.getX(i) - bounds.x0) / (bounds.x1 - bounds.x0);
      const t = (position.getZ(i) - bounds.z0) / (bounds.z1 - bounds.z0);
      uv.setXY(i, r.u0 + s * (r.u1 - r.u0), r.vTop - t * (r.vTop - r.vBottom));
    } else {
      uv.setXY(i, (side.u0 + side.u1) / 2, (side.vTop + side.vBottom) / 2);
    }
  }
  uv.needsUpdate = true;
  return geometry;
}

/**
 * 計器盤の鋼板の塗装の区画が覆う範囲。鋼板を平らに伸ばした座標で持つ：横は x、縦は station で、
 * 奥で折れ上がる立ち上がりは、折れの始まりから板に沿った長さだけ station を奥（小さい方）へ延ばす。
 * 縦と横は同じ縮尺（区画 1568×768 画素、1 m が約 1650 画素）。前は x 0.87 m を 2048 画素、station
 * 0.65 m を 512 画素に割り当てていて、絵が前後に約3倍に伸び（ねじの頭が長円）、立ち上がりは station が
 * ほとんど変わらないので、斑の1つが帯いっぱいの暗い輪に引き伸ばされていた（2026-12-22 作者「左端と上の端の
 * 色が歪み」）。x の右の端は車体の中心（板の右の端）。
 */
export const PANEL_SKIN_BOUNDS = { x0: -0.95, x1: 0, s0: 0, s1: 0.4655 };

/** 計器盤の鋼板の上の点（x と、平らに伸ばした station）を、塗装の区画のUVへ。 */
export function panelSkinUv(x: number, station: number): [number, number] {
  const r = uvRect("panelSkin");
  const b = PANEL_SKIN_BOUNDS;
  const s = (x - b.x0) / (b.x1 - b.x0);
  const t = (station - b.s0) / (b.s1 - b.s0);
  return [r.u0 + s * (r.u1 - r.u0), r.vTop - t * (r.vTop - r.vBottom)];
}

/**
 * 鋳出しの字（端末の書体に依らないよう線で描く）。1×1の枠の中の折れ線。
 * 主幹制御器の上面の「断」と、縁の逆転器の「前・断・後」に使う。
 */
const GLYPHS: Record<"mae" | "dan" | "ushiro", Array<Array<[number, number]>>> = {
  dan: [
    [[0.08, 0.12], [0.08, 0.9], [0.46, 0.9]],
    [[0.15, 0.45], [0.42, 0.45]],
    [[0.28, 0.14], [0.28, 0.8]],
    [[0.17, 0.24], [0.21, 0.35]],
    [[0.39, 0.24], [0.35, 0.35]],
    [[0.27, 0.5], [0.15, 0.72]],
    [[0.29, 0.5], [0.42, 0.68]],
    [[0.9, 0.1], [0.58, 0.24]],
    [[0.58, 0.24], [0.57, 0.62], [0.5, 0.92]],
    [[0.58, 0.5], [0.96, 0.5]],
    [[0.79, 0.5], [0.79, 0.96]],
  ],
  mae: [
    [[0.3, 0.06], [0.37, 0.17]],
    [[0.7, 0.06], [0.63, 0.17]],
    [[0.08, 0.26], [0.92, 0.26]],
    [[0.2, 0.95], [0.2, 0.39], [0.52, 0.39], [0.52, 0.92], [0.45, 0.88]],
    [[0.2, 0.56], [0.52, 0.56]],
    [[0.2, 0.73], [0.52, 0.73]],
    [[0.69, 0.42], [0.69, 0.76]],
    [[0.87, 0.36], [0.87, 0.95], [0.79, 0.9]],
  ],
  ushiro: [
    [[0.27, 0.07], [0.07, 0.27]],
    [[0.29, 0.31], [0.05, 0.56]],
    [[0.18, 0.45], [0.18, 0.96]],
    [[0.56, 0.05], [0.43, 0.19], [0.66, 0.2]],
    [[0.64, 0.12], [0.44, 0.36], [0.8, 0.33]],
    [[0.75, 0.27], [0.82, 0.37]],
    [[0.62, 0.45], [0.42, 0.68]],
    [[0.6, 0.48], [0.86, 0.48], [0.62, 0.74]],
    [[0.52, 0.6], [0.94, 0.95]],
  ],
};

function drawGlyph(ctx: CanvasRenderingContext2D, glyph: Array<Array<[number, number]>>, cx: number, cy: number, h: number) {
  ctx.lineWidth = h * 0.11;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const stroke of glyph) {
    ctx.beginPath();
    stroke.forEach(([sx, sy], i) => {
      const X = cx + (sx - 0.5) * h;
      const Y = cy + (sy - 0.5) * h;
      if (i === 0) ctx.moveTo(X, Y); else ctx.lineTo(X, Y);
    });
    ctx.stroke();
  }
}

type CastMark = { at: [number, number]; degrees: number; length: number; width: number };

type CastMarks = {
  /** 主幹制御器の蓋の平面（作者が撮った保存車の写真1の単位、軸が原点、+yが運転士側）。 */
  capRect: [number, number, number, number];
  rim: number;
  /** 鋳出しの印：中心、軸から見た向き（上から見て時計回り、0が前）、放射の向きの長さと幅。 */
  notchMarks: CastMark[];
  dan: CastMark;
  logoAt: [number, number];
};

type ValveCoverPlan = { left: number; right: number; north: number; south: number };

type PanelMarks = {
  screws: Array<[number, number]>;
  /** ねじ止めの板（x0, station0, x1, station1）。メーター板と右の細い板（1999年の写真）。 */
  plates: Array<[number, number, number, number]>;
  /** 継ぎ目の線（x, station）。窓のV字に沿って斜めに走る。 */
  seamLine: Array<[number, number]>;
  /** 上の板の縦の継ぎ目（x と、窓の下の縁から継ぎ目までの station）。 */
  verticalSeam: [number, number, number];
  peelAt: [number, number];
};

/** 本物の2D canvasか（testの簡単な代わりでは描かない）。 */
function canDraw(context: CanvasRenderingContext2D | null): context is CanvasRenderingContext2D {
  return !!context && typeof context.save === "function" && typeof context.createRadialGradient === "function" && typeof context.ellipse === "function";
}

/** 角の丸い四角の道（roundRectの無い端末でも描けるように）。 */
function roundedRect(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

/** 再現できる乱数（描くたびに同じ汚れ）。 */
function random(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function rmStyle(roughness: number, metalness: number) {
  return `rgb(0, ${Math.round(roughness * 255)}, ${Math.round(metalness * 255)})`;
}

/**
 * アトラスの材質。canvasがあれば色と粗さ・金属感の絵を描く。
 */
export function createCabAtlasMaterial(marks: { master: CastMarks; valve: ValveCoverPlan; panel: PanelMarks }, anisotropy = 4) {
  const material = new THREE.MeshStandardMaterial({ color: 0x9a9894, roughness: 0.6, metalness: 0.2 });
  material.name = "deha200-interior-cab-detail";
  if (typeof document === "undefined") return material;
  // 色と粗さ・金属感は同じ手順で一緒に描く。焼いてあれば描かない（bakedTextures.ts）。
  let canvases: { color: HTMLCanvasElement; rm: HTMLCanvasElement } | null | undefined;
  const draw = () => (canvases === undefined ? (canvases = drawCabAtlas(marks)) : canvases);
  const blank = () => document.createElement("canvas");
  if (!hasBakedTexture("cab-atlas") && !draw()) return material;
  const map = withRecipe(bakedOrDrawn("cab-atlas", () => draw()?.color ?? blank()), "cab-atlas", "map", marks);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = anisotropy;
  const rm = withRecipe(bakedOrDrawn("cab-atlas-roughness-metalness", () => draw()?.rm ?? blank()), "cab-atlas", "roughnessMap", marks);
  rm.anisotropy = anisotropy;
  material.color.set(0xffffff);
  material.map = map;
  material.roughnessMap = rm;
  material.metalnessMap = rm;
  material.roughness = 1;
  material.metalness = 1;
  // 縁の字の板は、字の外を抜く。
  material.alphaTest = 0.5;
  return material;
}

/**
 * 計器の文字板は、運転台の atlas から分けた別の絵（cab-dials）に描き、別の材質で描く。
 * 黒い地の暗いぼかしは ETC1S では同心円の段になるので、この絵だけ UASTC で焼く。残りの
 * atlas は ETC1S（2026-11-09 作者が選んだ。初回の転送量を上限の内に戻すため。atlas が
 * 576 KB だったのが、文字板の絵と残りで約 250 KB）。文字板は一様に艶のある黒（粗さ 0.3）。
 */
const DIAL_SIZE = { w: 1024, h: 512 };
export const CAB_DIAL_ATLAS = {
  // 計器の文字板（ で文字が読める大きさ、2026-11-08）。針は別の部品（cabGaugeNeedles）。
  dialLeft: { x: 0, y: 0, w: 512, h: 512 },
  dialRight: { x: 512, y: 0, w: 512, h: 512 },
} satisfies Record<string, Rect>;

/** geometry の0〜1のUVを文字板の絵の区画へ写す。 */
export function fitDialUv<T extends THREE.BufferGeometry>(geometry: T, name: keyof typeof CAB_DIAL_ATLAS) {
  const r = CAB_DIAL_ATLAS[name];
  const [u0, u1] = [(r.x + 1) / DIAL_SIZE.w, (r.x + r.w - 1) / DIAL_SIZE.w];
  const [vTop, vBottom] = [1 - (r.y + 1) / DIAL_SIZE.h, 1 - (r.y + r.h - 1) / DIAL_SIZE.h];
  const uv = geometry.getAttribute("uv");
  for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + uv.getX(i) * (u1 - u0), vBottom + uv.getY(i) * (vTop - vBottom));
  uv.needsUpdate = true;
  return geometry;
}

/** 文字板の材質。canvas が無い所（node:test）では絵の無い黒になる。 */
export function createCabDialMaterial(anisotropy = 4) {
  const material = new THREE.MeshStandardMaterial({ color: 0x151517, roughness: 0.3, metalness: 0 });
  material.name = "deha200-interior-cab-dials";
  if (typeof document === "undefined") return material;
  const draw = () => {
    const canvas = document.createElement("canvas");
    canvas.width = DIAL_SIZE.w;
    canvas.height = DIAL_SIZE.h;
    const c = canvas.getContext("2d");
    if (canDraw(c)) {
      drawDial(c, CAB_DIAL_ATLAS.dialLeft);
      drawDial(c, CAB_DIAL_ATLAS.dialRight);
    }
    return canvas;
  };
  const map = withRecipe(bakedOrDrawn("cab-dials", draw), "cab-dials");
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = anisotropy;
  material.color.set(0xffffff);
  material.map = map;
  return material;
}

function drawCabAtlas(marks: { master: CastMarks; valve: ValveCoverPlan; panel: PanelMarks }) {
  const colorCanvas = document.createElement("canvas");
  const rmCanvas = document.createElement("canvas");
  colorCanvas.width = colorCanvas.height = rmCanvas.width = rmCanvas.height = SIZE;
  const c = colorCanvas.getContext("2d");
  const m = rmCanvas.getContext("2d");
  if (!canDraw(c) || !canDraw(m)) return null;
  m.fillStyle = rmStyle(0.6, 0);
  m.fillRect(0, 0, SIZE, SIZE);
  drawPatches(c, m);
  fillRegion(c, m, CAB_ATLAS.needleWhite, "#eeebe2", 0.4, 0);
  fillRegion(c, m, CAB_ATLAS.needleRed, "#c4352b", 0.4, 0);
  drawMasterTop(c, m, marks.master);
  drawValveCover(c, m, marks.valve);
  drawWindow(c, m);
  drawNameplate(c, m, CAB_ATLAS.nameplateSmall, 1);
  drawNameplate(c, m, CAB_ATLAS.nameplateLong, 2);
  drawSocket(c, m);
  drawRingButton(c, m);
  drawWhiteDisc(c, m);
  drawLeftPlate(c, m);
  drawPanelSkin(c, m, marks.panel);
  drawValveColumn(c, m);
  drawRimLetters(c, m);
  drawNoSmoking(c, m);
  return { color: colorCanvas, rm: rmCanvas };
}

/** 細かな斑と傷。明るさをわずかに揺らす。 */
function mottle(c: CanvasRenderingContext2D, r: Rect, seed: number, count: number, size: number, light: string, dark: string, alpha: number) {
  const rnd = random(seed);
  c.save();
  c.beginPath();
  c.rect(r.x, r.y, r.w, r.h);
  c.clip();
  for (let i = 0; i < count; i++) {
    c.globalAlpha = alpha * (0.3 + rnd() * 0.7);
    c.fillStyle = rnd() < 0.5 ? light : dark;
    const radius = size * (0.3 + rnd());
    c.beginPath();
    c.ellipse(r.x + rnd() * r.w, r.y + rnd() * r.h, radius, radius * (0.4 + rnd() * 0.8), rnd() * Math.PI, 0, Math.PI * 2);
    c.fill();
  }
  c.restore();
}

function scratches(c: CanvasRenderingContext2D, r: Rect, seed: number, count: number, length: number, color: string, alpha: number) {
  const rnd = random(seed);
  c.save();
  c.beginPath();
  c.rect(r.x, r.y, r.w, r.h);
  c.clip();
  c.strokeStyle = color;
  c.lineWidth = 0.8;
  for (let i = 0; i < count; i++) {
    c.globalAlpha = alpha * (0.3 + rnd() * 0.7);
    const x = r.x + rnd() * r.w;
    const y = r.y + rnd() * r.h;
    const a = rnd() * Math.PI;
    const l = length * (0.3 + rnd());
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
    c.stroke();
  }
  c.restore();
}

function fillRegion(c: CanvasRenderingContext2D, m: CanvasRenderingContext2D, r: Rect, color: string, roughness: number, metalness: number) {
  c.fillStyle = color;
  c.fillRect(r.x, r.y, r.w, r.h);
  m.fillStyle = rmStyle(roughness, metalness);
  m.fillRect(r.x, r.y, r.w, r.h);
}

function drawPatches(c: CanvasRenderingContext2D, m: CanvasRenderingContext2D) {
  const A = CAB_ATLAS;
  fillRegion(c, m, A.chrome, "#cfd0d4", 0.18, 1);
  fillRegion(c, m, A.copper, "#a06a42", 0.42, 0.9);
  // 窓開け（腕・蝶番・台・ピン）：鋳物の上をまわりの壁と同じ灰で塗ってある（写真、
  // 2026-11-09 作者「塗装の質感を周囲と合わせて」）。色・粗さは運転台の壁（colors.cabGrey、0.74）、
  // 金属の照りは出さない。塗りの薄いむらだけ残す。
  fillRegion(c, m, A.openerCast, "#9e9b87", 0.74, 0.04);
  mottle(c, A.openerCast, 17, 120, 10, "#a7a48f", "#95927f", 0.25);
  fillRegion(c, m, A.brass, "#cfa154", 0.36, 0.9);
  fillRegion(c, m, A.steel, "#6d6a65", 0.55, 0.7);
  fillRegion(c, m, A.bolt, "#55524c", 0.5, 0.8);
  fillRegion(c, m, A.rust, "#3e2a1b", 0.88, 0.2);
  mottle(c, A.rust, 12, 40, 5, "#6b4528", "#1d130b", 0.6);
  fillRegion(c, m, A.black, "#0b0b0b", 0.9, 0);
  fillRegion(c, m, A.paint, "#a9a7a2", 0.62, 0.04);
  fillRegion(c, m, A.coverPaint, "#9ba0a5", 0.6, 0.06);
  // 主幹制御器の胴（作者が撮った保存車の写真7で壁の0.66、REF-VEH-DEHA200-INTERIOR-LAYOUT colors.standGrey）。
  fillRegion(c, m, A.standPaint, "#9b9ea0", 0.66, 0.04);
  // 計器盤と同じ塗装（メーターの縁・穴の壁、2026-10-30 作者「同色にして溶け込ませて」）。
  fillRegion(c, m, A.panelPaint, "#919494", 0.6, 0.04);
  // 頭の上の灰の箱の窓と札（2027-01-02 作者「まどのいろはどうなのか？」）：黒でなく、くすんだ濃い茶。箱の面との明るさの比は、
  // 作者が撮った保存車のA車の動画（2026-12-20）で 0.13〜0.19、B車の写真（2026-08-12）で 0.07〜0.11。間の 0.13 にした。
  // 青の比は赤・緑より低い（0.10）。中のむらは、何が写っているか分からないので描かない。
  fillRegion(c, m, A.overheadWindow, "#3c3a2a", 0.74, 0);
  // 前面窓の室内側の窓枠（2026-10-28 作者指摘「窓のところの色が実際と違う」）：作者が撮った保存車の写真1・7では窓枠は
  // まわりのアイボリーの壁より一段暗い、やや暖かい灰（壁との明るさの比で約0.7）。旧来の #a9a7a2 は
  // 窓からの空の光を受けて壁より明るく青白く見えていた。
  fillRegion(c, m, A.frame, "#7d776c", 0.6, 0.04);
  fillRegion(c, m, A.greenStrip, "#5aa585", 0.55, 0.05);
}

/**
 * 計器の字。端末の書体は使わず、写真の字（細いゴシック）を線でなぞった形にする。
 * 1つの字は、幅 w・高さ1の枠の中の折れ線（上が0、下が1。小文字は0.4から、g は1.3まで）。
 */
type StrokeGlyph = { w: number; strokes: Array<Array<[number, number]>> };

/** 楕円の弧を折れ線に（角度は度、+x から時計回り＝canvas と同じ向き）。 */
function arcPoints(cx: number, cy: number, rx: number, ry: number, from: number, to: number, steps = 14): Array<[number, number]> {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const a = ((from + ((to - from) * i) / steps) * Math.PI) / 180;
    return [cx + Math.cos(a) * rx, cy + Math.sin(a) * ry] as [number, number];
  });
}

const DIAL_GLYPHS: Record<string, StrokeGlyph> = {
  "0": { w: 0.6, strokes: [arcPoints(0.3, 0.5, 0.27, 0.48, 0, 360, 24)] },
  "1": { w: 0.6, strokes: [[[0.14, 0.2], [0.36, 0.02], [0.36, 1]]] },
  "2": { w: 0.6, strokes: [[...arcPoints(0.3, 0.29, 0.26, 0.27, 190, 360), [0.5, 0.52], [0.04, 1], [0.58, 1]]] },
  "3": { w: 0.6, strokes: [arcPoints(0.29, 0.26, 0.24, 0.24, 200, 450), arcPoints(0.29, 0.73, 0.27, 0.27, 270, 520)] },
  "4": { w: 0.6, strokes: [[[0.44, 1], [0.44, 0.02], [0.02, 0.7], [0.6, 0.7]]] },
  "5": { w: 0.6, strokes: [[[0.54, 0.02], [0.11, 0.02], [0.07, 0.46], ...arcPoints(0.3, 0.68, 0.28, 0.3, 215, 495)]] },
  "6": { w: 0.6, strokes: [arcPoints(0.31, 0.69, 0.26, 0.29, 0, 360, 20), [[0.5, 0.02], [0.13, 0.5]]] },
  "7": { w: 0.6, strokes: [[[0.03, 0.02], [0.58, 0.02], [0.2, 1]]] },
  "8": { w: 0.6, strokes: [arcPoints(0.3, 0.25, 0.22, 0.23, 0, 360, 20), arcPoints(0.3, 0.73, 0.27, 0.27, 0, 360, 20)] },
  "9": { w: 0.6, strokes: [arcPoints(0.29, 0.31, 0.26, 0.29, 0, 360, 20), [[0.1, 0.98], [0.47, 0.5]]] },
  A: { w: 0.7, strokes: [[[0.02, 1], [0.35, 0], [0.68, 1]], [[0.15, 0.64], [0.55, 0.64]]] },
  "+": { w: 0.7, strokes: [[[0.08, 0.5], [0.62, 0.5]], [[0.35, 0.23], [0.35, 0.77]]] },
  "-": { w: 0.7, strokes: [[[0.08, 0.5], [0.62, 0.5]]] },
  k: { w: 0.5, strokes: [[[0.06, 0], [0.06, 1]], [[0.46, 0.4], [0.06, 0.76]], [[0.2, 0.64], [0.48, 1]]] },
  g: { w: 0.56, strokes: [arcPoints(0.27, 0.68, 0.22, 0.28, 0, 360, 16), [[0.5, 0.4], ...arcPoints(0.27, 1.06, 0.23, 0.22, 0, 150)]] },
  "/": { w: 0.4, strokes: [[[0.38, 0], [0.02, 1.05]]] },
  c: { w: 0.5, strokes: [arcPoints(0.27, 0.7, 0.23, 0.29, 320, 40, 16)] },
  m: { w: 0.78, strokes: [[[0.05, 1], [0.05, 0.42]], [[0.05, 0.56], ...arcPoints(0.2, 0.58, 0.15, 0.16, 180, 360, 6), [0.35, 1]], [[0.35, 0.58], ...arcPoints(0.5, 0.58, 0.15, 0.16, 180, 360, 6), [0.65, 1]]] },
  "²": { w: 0.36, strokes: [[...arcPoints(0.16, 0.12, 0.12, 0.11, 190, 360, 8), [0.26, 0.2], [0.04, 0.4], [0.3, 0.4]]] },
  // 圧力計（写真の字を線に）。
  圧: { w: 1, strokes: [[[0.1, 0.08], [0.94, 0.08]], [[0.22, 0.08], [0.22, 0.56], [0.06, 0.96]], [[0.36, 0.46], [0.88, 0.46]], [[0.62, 0.26], [0.62, 0.9]], [[0.3, 0.9], [0.96, 0.9]]] },
  力: { w: 1, strokes: [[[0.1, 0.32], [0.84, 0.32], [0.8, 0.86], [0.66, 0.94]], [[0.5, 0.04], [0.46, 0.5], [0.1, 0.96]]] },
  計: { w: 1, strokes: [[[0.16, 0.06], [0.3, 0.14]], [[0.04, 0.28], [0.42, 0.28]], [[0.1, 0.44], [0.38, 0.44]], [[0.1, 0.58], [0.38, 0.58]], [[0.1, 0.74], [0.1, 0.96]], [[0.1, 0.74], [0.38, 0.74], [0.38, 0.96]], [[0.1, 0.94], [0.38, 0.94]], [[0.5, 0.42], [0.98, 0.42]], [[0.74, 0.04], [0.74, 0.98]]] },
};

/**
 * 字の並びを描く。(x, y) は字の枠の上の辺の中央（align "center"）か左の端。h は字の高さ（画素）、
 * gap は字の間（h に対する比）。線の太さは h に対する比。
 */
function drawStrokeText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, h: number, options: { gap?: number; weight?: number; align?: "center" | "left"; rotate?: number } = {}) {
  const gap = options.gap ?? 0.18;
  const glyphs = [...text].map((ch) => DIAL_GLYPHS[ch]).filter(Boolean);
  const width = glyphs.reduce((sum, g) => sum + g.w, 0) + gap * Math.max(0, glyphs.length - 1);
  ctx.save();
  ctx.translate(x, y);
  if (options.rotate) ctx.rotate(options.rotate);
  ctx.lineWidth = h * (options.weight ?? 0.1);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  let pen = options.align === "left" ? 0 : -(width * h) / 2;
  for (const glyph of glyphs) {
    for (const stroke of glyph.strokes) {
      ctx.beginPath();
      stroke.forEach(([sx, sy], i) => (i === 0 ? ctx.moveTo(pen + sx * h, sy * h) : ctx.lineTo(pen + sx * h, sy * h)));
      ctx.stroke();
    }
    pen += (glyph.w + gap) * h;
  }
  ctx.restore();
}

/** 圧力計の目盛り：0〜10 kg/cm² が、上から時計回りに −135°〜+135°（・02342 で読んだ）。 */
export const PRESSURE_DIAL = { maxKgf: 10, fromDeg: -135, toDeg: 135 } as const;

/** 圧力計の針の角度（度、文字板の上から時計回り）。 */
export function pressureNeedleDegrees(kgf: number) {
  const t = Math.max(-0.02, Math.min(1.02, kgf / PRESSURE_DIAL.maxKgf));
  return PRESSURE_DIAL.fromDeg + t * (PRESSURE_DIAL.toDeg - PRESSURE_DIAL.fromDeg);
}

/**
 * 圧力計の文字板（・02342、2026-11-07）：黒地。外まわりは2本の弧の間を 0.2 おきに
 * 区切った白い枠の目盛りで、1 ごとの線は枠から内へ長く出る。偶数の数字は枠の内側。真ん中の
 * 上に「圧力計」、下に「kg/cm²」。「白針 ブレーキ…」の小さい行と製造者の印は読めない・描かない。
 * 針は別の部品。
 */
function drawDial(c: CanvasRenderingContext2D, r: Rect) {
  const cx = r.x + r.w / 2;
  const cy = r.y + r.h / 2;
  const R = r.w / 2;
  c.fillStyle = "#151517";
  c.fillRect(r.x, r.y, r.w, r.h);
  const face = c.createRadialGradient(cx - R * 0.2, cy - R * 0.25, R * 0.1, cx, cy, R);
  face.addColorStop(0, "#26262a");
  face.addColorStop(1, "#101012");
  c.fillStyle = face;
  c.beginPath();
  c.arc(cx, cy, R, 0, Math.PI * 2);
  c.fill();
  // 上から時計回りの角度を canvas の角度へ。
  const at = (deg: number, radius: number): [number, number] => {
    const a = ((deg - 90) * Math.PI) / 180;
    return [cx + Math.cos(a) * radius, cy + Math.sin(a) * radius];
  };
  const ink = "#e7e3d7";
  c.strokeStyle = ink;
  c.fillStyle = ink;
  const [outer, inner] = [R * 0.9, R * 0.8];
  const span = (from: number, to: number, radius: number) => {
    c.beginPath();
    c.arc(cx, cy, radius, ((from - 90) * Math.PI) / 180, ((to - 90) * Math.PI) / 180);
    c.stroke();
  };
  c.lineWidth = R * 0.016;
  span(PRESSURE_DIAL.fromDeg, PRESSURE_DIAL.toDeg, outer);
  span(PRESSURE_DIAL.fromDeg, PRESSURE_DIAL.toDeg, inner);
  for (let i = 0; i <= 50; i++) {
    const deg = pressureNeedleDegrees(i / 5);
    const major = i % 5 === 0;
    c.lineWidth = R * (major ? 0.026 : 0.014);
    c.beginPath();
    c.moveTo(...at(deg, outer));
    c.lineTo(...at(deg, major ? R * 0.72 : inner));
    c.stroke();
  }
  for (let v = 0; v <= 10; v += 2) {
    const [x, y] = at(pressureNeedleDegrees(v), R * 0.64);
    const h = R * 0.15;
    drawStrokeText(c, String(v), x, y - h / 2, h, { weight: 0.11, gap: 0.12 });
  }
  drawStrokeText(c, "圧力計", cx, cy - R * 0.4, R * 0.13, { weight: 0.085, gap: 0.22 });
  drawStrokeText(c, "kg/cm²", cx, cy + R * 0.36, R * 0.12, { weight: 0.09, gap: 0.1 });
  // ガラスの照り。
  c.save();
  c.globalAlpha = 0.12;
  c.strokeStyle = "#ffffff";
  c.lineWidth = R * 0.12;
  c.beginPath();
  c.arc(cx, cy, R * 0.82, Math.PI * 1.08, Math.PI * 1.42);
  c.stroke();
  c.restore();
}

/** 主幹制御器の上面：黒ずんだ鋳物、縁の近くは真鍮が擦れて出る。鋳出しの社紋・段の印・「断」。 */
function drawMasterTop(c: CanvasRenderingContext2D, m: CanvasRenderingContext2D, marks: CastMarks) {
  const r = CAB_ATLAS.masterTop;
  const [x0, x1, y0, y1] = marks.capRect;
  const k = r.w / (x1 - x0);
  // 上面は蓋の四角を区画いっぱいに写して貼る（planUv）ので、縦は区画の高さに合わせる。
  const P = (u: number, v: number): [number, number] => [r.x + (u - x0) * k, r.y + ((v - y0) / (y1 - y0)) * r.h];
  fillRegion(c, m, r, "#33291d", 0.88, 0.08);
  mottle(c, r, 21, 900, 3, "#4f3e28", "#17120c", 0.55);
  mottle(c, r, 22, 160, 6, "#6b5129", "#1a140c", 0.35);
  // 縁の内側の擦れ：真鍮の地が出る。
  c.save();
  c.globalAlpha = 0.5;
  c.strokeStyle = "#8a6a34";
  c.lineWidth = 7;
  c.strokeRect(r.x + (marks.rim - 2) * k * 0.2, r.y + (marks.rim - 2) * k * 0.2, r.w - (marks.rim - 2) * k * 0.4, r.h - (marks.rim - 2) * k * 0.4);
  c.restore();
  const raised = (draw: (ctx: CanvasRenderingContext2D) => void) => {
    c.save();
    c.translate(2, 2.5);
    c.fillStyle = c.strokeStyle = "#0b0805";
    draw(c);
    c.restore();
    c.save();
    c.fillStyle = c.strokeStyle = "#b38641";
    draw(c);
    c.restore();
    m.save();
    m.fillStyle = m.strokeStyle = rmStyle(0.42, 0.85);
    draw(m);
    m.restore();
  };
  // 蓋の平面の単位のまま、印の中心を原点に、軸から外へ向かう向きを上にして描く。
  const radial = (mark: CastMark, flip: boolean, draw: (ctx: CanvasRenderingContext2D) => void) => raised((ctx) => {
    const [px, py] = P(...mark.at);
    ctx.save();
    ctx.translate(px, py);
    ctx.scale(k, r.h / (y1 - y0));
    ctx.rotate(((mark.degrees + (flip ? 180 : 0)) * Math.PI) / 180);
    draw(ctx);
    ctx.restore();
  });
  // 段の印：軸から放射の向きに長い四角。
  for (const mark of marks.notchMarks) radial(mark, false, (ctx) => ctx.fillRect(-mark.width / 2, -mark.length / 2, mark.width, mark.length));
  // 製造者の社紋の鋳出し（marks.logoAt）は、商標に触れるおそれがあるので描かない（2026-10-28 作者指示）。
  // 「断」の鋳出し文字。字の頭が軸を向く。
  radial(marks.dan, true, (ctx) => drawGlyph(ctx, GLYPHS.dan, 0, 0, marks.dan.length));
}

/**
 * 主幹制御器の縁の、逆転器の「前・断・後」。字の外は透明（材質のalphaTestで抜く）で、
 * 縁の丸い真鍮の上に小さな板として貼る。字は明るい真鍮に暗い影。
 */
function drawRimLetters(c: CanvasRenderingContext2D, m: CanvasRenderingContext2D) {
  const entries: Array<[Rect, keyof typeof GLYPHS]> = [[CAB_ATLAS.letterMae, "mae"], [CAB_ATLAS.letterDan, "dan"], [CAB_ATLAS.letterUshiro, "ushiro"]];
  for (const [r, name] of entries) {
    c.clearRect(r.x, r.y, r.w, r.h);
    const cx = r.x + r.w / 2;
    const cy = r.y + r.h / 2;
    c.save();
    c.strokeStyle = "#3a2508";
    c.translate(2, 2);
    drawGlyph(c, GLYPHS[name], cx, cy, r.h * 0.78);
    c.restore();
    c.save();
    c.strokeStyle = "#e0ac5c";
    drawGlyph(c, GLYPHS[name], cx, cy, r.h * 0.78);
    c.restore();
    m.save();
    m.strokeStyle = rmStyle(0.3, 0.9);
    drawGlyph(m, GLYPHS[name], cx, cy, r.h * 0.78);
    m.restore();
  }
}

/** ブレーキ弁の台の上面：銀灰色の塗装に擦れと細かな傷。縁は一段高い。 */
function drawValveCover(c: CanvasRenderingContext2D, m: CanvasRenderingContext2D, plan: ValveCoverPlan) {
  const r = CAB_ATLAS.valveCover;
  const k = r.w / (plan.right - plan.left);
  const [px, py] = [r.x + (0 - plan.left) * k, r.y + (0 - plan.north) * k];
  fillRegion(c, m, r, "#aeb3b8", 0.6, 0.06);
  mottle(c, r, 31, 500, 4, "#c0c5ca", "#8d9399", 0.35);
  scratches(c, r, 32, 160, 30, "#d8d5ce", 0.4);
  scratches(c, r, 33, 80, 20, "#5b564e", 0.35);
  // 台の錆は描かない（作者判断 2026-10-23）。弁の頭のまわりだけ、手の触れる所の擦れで少し暗い。
  const grime = c.createRadialGradient(px, py, 40 * k, px, py, 110 * k);
  grime.addColorStop(0, "rgba(70, 66, 58, 0.35)");
  grime.addColorStop(1, "rgba(70, 66, 58, 0)");
  c.fillStyle = grime;
  c.fillRect(r.x, r.y, r.w, r.h);
}

/**
 * 電流計（2026-11-07）の文字板の寸法。区画（512×288 画素）の画素で、針の軸は
 * 文字板の下の外にある。目盛りは中央が0で左右に 750 A、0.25 kA ごとに太い線、50 A ごとに区切る。
 */
export const AMMETER_DIAL = {
  regionW: 512,
  regionH: 288,
  pivot: [256, 400] as [number, number],
  arcR: 290,
  bandR: 13,
  halfDeg: 38,
  maxA: 750,
  /** 白い文字板の内側の範囲（画素）。針はこの下の辺から見える。 */
  face: { x0: 24, y0: 22, x1: 488, y1: 266 },
  needleTipR: 304,
} as const;

/** 電流計の針の角度（度、上から時計回り）。力行が＋（右）、発電ブレーキが−（左）。 */
export function ammeterNeedleDegrees(currentA: number) {
  const t = Math.max(-1.03, Math.min(1.03, currentA / AMMETER_DIAL.maxA));
  return t * AMMETER_DIAL.halfDeg;
}

/**
 * 電流計：めっきの縁の内側に太い黒い角丸の枠、白い文字板。2本の弧の間を 50 A ごとに区切り、
 * 0・250・500・750 は弧の外へ長く出る。数字は弧の上で、左（−）は赤、右（＋）は黒。両端の下に
 * 750、その外に − と ＋。真ん中の下に大きな「A」。下の小さい字（形式・製造番号）は描かない。
 */
function drawWindow(c: CanvasRenderingContext2D, m: CanvasRenderingContext2D) {
  const r = CAB_ATLAS.window;
  const D = AMMETER_DIAL;
  const k = r.w / D.regionW;
  const frame = c.createLinearGradient(r.x, r.y, r.x, r.y + r.h);
  frame.addColorStop(0, "#e6e7ea");
  frame.addColorStop(1, "#8d9095");
  c.fillStyle = frame;
  c.fillRect(r.x, r.y, r.w, r.h);
  m.fillStyle = rmStyle(0.22, 1);
  m.fillRect(r.x, r.y, r.w, r.h);
  c.fillStyle = "#1b1a18";
  roundedRect(c, r.x + 6, r.y + 6, r.w - 12, r.h - 12, 44);
  c.fill();
  m.fillStyle = rmStyle(0.5, 0);
  roundedRect(m, r.x + 6, r.y + 6, r.w - 12, r.h - 12, 44);
  m.fill();
  const f = { x: r.x + D.face.x0 * k, y: r.y + D.face.y0 * k, w: (D.face.x1 - D.face.x0) * k, h: (D.face.y1 - D.face.y0) * k };
  const paper = c.createLinearGradient(f.x, f.y, f.x, f.y + f.h);
  paper.addColorStop(0, "#efebe0");
  paper.addColorStop(1, "#e2ddcf");
  c.fillStyle = paper;
  roundedRect(c, f.x, f.y, f.w, f.h, 26 * k);
  c.fill();
  m.fillStyle = rmStyle(0.42, 0);
  roundedRect(m, f.x, f.y, f.w, f.h, 26 * k);
  m.fill();
  c.save();
  roundedRect(c, f.x, f.y, f.w, f.h, 26 * k);
  c.clip();
  const [px, py] = [r.x + D.pivot[0] * k, r.y + D.pivot[1] * k];
  const at = (deg: number, radius: number): [number, number] => {
    const a = ((deg - 90) * Math.PI) / 180;
    return [px + Math.cos(a) * radius * k, py + Math.sin(a) * radius * k];
  };
  const ink = "#24231f";
  const red = "#b8322a";
  c.strokeStyle = ink;
  const arc = (radius: number) => {
    c.beginPath();
    c.arc(px, py, radius * k, ((-D.halfDeg - 90) * Math.PI) / 180, ((D.halfDeg - 90) * Math.PI) / 180);
    c.stroke();
  };
  c.lineWidth = 2.4 * k;
  arc(D.arcR);
  arc(D.arcR - D.bandR);
  for (let a = -D.maxA; a <= D.maxA; a += 50) {
    const deg = ammeterNeedleDegrees(a);
    const major = a % 250 === 0;
    c.lineWidth = (major ? 4.2 : 1.8) * k;
    c.beginPath();
    c.moveTo(...at(deg, D.arcR - D.bandR));
    c.lineTo(...at(deg, major ? D.arcR + 16 : D.arcR));
    c.stroke();
  }
  const numeral = (value: number) => {
    const deg = ammeterNeedleDegrees(value);
    const end = Math.abs(value) === D.maxA;
    c.strokeStyle = value < 0 ? red : ink;
    const h = 30;
    // 両端の 750 は弧の端の下に、斜めに。ほかは弧の上。
    const [x, y] = end ? at(deg + Math.sign(value) * 3, D.arcR - 52) : at(deg, D.arcR + 42);
    drawStrokeText(c, String(Math.abs(value)), x, y - (h * k) / 2, h * k, { weight: 0.1, gap: 0.12, rotate: end ? ((deg * Math.PI) / 180) * 0.9 : 0 });
  };
  [-750, -500, -250, 0, 250, 500, 750].forEach(numeral);
  c.strokeStyle = ink;
  drawStrokeText(c, "-", ...at(-D.halfDeg - 2, D.arcR + 18), 26 * k, { weight: 0.1 });
  drawStrokeText(c, "+", ...at(D.halfDeg + 3, D.arcR + 18), 30 * k, { weight: 0.1 });
  drawStrokeText(c, "A", px, r.y + 182 * k, 52 * k, { weight: 0.1 });
  c.restore();
}

/** アルミの銘板：細い縁、刻んだ字の行（字は読めない細さで線に）、両端に鋲。 */
function drawNameplate(c: CanvasRenderingContext2D, m: CanvasRenderingContext2D, r: Rect, lines: number) {
  fillRegion(c, m, r, "#dcdde0", 0.38, 0.7);
  c.strokeStyle = "#8d8f94";
  c.lineWidth = 3;
  c.strokeRect(r.x + 3, r.y + 3, r.w - 6, r.h - 6);
  const rnd = random(r.x + r.y);
  c.fillStyle = "#3d3f44";
  for (let line = 0; line < lines; line++) {
    const y = r.y + (r.h * (line + 1)) / (lines + 1) - 3;
    let x = r.x + 18;
    while (x < r.x + r.w - 22) {
      const w = 4 + rnd() * 8;
      c.fillRect(x, y, w, 6);
      x += w + 3;
    }
  }
  c.fillStyle = "#a3a5aa";
  for (const x of [r.x + 9, r.x + r.w - 9]) {
    c.beginPath();
    c.arc(x, r.y + r.h / 2, 3.5, 0, Math.PI * 2);
    c.fill();
  }
}

/**
 * 仕切の上の板に付く「禁煙」の札（作者が撮った保存車の写真7）。白い琺瑯に赤い字、下に英字。
 * 字は端末の書体で描く（札は小さく、車番のような字形の照合はしていない）。
 */
function drawNoSmoking(c: CanvasRenderingContext2D, m: CanvasRenderingContext2D) {
  const r = CAB_ATLAS.noSmoking;
  fillRegion(c, m, r, "#f1efe8", 0.3, 0);
  c.strokeStyle = "#b9b6ad";
  c.lineWidth = 4;
  c.strokeRect(r.x + 3, r.y + 3, r.w - 6, r.h - 6);
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.fillStyle = "#c0222a";
  c.font = `bold ${Math.round(r.h * 0.42)}px sans-serif`;
  c.fillText("禁 煙", r.x + r.w / 2, r.y + r.h * 0.36);
  c.fillStyle = "#1d1d1f";
  c.font = `bold ${Math.round(r.h * 0.2)}px sans-serif`;
  c.fillText("NO SMOKING", r.x + r.w / 2, r.y + r.h * 0.76);
}

/**
 * 左の板の差し口：黒茶の樹脂の輪の中に、同じ色の丸い頭（作者が撮った保存車の写真 DSC02342）。金属の輪は無い。
 * 明るさは、同じ写真の机の塗りの約 0.1 倍。前は銅と真鍮の橙の輪に小さな黒い穴で描いていた。
 */
function drawSocket(c: CanvasRenderingContext2D, m: CanvasRenderingContext2D) {
  const r = CAB_ATLAS.socket;
  const cx = r.x + r.w / 2;
  const cy = r.y + r.h / 2;
  fillRegion(c, m, r, "#302b2c", 0.4, 0);
  const disc = (radius: number, color: string | CanvasGradient) => {
    c.fillStyle = color;
    c.beginPath();
    c.arc(cx, cy, radius, 0, Math.PI * 2);
    c.fill();
  };
  // 外の輪、輪と頭の間の溝、丸い頭（左上から光が当たる）。
  disc(63, "#302b2c");
  disc(42, "#141112");
  const dome = c.createRadialGradient(cx - 9, cy - 9, 3, cx, cy, 31);
  dome.addColorStop(0, "#4a4447");
  dome.addColorStop(1, "#201d1f");
  disc(31, dome);
}

/**
 * 輪のランプと押しボタン（作者が撮った保存車の写真 DSC02342）：どちらも同じ鈍い真鍮色の平らな輪で、
 * 輪の内がレンズ。レンズの径は輪の外径の約 0.63 倍で、輪とレンズの間に暗い輪は無い。上は乳白のレンズ、
 * 下は黒いレンズ。明るさは同じ写真の机の塗りとの比（輪 約 0.4〜0.5 倍、乳白のレンズ 約 0.6 倍、黒 0.02 倍）。
 * 前は、上が銅色の輪・暗い輪・小さい白（外径の 0.54 倍）、下がめっきの輪だった
 * （2026-12-22 作者「丸の部分の黒が多いけど白の方が大きい」）。
 */
function drawRingButton(c: CanvasRenderingContext2D, m: CanvasRenderingContext2D) {
  const lenses: Array<[Rect, string, string, number]> = [
    [CAB_ATLAS.ringButton, "#9a9997", "#7f7e7c", 0.3],
    [CAB_ATLAS.ringButtonDark, "#2a2828", "#121111", 0.2],
  ];
  for (const [r, lensLight, lensDark, lensRoughness] of lenses) {
    const cx = r.x + r.w / 2;
    const cy = r.y + r.h / 2;
    fillRegion(c, m, r, "#766854", 0.5, 0.6);
    const ring = c.createRadialGradient(cx - 12, cy - 12, 30, cx, cy, 64);
    ring.addColorStop(0, "#857660");
    ring.addColorStop(1, "#6a5c49");
    c.fillStyle = ring;
    c.beginPath();
    c.arc(cx, cy, 63, 0, Math.PI * 2);
    c.fill();
    // レンズの縁の細い影。
    c.fillStyle = "#4a4034";
    c.beginPath();
    c.arc(cx, cy, 41.5, 0, Math.PI * 2);
    c.fill();
    const lens = c.createRadialGradient(cx - 10, cy - 10, 4, cx, cy, 40);
    lens.addColorStop(0, lensLight);
    lens.addColorStop(1, lensDark);
    c.fillStyle = lens;
    c.beginPath();
    c.arc(cx, cy, 40, 0, Math.PI * 2);
    c.fill();
    m.fillStyle = rmStyle(lensRoughness, 0);
    m.beginPath();
    m.arc(cx, cy, 40, 0, Math.PI * 2);
    m.fill();
  }
}

/** 白い丸板：4つの切り込みと真ん中のねじ。 */
function drawWhiteDisc(c: CanvasRenderingContext2D, m: CanvasRenderingContext2D) {
  const r = CAB_ATLAS.whiteDisc;
  const cx = r.x + r.w / 2;
  const cy = r.y + r.h / 2;
  fillRegion(c, m, r, "#d3cfc7", 0.5, 0.15);
  mottle(c, r, 41, 60, 4, "#e6e3dd", "#a29d94", 0.4);
  c.strokeStyle = "#4b4842";
  c.lineWidth = 5;
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + Math.PI / 4;
    c.beginPath();
    c.moveTo(cx + Math.cos(a) * 18, cy + Math.sin(a) * 18);
    c.lineTo(cx + Math.cos(a) * 46, cy + Math.sin(a) * 46);
    c.stroke();
  }
  c.fillStyle = "#8e8b85";
  c.beginPath();
  c.arc(cx, cy, 10, 0, Math.PI * 2);
  c.fill();
}

/** 左の四角い板：亜鉛めっき風のまだらに、四隅のねじ。 */
function drawLeftPlate(c: CanvasRenderingContext2D, m: CanvasRenderingContext2D) {
  const r = CAB_ATLAS.leftPlate;
  // 計器盤と同じ塗装で溶け込ませる（2026-10-30 作者指摘）。縁の線とねじだけ残す。
  fillRegion(c, m, r, "#919494", 0.6, 0.04);
  mottle(c, r, 51, 300, 4, "#9b9d9d", "#868888", 0.3);
  c.strokeStyle = "#737677";
  c.lineWidth = 4;
  c.strokeRect(r.x + 2, r.y + 2, r.w - 4, r.h - 4);
  for (const [x, y] of [[14, 14], [r.w - 14, 14], [14, r.h - 14], [r.w - 14, r.h - 14]]) screw(c, r.x + x, r.y + y, 7);
}

function screw(c: CanvasRenderingContext2D, x: number, y: number, radius: number) {
  const g = c.createRadialGradient(x - radius * 0.3, y - radius * 0.3, radius * 0.2, x, y, radius);
  g.addColorStop(0, "#d1d0cc");
  g.addColorStop(1, "#6a6863");
  c.fillStyle = g;
  c.beginPath();
  c.arc(x, y, radius, 0, Math.PI * 2);
  c.fill();
  c.strokeStyle = "#3b3a37";
  c.lineWidth = Math.max(1, radius * 0.3);
  c.beginPath();
  c.moveTo(x - radius * 0.7, y);
  c.lineTo(x + radius * 0.7, y);
  c.stroke();
}

/**
 * 計器盤の鋼板の塗装：灰の上の斑と細かな傷、鋼板の継ぎ目、ねじ止めの板、ねじ。
 */
function drawPanelSkin(c: CanvasRenderingContext2D, m: CanvasRenderingContext2D, marks: PanelMarks) {
  const r = CAB_ATLAS.panelSkin;
  const b = PANEL_SKIN_BOUNDS;
  const X = (x: number) => r.x + ((x - b.x0) / (b.x1 - b.x0)) * r.w;
  const Y = (s: number) => r.y + ((s - b.s0) / (b.s1 - b.s0)) * r.h;
  // 色は作者が撮った保存車の写真1（運転席から）：計器盤は壁の暖かい灰より青みのある灰で、壁より暗い（壁を1として
  // 写真 0.75）。台の箱と同じ塗装の色（REF-VEH-DEHA200-INTERIOR-LAYOUT colors.consoleGrey、2026-10-30 作者指摘
  // 「台の上と側面、横の手前はもともと同じ色」）。
  // 斑・傷・ねじは実寸で決める（k は 1 m の画素数。区画は縦横同じ縮尺）。
  const k = r.w / (b.x1 - b.x0);
  fillRegion(c, m, r, "#919494", 0.6, 0.04);
  mottle(c, r, 61, 70, 0.025 * k, "#9b9d9d", "#868888", 0.25);
  mottle(c, r, 62, 2200, 0.0012 * k, "#a0a3a3", "#818484", 0.3);
  scratches(c, r, 63, 420, 0.012 * k, "#a9acac", 0.35);
  scratches(c, r, 64, 160, 0.008 * k, "#82807c", 0.3);
  mottle(m, r, 65, 400, 0.006 * k, rmStyle(0.45, 0.06), rmStyle(0.72, 0.02), 0.5);
  // 鋼板の継ぎ目（折れ目に沿う暗い線と明るい線）と、上の板の縦の継ぎ目。
  const seamPath = (dy: number) => {
    c.beginPath();
    marks.seamLine.forEach(([x, s], i) => (i === 0 ? c.moveTo(X(x), Y(s) + dy) : c.lineTo(X(x), Y(s) + dy)));
    c.stroke();
  };
  c.lineWidth = 3;
  c.strokeStyle = "#57544e";
  seamPath(-1);
  c.lineWidth = 2;
  c.strokeStyle = "#cbc9c4";
  seamPath(2);
  const [vx, vs0, vs1] = marks.verticalSeam;
  c.fillStyle = "#57544e";
  c.fillRect(X(vx) - 1, Y(vs0), 3, Y(vs1) - Y(vs0));
  // ねじ止めの板：まわりより少し明るく、奥と左の縁に光、手前と右の縁に影（1999年の写真）。
  for (const [x0, s0, x1, s1] of marks.plates) {
    c.globalAlpha = 0.35;
    c.fillStyle = "#a9acac";
    c.fillRect(X(x0), Y(s0), X(x1) - X(x0), Y(s1) - Y(s0));
    c.globalAlpha = 1;
    c.fillStyle = "#b8bbbb";
    c.fillRect(X(x0), Y(s0), X(x1) - X(x0), 3);
    c.fillRect(X(x0), Y(s0), 3, Y(s1) - Y(s0));
    c.fillStyle = "#6e7172";
    c.fillRect(X(x0), Y(s1) - 3, X(x1) - X(x0), 4);
    c.fillRect(X(x1) - 3, Y(s0), 4, Y(s1) - Y(s0));
  }
  // ねじ。
  // ねじの頭は径 約 8 mm（写真 DSC02342 のメーター板の四隅）。
  for (const [x, s] of marks.screws) screw(c, X(x), Y(s), 0.004 * k);
}

/** ブレーキ弁の柱：白い塗装（錆は描かない）。 */
function drawValveColumn(c: CanvasRenderingContext2D, m: CanvasRenderingContext2D) {
  const r = CAB_ATLAS.valveColumn;
  fillRegion(c, m, r, "#dcd6ca", 0.68, 0.05);
  mottle(c, r, 71, 120, 4, "#ece8df", "#b3ab9c", 0.35);
}

/**
 * 真鍮の擦れ：手の触れる所は光り、くぼみは曇る。繰り返して貼る粗さの斑
 * （Gチャンネル）。canvasの無い所ではnull。
 */
export function createBrassWearMap() {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const c = canvas.getContext("2d");
  if (!canDraw(c)) return null;
  c.fillStyle = rmStyle(0.38, 1);
  c.fillRect(0, 0, 128, 128);
  mottle(c, { x: 0, y: 0, w: 128, h: 128 }, 81, 260, 5, rmStyle(0.24, 1), rmStyle(0.6, 1), 0.6);
  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  return withRecipe(map, "brass-wear");
}
