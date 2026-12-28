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

/** 差し替える絵が寄る速さ [1/s] と、寄り続ける長さ [s]。止まって見えない速さで、放っておいてもぼけない所まで。 */
const PUSH_PER_S = 0.035;
const PUSH_S = 12;
/** 差し替える絵：最初の1枚を見せておく長さ、1枚ごとの長さ、溶ける長さ [s]。 */
const FIRST_STILL_S = 3.2;
const STILL_S = 4;
const STILL_FADE_S = 0.7;

/**
 * 描いたばかりの1枚を写して、描く面の上に重ねる。裏で1969年版を組んで描くあいだも、寄る動きと絵の差し替えはブラウザの合成の側で
 * 進むので、本体の処理が塞がっても止まらない。
 * WebGPU の面は、描いた同じ task の中でだけ読める。
 */
export function createHeldPicture(canvas: HTMLCanvasElement) {
  let frame: HTMLElement | null = null;
  let heldAt = 0;
  let stills = 0;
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
  const pushIn = (copy: HTMLElement, delayS: number) =>
    copy.animate([{ transform: "scale(1)" }, { transform: `scale(${1 + PUSH_PER_S * PUSH_S})` }], { duration: PUSH_S * 1000, delay: delayS * 1000, fill: "both" });
  const drop = () => { remove(frame); frame = null; };
  /** 写してからの時間。アニメーションの時計は、寄り切ると止まるので使わない。 */
  const elapsedS = () => (performance.now() - heldAt) / 1000;
  return {
    get shown() { return frame !== null; },
    /** いま何倍に寄っているか。 */
    zoom: () => 1 + PUSH_PER_S * Math.min(PUSH_S, elapsedS()),
    /** 次の場面へ移ってよいか。替わったばかりの絵は、少し見せてから。 */
    settled: () => stills === 0 || elapsedS() < FIRST_STILL_S || elapsedS() >= FIRST_STILL_S + stills * STILL_S || (elapsedS() - FIRST_STILL_S) % STILL_S > 1.8,
    /** `pushing` でなければ、溶かすために写すだけ。 */
    hold(pushing: boolean) {
      drop();
      stills = 0;
      heldAt = performance.now();
      frame = document.createElement("div");
      frame.className = "held-picture";
      frame.setAttribute("aria-hidden", "true");
      canvas.after(frame);
      const copy = copyOf();
      if (pushing) pushIn(copy, 0);
    },
    /** いま描いた1枚を、次に見せる絵として重ねる。出る時刻は、最初の1枚から数える。 */
    addStill() {
      if (!frame) return;
      const delayS = Math.max(0, FIRST_STILL_S + stills * STILL_S - elapsedS());
      stills += 1;
      const copy = copyOf();
      copy.animate([{ opacity: 0 }, { opacity: 1 }], { duration: STILL_FADE_S * 1000, delay: delayS * 1000, fill: "both" });
      pushIn(copy, delayS);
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
      // まだ出ていない差し替えの絵は、溶けるあいだにも出さない。
      for (const waiting of picture.getAnimations({ subtree: true })) if (Number(waiting.currentTime) < Number(waiting.effect?.getTiming().delay ?? 0)) waiting.pause();
      picture.animate([{ opacity: 1 }, { opacity: 0 }], { duration: seconds * 1000, easing: "ease-in-out", fill: "forwards" }).finished.then(() => remove(picture), () => remove(picture));
    },
  };
}
