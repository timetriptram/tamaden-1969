// 手続き的に描くテクスチャ（車体の塗装・舗装・砂利・枕木・敷石・瓦・波板・歩道・壁・地面の細部）。
// canvas に描いて THREE.Texture にするだけで、シーンの状態に依存しない。
import { deviceKindStore } from "./deviceBudget.ts";
import * as THREE from "three";
import { bakedOrDrawn } from "./bakedTextures.ts";
import { withRecipe } from "./frozenTree.ts";
import { bodyPaintColorAt, bodyPaintCreamFactorAt, bodyPaintHeightAtTextureV } from "./deha200Geometry.ts";
import { CAR_BODY_LENGTH } from "./deha200SideLayout.ts";

export function seededRandom(seed: number) {
  const value = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return value - Math.floor(value);
}

/**
 * Derives a tangent-space normal map from a base-color canvas via a Sobel
 * luminance gradient, so the surface detail already painted into base color
 * (asphalt grain, ballast facets, brick coursing) also breaks up specular
 * highlights instead of staying flat under a moving sun (RND-002: "単色
 * materialのみで完成扱いにしない"). No separate height/detail asset is
 * authored — this is a cheap derivation from the same canvas, not a new
 * texture pipeline.
 *
 * normalMap uses its own UV-transform uniform in three.js, independent of
 * map's, so wrapping/repeat/anisotropy are copied from `likeTexture` here;
 * a caller that mutates the base texture's `.repeat` after this call must
 * mirror that onto the returned normal map too.
 */
export function createNormalMapFromCanvas(sourceCanvas: HTMLCanvasElement, strength: number, likeTexture: THREE.Texture) {
  return finishNormalMap(new THREE.CanvasTexture(drawNormalMapCanvas(sourceCanvas, strength)), likeTexture);
}

/**
 * 「軽さ優先」では、その場で描いた絵を縦横半分にして送る（GPU の置き場が4分の1）。この端末の画面では 1 mm より細かい所は写らない。
 * 法線は元の大きさから出したあとで縮める（縮めた絵から出すと、凹凸の強さが変わる）。
 */
function halveOnLight<T extends { map: THREE.CanvasTexture; normalMap: THREE.Texture }>(made: T): T {
  deviceKindStore.whenLocked((kind) => {
    if (kind !== "light") return;
    for (const texture of [made.map, made.normalMap]) {
      const source = texture.image as HTMLCanvasElement;
      const half = document.createElement("canvas");
      half.width = source.width >> 1;
      half.height = source.height >> 1;
      const context = half.getContext("2d");
      if (!context) return;
      context.drawImage(source, 0, 0, half.width, half.height);
      texture.image = half;
      texture.needsUpdate = true;
    }
  });
  return made;
}

/** {@link createNormalMapFromCanvas} の設定を、焼いた法線にも入れる。 */
function finishNormalMap(texture: THREE.Texture, likeTexture: THREE.Texture) {
  // Non-color data (RND-TEX-001): normal maps must stay linear, never sRGB.
  texture.colorSpace = THREE.NoColorSpace;
  texture.wrapS = likeTexture.wrapS;
  texture.wrapT = likeTexture.wrapT;
  texture.repeat.copy(likeTexture.repeat);
  texture.anisotropy = likeTexture.anisotropy;
  return texture;
}

/** 明るさの勾配（Sobel）から法線を描く。 */
function drawNormalMapCanvas(sourceCanvas: HTMLCanvasElement, strength: number) {
  const { width, height } = sourceCanvas;
  const sourceContext = sourceCanvas.getContext("2d");
  if (!sourceContext) throw new Error("Canvas 2D is unavailable");
  const { data } = sourceContext.getImageData(0, 0, width, height);
  const luminanceAt = (x: number, y: number) => {
    const wrappedX = (x + width) % width;
    const wrappedY = (y + height) % height;
    const i = (wrappedY * width + wrappedX) * 4;
    return (data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114) / 255;
  };
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas 2D is unavailable");
  const output = context.createImageData(width, height);
  const normal = new THREE.Vector3();
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      // 3x3 Sobel operator over luminance, wrapped at the edges to match the
      // texture's own RepeatWrapping so tile seams do not show a bump.
      const gx = -luminanceAt(x - 1, y - 1) - 2 * luminanceAt(x - 1, y) - luminanceAt(x - 1, y + 1)
        + luminanceAt(x + 1, y - 1) + 2 * luminanceAt(x + 1, y) + luminanceAt(x + 1, y + 1);
      const gy = -luminanceAt(x - 1, y - 1) - 2 * luminanceAt(x, y - 1) - luminanceAt(x + 1, y - 1)
        + luminanceAt(x - 1, y + 1) + 2 * luminanceAt(x, y + 1) + luminanceAt(x + 1, y + 1);
      normal.set(-gx * strength, -gy * strength, 1).normalize();
      const i = (y * width + x) * 4;
      output.data[i] = Math.round((normal.x * 0.5 + 0.5) * 255);
      output.data[i + 1] = Math.round((normal.y * 0.5 + 0.5) * 255);
      output.data[i + 2] = Math.round((normal.z * 0.5 + 0.5) * 255);
      output.data[i + 3] = 255;
    }
  }
  context.putImageData(output, 0, 0);
  return canvas;
}

/** 塗膜のorange-peel微細textureだけを描く。塗り分けとは独立の層。 */
export function drawPaintGrain(context: CanvasRenderingContext2D, width: number, height: number) {
  for (let index = 0; index < 7200; index += 1) {
    const value = 218 + Math.floor(seededRandom(index + 201) * 29);
    const alpha = 0.025 + seededRandom(index + 811) * 0.045;
    context.fillStyle = `rgba(${value},${value},${value - 3},${alpha})`;
    const x = seededRandom(index + 1201) * width;
    const y = seededRandom(index + 1901) * height;
    context.fillRect(x, y, 0.5 + seededRandom(index + 2501) * 1.25, 0.35 + seededRandom(index + 3101) * 0.8);
  }
  context.strokeStyle = "rgba(63,72,67,.035)";
  context.lineWidth = 0.7;
  for (let y = 36; y < height; y += 57) {
    context.beginPath();
    context.moveTo(0, y + seededRandom(y) * 2);
    context.lineTo(width, y + seededRandom(y + 1) * 2);
    context.stroke();
  }
}

/**
 * 車体の塗装の使い込み（1969年5月）。塗り分けの上、塗膜の粒の下に重ねる。
 *
 * 判読した写真は Sassy 0102・0104・0118（1969年5月、白黒）。
 * - 裾（クリームの帯の下の緑）：どの写真でも下へ向かって暗い。0102（上屋の下の散った光）で、
 *   戸の上の緑はクリームの約 0.57 倍の明るさ、裾の下の縁は約 0.08 倍。下すぼまりの陰だけでは
 *   この差にならないので、路面からの汚れが載っているとした（inferred。白黒1枚では陰と汚れを
 *   分けきれない）。帯の下の辺で 0、車体の下の縁でいちばん濃い。
 * - クリームの帯：0118 の運転台の戸の腰と 0102 の前面に、縁のぼけた薄い曇りがある（observed）。
 *   位置は写真ごとに違い、決まった形は無いので、ごく薄く（濃い所で 4% ほど）置く。
 * 入れなかった物：外板の継ぎ目とリベット（側面には写っていない。保存車 IMG_20260812_134639 でも
 * 継ぎ目の無い面）、雨垂れの筋（読めない）、窓帯と屋根の際の緑のむら（読めない）。
 *
 * u は車体の長手で繰り返すので、曇りは左右の端でつながるように描く。texel は u が約 6 mm、
 * v が約 1.4 mm なので、丸く見えるよう縦長に描く。
 */
function drawBodyPaintWear(context: CanvasRenderingContext2D, width: number, height: number) {
  const span = bodyPaintHeightAtTextureV(1) - bodyPaintHeightAtTextureV(0);
  const rowAt = (y: number) => height - 1 - ((y - bodyPaintHeightAtTextureV(0)) / span) * (height - 1);
  // クリームの帯の上下の辺を、塗り分けの定義から探す（寸法をここへ写さない）。
  let creamBottomY = Number.NaN;
  let creamTopY = Number.NaN;
  for (let row = 0; row < height; row += 1) {
    const y = bodyPaintHeightAtTextureV(row / (height - 1));
    if (bodyPaintCreamFactorAt(y) > 0.5) {
      if (Number.isNaN(creamBottomY)) creamBottomY = y;
      creamTopY = y;
    }
  }
  if (Number.isNaN(creamBottomY)) return;

  // 裾の汚れ。
  const hemTop = rowAt(creamBottomY);
  const hem = context.createLinearGradient(0, hemTop, 0, height);
  hem.addColorStop(0, "rgba(34,32,28,0)");
  hem.addColorStop(0.45, "rgba(34,32,28,0.16)");
  hem.addColorStop(1, "rgba(34,32,28,0.42)");
  context.fillStyle = hem;
  context.fillRect(0, hemTop, width, height - hemTop);

  // クリームの帯の薄い曇り。
  const bandTop = rowAt(creamTopY);
  const bandBottom = rowAt(creamBottomY);
  context.save();
  context.beginPath();
  context.rect(0, bandTop, width, bandBottom - bandTop);
  context.clip();
  const texelAspect = (span / height) / (CAR_BODY_PAINT_TILE_M / width);
  for (let index = 0; index < 9; index += 1) {
    const cx = seededRandom(index + 4101) * width;
    const cy = bandTop + seededRandom(index + 4201) * (bandBottom - bandTop);
    const radiusM = 0.16 + seededRandom(index + 4301) * 0.22;
    const radiusU = radiusM / (CAR_BODY_PAINT_TILE_M / width);
    const alpha = 0.02 + seededRandom(index + 4401) * 0.022;
    for (const wrap of [-width, 0, width]) {
      context.save();
      context.translate(cx + wrap, cy);
      context.scale(1, 1 / texelAspect);
      const cloud = context.createRadialGradient(0, 0, 0, 0, 0, radiusU);
      cloud.addColorStop(0, `rgba(92,84,66,${alpha})`);
      cloud.addColorStop(1, "rgba(92,84,66,0)");
      context.fillStyle = cloud;
      context.beginPath();
      context.arc(0, 0, radiusU, 0, Math.PI * 2);
      context.fill();
      context.restore();
    }
  }
  context.restore();
}

/** 塗装の絵の u 方向1枚ぶんの長さ（車体の長さを 6 回で割る。`map.repeat` と同じ回数）。 */
const BODY_PAINT_REPEAT_U = 6;
const CAR_BODY_PAINT_TILE_M = CAR_BODY_LENGTH / BODY_PAINT_REPEAT_U;

/**
 * 車体外板の塗装map。
 *
 * 緑／クリームの境界をtextureのv方向へ焼き、uvのvを車体高さへ直結させる。
 * 頂点カラーで塗っていた間は、境界が各meshの分割密度へ量子化されていた
 * （側扉の戸板はySegments 12で1段83 mm）。texel 1.39 mmまで細かくなり、
 * meshの粗さから独立する。塗り分けの定義は bodyPaintColorAt のまま1本で、
 * ここはその関数を焼くだけである。
 *
 * uは長手方向でorange-peelを繰り返すためだけに使う。vは車体高さなので
 * 繰り返してはならず、wrapTはClampToEdgeにする。
 */
export function createBodyPaintTexture(anisotropy: number) {
  const width = 256;
  const height = 2048;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas 2D is unavailable");
  for (let row = 0; row < height; row += 1) {
    const y = bodyPaintHeightAtTextureV(row / (height - 1));
    const [r, g, b] = bodyPaintColorAt(y).map((channel) => Math.round(channel * 255));
    context.fillStyle = `rgb(${r},${g},${b})`;
    context.fillRect(0, height - 1 - row, width, 1);
  }
  drawBodyPaintWear(context, width, height);
  drawPaintGrain(context, width, height);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.ClampToEdgeWrapping;
  map.repeat.set(BODY_PAINT_REPEAT_U, 1);
  map.anisotropy = anisotropy;

  // 法線は塗膜の粗さだけから作る。塗り分けの色段差を法線へ持ち込むと、
  // 帯の境界が実在しない稜線として陰影に出てしまう。
  const grainCanvas = document.createElement("canvas");
  grainCanvas.width = 512;
  grainCanvas.height = 512;
  const grainContext = grainCanvas.getContext("2d");
  if (!grainContext) throw new Error("Canvas 2D is unavailable");
  grainContext.fillStyle = "#f4f1e7";
  grainContext.fillRect(0, 0, 512, 512);
  drawPaintGrain(grainContext, 512, 512);
  const normalMap = createNormalMapFromCanvas(grainCanvas, 0.06, map);
  return { map: withRecipe(map, "body-paint", "map"), normalMap: withRecipe(normalMap, "body-paint", "normalMap") };
}

/**
 * 塗り分けだけの平らな塗装（建物に隠れた電車のシルエット用、2026-10-16）。
 * `createBodyPaintTexture` と同じ `bodyPaintColorAt` から作り、塗膜の粒は
 * 入れない。シルエットは陰影を付けないので、緑とクリームの2色がそのまま出る。
 */
export function createBodyPaintFlatTexture() {
  const height = 512;
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas 2D is unavailable");
  for (let row = 0; row < height; row += 1) {
    const y = bodyPaintHeightAtTextureV(row / (height - 1));
    const [r, g, b] = bodyPaintColorAt(y).map((channel) => Math.round(channel * 255));
    context.fillStyle = `rgb(${r},${g},${b})`;
    context.fillRect(0, height - 1 - row, 1, 1);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.ClampToEdgeWrapping;
  return map;
}

/** Draw `paint` at (x, y) and at its wrapped copies, so a tile repeats without a seam. */
export function drawWrapped(size: number, x: number, y: number, reach: number, paint: (x: number, y: number) => void) {
  for (const dx of [-size, 0, size]) {
    for (const dy of [-size, 0, size]) {
      const px = x + dx;
      const py = y + dy;
      if (px + reach < 0 || px - reach > size || py + reach < 0 || py - reach > size) continue;
      paint(px, py);
    }
  }
}

/** One irregular polygon (a chip or a stone) of `facets` corners. */
export function stonePath(context: CanvasRenderingContext2D, x: number, y: number, radius: number, facets: number, seed: number) {
  context.beginPath();
  for (let f = 0; f < facets; f += 1) {
    const a = (f / facets) * Math.PI * 2 + seededRandom(seed + f * 11) * 0.8;
    const r = radius * (0.6 + seededRandom(seed + f * 13) * 0.4);
    const px = x + Math.cos(a) * r;
    const py = y + Math.sin(a) * r;
    if (f === 0) context.moveTo(px, py); else context.lineTo(px, py);
  }
  context.closePath();
}

/** Metres per repeat of the asphalt tile. Its uv is in metres (setPlanarUv, metric ribbons, the embedded paving). */
export const ASPHALT_TILE_M = 2.4;
/**
 * Asphalt base colour. Set against the colour photograph (東急フォトミュージアム 品番02088001900):
 * sunlit asphalt there is about half the sky's brightness and 0.6 of the kerb.
 * The old 0x686966 rendered at a third of the sky, the road reading near-black.
 */
export const ASPHALT_COLOUR = 0x969793;

/**
 * Worn 1960s asphalt, at real size: 2.4 m per tile, about 2.3 mm per texel.
 *
 * Read from the corridor's one colour photograph (東急フォトミュージアム 品番02088001900, 道玄坂
 * 1968) and Sassy 0112: a weathered mid-grey with the light aggregate
 * standing out of the binder as a dense speckle, not a smooth black sheet.
 * The previous tile was a dark field (#454744) crossed by fifteen long bezier
 * "cracks"; stretched over the street geometry those became the shingle and
 * wood-grain stripes, and its tone made the road read near-black against the
 * photographs. Large-scale patching stays with the ground detail tile.
 */
export function createAsphaltTexture(anisotropy: number) {
  let canvas: HTMLCanvasElement | undefined;
  const source = () => (canvas ??= drawAsphaltCanvas());
  const texture = bakedOrDrawn("asphalt", source);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = anisotropy;
  texture.repeat.set(1 / ASPHALT_TILE_M, 1 / ASPHALT_TILE_M);
  const normalMap = finishNormalMap(bakedOrDrawn("asphalt-normal", () => drawNormalMapCanvas(source(), ASPHALT_NORMAL_STRENGTH)), texture);
  return { map: texture, normalMap };
}

/**
 * 結合材の地と、骨材の粒の明るさ（canvas の sRGB の段）。
 *
 * 2026-12-23 に、1969年5月の写真の中で、同じ日なたの水平な面どうしを比べて決めた（白黒の写真なので、
 * 走査した値を sRGB とみて線形にした比。フィルムの調子は分からないので ±2割の幅がある）。
 *   Sassy 0111（大橋の西、南の歩道の縁から東を見る）：縁石の天端 ÷ 車道 ＝ 2.1、歩道 ÷ 車道 ＝ 1.5、
 *     横断歩道の白 ÷ 車道 ＝ 3.6（白は飛びかけ）。
 *   Sassy 0104（大橋、南の歩道から北を見る）：歩道の明るい面 ÷ 車道 ＝ 1.9。
 * 前の段（地 92、粒 118〜210）は、画面で 歩道 ÷ 車道 ＝ 2.4、白 ÷ 車道 ＝ 4.1 で、車道が写真より暗かった
 * （色の整えを外した画、route 2500 m の歩道から）。粒と地の明暗の差は、前とほぼ同じに保つ。
 * 当時の骨材と今の骨材は違うので、今の路面の写真の明るさには合わせない。
 */
const ASPHALT_BINDER_LEVEL = 132;
const ASPHALT_CHIP_LEVEL = [150, 235] as const;
/** 法線の強さ。粒と地の段の差が前の約 0.8 倍になったので、前の 0.45 を 1/0.8 倍して、凹凸の見え方を保つ。 */
const ASPHALT_NORMAL_STRENGTH = 0.56;

function drawAsphaltCanvas() {
  const size = 1024;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas 2D is unavailable");
  // Binder: grey with a fine grain and a gentle mottle a few centimetres across.
  const image = context.createImageData(size, size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const mottle = detailNoise((x / size) * 48, (y / size) * 48, 48, 41) - 0.5;
      const grain = seededRandom(x * 1.37 + y * 1031.7 + 5) - 0.5;
      const level = Math.max(0, Math.min(255, Math.round(ASPHALT_BINDER_LEVEL + mottle * 16 + grain * 18)));
      const offset = (y * size + x) * 4;
      image.data[offset] = level;
      image.data[offset + 1] = level;
      image.data[offset + 2] = level + 2;
      image.data[offset + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  // Aggregate: chips of 3-12 mm, worn flat on top so their faces are light.
  for (let index = 0; index < 26000; index += 1) {
    const x = seededRandom(index * 5 + 1) * size;
    const y = seededRandom(index * 5 + 2) * size;
    const big = seededRandom(index * 5 + 3);
    const radius = 0.7 + big * big * 3.6;
    const tone = Math.floor(ASPHALT_CHIP_LEVEL[0] + seededRandom(index * 5 + 4) * (ASPHALT_CHIP_LEVEL[1] - ASPHALT_CHIP_LEVEL[0]));
    context.fillStyle = `rgba(${tone},${tone},${tone - 4},${0.55 + seededRandom(index * 5 + 5) * 0.4})`;
    drawWrapped(size, x, y, radius, (px, py) => {
      stonePath(context, px, py, radius, 5, index);
      context.fill();
    });
  }
  // Pores and oil: small dark specks between the chips.
  for (let index = 0; index < 9000; index += 1) {
    const x = seededRandom(index * 3 + 70001) * size;
    const y = seededRandom(index * 3 + 70002) * size;
    const radius = 0.5 + seededRandom(index * 3 + 70003) * 1.2;
    context.fillStyle = "rgba(62,62,64,0.6)";
    drawWrapped(size, x, y, radius, (px, py) => context.fillRect(px - radius, py - radius, radius * 2, radius * 2));
  }
  return canvas;
}

/** Metres per repeat of the ballast tile (uv in metres, metric ribbon). */
export const BALLAST_TILE_M = 1.2;

/**
 * Crushed-stone ballast for the 専用軌道 section, at real size.
 *
 * This used to reuse createAsphaltTexture with a grey tint, which read as a
 * paved road surface rather than track ballast — the whole visual point of the
 * exclusive right-of-way is that it is NOT the paved 併用軌道 that starts at
 * 玉川通り. Ballast is individually visible angular stone, so the texture is
 * built from discrete lit/shadowed stones rather than fine asphalt grain.
 *
 * 東急フォトミュージアム 品番02088001741 (渋谷の出口, 1969-04) shows a mid-to-dark grey crushed
 * stone, packed level with the sleeper tops; nothing in it is warm. Stones are
 * 25-60 mm (about 11-26 texels at 1.2 m per 512). Until 2026-10-29 the tile
 * was repeated 240 times along a ribbon whose v already ran in eighths of a
 * metre, so every stone was squeezed about 70:1 into a transverse streak.
 */
export function createBallastTexture(anisotropy: number) {
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas 2D is unavailable");
  // The voids between stones: deep shadow and fines.
  context.fillStyle = "#2a2a2a";
  context.fillRect(0, 0, size, size);
  // 細粒：石のすき間を埋める砕けた小石（7〜19 mm）。写真 Sassy 0046 の手前では、石のあいだは
  // 真っ黒な穴の並びでなく、暗い小石で埋まっている（2026-12-23。それまで、すき間は無地の暗い地だった）。
  for (let index = 0; index < 5200; index += 1) {
    const x = seededRandom(index * 5 + 90001) * size;
    const y = seededRandom(index * 5 + 90002) * size;
    const radius = 1.5 + seededRandom(index * 5 + 90003) * 2.6;
    const tone = Math.floor(52 + seededRandom(index * 5 + 90004) * 64);
    drawWrapped(size, x, y, radius + 1, (px, py) => {
      context.fillStyle = `rgb(${tone},${tone},${tone - 1})`;
      stonePath(context, px, py, radius, 5, index + 17);
      context.fill();
    });
  }
  for (let index = 0; index < 2600; index += 1) {
    const x = seededRandom(index * 7 + 1) * size;
    const y = seededRandom(index * 7 + 2) * size;
    const radius = 5.5 + seededRandom(index * 7 + 3) * 7.5;
    // Andesite grey, neutral. Rust is not in the stone: it is laid on near the
    // rails by createBallastBedGeometry (the colour photograph at 二子玉川
    // shows the stone itself achromatic, warm only beside the rails).
    const tone = Math.floor(100 + seededRandom(index * 7 + 4) * 96);
    const rust = 0;
    drawWrapped(size, x, y, radius + 2, (px, py) => {
      // Shadow side (down-right), then the stone, then a lit facet.
      context.fillStyle = "rgba(20,19,17,0.55)";
      stonePath(context, px + radius * 0.22, py + radius * 0.26, radius, 6, index);
      context.fill();
      context.fillStyle = `rgb(${tone + rust},${tone},${tone - 2 - rust})`;
      stonePath(context, px, py, radius, 6, index);
      context.fill();
      // 石は平らな紙片でなく、角のある塊：光の当たる面（左上）と、陰の面（右下）を1枚ずつ重ねる
      // （2026-12-23。それまでは1色の多角形に淡い面を1枚で、紙吹雪のように見えた）。
      context.fillStyle = `rgba(18,17,16,${0.2 + seededRandom(index * 7 + 5) * 0.2})`;
      stonePath(context, px + radius * 0.24, py + radius * 0.26, radius * 0.62, 5, index + 5);
      context.fill();
      context.fillStyle = `rgba(255,255,250,${0.08 + seededRandom(index * 7 + 6) * 0.12})`;
      stonePath(context, px - radius * 0.2, py - radius * 0.22, radius * 0.55, 5, index + 3);
      context.fill();
    });
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = anisotropy;
  texture.repeat.set(1 / BALLAST_TILE_M, 1 / BALLAST_TILE_M);
  // The highest strength of the set: angular stones are the whole visual
  // point of ballast vs. paved road, so this is where a normal map earns
  // its cost most.
  const normalMap = createNormalMapFromCanvas(canvas, 0.9, texture);
  return halveOnLight({ map: texture, normalMap });
}

/**
 * Weathered timber sleeper (木まくらぎ), one sleeper end to end.
 *
 * Mapped once over a 2.2 m x 0.21 m sleeper: BoxGeometry's top face runs u
 * along the length, so the canvas is 2.2 : 0.21 (about 2 mm per texel).
 * 東急フォトミュージアム 品番02088001741 (渋谷の出口, 1969-04) shows the sleepers as pale bands
 * against the darker ballast: creosoted timber gone grey-brown in the sun, not
 * the uniform chocolate box they were. What it carries: grain running the
 * length, a few long checks that open into splits at the ends, darker end
 * grain, and at each rail seat the crushed, oil-dark patch under the foot with
 * the two spike heads (犬釘) either side of it. Oil drips darken the middle.
 * Tone is in the texture; the material colour and a per-instance tint (see
 * the sleeper InstancedMesh) only scale it.
 *
 * 2026-12-23：明るく、灰に寄せた。写真 Sassy 0046（白黒、信号所の脇から西）の手前で、枕木の上面は
 * あいだの砂利より明るい（線形の値で 0.040〜0.056 に対して砂利 0.011〜0.028。逆光で差は大きめに出る）。
 * 二子玉川のカラー写真（1969年ごろ、順光）では砂利とほぼ同じ明るさ（0.87倍）の淡い灰で、赤/青は砂利の
 * 1.06倍。それまでの絵は砂利の約0.6倍の濃い茶で、明暗が写真と逆だった。絵の色はほぼ無彩色にする：
 * 太陽の光が暖かいので、絵の赤/青が 1.13 だと画面では砂利の 1.46倍の茶に出る（測った値）。
 */
export function createSleeperTexture(anisotropy: number, lengthM: number, widthM: number, railSeatsM: readonly number[]) {
  const width = 1024;
  const height = Math.round((width * widthM) / lengthM);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas 2D is unavailable");
  const image = context.createImageData(width, height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const u = x / width;
      const v = y / height;
      // Grain: slow along the length, fast across it.
      const grain = detailNoise(u * 6, v * 40, 1e6, 7) - 0.5;
      const fine = detailNoise(u * 40, v * 160, 1e6, 13) - 0.5;
      const weather = detailNoise(u * 3, v * 2, 1e6, 29) - 0.5;
      // End grain and the last few centimetres go darker.
      const end = Math.min(u, 1 - u) * lengthM;
      const endShade = end < 0.06 ? 0.78 + end * 3.6 : 1;
      // Oil and grime between the rails, heaviest in the middle.
      const middle = Math.abs(u - 0.5) * lengthM;
      const oil = middle < 0.6 ? 1 - 0.1 * (1 - middle / 0.6) : 1;
      const level = (0.66 + grain * 0.16 + fine * 0.08 + weather * 0.12) * endShade * oil;
      const offset = (y * width + x) * 4;
      image.data[offset] = Math.max(0, Math.min(255, Math.round(level * 200)));
      image.data[offset + 1] = Math.max(0, Math.min(255, Math.round(level * 198)));
      image.data[offset + 2] = Math.max(0, Math.min(255, Math.round(level * 196)));
      image.data[offset + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  const px = (m: number) => (m / lengthM) * width;
  // Checks: long thin dark lines along the grain, opening into splits at the ends.
  context.lineCap = "round";
  for (let k = 0; k < 9; k += 1) {
    const y = (0.12 + seededRandom(k * 3 + 400) * 0.76) * height;
    const fromEnd = seededRandom(k * 3 + 401) < 0.5;
    const length = (0.15 + seededRandom(k * 3 + 402) * 0.55) * width;
    const x0 = fromEnd ? 0 : width - length;
    context.strokeStyle = `rgba(30,24,18,${0.45 + seededRandom(k + 410) * 0.3})`;
    context.lineWidth = 1 + seededRandom(k + 420) * 1.2;
    context.beginPath();
    context.moveTo(x0, y);
    for (let t = 1; t <= 8; t += 1) context.lineTo(x0 + (length * t) / 8, y + (seededRandom(k * 9 + t + 430) - 0.5) * 2.5);
    context.stroke();
  }
  // Rail seats: the crushed, oil-dark patch under the rail foot, and the spike heads.
  for (const seat of railSeatsM) {
    const cx = px(lengthM / 2 + seat);
    const foot = px(0.07);
    const gradient = context.createLinearGradient(cx - foot * 2.2, 0, cx + foot * 2.2, 0);
    gradient.addColorStop(0, "rgba(28,22,17,0)");
    gradient.addColorStop(0.3, "rgba(28,22,17,0.55)");
    gradient.addColorStop(0.7, "rgba(28,22,17,0.55)");
    gradient.addColorStop(1, "rgba(28,22,17,0)");
    context.fillStyle = gradient;
    context.fillRect(cx - foot * 2.2, 0, foot * 4.4, height);
    for (const side of [-1, 1]) {
      for (const along of [0.3, 0.7]) {
        const sx = cx + side * px(0.075);
        const sy = along * height;
        context.fillStyle = "rgba(58,42,30,0.95)"; // rusted spike head
        context.fillRect(sx - 5, sy - 5, 10, 10);
        context.fillStyle = "rgba(120,96,74,0.6)";
        context.fillRect(sx - 4, sy - 4, 4, 4);
      }
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = anisotropy;
  const normalMap = createNormalMapFromCanvas(canvas, 0.8, texture);
  return { map: texture, normalMap };
}

/**
 * Granite setts (敷石) in the track zone at 道玄坂上, at real size.
 *
 * Where they are: 東急フォトミュージアム 品番02088001900 (道玄坂, 1968, colour) shows the track
 * crossing at 道玄坂上 paved in light grey stone, set apart from the dark
 * asphalt of the road around it.
 * 東急フォトミュージアム 品番02088000114 (三軒茶屋, 1959) shows the same kind of stone paving
 * between the rails before 玉川通り was widened in 1962. By 1968-69 the widened
 * street carries the rails directly in asphalt (東急フォトミュージアム 品番02088000708 三軒茶屋 1968,
 * Sassy 0112 大橋), so setts are kept only at 道玄坂上.
 *
 * Pattern, read from the 8 mm colour film of デハ204 standing on the setts at 道玄坂上
 * (YouTube V7GWmHzqnMo, frames t028-t031, c. 1969; the only close view of this paving):
 * - The stones are slabs laid in rows ACROSS the track; the joints that show are the
 *   ones running across, and they end at the rails. Until 2026-12-23 the courses ran
 *   along the rails (read from 品番02088001900, where the track is seen side-on from far
 *   away and only the rails' own lines resolve).
 * - Row depth 0.36 m: inferred. The strip outside the outer rail (0.61 m, EMBEDDED_PAVING)
 *   shows 4-5 rows where it is about as deep as it is wide after foreshortening, i.e.
 *   0.3-0.4 m; 0.36 m is the 1尺2寸 slab. Stone lengths 0.5-0.9 m: assumed, the film shows
 *   them unequal and longer than the rows are deep, but does not resolve each one.
 * - Stone-to-stone brightness: measured in the same patch (between the rails, ahead of
 *   the car), the film's spread is about half the old texture's (5th percentile / median
 *   0.6-0.8 against 0.3-0.46 on screen; sd/mean 0.13-0.26 against 0.31-0.47). The old
 *   ±23 of 150 per stone plus a light or dark wash read as a checkerboard from the cab.
 *   Now ±8, no wash. The film is soft, so its spread is a lower bound; ±8 stays above it.
 * - Joints: thin, darker than the stone but not black, and uneven in width. Declared
 *   8-17 mm, about 0.5x the stone in linear light (was 12 mm at 0.3x).
 * - The mean stone colour is unchanged (light grey granite, 稲田石-like). Against the white
 *   guardrail in 品番02088001900 the stone is 0.46x; on screen 0.29x.
 * Not drawn: the border course along the outer edge and the cut stones against the rails
 * (the film shows both); they need the geometry's lateral position, not a repeating tile.
 * u is lateral metres, v is route metres; one tile is 2.16 m across x 5 rows (1.80 m).
 */
export const SETT = Object.freeze({ rowM: 0.36, rows: 5, tileAcrossM: 2.16 });
export function createSettTexture(anisotropy: number) {
  const pxPerM = 240;
  const width = Math.round(SETT.tileAcrossM * pxPerM);
  const height = Math.round(SETT.rowM * SETT.rows * pxPerM);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas 2D is unavailable");
  // Joints: sand, dirt and tar.
  context.fillStyle = "#74726c";
  context.fillRect(0, 0, width, height);
  const rowH = height / SETT.rows;
  // Stone lengths per row (m), each row summing to the tile; rows start at different
  // offsets so the cross joints do not line up.
  const rowStones = [[0.6, 0.84, 0.72], [0.9, 0.54, 0.72], [0.66, 0.66, 0.84], [0.78, 0.9, 0.48], [0.54, 0.72, 0.9]];
  for (let row = 0; row < SETT.rows; row += 1) {
    let x0 = seededRandom(row * 11 + 880) * width;
    rowStones[row].forEach((lengthM, index) => {
      const seed = row * 31 + index * 7 + 900;
      const tone = Math.floor(150 + (seededRandom(seed) - 0.5) * 16);
      // Each side keeps its own gap, 1-2 px (half of an 8-17 mm joint).
      const gap = (k: number) => 1 + seededRandom(seed * 3 + k);
      const x = x0 + gap(1);
      const y = row * rowH + gap(2);
      const w = lengthM * pxPerM - gap(1) - gap(3);
      const h = rowH - gap(2) - gap(4);
      x0 += lengthM * pxPerM;
      for (const dx of [0, -width]) {
        context.fillStyle = `rgb(${tone},${tone},${tone - 3})`;
        context.beginPath();
        context.roundRect(x + dx, y, w, h, 5);
        context.fill();
        // Granite grain: dark mica and white feldspar (same density per area as before).
        const grains = Math.round(lengthM * SETT.rowM * 1300);
        for (let k = 0; k < grains; k += 1) {
          const gx = x + dx + seededRandom(seed * 13 + k) * w;
          const gy = y + seededRandom(seed * 17 + k) * h;
          const dark = seededRandom(seed * 19 + k) < 0.45;
          context.fillStyle = dark ? "rgba(52,52,54,0.55)" : "rgba(236,236,230,0.45)";
          context.fillRect(gx, gy, 1.6, 1.6);
        }
      }
    });
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = anisotropy;
  texture.repeat.set(1 / SETT.tileAcrossM, 1 / (SETT.rowM * SETT.rows));
  const normalMap = createNormalMapFromCanvas(canvas, 1.2, texture);
  return { map: texture, normalMap };
}

/**
 * いぶし瓦の屋根、斜面1枚ぶん（軒から棟まで）。
 *
 * 屋根の uv は斜面ごとに v が軒0→棟1、u が棟に沿う向き（corridorFabric の
 * applyRoofUvs）で、建物の大きさに合わせて引き伸ばされる。そこで v は繰り返さず、
 * 1枚で斜面全体を描く：下端に軒瓦の列、上端に棟（熨斗瓦を重ねた太い帯）、間に
 * 14段の桟瓦。u は1枚に瓦4枚ぶんで、repeat で棟の向きに繰り返す（1棟の幅でおよそ
 * 実寸の瓦の幅になる数）。
 *
 * 写真：上通（東急フォトミュージアム 品番02088000788）・三軒茶屋（東急フォトミュージアム 品番02088000114）の木造2階は、暗い灰の和瓦の段と棟がはっきり見え、
 * 瓦ごとに明るさがむらになる。棟から下へ雨だれの汚れ。以前の模様は64画素の小さな
 * 帯の繰り返しで、上からも運転席からも無地の茶灰に見えていた。
 */
export function createKawaraRoofTexture(anisotropy: number) {
  let canvas: HTMLCanvasElement | undefined;
  const source = () => (canvas ??= drawKawaraRoofCanvas());
  const texture = bakedOrDrawn("kawara-roof", source);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.repeat.set(7, 1);
  texture.anisotropy = anisotropy;
  const normalMap = finishNormalMap(bakedOrDrawn("kawara-roof-normal", () => drawNormalMapCanvas(source(), 1.4)), texture);
  normalMap.wrapT = THREE.ClampToEdgeWrapping;
  return { map: texture, normalMap };
}

function drawKawaraRoofCanvas() {
  const width = 512;
  const height = 1024;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas 2D is unavailable");
  // canvas の上が棟（v=1）、下が軒（v=0）。
  const ridge = 70;
  const eave = 46;
  const courses = 14;
  const courseH = (height - ridge - eave) / courses;
  const tiles = 4;
  const tileW = width / tiles;
  context.fillStyle = "#3d3f43";
  context.fillRect(0, 0, width, height);
  for (let c = 0; c < courses; c += 1) {
    const y0 = ridge + c * courseH;
    for (let t = 0; t < tiles; t += 1) {
      const seed = c * 17 + t * 5 + 300;
      const tone = 92 + Math.round((seededRandom(seed) - 0.5) * 26);
      const x0 = t * tileW;
      // 桟瓦の波：瓦の片側が丸く盛り上がる（明）、反対側が谷（暗）。
      const gradient = context.createLinearGradient(x0, 0, x0 + tileW, 0);
      gradient.addColorStop(0, `rgb(${tone - 22},${tone - 21},${tone - 18})`);
      gradient.addColorStop(0.28, `rgb(${tone + 16},${tone + 17},${tone + 20})`);
      gradient.addColorStop(0.5, `rgb(${tone + 4},${tone + 5},${tone + 8})`);
      gradient.addColorStop(0.78, `rgb(${tone - 14},${tone - 13},${tone - 10})`);
      gradient.addColorStop(1, `rgb(${tone - 24},${tone - 23},${tone - 20})`);
      context.fillStyle = gradient;
      context.fillRect(x0, y0, tileW, courseH - 3);
      // 瓦の下端の影（次の段に重なる所）。
      context.fillStyle = "rgba(18,19,22,0.65)";
      context.fillRect(x0, y0 + courseH - 5, tileW, 5);
    }
  }
  // 軒瓦：丸い小口の列。
  context.fillStyle = "#2c2e31";
  context.fillRect(0, height - eave, width, eave);
  for (let t = 0; t < tiles; t += 1) {
    context.fillStyle = "#55575c";
    context.beginPath();
    context.arc(t * tileW + tileW * 0.3, height - eave * 0.45, eave * 0.32, 0, Math.PI * 2);
    context.fill();
  }
  // 棟：熨斗瓦を重ねた帯と、その上の冠瓦。
  context.fillStyle = "#2f3134";
  context.fillRect(0, 0, width, ridge);
  for (let k = 0; k < 3; k += 1) {
    context.fillStyle = "rgba(110,112,118,0.55)";
    context.fillRect(0, 14 + k * 17, width, 3);
  }
  // 雨だれの汚れ（棟から軒へ縦に）と、瓦ごとの細かいむら。
  for (let k = 0; k < 40; k += 1) {
    const x = seededRandom(k * 3 + 900) * width;
    const w = 6 + seededRandom(k * 3 + 901) * 22;
    const length = (0.2 + seededRandom(k * 3 + 902) * 0.7) * height;
    const gradient = context.createLinearGradient(0, ridge, 0, ridge + length);
    gradient.addColorStop(0, "rgba(22,22,20,0.22)");
    gradient.addColorStop(1, "rgba(22,22,20,0)");
    context.fillStyle = gradient;
    context.fillRect(x, ridge, w, length);
  }
  for (let k = 0; k < 9000; k += 1) {
    const g = 60 + Math.round(seededRandom(k + 2000) * 80);
    context.fillStyle = `rgba(${g},${g},${g + 3},0.18)`;
    context.fillRect(seededRandom(k + 3000) * width, seededRandom(k + 4000) * height, 1.5, 1.5);
  }
  return canvas;
}

/**
 * 波板トタン（亜鉛めっき鋼板の波板）、実寸。uv はメートル：u が波を横切る向き
 * （山のピッチ76 mm、宣言値の一般的な小波）、v が波に沿う向き。1枚で1.52 m × 1.8 m。
 *
 * 写真：大橋車庫0122（庫の隣の切妻小屋が波板鉄板張り、庫の屋根も同じ質感）、
 * 渋谷0046（線路脇に立てかけた波板）。灰色の亜鉛に、継ぎ目と釘の列から錆が流れる。
 */
export const CORRUGATED_TILE = Object.freeze({ acrossM: 1.52, alongM: 1.8 });
export function createCorrugatedTexture(anisotropy: number) {
  return drainSteps(createCorrugatedTextureSteps(anisotropy));
}

/** `createCorrugatedTexture` を、64行ごとに止まる歩みにした物（約 100 ms、layers/assets1969.ts が裏で進める）。描く画は同じ。 */
export function* createCorrugatedTextureSteps(anisotropy: number): Generator<void, { map: THREE.CanvasTexture; normalMap: THREE.Texture }> {
  const width = 640;
  const height = Math.round((width * CORRUGATED_TILE.alongM) / CORRUGATED_TILE.acrossM);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas 2D is unavailable");
  const ridges = Math.round(CORRUGATED_TILE.acrossM / 0.076);
  const image = context.createImageData(width, height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const wave = Math.sin((x / width) * ridges * Math.PI * 2);
      const stain = detailNoise((x / width) * 3, (y / height) * 2, 1e6, 83) - 0.5;
      const level = 128 + wave * 34 + stain * 30;
      const offset = (y * width + x) * 4;
      image.data[offset] = Math.max(0, Math.min(255, Math.round(level)));
      image.data[offset + 1] = Math.max(0, Math.min(255, Math.round(level + 2)));
      image.data[offset + 2] = Math.max(0, Math.min(255, Math.round(level + 5)));
      image.data[offset + 3] = 255;
    }
    if ((y + 1) % 64 === 0) yield;
  }
  context.putImageData(image, 0, 0);
  // 板の継ぎ目（重ね）と釘の列、そこから下へ流れる錆。
  for (const y of [0.02, 0.5]) {
    context.fillStyle = "rgba(40,36,32,0.5)";
    context.fillRect(0, y * height, width, 3);
    for (let k = 0; k < ridges; k += 2) {
      const x = ((k + 0.25) / ridges) * width;
      context.fillStyle = "rgba(60,40,24,0.8)";
      context.fillRect(x - 1.5, y * height + 6, 3, 3);
      const gradient = context.createLinearGradient(0, y * height + 6, 0, y * height + 6 + 60 + seededRandom(k + 50) * 160);
      gradient.addColorStop(0, "rgba(120,62,30,0.45)");
      gradient.addColorStop(1, "rgba(120,62,30,0)");
      context.fillStyle = gradient;
      context.fillRect(x - 3, y * height + 6, 6, 220);
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(1 / CORRUGATED_TILE.acrossM, 1 / CORRUGATED_TILE.alongM);
  texture.anisotropy = anisotropy;
  yield;
  const normalMap = createNormalMapFromCanvas(canvas, 2.2, texture);
  return halveOnLight({ map: texture, normalMap });
}

/**
 * 歩道のコンクリート、実寸（uv はメートル、平面に投影）。1枚で2.4 m角。
 *
 * 写真：大橋（Sassy 0112）・上通（東急フォトミュージアム 品番02088000788）の歩道は明るいコンクリートで、車道より明るく、汚れと
 * 補修のむらがある。目地は写っているが向きを揃えられない（uv が世界座標の平面
 * 投影なので、目地を描くと通りに対して斜めに走る）。そこで向きを持たない
 * 骨材の粒・むらだけを描き、目地は描かない。
 *
 * ひびも描かない（2026-12-23）。前は1枚に5本の折れ線を描いていて、2.4 m ごとに同じ形のひびが
 * どの歩道にも並んだ。Sassy 0111・0104（大橋の南の歩道、1969年5月）を拡げて見ても、歩道にひびは
 * 読めず、写っているのは、広くぼけた汚れと、色の違う補修の四角（0104）だけ。
 */
export const SIDEWALK_TILE_M = 2.4;
export function createSidewalkTexture(anisotropy: number) {
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas 2D is unavailable");
  const image = context.createImageData(size, size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const mottle = detailFbm(x / size, y / size, 3, 113) - 0.5;
      const grain = seededRandom(x * 2.3 + y * 811.7 + 17) - 0.5;
      const level = 168 + mottle * 30 + grain * 16;
      const offset = (y * size + x) * 4;
      image.data[offset] = Math.max(0, Math.min(255, Math.round(level)));
      image.data[offset + 1] = Math.max(0, Math.min(255, Math.round(level - 2)));
      image.data[offset + 2] = Math.max(0, Math.min(255, Math.round(level - 6)));
      image.data[offset + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  for (let k = 0; k < 3200; k += 1) {
    const g = Math.round(110 + seededRandom(k + 5000) * 110);
    context.fillStyle = `rgba(${g},${g},${g - 4},0.5)`;
    const r = 0.6 + seededRandom(k + 5100) * 1.6;
    drawWrapped(size, seededRandom(k + 5200) * size, seededRandom(k + 5300) * size, r, (px, py) => context.fillRect(px - r, py - r, r * 2, r * 2));
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(1 / SIDEWALK_TILE_M, 1 / SIDEWALK_TILE_M);
  texture.anisotropy = anisotropy;
  const normalMap = createNormalMapFromCanvas(canvas, 0.35, texture);
  return { map: texture, normalMap };
}


/**
 * Shared setup for a surface-detail tile.
 *
 * NoColorSpace, not sRGB: these are multiplier maps, not colour. Mid-grey has
 * to come out of the sampler as 0.5 so that `sample * 2` is exactly neutral;
 * decoding it as sRGB would land on 0.21 and darken every surface it touched.
 */
export function finishDetailTexture(canvas: HTMLCanvasElement, anisotropy: number) {
  return configureDetailTexture(new THREE.CanvasTexture(canvas), anisotropy);
}

function configureDetailTexture(texture: THREE.Texture, anisotropy: number) {
  texture.colorSpace = THREE.NoColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = anisotropy;
  return texture;
}

// 画素ごとに何度も呼ばれるので、呼ぶたびに関数を作らないよう外に出してある。
const wrapLattice = (value: number, period: number) => ((value % period) + period) % period;
const fade = (t: number) => t * t * (3 - 2 * t);

/**
 * Seamless value noise, 0..1, on a lattice that wraps at `period`.
 *
 * Wrapping is the whole point: these tiles are repeated across a road that
 * runs for a kilometre, and a lattice that does not close leaves a seam at
 * every tile edge — a grid, which is more conspicuous than the flat surface it
 * was meant to break up. `seededRandom` is a 1-D sine hash, so the two axes
 * are mixed with large odd multipliers before it sees them; feeding it
 * `cx + cy * k` directly correlates the axes and prints a plaid.
 */
export function detailNoise(x: number, y: number, period: number, seed: number) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = fade(x - xi);
  const fy = fade(y - yi);
  const x0 = wrapLattice(xi, period) * 127.1;
  const x1 = wrapLattice(xi + 1, period) * 127.1;
  const y0 = wrapLattice(yi, period) * 311.7;
  const y1 = wrapLattice(yi + 1, period) * 311.7;
  const s = seed * 74.7;
  const topLeft = seededRandom(x0 + y0 + s);
  const bottomLeft = seededRandom(x0 + y1 + s);
  const top = topLeft + (seededRandom(x1 + y0 + s) - topLeft) * fx;
  const bottom = bottomLeft + (seededRandom(x1 + y1 + s) - bottomLeft) * fx;
  return top + (bottom - top) * fy;
}

/** Four octaves of {@link detailNoise}, all wrapping at the tile. u,v in 0..1. */
export function detailFbm(u: number, v: number, basePeriod: number, seed: number) {
  let sum = 0;
  let total = 0;
  let amplitude = 1;
  for (let octave = 0; octave < 4; octave += 1) {
    const period = basePeriod * (1 << octave);
    sum += detailNoise(u * period, v * period, period, seed + octave * 17) * amplitude;
    total += amplitude;
    amplitude *= 0.5;
  }
  return sum / total;
}

/**
 * Ground detail: what makes a road stop reading as one grey rectangle.
 *
 * Two things are laid over each other. Broad patches, several metres across,
 * from a resurfacing history no single road ever escapes; and, in the alpha,
 * the polish worn into the wheel paths — a road is markedly smoother where
 * traffic runs than where it does not, and roughness variation is what the eye
 * reads as "this is asphalt" rather than "this is a grey plane".
 */
export function createGroundDetailTexture(anisotropy: number) {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas 2D is unavailable");
  const image = context.createImageData(size, size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const u = x / size;
      const v = y / size;
      // Patches a few metres across, then grain inside them.
      const patch = detailFbm(u, v, 2, 11) - 0.5;
      const grain = detailFbm(u, v, 8, 29) - 0.5;
      const tone = 0.5 + patch * 0.14 + grain * 0.07;
      // Wear is anti-correlated with the coarse patches: where the surface is
      // freshest it is also roughest.
      const rough = 0.5 - patch * 0.22 + grain * 0.05;
      const offset = (y * size + x) * 4;
      const level = Math.max(0, Math.min(255, Math.round(tone * 255)));
      image.data[offset] = level;
      image.data[offset + 1] = level;
      // A touch of hue split, so the patches are not purely a value change.
      image.data[offset + 2] = Math.max(0, Math.min(255, Math.round((tone + patch * 0.03) * 255)));
      image.data[offset + 3] = Math.max(0, Math.min(255, Math.round(rough * 255)));
    }
  }
  context.putImageData(image, 0, 0);
  return finishDetailTexture(canvas, anisotropy);
}

/**
 * Facade detail: openings, floor lines and staining at a fixed metric size.
 *
 * The traced buildings are instanced unit boxes, so before this the only thing
 * distinguishing a three-storey shop from an eleven-storey block was its
 * silhouette — the walls carried a single flat colour and gave the eye nothing
 * to judge scale against. The tile is deliberately quiet: the corridor's one
 * colour photograph shows near-achromatic walls whose interest comes from
 * signage, so this supplies structure and dirt, not colour.
 *
 * Three walls, not one. Until 2026-09-04 every facade in the corridor — the
 * 1,932 timber houses, the 看板建築 shopfronts and the RC blocks alike — took
 * ONE tile, the RC window grid below, projected in world space at a fixed
 * 3.4 m. Two things followed, and both were the author's report:
 *   - a 木造平屋 in a back lane carried the punched glazing of an office block,
 *     which is not a wall that existed in this district; and
 *   - because the projection is in WORLD space at one fixed scale, the grid ran
 *     straight through party walls, so a row of houses read as one continuous
 *     printed sheet rather than as separate buildings.
 * The first is fixed by giving each material family the wall it actually had.
 * The second by `perInstancePhase` in {@link applySurfaceDetail}, which offsets
 * the projection per building so no two neighbours share the grid's phase.
 *
 * `kind` is the wall, not the building: which construction the surface is, in
 * the terms REF-WRD-BUILDING-TYPOLOGY already uses for `facadeMaterial`.
 *   timber — 下見板張り. Horizontal lapped boarding, no window grid. Openings
 *            on a timber house are small, shuttered, and mostly on the street
 *            face, which is separate geometry (the shopfront), so the tile
 *            carries boarding and weathering only.
 *   mortar — 看板建築 render. A flat plastered sheet with panel joints and the
 *            occasional small punched opening; a 看板建築's street face is
 *            fire-resistant cladding laid flat over a timber house, so it must
 *            NOT be a grid.
 *   rc     — the banded window wall. Unchanged; this is what the tile was.
 * One tile spans `metresPerTile` on both axes, so the storey band lands on a
 * real storey when the caller passes that type's own storey height.
 */
/** Fallback tile size, for surfaces with no storey height of their own. */
export const DETAIL_FACADE_TILE_M = 3.4;
export type FacadeDetailKind = "timber" | "rc" | "kanban" | "kanban-tile" | "kanban-brick" | "rc-1969" | "mortar-1969" | "timber-1969";

/** Neutral-grey mottled ground for a detail tile, with rain streaking. */
export function paintWallGround(
  context: CanvasRenderingContext2D,
  size: number,
  seed: number,
  { mottle = 0.1, streak = 0.05, rough = 0.08 } = {},
) {
  const image = context.createImageData(size, size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const patch = detailFbm(x / size, y / size, 3, seed) - 0.5;
      // Rain runs down a wall, so the streak noise is stretched vertically.
      const run = detailNoise((x / size) * 12, (y / size) * 2, 12, seed + 18) - 0.5;
      const tone = 0.5 + patch * mottle + run * streak;
      const offset = (y * size + x) * 4;
      const level = Math.max(0, Math.min(255, Math.round(tone * 255)));
      image.data[offset] = level;
      image.data[offset + 1] = level;
      image.data[offset + 2] = level;
      image.data[offset + 3] = Math.max(0, Math.min(255, Math.round((0.5 + patch * rough) * 255)));
    }
  }
  context.putImageData(image, 0, 0);
}

export function createFacadeDetailTexture(anisotropy: number, kind: FacadeDetailKind = "rc") {
  return configureDetailTexture(bakedOrDrawn(`facade-detail-${kind}`, () => drawFacadeDetailCanvas(kind)), anisotropy);
}

function drawFacadeDetailCanvas(kind: FacadeDetailKind, timberWindow: "wide" | "none" | "shutter" = "wide"): HTMLCanvasElement {
  // 下見板を、窓のある区画・無い区画・雨戸を閉めた区画の3列にする。
  if (kind === "timber-1969") {
    const columns = (["wide", "none", "shutter"] as const).map((window) => drawFacadeDetailCanvas("timber", window));
    const sheet = document.createElement("canvas");
    sheet.width = columns[0].width * columns.length;
    sheet.height = columns[0].height;
    const target = sheet.getContext("2d");
    if (!target) throw new Error("Canvas 2D is unavailable");
    columns.forEach((column, k) => target.putImageData(column.getContext("2d")!.getImageData(0, 0, column.width, column.height), k * column.width, 0));
    return sheet;
  }
  // 2026-10-30512画素に上げ、写真（上通（東急フォトミュージアム 品番02088000788）・三軒茶屋（東急フォトミュージアム 品番02088000114）・道玄坂（東急フォトミュージアム 品番02088001900））に
  // 見える壁の要素を描き足した。タイルの下端が階の床、上端が上の階の床。
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas 2D is unavailable");
  // タイル1枚の実寸（階高）に対する位置を画素に。y は床から上へ（canvas は上が0）。
  const at = (fraction: number) => Math.round(fraction * size);
  const fromFloor = (fraction: number) => Math.round(size - fraction * size);
  /** 窓：暗い枠、ガラス（暗く、滑らか）、桟。glass の alpha を下げて磨いた面にする。 */
  const drawWindow = (x: number, y: number, w: number, h: number, opts: { frame: string; frameW: number; cols: number; rows: number; glass: string; curtains?: number[]; seed: number }) => {
    context.fillStyle = "rgba(30,30,30,0.7)"; // 開口の陰
    context.fillRect(x - 2, y - 3, w + 4, h + 5);
    context.fillStyle = opts.frame;
    context.fillRect(x, y, w, h);
    const paneW = (w - opts.frameW * (opts.cols + 1)) / opts.cols;
    const paneH = (h - opts.frameW * (opts.rows + 1)) / opts.rows;
    const panes: Array<[number, number, number, number]> = [];
    for (let c = 0; c < opts.cols; c += 1) {
      for (let r = 0; r < opts.rows; r += 1) {
        const px = x + opts.frameW + c * (paneW + opts.frameW);
        const py = y + opts.frameW + r * (paneH + opts.frameW);
        const curtain = opts.curtains?.[c % opts.curtains.length] ?? 0;
        // ガラスに映る空（上ほど明るい）。カーテンのある所は布の明るさ。
        const g = context.createLinearGradient(0, py, 0, py + paneH);
        if (curtain > 0) {
          g.addColorStop(0, `rgb(${150 + curtain},${146 + curtain},${136 + curtain})`);
          g.addColorStop(1, `rgb(${128 + curtain},${124 + curtain},${116 + curtain})`);
        } else {
          g.addColorStop(0, opts.glass);
          g.addColorStop(1, "rgb(52,56,60)");
        }
        context.fillStyle = g;
        context.fillRect(px, py, paneW, paneH);
        panes.push([px, py, paneW, paneH]);
      }
    }
    return panes;
  };
  const smoothGlass = (panes: Array<[number, number, number, number]>) => {
    const image = context.getImageData(0, 0, size, size);
    for (const [px, py, pw, ph] of panes) {
      for (let y = Math.round(py); y < Math.round(py + ph); y += 1) {
        for (let x = Math.round(px); x < Math.round(px + pw); x += 1) image.data[(y * size + x) * 4 + 3] = 40;
      }
    }
    context.putImageData(image, 0, 0);
  };
  /** 雨だれ：start から下へ薄れる縦の筋。 */
  const streaks = (x0: number, x1: number, y: number, length: number, count: number, seed: number, alpha: number) => {
    for (let k = 0; k < count; k += 1) {
      const x = x0 + seededRandom(seed + k * 3) * (x1 - x0);
      const w = 2 + seededRandom(seed + k * 3 + 1) * 6;
      const l = length * (0.4 + seededRandom(seed + k * 3 + 2) * 0.6);
      const g = context.createLinearGradient(0, y, 0, y + l);
      g.addColorStop(0, `rgba(40,40,40,${alpha})`);
      g.addColorStop(1, "rgba(40,40,40,0)");
      context.fillStyle = g;
      context.fillRect(x, y, w, l);
    }
  };

  /** 軒下・上の階の床の下の影（タイルの上端から下へ薄れる）と、足元の暗がり。 */
  const shade = (topDepth: number, topAlpha: number, baseDepth: number, baseAlpha: number) => {
    const top = context.createLinearGradient(0, 0, 0, at(topDepth));
    top.addColorStop(0, `rgba(20,20,20,${topAlpha})`);
    top.addColorStop(1, "rgba(20,20,20,0)");
    context.fillStyle = top;
    context.fillRect(0, 0, size, at(topDepth));
    const base = fromFloor(baseDepth);
    const g = context.createLinearGradient(0, base, 0, size);
    g.addColorStop(0, "rgba(34,32,28,0)");
    g.addColorStop(1, `rgba(34,32,28,${baseAlpha})`);
    context.fillStyle = g;
    context.fillRect(0, base, size, size - base);
  };
  /** 大きなしみ（雨と煤）：境のぼけた暗い斑を散らす。 */
  const blotches = (count: number, seed: number, alpha: number) => {
    for (let k = 0; k < count; k += 1) {
      const x = seededRandom(seed + k * 5) * size;
      const y = seededRandom(seed + k * 5 + 1) * size;
      const r = 20 + seededRandom(seed + k * 5 + 2) * 70;
      const g = context.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `rgba(30,30,28,${alpha * (0.5 + seededRandom(seed + k * 5 + 3))})`);
      g.addColorStop(1, "rgba(30,30,28,0)");
      drawWrapped(size, x, y, r, (px, py) => {
        context.fillStyle = g;
        context.save();
        context.translate(px - x, py - y);
        context.fillRect(x - r, y - r, r * 2, r * 2);
        context.restore();
      });
    }
  };
  if (kind === "timber") {
    // 木造（簓子下見）。写真：江戸東京たてもの園の長屋（Commons「Townhouse in the Edo-Tokyo
    // Open Air Architectural Museum 20090918-01」）、上通（東急フォトミュージアム 品番02088000788）・三軒茶屋（東急フォトミュージアム 品番02088000114）。
    //  - 横板は幅が1枚ずつ違い（15〜21 cm）、色も板ごとにばらつき、わずかに波打つ。
    //    ぴったり揃った線にしない（2026-10-30 作者）。
    //  - 縦の押縁は約0.8〜1.0 mおきで、間隔も太さも揃わない。
    //  - 窓は1階ぶんの壁に1つ（幅1.8 m×高さ1.15 m、壁の約25%、長屋の2階で測った約3割に
    //    近い）。大きなガラス戸2枚の奥に障子。戸袋は描かない。窓は壁の座標で並べるので、壁の角から
    //    離れて、壁の幅に整数個入る（applySurfaceDetail）。
    //  - 上端に胴差し（階の境の横材）とその下の影、足元の泥はね。
    paintWallGround(context, size, 131, { mottle: 0.14, streak: 0.06, rough: 0.12 });
    let y = size;
    let board = 0;
    while (y > 0) {
      const h = at((0.15 + seededRandom(board * 7 + 11) * 0.06) / 2.9);
      const top = y - h;
      const tone = (seededRandom(board * 7 + 12) - 0.5) * 0.2;
      // 板の明るさのばらつき（板1枚ずつ、横にもゆっくり変わる）。
      for (let x = 0; x < size; x += 16) {
        const local = tone + (detailNoise(x / 64 + board * 3.1, 0.5, 1e6, 141) - 0.5) * 0.12;
        context.fillStyle = local > 0 ? `rgba(255,252,244,${local})` : `rgba(20,18,16,${-local})`;
        context.fillRect(x, top, 16, h);
      }
      // 木目：板に沿った細い暗い筋。
      for (let k = 0; k < 3; k += 1) {
        context.fillStyle = "rgba(30,26,22,0.12)";
        const gy = top + seededRandom(board * 13 + k) * h;
        context.fillRect(0, gy, size, 1);
      }
      // 重ねの陰：わずかに波打つ（板の反り）。
      const wobble = seededRandom(board * 7 + 13) * 3;
      context.fillStyle = "rgba(24,22,20,0.42)";
      for (let x = 0; x < size; x += 32) {
        const dy = Math.sin((x / size) * Math.PI * 2 + board) * wobble;
        context.fillRect(x, y - 4 + dy, 32, 4);
      }
      context.fillStyle = "rgba(226,222,212,0.22)";
      context.fillRect(0, y, size, 1);
      y = top;
      board += 1;
    }
    let bx = at(0.15 / 2.9);
    let batten = 0;
    while (bx < size) {
      const w = 5 + Math.round(seededRandom(batten + 300) * 3);
      context.fillStyle = "rgba(30,28,24,0.38)";
      context.fillRect(bx + w, 0, 2, size);
      context.fillStyle = `rgba(${150 + Math.round(seededRandom(batten + 310) * 40)},${142 + Math.round(seededRandom(batten + 310) * 36)},${126 + Math.round(seededRandom(batten + 310) * 30)},0.55)`;
      context.fillRect(bx, 0, w, size);
      bx += at((0.8 + seededRandom(batten + 320) * 0.2) / 2.9);
      batten += 1;
    }
    blotches(8, 3100, 0.14);
    if (timberWindow === "none") {
      context.fillStyle = "rgba(48,40,32,0.8)";
      context.fillRect(0, 0, size, at(0.1 / 2.9));
      shade(0.2, 0.45, 0.3, 0.5);
      return canvas;
    }
    // 窓（床から0.8〜1.95 m、幅1.8 m）。
    const wx = at(0.55 / 2.9);
    const ww = at(1.8 / 2.9);
    const wy = fromFloor(1.95 / 2.9);
    const wh = fromFloor(0.8 / 2.9) - wy;
    context.fillStyle = "rgba(52,44,36,0.85)"; // 枠（鴨居・敷居・方立）
    context.fillRect(wx - 8, wy - 9, ww + 16, wh + 18);
    // 大きなガラス戸2枚（引き違い、中央に1本の桟）。細かく分かれた縦長のガラスが並ぶのは
    // 後の時代の建物（2026-10-30 作者）。
    const panes = drawWindow(wx, wy, ww, wh, { frame: "rgb(68,58,46)", frameW: 6, cols: 2, rows: 1, glass: "rgb(116,122,128)", curtains: [0, 18], seed: 1 });
    // ガラス越しの障子（東急フォトミュージアム 品番02088000788の2階の窓は明るい面に細い格子、長屋の写真も同じ）。
    // 片方は障子を開けていて、ガラスの奥が暗い。紙の面は粗く、ガラスの磨いた面は
    // 開いている側だけ（smoothGlass）。
    const [shojiPane, openPane] = panes;
    {
      const [px, py, pw, ph] = shojiPane;
      context.fillStyle = "rgb(206,202,190)";
      context.fillRect(px, py, pw, ph);
      context.fillStyle = "rgba(70,62,52,0.85)";
      const cols = 3;
      const rows = 5;
      for (let k = 1; k < cols; k += 1) context.fillRect(px + (k * pw) / cols - 1, py, 2, ph);
      for (let k = 1; k < rows; k += 1) context.fillRect(px, py + (k * ph) / rows - 1, pw, 2);
      context.fillStyle = "rgba(60,52,44,0.25)"; // 紙の日焼けと影
      context.fillRect(px, py + ph * 0.8, pw, ph * 0.2);
    }
    {
      // 開いている側も、奥半分に障子の端が見える。
      const [px, py, pw, ph] = openPane;
      context.fillStyle = "rgb(196,192,180)";
      context.fillRect(px + pw * 0.62, py, pw * 0.38, ph);
      context.fillStyle = "rgba(70,62,52,0.85)";
      context.fillRect(px + pw * 0.62, py, 3, ph);
      for (let k = 1; k < 5; k += 1) context.fillRect(px + pw * 0.62, py + (k * ph) / 5 - 1, pw * 0.38, 2);
    }
    smoothGlass([[openPane[0], openPane[1], openPane[2] * 0.6, openPane[3]]]);
    if (timberWindow === "shutter") {
      // 雨戸を閉めた窓：縦板4枚。
      context.fillStyle = "rgb(104,94,82)";
      context.fillRect(wx, wy, ww, wh);
      context.fillStyle = "rgba(28,24,20,0.6)";
      for (let k = 0; k <= 8; k += 1) context.fillRect(wx + (k * ww) / 8 - 1, wy, k % 4 === 0 ? 5 : 2, wh);
    }
    streaks(wx, wx + ww, wy + wh + 9, at(0.3), 6, 501, 0.16);
    // 胴差しとその下の影、足元の泥はね。
    context.fillStyle = "rgba(48,40,32,0.8)";
    context.fillRect(0, 0, size, at(0.1 / 2.9));
    shade(0.2, 0.45, 0.3, 0.5);
    return canvas;
  }

  if (kind === "mortar-1969" || kind === "rc-1969") {
    // 1969年の RC と、モルタルの横・裏の壁（houseFronts1969.ts）。地は無彩色で、色は棟ごとの色が持つ。
    const rc = kind === "rc-1969";
    const storey = rc ? 3.05 : 2.85;
    const ownColour: Array<[number, number, number, number]> = [];
    /**
     * 窓1つ。panes は左からのガラスの奥：c 白いカーテン、b 生成りのカーテン、h 片側だけのカーテン、d 暗い部屋。
     *
     * 2026-12-24 描き直し。それまでは全部が暗いガラスで、棟の色も窓に掛かっていた（赤茶のビルでは窓まで赤茶）。
     * 沿線の写真のビルは、暗い鋼の枠の奥の多くが白いカーテンで、所々が暗い（大橋の交差点の2棟：Sassy 0119、
     * 三軒茶屋の茶色のビル：『よみがえる玉電』46頁）。暗い窓ばかりの棟もある（上通の3階建て：東急フォトミュージアム 品番02088000788）。
     * 色は表示の色のまま描き、棟の色を掛けない（nodeMaterialHooks.ts の ownGlassColour）。どの窓が白いかは assumed。
     */
    const glassAt = (xM: number, wM: number, sillM: number, headM: number, panes: string, frame: string, splitM = 0) => {
      const x = at(xM / storey);
      const w = at(wM / storey);
      const y = fromFloor(headM / storey);
      const h = fromFloor(sillM / storey) - y;
      const rect = (rx: number, ry: number, rw: number, rh: number, style: string | CanvasGradient) => {
        context.fillStyle = style;
        context.fillRect(rx, ry, rw, rh);
      };
      const paneW = w / panes.length;
      const down = (top: string, bottom: string) => {
        const g = context.createLinearGradient(0, y, 0, y + h);
        g.addColorStop(0, top);
        g.addColorStop(1, bottom);
        return g;
      };
      [...panes].forEach((pane, c) => {
        const px = x + c * paneW;
        rect(px, y, paneW + 1, h, down("rgb(86,95,101)", "rgb(48,52,55)"));
        if (pane === "d") return;
        const wide = pane === "h" ? paneW * 0.5 : paneW + 1;
        const cloth = pane === "b" ? ["rgb(150,140,120)", "rgb(178,166,142)"] : ["rgb(166,166,160)", "rgb(196,195,187)"];
        rect(px, y, wide, h, down(cloth[0], cloth[1]));
        for (let k = 0; k < 6; k += 1) rect(px + ((k + seededRandom(8200 + c * 7 + k + xM * 11) * 0.7) * wide) / 6, y, wide / 18, h, "rgba(70,68,62,0.16)");
      });
      // 上の縁の陰（窓は壁の面より引っ込む）。
      rect(x, y, w, h * 0.16, "rgba(14,16,18,0.5)");
      const bar = 7;
      for (let c = 0; c <= panes.length; c += 1) rect(Math.min(x + w - bar, Math.max(x, x + c * paneW - bar / 2)), y, bar, h, frame);
      rect(x, y, w, bar, frame);
      rect(x, y + h - bar, w, bar, frame);
      if (splitM > 0) rect(x, fromFloor(splitM / storey), w, bar, frame);
      context.strokeStyle = "rgb(20,20,20)";
      context.lineWidth = 6;
      context.strokeRect(x, y, w, h);
      ownColour.push([x, y, w, h]);
      return { x, y, w, h };
    };
    const sill = (box: { x: number; y: number; w: number; h: number }) => {
      context.fillStyle = "rgba(190,190,188,0.6)";
      context.fillRect(box.x - 5, box.y + box.h, box.w + 10, 6);
      context.fillStyle = "rgba(40,40,40,0.35)";
      context.fillRect(box.x - 5, box.y + box.h + 6, box.w + 10, 4);
      streaks(box.x, box.x + box.w, box.y + box.h + 10, at(0.16), 4, 8100 + box.x, 0.14);
    };
    const steel = "rgb(62,66,67)";
    const wood = "rgb(98,84,66)";
    const slab = () => {
      context.fillStyle = "rgba(52,52,52,0.3)";
      context.fillRect(0, size - 9, size, 5);
    };
    /** 縦長の窓2つ。まわりに白い縁（三宿の4階建て：東急フォトミュージアム 品番02088000796、『よみがえる玉電』42頁）。 */
    const pair = (left: string, right: string) => {
      slab();
      for (const [x, pane] of [[0.35, left], [1.85, right]] as const) {
        context.fillStyle = "rgba(172,171,166,0.95)";
        context.fillRect(at((x - 0.09) / storey), fromFloor(2.59 / storey), at(1.03 / storey), at(1.93 / storey));
        glassAt(x, 0.85, 0.75, 2.5, pane, steel);
      }
    };
    /** 正面の4つの窓割りを、カーテンの多い組（0）と暗い組（1）で描く。どちらを使うかは窓の区画ごとに選ぶ（alternateCells）。 */
    const fronts = (state: 0 | 1): Array<() => void> => [
      () => { slab(); sill(glassAt(0, 3.05, 1.0, 2.45, state ? "ddhd" : "cchc", steel)); },
      // 上が大きく下が低い2段の割り。
      () => { slab(); sill(glassAt(0.08, 2.89, 0.72, 2.52, state ? "dddh" : "cbcd", steel, 1.22)); },
      () => { slab(); sill(glassAt(0.35, 2.35, 0.85, 2.4, state ? "ddh" : "cch", steel)); },
      () => (state ? pair("d", "h") : pair("cc", "cd")),
    ];
    const cells: Array<() => void> = rc
      ? [
          ...fronts(0),
          () => { slab(); },
          () => { slab(); sill(glassAt(1.1, 0.85, 1.05, 2.05, "dh", steel)); },
          ...fronts(1),
        ]
      : [
          () => undefined,
          () => { blotches(3, 8300, 0.12); },
          () => { sill(glassAt(0.95, 0.95, 1.0, 1.9, "db", wood)); },
          () => { sill(glassAt(0.6, 1.65, 0.9, 1.95, "cd", wood)); },
        ];
    const sheet = document.createElement("canvas");
    sheet.width = size * cells.length;
    sheet.height = size;
    const target = sheet.getContext("2d");
    if (!target) throw new Error("Canvas 2D is unavailable");
    cells.forEach((draw, column) => {
      context.clearRect(0, 0, size, size);
      paintWallGround(context, size, (rc ? 71 : 211) + column, rc ? { mottle: 0.07, streak: 0.02, rough: 0.05 } : { mottle: 0.13, streak: 0.03, rough: 0.08 });
      ownColour.length = 0;
      draw();
      smoothGlass(ownColour);
      target.putImageData(context.getImageData(0, 0, size, size), column * size, 0);
    });
    return sheet;
  }

  if (kind === "kanban" || kind === "kanban-tile" || kind === "kanban-brick") {
    // 看板建築の正面（2階から上、タイル1枚＝1階ぶん2.85 m）。看板建築は木造の店舗併用住宅の正面だけを
    // 燃えにくい材料で覆った様式で、ここではモルタル塗り（昭和10年代以降に広まった。白黒の写真では
    // 銅板やタイルと見分けられない）。写真（上通（東急フォトミュージアム 品番02088000788）の右、三宿（東急フォトミュージアム 品番02088000796）、三軒茶屋（東急フォトミュージアム 品番02088000793・02088000795）、道玄坂（東急フォトミュージアム 品番02088001900）の
    // 左）では、平らに塗った正面に、階ごとに横長のガラス窓が1つ開き、窓の上に水切りの細い帯、階の境に
    // 化粧の横線が通る。文字は描かない。窓は壁の座標で並べるので、正面の幅に整数個入る。
    // 2026-11-02 描き直し（作者「テクスチャが不自然、1960年代を意識してリアルに」）。東急フォトミュージアム 品番02088001900・02088000788・02088000796を
    // 4倍に拡げて見た違い：
    //  - 壁一面に同じ間隔の縦の筋を引いていたので、金属の波板の外壁に見えた。塗り壁の汚れは、水の落ちる
    //    所（横線の下、窓台の両端）から短く垂れ、ほかは鏝むらと細かい砂の肌、補修の跡のむら。
    //  - 窓は写真では暗い穴に見える（壁より奥に引っ込み、上と横に影）。カーテンを平らな明るい面で
    //    描いていたので、窓が白い板に見えた。奥は障子（下）。
    //  - 建具は木の引き違いのガラス戸（アルミサッシが広まるのは1960年代の終わりから）。框が太く、
    //    ガラスは横の桟2本で上中下に分かれる。
    const paintGround = () => {
      // 2026-11-02 タイル張り（"kanban-tile"）とレンガ色のタイル張り（"kanban-brick"）を足した。1960年代の
      // 東京のカラー写真（Commons の Roger W 1967「Tokyo Side Street in 1967」の左の白いタイルの正面、
      // 「Kanda-Jinbochō」の白と灰のタイルの正面）。窓・横線・汚れはモルタルと同じで、地だけが違う。
      if (kind === "kanban") {
        paintWallGround(context, size, 307, { mottle: 0.1, streak: 0.025, rough: 0.07 });
        // 鏝むら（短い弧）と砂の肌（細かい点）。
        for (let k = 0; k < 360; k += 1) {
          const x = seededRandom(k + 5400) * size;
          const y = seededRandom(k + 5500) * size;
          const r = 8 + seededRandom(k + 5600) * 22;
          context.strokeStyle = seededRandom(k + 5700) < 0.5 ? "rgba(255,255,255,0.025)" : "rgba(0,0,0,0.025)";
          context.lineWidth = 3;
          context.beginPath();
          context.arc(x, y, r, seededRandom(k + 5800) * 6, seededRandom(k + 5800) * 6 + 1.4);
          context.stroke();
        }
        for (let k = 0; k < 2400; k += 1) {
          const x = seededRandom(k + 7000) * size;
          const y = seededRandom(k + 9500) * size;
          context.fillStyle = seededRandom(k + 12000) < 0.5 ? "rgba(255,255,255,0.10)" : "rgba(0,0,0,0.10)";
          context.fillRect(x, y, 1.5, 1.5);
        }
        // 補修の跡：境のぼけた、少し明るい・暗い塗り直しのむら。
        for (let k = 0; k < 3; k += 1) {
          const x = seededRandom(k + 5900) * size;
          const y = at(0.2) + seededRandom(k + 5910) * at(0.6);
          const w = 60 + seededRandom(k + 5920) * 120;
          const h = 30 + seededRandom(k + 5930) * 60;
          const g = context.createRadialGradient(x, y, 0, x, y, Math.max(w, h) / 2);
          const light = k % 2 === 0;
          g.addColorStop(0, light ? "rgba(250,248,240,0.06)" : "rgba(40,38,34,0.05)");
          g.addColorStop(0.7, light ? "rgba(250,248,240,0.03)" : "rgba(40,38,34,0.025)");
          g.addColorStop(1, "rgba(0,0,0,0)");
          drawWrapped(size, x, y, Math.max(w, h), (px, py) => {
            context.save();
            context.translate(px - x, py - y);
            context.fillStyle = g;
            context.fillRect(x - w, y - h, w * 2, h * 2);
            context.restore();
          });
        }
        blotches(5, 5100, 0.08);
      } else {
        // 二丁掛（227×60 mm）を目地8 mmで馬目地に張る。1段＝約68 mm（12画素）、1枚＝約237 mm（タイルの幅に
        // 12枚）。タイルは1枚ずつ明るさが違い、レンガ色はその差が少し大きい（焼きむら。2026-12-24 差を半分に：三軒茶屋の交差点の赤いタイルの店は、
        // 『よみがえる玉電』46頁で一様に見え、強い差は電車から木の板の目に見えた）。釉の掛かった
        // タイルは塗り壁より滑らかなので、粗さ（alpha）を下げる。目地はタイルの色に対して、白いタイルでは
        // 汚れて暗く、レンガ色では明るい灰に見える。
        const brick = kind === "kanban-brick";
        const courses = 42;
        const perRow = 12;
        const courseH = size / courses;
        const tileW = size / perRow;
        const joint = 1.6;
        const image = context.createImageData(size, size);
        for (let y = 0; y < size; y += 1) {
          const course = Math.floor(y / courseH);
          const inJointY = y - course * courseH < joint;
          const shift = course % 2 === 0 ? 0 : tileW / 2;
          for (let x = 0; x < size; x += 1) {
            const u = (x + shift) % size;
            const column = Math.floor(u / tileW);
            const inJoint = inJointY || u - column * tileW < joint;
            const tileSeed = course * 31 + column * 7 + (brick ? 900 : 700);
            const spread = brick ? 0.11 : 0.07;
            const burnt = brick && seededRandom(tileSeed + 3) < 0.12 ? -0.05 : 0;
            const grain = (detailNoise(x / 9, y / 9, 1e6, 77) - 0.5) * 0.05;
            let tone = 0.5 + (seededRandom(tileSeed) - 0.5) * spread + burnt + grain;
            let rough = brick ? 0.42 : 0.3;
            if (inJoint) {
              tone = brick ? 0.56 : 0.4;
              rough = 0.55;
            }
            const offset = (y * size + x) * 4;
            const level = Math.max(0, Math.min(255, Math.round(tone * 255)));
            image.data[offset] = level;
            image.data[offset + 1] = level;
            image.data[offset + 2] = level;
            image.data[offset + 3] = Math.round(rough * 255);
          }
        }
        context.putImageData(image, 0, 0);
        blotches(4, 5150, 0.06);
      }
      // 階の境の化粧の横線（上端、0.12 m）：上の面が明るく、下に影と、そこから垂れる短い雨だれ。
      const bandH = at(0.12 / 2.85);
      context.fillStyle = "rgba(236,232,224,0.45)";
      context.fillRect(0, 0, size, bandH);
      context.fillStyle = "rgba(255,255,255,0.35)";
      context.fillRect(0, 0, size, 3);
      const underBand = context.createLinearGradient(0, bandH, 0, bandH + 14);
      underBand.addColorStop(0, "rgba(30,28,26,0.5)");
      underBand.addColorStop(1, "rgba(30,28,26,0)");
      context.fillStyle = underBand;
      context.fillRect(0, bandH, size, 14);
      streaks(0, size - 8, bandH + 4, at(0.22), 9, 5200, 0.09);
    };
    /**
     * 窓1つ。x と幅は画素、窓台と窓の上端は床からの高さ（m）。sashes 枚の引き違いのガラス戸。
     *
     * 2026-12-24 描き直し。それまでは、どの窓にも細かい格子の障子を立て、壁の色を窓にも掛けていた（緑の壁の
     * 店では障子まで緑）。沿線の写真の店では、窓は暗いガラスか、白っぽいカーテンを引いたガラスで、縦の框だけが目立つ
     * （三軒茶屋の交差点の赤いタイルの店：『よみがえる玉電』46頁、大橋の交差点：Sassy 0119、三宿：東急フォトミュージアム 品番02088000796）。
     * 窓の色は表示の色のまま描き、壁の色を掛けない（粗さの小さい画素が窓。nodeMaterialHooks.ts の ownGlassColour）。
     */
    const ownColour: Array<[number, number, number, number]> = [];
    const frameRgb = kind === "kanban" ? [98, 82, 64] : kind === "kanban-tile" ? [96, 102, 100] : [158, 156, 146];
    const kanbanWindow = (wx: number, ww: number, sillM: number, headM: number, sashes: number, seed: number, cracks = false) => {
      const wy = fromFloor(headM / 2.85);
      const wh = fromFloor(sillM / 2.85) - wy;
      const roll = (k: number) => seededRandom(seed * 53 + k + (kind === "kanban" ? 0 : kind === "kanban-tile" ? 400 : 800));
      // 開口の見込み（壁の厚み約10 cm）：上と左に濃い影、右と下に薄い影。
      const reveal = 10;
      context.fillStyle = "rgba(26,24,22,0.8)";
      context.fillRect(wx - reveal, wy - reveal, ww + reveal, wh + reveal);
      context.fillStyle = "rgba(120,116,108,0.5)";
      context.fillRect(wx + ww, wy - reveal / 2, reveal / 2, wh + reveal);
      // 部屋の暗がりに、空がうっすら映る。
      const room = context.createLinearGradient(0, wy, 0, wy + wh);
      room.addColorStop(0, "rgb(84,92,98)");
      room.addColorStop(1, "rgb(48,50,52)");
      context.fillStyle = room;
      context.fillRect(wx, wy, ww, wh);
      const sashW = ww / sashes;
      // カーテン：窓ごとに、全部引く・片側だけ・無し。布は白・生成り・薄い灰緑。
      const cloth = [[214, 208, 194], [202, 190, 164], [188, 194, 184]][Math.floor(roll(1) * 3)];
      const drawn = roll(2) < 0.45 ? sashes : roll(2) < 0.85 ? Math.max(1, Math.round(sashes * 0.5)) : 0;
      for (let s = 0; s < drawn; s += 1) {
        const x = wx + (roll(3) < 0.5 ? s : sashes - 1 - s) * sashW;
        const lit = context.createLinearGradient(0, wy, 0, wy + wh);
        lit.addColorStop(0, `rgb(${cloth.map((c) => Math.round(c * 0.72)).join()})`);
        lit.addColorStop(0.35, `rgb(${cloth.map((c) => Math.round(c * 1)).join()})`);
        lit.addColorStop(1, `rgb(${cloth.map((c) => Math.round(c * 0.92)).join()})`);
        context.fillStyle = lit;
        context.fillRect(x, wy, sashW, wh);
        for (let k = 0; k < 5; k += 1) {
          context.fillStyle = "rgba(60,54,44,0.2)";
          context.fillRect(x + ((k + roll(s * 7 + k + 10) * 0.6) * sashW) / 5, wy, sashW / 14, wh);
        }
      }
      // 上の框の下に落ちる影。
      const shadow = context.createLinearGradient(0, wy, 0, wy + wh * 0.3);
      shadow.addColorStop(0, "rgba(16,16,18,0.6)");
      shadow.addColorStop(1, "rgba(16,16,18,0)");
      context.fillStyle = shadow;
      context.fillRect(wx, wy, ww, wh * 0.3);
      // 建具：塗りの正面は木、タイルの正面は鋼、レンガ色の正面は明るく塗った鋼。横の桟は1本。引き違いの内側の戸は少し暗い。
      const stile = kind === "kanban" ? 9 : 6;
      const bar = wy + Math.round(wh * (roll(4) < 0.5 ? 0.3 : 0.62));
      for (let s = 0; s < sashes; s += 1) {
        const x = Math.round(wx + s * sashW);
        const w = Math.round(sashW);
        context.fillStyle = `rgb(${frameRgb.map((c) => Math.round(c * (s % 2 === 0 ? 1 : 0.8))).join()})`;
        context.fillRect(x, wy, stile, wh);
        context.fillRect(x + w - stile, wy, stile, wh);
        context.fillRect(x, wy, w, stile);
        context.fillRect(x, wy + wh - stile, w, stile);
        context.fillRect(x, bar, w, 5);
      }
      // 外周の暗い線。壁の色を掛ける画素と掛けない画素の境で、明るい布の色が壁の側ににじむのを止める。
      context.strokeStyle = "rgb(20,20,20)";
      context.lineWidth = 6;
      context.strokeRect(wx, wy, ww, wh);
      ownColour.push([wx, wy, ww, wh]);
      // 窓台（水切り）：上の面が明るく、下に影。両端から雨だれが垂れる。
      const sillY = wy + wh;
      context.fillStyle = "rgba(214,210,200,0.6)";
      context.fillRect(wx - 12, sillY, ww + 24, 6);
      context.fillStyle = "rgba(34,32,30,0.5)";
      context.fillRect(wx - 12, sillY + 6, ww + 24, 4);
      streaks(wx - 14, wx - 2, sillY + 9, at(0.42), 3, 5300 + wx, 0.2);
      streaks(wx + ww + 2, wx + ww + 14, sillY + 9, at(0.42), 3, 5310 + wx, 0.2);
      streaks(wx, wx + ww, sillY + 9, at(0.16), Math.max(2, Math.round(ww / 60)), 5320 + wx, 0.1);
      // 窓の角から走る細いひび（モルタルが乾いて縮むと開口の角から割れる）。タイル張りには描かない。
      if (kind === "kanban" && cracks) {
        context.strokeStyle = "rgba(40,38,34,0.35)";
        context.lineWidth = 1;
        for (const [sx, sy, dx, dy] of [[wx + ww + reveal, wy - reveal, 1, -1], [wx - reveal, sillY + 9, -1, 1]] as const) {
          let x = sx;
          let y = sy;
          context.beginPath();
          context.moveTo(x, y);
          for (let t = 0; t < 6; t += 1) {
            x += dx * (5 + seededRandom(t + sx) * 8);
            y += dy * (5 + seededRandom(t + sy) * 9);
            context.lineTo(x, y);
          }
          context.stroke();
        }
      }
    };
    // 窓の割りの型（2026-11-02 作者「バラバラの建築のはずなのに窓の位置が全部揃っていて整然と見える」）。
    // 写真（三軒茶屋（東急フォトミュージアム 品番02088000778）、上通（東急フォトミュージアム 品番02088000788）の左、道玄坂（東急フォトミュージアム 品番02088001900）の左、Commons の Roger W 1967「Tokyo Side Street in 1967」
    // 「Kanda-Jinbochō」）では、隣り合う店で窓の数・幅・高さがまちまちで、窓の無い平らな正面（看板を
    // 掛ける面）も多い。型ごとに模様の列を分け（タイル1枚の幅に1列）、店ごとに列を選ぶ
    // （applySurfaceDetail の variants、corridorFabric の KANBAN_WINDOW_LAYOUTS）。
    const layouts: Array<() => void> = [
      // 0：幅の広い窓1つ（4枚）。
      () => kanbanWindow(at(0.15), at(0.7), 0.8, 1.9, 4, 1, true),
      // 1：窓2つ（2枚ずつ）。
      () => {
        kanbanWindow(at(0.1), at(0.33), 0.85, 1.85, 2, 2, true);
        kanbanWindow(at(0.57), at(0.33), 0.85, 1.85, 2, 3);
      },
      // 2：縦長の窓3つ（2枚ずつ、上端が高い）。
      () => {
        for (const [k, x] of [0.1, 0.4, 0.7].entries()) kanbanWindow(at(x), at(0.2), 0.8, 2.1, 2, 4 + k);
      },
      // 3：片側に寄せた窓（3枚）と、小さな窓。
      () => {
        kanbanWindow(at(0.1), at(0.44), 0.8, 1.9, 3, 7, true);
        kanbanWindow(at(0.68), at(0.15), 1.2, 1.85, 1, 8);
      },
      // 4：窓の無い正面。浅く彫った枠（上と左に影、下と右に光）だけ。
      () => {
        const x0 = at(0.06);
        const x1 = at(0.94);
        const y0 = fromFloor(2.45 / 2.85);
        const y1 = fromFloor(0.5 / 2.85);
        context.fillStyle = "rgba(30,28,26,0.35)";
        context.fillRect(x0, y0, x1 - x0, 4);
        context.fillRect(x0, y0, 4, y1 - y0);
        context.fillStyle = "rgba(250,248,240,0.3)";
        context.fillRect(x0, y1 - 3, x1 - x0, 3);
        context.fillRect(x1 - 3, y0, 3, y1 - y0);
        streaks(x0, x1, y1, at(0.25), 5, 5400, 0.1);
      },
    ];
    const sheet = document.createElement("canvas");
    sheet.width = size * layouts.length;
    sheet.height = size;
    const sheetContext = sheet.getContext("2d");
    if (!sheetContext) throw new Error("Canvas 2D is unavailable");
    layouts.forEach((draw, column) => {
      context.clearRect(0, 0, size, size);
      ownColour.length = 0;
      paintGround();
      draw();
      shade(0.1, 0.2, 0.2, 0.22);
      smoothGlass(ownColour);
      sheetContext.putImageData(context.getImageData(0, 0, size, size), column * size, 0);
    });
    return sheet;
  }

  // rc：鉄筋コンクリートのビル。当時は新しいので汚れは少なく、窓割りは規則的でよい
  // （2026-10-30 作者、帯窓より窓1つずつの割りが良い）。中桟の無い1枚ガラス（東急フォトミュージアム 品番02088000798・
  // 0805・1900）。カーテンを閉めた窓を明るく塗ると白い壁の四角に見えた（同作者「白壁が変、
  // 窓だけで良い」）ので、窓はすべてガラスにし、窓台の白い帯も縁も描かない。ガラスは区画ごとに
  // 映り込みの明るさだけ変える。床の線（スラブの縁の陰）は薄く残す。
  paintWallGround(context, size, 71, { mottle: 0.06, streak: 0.025, rough: 0.05 });
  context.fillStyle = "rgba(52,52,52,0.35)";
  context.fillRect(0, size - 10, size, 6);
  const bay = size / 2;
  const glassAll: Array<[number, number, number, number]> = [];
  const glassTones = ["rgb(132,140,148)", "rgb(112,120,128)"];
  for (let column = 0; column < 2; column += 1) {
    const x = column * bay + bay * 0.2;
    const w = bay * 0.6;
    const y = fromFloor(2.25 / 3.05);
    const h = fromFloor(0.95 / 3.05) - y;
    // 縁も描かない（同作者「窓の縁も不要、単純で良い」）：ガラスの四角だけ。
    const g = context.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, glassTones[column]);
    g.addColorStop(1, "rgb(60,64,68)");
    context.fillStyle = g;
    context.fillRect(x, y, w, h);
    glassAll.push([x, y, w, h]);
  }
  smoothGlass(glassAll);
  return canvas;
}

/**
 * 現場打ちコンクリート（擁壁・銀座線の高架・北の擁壁）の細部。世界座標に投影する
 * 掛け算の模様（applySurfaceDetail）で、uv の無い押し出しの形にもそのまま効く。
 * 1枚で3.6 m角：打ち継ぎの横の目地（0.6 mごと）、縦の目地（1.8 mごと）、型枠を留めた
 * 穴、上から流れる雨だれ、白い析出、全体のむら。仕上げは写真から読めないので当時の
 * 一般的な現場打ちとしての宣言値（REC-3）。
 */
export const CONCRETE_DETAIL_TILE_M = 3.6;
export function createConcreteDetailTexture(anisotropy: number) {
  return drainSteps(createConcreteDetailTextureSteps(anisotropy));
}

/** 歩みを全部その場で進めて、終わりの値を返す。 */
export function drainSteps<T>(steps: Generator<unknown, T>): T {
  for (;;) {
    const next = steps.next();
    if (next.done) return next.value;
  }
}

/**
 * `createConcreteDetailTexture` を、64行ごとに止まる歩みにした物。画素ごとのノイズで約 130 ms
 * かかるので、2025年版を見ているあいだに裏で1969年版を組むとき（layers/assets1969.ts）は、
 * 1 frame に1歩ずつ進める。描く画は同じ。
 */
export function* createConcreteDetailTextureSteps(anisotropy: number): Generator<void, ReturnType<typeof finishDetailTexture>> {
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas 2D is unavailable");
  const image = context.createImageData(size, size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const u = x / size;
      const v = y / size;
      const mottle = detailFbm(u, v, 4, 91) - 0.5;
      const streak = detailNoise(u * 48, v * 1.5, 48, 97) - 0.5;
      const tone = 0.5 + mottle * 0.12 + Math.min(0, streak) * 0.22;
      const offset = (y * size + x) * 4;
      const level = Math.max(0, Math.min(255, Math.round(tone * 255)));
      image.data[offset] = level;
      image.data[offset + 1] = level;
      image.data[offset + 2] = level;
      image.data[offset + 3] = Math.max(0, Math.min(255, Math.round((0.5 + mottle * 0.1) * 255)));
    }
    if ((y + 1) % 64 === 0) yield;
  }
  context.putImageData(image, 0, 0);
  const px = size / CONCRETE_DETAIL_TILE_M;
  for (let k = 0; k < 6; k += 1) {
    context.fillStyle = "rgba(60,60,60,0.5)";
    context.fillRect(0, Math.round(k * 0.6 * px), size, 2);
  }
  for (const xm of [0, 1.8]) {
    context.fillStyle = "rgba(60,60,60,0.45)";
    context.fillRect(Math.round(xm * px), 0, 2, size);
  }
  for (let xm = 0.225; xm < CONCRETE_DETAIL_TILE_M; xm += 0.45) {
    for (let ym = 0.3; ym < CONCRETE_DETAIL_TILE_M; ym += 0.6) {
      context.fillStyle = "rgba(70,70,70,0.7)";
      context.beginPath();
      context.arc(xm * px, ym * px, 2.5, 0, Math.PI * 2);
      context.fill();
    }
  }
  for (let k = 0; k < 9; k += 1) {
    const x = seededRandom(k + 700) * size;
    const y = Math.round((1 + Math.floor(seededRandom(k + 710) * 4)) * 0.6 * px);
    const g = context.createLinearGradient(0, y, 0, y + 70);
    g.addColorStop(0, "rgba(250,250,250,0.35)");
    g.addColorStop(1, "rgba(250,250,250,0)");
    context.fillStyle = g;
    context.fillRect(x, y, 3 + seededRandom(k + 720) * 6, 70);
  }
  return finishDetailTexture(canvas, anisotropy);
}

