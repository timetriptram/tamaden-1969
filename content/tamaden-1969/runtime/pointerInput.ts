// 画面の指・マウス・ホイールの操作。視点ごとに、見回し・寄り引き・パン・焦点距離へ振り分け、
// 描画ループと共有する状態（runtimeControls.ts）へ書く。カメラを据えるのは描画ループ。
import type * as THREE from "three";
import {
  DEFAULT_CAMERA_FOCAL_LENGTH_MM,
  MAP_ORBIT_DEFAULT,
  cameraFocalLengthFromPinch,
  cameraFocalLengthFromWheel,
  clampFollowPitch,
  clampMapElevation,
  clampOrbitPitch,
  followZoomFromPinch,
  followZoomFromWheel,
  mapDistanceFromPinch,
  mapDistanceFromWheel,
  mapFocusFromDrag,
  mapPanPerPixelM,
  reviewFocusFromDrag,
  reviewHeightFromWheel,
  reviewPanPerPixelM,
} from "./cameraControls";
import { elevationFor } from "./tamadenRoute";
import { routeReferenceFor } from "./worldPlacement";
import { clampSightNudgeZoom } from "./sightsView.ts";
import { dragFilmLook, wheelFilmLook, zoomFilmLook } from "./filmLook.ts";
import type { RuntimeControls } from "./runtimeControls.ts";
import { TAP_MAX_MS, TAP_SLOP_PX } from "./yearTap.ts";

/** トラックパッドの2本指の開閉（Ctrl を押したホイール）に掛ける倍率。 */
export const WHEEL_PINCH_GAIN = 10;

/** 入力を canvas へつなぐ。返り値で外す。 */
/** 俯瞰で、電車から離れるまでのパンの量 [px]。寄り引きの指の揺れより大きく、パンしたと分かる量。 */
export const MAP_DETACH_PAN_PX = 24;

export function attachPointerInput({ canvas, camera, controls, applyCameraFocalLength, onMapDetached, followBaseElevation, canTap = () => false, onTap = () => {} }: {
  canvas: HTMLCanvasElement;
  camera: THREE.PerspectiveCamera;
  controls: RuntimeControls;
  /** 焦点距離を変える（画面の表示も更新する）。 */
  applyCameraFocalLength: (valueMm: number) => void;
  /** 俯瞰の注視点を電車から離した・戻した。 */
  onMapDetached: (detached: boolean) => void;
  /** 追尾の既定の見下ろし角。描画ループが区間ごとに決める。 */
  followBaseElevation: () => number;
  /** 今触れた指を、景色のタップに数えてよいか（useYearTap.ts）。 */
  canTap?: (pointerId: number) => boolean;
  /** 景色を短くタップした。`atMs` は離した時刻（出来事の時計）。 */
  onTap?: (x: number, y: number, atMs: number) => void;
}) {
  const pointers = new Map<number, { x: number; y: number; touch: boolean }>();
  let pinchStartDistance = 0;
  let pinchStartFocalLengthMm = DEFAULT_CAMERA_FOCAL_LENGTH_MM.follow;
  // 俯瞰：右ドラッグ／Shift＋ドラッグはパン。2本指は寄り引きとパンを同時に。
  let mapPanPointer: number | null = null;
  let pinchStartMapDistanceM: number = MAP_ORBIT_DEFAULT.distanceM;
  let pinchStartSightsZoom = 1;
  let pinchStartFilmZoom = 1;
  let pinchOnFilm = false;
  let pinchLastCentre: { x: number; y: number } | null = null;
  const pointerCentre = () => {
    const [first, second] = [...pointers.values()];
    return first && second ? { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 } : null;
  };
  /** 電車に付いているあいだにパンした量 [px]。この指の動きのあいだだけ数える。 */
  let attachedPanPx = 0;
  /** 俯瞰の注視点を動かす。`MAP_DETACH_PAN_PX` より動かした時点で電車から離れる——
   *  2本指で寄り引きするときの指の揺れでは離れない（2026-11-11 作者「何をすると切れるのか
   *  分かりにくい」）。離れたことは画面の「電車へ戻る」で分かる。 */
  const panMap = (deltaXPx: number, deltaYPx: number) => {
    const mapOrbit = controls.mapOrbit;
    if (!mapOrbit.detached) {
      attachedPanPx += Math.hypot(deltaXPx, deltaYPx);
      if (attachedPanPx < MAP_DETACH_PAN_PX) return;
      mapOrbit.detached = true;
      onMapDetached(true);
    }
    const perPixel = mapPanPerPixelM(mapOrbit.distanceM, camera.fov, canvas.clientHeight);
    const next = mapFocusFromDrag(mapOrbit.focus, mapOrbit.yaw, deltaXPx, deltaYPx, perPixel);
    mapOrbit.focus.x = next.x;
    mapOrbit.focus.z = next.z;
    mapOrbit.focus.y = elevationFor(routeReferenceFor(next.x, next.z).distanceM);
  };

  /** タップになるかもしれない指。短いあいだ、ほとんど動かないうちは、見回しに使わずに待つ：指の揺れで向きがずれると、入れ替えた前と後を
   *  同じ構図で見比べられない。待った分は、なぞり始めても足さない（足すと景色が飛ぶ）。もう片方の親指が把手を握っていると isPrimary は付かないので、canvas の上の指の数で見る。 */
  let tap: { id: number; x: number; y: number; atMs: number } | null = null;
  const stillTap = (event: PointerEvent) => tap !== null && tap.id === event.pointerId && event.timeStamp - tap.atMs <= TAP_MAX_MS
    && Math.hypot(event.clientX - tap.x, event.clientY - tap.y) <= TAP_SLOP_PX;

  const pointerDistance = () => {
    const [first, second] = [...pointers.values()];
    return first && second ? Math.hypot(second.x - first.x, second.y - first.y) : 0;
  };

  /** 指を離した。残った指が1本なら、そこから1本指の見回しに戻る。 */
  const forget = (pointerId: number) => {
    pointers.delete(pointerId);
    if (mapPanPointer === pointerId) mapPanPointer = null;
    pinchLastCentre = null;
    if (canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
    delete canvas.dataset.gesture;
    if (pointers.size === 1) canvas.dataset.dragging = "true";
    else delete canvas.dataset.dragging;
    pinchStartDistance = 0;
    controls.filmLook.touching = pointers.size > 0;
  };

  /** ガイドが構図を見せに行く途中（followSwing.held）。指の位置だけを覚え、着いたらそこから回せる。 */
  const held = () => !controls.film && controls.cameraMode === "follow" && controls.followSwing?.held === true;

  const startPinch = () => {
    pinchOnFilm = controls.film !== null;
    pinchStartDistance = pointerDistance();
    pinchStartFocalLengthMm = controls.orbit.focalLengthMm;
    pinchStartMapDistanceM = controls.mapOrbit.distanceM;
    pinchStartSightsZoom = controls.sightsNudge.zoom;
    pinchStartFilmZoom = controls.filmLook.zoom;
    pinchLastCentre = pointerCentre();
  };

  const onPointerDown = (event: PointerEvent) => {
    const mapMode = controls.cameraMode === "map";
    attachedPanPx = 0;
    if (event.pointerType === "mouse" && event.button !== 0 && !(mapMode && event.button === 2)) return;
    // 指の最初の1本（isPrimary）が触れたなら、ほかの指は画面に無い。まだ持っている指は、
    // 離したのに pointerup も pointercancel も来なかった物なので捨てる。残すと、そのあと
    // 1本指で引いても2本指の寄り引きになり、回せなくなる（2026-11-07、iPad）。
    if (event.pointerType === "touch" && event.isPrimary) {
      for (const [id, pointer] of pointers) if (pointer.touch) forget(id);
    }
    if (mapMode && (event.button === 2 || event.shiftKey)) mapPanPointer = event.pointerId;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY, touch: event.pointerType === "touch" });
    canvas.setPointerCapture(event.pointerId);
    tap = pointers.size === 1 && canTap(event.pointerId) ? { id: event.pointerId, x: event.clientX, y: event.clientY, atMs: event.timeStamp } : null;
    if (pointers.size === 1) canvas.dataset.dragging = "true";
    controls.filmLook.touching = true;
    if (pointers.size === 2) {
      startPinch();
      canvas.dataset.gesture = "pinch";
      delete canvas.dataset.dragging;
    }
  };
  const onPointerMove = (event: PointerEvent) => {
    const previous = pointers.get(event.pointerId);
    if (!previous) return;
    const distanceBefore = pointerDistance();
    pointers.set(event.pointerId, { ...previous, x: event.clientX, y: event.clientY });
    if (stillTap(event)) return;
    if (tap?.id === event.pointerId) tap = null;
    // 開いた直後の画をまたいで開いている指は、いまの寄りから数え直す。
    if (pointers.size === 2 && pinchOnFilm !== (controls.film !== null)) startPinch();
    if (controls.film) {
      if (pointers.size === 1) dragFilmLook(controls.filmLook, event.clientX - previous.x, event.clientY - previous.y, camera.fov, canvas.clientHeight);
      else if (pinchStartDistance > 0) zoomFilmLook(controls.filmLook, pinchStartFilmZoom * (pointerDistance() / pinchStartDistance));
      return;
    }
    if (held()) return;
    if (pointers.size >= 2 && controls.cameraMode === "map") {
      // 俯瞰の2本指：開閉で寄り引き、平行移動でパン。
      controls.mapOrbit.distanceM = mapDistanceFromPinch(pinchStartMapDistanceM, pinchStartDistance, pointerDistance());
      const centre = pointerCentre();
      if (centre && pinchLastCentre) panMap(centre.x - pinchLastCentre.x, centre.y - pinchLastCentre.y);
      pinchLastCentre = centre;
      return;
    }
    if (pointers.size >= 2 && controls.cameraMode === "follow") {
      // 追尾の2本指も俯瞰と同じく距離で寄り引きする。いまの寄りに、前の動きからの開きを掛ける：扉のカットの途中でつまむと、
      // カメラの側が寄りの値をその場の距離へ書き直す（cameraRig.ts）ので、始めの値から数えると遠くへ飛ぶ。
      controls.followZoom = followZoomFromPinch(controls.followZoom, distanceBefore, pointerDistance());
      return;
    }
    if (pointers.size >= 2 && controls.cameraMode === "sights") {
      // 見どころの2本指：広げると寄る（電車に付く構図は距離、街に据えた構図は画角）。
      const now = pointerDistance();
      if (pinchStartDistance > 0 && now > 0) controls.sightsNudge.zoom = clampSightNudgeZoom(pinchStartSightsZoom * (pinchStartDistance / now));
      return;
    }
    if (pointers.size >= 2) {
      applyCameraFocalLength(cameraFocalLengthFromPinch(
        controls.cameraMode,
        pinchStartFocalLengthMm,
        pinchStartDistance,
        pointerDistance(),
      ));
      return;
    }
    if (controls.cameraMode === "review") {
      // レビューではドラッグは視点回転ではなくパン。高さに比例させるので、
      // 引いているときは速く、寄っているときは細かく動く。
      // 向きは「地面が指について来る」——地図と同じ掴んで引く操作。
      const focus = controls.reviewFocus;
      const perPixel = reviewPanPerPixelM(focus.heightM, canvas.clientHeight);
      const panned = reviewFocusFromDrag(focus, event.clientX - previous.x, event.clientY - previous.y, perPixel);
      focus.x = panned.x;
      focus.z = panned.z;
      return;
    }
    if (controls.cameraMode === "map") {
      const deltaX = event.clientX - previous.x;
      const deltaY = event.clientY - previous.y;
      if (mapPanPointer === event.pointerId) {
        panMap(deltaX, deltaY);
        return;
      }
      // 周回：左右で方位、上下で仰角。視点が注視点の周りを回るので、この
      // 符号で「掴んだ地面が指について来る」になる。
      const mapOrbit = controls.mapOrbit;
      mapOrbit.yaw -= deltaX * 0.006;
      mapOrbit.elevation = clampMapElevation(mapOrbit.elevation + deltaY * 0.005);
      return;
    }
    if (controls.cameraMode === "fixed") {
      // 定点：その場で見回す。景色が指に付いて来る向きで、1 px が画面の1 px ぶんの角度。
      const view = controls.fixedView;
      if (!view) return;
      const degPerPixel = camera.fov / Math.max(1, canvas.clientHeight);
      view.headingDeg = (((view.headingDeg - (event.clientX - previous.x) * degPerPixel) % 360) + 360) % 360;
      view.pitchDeg = Math.max(-89, Math.min(89, view.pitchDeg + (event.clientY - previous.y) * degPerPixel));
      return;
    }
    if (controls.cameraMode === "sights") {
      // 見どころ：構図の上に手のずれを重ねる（sightsView.ts）。景色が指に付いて来る向き。
      const nudge = controls.sightsNudge;
      const deltaX = event.clientX - previous.x;
      const deltaY = event.clientY - previous.y;
      if (nudge.rides) {
        // 電車に付く構図は、俯瞰と同じく見る点のまわりを回る。
        nudge.yaw += deltaX * 0.006;
        nudge.pitch += deltaY * 0.005;
      } else {
        // 街に据えた構図は、定点と同じくその場で見回す。
        const radPerPixel = (camera.fov * Math.PI) / 180 / Math.max(1, canvas.clientHeight);
        nudge.yaw -= deltaX * radPerPixel;
        nudge.pitch += deltaY * radPerPixel;
      }
      return;
    }
    // 運転席と追尾は視線そのものが回るので、俯瞰と同じ符号だと逆になる——
    // 見たいほうへ指を動かすと反対を向いた。カメラごとに向きを分ける。
    const lookAround = controls.cameraMode === "cab" || controls.cameraMode === "passenger" || controls.cameraMode === "follow" ? -1 : 1;
    // 客席の方位は正が右（passengerView.ts）、運転席は正が左。景色が指に付いて
    // 来る向きを運転席に揃えるため、客席だけ左右の符号を返す（2026-10-30）。
    const yawSign = controls.cameraMode === "passenger" ? -1 : 1;
    controls.orbit.yaw -= yawSign * lookAround * (event.clientX - previous.x) * 0.006;
    const nextPitch = controls.orbit.pitch - lookAround * (event.clientY - previous.y) * 0.0045;
    controls.orbit.pitch = controls.cameraMode === "follow"
      ? clampFollowPitch(followBaseElevation(), nextPitch)
      : clampOrbitPitch(controls.cameraMode, nextPitch);
  };
  const onPointerUp = (event: PointerEvent) => {
    if (tap?.id === event.pointerId) tap = null;
    if (pointers.has(event.pointerId)) forget(event.pointerId);
  };
  // タップに数えるのは、指を離したときだけ。取り消し（pointercancel）と、指を失ったとき（lostpointercapture）は数えない。
  const onPointerLift = (event: PointerEvent) => {
    const tapped = stillTap(event);
    onPointerUp(event);
    if (tapped) onTap(event.clientX, event.clientY, event.timeStamp);
  };
  const onWheel = (rawEvent: WheelEvent) => {
    rawEvent.preventDefault();
    // Mac のトラックパッドの2本指の開閉は、Ctrl を押したホイールとして来て、1回の量が
    // マウスの1目盛り（100 前後）の 1/10 ほどしか無い。そのままだと、指をいっぱいに開いても
    // 1割ほどしか寄らない（2026-12-04 作者「タブレットほど反応しない」）。10 倍にして、
    // 指の開きにおよそ比例させる（d3-zoom と同じ扱い）。
    const event = { deltaY: rawEvent.ctrlKey ? rawEvent.deltaY * WHEEL_PINCH_GAIN : rawEvent.deltaY };
    if (controls.film) {
      wheelFilmLook(controls.filmLook, event.deltaY);
      return;
    }
    if (controls.cameraMode === "review") {
      // レビューではホイールは高さ。レンズを変えると建物の見え方（パース）が
      // 変わってしまい、街の点検には向かない。
      controls.reviewFocus.heightM = reviewHeightFromWheel(controls.reviewFocus.heightM, event.deltaY);
      canvas.dataset.reviewHeightM = controls.reviewFocus.heightM.toFixed(0);
      return;
    }
    if (controls.cameraMode === "map") {
      // 俯瞰ではホイールは距離。レンズで引くと歪むだけで遠くは見えない。
      controls.mapOrbit.distanceM = mapDistanceFromWheel(controls.mapOrbit.distanceM, event.deltaY);
      canvas.dataset.mapDistanceM = controls.mapOrbit.distanceM.toFixed(0);
      return;
    }
    if (held()) return;
    if (controls.cameraMode === "follow") {
      // 追尾も距離で引く（2026-10-16）。レンズで引いても遠くは見えない。
      controls.followZoom = followZoomFromWheel(controls.followZoom, event.deltaY);
      canvas.dataset.followZoom = controls.followZoom.toFixed(2);
      return;
    }
    if (controls.cameraMode === "sights") {
      // 見どころもホイールは寄り引き。1目盛りで約13%（追尾・俯瞰と同じ）。
      controls.sightsNudge.zoom = clampSightNudgeZoom(controls.sightsNudge.zoom * Math.exp(Math.max(-120, Math.min(120, event.deltaY)) * 0.0012));
      return;
    }
    applyCameraFocalLength(cameraFocalLengthFromWheel(
      controls.cameraMode,
      controls.orbit.focalLengthMm,
      event.deltaY,
    ));
  };
  // Mac の Safari は、トラックパッドの2本指の開閉をホイールではなく gesture の出来事で送る
  // （2026-12-04 作者「Safari にも対応」）。`scale` は開き始めからの比なので、タブレットの
  // 2本指と同じ式で受ける。iPad・iPhone の Safari は指の2本指でもこれを送るが、そちらは
  // pointer の出来事で受けているので、指が画面にあるあいだは無視する。
  type GestureEvent = Event & { scale: number };
  let gestureStart: { onFilm: boolean; filmZoom: number; focalLengthMm: number; mapDistanceM: number; scale: number; sightsZoom: number } | null = null;
  const onGestureStart = (event: Event) => {
    event.preventDefault();
    if (pointers.size >= 2) return;
    gestureStart = {
      onFilm: controls.film !== null,
      filmZoom: controls.filmLook.zoom,
      focalLengthMm: controls.orbit.focalLengthMm,
      mapDistanceM: controls.mapOrbit.distanceM,
      scale: 1,
      sightsZoom: controls.sightsNudge.zoom,
    };
  };
  const onGestureChange = (event: Event) => {
    event.preventDefault();
    const scale = (event as GestureEvent).scale;
    if (!gestureStart || pointers.size >= 2 || !(scale > 0) || gestureStart.onFilm !== (controls.film !== null)) return;
    if (controls.film) { zoomFilmLook(controls.filmLook, gestureStart.filmZoom * scale); return; }
    const mode = controls.cameraMode;
    if (mode === "map") controls.mapOrbit.distanceM = mapDistanceFromPinch(gestureStart.mapDistanceM, 1, scale);
    else if (mode === "follow") {
      if (!held()) controls.followZoom = followZoomFromPinch(controls.followZoom, gestureStart.scale, scale);
    }
    else if (mode === "sights") controls.sightsNudge.zoom = clampSightNudgeZoom(gestureStart.sightsZoom / scale);
    else if (mode !== "review") applyCameraFocalLength(cameraFocalLengthFromPinch(mode, gestureStart.focalLengthMm, 1, scale));
    gestureStart.scale = scale;
  };
  const onGestureEnd = (event: Event) => {
    event.preventDefault();
    gestureStart = null;
  };
  // 俯瞰：ダブルクリックで電車へ戻る。右ドラッグのためにメニューは出さない。
  const onDoubleClick = () => {
    if (controls.cameraMode !== "map") return;
    controls.mapOrbit.detached = false;
    onMapDetached(false);
  };
  const onContextMenu = (event: MouseEvent) => {
    if (controls.cameraMode === "map") event.preventDefault();
  };
  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", onPointerLift);
  canvas.addEventListener("pointercancel", onPointerUp);
  // 捕まえていた指を失った（離したあとにも来るが、そのときはもう持っていない）。
  canvas.addEventListener("lostpointercapture", onPointerUp);
  canvas.addEventListener("wheel", onWheel, { passive: false });
  canvas.addEventListener("gesturestart", onGestureStart);
  canvas.addEventListener("gesturechange", onGestureChange);
  canvas.addEventListener("gestureend", onGestureEnd);
  canvas.addEventListener("dblclick", onDoubleClick);
  canvas.addEventListener("contextmenu", onContextMenu);

  return () => {
    canvas.removeEventListener("pointerdown", onPointerDown);
    canvas.removeEventListener("pointermove", onPointerMove);
    canvas.removeEventListener("pointerup", onPointerLift);
    canvas.removeEventListener("pointercancel", onPointerUp);
    canvas.removeEventListener("lostpointercapture", onPointerUp);
    canvas.removeEventListener("wheel", onWheel);
    canvas.removeEventListener("gesturestart", onGestureStart);
    canvas.removeEventListener("gesturechange", onGestureChange);
    canvas.removeEventListener("gestureend", onGestureEnd);
    canvas.removeEventListener("dblclick", onDoubleClick);
    canvas.removeEventListener("contextmenu", onContextMenu);
  };
}
