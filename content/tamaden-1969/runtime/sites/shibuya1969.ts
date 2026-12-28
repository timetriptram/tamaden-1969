// 1969年版の渋谷：玉電ビル（軌道が中を通る）、終端の線路、専用軌道の北の縁と擁壁、
// 井の頭線の駅の前と信号所の位置の定数。ほかに例のない造形と、この区間の配線をここに置く。
import historicalScenario from "../../data/scenarios/tamaden-1969.json" with { type: "json" };
import { DEPOT_CUTTING_WEST, depotLipScale } from "../depotCutting.ts";
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { addMesh } from "../sceneShared";
import { trackCentreSpacing_m, elevationFor } from "../tamadenRoute";
import { SHIBUYA_TERMINAL } from "../terminalDatum";
import shibuyaTerminalTracks from "../../reference/annotations/REF-RTE-SHIBUYA-TERMINAL-TRACKS.json" with { type: "json" };
import { STATION_TRACK_FLOOR_DROP_M } from "../directFixationTrack.ts";
import { createTerminalFittings } from "../shibuyaTerminalFittings.ts";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { FLAT_BOTTOM_RAIL_HEIGHT_M, RAIL_HALF_GAUGE_M, RAIL_TOP_Y } from "../trackGeometry.ts";
import { worldPoint, vehicleTrackPoint, orientLocalZ, createRouteRibbonGeometry } from "../routeFrame";
import type { LatticePortalDetail } from "../contactLine";
import { createWorldTrack, platformCanopyEndM, createPlankPlatformEnd, createTrestleFrontage, createPrivateTrackSignalCabin } from "../linesideFittings";
import type { ContextRailAsset } from "../worldAssetTypes";
import { placeLocal, routeReferenceFor } from "../worldPlacement";

export function createTamadenTerminal(scene: THREE.Object3D, concrete: THREE.Material, glass: THREE.Material, metal: THREE.Material) {
  // 玉電ビル / 東急会館 (東急百貨店東横店西館) - the corridor's key landmark.
  //
  // This used to be a hardcoded 17 x 86 m box about 17 m tall that ignored the
  // asset data entirely. It is now built from what is actually known:
  //   - the 11-point outline the author traced on the z17 aerial (measured)
  //   - 11 storeys to a 43 m cornice, extended from the 1938 4-storey original
  //     by 坂倉準三 in 1954, clock tower reaching 60 m
  //     (REF-WRD-TAMADEN-BUILDING-FACTS)
  //   - the tram platform on the SECOND floor, which is why the running rails
  //     arrive at the top of a storey rather than at street level
  //
  // The curved street elevation is a true circular arc: fitting the traced
  // points gives r = 34.58 m with 0.11 m RMS residual, far inside the 0.97 m/px
  // the aerial can resolve. It is therefore tessellated smoothly instead of
  // being left as the six chords that were clicked.
  const asset = SHIBUYA_TERMINAL.assets.find((a) => a.id === "shibuya-tamaden-building") as unknown as {
    placement: { x: number; z: number; headingDeg: number };
    footprint: [number, number][];
    heightM: number;
    storeys: number;
    floorHeightM: number;
    clockTowerTopM: number;
    curvedFacade?: { centerLocal: [number, number]; radiusM: number; startAngleDeg: number; endAngleDeg: number };
  } | undefined;
  if (!asset) return;

  const group = new THREE.Group();
  group.name = "shibuya-tamaden-terminal-rec2";
  group.userData = {
    partClass: "historical-terminal",
    reconstructionLevel: "REC-2",
    sourceIds: [...SHIBUYA_TERMINAL.reconstruction.sourceIds],
  };
  scene.add(group);

  const trackY = elevationFor(0);
  // The platform is on the 2nd floor, so the street outside sits one storey
  // below the rails. Everything below is measured down from the track datum.
  const groundY = trackY - asset.floorHeightM;

  // ---- outline, with the clicked chords replaced by the fitted arc ----
  const arc = asset.curvedFacade;
  const arcStartIndex = asset.footprint.length - 6;
  const outline: [number, number][] = [];
  asset.footprint.forEach((point, index) => {
    if (arc && index === arcStartIndex) {
      const from = (arc.startAngleDeg * Math.PI) / 180;
      const to = (arc.endAngleDeg * Math.PI) / 180;
      const steps = 28;
      for (let i = 0; i <= steps; i += 1) {
        const t = from + ((to - from) * i) / steps;
        outline.push([arc.centerLocal[0] + Math.cos(t) * arc.radiusM, arc.centerLocal[1] + Math.sin(t) * arc.radiusM]);
      }
      return;
    }
    if (arc && index > arcStartIndex) return; // replaced by the arc above
    outline.push(point);
  });

  const wall = new THREE.MeshStandardMaterial({ color: 0xb8b2a4, roughness: 0.86 });
  // 線路が建物から出る所（route の距離程）を、軌道からの横の位置ごとに外形との交わりから取る。
  // 西の面は曲面で軌道に斜めなので、北と南で約3 m 違う。route は 58.3 m まで直線。
  const buildingFaceAt = (lateralM: number) => {
    const from = vehicleTrackPoint(0, lateralM);
    const to = vehicleTrackPoint(20, lateralM);
    const [ax, az] = toLocal(from.x, from.z);
    const [bx, bz] = toLocal(to.x, to.z);
    const [dx, dz] = [(bx - ax) / 20, (bz - az) / 20];
    return Math.max(...outline.flatMap(([px, pz], i) => {
      const [qx, qz] = outline[(i + 1) % outline.length];
      const [ex, ez] = [qx - px, qz - pz];
      const det = ex * dz - ez * dx;
      const u = ((ax - px) * dz - (az - pz) * dx) / det;
      return u >= 0 && u <= 1 ? [((ax - px) * ez - (az - pz) * ex) / det] : [];
    }));
  };
  const toShapePoint = ([lx, lz]: [number, number]) => new THREE.Vector2(lx, -lz);

  // World -> building-local, the inverse of placeLocal(). Needed to know where
  // the running line passes through the footprint, because the tram hall on the
  // 2nd floor is a VOID in the building: extruding the outline solid over the
  // full 43 m walled the platform in and the follow camera ended up inside a
  // block of concrete.
  const headingRad = (asset.placement.headingDeg * Math.PI) / 180;
  const hx = Math.sin(headingRad);
  const hz = -Math.cos(headingRad);
  const toLocal = (wx: number, wz: number): [number, number] => {
    const dx = wx - asset.placement.x;
    const dz = wz - asset.placement.z;
    return [dx * hz - dz * hx, dx * hx + dz * hz];
  };

  // The hall void: the running line through the building, widened to the
  // platform envelope declared in the terminal datum.
  //
  // Both figures come from SHIBUYA_TERMINAL.terminalEnvelope, which this code
  // previously ignored: the width was a hardcoded 19 m and the void was one
  // storey (3.91 m) tall. One storey of headroom is less than the car body
  // (3.635 m) plus its pantograph and contact wire, so the tram was buried in
  // the slab above at the start position. The datum already says the roof
  // underside is 6.98 m above the rails; use it.
  // The platform runs from route -23 m, BEHIND the published datum, and
  // worldPoint() clamps to [0, ROUTE_LENGTH]. Every sample behind the origin
  // therefore collapsed onto route 0: the hall void had no extent over the
  // platform at all, so the tram stood in solid concrete and there was no
  // opening above it. vehicleTrackPoint() already extrapolates along the
  // terminal tangent for exactly this reason — it was written because a 21 m
  // car legitimately straddles the datum — and the terminal needs the same.
  const terminalPoint = (d: number, lateral = 0) => vehicleTrackPoint(d, lateral);
  const hallHalfWidth = SHIBUYA_TERMINAL.terminalEnvelope.clearOpeningWidthM / 2;
  const hallClearHeight = SHIBUYA_TERMINAL.terminalEnvelope.roofUndersideHeightM;
  const hallLeft: THREE.Vector2[] = [];
  const hallRight: THREE.Vector2[] = [];
  // The void now runs east past the platform ends to the concourse behind the
  // gates, so the hall reads as the station it was, not as a tunnel.
  const hallFromM = Math.min(SHIBUYA_TERMINAL.terminalEnvelope.minimumRouteDistanceM - 6, SHIBUYA_TERMINAL.terminalEnvelope.concourseEastRouteDistanceM);
  for (let d = hallFromM; d <= SHIBUYA_TERMINAL.terminalEnvelope.maximumRouteDistanceM + 6; d += 4) {
    const centre = terminalPoint(d);
    const side = terminalPoint(d, hallHalfWidth);
    const other = terminalPoint(d, -hallHalfWidth);
    void centre;
    hallLeft.push(toShapePoint(toLocal(side.x, side.z)));
    hallRight.push(toShapePoint(toLocal(other.x, other.z)));
  }
  // hallRight is reused below, so build the reversed copy explicitly rather
  // than calling .reverse() on it - Array.prototype.reverse mutates in place,
  // and doing that here left the slab polygon double-reversed and
  // self-intersecting, which rendered as bow-tie shapes across the track.
  const hallRightReversed = hallRight.slice().reverse();

  // The tram passage is not a hole in the plan — it is a gap that divides it.
  //
  // Modelling it as a THREE.Shape hole was wrong twice over, and the two faults
  // produced exactly the two symptoms seen from the platform. Measured on the
  // real outline and the real void:
  //   - both were wound clockwise, and Shape requires a hole to run opposite to
  //     its outline. The hole's side walls therefore carried reversed normals,
  //     so from inside the hall they were culled and one could see straight out,
  //     while from outside only the solid outer wall showed.
  //   - 22 of the void's 48 vertices lie OUTSIDE the traced footprint, because
  //     the passage runs right through the building and out the other side. A
  //     hole that crosses its outline is not a valid hole at all; the
  //     triangulation closed the mouth, which is the white wall that appeared
  //     when looking back at the building.
  //
  // Clipping the outline into the two masses either side of the passage removes
  // both faults: no hole, no winding to get wrong, and the mouth is open at both
  // ends because nothing spans it. The route runs straight through the footprint
  // here (the first curve begins at route 58 m, well clear), so a straight strip
  // is an exact description of the passage over this extent.
  const clipToHalfPlane = (polygon: THREE.Vector2[], origin: THREE.Vector2, normal: THREE.Vector2) => {
    const out: THREE.Vector2[] = [];
    const distance = (p: THREE.Vector2) => (p.x - origin.x) * normal.x + (p.y - origin.y) * normal.y;
    for (let i = 0; i < polygon.length; i += 1) {
      const current = polygon[i];
      const previous = polygon[(i + polygon.length - 1) % polygon.length];
      const dCurrent = distance(current);
      const dPrevious = distance(previous);
      if (dPrevious >= 0 !== dCurrent >= 0) {
        const t = dPrevious / (dPrevious - dCurrent);
        out.push(new THREE.Vector2(
          previous.x + (current.x - previous.x) * t,
          previous.y + (current.y - previous.y) * t,
        ));
      }
      if (dCurrent >= 0) out.push(current);
    }
    return out;
  };

  const floorH = asset.floorHeightM;
  // The tram hall is a double-height space rather than one storey of the
  // department store above it, which is why the ceiling does not land on the
  // 3.91 m storey grid.
  const hallCeilingY = floorH + hallClearHeight;
  const zones: Array<{ name: string; from: number; to: number; holed: boolean }> = [
    { name: "podium", from: 0, to: floorH, holed: false },
    { name: "tram-hall", from: floorH, to: hallCeilingY, holed: true },
    { name: "upper", from: hallCeilingY, to: asset.heightM, holed: false },
  ];
  const outlineShapePoints = outline.map(toShapePoint);
  const hallAxisFrom = hallLeft[0];
  const hallAxisTo = hallLeft[hallLeft.length - 1];
  const axis = new THREE.Vector2(hallAxisTo.x - hallAxisFrom.x, hallAxisTo.y - hallAxisFrom.y).normalize();
  const across = new THREE.Vector2(-axis.y, axis.x);
  const centreOfHall = new THREE.Vector2(
    (hallLeft[0].x + hallRight[0].x) / 2,
    (hallLeft[0].y + hallRight[0].y) / 2,
  );
  const offsetTo = (halfWidth: number) => new THREE.Vector2(
    centreOfHall.x + across.x * halfWidth,
    centreOfHall.y + across.y * halfWidth,
  );

  // 2階の床（podium）は、ホームのあいだの線路の帯だけ、車止めから西で上面を道床の床
  // （routeBed.ts の station-track-floor、directFixationTrack.ts）の 1 cm 下まで下げる。
  // 一枚の塊のままだと上面がレール面の 0.025 m 下に来て、線路の床を覆っていた
  // （2026-12-01、真上からの光線で route 0〜20 m の4本のレールで測った）。ホールの床板は
  // 前に道床の下へ下げてあったが、この塊が同じ所をふさいでいた。帯の外（ホームの下と
  // その外）と、車止めから東のコンコースは、今までどおり 2階の床の高さ。
  const trackStripHalfM = Math.min(...SHIBUYA_TERMINAL.platforms.map((p) => Math.abs(p.centerLateralM) - p.widthM / 2));
  const trackStripDropM = STATION_TRACK_FLOOR_DROP_M + 0.01 - 0.025;
  const bufferStop = terminalPoint(SHIBUYA_TERMINAL.terminalEnvelope.bufferStopRouteDistanceM);
  const bufferStopPoint = toShapePoint(toLocal(bufferStop.x, bufferStop.z));
  const podiumPieces = (): Array<{ piece: THREE.Vector2[]; drop: number }> => {
    const strip = clipToHalfPlane(
      clipToHalfPlane(outlineShapePoints, offsetTo(-trackStripHalfM), across),
      offsetTo(trackStripHalfM), across.clone().negate(),
    );
    return [
      { piece: clipToHalfPlane(outlineShapePoints, offsetTo(trackStripHalfM), across), drop: 0 },
      { piece: clipToHalfPlane(outlineShapePoints, offsetTo(-trackStripHalfM), across.clone().negate()), drop: 0 },
      { piece: clipToHalfPlane(strip, bufferStopPoint, axis.clone().negate()), drop: 0 },
      { piece: clipToHalfPlane(strip, bufferStopPoint, axis), drop: trackStripDropM },
    ];
  };

  for (const zone of zones) {
    // The hall level is the two masses beside the passage; every other level
    // spans it, the upper one forming the ceiling over the track.
    const pieces = (zone.name === "podium"
      ? podiumPieces()
      : zone.holed
        ? [
          { piece: clipToHalfPlane(outlineShapePoints, offsetTo(hallHalfWidth), across), drop: 0 },
          { piece: clipToHalfPlane(outlineShapePoints, offsetTo(-hallHalfWidth), across.clone().negate()), drop: 0 },
        ]
        : [{ piece: outlineShapePoints, drop: 0 }]).filter(({ piece }) => piece.length >= 3);
    for (const [index, { piece, drop }] of pieces.entries()) {
    const shape = new THREE.Shape(piece);
    const solid = new THREE.ExtrudeGeometry(shape, { depth: zone.to - zone.from - drop, bevelEnabled: false });
    solid.rotateX(-Math.PI / 2);
    solid.translate(0, zone.from, 0);
    const mesh = addMesh(group, solid, wall, [0, 0, 0], [0, 0, 0], `tamaden-building-${zone.name}${pieces.length > 1 ? `-${index + 1}` : ""}`);
    // 俯瞰で上の階を切り取ることはしない（2026-10-04）。切り取ると玉電ビルが
    // 灰色の低い箱になり、回廊いちばんの目印が上から見えなかった。電車は視線の
    // 筒で透かし、それでも隠れる部分はシルエットで見せる（`buildAssets1969Layer`）。
    void mesh;
    }
  }

  // ---- 45-degree chamfer where the hall wall meets the ceiling ----
  // The author's 1969 platform photograph shows the opening the tram passes
  // through has a chamfered soffit rather than a square arris. It is also what
  // the clearance wants: the corner is cut back exactly where the pantograph
  // and contact wire run closest to the slab.
  {
    const chamferM = 0.9;
    const positions: number[] = [];
    const normals: number[] = [];
    const sampleAt = (d: number, halfWidth: number) => {
      const w = terminalPoint(d, halfWidth);
      return toLocal(w.x, w.z);
    };
    const step = 4;
    const from = hallFromM;
    for (const sign of [1, -1]) {
      // 天井は建物の中だけなので、隅の面も西の壁で終える（前は屋外の上屋の上まで延びていた）。
      const to = Math.min(buildingFaceAt(sign * hallHalfWidth), buildingFaceAt(sign * (hallHalfWidth - chamferM)));
      for (let d = from; d < to; d += step) {
        const next = Math.min(d + step, to);
        // Wall foot of the chamfer, then ceiling edge one chamfer in and up:
        // a true 45 degree face because the run and the rise are equal.
        const a0 = sampleAt(d, sign * hallHalfWidth);
        const a1 = sampleAt(next, sign * hallHalfWidth);
        const b0 = sampleAt(d, sign * (hallHalfWidth - chamferM));
        const b1 = sampleAt(next, sign * (hallHalfWidth - chamferM));
        const yLow = hallCeilingY - chamferM;
        const yHigh = hallCeilingY;
        const quad = sign > 0
          ? [[a0, yLow], [a1, yLow], [b1, yHigh], [a0, yLow], [b1, yHigh], [b0, yHigh]] as const
          : [[a0, yLow], [b0, yHigh], [b1, yHigh], [a0, yLow], [b1, yHigh], [a1, yLow]] as const;
        for (const [pt, y] of quad) {
          positions.push(pt[0], y, pt[1]);
          // 45 degrees, facing down and inward toward the track.
          normals.push(-sign * Math.SQRT1_2, -Math.SQRT1_2, 0);
        }
      }
    }
    const chamfer = new THREE.BufferGeometry();
    chamfer.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    chamfer.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
    chamfer.computeVertexNormals();
    const mesh = addMesh(group, chamfer, concrete, [0, 0, 0], [0, 0, 0], "tamaden-building-hall-ceiling-chamfer");
    mesh.material = new THREE.MeshStandardMaterial({ color: 0xa8a294, roughness: 0.92, side: THREE.DoubleSide });
  }

  // ---- floor bands, spaced by the real storey height ----
  // 曲面の壁に小窓の表（curvedFacade.windows）があれば、曲面には帯を巻かず、細い目地と小窓を付ける。
  type CurvedWall = { centerLocal: [number, number]; radiusM: number; windows?: { sizeM: number; rows: Array<{ centreM: number; anglesDeg: number[] }> }; joints?: { heightsM: number[]; widthM: number; colorHex: number } };
  const curved = asset.curvedFacade as unknown as CurvedWall;
  const onArc = (p: { x: number; y: number }) => Math.abs(Math.hypot(p.x - curved.centerLocal[0], p.y - curved.centerLocal[1]) - curved.radiusM) < 1.2;
  const wallStrips = (heightM: number, y: number, thicknessM: number, wantArc: boolean) => outline.flatMap(([ax, az], i) => {
    const [bx, bz] = outline[(i + 1) % outline.length];
    if ((onArc({ x: ax, y: az }) && onArc({ x: bx, y: bz })) !== wantArc) return [];
    return [new THREE.BoxGeometry(Math.hypot(bx - ax, bz - az), heightM, thicknessM).rotateY(Math.atan2(-(bz - az), bx - ax)).translate((ax + bx) / 2, y, (az + bz) / 2)];
  });
  const bandShape = new THREE.Shape(outline.map(toShapePoint));
  for (let floor = 2; floor < asset.storeys; floor += 1) {
    const bottomM = floor * asset.floorHeightM + 1.4;
    if (curved.windows) {
      addMesh(group, mergeGeometries(wallStrips(0.5, bottomM + 0.25, 0.4, false))!, glass, [0, 0, 0], [0, 0, 0], `tamaden-building-band-${floor}`);
      continue;
    }
    const band = new THREE.ExtrudeGeometry(bandShape, { depth: 0.5, bevelEnabled: false });
    band.rotateX(-Math.PI / 2);
    band.scale(1.006, 1, 1.006);
    addMesh(group, band, glass, [0, bottomM, 0], [0, 0, 0], `tamaden-building-band-${floor}`);
  }
  if (curved.joints) {
    const { heightsM, widthM, colorHex } = curved.joints;
    addMesh(group, mergeGeometries(heightsM.flatMap((y) => wallStrips(widthM, y, 0.06, true)))!, new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.95 }), [0, 0, 0], [0, 0, 0], "tamaden-building-curve-joints");
  }
  if (curved.windows) {
    const { sizeM, rows } = curved.windows;
    const [cx, cz] = curved.centerLocal;
    const panes = rows.flatMap(({ centreM, anglesDeg }) => anglesDeg.map((deg) => {
      const [ux, uz] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
      // 円弧の北の端から角までは直線なので、壁までの距離は外形との交わりから取る。
      const reachM = Math.max(...outline.map(([ax, az], i) => {
        const [bx, bz] = outline[(i + 1) % outline.length];
        const [ex, ez] = [bx - ax, bz - az];
        const det = ex * uz - ez * ux;
        const t = ((cx - ax) * uz - (cz - az) * ux) / det;
        return t >= 0 && t <= 1 ? ((cx - ax) * ez - (cz - az) * ex) / det : 0;
      }));
      return new THREE.BoxGeometry(0.1, sizeM, sizeM).rotateY(-Math.atan2(uz, ux)).translate(cx + ux * reachM, centreM, cz + uz * reachM);
    }));
    addMesh(group, mergeGeometries(panes)!, glass, [0, 0, 0], [0, 0, 0], "tamaden-building-curve-windows");
  }

  // ---- the higher block behind the curve, with the clock on its roof ----
  // 東急フォトミュージアム 品番02088001741・02088000564では、時計は曲面の上ではなく、奥（東）に一段高く立つ棟の
  // 屋上の西寄りに、四角い枠に丸い文字盤で載る。形と高さは資産の
  // rearUpperBlock（world座標の外形、街路からの高さ）。
  // 2026-11-08、1968年の空撮の立体復元で、その上にもう一段の塔屋（crownBlock）があり、時計は塔屋の
  // 屋上の西の端に載ると分かった。塔屋があれば時計は塔屋の上から立てる。
  type Block = { outline: [number, number][]; topM: number };
  const rear = (asset as unknown as { rearUpperBlock?: Block & { crownBlock?: Block; clock: { at: [number, number]; boardM: number; standM: number; topM: number } } }).rearUpperBlock;
  if (rear && rear.topM > asset.heightM) {
    const extrude = (block: Block, baseM: number, name: string) => {
      const shape = new THREE.Shape(block.outline.map(([wx, wz]) => toShapePoint(toLocal(wx, wz))));
      const body = new THREE.ExtrudeGeometry(shape, { depth: block.topM - baseM, bevelEnabled: false });
      body.rotateX(-Math.PI / 2);
      addMesh(group, body, wall, [0, baseM, 0], [0, 0, 0], name);
    };
    extrude(rear, asset.heightM, "tamaden-building-rear-block");
    const crown = rear.crownBlock && rear.crownBlock.topM > rear.topM ? rear.crownBlock : undefined;
    if (crown) extrude(crown, rear.topM, "tamaden-building-crown-block");
    const clockBaseM = crown ? crown.topM : rear.topM;
    const [cx, cz] = toLocal(rear.clock.at[0], rear.clock.at[1]);
    const board = rear.clock.boardM;
    const boardH = rear.clock.topM - clockBaseM;
    addMesh(group, new THREE.BoxGeometry(board, boardH, board), wall, [cx, clockBaseM + boardH / 2, cz], [0, 0, 0], "tamaden-building-clock-tower");
    // 灰色の板に、明るい丸い文字盤と、暗い時の印・針。板の下は暗い台。針は街の時刻（太陽と同じシナリオの representedTime、
    // 2026-12-27 作者「シムの時間にして」）。南の面には時計が無い。読みの元は、資産の rearUpperBlock.clock の note。
    const [clockHour, clockMinute] = historicalScenario.representedTime.localTime.split(":").map(Number);
    const dial = new THREE.MeshStandardMaterial({ color: 0xe8e4d8, roughness: 0.5 });
    const plate = new THREE.MeshStandardMaterial({ color: 0x77766f, roughness: 0.8 });
    const { standM } = rear.clock;
    const side = boardH - standM;
    const r = side * 0.42;
    const flat = (w: number, h: number, x: number, y: number, z: number, turn = 0) =>
      new THREE.BoxGeometry(w, h, 0.06).translate(0, y, 0).rotateZ(turn).translate(x, 0, z);
    const hand = (hours: number) => (-hours / 12) * Math.PI * 2;
    const layers: [THREE.Material, THREE.BufferGeometry[], string][] = [
      [plate, [flat(board - 0.5, side - 0.5, 0, 0, 0.03)], "tamaden-building-clock-plate"],
      [dial, [new THREE.CylinderGeometry(r, r, 0.06, 32).rotateX(Math.PI / 2).translate(0, 0, 0.09)], "tamaden-building-clock-dial"],
      [glass, [
        flat(board - 0.3, standM, 0, -(side + standM) / 2, 0.03),
        ...Array.from({ length: 12 }, (_, hour) => flat(r * 0.11, r * 0.2, 0, r * 0.82, 0.13, hand(hour))),
        flat(r * 0.12, r * 0.5, 0, r * 0.2, 0.13, hand(clockHour + clockMinute / 60)),
        flat(r * 0.09, r * 0.78, 0, r * 0.32, 0.16, hand(clockMinute / 5)),
      ], "tamaden-building-clock-hands"],
    ];
    // この組は建物の向きに回っているので、南（world の +z）を組の中の向きに直してから、いちばん近い面を抜く。
    const [sx, sz] = toLocal(rear.clock.at[0], rear.clock.at[1] + 1);
    const southness = (ry: number) => Math.sin(ry) * (sx - cx) + Math.cos(ry) * (sz - cz);
    const sides = [0, Math.PI, Math.PI / 2, -Math.PI / 2].sort((p, q) => southness(p) - southness(q)).slice(0, 3);
    for (const ry of sides) {
      for (const [material, parts, name] of layers) {
        const geometry = mergeGeometries(parts.map((part) => part.clone()))!.translate(0, 0, board / 2).rotateY(ry);
        addMesh(group, geometry, material, [cx, clockBaseM + standM + side / 2, cz], [0, 0, 0], name);
      }
    }
  }

  // ---- the 2nd-floor tram hall: platforms, columns and the track opening ----
  const platform = new THREE.MeshStandardMaterial({ color: 0xaaa494, roughness: 0.94 });
  const hall = new THREE.Group();
  hall.name = "tamaden-terminal-hall";
  group.add(hall);
  // Platform datum, from SHIBUYA_TERMINAL rather than hardcoded here.
  const envelope = SHIBUYA_TERMINAL.terminalEnvelope;
  const hallAnchorM = (envelope.minimumRouteDistanceM + envelope.maximumRouteDistanceM) / 2;
  for (const p of SHIBUYA_TERMINAL.platforms) {
    // Each platform runs from the head end to the end of the outdoor canopies
    //, placed by its own route range rather than centred on the envelope.
    const zFrom = p.fromRouteM - hallAnchorM;
    const zTo = platformCanopyEndM(p) - hallAnchorM;
    // 床は道床の下にあるので、ホームはそこから立ち上がる厚い台。
    addMesh(hall, new RoundedBoxGeometry(p.widthM, 0.62, zTo - zFrom, 5, 0.06), platform,
      [p.centerLateralM, envelope.platformTopHeightM - 0.31, (zFrom + zTo) / 2], [0, 0, 0], `tamaden-terminal-platform-${p.id}`);
    if (p.toRouteM > platformCanopyEndM(p)) createPlankPlatformEnd(hall, p, hallAnchorM, envelope.platformTopHeightM, floorH, (routeM) => terminalPoint(routeM).y - terminalPoint(0).y);
  }
  // 柱・上屋・頭端部・コンコース（shibuyaTerminalFittings.ts）。丸い管の柱を
  // 建物の外のホームまで並べていたのをやめた（写真に無い柱）。
  createTerminalFittings(hall, {
    zAt: (routeM) => routeM - hallAnchorM,
    buildingFaceM: envelope.buildingWestFaceRouteDistanceM,
    buildingFaceAt,
    bufferStopM: envelope.bufferStopRouteDistanceM,
    gateLineM: envelope.gateLineRouteDistanceM,
    concourseEndM: envelope.concourseEastRouteDistanceM,
    platformWestEndM: Math.max(...SHIBUYA_TERMINAL.platforms.map(platformCanopyEndM)),
    hallHalfWidthM: hallHalfWidth,
    ceilingM: hallClearHeight,
    floorAboveStreetM: floorH,
    platforms: SHIBUYA_TERMINAL.platforms,
    northBuildingLateralM: corridorSouthLateralM(),
    trackOffsetsM: [-trackCentreSpacing_m / 2, trackCentreSpacing_m / 2],
    railTopM: RAIL_TOP_Y,
    platformTopM: envelope.platformTopHeightM,
    heightAt: (routeM) => terminalPoint(routeM).y - terminalPoint(0).y,
  }, { concrete, metal });
  // 建物の入口の上に吊っていた緑の駅名板（「玉電 渋谷駅」）は外した（2026-10-28、
  // 作者指摘）。Sassy 0043・0044・0050の建物の際に、この形の板は写っていない。

  // Floor of the tram hall: a slab spanning the void the tracks run through.
  {
    const slabShape = new THREE.Shape([...hallLeft, ...hallRightReversed]);
    const slab = new THREE.ExtrudeGeometry(slabShape, { depth: 0.45, bevelEnabled: false });
    slab.rotateX(-Math.PI / 2);
    // 床の上面は道床の下（ホームのあいだの線路の床は station-track-floor）。以前は
    // レール面の高さで、線路の床を覆っていた。
    slab.translate(0, floorH - 0.8, 0);
    addMesh(group, slab, concrete, [0, 0, 0], [0, 0, 0], "tamaden-building-hall-floor");
  }

  group.position.set(asset.placement.x, groundY, asset.placement.z);
  group.rotation.y = Math.PI - (asset.placement.headingDeg * Math.PI) / 180;
  group.updateMatrixWorld(true);

  // The hall follows the ROUTE, but it is a child of the building, which is
  // rotated to its own traced heading. orientLocalZ() writes a world-space
  // orientation, so calling it on `hall` directly left the two rotations
  // multiplied together and threw the platforms up to 50 m off the track.
  // That error was invisible while the route tangent at the platform happened
  // to match the building heading; the 2026-08-20 re-trace moved the tangent
  // 9.6 degrees and made it obvious. Convert the world orientation into the
  // building's frame instead.
  const here = terminalPoint(hallAnchorM);
  const ahead = terminalPoint(hallAnchorM + 3);
  const worldOriented = new THREE.Object3D();
  orientLocalZ(worldOriented, ahead.clone().sub(here));
  hall.quaternion.copy(group.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(worldOriented.quaternion));
  hall.position.copy(group.worldToLocal(here.clone()));
  hall.position.y = asset.floorHeightM;
  return group;
}


/**
 * Shibuya terminal throat, from REF-RTE-SHIBUYA-TERMINAL-TRACKS.json.
 *
 * The crossover is here because the author pointed it out and it is visible in
 * the colour photograph they supplied; its existence is evidence. Its position
 * is not: no 1969 source in hand gives the turnout toe or the frog number, so
 * it is placed just clear of the platform end on layout grounds and recorded
 * as REC-3 in the annotation.
 */
export function createShibuyaTerminalTracks(parent: THREE.Object3D, railMaterial: THREE.Material) {
  const group = new THREE.Group();
  group.name = "shibuya-terminal-tracks";
  group.userData = {
    partClass: "terminal-track-graph",
    sourceIds: shibuyaTerminalTracks.sources.map((s: { id: string }) => s.id),
  };
  parent.add(group);
  for (const track of shibuyaTerminalTracks.tracks) {
    // The running rails on the platform roads come from the main route ribbon;
    // what this graph adds is the throat - a single crossover nearest the
    // building and a scissors beyond it (the two diagonals of the scissors are
    // separate entries that cross), plus the roads continuing inside 玉電ビル.
    if (track.role !== "crossover" && track.role !== "terminal-interior") continue;
    for (const railOffset of [-0.686, 0.686]) {
      createWorldTrack(
        group,
        track.samples.map((s: { distanceM: number; lateralM: number }) => ({ distanceM: s.distanceM, lateralM: s.lateralM + railOffset })),
        railMaterial,
        `${track.id}-rail-${railOffset > 0 ? "r" : "l"}`,
      );
    }
  }
  return group;
}

/**
 * 専用軌道の架線の支持の区間の境（2026-10-28、写真から読んだ宣言値）。
 * - 東急フォトミュージアム 品番02088001741（route 約90から駅を見る）には、ホームの端より手前に門形が無く、
 *   北の木柱と銀座線の桁の上の柱のあいだにスパン線が張られている。
 * - Sassy 0046（route 約190から駅を見る）の手前2基の門形は、カメラから約35 m・
 *   約57 m（電車の幅を物差しにした距離）。車庫の床（格子の手すり）の脇が門形。
 * - マイナビニュース（2018年7月8日）の写真（車庫の西端の先）では白い丸い柱が両側に立つ。
 */
export const PRIVATE_TRACK_SPAN_WIRE_FROM_M = 40;
/** 信号所の東の端（勾配標の位置、坂の起点。route JSON の authoredVerticalSpans と同じ）。 */
export const SIGNAL_CABIN_EAST_END_M = 76;
/**
 * 井の頭線の駅の南の縁（Sassy 0046・0047の右手）の範囲。東は井の頭線の駅ビルの西の面（route 約76 m）
 * に突き当たる。看板の割り付け（4.25 m おき）を変えないよう、その少し手前の壁の中から始める。
 * 西は井の頭線の上屋の西端（route 約137 m）まで。宣言値。
 */
const INOKASHIRA_FRONTAGE_FROM_M = 74.25;
const INOKASHIRA_FRONTAGE_TO_M = 137;
/** 井の頭線の駅のレール面（街路から、資産 shibuya-keio-inokashira-1969 の駅の床）。 */
const INOKASHIRA_STATION_RAIL_ABOVE_STREET_M = 4.16;

/**
 * 専用軌道の格子の門形の位置（route m、写真から読んだ値）。架線の支持はここに必ず立ち、
 * そのあいだは柱とスパン線（`createScene.ts` の `supportStyleAt`）。
 * - 85・104：Sassy 0046（route 67 m から西、レール面から1.7 m、縦の画角46°）で、手前と奥の
 *   門形の梁の下面（レール面から5.9 m）の写る高さから距離を出した（17.6 m・37 m）。
 *   以前は支持が30 mおきに自動で並び、79 m・109 m に立っていた。
 * - 216・238：楽天ブログ「気になる広場」の1969年2月の写真（道玄坂の側の高い所から東）で、梁が2線の上を渡り、
 *   北の柱に弧の方杖がある。梁の写る高さから route を読んだ（残差約7画素で ±3 m）。
 *   梁の北の端は柱の位置 −4.65 m の投影に合い、南の端は銀座線の高架の縁に重なる。
 *   以前はここが柱とスパン線だった。
 * 東急フォトミュージアム 品番02088001741（東向き）にこの2基の梁が写らないのは、撮影位置が 214 m より西（前後の幅
 * 168〜245 m の西の側）のときに限って合う。
 */
export const PRIVATE_TRACK_PORTALS_M: readonly number[] = [85, 104, 216, 238];
/** 門形の柱の横位置（route の中心から）。楽天ブログ「気になる広場」の1969年2月の写真の 216・238 m の北の柱と合う。 */
export const PRIVATE_TRACK_PORTAL_HALF_SPAN_M = 4.65;
/** 門形のあいだの単柱の横位置（route の中心から）。建設史 p.292 の断面図の破線の柱（`createScene.ts` の `poleOffsetAt`）。 */
export const PRIVATE_TRACK_SINGLE_POLE_OFFSET_M = 3.4;
/** `distanceM` が専用軌道の門形の位置か。 */
export function isPrivateTrackPortalAt(distanceM: number) {
  return PRIVATE_TRACK_PORTALS_M.some((d) => Math.abs(d - distanceM) < 0.01);
}
/**
 * 専用軌道の格子の門形の、柱の上と隅の形（Sassy 0046・0049、2026-11-02）。
 * - 両方の柱が梁の上へ突き出し、頭から内側へ腕を出して、腕の先から梁の上面へ縦材を
 *   下ろす（四角い枠。き電線を支える）。
 * - 北の柱（−lateral）だけ、梁の下面から柱へ弧の方杖が下りる。南の柱には無い。
 * 長さは梁の高さ0.55 m を物差しにSassy 0046 で読んだ宣言値（突き出し約1.5 m、腕約0.9 m、
 * 方杖は横約1.2 m・縦約1.8 m で、柱に沿って下りる）。駅の中の門形（Sassy 0044）には無い。
 */
export const PRIVATE_TRACK_PORTAL_DETAIL: LatticePortalDetail = {
  postAboveBeamM: 1.5,
  feederArmM: 0.9,
  kneeBraceSides: [-1],
  kneeBraceWidthM: 1.2,
  kneeBraceHeightM: 1.8,
};

/**
 * 専用軌道の北の縁：井の頭線の構内へ下がる擁壁と柵（2026-10-28）。
 *
 * 井の頭線は上屋の西端から28‰で上り、玉電は信号所から33〜44.7‰で上るので、
 * 西へ行くほど井の頭線が低い（坑口で約4 m）。写真（マイナビニュース（2018年7月8日）の写真）では玉電の線路の北に擁壁が立ち、その下が
 * 井の頭線の構内。東急フォトミュージアム 品番02088001741では左手（北）に柵の柱が並ぶ。擁壁の天端は道床の縁、
 * 下は駅前の街路面（井の頭線の床はそれより上で、そこから下は床の築堤に隠れる）。
 */
function createPrivateTrackNorthEdge(scene: THREE.Object3D, concrete: THREE.Material, metal: THREE.Material, fromM: number, toM: number, streetY: number) {
  const parts: THREE.BufferGeometry[] = [];
  const rails: THREE.BufferGeometry[] = [];
  // 北の面は井の頭線の上り線から1.47 m 以上離す（車両の幅2.744 m の半分＋隙間）。以前は中心5.55 m・
  // 厚さ0.45 m で、北の面が上り線の車両の幅に約5 cm 入っていた（2026-11-04、干渉の点検、
  // x −114〜−209）。南の面（5.275 m）は砕石の縁（5.3 m）とほぼ同じ。
  const lateral = -5.45;
  const thickness = 0.35;
  const step = 6;
  for (let d = fromM; d < toM; d += step) {
    const a = worldPoint(d, lateral);
    const b = worldPoint(Math.min(toM, d + step), lateral);
    const mid = a.clone().lerp(b, 0.5);
    const yaw = Math.atan2(b.x - a.x, b.z - a.z);
    const top = mid.y + RAIL_TOP_Y - 0.25;
    const height = Math.max(0.5, top - (streetY - 0.5));
    const length = a.distanceTo(b) + 0.05;
    parts.push(new THREE.BoxGeometry(thickness, height, length).rotateY(yaw).translate(mid.x, top - height / 2, mid.z));
  }
  const wall = new THREE.Mesh(mergeGeometries(parts)!, concrete);
  wall.name = "private-track-north-retaining-wall";
  wall.castShadow = true;
  wall.receiveShadow = true;
  scene.add(wall);
  // 擁壁の上の柵は外した。東急フォトミュージアム 品番02088001741の左手は柵の無い落ち込みで、マイナビニュース（2018年7月8日）の写真でも
  // 擁壁の上には架線柱が立つだけ。
  void rails;
  void metal;
}

/**
 * 専用軌道の小さな鉄橋（2026-11-04、作者承認 a）。3つの資料が route 約170〜181 m で合う。
 * - 東急フォトミュージアム 品番02088001741（東向き）：電車の手前で2線のあいだが暗く抜け、北の線の脇に低い欄干のような物が写る（作者指摘）。
 * - 楽天ブログ「気になる広場」の1969年2月の写真：route 約171〜181 m で2線のあいだが暗く抜ける（梁の高さの投影で ±3 m）。
 * - 1961–69年の航空写真（ort_old10）：route 171〜172 m に、横 −5〜+3 m で線路を横切る暗い筋。
 * 砂利が続く暗渠ではなく、単線の桁を2本並べた鉄橋（枕木を桁に載せた開床式、2線のあいだは空く）と
 * 読んだ。下を通っていた物（路地か水路か）は資料が無いので描かず、暗い床だけを置く。
 * 長さ・桁の高さ・橋台の厚さは写真の見えからの宣言値。砂利は routeBed.ts でここだけ抜く。
 */
export const PRIVATE_TRACK_BRIDGE = { fromM: 170, toM: 180 } as const;
const BRIDGE_GIRDER_DEPTH_M = 0.9;
const BRIDGE_GIRDER_WIDTH_M = 0.3;
const BRIDGE_ABUTMENT_THICKNESS_M = 1.0;
/** 橋台と暗い床の横の広がり（砂利の外の犬走りの外縁まで）。 */
const BRIDGE_HALF_WIDTH_M = 5.3;
/** 鉄橋の下の暗い床の、レール面からの深さ。模型の地形はこの区間でレール面から約4.5〜4.7 m 下。 */
const BRIDGE_VOID_DEPTH_M = 4.3;

function createPrivateTrackBridge(scene: THREE.Object3D, concrete: THREE.Material) {
  const { fromM, toM } = PRIVATE_TRACK_BRIDGE;
  const group = new THREE.Group();
  group.name = "private-track-bridge-1969";
  scene.add(group);
  const steel = new THREE.MeshStandardMaterial({ color: 0x2b2a27, roughness: 0.7, metalness: 0.35 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x1c1b19, roughness: 1 });
  // 桁の上面は枕木の下面（枕木の高さ0.145 m、routeBed.ts と同じ）。
  const girderTopY = RAIL_TOP_Y - FLAT_BOTTOM_RAIL_HEIGHT_M - 0.145;
  const box = (lateral: number, from: number, to: number, width: number, top: number, depth: number) => {
    const a = worldPoint(from, lateral);
    const b = worldPoint(to, lateral);
    const mid = a.clone().lerp(b, 0.5);
    const length = a.distanceTo(b);
    const geometry = new THREE.BoxGeometry(width, depth, length);
    const holder = new THREE.Object3D();
    holder.position.set(mid.x, mid.y + top - depth / 2, mid.z);
    holder.lookAt(b.x, b.y + top - depth / 2, b.z);
    holder.updateMatrix();
    return geometry.applyMatrix4(holder.matrix);
  };
  // 線路ごとに2本の主桁（レールの真下）。桁の端は橋台に載る。
  const girders: THREE.BufferGeometry[] = [];
  for (const track of [-trackCentreSpacing_m / 2, trackCentreSpacing_m / 2]) {
    for (const rail of [-RAIL_HALF_GAUGE_M, RAIL_HALF_GAUGE_M]) {
      girders.push(box(track + rail, fromM - BRIDGE_ABUTMENT_THICKNESS_M / 2, toM + BRIDGE_ABUTMENT_THICKNESS_M / 2, BRIDGE_GIRDER_WIDTH_M, girderTopY, BRIDGE_GIRDER_DEPTH_M));
    }
  }
  const girderMesh = new THREE.Mesh(mergeGeometries(girders)!, steel);
  girderMesh.name = "private-track-bridge-girders";
  girderMesh.castShadow = true;
  girderMesh.receiveShadow = true;
  group.add(girderMesh);
  // 両端の橋台：道床の下から暗い床まで、横は犬走りの外縁まで。
  const abutments: THREE.BufferGeometry[] = [];
  for (const [a, b] of [[fromM - BRIDGE_ABUTMENT_THICKNESS_M, fromM], [toM, toM + BRIDGE_ABUTMENT_THICKNESS_M]] as const) {
    const height = BRIDGE_VOID_DEPTH_M + 0.4;
    const mid = (a + b) / 2;
    const p = worldPoint(mid);
    const ahead = worldPoint(mid + 1);
    const holder = new THREE.Object3D();
    holder.position.set(p.x, p.y + girderTopY - BRIDGE_GIRDER_DEPTH_M - height / 2, p.z);
    holder.lookAt(ahead.x, holder.position.y, ahead.z);
    holder.updateMatrix();
    abutments.push(new THREE.BoxGeometry(2 * BRIDGE_HALF_WIDTH_M, height, b - a).applyMatrix4(holder.matrix));
  }
  const abutmentMesh = new THREE.Mesh(mergeGeometries(abutments)!, concrete);
  abutmentMesh.name = "private-track-bridge-abutments";
  abutmentMesh.receiveShadow = true;
  group.add(abutmentMesh);
  // 下の暗い床（何が通っていたかは描かない）。
  const floor = new THREE.Mesh(createRouteRibbonGeometry(-BRIDGE_HALF_WIDTH_M, BRIDGE_HALF_WIDTH_M, RAIL_TOP_Y - BRIDGE_VOID_DEPTH_M, 8, fromM, toM), dark);
  floor.name = "private-track-bridge-void";
  floor.receiveShadow = true;
  group.add(floor);
}

// 銀座線の車庫の西の部分（2026-11-09、作者：車庫の西の部分は玉電より低い掘割だった）。
// 車庫の2線は街路から11.99 m の水平（留め置く線路なので勾配を付けない）で、玉電は西へ上るので、
// route 約280 m から西では玉電の方が高い。玉電の道床を線路の南 5.6 m までの台にし、その南の面を
// 車庫の掘割に向く擁壁にする。台の南の地形は、corridorFabricLayer.ts が車庫の床の下まで下げる。
// 範囲の西の端は、車庫の線路の端（route 365 m）の先。
export const GINZA_DEPOT_CUTTING = { fromM: 280, toM: 368, northLatM: -6.2, wallLatM: 5.6 } as const;

/** 銀座線の車庫のレール面の高さ（作品の座標の y）。 */
export function ginzaDepotFloorY() {
  return shibuyaStationStreetY() + 11.99;
}

function createGinzaDepotCutting(scene: THREE.Object3D, wall: THREE.Material) {
  const { fromM, toM, northLatM, wallLatM } = GINZA_DEPOT_CUTTING;
  const steps = Math.round((toM - fromM) / 2);
  // 台の上面：玉電の道床の高さ（レール面から0.45 m 下、地形の切り下げと同じ）に少し載せる。
  // 南の縁は、検車庫の西の口の手前から掘割の縁（depotCutting.ts、線路の中心から3.6 m）へ狭まり、そのまま交差点の手前まで続く。
  const westToM = DEPOT_CUTTING_WEST.toM;
  const southBed = createRouteRibbonGeometry(0, wallLatM, -0.43, 66, fromM, westToM, (t) => depotLipScale(fromM + t * (westToM - fromM), wallLatM));
  const bed = new THREE.Mesh(mergeGeometries([createRouteRibbonGeometry(northLatM, 0, -0.43, steps, fromM, toM), southBed])!, new THREE.MeshStandardMaterial({ color: 0x6d675d, roughness: 1, side: THREE.DoubleSide }));
  bed.name = "ginza-depot-cutting-tamaden-bed";
  bed.receiveShadow = true;
  bed.userData = { partClass: "world" };
  scene.add(bed);
  // 南の面（擁壁）：台の上面から、車庫の床の下（地形の切り下げ）まで。
  const floor = ginzaDepotFloorY() - 0.6;
  const positions: number[] = [];
  // 狭まりきった先（route 346 m から西）の壁は、地面を抜く層（corridorFabricLayer.ts）が立てる。
  const wallSteps = Math.round((DEPOT_CUTTING_WEST.fromM - fromM) / 2);
  for (let k = 0; k < wallSteps; k += 1) {
    const d0 = fromM + ((DEPOT_CUTTING_WEST.fromM - fromM) * k) / wallSteps;
    const d1 = fromM + ((DEPOT_CUTTING_WEST.fromM - fromM) * (k + 1)) / wallSteps;
    const a = worldPoint(d0, wallLatM * depotLipScale(d0, wallLatM));
    const b = worldPoint(d1, wallLatM * depotLipScale(d1, wallLatM));
    const ta = a.y - 0.43;
    const tb = b.y - 0.43;
    positions.push(a.x, ta, a.z, a.x, floor, a.z, b.x, floor, b.z, a.x, ta, a.z, b.x, floor, b.z, b.x, tb, b.z);
  }
  const face = new THREE.BufferGeometry();
  face.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  face.computeVertexNormals();
  const wallMaterial = (wall as THREE.MeshStandardMaterial).clone();
  wallMaterial.side = THREE.DoubleSide;
  const wallMesh = new THREE.Mesh(face, wallMaterial);
  wallMesh.name = "ginza-depot-cutting-retaining-wall";
  wallMesh.castShadow = true;
  wallMesh.receiveShadow = true;
  wallMesh.userData = { partClass: "world" };
  scene.add(wallMesh);
}

/** 連絡通路の南の面のうち、軌道にいちばん近い所の横の位置（負の値）。北のホームの上屋と架線の門の柱はここより線路側に置く。 */
export function corridorSouthLateralM() {
  const corridor = SHIBUYA_TERMINAL.assets.find((asset) => asset.id === "shibuya-north-glazed-corridor") as unknown as { placement: Parameters<typeof placeLocal>[0]; footprint: Array<[number, number]> };
  return Math.max(...corridor.footprint.map(([x, z]) => placeLocal(corridor.placement, x, z)).map((p) => routeReferenceFor(p.x, p.z).lateralM));
}

// 駅前の街路面の高さ（軌道の起点から玉電ビルの1階分下）。landmark、周辺の鉄道、専用軌道の縁が同じ値を使う。
export function shibuyaStationStreetY() {
  const tamadenAsset = SHIBUYA_TERMINAL.assets.find((asset) => asset.id === "shibuya-tamaden-building") as unknown as { floorHeightM: number } | undefined;
  return elevationFor(0) - (tamadenAsset?.floorHeightM ?? 0);
}

// 専用軌道の区間の配線：擁壁と柵、北の縁、南の信号所、井の頭線の駅の南の縁、線路脇の小屋。
export function buildShibuyaPrivateTrack1969(historicalRoot: THREE.Object3D, concreteMat: THREE.Material, northWallMat: THREE.Material, urbanMetalMat: THREE.Material) {
  // 専用軌道の両脇に壁は立てない。車庫と井の頭線に挟まれる区間は、砕石が車庫の床の壁や井の頭線側の柵まで
  // 続く（東急フォトミュージアム 品番02088001741・Sassy 0046・マイナビニュース（2018年7月8日）の写真）。その先の井の頭線の坑口から道玄坂の10階の南まで
  // （route 275〜339 m）にあった両脇の壁と手すりも、2026-11-09 に外した。1968年1月の空撮（k112 のコマ225）
  // では線路の脇は車の並ぶ駐車場で、塀は写らない（空撮の赤ペンで作者が「塀外す」）。道玄坂上の出口の
  // 手前の擁壁（dogenzaka1969.ts）は東急フォトミュージアム 品番02088001900 が根拠なので残す。
  createPrivateTrackBridge(historicalRoot, concreteMat);
  createGinzaDepotCutting(historicalRoot, northWallMat);
  const keio = SHIBUYA_TERMINAL.assets.find((asset) => asset.id === "shibuya-keio-inokashira-1969");
  // 井の頭線の駅の南の縁（板張りのホームの先から上屋の西端まで）の先から、
  // 井の頭線の坑口の先まで。
  const platformWestEndM = INOKASHIRA_FRONTAGE_TO_M;
  const portal = keio && "westPortal" in keio ? (keio as { westPortal?: { at: [number, number] } }).westPortal : undefined;
  const toM = portal ? routeReferenceFor(portal.at[0], portal.at[1]).distanceM + 8 : 250;
  const stationStreetY = shibuyaStationStreetY();
  createPrivateTrackNorthEdge(historicalRoot, northWallMat, urbanMetalMat, platformWestEndM, toM, stationStreetY);
  // 南の信号所・出発信号機・勾配標（Sassy 0045〜0050）。坂はここから上る
  // （route JSON の authoredVerticalSpans）。
  createPrivateTrackSignalCabin(historicalRoot, SIGNAL_CABIN_EAST_END_M, stationStreetY);
  // 井の頭線の駅の南の縁：木の柱で持ち上げた床、透かしブロックの手すり、看板、街灯
  // （Sassy 0046・0047の右手）。床は井の頭線のホームより上の通路にする（作者承認
  // 2026-11-02、案b）。Sassy 0046・0049 で、手すりの下の床の骨組みは玉電のレール面から3.0〜3.5 m
  // （route 80 m で約3.0、90 m で約3.2）、東の端は北のガラスの棟の床とほぼ同じ高さ。そこで
  // レール面＋3.2 m で坂に沿わせる。井の頭線の駅の高さは変えない。
  const keioPlatformTopY = stationStreetY + INOKASHIRA_STATION_RAIL_ABOVE_STREET_M + 1.1;
  const walkwayTopY = (routeM: number) => Math.max(keioPlatformTopY, worldPoint(routeM).y + RAIL_TOP_Y + 3.2);
  // 床の幅：玉電の砕石の縁のすぐ外（5.6 m）から、井の頭線の南の片面ホームの南の縁まで。
  // ホームは上り線（1番線）の南。外の縁の、上り線の中心からの距離は資産の上り線に沿うホーム（station-west-platforms-up の
  // 南の相対式）から読む（2026-11-04 に幅を2.5 m から4.6 m にしたので、決め打ちの4.05 m をやめた）。
  const keioAsset = keio && "tracks" in keio ? (keio as unknown as ContextRailAsset) : undefined;
  const keioUp = keioAsset?.tracks.find((track) => track.id === "up");
  const southPlatform = keioAsset?.sheds?.find((shed) => shed.alongTrack === "up")?.platforms?.find((platform) => platform.lateralM < 0);
  const southPlatformOuterM = southPlatform ? -(southPlatform.lateralM - southPlatform.widthM / 2) : 4.05;
  const upLateral = (keioUp?.points ?? []).map(([x, z]) => routeReferenceFor(x, z)).sort((a, b) => a.distanceM - b.distanceM);
  const keioPlatformGap = (routeM: number) => {
    if (upLateral.length < 2) return 4.2;
    const i = Math.max(0, Math.min(upLateral.length - 2, upLateral.findIndex((r) => r.distanceM >= routeM) - 1));
    const a = upLateral[i];
    const b = upLateral[i + 1];
    const t = Math.max(0, Math.min(1, (routeM - a.distanceM) / Math.max(1e-6, b.distanceM - a.distanceM)));
    const platformSouthEdge = Math.abs(a.lateralM + (b.lateralM - a.lateralM) * t) - southPlatformOuterM;
    return Math.min(4.2, Math.max(0, platformSouthEdge - 5.6));
  };
  createTrestleFrontage(historicalRoot, "inokashira-station-frontage-1969", -1, walkwayTopY, INOKASHIRA_FRONTAGE_FROM_M, INOKASHIRA_FRONTAGE_TO_M, stationStreetY, keioPlatformGap);
  // 北の板張りのホームの西の端の先、線路の脇の木の小屋（Sassy 0049の右手前：黒っぽい板張りの
  // 箱、片流れの屋根、高さ約2 m）。位置と寸法は写真の見えからの宣言値。
  {
    const hutM = 84.5;
    const p = worldPoint(hutM, -4.6);
    const ahead = worldPoint(hutM + 1, -4.6);
    const hut = new THREE.Group();
    hut.name = "private-track-lineside-hut-1969";
    hut.position.set(p.x, worldPoint(hutM).y + RAIL_TOP_Y - 0.2, p.z);
    hut.rotation.y = Math.atan2(ahead.x - p.x, ahead.z - p.z);
    historicalRoot.add(hut);
    const board = new THREE.MeshStandardMaterial({ color: 0x3b342d, roughness: 0.92 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.3, 1.95, 1.6).translate(0, 0.975, 0), board);
    body.castShadow = true;
    hut.add(body);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.06, 1.9).rotateZ(0.12).translate(0, 2.05, 0), board);
    roof.castShadow = true;
    hut.add(roof);
  }
}
