// 見どころの視点（2026-11-11 作者「走行に応じて、決めておいた見どころへカメラを切り替える」）。
// 区間ごとの構図は data/sights.json。電車の距離程で区間を選び、区間の中は進んだ分だけ
// カメラを動かす。見る点はふつう電車に置く（玉電が画面の真ん中にいる）。据え置きの構図は
// 見る点も街に置く。区間の外は追尾の構図。同じ区間に重ねた構図は、先頭の1つを見せ、残りは
// 手で替える（SightNudge の step。停車中の渋谷のように、走らずに構図を替えたい所）。区間が替わったら、前の構図から次の構図へ電車のまわりを回り込んで移す。
// 出ていく向き（渋谷から）だけ。戻る向きでは追尾の構図にする。
//
// ゆるい案内（2026-12-04 作者「外れたら外れた先で動くが、次の所に入ったらまた吸い付く」）。
// 見回しと寄り引きは「手のずれ」（SightNudge）として構図の上に重ねる。手を離しても戻さず、
// 見どころが替わったときに、ずれを消して、外れた先の絵から次の構図へ回り込む。
import sightsData from "../data/sights.json" with { type: "json" };
import { FOLLOW_FLIP_SECONDS, smootherstep, swingDelta, swingSeconds, SWING_MIN_S } from "./cameraSwing.ts";

export type Vec3 = { x: number; y: number; z: number };

/**
 * 構図の点。
 * - 距離程から：`{ routeM, lateralM, aboveRailM }`（線路の中心からの横、レール面からの高さ）。
 *   `aboveGroundM` を書くと、高さはその点の地面から測る。
 * - 作品の座標：`{ world: [x, y, z] }`（史料写真に合わせた位置）。
 * - 電車から：`{ train: { alongM, lateralM, liftM } }`（車体中心から進む向きに前・左・上）。
 */
export type SightAnchor =
  | { routeM: number; lateralM?: number; aboveRailM?: number; aboveGroundM?: number }
  | { world: [number, number, number] }
  | { train: { alongM?: number; lateralM?: number; liftM?: number } };

export type SightShot = {
  id: string;
  name: string;
  fromM: number;
  toM: number;
  /** 区間の中で、カメラを始めから終わりへ動かす距離程の幅。書かなければ区間と同じ。 */
  moveM?: [number, number];
  /** 1つなら据え置き、2つなら始めから終わりへ動かす。 */
  eye: SightAnchor[];
  look: SightAnchor[];
  fovDeg: [number, number];
  /**
   * 見る点がこの距離 [m] より遠いあいだ、画角を狭めて、その距離で見たときと同じ大きさに写す
   * （街に据えた構図で、遠くから来る電車・走り去る電車を小さくしない。2026-12-04 作者）。
   * この距離より近ければ fovDeg のまま。
   */
  holdSizeBeyondM?: number;
  /** この見どころへ移る長さの下限 [s]。ふつうは回る角度と動く距離から決める（cameraSwing.ts）。 */
  blendSeconds?: number;
  /**
   * 移るあいだ、カメラを弧のように持ち上げる高さ [m]。電車の後ろから前へ回るとき、
   * まっすぐ結ぶと電車の脇の高架（銀座線）や車体の中を通るので、上を越えさせる。
   */
  blendArcM?: number;
  /** 入ったときに出す名前。`2025` は現代版だけの言い方。 */
  title?: SightCaption & { "2025"?: SightCaption };
};

export type SightCaption = { ja: string; en: string };

/** その年代で出す名前。名前の無い見どころ（続きの構図）は null。 */
export function sightCaptionFor(shot: SightShot | null, edition: string): SightCaption | null {
  if (!shot?.title) return null;
  const modern = edition === "2025" ? shot.title["2025"] : undefined;
  return modern ?? { ja: shot.title.ja, en: shot.title.en };
}

/** id から見どころを引く（画面の名前の表示が、描画ループから id を受け取って使う）。 */
export function sightShotById(id: string | null): SightShot | null {
  return id === null ? null : SIGHTS.shots.find((shot) => shot.id === id) ?? null;
}

type SightsData = {
  follow: { eye: SightAnchor; look: SightAnchor; fovDeg: number };
  shots: SightShot[];
};

export const SIGHTS = sightsData as unknown as SightsData;

/** 構図の点を座標にするのに要るもの。 */
export type SightContext = {
  /** 距離程・横位置のレール面の座標。 */
  routePoint: (routeM: number, lateralM: number) => Vec3;
  /** その点の地面の高さ。格子の外は null。 */
  groundAt: (x: number, z: number) => number | null;
  /** 車体中心と、進む向き・その左（水平）。 */
  center: Vec3;
  forward: Vec3;
  lateral: Vec3;
};

export type SightPose = { eye: Vec3; look: Vec3; fovDeg: number };

/** その距離程の見どころ（重なっていれば先頭の1つ）。区間の外と戻る向きは null（追尾の構図）。 */
export function sightShotAt(routeM: number, direction: number, shots: readonly SightShot[] = SIGHTS.shots): SightShot | null {
  if (direction < 0) return null;
  return shots.find((shot) => routeM >= shot.fromM && routeM < shot.toM) ?? null;
}

/**
 * 手で替える先。いまの構図の並びの隣（端では動かない）。追尾の構図（null）からは、
 * 次はこの先で最初に来る見どころ、前は最後に通り過ぎた見どころ。
 */
export function sightShotStep(current: SightShot | null, step: number, routeM: number, shots: readonly SightShot[] = SIGHTS.shots): SightShot | null {
  if (current) {
    const index = shots.indexOf(current) + Math.sign(step);
    return shots[Math.max(0, Math.min(shots.length - 1, index))] ?? current;
  }
  if (step > 0) return shots.find((shot) => shot.fromM >= routeM) ?? null;
  return shots.findLast((shot) => shot.toM <= routeM) ?? null;
}

/**
 * 見どころに入ってから、同じ区間に重ねた構図を順に出すまでの時間 [s]。入った所の区間に重ねた
 * 構図があれば、5 秒後に2つ目、15 秒後に3つ目へ替える（2026-12-05 作者：停車中の渋谷の
 * 3つを手で押さずに見せる）。重ねた構図の端まで来たら止める。手で替えたとき、電車が次の区間に
 * 入ったときもやめる。
 */
export const SIGHTS_AUTO_STEP_S: readonly number[] = [5, 15];

/** 区間の中の進み（0〜1、なめらか）。 */
export function sightProgress(shot: SightShot, routeM: number) {
  const [start, end] = shot.moveM ?? [shot.fromM, shot.toM];
  return smootherstep((routeM - start) / Math.max(1e-6, end - start));
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const lerpVec = (a: Vec3, b: Vec3, t: number): Vec3 => ({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t) });

/** 構図の点を座標へ。 */
export function resolveAnchor(anchor: SightAnchor, context: SightContext): Vec3 {
  if ("world" in anchor) return { x: anchor.world[0], y: anchor.world[1], z: anchor.world[2] };
  if ("train" in anchor) {
    const { alongM = 0, lateralM = 0, liftM = 0 } = anchor.train;
    const { center, forward, lateral } = context;
    return {
      x: center.x + forward.x * alongM + lateral.x * lateralM,
      y: center.y + liftM,
      z: center.z + forward.z * alongM + lateral.z * lateralM,
    };
  }
  const p = context.routePoint(anchor.routeM, anchor.lateralM ?? 0);
  if (anchor.aboveGroundM !== undefined) {
    const ground = context.groundAt(p.x, p.z);
    return { x: p.x, y: (ground ?? p.y) + anchor.aboveGroundM, z: p.z };
  }
  return { x: p.x, y: p.y + (anchor.aboveRailM ?? 0), z: p.z };
}

/**
 * 2つの点のあいだ。どちらも距離程の点なら、距離程・横・高さの数で補間してから座標にする
 * （線路に沿って回り込む。座標で直線に結ぶと建物を突っ切る）。それ以外は座標で補間する。
 */
function anchorBetween(anchors: readonly SightAnchor[], t: number, context: SightContext): Vec3 {
  const [a, b] = anchors;
  if (!b) return resolveAnchor(a, context);
  if ("routeM" in a && "routeM" in b && (a.aboveGroundM === undefined) === (b.aboveGroundM === undefined)) {
    const ground = a.aboveGroundM !== undefined;
    return resolveAnchor({
      routeM: lerp(a.routeM, b.routeM, t),
      lateralM: lerp(a.lateralM ?? 0, b.lateralM ?? 0, t),
      ...(ground
        ? { aboveGroundM: lerp(a.aboveGroundM ?? 0, b.aboveGroundM ?? 0, t) }
        : { aboveRailM: lerp(a.aboveRailM ?? 0, b.aboveRailM ?? 0, t) }),
    }, context);
  }
  return lerpVec(resolveAnchor(a, context), resolveAnchor(b, context), t);
}

/** 見どころ（null なら追尾の構図）の、その距離程でのカメラ。 */
export function sightPose(shot: SightShot | null, routeM: number, context: SightContext): SightPose {
  if (!shot) {
    const follow = SIGHTS.follow;
    return { eye: resolveAnchor(follow.eye, context), look: resolveAnchor(follow.look, context), fovDeg: follow.fovDeg };
  }
  const t = sightProgress(shot, routeM);
  const eye = anchorBetween(shot.eye, t, context);
  const look = anchorBetween(shot.look, t, context);
  return { eye, look, fovDeg: heldSizeFovDeg(lerp(shot.fovDeg[0], shot.fovDeg[1], t), shot.holdSizeBeyondM, eye, look) };
}

/** 決めた距離より遠い物を、その距離で見たときと同じ大きさに写す画角。画面に入る幅を、距離に合わせて狭める。 */
function heldSizeFovDeg(fovDeg: number, beyondM: number | undefined, eye: Vec3, look: Vec3) {
  if (beyondM === undefined) return fovDeg;
  const distance = Math.hypot(look.x - eye.x, look.y - eye.y, look.z - eye.z);
  if (distance <= beyondM) return fovDeg;
  return (Math.atan((Math.tan((fovDeg * Math.PI) / 360) * beyondM) / distance) * 360) / Math.PI;
}

type Local = { along: number; lateral: number; lift: number };
const toLocal = (p: Vec3, c: SightContext): Local => {
  const dx = p.x - c.center.x;
  const dz = p.z - c.center.z;
  return { along: dx * c.forward.x + dz * c.forward.z, lateral: dx * c.lateral.x + dz * c.lateral.z, lift: p.y - c.center.y };
};
const toWorld = (l: Local, c: SightContext): Vec3 => ({
  x: c.center.x + c.forward.x * l.along + c.lateral.x * l.lateral,
  y: c.center.y + l.lift,
  z: c.center.z + c.forward.z * l.along + c.lateral.z * l.lateral,
});
/** 電車のまわりの角度（atan2(横, 前後)。0 が前、負が右）と、水平の距離。 */
const polar = (l: Local) => ({ angle: Math.atan2(l.lateral, l.along), radius: Math.hypot(l.along, l.lateral) });

/** 見どころのカメラが電車に付いて動くか（追尾・振り返り）、街に据わるか。 */
const ridesTrain = (shot: SightShot | null) => !shot || shot.eye.every((anchor) => "train" in anchor);

/**
 * 手のずれ。構図（SightPose）に重ねる見回しと寄り引き。
 * - 電車に付いて動く構図：見る点のまわりを回る。`yaw` は真上から見て時計回り [rad]、
 *   `pitch` は見下ろす角度に足す分 [rad]、`zoom` は見る点までの距離の倍率（1 より大きいと引く）。
 * - 街に据えた構図：カメラは動かさず向きを振る。`yaw` は右へ [rad]、`pitch` は上へ [rad]、
 *   `zoom` は画面に入る幅の倍率（1 より大きいと広い画角）。
 * `recentre` を立てると、次の frame で今の構図へ回り込んで戻す（視点のボタンをもう一度押したとき）。
 * `step` に 1・−1 を書くと、次の frame で次・前の構図へ替える（←・→）。手で替えた構図は、
 * 電車が次の区間に入るまで続く。
 * `rides` と `eyeDistanceM` は監督が毎 frame 書く（入力の振り分けと、霧・読み込む範囲が読む）。
 */
export type SightNudge = {
  yaw: number;
  pitch: number;
  zoom: number;
  recentre: boolean;
  step: number;
  rides: boolean;
  eyeDistanceM: number;
};

export function createSightNudge(): SightNudge {
  return { yaw: 0, pitch: 0, zoom: 1, recentre: false, step: 0, rides: true, eyeDistanceM: 0 };
}

/** 寄り引きの幅。電車に付く構図は追尾と同じ（0.25〜150 倍）。街に据えた構図は画角を 3°〜100° に収める。 */
export const SIGHT_NUDGE_ZOOM_LIMITS = Object.freeze({ min: 0.25, max: 150 });
const NUDGE_ELEVATION_LIMITS = { min: (1 * Math.PI) / 180, max: (89 * Math.PI) / 180 };
const NUDGE_FOV_LIMITS_DEG = { min: 3, max: 100 };
/** 引ける距離の上限 [m]。俯瞰と同じ（全線が入る）。 */
const NUDGE_MAX_DISTANCE_M = 3800;
const clamp = (min: number, max: number, value: number) => Math.max(min, Math.min(max, value));

export function clampSightNudgeZoom(value: number) {
  return clamp(SIGHT_NUDGE_ZOOM_LIMITS.min, SIGHT_NUDGE_ZOOM_LIMITS.max, value);
}

/** 構図に手のずれを重ねる。ずれが無ければ同じ構図を返す。 */
export function nudgeSightPose(pose: SightPose, nudge: Pick<SightNudge, "yaw" | "pitch" | "zoom">, rides: boolean): SightPose {
  if (nudge.yaw === 0 && nudge.pitch === 0 && nudge.zoom === 1) return pose;
  if (rides) {
    // 見る点のまわりを回る。
    const dx = pose.eye.x - pose.look.x;
    const dy = pose.eye.y - pose.look.y;
    const dz = pose.eye.z - pose.look.z;
    const horizontal = Math.hypot(dx, dz);
    const distance = Math.min(NUDGE_MAX_DISTANCE_M, Math.hypot(horizontal, dy) * nudge.zoom);
    const azimuth = Math.atan2(dz, dx) + nudge.yaw;
    const base = Math.atan2(dy, horizontal);
    // 構図がもともと幅の外（見上げる構図など）なら、手で動かすまではそのまま。
    const elevation = nudge.pitch === 0 ? base : clamp(NUDGE_ELEVATION_LIMITS.min, NUDGE_ELEVATION_LIMITS.max, base + nudge.pitch);
    const flat = Math.cos(elevation) * distance;
    return {
      eye: { x: pose.look.x + Math.cos(azimuth) * flat, y: pose.look.y + Math.sin(elevation) * distance, z: pose.look.z + Math.sin(azimuth) * flat },
      look: pose.look,
      fovDeg: pose.fovDeg,
    };
  }
  // その場で向きを振る。
  const dx = pose.look.x - pose.eye.x;
  const dy = pose.look.y - pose.eye.y;
  const dz = pose.look.z - pose.eye.z;
  const horizontal = Math.hypot(dx, dz);
  const distance = Math.hypot(horizontal, dy);
  // 方位は北（-z）から時計回り。
  const heading = Math.atan2(dx, -dz) + nudge.yaw;
  const pitch = clamp(-NUDGE_ELEVATION_LIMITS.max, NUDGE_ELEVATION_LIMITS.max, Math.atan2(dy, horizontal) + nudge.pitch);
  const flat = Math.cos(pitch) * distance;
  const halfTan = Math.tan((pose.fovDeg * Math.PI) / 360) * nudge.zoom;
  return {
    eye: pose.eye,
    look: { x: pose.eye.x + Math.sin(heading) * flat, y: pose.eye.y + Math.sin(pitch) * distance, z: pose.eye.z - Math.cos(heading) * flat },
    fovDeg: clamp(NUDGE_FOV_LIMITS_DEG.min, NUDGE_FOV_LIMITS_DEG.max, (Math.atan(halfTan) * 360) / Math.PI),
  };
}

/**
 * 見どころの監督。毎 frame、いまの見どころの構図を返す。見どころが替わったら、替わる直前に
 * 見せていた構図から次の構図へ、電車を中心に回り込みながら移す（cameraSwing.ts）。
 * - 回る角度・半径・高さを、同じ曲線（smootherstep）で緩める。見る点と画角も同じ曲線。
 * - 長さは回る角度と動く距離から決める（半周で約10秒）。見どころの blendSeconds はその下限。
 * - 前の構図が電車に付いて動くものなら、移りの始めも電車に付いて動く。街に据わったものなら
 *   始めは街に据わったまま。どちらも動き出しで速さが跳ばない。
 * - `nudge`（手のずれ）を渡すと、構図に重ねて返す。見どころが替わると、ずれを重ねた絵から
 *   次の構図へ移し、ずれは消す。
 */
export function createSightsDirector() {
  let currentId: string | null | undefined;
  /** 走って決まる見どころ（前の frame）と、手で替えた見どころ。走って決まる方が替わったら、手の方は消す。 */
  let autoId: string | null | undefined;
  let manual: SightShot | null = null;
  let shown: SightShot | null = null;
  let from: { eye: Vec3 | Local; eyeRides: boolean; look: Local; fovDeg: number } | null = null;
  let seconds = SWING_MIN_S;
  /** 回る角度（前の frame）。毎 frame、これにいちばん近い回り方を選ぶ。 */
  let swing = 0;
  let blendArcM = 0;
  let elapsed = 0;
  let last: SightPose | null = null;
  /** 直前に見せていた構図が電車に付いて動くものか（入り直した直後は、前の視点のカメラなので据わる側）。 */
  let lastRides = false;
  /** 入ってからの時間 [s]（重ねた構図を順に出す間だけ数える）と、出した数。 */
  let sinceEnter: number | null = null;
  let autoSteps = 0;
  return {
    /** 視点に入り直したとき。入る直前のカメラから移す。 */
    enter(pose: SightPose) {
      currentId = undefined;
      autoId = undefined;
      manual = null;
      last = pose;
      lastRides = false;
      sinceEnter = 0;
      autoSteps = 0;
    },
    update(routeM: number, travelDirection: number, context: SightContext, deltaSeconds: number, nudge?: SightNudge): SightPose & { shot: SightShot | null; blend: number } {
      const auto = sightShotAt(routeM, travelDirection);
      if (autoId !== undefined && (auto?.id ?? null) !== autoId) sinceEnter = null;
      if ((auto?.id ?? null) !== autoId) manual = null;
      autoId = auto?.id ?? null;
      // キーで替えたときは、押して待つので短く移す（追尾の前後の切り替えと同じ長さ）。
      let stepped = false;
      if (nudge && nudge.step !== 0) {
        if (travelDirection > 0) {
          manual = sightShotStep(shown, nudge.step, routeM);
          stepped = true;
        }
        nudge.step = 0;
        sinceEnter = null;
      }
      if (sinceEnter !== null) {
        sinceEnter += deltaSeconds;
        if (travelDirection > 0 && autoSteps < SIGHTS_AUTO_STEP_S.length && sinceEnter >= SIGHTS_AUTO_STEP_S[autoSteps]) {
          const next = sightShotStep(shown, 1, routeM);
          if (auto && next && next !== shown && next.fromM === auto.fromM && next.toM === auto.toM) {
            manual = next;
            stepped = true;
            autoSteps += 1;
          } else {
            sinceEnter = null;
          }
        }
      }
      const shot = manual ?? auto;
      shown = shot;
      const id = shot?.id ?? null;
      const target = sightPose(shot, routeM, context);
      // 手で戻す：同じ見どころへ入り直したことにして、外れた先から構図へ回り込む。
      const recentring = nudge?.recentre === true && currentId !== undefined;
      if (nudge) nudge.recentre = false;
      if (id !== currentId || recentring) {
        if (last) {
          const eyeRides = lastRides;
          from = {
            eye: eyeRides ? toLocal(last.eye, context) : last.eye,
            eyeRides,
            look: toLocal(last.look, context),
            fovDeg: last.fovDeg,
          };
          const a = polar(toLocal(last.eye, context));
          const b = polar(toLocal(target.eye, context));
          const d = swingDelta(a.angle, b.angle);
          swing = d;
          const travel = Math.hypot(last.eye.x - target.eye.x, last.eye.y - target.eye.y, last.eye.z - target.eye.z);
          seconds = stepped ? FOLLOW_FLIP_SECONDS : Math.max(shot?.blendSeconds ?? 0, swingSeconds(d, travel));
          elapsed = 0;
        }
        blendArcM = stepped || (recentring && id === currentId) ? 0 : shot?.blendArcM ?? 0;
        currentId = id;
        if (nudge) Object.assign(nudge, { yaw: 0, pitch: 0, zoom: 1 });
      }
      lastRides = ridesTrain(shot);
      elapsed = Math.min(seconds, elapsed + deltaSeconds);
      const t = from ? smootherstep(elapsed / seconds) : 1;
      let pose: SightPose = target;
      if (from && t < 1) {
        const fromEye = from.eyeRides ? from.eye as Local : toLocal(from.eye as Vec3, context);
        const toEye = toLocal(target.eye, context);
        const a = polar(fromEye);
        const b = polar(toEye);
        // 回る向きは移り始めに決めたまま。電車が進むと、街に据わった始めの位置は電車の横を通って
        // 後ろへ回るので、角度の差は大きく変わる。前の frame の回り方にいちばん近い方（1周の整数倍
        // だけ違う中で）を選び、途中で逆へ回ったり、1周ぶん跳んだりしない。
        const raw = b.angle - a.angle;
        const d = raw + Math.round((swing - raw) / (Math.PI * 2)) * Math.PI * 2;
        swing = d;
        const angle = a.angle + d * t;
        const radius = lerp(a.radius, b.radius, t);
        const eye = toWorld({
          along: Math.cos(angle) * radius,
          lateral: Math.sin(angle) * radius,
          lift: lerp(fromEye.lift, toEye.lift, t) + Math.sin(Math.PI * t) * blendArcM,
        }, context);
        const toLook = toLocal(target.look, context);
        const look = toWorld({
          along: lerp(from.look.along, toLook.along, t),
          lateral: lerp(from.look.lateral, toLook.lateral, t),
          lift: lerp(from.look.lift, toLook.lift, t),
        }, context);
        pose = { eye, look, fovDeg: lerp(from.fovDeg, target.fovDeg, t) };
      }
      if (t >= 1) from = null;
      if (nudge) {
        nudge.rides = ridesTrain(shot);
        pose = nudgeSightPose(pose, nudge, nudge.rides);
        nudge.eyeDistanceM = Math.hypot(pose.eye.x - context.center.x, pose.eye.y - context.center.y, pose.eye.z - context.center.z);
      }
      last = pose;
      return { ...pose, shot, blend: t };
    },
  };
}
