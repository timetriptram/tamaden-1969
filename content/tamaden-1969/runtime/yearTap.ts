// 景色を短くタップすると年代が入れ替わる（2027-01-02 作者）。スマホでは年代のボタンが左上の隅にあり、把手に置いた親指からいちばん遠い。
// ボタンは残す（隠れた操作には、見えるボタンもある。principles.md「一つの体験として」）。ここは、どの指を「タップ」と数えるかの決まりだけを
// 持ち、画面も three も使わない。つなぐのは useYearTap.ts、指の動きを見るのは pointerInput.ts。
import type { CameraMode } from "./cameraControls.ts";

/** タップと数える長さの上限 [ms] と、そのあいだに動いてよい幅 [px]。作り値で、実機で触って決める。 */
export const TAP_MAX_MS = 300;
export const TAP_SLOP_PX = 10;
/** 続けて2度触れたら1度と数える間 [ms]。これより後なら、間違えて替えた人がすぐ戻せる。 */
export const TAP_GAP_MS = 500;
/** 続けての2度目とみなす、前に触れた所からの近さ [px]。 */
const SAME_PLACE_PX = 48;
/** 把手やボタンの縁からこれだけは数えない [px]。押し損ねた指で街を替えない。 */
export const TAP_MARGIN_PX = 16;

export interface Box { left: number; top: number; right: number; bottom: number }

/** 部品の箱に、数えない縁を足す。 */
export const withMargin = ({ left, top, right, bottom }: Box, margin = TAP_MARGIN_PX): Box =>
  ({ left: left - margin, top: top - margin, right: right + margin, bottom: bottom + margin });

/** その点が、数えない所（`holes`。把手・ボタンと縁、札）から外れた景色の上か。 */
export const onScenery = (x: number, y: number, holes: readonly Box[]) =>
  holes.every((hole) => x < hole.left || x > hole.right || y < hole.top || y > hole.bottom);

/** 指が触れたときの画面。 */
export interface TapScene {
  /** 読み込みと開いた直後の画が済み、始めの札も閉じて、乗っている。 */
  riding: boolean;
  /** 触ると閉じる・飛ばす物（一覧・視点の案内・ホームを歩くムービー）が出ている。その指は閉じるための指。 */
  dismissing: boolean;
  cameraMode: CameraMode;
  /** 俯瞰で電車から離れている。ダブルタップで電車へ戻るので、1度目のタップで街を替えない。 */
  mapDetached: boolean;
  inspecting: boolean;
  /** ガイドの途中でなければ null。`taught` はタップを教えたか（ガイドの札か「乗り方」で）、`ended` は終わりの札が出ているか。 */
  guide: { taught: boolean; ended: boolean } | null;
}

export function tapSwitchesYear({ riding, dismissing, cameraMode, mapDetached, inspecting, guide }: TapScene): boolean {
  if (!riding || dismissing || inspecting || cameraMode === "review" || (cameraMode === "map" && mapDetached)) return false;
  // 教える前は、見回す・押すを教えている。終わりの札は、どこかを触ると閉じる。
  return !guide || (guide.taught && !guide.ended);
}

/**
 * 触れた指を、景色のタップの候補にするかを決める。素早い2度目は数えない：景色のタップどうしならどこでも、ほかの所（閉じた札・消えたボタン・
 * 一覧の外）に触れた指なら、その同じ場所だけ。1度目で札が消えると、2度目は景色に当たるので、消えたあとの画面を見ても分からない。
 */
export function createTapGate() {
  let counted: number | null = null;
  let tappedMs = -Infinity;
  /** 数えない所に触れた指。両手で触るので、指ごとに持つ。 */
  const others = new Map<number, { x: number; y: number; atMs: number }>();
  return {
    down(id: number, x: number, y: number, atMs: number, eligible: boolean) {
      const again = atMs - tappedMs < TAP_GAP_MS
        || [...others.values()].some((other) => atMs - other.atMs < TAP_GAP_MS && Math.hypot(x - other.x, y - other.y) < SAME_PLACE_PX);
      counted = eligible && !again ? id : null;
      // 無視した2度目は覚えない。覚えると、続けて触る人の指がいつまでも数えられない。
      if (eligible) return;
      for (const [key, other] of others) if (atMs - other.atMs >= TAP_GAP_MS) others.delete(key);
      // マウスや一部の端末は、離すたびに同じ番号を使い回す。同じ番号なら、新しい方だけでよい。
      others.set(id, { x, y, atMs });
    },
    /** 札やボタンは離したときに消えるので、そこから数え直す。 */
    up(id: number, atMs: number) {
      const other = others.get(id);
      if (other) other.atMs = atMs;
    },
    counts: (id: number) => counted === id,
    tapped(atMs: number) { tappedMs = atMs; },
  };
}

/** 見せる四角と、上の字の行との縦のすき間 [px]。上の段のボタン・電車の札・ガイドの札のあいだと同じ。 */
const LINE_GAP_PX = 6;
/** 指の絵を置く所の、短い辺の下限 [px]。指の絵（64×80）が入らない画面では、タップを勧めずにボタンを指す。出したあとは、文の行が増えて少し狭くなっても出したままにする。 */
const AREA_MIN_PX = 64;
const AREA_KEEP_PX = 44;
export const areaFits = (area: Box | null, shown: boolean): area is Box =>
  area !== null && Math.min(area.right - area.left, area.bottom - area.top) >= (shown ? AREA_KEEP_PX : AREA_MIN_PX);

/** 幅 `left`〜`right` のうち、`boxes` の掛かる長さ。 */
function covered(left: number, right: number, boxes: readonly Box[]): number {
  let [end, sum] = [left, 0];
  for (const box of [...boxes].sort((a, b) => a.left - b.left)) {
    const from = Math.max(end, box.left);
    const to = Math.min(right, box.right);
    if (to > from) { sum += to - from; end = to; }
  }
  return sum;
}

/**
 * ガイドで、タップの範囲として見せる四角。上の段から運転台までの、画面の幅いっぱいの帯を1つで大まかに見せ、消えれば効く札の裏も入れる（2027-01-02 作者）。
 * 上の線は字を横切らない所に通す：ふつうは字の行（`lines`。電車の札・カメラの値・出典）のすぐ下。横向きのスマホは札と出典が横に並ぶので、ボタンの
 * すぐ下に通して、どちらも中に入れる。下の線は、幅の半分より広く効いている所まで下ろす。隅の行き先の札1つに合わせて切ると、実際より狭く見える。
 * 札が入りきらないほど低い画面では null。`parts` は部品とその縁で、運転台の部品は画面の下の端まで延びている。
 */
export function shownArea(width: number, height: number, parts: readonly Box[], lines: readonly Box[], card: Box): Box | null {
  const [left, right] = [TAP_MARGIN_PX, width - TAP_MARGIN_PX];
  const lower = parts.filter((part) => part.bottom >= height);
  const rowEnd = Math.max(0, ...parts.filter((part) => part.bottom < height).map((part) => part.bottom));
  const bottom = lower.map((part) => part.top).sort((a, b) => a - b)
    .find((y) => covered(left, right, lower.filter((part) => part.top <= y)) > (right - left) / 2) ?? height - TAP_MARGIN_PX;
  const holds = (top: number) => Math.max(left - card.left, top - card.top, card.right - right, card.bottom - bottom) <= TAP_MARGIN_PX;
  const top = [Math.max(rowEnd, ...lines.map((line) => line.bottom + LINE_GAP_PX)), rowEnd - TAP_MARGIN_PX + 1].find(holds);
  return top === undefined ? null : { left, top, right, bottom };
}

/** 数えない所を避けて取れる、いちばん広い四角。 */
export function widestScenery(width: number, height: number, pads: readonly Box[]): Box | null {
  const edge = { left: TAP_MARGIN_PX, top: TAP_MARGIN_PX, right: width - TAP_MARGIN_PX, bottom: height - TAP_MARGIN_PX };
  const lefts = [edge.left, ...pads.map((pad) => pad.right)].filter((x) => x >= edge.left);
  const rights = [edge.right, ...pads.map((pad) => pad.left)].filter((x) => x <= edge.right);
  let best: Box | null = null;
  let bestArea = 0;
  for (const left of lefts) for (const right of rights) {
    if (right <= left) continue;
    // この幅に掛かる部品を上から並べ、あいだの空きを見る。
    let top = edge.top;
    const blocks = pads.filter((pad) => pad.left < right && pad.right > left).sort((a, b) => a.top - b.top);
    for (const block of [...blocks, { top: edge.bottom, bottom: edge.bottom }]) {
      const bottom = Math.min(block.top, edge.bottom);
      const area = (right - left) * (bottom - top);
      if (bottom > top && area > bestArea) { best = { left, top, right, bottom }; bestArea = area; }
      top = Math.max(top, block.bottom);
    }
  }
  return best;
}

/** 指の丸の半径と、年の札を指から離す幅 [px]。 */
const FINGER_PX = 24;
const LABEL_GAP_PX = 10;
const VIEW_EDGE_PX = 10;
/** 空いた所を探す刻み [px]。 */
const SEARCH_STEP_PX = 4;
export const overlaps = (a: Box, b: Box) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

/** 替わった年の札の置き場所。指の上・左・右・下の順に試し、画面に収まって、指にも `avoid`（字・札・部品）にも掛からない所。どれも塞がっているとき（札の上を
    タップしたときなど）は、指からいちばん近い空いた所。 */
export function placeLabel(x: number, y: number, w: number, h: number, view: { width: number; height: number }, avoid: readonly Box[]): { left: number; top: number } {
  const away = FINGER_PX + LABEL_GAP_PX;
  const [maxLeft, maxTop] = [view.width - VIEW_EDGE_PX - w, view.height - VIEW_EDGE_PX - h];
  const places = [[x - w / 2, y - away - h], [x - away - w, y - h / 2], [x + away, y - h / 2], [x - w / 2, y + away]].map(([left, top]) => ({
    left: Math.max(VIEW_EDGE_PX, Math.min(maxLeft, left)),
    top: Math.max(VIEW_EDGE_PX, Math.min(maxTop, top)),
  }));
  const finger = { left: x - FINGER_PX, top: y - FINGER_PX, right: x + FINGER_PX, bottom: y + FINGER_PX };
  const clear = (place: { left: number; top: number }, gap = 0) => {
    const box = withMargin({ ...place, right: place.left + w, bottom: place.top + h }, gap);
    return ![finger, ...avoid].some((other) => overlaps(box, other));
  };
  const open = places.find((place) => clear(place));
  if (open) return open;
  let best = places[0];
  let bestAway = Infinity;
  for (let left = VIEW_EDGE_PX; left <= maxLeft; left += SEARCH_STEP_PX) for (let top = VIEW_EDGE_PX; top <= maxTop; top += SEARCH_STEP_PX) {
    const distance = Math.hypot(left + w / 2 - x, top + h / 2 - y);
    if (distance < bestAway && clear({ left, top }, LINE_GAP_PX)) { best = { left, top }; bestAway = distance; }
  }
  return best;
}
