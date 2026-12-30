// 開いた直後の画（openingFilm.ts）で、場面の物に触る所。玉電ビル・線路・駅の線を端から描いていくことと、用意のあいだ、
// 描き終えた1枚を写して見せておくこと。
import * as THREE from "three";

/** 玉電の駅の外形の線。線路より先に描く。 */
export const STATION_LINES = /^tamaden-terminal-1969-ghost-edges$/;
/** 2025年版に、当時の物として重ねている線路と架線。車が踏む今の道は入れない。 */
export const TRACK_PARTS = /^(dedicated-track-.*|station-track-floor|overhead-line)$/;
/** 玉電ビルの隣の東急文化会館の外形の線。玉電ビルの線は、膜と一緒に modernSightAids.ts が描く。 */
export const BUILDING_LINES = /^(tamaden-building|tokyu-bunka-kaikan)-1969-ghost-edges$/;
const COLLECT_EVERY_MS = 500;

/**
 * 名前の合う物を、描く範囲（drawRange・instance の数）だけで伸ばす。線路の帯も枕木も距離程の順に並んでいるので、渋谷の端から
 * 西へ伸びて見える。材質にも形にも触らないので、シェーダは組み直さない。
 */
export function createDrawing(scene: THREE.Object3D, names: RegExp) {
  const full = new Map<THREE.Mesh, number>();
  let collectedAt = -Infinity;
  const collect = () => scene.traverse((group) => {
    if (!names.test(group.name)) return;
    group.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.geometry || full.has(mesh)) return;
      full.set(mesh, mesh instanceof THREE.InstancedMesh ? mesh.count : mesh.geometry.drawRange.count);
      // 視野の外かを判じる囲みは、three が初めて要るときに、そのときの本数で作って使い回す。減らしたあとに作らせると、本数を
      // 戻しても囲みは小さいままで、渋谷を離れると枕木がまるごと消えた（2026-12-28 作者の Android）。減らす前に作っておく。
      if (mesh instanceof THREE.InstancedMesh && !mesh.boundingSphere) mesh.computeBoundingSphere();
    });
  });
  const set = (amount: number) => {
    for (const [mesh, count] of full) {
      if (mesh instanceof THREE.InstancedMesh) { mesh.count = amount >= 1 ? count : Math.floor(count * amount); continue; }
      const total = mesh.geometry.index?.count ?? mesh.geometry.getAttribute("position").count;
      // 6つで四角1枚。線（2つで1本）も割り切れる。
      mesh.geometry.drawRange.count = amount >= 1 ? count : Math.floor((Math.min(count, total) * amount) / 6) * 6;
    }
  };
  let shown = 1;
  return {
    /** `amount`：0 で消え、1 で元どおり。隠しているあいだは、あとから場面に載った物も拾う。 */
    update(amount: number, nowMs: number) {
      if (amount >= 1 && shown >= 1) return;
      if (nowMs - collectedAt > COLLECT_EVERY_MS) { collectedAt = nowMs; set(1); collect(); }
      set(amount);
      shown = amount;
      if (amount >= 1) { full.clear(); collectedAt = -Infinity; }
    },
  };
}

/** 最初の1枚が寄る速さ [1/s] と、寄り続ける長さ [s]。 */
const PUSH_PER_S = 0.035;
const PUSH_S = 12;
/** 絵1枚ごとの長さと、溶けて替わる長さ [s]。 */
const STILL_S = 4;
const STILL_FADE_S = 0.7;
/** 差し替える絵は、この倍率に広げた余りの中で動かす。端が見えない範囲の、横・縦のずれ [%] と、左右へ振る角 [°]。 */
const STILL_SCALE = 1.3;
/** そのうち、流す動きに使わずに残る分。手でなぞったときに使う。 */
const STILL_ROOM = 1.08;
const SLIDE = { x: 6.5, y: 5, turn: 7 } as const;
/** 回り込んで見えるように、どの絵も同じ向きへ流す。縦は1枚ごとに上下を替える。 */
const slide = (index: number, side: 1 | -1) => {
  const up = index % 2 ? 1 : -1;
  return `perspective(300vmax) rotateY(${SLIDE.turn * side}deg) scale(${STILL_SCALE}) translate(${SLIDE.x * side}%, ${SLIDE.y * side * up}%)`;
};

/**
 * 差し替える絵 `index` の動きと出入り。1枚目は出たら下に居続け、2枚目からはその上に出ては消える。最後の1枚が消えると、
 * 1枚目へ戻る。
 */
export function stillTurn(index: number, count: number) {
  const cycleS = count * STILL_S;
  const at = (seconds: number) => Math.min(1, (index * STILL_S + seconds) / cycleS);
  const [from, to] = [slide(index, 1), slide(index, -1)];
  const move = [{ transform: from, offset: 0 }, { transform: from, offset: at(0) }, { transform: to, offset: at(STILL_S + STILL_FADE_S) }, { transform: to, offset: 1 }];
  const gone = at(STILL_S + STILL_FADE_S);
  const out = index === count - 1 ? [{ opacity: 1, offset: at(STILL_S - STILL_FADE_S) }] : [{ opacity: 1, offset: gone }, { opacity: 0, offset: gone }];
  const fade = index === 0 ? [{ opacity: 0, offset: 0 }, { opacity: 1, offset: 1 }]
    : [{ opacity: 0, offset: 0 }, { opacity: 0, offset: at(0) }, { opacity: 1, offset: at(STILL_FADE_S) }, ...out, { opacity: 0, offset: 1 }];
  return { move, fade, cycleMs: cycleS * 1000, fadeMs: (index === 0 ? STILL_FADE_S : cycleS) * 1000 };
}

/**
 * 描いたばかりの1枚を写して、描く面の上に重ねる。裏で1969年版を組んで描くあいだも、寄る動きと絵の差し替えはブラウザの合成の側で
 * 進むので、本体の処理が塞がっても止まらない。差し替える絵は、用意が済むまで順にくり返す（2026-12-29 作者「止まった状態で待つと
 * 飽きてくる」。前は、絵が一巡したあと最後の1枚で止まっていた）。
 * WebGPU の面は、描いた同じ task の中でだけ読める。
 */
export function createHeldPicture(canvas: HTMLCanvasElement) {
  let frame: HTMLElement | null = null;
  let heldAt = 0;
  /** 差し替える絵。全部そろったら、同じ時計で回し始める。 */
  let stills: HTMLElement[] = [];
  let turningAt = Infinity;
  let fades: Animation[] = [];
  const remove = (picture: HTMLElement | null) => {
    if (!picture) return;
    picture.remove();
    for (const copy of picture.querySelectorAll("canvas")) copy.width = copy.height = 0;
  };
  const copyOf = () => {
    const copy = document.createElement("canvas");
    copy.width = canvas.width;
    copy.height = canvas.height;
    copy.getContext("2d")?.drawImage(canvas, 0, 0);
    frame?.append(copy);
    return copy;
  };
  const turn = (delay: number) => {
    fades = stills.map((copy, index) => {
      const { move, fade, cycleMs, fadeMs } = stillTurn(index, stills.length);
      copy.style.opacity = "";
      copy.animate(move, { duration: cycleMs, iterations: Infinity, delay, fill: "both" });
      return copy.animate(fade, { duration: fadeMs, iterations: index === 0 ? 1 : Infinity, delay, fill: "both" });
    });
  };
  const drop = () => { remove(frame); frame = null; stills = []; fades = []; turningAt = Infinity; };
  /** 写してからの時間。アニメーションの時計は、寄り切ると止まるので使わない。 */
  const elapsedS = () => (performance.now() - heldAt) / 1000;
  return {
    get shown() { return frame !== null; },
    /** いま何倍に寄っているか。 */
    zoom: () => performance.now() >= turningAt ? STILL_ROOM : 1 + PUSH_PER_S * Math.min(PUSH_S, elapsedS()),
    /** 次の場面へ移ってよいか。替わったばかりの絵は、少し見せてから。 */
    settled: () => performance.now() < turningAt || ((performance.now() - turningAt) / 1000) % STILL_S > 1,
    /** `pushing` でなければ、溶かすために写すだけ。 */
    hold(pushing: boolean) {
      drop();
      heldAt = performance.now();
      frame = document.createElement("div");
      frame.className = "held-picture";
      frame.setAttribute("aria-hidden", "true");
      canvas.after(frame);
      const copy = copyOf();
      if (pushing) copy.animate([{ transform: "scale(1)" }, { transform: `scale(${1 + PUSH_PER_S * PUSH_S})` }], { duration: PUSH_S * 1000, fill: "both" });
    },
    /** いま描いた1枚を、差し替える絵として重ねる。`last` で全部そろい、最初の1枚を見せ終えてから回り始める。 */
    addStill(last: boolean) {
      if (!frame) return;
      const copy = copyOf();
      copy.style.opacity = "0";
      stills.push(copy);
      if (!last) return;
      const delayS = Math.max(0, STILL_S - elapsedS());
      turningAt = performance.now() + delayS * 1000;
      turn(delayS * 1000);
    },
    /** 手のずれ（filmLook.ts）を重ねる。寄る動きとは別の要素に掛けるので、互いに打ち消さない。 */
    look({ scale, x, y }: { scale: number; x: number; y: number }) {
      if (frame) frame.style.transform = `translate(${(x * 100).toFixed(3)}%, ${(y * 100).toFixed(3)}%) scale(${scale.toFixed(4)})`;
    },
    /** 重ねた1枚を、`seconds` かけて薄くしてはがす。下の新しい画が浮かぶ。 */
    dissolve(seconds: number) {
      const picture = frame;
      frame = null; // 寄ったまま薄れる。
      if (!picture) return;
      // 溶けるあいだに、次の絵へ替えない。
      for (const fade of fades) if (fade.playState === "running") fade.pause();
      stills = []; fades = []; turningAt = Infinity;
      picture.animate([{ opacity: 1 }, { opacity: 0 }], { duration: seconds * 1000, easing: "ease-in-out", fill: "forwards" }).finished.then(() => remove(picture), () => remove(picture));
    },
  };
}
