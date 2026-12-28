// 動画の撮影の記録と流し直し（2026-11-16 作者）。
//
// 作者が Mac の Chrome でふだん通り運転し、見回し・ズーム・ボタンの操作をした流れを記録して、
// scripts/film-capture.mjs の --tape で 4K の動画に書き出す。画面をそのまま録ると、重い所で
// カクつき、画質も画面の大きさで止まるので、操作と描いたカメラを記録して、時計を1コマずつ
// 進める書き出しの側で流し直す。
//
// 記録する物（描いた frame ごと）：
//   - 運転：step に渡した実時間と、主幹制御器・ブレーキ弁・非常・時間倍率。運転は 0.02 s の固定 step
//     （simulationStep.ts）なので、始めの状態（運転整理まで丸ごと）と、frame ごとの実時間と操作が同じなら、
//     同じ step が同じ順に回り、同じ走りになる。frame の境目で切れば、書き出しの 60 コマ/秒の間でも同じ。
//     ワープ・転線・リセットのように step の外で運転の状態が変わった frame は、その状態を丸ごと残す。
//   - カメラ：描いたカメラの位置・向き・画角。電車に付いて動く視点（運転席・客席・追尾・電車に付いた俯瞰）は、
//     電車の中心と線路の向きから見た値で残す。流し直しで電車とカメラがずれない。
//   - 揺れの位相（ridePhase）。
//   - 画面の操作（マウス・ホイール・キー）。書き出しの側が同じ時刻に同じ所を押し、画面（React）の
//     ボタン・メニュー・把手の札を同じに動かす。
//
// 流し直しの間は、運転の状態をこの記録が持つ。画面の操作が運転の状態を書き換えても、step の前に記録の
// 状態へ戻すので、ワープや転線は記録の frame と同じ所で効く。
import * as THREE from "three";
import type { RuntimeControls } from "./runtimeControls.ts";
import type { SimulationState, SimulationStepper, SimulationStepperSnapshot } from "./simulationStep.ts";
import type { TractionState } from "./tractionModel.ts";
import type { CameraMode } from "./cameraControls";

export const TAPE_VERSION = 1;

/** 画面の操作。座標は CSS px（記録した画面の大きさ）。t は記録の始めからの ms。 */
export type TapeEvent =
  | { t: number; type: "down" | "move" | "up"; x: number; y: number; button: number; buttons: number; skip?: boolean }
  | { t: number; type: "wheel"; x: number; y: number; dx: number; dy: number; mods: number }
  | { t: number; type: "keydown" | "keyup"; key: string; code: string; keyCode: number; mods: number }
  | { t: number; type: "menu"; open: boolean };

export type TapeCamera = {
  mode: CameraMode;
  /** 電車の中心と線路の向きから見た値なら true。 */
  rel: boolean;
  p: [number, number, number];
  q: [number, number, number, number];
  fov: number;
};

export type TapeFrame = {
  /** 描いた時刻（記録の始めからの ms）。 */
  t: number;
  /** この frame で運転に渡した実時間（s）。 */
  dt: number;
  /** 主幹制御器・ブレーキ弁・非常（0/1）・時間倍率。 */
  c: [number, number, number, number];
  /** step の外で運転の状態が変わった frame だけ：step の前の状態。 */
  sim?: SimulationState;
  traction?: TractionState;
  /** step のあとの距離程（流し直しの検算）。 */
  d: number;
  ride: number;
  cam: TapeCamera | null;
};

/** 記録を始めたときの状態。書き出しの側は、これで画面と運転を揃えてから流す。 */
export type TapeStart = {
  scenarioId: string;
  ui: Record<string, unknown>;
  controls: Pick<RuntimeControls, "powerNotch" | "brakeCommand" | "cameraMode" | "orbit" | "followZoom" | "followSwing" | "mapOrbit" | "passenger" | "fixedRise" | "reviewFocus" | "fixedView" | "sightAidChoice" | "inspecting" | "inspectionView">;
  sim: SimulationState;
  traction: TractionState;
  stepper: SimulationStepperSnapshot;
  ride: number;
};

export type Tape = {
  version: number;
  recordedAt: string;
  viewport: { width: number; height: number; devicePixelRatio: number };
  start: TapeStart;
  frames: TapeFrame[];
  events: TapeEvent[];
};

const CONTROL_KEYS = ["powerNotch", "brakeCommand", "cameraMode", "orbit", "followZoom", "followSwing", "mapOrbit", "passenger", "fixedRise", "reviewFocus", "fixedView", "sightAidChoice", "inspecting", "inspectionView"] as const;

/** 電車に付いて動く視点か。 */
const attachedToTrain = (mode: CameraMode, controls: RuntimeControls) => (
  mode === "cab" || mode === "passenger" || mode === "follow" || (mode === "map" && !controls.mapOrbit.detached)
);

const round = (value: number, digits: number) => Number(value.toFixed(digits));
const modsOf = (event: { altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) => (
  (event.altKey ? 1 : 0) | (event.ctrlKey ? 2 : 0) | (event.metaKey ? 4 : 0) | (event.shiftKey ? 8 : 0)
);

const Z_AXIS = new THREE.Vector3(0, 0, 1);
const basis = new THREE.Quaternion();
const basisInverse = new THREE.Quaternion();
const scratchV = new THREE.Vector3();
const scratchQ = new THREE.Quaternion();
const scratchQ2 = new THREE.Quaternion();
const scratchV2 = new THREE.Vector3();

/** 線路の向き（距離程が増える向き）から、電車に付いた座標の向きを作る。記録と流し直しで同じ式を通る。 */
const trainBasis = (routeForward: THREE.Vector3) => basis.setFromUnitVectors(Z_AXIS, scratchV.copy(routeForward).normalize());

type Listener = () => void;

function createFilmTape() {
  let recording: { startedAt: number; tape: Tape; lastPost: string | null; lastTraction: TractionState | null; pendingStart: boolean; detach: () => void } | null = null;
  const listeners = new Set<Listener>();
  const notify = () => listeners.forEach((listener) => listener());
  /** 記録を始めたときに、画面（React）の側の状態を出す口。TrainSimulator.tsx が入れる。 */
  let readUi: () => { scenarioId: string; ui: Record<string, unknown> } = () => ({ scenarioId: "", ui: {} });

  const simKey = (sim: SimulationState) => JSON.stringify(sim);

  const attachInput = (startedAt: number, events: TapeEvent[]) => {
    const at = () => round(performance.now() - startedAt, 2);
    const onPointer = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      const type = event.type === "pointerdown" ? "down" : event.type === "pointerup" ? "up" : "move";
      // 記録のボタンそのものを押した所は、流し直しで押さない（押すと記録が始まってしまう）。
      const skip = event.target instanceof Element && Boolean(event.target.closest("[data-film-record]"));
      events.push({ t: at(), type, x: round(event.clientX, 1), y: round(event.clientY, 1), button: event.button, buttons: event.buttons, ...(skip ? { skip } : {}) });
    };
    const onWheel = (event: WheelEvent) => {
      const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? window.innerHeight : 1;
      events.push({ t: at(), type: "wheel", x: round(event.clientX, 1), y: round(event.clientY, 1), dx: round(event.deltaX * scale, 2), dy: round(event.deltaY * scale, 2), mods: modsOf(event) });
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat) return;
      events.push({ t: at(), type: event.type === "keydown" ? "keydown" : "keyup", key: event.key, code: event.code, keyCode: event.keyCode, mods: modsOf(event) });
    };
    const options = { capture: true, passive: true } as const;
    window.addEventListener("pointerdown", onPointer, options);
    window.addEventListener("pointermove", onPointer, options);
    window.addEventListener("pointerup", onPointer, options);
    window.addEventListener("wheel", onWheel, options);
    window.addEventListener("keydown", onKey, options);
    window.addEventListener("keyup", onKey, options);
    return () => {
      window.removeEventListener("pointerdown", onPointer, options);
      window.removeEventListener("pointermove", onPointer, options);
      window.removeEventListener("pointerup", onPointer, options);
      window.removeEventListener("wheel", onWheel, options);
      window.removeEventListener("keydown", onKey, options);
      window.removeEventListener("keyup", onKey, options);
    };
  };

  // ——流し直し——
  let replay: {
    tape: Tape;
    armed: boolean;
    /** 流し直しを始めた frame の時刻（ページの時計）。 */
    beganAt: number;
    /** 記録の時刻で、運転をどこまで進めたか（ms）。 */
    cursor: number;
    index: number;
    segmentStarted: boolean;
    /** いまの frame のうち、もう進めた実時間（s）。 */
    segmentUsedS: number;
    own: SimulationState | null;
    ownTraction: TractionState | null;
    maxDistanceErrorM: number;
    done: boolean;
  } | null = null;

  /** 記録の時刻 t（ms）で、描いた frame の前後と割合。 */
  const frameAt = (tape: Tape, t: number) => {
    const frames = tape.frames;
    let low = 0;
    let high = frames.length - 1;
    if (t <= frames[0].t) return { a: frames[0], b: frames[0], k: 0 };
    if (t >= frames[high].t) return { a: frames[high], b: frames[high], k: 0 };
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (frames[middle].t <= t) low = middle;
      else high = middle;
    }
    const a = frames[low];
    const b = frames[high];
    return { a, b, k: (t - a.t) / Math.max(1e-6, b.t - a.t) };
  };

  return {
    subscribe(listener: Listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    get recording() { return recording !== null; },
    get replaying() { return replay !== null && !replay.done; },
    setUiReader(reader: typeof readUi) { readUi = reader; },

    startRecording() {
      if (recording) return;
      const startedAt = performance.now();
      const tape: Tape = {
        version: TAPE_VERSION,
        recordedAt: new Date().toISOString(),
        viewport: { width: window.innerWidth, height: window.innerHeight, devicePixelRatio: window.devicePixelRatio },
        start: null as unknown as TapeStart,
        frames: [],
        events: [],
      };
      recording = { startedAt, tape, lastPost: null, lastTraction: null, pendingStart: true, detach: attachInput(startedAt, tape.events) };
      notify();
    },
    stopRecording(): Tape | null {
      if (!recording) return null;
      recording.detach();
      const tape = recording.tape;
      recording = null;
      notify();
      return tape.start ? tape : null;
    },
    /** メニューを開いた・閉じた。書き出しの側は、記録を始めて閉じた所から、止めるために開いた所までを撮る。 */
    noteMenu(open: boolean) {
      if (!recording) return;
      recording.tape.events.push({ t: round(performance.now() - recording.startedAt, 2), type: "menu", open });
    },

    /** 描画ループ：step の前。 */
    beforeAdvance(frameNow: number, realDeltaS: number, controls: RuntimeControls, stepper: SimulationStepper, ridePhase: number) {
      if (!recording) return;
      const sim = controls.sim;
      if (recording.pendingStart) {
        recording.pendingStart = false;
        const ui = readUi();
        recording.tape.start = {
          scenarioId: ui.scenarioId,
          ui: ui.ui,
          controls: structuredClone(Object.fromEntries(CONTROL_KEYS.map((key) => [key, controls[key]]))) as TapeStart["controls"],
          sim: structuredClone(sim),
          traction: structuredClone(controls.traction),
          stepper: stepper.snapshot(),
          ride: ridePhase,
        };
        recording.lastPost = simKey(sim);
        recording.lastTraction = controls.traction;
      }
      const frame: TapeFrame = {
        t: round(frameNow - recording.startedAt, 3),
        dt: realDeltaS,
        c: [controls.powerNotch, controls.brakeCommand, sim.emergency ? 1 : 0, sim.timeScale],
        d: 0,
        ride: 0,
        cam: null,
      };
      if (simKey(sim) !== recording.lastPost || controls.traction !== recording.lastTraction) {
        frame.sim = structuredClone(sim);
        frame.traction = structuredClone(controls.traction);
      }
      recording.tape.frames.push(frame);
    },
    /** 描画ループ：step のあと。 */
    afterAdvance(controls: RuntimeControls) {
      if (!recording) return;
      const frame = recording.tape.frames.at(-1);
      if (!frame) return;
      frame.d = controls.sim.distance;
      recording.lastPost = simKey(controls.sim);
      recording.lastTraction = controls.traction;
    },
    /** 描画ループ：カメラを据えたあと。 */
    afterCamera(camera: THREE.PerspectiveCamera, center: THREE.Vector3, routeForward: THREE.Vector3, controls: RuntimeControls, ridePhase: number) {
      if (!recording) return;
      const frame = recording.tape.frames.at(-1);
      if (!frame) return;
      frame.ride = ridePhase;
      if (controls.inspecting) return;
      const rel = attachedToTrain(controls.cameraMode, controls);
      const position = scratchV2.copy(camera.position);
      const quaternion = scratchQ.copy(camera.quaternion);
      if (rel) {
        basisInverse.copy(trainBasis(routeForward)).invert();
        position.sub(center).applyQuaternion(basisInverse);
        quaternion.premultiply(basisInverse);
      }
      frame.cam = {
        mode: controls.cameraMode,
        rel,
        p: [round(position.x, 4), round(position.y, 4), round(position.z, 4)],
        q: [round(quaternion.x, 7), round(quaternion.y, 7), round(quaternion.z, 7), round(quaternion.w, 7)],
        fov: round(camera.fov, 4),
      };
    },

    /** 書き出しの側：記録を渡す。次に描く frame から流し直す。 */
    armReplay(tape: Tape) {
      if (tape.version !== TAPE_VERSION) throw new Error(`記録の版が違う：${tape.version}`);
      if (!tape.frames.length) throw new Error("記録に frame が無い");
      replay = { tape, armed: true, beganAt: 0, cursor: 0, index: 0, segmentStarted: false, segmentUsedS: 0, own: null, ownTraction: null, maxDistanceErrorM: 0, done: false };
    },
    /** 流し直しの進み具合。t は記録の時刻（ms）。 */
    replayStatus() {
      if (!replay) return null;
      return { cursorMs: replay.cursor, armed: replay.armed, done: replay.done, maxDistanceErrorM: replay.maxDistanceErrorM, endMs: replay.tape.frames.at(-1)!.t };
    },

    /**
     * 描画ループ：流し直しの間、運転を記録どおりに進める（step の代わり）。記録の frame の境目で切り、
     * それぞれの区切りにその frame の操作を渡す。
     */
    advanceReplay(frameNow: number, controls: RuntimeControls, stepper: SimulationStepper) {
      const r = replay!;
      const sim = controls.sim;
      const frames = r.tape.frames;
      if (r.armed) {
        r.armed = false;
        const start = r.tape.start;
        Object.assign(controls, structuredClone(start.controls));
        // 停留場の知らせと終点の待ち（stopArrival.ts）が無かったころの記録は、無いまま流す（終点の折り返し方が違う）。
        Object.assign(sim, { stopArrival: undefined }, structuredClone(start.sim));
        controls.traction = structuredClone(start.traction);
        stepper.restore(start.stepper);
        r.beganAt = frameNow;
        r.cursor = frames[0].t - frames[0].dt * 1000;
        r.own = structuredClone(sim);
        r.ownTraction = controls.traction;
      }
      const target = frames[0].t - frames[0].dt * 1000 + (frameNow - r.beganAt);
      // 画面の操作が運転の状態を書き換えていても、記録の状態へ戻す。
      Object.assign(sim, r.own!);
      controls.traction = r.ownTraction!;
      let result: ReturnType<SimulationStepper["advanceFrame"]> | null = null;
      while (r.index < frames.length && r.cursor < target) {
        const frame = frames[r.index];
        if (!r.segmentStarted) {
          r.segmentStarted = true;
          if (frame.sim) Object.assign(sim, structuredClone(frame.sim));
          if (frame.traction) controls.traction = structuredClone(frame.traction);
        }
        const [notch, brake, emergency, timeScale] = frame.c;
        controls.powerNotch = notch;
        controls.brakeCommand = brake;
        sim.emergency = emergency === 1;
        sim.timeScale = timeScale;
        const until = Math.min(frame.t, target);
        const whole = until >= frame.t;
        // frame を丸ごと進めるときは、記録と同じ実時間をそのまま渡す（足し算の端数まで記録と同じになる）。
        // 途中で切るときは、時刻の割合で分け、残りを最後に渡す。記録の frame が 0.25 s を超えていた
        // （advanceFrame が頭打ちにした）なら、分けた分も同じ割合で縮める。
        const clamp = frame.dt > 0 ? Math.min(1, 0.25 / frame.dt) : 1;
        const pieceS = whole
          ? (r.segmentUsedS === 0 ? frame.dt : Math.max(0, frame.dt - r.segmentUsedS) * clamp)
          : ((until - r.cursor) / 1000) * clamp;
        if (!whole) r.segmentUsedS += (until - r.cursor) / 1000;
        result = stepper.advanceFrame(sim, controls.traction, { notch, brakeCommand: brake }, pieceS);
        r.cursor = until;
        if (whole) {
          r.segmentUsedS = 0;
          r.maxDistanceErrorM = Math.max(r.maxDistanceErrorM, Math.abs(sim.distance - frame.d));
          r.index += 1;
          r.segmentStarted = false;
        }
      }
      if (r.index >= frames.length) r.done = true;
      r.own = structuredClone(sim);
      r.ownTraction = controls.traction;
      const last = frames[Math.min(r.index, frames.length - 1)];
      return result ?? stepper.advanceFrame(sim, controls.traction, { notch: last.c[0], brakeCommand: last.c[1] }, 0);
    },
    /** 流し直しの、いま描く時刻の揺れの位相。 */
    replayRidePhase(): number {
      const r = replay!;
      const { a, b, k } = frameAt(r.tape, r.cursor);
      return a.ride + (b.ride - a.ride) * k;
    },
    /** 流し直しの間、描くカメラを記録どおりに据える。 */
    placeReplayCamera(camera: THREE.PerspectiveCamera, center: THREE.Vector3, routeForward: THREE.Vector3) {
      const r = replay!;
      const { a, b, k } = frameAt(r.tape, r.cursor);
      const from = a.cam;
      if (!from) return;
      const to = b.cam ?? from;
      // 視点が替わった所・カメラが跳んだ所では補間しない（切り替えの1コマが途中の絵にならないように）。
      const jump = to.mode !== from.mode || to.rel !== from.rel || Math.hypot(to.p[0] - from.p[0], to.p[1] - from.p[1], to.p[2] - from.p[2]) > 5;
      const pick = jump ? (k < 0.5 ? from : to) : null;
      const lerp = (i: number) => (pick ? pick.p[i] : from.p[i] + (to.p[i] - from.p[i]) * k);
      camera.position.set(lerp(0), lerp(1), lerp(2));
      scratchQ.set(...(pick ?? from).q);
      if (!pick) scratchQ.slerp(scratchQ2.set(...to.q), k);
      camera.quaternion.copy(scratchQ);
      if ((pick ?? from).rel) {
        trainBasis(routeForward);
        camera.position.applyQuaternion(basis).add(center);
        camera.quaternion.premultiply(basis);
      }
      const fov = pick ? pick.fov : from.fov + (to.fov - from.fov) * k;
      if (camera.fov !== fov) {
        camera.fov = fov;
        camera.updateProjectionMatrix();
      }
      camera.updateMatrixWorld();
    },
  };
}

/** ページに1つだけ。描画ループと画面（React）が同じ物を見る。 */
export const filmTape = createFilmTape();

if (typeof window !== "undefined") {
  (window as Window & { __tamadenFilmTape?: typeof filmTape }).__tamadenFilmTape = filmTape;
}
