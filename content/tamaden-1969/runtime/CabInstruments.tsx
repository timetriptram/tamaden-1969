"use client";

import { LeverGuideTop, LeverGuideTrack, type LeverGuidePhase } from "./LeverGuide.tsx";
import { useRef, type KeyboardEvent, type PointerEvent, useLayoutEffect } from "react";
import { brakeHandleDegrees, masterHandleDegrees, reverserKeyDegrees } from "./deha200Interior.ts";
import { HudValue } from "./HudValue.tsx";
import { HUD_WIDEST } from "./hudWidest.ts";
import interiorLayout from "../reference/annotations/REF-VEH-DEHA200-INTERIOR-LAYOUT.json" with { type: "json" };
import { ReverserLever } from "./ReverserLever.tsx";
import type { ReverserBlock, ReverserPosition } from "./reverser.ts";
import { STOP_GAUGE_MARKS, STOP_GAUGE_RANGE_M, hasPassedStop, stopGaugeOpacity, stopGaugePosition } from "./stopGaugeScale.ts";
import { trFor, useLocale, useTr, type Locale } from "./locale.ts";

/*
 * 運転台の計器。画面の飾りではなく運転の道具なので、実物の見え方に寄せて
 * 大きく描く——白い文字板の速度計と、鋳物の蓋の上で回る主幹制御器の把手。
 * 数字のパネルを並べるより、針と把手の角度のほうが一目で読める。
 */

const SPEED_MAX_KMH = 60;

/*
 * 速度計はデハ200の運転台の眉型の計器（1999年の運転台写真、3Dは deha200CabDetail.ts の
 * drawWindow）：めっきの縁の内側に太い黒い角丸の枠、白い文字板。目盛りは両端が下がる
 * 弧で、弧の上に数字、針は文字板の下の外にある軸から立つ。画面ではブレーキ弁の上に
 * 置く（実車も速度計はブレーキ弁の奥。2026-10-30 作者）。
 */
const EYEBROW = { w: 200, h: 112 };
const EYEBROW_FACE = { x: 15, y: 13, w: 170, h: 86 };
const EYEBROW_PIVOT = { x: EYEBROW.w / 2, y: EYEBROW_FACE.y + EYEBROW_FACE.h * 1.38 };
const EYEBROW_R = EYEBROW_FACE.h * 1.06;
/** 弧の半分の開き（度）。3Dの文字板と同じ決め方。 */
const EYEBROW_HALF = (Math.asin(Math.min(0.95, (EYEBROW_FACE.w * 0.4) / EYEBROW_R)) * 180) / Math.PI;

const speedAngle = (kmh: number) =>
  -EYEBROW_HALF + (Math.max(0, Math.min(kmh, SPEED_MAX_KMH + 1.5)) / SPEED_MAX_KMH) * EYEBROW_HALF * 2;

const polar = (cx: number, cy: number, r: number, deg: number) => {
  const rad = (deg * Math.PI) / 180;
  // SSRとクライアントで最後の桁が揃わないので丸める（hydration mismatch）。
  const round = (v: number) => Math.round(v * 100) / 100;
  return { x: round(cx + Math.sin(rad) * r), y: round(cy - Math.cos(rad) * r) };
};

export function Speedometer({ speed }: { speed: number }) {
  const tr = useTr();
  const { x: cx, y: cy } = EYEBROW_PIVOT;
  const ticks = [];
  for (let v = 0; v <= SPEED_MAX_KMH; v += 2) {
    const major = v % 10 === 0;
    const mid = !major && v % 5 === 0;
    const a = speedAngle(v);
    const outer = polar(cx, cy, EYEBROW_R, a);
    const inner = polar(cx, cy, EYEBROW_R - (major ? 13 : mid ? 9 : 6), a);
    ticks.push(<line key={v} x1={outer.x} y1={outer.y} x2={inner.x} y2={inner.y} strokeWidth={major ? 2.4 : 1.1} />);
  }
  const numerals = [];
  for (let v = 0; v <= SPEED_MAX_KMH; v += 10) {
    const p = polar(cx, cy, EYEBROW_R + 11, speedAngle(v));
    numerals.push(<text key={v} x={p.x} y={p.y}>{v}</text>);
  }
  const arcFrom = polar(cx, cy, EYEBROW_R, -EYEBROW_HALF);
  const arcTo = polar(cx, cy, EYEBROW_R, EYEBROW_HALF);
  const f = EYEBROW_FACE;
  return (
    <div className="speedometer" role="meter" aria-label={tr("速度計", "Speedometer")} aria-valuemin={0} aria-valuemax={SPEED_MAX_KMH} aria-valuenow={Math.round(speed)} aria-valuetext={`${Math.round(speed)} km/h`}>
      <svg viewBox={`0 0 ${EYEBROW.w} ${EYEBROW.h}`} aria-hidden="true">
        <defs>
          <linearGradient id="spd-bezel" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#b9bbbe" />
            <stop offset="1" stopColor="#6f7277" />
          </linearGradient>
          <clipPath id="spd-face-clip">
            <rect x={f.x} y={f.y} width={f.w} height={f.h} rx="12" />
          </clipPath>
        </defs>
        {/* 枠（めっきの縁・黒い枠・文字板）は透かして景色を通し、目盛り・数字・針ははっきり描く。 */}
        <g className="speedometer-body">
          <rect x="0" y="0" width={EYEBROW.w} height={EYEBROW.h} rx="14" fill="url(#spd-bezel)" />
          <rect x="5" y="5" width={EYEBROW.w - 10} height={EYEBROW.h - 10} rx="20" fill="#1b1a18" />
          <rect x={f.x} y={f.y} width={f.w} height={f.h} rx="12" fill="#dddbd5" />
        </g>
        <g clipPath="url(#spd-face-clip)">
          <path d={`M${arcFrom.x} ${arcFrom.y} A${EYEBROW_R} ${EYEBROW_R} 0 0 1 ${arcTo.x} ${arcTo.y}`} fill="none" stroke="#24231f" strokeWidth="2.2" />
          <g className="speedometer-ticks" stroke="#24231f" strokeLinecap="butt">{ticks}</g>
          <g className="speedometer-numerals" fill="#1b1c1a">{numerals}</g>
          <text className="speedometer-unit" x={cx} y={f.y + f.h - 8}>km/h</text>
          <g className="speedometer-needle" style={{ transform: `rotate(${speedAngle(speed)}deg)`, transformOrigin: `${cx}px ${cy}px` }}>
            <path d={`M${cx - 1.6} ${cy - 22} L${cx} ${cy - EYEBROW_R - 4} L${cx + 1.6} ${cy - 22} Z`} fill="#111" />
          </g>
        </g>
      </svg>
    </div>
  );
}

/* ツーハンドル。作者が撮った保存車の写真1（運転台、2026-10-07）を、射影変換で真上から
   見た姿へ直し、それをなぞって描く（2026-10-21）。主幹制御器は蓋の奥の辺と左右の辺の
   4点を、ブレーキ弁は台の奥の辺と左右の辺の4点を長方形へ写し、奥行きは円いもの（逆転器
   の鍵の台の上面・ブレーキ弁の台の手前の半円）が真円になる値に決めた。これで辺は傾かず
   直角になる。寸法の単位は作者が撮った保存車の写真1の横の画素（主幹制御器の蓋の幅318）で、2つの大きさの
   釣り合いも写真のとおり。どちらも把手の軸（根元の中心）を原点に置き、奥（北）の稜線は
   2つとも軸から125で揃える。ブレーキ弁の台は2026-10-23に、作者が撮った保存車の写真1の全体に合わせたカメラで
   読み直した（3Dの photo1Plan.base と同じ）。
   触る所（把手・握り・鍵）ははっきり、台と蓋は少し透かして3Dの景色を通す。
   - 主幹制御器（三菱 AB-54-6MDB）：真鍮の蓋は奥（北）がまっすぐで、運転士側（南）の
     左右の角は同じR75。縁はぐるりと同じ太さ18。軸は右寄りで奥の辺の近く。断は右前、
     上から見て時計回りに、断から1が45°、1〜4は30°おき、4はほぼ運転士の真正面（3Dの
     把手と同じ実物の角度、2026-12-20 の動画）。段は把手の反対側（根元
     の運転士側）の刻印で読む——写真では「断」の字と小さな角の印。左に逆転器の鍵（四角い
     穴）。前後のレバーは時計の針のように鍵の軸のまわりを回って左の縁の前・後を指し、
     止めは同じ半径の上、左の真横（「断」）を挟んでほぼ上下対称の2か所。逆転器まわりだけは、
     作者が保存車を真上から撮った動画で読み直した（2026-12-25、MC_REVERSER）。
   - ブレーキ弁（三方弁）：鋳物の台は奥が平らで運転士側が半円（R151）のD形、半円の中心が
     弁の頭（軸）。運転士から見て左の手前（8時ごろ）が切。上から見て反時計回りに、
     電制1〜3（節度）→ 空気ブレーキ → 右の真横の非常。他の三方弁に倣い、回すほど強い
     （作者指定 2026-10-08）。角度は3Dの把手と同じ（2026-12-20 作者）。 */
/**
 * 画面の把手の角度は、3Dの把手と同じ実物の角度を使う（2026-12-20 作者「実物と違うと
 * 言われないよう、角度はそのまま、把手の長さなどで収める」）。主幹制御器は断35・1〜4が
 * 80/110/140/170、ブレーキ弁は切23・電制46/61/76・常用最大103・非常178
 * （REF-VEH-DEHA200-INTERIOR-LAYOUT。両端と主幹制御器は 2026-12-20 の動画、ブレーキ弁の
 * 途中は『三菱電機』1959年2月号の、玉川線の連節車の図）。
 * - ブレーキ弁の緩めは、画面も3Dも「切」1つ（2026-12-26 作者）。
 * - 2026-11-13〜12-20 は、ブレーキ弁だけ画面用の角度（切0・電制25/45/65・常用最大105・
 *   非常130）だった。
 */
const masterAngles = masterHandleDegrees;
const UI_BRAKE_DEG = interiorLayout.cab.brakeValve.degreesCounterClockwise;
const DYNAMIC_STEPS = interiorLayout.cab.brakeValve.commandAtDynamicSteps;
/** ↓キー・制動ボタンで1段ずつ進む指令の梯子。電制3段のあと、常用最大まで空気を足す。 */
export const BRAKE_COMMAND_LADDER = [0, ...DYNAMIC_STEPS, 0.75, 0.875, 1];

/** 2つの枠の縦の範囲（軸＝0）。主幹制御器の握り玉の上端からブレーキ弁の把手の下端まで。 */
/** 北の稜線（奥の辺）の、軸からの距離。2つで同じ。 */
const NORTH = -125;
/** 枠は北の稜線の15上から始まり、縦の範囲は2つで同じ（軸と北の稜線の高さが揃う）。
 *  下端はブレーキ弁の台の手前（軸から110）のすぐ下で切り、絵を力行・制動のボタンへ
 *  寄せる。手前へ回したブレーキ弁の把手と、断から先の主幹制御器の握り玉は枠の外へ
 *  はみ出して描く。ブレーキ弁の枠は台の左端で切る。 */
const HANDLE_FRAME_TOP = NORTH - 15;
const HANDLE_FRAME_HEIGHT = 258;
/** 主幹制御器の把手の倍率と、蓋・逆転器を右へずらす量。どちらも掛けない（1 と 0）：
 *  軸は蓋の中の実物の位置、把手は作者が撮った保存車の写真1から読んだ長さ。実物の角度
 *  （4 がほぼ真下）で握り玉が画面の下へ出ないようにするため（2026-12-20 作者）。1024×768 と
 *  横にしたスマホ（812×375）で、4 の握り玉の下の端は画面の下から約 3 px 上。縦のスマホ
 *  （375×812）では、下の力行のボタンに約 4 px かかる。
 *  2026-10-30〜12-20 は、把手を1.25倍にして軸を40左へ置いていた（作者「前後のレバーより
 *  主幹の把手が小さい」）。その形だと、26°おきの角度でも 4 で握り玉が画面の下へ出ていた
 *  （1024×768 で約 19 px、縦のスマホでは力行のボタンに約 21 px）。 */
const MC_HANDLE_SCALE = 1;
const MC_LID_SHIFT = 0;
/** 逆転器（前後のレバー）の台の中心（把手の軸が原点）。3D と同じく、保存車を真上から撮った動画で、蓋の左の端と
 *  奥の端から読んだ位置（REF-VEH-DEHA200-INTERIOR-LAYOUT の reverser.at2026_12_22）。蓋の「断」の字の真横に来る。
 *  2026-12-25 までは、斜めの写真から読んだ位置（運転士側へ約 1.9 cm 寄っていた）で、把手を1.25倍にしていた
 *  ころの軸の台を避けて、0.8倍・12左にしてあった。 */
const MC_REVERSER = { x: -129, y: -5 };
/** 止め2つの向き。左の真横（「断」）を挟んでほぼ上下対称（同じ動画）。3D と同じデータ。 */
const REVERSER_STOP_DEG = interiorLayout.cab.masterController.photo1Plan.reverser.stopDegrees;
const MASTER_VIEWBOX = { x: -218 + MC_LID_SHIFT, y: HANDLE_FRAME_TOP, w: 350, h: HANDLE_FRAME_HEIGHT };
/** ブレーキ弁の台（作者が撮った保存車の写真1から読んだ D 形）は、運転士側の半円の中心を弁の頭（軸）に合わせる
 *  （2026-11-13 作者「元の絵のテイストのまま軸中心を半円の中心にあわせる」）。前は半円の中心が
 *  軸より70奥にあった。枠は台の奥の辺の15上から始め、左右は軸を真ん中に置く。主幹制御器と
 *  軸の高さは揃えない。 */
const BV_BASE_SHIFT = { x: -24, y: 70 };
const BRAKE_VIEWBOX = { x: -175, y: NORTH + BV_BASE_SHIFT.y - 15, w: 350, h: HANDLE_FRAME_HEIGHT };
const viewBoxOf = (box: { x: number; y: number; w: number; h: number }) => `${box.x} ${box.y} ${box.w} ${box.h}`;
const PIVOT = { x: 0, y: 0 };

/** ブレーキ弁の角度（上から見て反時計回り、0＝左の真横）を、図の向き（0＝前、時計回り）へ。 */
const brakeToScreen = (degrees: number) => -90 - degrees;

/**
 * 把手を指で回す。角度は握った把手の向きから続けて数える（atan2 の ±180° で
 * 折り返さない）。主幹制御器を4の先まで回すと −180° を跨ぎ、断へ跳んで戻って
 * いた（2026-10-30）。数えた角度は把手の可動域 `range`（図の向き）の外の空きの
 * 真ん中で止めるので、行き過ぎても端に留まり、戻せばすぐ把手が付いて来る。
 */
function useDrag(
  onAngle: (screenDeg: number) => void,
  center: { x: number; y: number },
  viewBox: { x: number; y: number; w: number; h: number },
  handleDeg: number,
  range: readonly [number, number],
  onGrab: () => void,
) {
  const svgRef = useRef<SVGSVGElement>(null);
  const dragging = useRef(false);
  /** 最後に数えた角度（図の向き、折り返さない）。 */
  const lastDeg = useRef(handleDeg);
  /** 握った瞬間の枠。離すまでこれで角度を測る——途中で周りの表示が変わって
   *  枠が動いても、把手の中心が指の下から逃げない。 */
  const grabBox = useRef<DOMRect | null>(null);
  const pick = (event: PointerEvent<SVGSVGElement>) => {
    const box = grabBox.current;
    if (!box) return;
    const dx = event.clientX - (box.left + ((center.x - viewBox.x) / viewBox.w) * box.width);
    const dy = event.clientY - (box.top + ((center.y - viewBox.y) / viewBox.h) * box.height);
    if (Math.hypot(dx, dy) < box.width * 0.06) return;
    const raw = (Math.atan2(dx, -dy) * 180) / Math.PI;
    const turned = lastDeg.current + ((((raw - lastDeg.current) % 360) + 540) % 360) - 180;
    // 止めは可動域の外の空きの真ん中。そこまでは近いほうの端に留まる。
    const slack = (360 - (range[1] - range[0])) / 2;
    lastDeg.current = Math.max(range[0] - slack, Math.min(range[1] + slack, turned));
    onAngle(lastDeg.current);
  };
  return {
    svgRef,
    /** 握りを離したことにする。もう片方の把手に戻されたあと、指が少し動いただけで入れ直さないように。 */
    drop: () => { dragging.current = false; grabBox.current = null; },
    // 回すのは把手を握ったときだけ。台や刻印を触っても動かない。
    grip: {
      onPointerDown: (event: PointerEvent<SVGGElement>) => {
        // ドラッグで画面の文字が選択されたり、要素ごと掴まれたりしないように。
        event.preventDefault();
        dragging.current = true;
        lastDeg.current = handleDeg;
        onGrab();
        grabBox.current = svgRef.current?.getBoundingClientRect() ?? null;
        svgRef.current?.setPointerCapture(event.pointerId);
      },
    },
    handlers: {
      onPointerMove: (event: PointerEvent<SVGSVGElement>) => { if (dragging.current) pick(event); },
      onPointerUp: () => { dragging.current = false; grabBox.current = null; },
      onPointerCancel: () => { dragging.current = false; grabBox.current = null; },
    },
  };
}

/** 前後のレバーの向き（図の向き）。3Dの把手と同じ。 */
const REVERSER_DEG = { 1: reverserKeyDegrees(1), [-1]: reverserKeyDegrees(-1) } as Record<ReverserPosition, number>;

const MASTER_LABELS = ["断", "1", "2", "3", "4"];

export function MasterController({ power, onSelect, guide = null, reverser, onReverser, figure }: {
  power: number;
  onSelect: (power: number) => void;
  guide?: LeverGuidePhase;
  reverser: ReverserPosition;
  onReverser: (to: ReverserPosition) => ReverserBlock | null;
  /** 把手の図だけを、触れない絵として出すときの、図の読み上げ（「乗り方」の窓、HowToRide.tsx）。 */
  figure?: string;
}) {
  const tr = useTr();
  // 把手の下の札と読み上げ。蓋の刻印（断・前・後）は実物の字なので訳さない。
  const notchText = power === 0 ? tr("断", "Off") : tr(`力行${power}`, `Notch ${power}`);
  const angles = MASTER_LABELS.map((_, n) => masterAngles(n));
  // この握りで最後に入れた段。段が変わったときだけ送る。
  const sent = useRef(power);
  const { svgRef, grip, handlers, drop } = useDrag((deg) => {
    // いちばん近い段へ。断より左は断、4より先は4。
    let best = 0;
    angles.forEach((a, n) => { if (Math.abs(a - deg) < Math.abs(angles[best] - deg)) best = n; });
    if (best === sent.current) return;
    sent.current = best;
    onSelect(best);
  }, PIVOT, MASTER_VIEWBOX, masterAngles(power), [angles[0], angles[4]], () => { sent.current = power; });
  // ブレーキを掛けて断へ戻された（handleCoupling.ts）。
  useLayoutEffect(() => {
    if (power === 0 && sent.current > 0) { sent.current = 0; drop(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 段が変わったときだけ見る（drop は描くたびに新しい）
  }, [power]);
  const onKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    const step = event.key === "ArrowRight" || event.key === "ArrowUp" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowDown" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    event.stopPropagation();
    onSelect(Math.max(0, Math.min(4, power + step)));
  };
  const angle = masterAngles(power);
  // 段の印は把手の反対側。写真では「断」だけが字で、1〜4は小さな角の印。
  const tail = (n: number, r: number) => polar(0, 0, r, masterAngles(n) + 180);
  const operable = {
    ref: svgRef, role: "slider", tabIndex: 0, "aria-label": tr("主幹制御器", "Controller"),
    "aria-valuemin": 0, "aria-valuemax": 4, "aria-valuenow": power, "aria-valuetext": notchText, onKeyDown, ...handlers,
  };
  const drawing = (
      <svg viewBox={viewBoxOf(MASTER_VIEWBOX)} {...(figure ? { className: "lever-figure", role: "img", "aria-label": figure } : operable)}>
        <defs>
          <linearGradient id="mc-rim" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#d2a650" />
            <stop offset=".55" stopColor="#b48a38" />
            <stop offset="1" stopColor="#7a5a1e" />
          </linearGradient>
          <radialGradient id="mc-top" cx=".55" cy=".35" r=".8">
            <stop offset="0" stopColor="#3a3222" />
            <stop offset=".6" stopColor="#241e15" />
            <stop offset="1" stopColor="#16120c" />
          </radialGradient>
          <radialGradient id="mc-brass" cx=".38" cy=".3" r=".9">
            <stop offset="0" stopColor="#e8b65a" />
            <stop offset=".6" stopColor="#b98326" />
            <stop offset="1" stopColor="#6e4910" />
          </radialGradient>
          <linearGradient id="mc-arm" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#7a5414" />
            <stop offset=".45" stopColor="#e2b04c" />
            <stop offset="1" stopColor="#8a5f17" />
          </linearGradient>
          {/* 鋳出しの文字と印：明るい真鍮の面に、右下へ落ちる影と左上の照り。 */}
          <filter id="mc-cast" x="-20%" y="-20%" width="140%" height="140%">
            <feDropShadow dx="1.2" dy="1.6" stdDeviation=".5" floodColor="#000" floodOpacity=".85" />
            <feDropShadow dx="-.6" dy="-.6" stdDeviation=".3" floodColor="#ffe7a3" floodOpacity=".55" />
          </filter>
          <radialGradient id="mc-knob" cx=".35" cy=".3" r=".75">
            <stop offset="0" stopColor="#707070" />
            <stop offset=".5" stopColor="#1d1d1d" />
            <stop offset="1" stopColor="#050505" />
          </radialGradient>
        </defs>
        {/* 蓋。奥（北）はまっすぐで角は小さく、運転士側（南）の左右の角は同じR75。台と蓋は
            少し透かす（触る所を目立たせるため）。蓋・左の縁の字・逆転器は、把手の軸から右へ
            MC_LID_SHIFT ずらして描く。 */}
        <g transform={`translate(${MC_LID_SHIFT} 0)`}>
          <g className="handle-body">
            <path d="M-205 -125 H93 Q103 -125 103 -115 V18 A75 75 0 0 1 28 93 H-140 A75 75 0 0 1 -215 18 V-115 Q-215 -125 -205 -125 Z" fill="url(#mc-rim)" stroke="#5a3c0d" strokeWidth="2" />
            {/* 上面は黒ずんだ鋳物で、縁の内側に一段低い。縁はぐるりと同じ太さ18の真鍮。 */}
            <path d="M-195 -107 H83 Q85 -107 85 -105 V18 A57 57 0 0 1 28 75 H-140 A57 57 0 0 1 -197 18 V-105 Q-197 -107 -195 -107 Z" fill="url(#mc-top)" stroke="#6e4910" strokeWidth="1.2" />
          </g>
          {/* 左の縁の鋳出し文字：逆転器の前・断・後。鍵がそれぞれを指す。 */}
          <g className="mc-rim-marks" aria-hidden="true" filter="url(#mc-cast)">
            <text className={reverser === 1 ? "selected" : undefined} x="-206" y="-44">前</text>
            <text x="-206" y="0">断</text>
            <text className={reverser === -1 ? "selected" : undefined} x="-204" y="39" transform="rotate(-14 -204 34)">後</text>
          </g>
          {/* 逆転器。円い台に四角い鍵穴。前後のレバー（鍵）は時計の針のように軸のまわりを回り、左の縁の前・後を指す。
              触る所は、この図の上に重ねたボタン（ReverserLever.tsx）。 */}
          <g className="mc-reverser" aria-hidden="true" transform={`translate(${MC_REVERSER.x} ${MC_REVERSER.y})`}>
            {REVERSER_STOP_DEG.map((deg) => (
              <rect key={deg} transform={`rotate(${deg})`} x="-8" y="-61" width="16" height="22" rx="2" fill="url(#mc-brass)" stroke="#4d340b" filter="url(#mc-cast)" />
            ))}
            <circle r="32" fill="url(#mc-brass)" stroke="#4d340b" strokeWidth="1.5" />
            <circle r="22" fill="#cf9d45" stroke="#7a5414" />
            <rect x="-11" y="-9" width="22" height="17" rx="4" fill="#24190c" />
            <g>
              <g className="mc-reverser-key" style={{ transform: `rotate(${REVERSER_DEG[reverser]}deg)`, transformOrigin: "0px 0px" }}>
              <path d="M-9 2 L-7 -54 Q0 -62 7 -54 L9 2 Z" fill="url(#mc-arm)" stroke="#3a2808" strokeWidth="1.4" />
              <circle cx="0" cy="0" r="12" fill="url(#mc-brass)" stroke="#3a2808" />
              </g>
            </g>
          </g>
        </g>
        {/* 段の印。鋳出し。 */}
        {MASTER_LABELS.map((label, n) => {
          if (n === 0) {
            const p = tail(0, 56);
            return <text key={label} className={`mc-notch-label${power === 0 ? " selected" : ""}`} x={p.x} y={p.y + 8} filter="url(#mc-cast)">断</text>;
          }
          const p = tail(n, 76);
          return <rect key={label} className={`mc-notch-mark${n === power ? " selected" : ""}`} x={p.x - 5} y={p.y - 5} width="10" height="10" rx="1.5" filter="url(#mc-cast)" />;
        })}
        <LeverGuideTrack
          phase={guide} tone="go" radius={98} zone={{ from: -20, to: 122, width: 80 }} handleDeg={angle}
          arrow={{ from: angles[0] + 24, to: angles[4] }}
          stops={angles.map((a, n) => ({ deg: a, text: n === 0 ? tr("切", "Off") : String(n), selected: n === power, kind: n === 0 ? "off" : undefined }))}
        />
        {/* 軸の台。 */}
        <circle cx="0" cy="0" r={36 * MC_HANDLE_SCALE} fill="url(#mc-brass)" stroke="#4d340b" strokeWidth="1.5" />
        <g className="rotary-handle grip" style={{ transform: `rotate(${angle}deg) scale(${MC_HANDLE_SCALE})`, transformOrigin: "0px 0px" }} {...grip}>
          {/* 指で握れるよう、見えない当たりを腕と握り玉より太く取る。 */}
          <path className="hit" d="M0 20 L0 -122" strokeWidth="80" strokeLinecap="round" />
          <path d="M-14 6 L-15 -20 L-9 -110 Q0 -122 9 -110 L15 -20 L14 6 Z" fill="url(#mc-arm)" stroke="#4d340b" strokeWidth="1.4" />
          <circle cx="0" cy="-2" r="20" fill="url(#mc-brass)" stroke="#4d340b" strokeWidth="1.2" />
          <circle cx="0" cy="-2" r="9" fill="#c99a3a" stroke="#6e4910" />
          <circle className="grip-ring" cx="0" cy="-110" r="23" />
          <circle cx="0" cy="-110" r="19" fill="url(#mc-knob)" stroke="#000" strokeWidth="1.2" />
          <ellipse cx="-6" cy="-117" rx="6" ry="3.5" fill="#fff" opacity=".35" />
        </g>
        <LeverGuideTop phase={guide} from={angles[0]} to={angles[4]} reach={110} now={power === 0 ? tr("切", "Off") : String(power)} />
      </svg>
  );
  if (figure) return drawing;
  return (
    <div className="master-controller">
      {drawing}
      <ReverserLever reverser={reverser} onTurn={onReverser} />
      <span className="handle-caption"><span className="handle-caption-name">{tr("主幹制御器 ", "Controller ")}</span><b>{notchText}</b></span>
    </div>
  );
}

export function brakeValveText(command: number, emergency: boolean, locale: Locale = "ja") {
  const tr = trFor(locale);
  if (emergency) return tr("非常", "Emergency");
  if (command <= 0.005) return tr("切", "Released");
  const step = DYNAMIC_STEPS.findIndex((s) => Math.abs(s - command) < 0.01);
  if (step >= 0) return tr(`電制${step + 1}`, `Dynamic ${step + 1}`);
  if (command < DYNAMIC_STEPS[2]) return tr("電制", "Dynamic");
  // 空気の帯の中の位置は出さない。実物の弁にその目盛りがあった根拠が無い。
  return tr("空気", "Air");
}

export function BrakeValve({ command, emergency, onCommand, onEmergency, guide = null, figure }: {
  command: number;
  emergency: boolean;
  /** ブレーキ指令（0〜1）。 */
  onCommand: (command: number) => void;
  onEmergency: () => void;
  guide?: LeverGuidePhase;
  /** 主幹制御器の `figure` と同じ。 */
  figure?: string;
}) {
  const deg = UI_BRAKE_DEG;
  // この握りで最後に入れた指令。変わったときだけ送る。非常は 2。
  const position = emergency ? 2 : command;
  const sent = useRef(position);
  const send = (next: number) => {
    if (next === sent.current) return;
    sent.current = next;
    if (next === 2) onEmergency();
    else onCommand(next);
  };
  const { svgRef, grip, handlers, drop } = useDrag((screen) => {
    // 図の角度を、上から見て反時計回り・左の真横＝0の角度へ戻す。
    const theta = -90 - screen;
    if (theta < (deg.cut + deg.dynamic1) / 2) return send(0);
    if (theta < (deg.dynamic1 + deg.dynamic2) / 2) return send(DYNAMIC_STEPS[0]);
    if (theta < (deg.dynamic2 + deg.dynamic3) / 2) return send(DYNAMIC_STEPS[1]);
    if (theta < deg.dynamic3 + 5) return send(DYNAMIC_STEPS[2]);
    if (theta < (deg.airMax + deg.emergency) / 2) {
      const t = (Math.min(theta, deg.airMax) - deg.dynamic3) / (deg.airMax - deg.dynamic3);
      return send(DYNAMIC_STEPS[2] + t * (1 - DYNAMIC_STEPS[2]));
    }
    send(2);
  }, PIVOT, BRAKE_VIEWBOX, brakeToScreen(brakeHandleDegrees(command, emergency)), [brakeToScreen(deg.emergency), brakeToScreen(deg.cut)], () => { sent.current = position; });
  // マスコンを入れて切へ戻された（handleCoupling.ts）。
  useLayoutEffect(() => {
    if (position === 0 && sent.current > 0) { sent.current = 0; drop(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 位置が変わったときだけ見る（drop は描くたびに新しい）
  }, [position]);
  const onKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    if (event.key === "End") { event.preventDefault(); event.stopPropagation(); onEmergency(); return; }
    if (event.key === "Home") { event.preventDefault(); event.stopPropagation(); onCommand(0); return; }
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    event.stopPropagation();
    const current = emergency ? 1 : command;
    const next = step > 0
      ? BRAKE_COMMAND_LADDER.find((c) => c > current + 0.005) ?? 1
      : [...BRAKE_COMMAND_LADDER].reverse().find((c) => c < current - 0.005) ?? 0;
    onCommand(next);
  };
  const angle = brakeToScreen(brakeHandleDegrees(command, emergency));
  const at = (degrees: number, r: number) => polar(0, 0, r, brakeToScreen(degrees));
  const tick = (degrees: number, major: boolean) => {
    const a = at(degrees, major ? 96 : 102);
    const b = at(degrees, 112);
    return <line key={degrees} className={`brake-tick${major ? " major" : ""}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} />;
  };
  const label = (degrees: number, r: number, text: string, cls: string) => {
    const p = at(degrees, r);
    return <text key={text} className={cls} x={p.x} y={p.y + 5}>{text}</text>;
  };
  const locale = useLocale();
  const tr = trFor(locale);
  const text = brakeValveText(command, emergency, locale);
  const sel = (on: boolean) => (on ? " selected" : "");
  const released = !emergency && command <= 0.005;
  const leverStep = DYNAMIC_STEPS.findIndex((s) => Math.abs(s - command) < 0.01);
  const operable = {
    ref: svgRef, role: "slider", tabIndex: 0, "aria-label": tr("ブレーキ弁", "Brake valve"),
    "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": Math.round((emergency ? 1 : command) * 100), "aria-valuetext": text, onKeyDown, ...handlers,
  };
  const drawing = (
      <svg viewBox={viewBoxOf(BRAKE_VIEWBOX)} {...(figure ? { className: "lever-figure", role: "img", "aria-label": figure } : operable)}>
        <defs>
          <linearGradient id="bv-cast" x1="0" y1="0" x2=".3" y2="1">
            <stop offset="0" stopColor="#d9dbd6" />
            <stop offset=".5" stopColor="#b3b6b0" />
            <stop offset="1" stopColor="#8b8e89" />
          </linearGradient>
          <radialGradient id="bv-head" cx=".38" cy=".32" r=".8">
            <stop offset="0" stopColor="#9a7458" />
            <stop offset=".6" stopColor="#6b4a33" />
            <stop offset="1" stopColor="#3a2414" />
          </radialGradient>
          <linearGradient id="bv-bar" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#5b5e5a" />
            <stop offset=".45" stopColor="#d6d7d2" />
            <stop offset="1" stopColor="#4a4d49" />
          </linearGradient>
          <linearGradient id="bv-wood" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#7a5432" />
            <stop offset=".45" stopColor="#c99a68" />
            <stop offset="1" stopColor="#6b4a2c" />
          </linearGradient>
        </defs>
        {/* 鋳物の台。奥（北）が平らで、運転士側（南）がR151の半円のD形。半円の中心を弁の頭
            （軸）に合わせる（BV_BASE_SHIFT）。少し透かす。錆とボルトは描かない（実物の蓋に無い）。 */}
        <g className="handle-body">
          <g transform={`translate(${BV_BASE_SHIFT.x} ${BV_BASE_SHIFT.y})`}>
            <path d="M-117 -125 H165 Q175 -125 175 -115 V-70 A151 151 0 0 1 -127 -70 V-115 Q-127 -125 -117 -125 Z" fill="url(#bv-cast)" stroke="#3b3e3b" strokeWidth="2" />
          </g>
        </g>
        {/* 刻み：切・電制1〜3は節度、その先が常用最大、最後に非常。
            「電制」「空気」の文字や空気の帯の印は、実物の弁にあった根拠が無いので描かない。 */}
        {[deg.cut, deg.dynamic1, deg.dynamic2, deg.dynamic3, deg.emergency].map((d) => tick(d, true))}
        {tick(deg.airMax, false)}
        {label(deg.cut, 126, "切", `brake-label${sel(released)}`)}
        {label(deg.dynamic1, 126, "1", `brake-label${sel(!emergency && Math.abs(command - DYNAMIC_STEPS[0]) < 0.01)}`)}
        {label(deg.dynamic2, 126, "2", `brake-label${sel(!emergency && Math.abs(command - DYNAMIC_STEPS[1]) < 0.01)}`)}
        {label(deg.dynamic3, 126, "3", `brake-label${sel(!emergency && Math.abs(command - DYNAMIC_STEPS[2]) < 0.01)}`)}
        {label(deg.emergency, 126, "非常", `brake-label emergency${sel(emergency)}`)}
        <LeverGuideTrack
          phase={guide} tone="stop" radius={134} zone={{ from: 24, to: 172, width: 72 }} handleDeg={angle}
          arrow={{ from: brakeToScreen(deg.cut + 14), to: brakeToScreen(deg.airMax - 6) }}
          stops={[
            { deg: brakeToScreen(deg.cut), text: tr("切", "Off"), selected: released, kind: "off" },
            ...[deg.dynamic1, deg.dynamic2, deg.dynamic3].map((d, i) => ({ deg: brakeToScreen(d), text: String(i + 1), selected: !emergency && Math.abs(command - DYNAMIC_STEPS[i]) < 0.01 })),
            { deg: brakeToScreen(deg.emergency), text: tr("非常", "E-stop"), selected: emergency, kind: "emergency" },
          ]}
          end={{ deg: brakeToScreen(deg.airMax - 8), text: tr("強", "Max") }}
        />
        <g className="rotary-handle grip" style={{ transform: `rotate(${angle}deg)`, transformOrigin: "0px 0px" }} {...grip}>
          {/* 指で握れるよう、見えない当たりを把手より太く取る。 */}
          <path className="hit" d="M0 -24 L0 -172" strokeWidth="72" strokeLinecap="round" />
          {/* 回す棒は太く、握りは目立たせる。 */}
          <rect x="-11" y="-122" width="22" height="122" rx="6" fill="url(#bv-bar)" stroke="#2c2e2c" strokeWidth="1.4" />
          <rect className="grip-ring" x="-19" y="-178" width="38" height="78" rx="17" />
          <rect x="-15" y="-174" width="30" height="70" rx="14" fill="url(#bv-wood)" stroke="#3f2a17" strokeWidth="1.4" />
        </g>
        {/* 弁の頭。錆色の鋳物に鍵の差し口。 */}
        <circle cx="0" cy="0" r="30" fill="url(#bv-head)" stroke="#231a10" strokeWidth="1.5" />
        <circle cx="0" cy="0" r="18" fill="#4a3b29" stroke="#1d150c" />
        <rect x="-7" y="-7" width="14" height="14" rx="2" fill="#7b6545" stroke="#1d150c" />
        <LeverGuideTop phase={guide} from={brakeToScreen(deg.cut)} to={brakeToScreen(deg.airMax)} reach={139} now={emergency ? tr("非常", "E-stop") : released ? tr("切", "Off") : leverStep < 0 ? "3+" : String(leverStep + 1)} />
      </svg>
  );
  if (figure) return drawing;
  return (
    <div className="brake-valve">
      {drawing}
      <span className="handle-caption"><span className="handle-caption-name">{tr("ブレーキ弁 ", "Brake valve ")}</span><b>{text}</b></span>
    </div>
  );
}

/* 圧力計。当時の計器に倣い kgf/cm² 目盛り（1 kgf/cm² ≒ 98.07 kPa）。
   ブレーキシリンダー（BC）と元空気だめ（MR）の2つを並べる。
   単位の字は文字板に書かない（2026-12-03 作者。画面の大きさでは読めない）。 */
export function PressureGauge({ label, kpa, maxKgf = 10, needle = "#141413" }: { label: string; kpa: number; maxKgf?: number; needle?: string }) {
  const tr = useTr();
  const kgf = kpa / 98.0665;
  const angleOf = (v: number) => -135 + (Math.max(0, Math.min(v, maxKgf * 1.02)) / maxKgf) * 270;
  const ticks = [];
  for (let v = 0; v <= maxKgf; v += 1) {
    const a = angleOf(v);
    const o = polar(50, 50, 40, a);
    const i = polar(50, 50, v % 5 === 0 ? 32 : 35, a);
    ticks.push(<line key={v} x1={o.x} y1={o.y} x2={i.x} y2={i.y} strokeWidth={v % 5 === 0 ? 1.8 : 1} />);
  }
  const numerals = [0, 5, 10].filter((v) => v <= maxKgf).map((v) => {
    const p = polar(50, 50, 24, angleOf(v));
    return <text key={v} x={p.x} y={p.y + 3.5}>{v}</text>;
  });
  return (
    <div className="pressure-gauge" role="meter" aria-label={tr(`${label} 圧力`, `${label} pressure`)} aria-valuemin={0} aria-valuemax={maxKgf} aria-valuenow={Math.round(kgf * 10) / 10} aria-valuetext={`${Math.round(kpa)} kPa`}>
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <defs>
          <linearGradient id="pg-bezel" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#ecece8" />
            <stop offset=".4" stopColor="#85888a" />
            <stop offset="1" stopColor="#3a3d3c" />
          </linearGradient>
        </defs>
        {/* 縁と文字板は速度計と同じく透かし、目盛り・数字・針ははっきり描く。 */}
        <g className="pressure-gauge-body">
          <circle cx="50" cy="50" r="49" fill="url(#pg-bezel)" />
          <circle cx="50" cy="50" r="45" fill="#121312" />
        </g>
        <g stroke="#e9e4d4">{ticks}</g>
        <g className="pressure-numerals" fill="#e9e4d4">{numerals}</g>
        <text className="pressure-label" x="50" y="72">{label}</text>
        <g style={{ transform: `rotate(${angleOf(kgf)}deg)`, transformOrigin: "50px 50px", transformBox: "view-box", transition: "transform .15s linear" }}>
          <path d="M50 14 L51.6 50 L48.4 50 Z" fill={needle} stroke="#000" strokeWidth=".4" />
        </g>
        <circle cx="50" cy="50" r="4.5" fill="#bdbdb6" stroke="#333" strokeWidth=".6" />
      </svg>
    </div>
  );
}

/**
 * 停止目標。停留場の名前、停まる位置までの残り、棒の3つ。棒の緑は扉の開く範囲（±18 m）、その真ん中の線が停まる位置、
 * 金の印がいまの電車。手前から濃くなって出る（stopGaugeScale.ts）。
 */
export function StopGauge({ stopName, remainingM }: { stopName: string; remainingM: number }) {
  const tr = useTr();
  const opacity = stopGaugeOpacity(remainingM);
  if (opacity <= 0) return null;
  const passed = hasPassedStop(remainingM);
  const metres = Math.abs(Math.round(remainingM));
  // 「あと 119m」、行き過ぎたら「2m 過ぎ」。どちらも同じ幅。
  const before = passed ? "" : tr("あと", "");
  const after = passed ? tr("過ぎ", "past") : tr("", "left");
  const percent = (position: number) => `${(position * 100).toFixed(2)}%`;
  const { target, windowFrom, windowTo } = STOP_GAUGE_MARKS;
  return (
    <div
      className="stop-gauge"
      style={{ opacity }}
      role="meter"
      aria-label={tr(`${stopName}の停まる位置まで`, `Distance to the stopping point at ${stopName}`)}
      aria-valuemin={0}
      aria-valuemax={STOP_GAUGE_RANGE_M}
      aria-valuenow={Math.min(STOP_GAUGE_RANGE_M, metres)}
      aria-valuetext={passed ? tr(`${metres} m 行き過ぎ`, `${metres} m past`) : tr(`あと ${metres} m`, `${metres} m left`)}
    >
      <b>{stopName}</b>
      {/* 上が進む向き。黄の印がいまの電車で、停まる位置の線へ上っていく。 */}
      <div className="stop-gauge-scale">
        <div className="stop-gauge-track">
          <i className="stop-gauge-window" style={{ bottom: percent(windowFrom), height: percent(windowTo - windowFrom) }} />
          <i className="stop-gauge-target" style={{ bottom: percent(target) }} />
          <i className="stop-gauge-mark" style={{ bottom: percent(stopGaugePosition(remainingM)) }} />
        </div>
        <small className="stop-gauge-name" style={{ bottom: percent(target) }}>{tr("停止位置", "Stop")}</small>
        <span>{before && <small>{before}</small>}<HudValue widest={HUD_WIDEST.stopGauge}>{metres}m</HudValue>{after && <small>{after}</small>}</span>
      </div>
    </div>
  );
}
