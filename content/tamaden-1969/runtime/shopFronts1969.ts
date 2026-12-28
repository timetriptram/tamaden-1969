import * as THREE from "three";
import { bakedOrDrawn } from "./bakedTextures.ts";
import { seededRandom } from "./proceduralTextures.ts";

// 1969年の店の1階（店先）。作りの違う5列を並べ、店ごとに1列を選ぶ（corridorFabric.ts の SHOPFRONT_STYLES）。
//
// 2026-12-24 まで灰一色の絵に色を掛け、店の中には大きさの不ぞろいな明るい四角を散らしていた。電車からは、
// 日よけの下が暗い石積みの壁に見えた。沿線の写真（大橋の交差点：Sassy 0119、三軒茶屋の交差点と三宿：
// 『よみがえる玉電』46・42頁、道玄坂上：東急フォトミュージアム 品番02088001900）では、日よけの下はほとんど黒い口で、
// 見えるのは細い縦の框、すりガラスや白い紙の戸、足もとの台と品だけ。品は種類までは読めない。
// 店の作りの割合と品の色は宣言値（assumed）。字と商標は描かない。
//
// 色は表示の色（sRGB）のまま描く。1列は、上の階の窓2区画ぶんの幅（左と右で違う）。1区画ごとに同じ絵を
// くり返すと、品の並びまで同じ店先が横に続いた。

/** 開口の高さ（m）と、絵の1列に入る上の階の窓の区画の数。 */
export const SHOP_FRONT_TILE_M = 2.1;
export const SHOP_FRONT_BAYS = 2;
/** 1列の幅（m）。上の階の窓1区画は2.85〜2.9 m。 */
const SPAN_M = 2.9 * SHOP_FRONT_BAYS;

type Rgb = readonly [number, number, number];
const css = ([r, g, b]: Rgb, k = 1, alpha = 1) => `rgba(${Math.round(r * k)},${Math.round(g * k)},${Math.round(b * k)},${alpha})`;

const WOOD: Rgb = [92, 74, 56];
const DARK_WOOD: Rgb = [62, 48, 36];
const STEEL: Rgb = [112, 116, 114];
/** 台に載る品の色：木箱、みかん、青菜、赤い品、紙の包み、布。 */
const GOODS: Rgb[] = [[134, 108, 74], [186, 122, 50], [92, 112, 62], [150, 62, 48], [186, 178, 156], [96, 110, 128]];

export function drawShopFronts(context: CanvasRenderingContext2D, W: number, H: number): Array<() => void> {
  const kx = W / SPAN_M;
  const ky = H / SHOP_FRONT_TILE_M;
  /** 左端からの位置と床からの高さ（m）で四角を塗る。 */
  const box = (xM: number, y0M: number, wM: number, hM: number, style: string | CanvasGradient) => {
    context.fillStyle = style;
    context.fillRect(xM * kx, H - (y0M + hM) * ky, wM * kx, hM * ky);
  };
  const vertical = (topM: number, bottomM: number, top: string, bottom: string) => {
    const g = context.createLinearGradient(0, H - topM * ky, 0, H - bottomM * ky);
    g.addColorStop(0, top);
    g.addColorStop(1, bottom);
    return g;
  };
  /** 店の中：日よけの陰で暗い。写真で読めない奥の棚や品は描かない。 */
  const room = () => box(0, 0, SPAN_M, SHOP_FRONT_TILE_M, vertical(SHOP_FRONT_TILE_M, 0, "rgb(26,24,23)", "rgb(52,47,41)"));
  /** 足もとの台と、その上の箱や籠。道の側なので、店の中より明るい。 */
  const stand = (xM: number, wM: number, topM: number, seed: number) => {
    box(xM, 0, wM, topM, css(DARK_WOOD, 0.75));
    box(xM, topM - 0.04, wM, 0.04, css(WOOD, 1.25));
    const kind = Math.floor(seededRandom(seed) * GOODS.length);
    const boxes = Math.max(1, Math.round((wM - 0.04) / 0.38));
    for (let k = 0; k < boxes; k += 1) {
      const w = (wM - 0.04) / boxes;
      const x = xM + 0.02 + k * w;
      const colour = GOODS[(kind + Math.floor(seededRandom(seed + k * 3 + 2) * 3)) % GOODS.length];
      box(x, topM, w - 0.03, 0.06, css(GOODS[0], 0.8));
      box(x + 0.02, topM + 0.05, w - 0.07, 0.07 + seededRandom(seed + k * 3 + 3) * 0.05, css(colour, 0.85));
    }
  };
  /**
   * 引き違いのガラス戸1枚。pane は上（見通しのガラス）、low は下（すりガラスか紙）の色。腰は板。
   */
  const door = (xM: number, wM: number, frame: Rgb, headM: number, kickM: number, low: Rgb | null, midM = 1.05) => {
    const stile = 0.045;
    const glass = vertical(headM, kickM, "rgba(116,126,132,0.55)", "rgba(66,70,72,0.35)");
    box(xM + stile, kickM, wM - stile * 2, headM - kickM, glass);
    if (low) box(xM + stile, kickM, wM - stile * 2, midM - kickM, css(low));
    box(xM, 0, wM, kickM, css(frame, 0.85));
    box(xM, 0, stile, headM, css(frame));
    box(xM + wM - stile, 0, stile, headM, css(frame));
    for (const y of [kickM, midM, headM - 0.05]) box(xM, y, wM, 0.04, css(frame));
    box(xM + wM - 0.012, 0, 0.016, headM, "rgba(10,8,6,0.6)");
  };
  /** 鴨居と、その上の欄間のガラス。 */
  const transom = (headM: number, frame: Rgb) => {
    box(0, headM, SPAN_M, SHOP_FRONT_TILE_M - headM, "rgb(52,56,58)");
    for (let x = 0; x <= SPAN_M + 0.01; x += SPAN_M / 8) box(x - 0.02, headM, 0.04, SHOP_FRONT_TILE_M - headM, css(frame, 0.9));
    box(0, headM - 0.02, SPAN_M, 0.07, css(frame, 0.95));
  };
  /** 日よけの陰。上ほど濃い。 */
  const awningShade = () => box(0, 0.7, SPAN_M, SHOP_FRONT_TILE_M - 0.7, vertical(SHOP_FRONT_TILE_M, 0.7, "rgba(10,9,8,0.62)", "rgba(10,9,8,0)"));
  const bay = SPAN_M / SHOP_FRONT_BAYS;
  const leaf = bay / 4;

  const styles: Array<() => void> = [
    // 0：木の引き違いのガラス戸。下はすりガラス。1か所は開いている（左右で違う戸）。
    () => {
      room();
      const open = new Set([2, 5, 6]);
      for (let k = 0; k < 8; k += 1) if (!open.has(k)) door(k * leaf, leaf, WOOD, 1.8, 0.4, k === 1 || k === 4 ? null : [152, 156, 146]);
      transom(1.8, WOOD);
      stand(bay + leaf * 1.1, leaf * 1.7, 0.42, 21);
    },
    // 1：戸を外した店。黒い口の足もとに、道まで出した台。右の区画は台が低く、人の通る所が空く。
    () => {
      room();
      stand(0.12, bay * 0.62, 0.62, 41);
      stand(0.12, bay * 0.7, 0.34, 47);
      stand(bay * 1.24, bay * 0.7, 0.48, 53);
      for (const x of [0, bay, SPAN_M - 0.1]) box(x, 0, 0.1, SHOP_FRONT_TILE_M, css(DARK_WOOD, 1.1));
    },
    // 2：陳列窓と入口の扉。腰は小さなタイル、窓の中は少し明るく、台に品が並ぶ。
    () => {
      room();
      const glassTo = bay * 1.42;
      box(0.06, 0.5, glassTo - 0.12, 1.35, vertical(1.85, 0.5, "rgb(60,60,58)", "rgb(116,110,98)"));
      for (let x = 0.25, k = 0; x < glassTo - 0.6; k += 1) {
        const w = 0.22 + seededRandom(k + 71) * 0.24;
        box(x, 0.54, w, 0.16 + seededRandom(k + 81) * 0.34, css([[176, 168, 148], [128, 104, 84], [150, 152, 148], [140, 84, 70]][Math.floor(seededRandom(k + 91) * 4)] as unknown as Rgb, 0.92, 0.85));
        x += w + 0.16 + seededRandom(k + 101) * 0.4;
      }
      box(0.06, 0.5, glassTo - 0.12, 1.35, vertical(1.85, 0.5, "rgba(150,162,170,0.4)", "rgba(150,162,170,0.04)"));
      for (const x of [0, bay * 0.7, glassTo - 0.06]) box(x, 0.45, 0.06, 1.45, css(STEEL));
      box(0, 1.85, SPAN_M, 0.07, css(STEEL));
      box(0, 0, glassTo, 0.48, "rgb(128,122,110)");
      for (let y = 0; y < 0.48; y += 0.06) box(0, y, glassTo, 0.008, "rgba(60,56,50,0.5)");
      for (let x = 0; x < glassTo; x += 0.12) box(x, 0, 0.008, 0.48, "rgba(60,56,50,0.4)");
      box(0, 0.46, glassTo, 0.04, css(STEEL, 1.15));
      door(bay * 1.52, 0.78, WOOD, 1.82, 0.3, null, 0.95);
    },
    // 3：シャッター。左は下まで閉め、右は胸の高さまで開けて中が見える。
    () => {
      room();
      const slats = (xM: number, wM: number, y0M: number, colour: Rgb) => {
        box(xM, y0M, wM, SHOP_FRONT_TILE_M - y0M, css(colour));
        for (let y = y0M; y < SHOP_FRONT_TILE_M; y += 0.075) {
          box(xM, y, wM, 0.018, "rgba(20,22,22,0.4)");
          box(xM, y + 0.018, wM, 0.014, "rgba(236,238,232,0.16)");
        }
        box(xM, y0M, wM, 0.06, css(colour, 0.6));
        for (let k = 0; k < 6; k += 1) box(xM + seededRandom(k + 121) * wM, y0M, 0.03 + seededRandom(k + 131) * 0.08, 0.3 + seededRandom(k + 141) * 0.8, "rgba(96,66,44,0.14)");
      };
      slats(0.1, bay - 0.15, 0, [128, 132, 126]);
      slats(bay + 0.05, bay - 0.15, 1.25, [122, 128, 124]);
      stand(bay + 0.3, bay * 0.5, 0.4, 151);
      for (const x of [0, bay - 0.05, SPAN_M - 0.1]) box(x, 0, 0.1, SHOP_FRONT_TILE_M, css(STEEL, 0.75));
    },
    // 4：木の格子戸（古い店）。腰は板、格子の奥は暗い。1枚は開いている。
    () => {
      room();
      for (let k = 0; k < 8; k += 1) {
        if (k === 3) continue;
        const x = k * leaf;
        box(x, 0, leaf, 0.42, css(DARK_WOOD, 0.95 + seededRandom(k + 171) * 0.2));
        for (let g = 0.045; g < leaf - 0.03; g += 0.075) box(x + g, 0.42, 0.026, 1.4, css(DARK_WOOD, 1.25));
        for (const y of [0.42, 1.1, 1.78]) box(x, y, leaf, 0.04, css(DARK_WOOD, 1.3));
        for (const e of [0, leaf - 0.045]) box(x + e, 0, 0.045, 1.82, css(DARK_WOOD, 1.35));
      }
      transom(1.82, DARK_WOOD);
    },
  ];
  return styles.map((draw) => () => {
    draw();
    awningShade();
  });
}

export function createShopFrontTexture(anisotropy: number) {
  const texture = bakedOrDrawn("facade-detail-shopfront", () => {
    const W = 768;
    const H = 384;
    const cell = document.createElement("canvas");
    cell.width = W;
    cell.height = H;
    const context = cell.getContext("2d", { willReadFrequently: true });
    const sheet = document.createElement("canvas");
    const target = sheet.getContext("2d");
    if (!context || !target) throw new Error("Canvas 2D is unavailable");
    const styles = drawShopFronts(context, W, H);
    sheet.width = W * styles.length;
    sheet.height = H;
    styles.forEach((draw, column) => {
      context.clearRect(0, 0, W, H);
      draw();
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

/** 道に沿って並ぶ店先1つ。right は、道から見て店先の幅の向き（単位ベクトル）。 */
export interface ShopFace {
  x: number;
  z: number;
  right: { x: number; z: number };
  widthM: number;
  /** 店の作り（絵の列）と、並べる区画の数。 */
  style: number;
  bays: number;
  /** 絵の右の区画から並べ始めてよい作りか。 */
  canStartRight: boolean;
  /** 左右反対と、端に来る区画を決める乱数（0〜1）。 */
  mirrorRoll: number;
  leadRoll: number;
}

export interface ShopView {
  mirrored: boolean;
  /** 絵の右の区画から並べ始める。 */
  startRight: boolean;
}

/** 隣とみなす、店先の端どうしのすき間（m）。路地1本を挟んでも、電車からは続いて見える。 */
const NEXT_SHOP_GAP_M = 10;
/** 同じ並びとみなす向きの差（cos 30°）。角を曲がった先の店とは比べない。 */
const SAME_ROW_COS = Math.cos(Math.PI / 6);

/** 右隣の店（同じ向きに並び、端がいちばん近い店）の番号。無ければ -1。 */
function rightNeighbour(faces: readonly ShopFace[], k: number) {
  const a = faces[k];
  let best = -1;
  let bestGap = NEXT_SHOP_GAP_M;
  faces.forEach((b, i) => {
    if (i === k || a.right.x * b.right.x + a.right.z * b.right.z < SAME_ROW_COS) return;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    if (Math.abs(dx) + Math.abs(dz) > 80 || dx * a.right.x + dz * a.right.z <= 0) return;
    const gap = Math.hypot(
      dx - (b.right.x * b.widthM + a.right.x * a.widthM) / 2,
      dz - (b.right.z * b.widthM + a.right.z * a.widthM) / 2,
    );
    // 同じすき間なら座標で決める。渡す順では決めない。
    if (gap < bestGap || (gap === bestGap && best >= 0 && (b.x - faces[best].x || b.z - faces[best].z) < 0)) {
      best = i;
      bestGap = gap;
    }
  });
  return best;
}

/**
 * 店ごとの見え方（左右反対、端に来る区画）。作りは5つしか無く、乱数だけで選ぶと隣どうしが同じ絵になるので、
 * 右隣が同じ作りの店は、端に来る区画を右隣の逆にする（右の区画から始められない陳列窓は、左右を逆にする）。
 * どちらの区画が端に来るかは、左右反対にするだけより見た目の差が大きい。
 * 答えは店の並びだけで決まり、faces の順（タイルの届いた順）によらない。
 */
export function arrangeShopViews(faces: readonly ShopFace[]): ShopView[] {
  const views: Array<{ mirrored: boolean; leadRight: boolean } | null> = faces.map(() => null);
  const resolve = (from: number) => {
    // 右隣へ、見え方の決まった店か、作りの違う店に当たるまでたどり、そこから戻りながら決める。
    const run = [from];
    for (let k = from; ;) {
      const next = rightNeighbour(faces, k);
      if (next < 0 || faces[next].style !== faces[k].style || run.includes(next)) break;
      run.push(next);
      if (views[next]) break;
      k = next;
    }
    for (let i = run.length - 1; i >= 0; i -= 1) {
      const face = faces[run[i]];
      const right = i + 1 < run.length ? views[run[i + 1]] : null;
      if (views[run[i]]) continue;
      views[run[i]] = {
        mirrored: right && !face.canStartRight ? !right.mirrored : face.mirrorRoll < 0.5,
        leadRight: face.canStartRight && (right ? !right.leadRight : face.leadRoll < 0.5),
      };
    }
  };
  faces.forEach((_, k) => { if (!views[k]) resolve(k); });
  return views.map((view, k) => {
    const { mirrored, leadRight } = view!;
    if (!faces[k].canStartRight) return { mirrored, startRight: false };
    // 左右反対に貼ると、端に来るのは並びの最後の区画になる。
    return { mirrored, startRight: mirrored ? leadRight !== (faces[k].bays % SHOP_FRONT_BAYS === 0) : leadRight };
  });
}
