import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

import { STATION_TRACK_FLOOR_DROP_M, createRailFasteningMaterial, railFasteningDistances, railFasteningGeometry } from "./directFixationTrack.ts";
import { createTerminalInterior, lampFixture, slab, tint, type TerminalInteriorDatum } from "./shibuyaTerminalInterior.ts";
import { receiveShadowOnly } from "./shadowReceiverOnly.ts";
import { RAIL_HALF_GAUGE_M } from "./trackGeometry.ts";

/**
 * 玉電渋谷駅のホームまわり（2026-10-28）。
 *
 * 資料と、そこから読んだこと：
 * - okalab「玉電ビル」（2017、参考文献に東急社史・坂倉準三『東急会館の設計に
 *   ついて』ほか）：頭端式ホーム2面2線。頭端部に車止めと改札口、改札脇に
 *   案内・出札窓口。改札を出て右斜め前方が山手線（玉川改札）、左斜め前方の
 *   階段を3階へ上がると銀座線、左後方が井の頭線への連絡橋。
 * - Sassy 0043・0044・0050（sassy、1969-02）：建物を出たホームの上屋は2面で形が
 *   違う。北は柱1列の上で谷になる V 字の屋根（蝶形）を Y 字の弧の方杖で受け、
 *   南は2本1組の柱に線路側が高い片流れ。北のホームの背は建物の際が広告板の
 *   壁、その先は木の柵で、その下に小屋や物干しが見える（高架）。
 *   線路は平らな床にじかに留めてあり、砕石も枕木も見えない（directFixationTrack.ts）。
 * - Sassy 0102（1969-05）：建物の中のホームの車止め側に「入口」の札。
 * - 建物の中（門形の骨組み・灯・改札・床）は shibuyaTerminalInterior.ts。
 *
 * 寸法は図面が無く、写真の見えからの宣言値（REC-3）。原点はホールの局所座標
 * （+z が route の向き、x が横、y はレール面＝2階の床）。
 */

/** 上屋の柱と骨の寸法。`data/world/shibuya-terminal-rec2.json` の `terminalEnvelope.canopy`。高さはホームの上面から。 */
export interface TerminalCanopyDatum {
  north: {
    postInsetM: number; postRouteM: readonly number[]; shaftWidthM: number; flangeWidthM: number; plateM: number;
    casing: { heightM: number; widthM: number; depthM: number };
    springM: number; radiusM: number; headTopM: number; trackArm: CanopyArm; backArm: CanopyArm;
    /** 口に近い柱（`toRouteM` まで）の、線路の側の長い腕。屋根の先は、次の柱までの間で元の幅へ戻る。 */
    mouthTrackArm: CanopyArm & { toRouteM: number };
    roofAboveArmM: number; backRoofDeg: number; lampAxisM: number; speaker: { heightM: number; depthM: number; northM: number; trackM: number };
  };
  south: {
    mouthPost: { routeM: number; insetM: number }; postInsetM: number; firstRouteM: number; pitchM: number;
    member: { widthM: number; depthM: number; gapM: number; plateM: number; battenPitchM: number; battenM: number };
    knee: { bendM: number; riseM: number; runM: number; tailM: number };
    roof: { frontInsetM: number; frontM: number; backM: number }; beamM: number; purlinM: number; lampRailM: number; lampAxisM: number; backPostInsetM: number;
  };
}
interface CanopyArm { reachM: number; topDeg: number; undersideDeg: number }

export interface TerminalFittingsLayout {
  /** route の距離程 → ホール局所 z。 */
  zAt: (routeM: number) => number;
  /** 建物の西面（これより西は屋外）。軌道の中心での値と、横の位置ごとの値。 */
  buildingFaceM: number;
  buildingFaceAt: (lateralM: number) => number;
  /** 車止め、コンコース東端の壁。 */
  bufferStopM: number;
  concourseEndM: number;
  /** 屋外のホームの西端。 */
  platformWestEndM: number;
  /** ホール（建物の中の空き）の半幅と天井の高さ。 */
  hallHalfWidthM: number;
  ceilingM: number;
  /** 2階の床から外の道までの高さ（高架の側壁）。 */
  floorAboveStreetM: number;
  platforms: ReadonlyArray<{ id: string; centerLateralM: number; widthM: number; fromRouteM: number; endRouteM: number }>;
  /** 建物の中（門形・灯・改札・床）の寸法。 */
  interior: TerminalInteriorDatum;
  canopy: TerminalCanopyDatum;
  /** 北のホームの背に建つ棟（井の頭線の駅ビルと連絡通路）の南の面のうち、軌道にいちばん近い所の横の位置（負の値）。 */
  northBuildingLateralM: number;
  trackOffsetsM: readonly number[];
  /** 線形の高さからレール面まで、ホームの上面まで。 */
  railTopM: number;
  platformTopM: number;
  /** route の距離程での線形の高さ（ホールの原点から）。建物の外は線形が上る。 */
  heightAt: (routeM: number) => number;
}

export interface TerminalFittingsMaterials {
  concrete: THREE.Material;
  metal: THREE.Material;
}

/**
 * 波板の溝（線路方向に並ぶ明暗の筋）。屋根板の UV は x が横、z（v）が線路
 * 方向なので、筋は v 方向に繰り返す。
 */
function corrugationTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 4;
  canvas.height = 64;
  const ctx = canvas.getContext("2d")!;
  for (let y = 0; y < 64; y += 1) {
    const t = 0.5 + 0.5 * Math.sin((y / 64) * Math.PI * 2 * 8);
    const v = Math.round(150 + 70 * t);
    ctx.fillStyle = `rgb(${v},${v},${v})`;
    ctx.fillRect(0, y, 4, 1);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  // 8本の溝で1枚、1 mあたり約13本（波板の山の間隔 76 mm）。
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

const box = (w: number, h: number, d: number, x: number, y: number, z: number) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);

export function createTerminalFittings(parent: THREE.Object3D, layout: TerminalFittingsLayout, materials: TerminalFittingsMaterials) {
  const group = new THREE.Group();
  group.name = "tamaden-terminal-fittings";
  group.userData = { partClass: "historical-terminal", reconstructionLevel: "REC-3" };
  parent.add(group);
  const add = (parts: THREE.BufferGeometry[], material: THREE.Material, name: string) => {
    if (!parts.length) return null;
    const geometry = mergeGeometries(parts)!;
    parts.forEach((part) => part.dispose());
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };

  const timber = new THREE.MeshStandardMaterial({ color: 0x5b4634, roughness: 0.75 });
  const plaster = new THREE.MeshStandardMaterial({ color: 0xcfc8b8, roughness: 0.9 });
  const lampMat = new THREE.MeshStandardMaterial({ color: 0xf4f1e6, emissive: 0xf2eedd, emissiveIntensity: 0.9, roughness: 0.4 });
  const stripe = new THREE.MeshStandardMaterial({ color: 0xd9c84a, roughness: 0.7 });
  // 上屋の骨は明るい塗装（Sassy 0043・0044で柱と方杖は白っぽく写る）。
  const paintPale = new THREE.MeshStandardMaterial({ color: 0xb9b6ac, roughness: 0.65, metalness: 0.2 });
  const timberPale = new THREE.MeshStandardMaterial({ color: 0xa79c88, roughness: 0.85 });
  const corrugated = new THREE.MeshStandardMaterial({ color: 0x8a877f, roughness: 0.8, metalness: 0.25, side: THREE.DoubleSide, map: corrugationTexture() });

  const z = layout.zAt;

  const railTop = layout.railTopM;
  const trackFloor = railTop - STATION_TRACK_FLOOR_DROP_M;

  // ---- 駅の中の軌道：砕石も枕木も無く、平らな床にレールをじかに留める
  // （根拠は directFixationTrack.ts。建物の外のホームのあいだも同じ）。
  {
    const bed = new THREE.MeshStandardMaterial({ color: 0x67655f, roughness: 0.97 });
    // 建物の中（route 0まで）。route 0から先は専用軌道の側が同じ床を敷く
    // （線形が上り始めるので、ホールの水平な座標では床が砕石に沈む）。
    const fromM = layout.bufferStopM - 1;
    const toM = 0;
    const y = layout.heightAt;
    const inner = Math.min(...layout.platforms.map((p) => Math.abs(p.centerLateralM) - p.widthM / 2));
    add([box(inner * 2, 0.4, Math.abs(z(toM) - z(fromM)), 0, trackFloor - 0.2, (z(fromM) + z(toM)) / 2)], bed, "tamaden-terminal-track-floor");
    const fastenings: THREE.BufferGeometry[] = [];
    for (const m of railFasteningDistances(layout.bufferStopM, layout.bufferStopM, toM)) {
      for (const track of layout.trackOffsetsM) {
        for (const rail of [-RAIL_HALF_GAUGE_M, RAIL_HALF_GAUGE_M]) fastenings.push(railFasteningGeometry().translate(track + rail, railTop, z(m)));
      }
    }
    const fasteningMesh = add(fastenings, createRailFasteningMaterial(), "tamaden-terminal-rail-fastenings");
    if (fasteningMesh) receiveShadowOnly(fasteningMesh);

    // ホームの西端で両線をまたぐ板の渡り（Sassy 0043・0044の手前）。レールの
    // フランジ溝をあけて、板の上面はレール面とそろえる。
    const planks: THREE.BufferGeometry[] = [];
    const rails = layout.trackOffsetsM.flatMap((t) => [t - 0.686, t + 0.686]).sort((a, b) => a - b);
    const cuts = [-inner, ...rails.flatMap((r) => [r - 0.045, r + 0.045]), inner];
    for (const along of [layout.platformWestEndM - 2.2, layout.platformWestEndM - 1.7]) {
      for (let i = 0; i < cuts.length; i += 2) {
        const [a, b] = [cuts[i], cuts[i + 1]];
        planks.push(box(b - a, 0.07, 0.46, (a + b) / 2, y(along) + railTop - 0.035, z(along)));
      }
    }
    add(planks, timber, "tamaden-terminal-plank-crossing");

    // 停止位置の目標：短い脚の白い札（Sassy 0043・0050で線路の中に並ぶ）。
    const posts: THREE.BufferGeometry[] = [];
    const boards: THREE.BufferGeometry[] = [];
    for (const [k, track] of layout.trackOffsetsM.entries()) {
      for (const m of [-14, -7, 0, 7]) {
        const along = m + k * 2.5;
        // 車止めから先は床なので、線路の上だけに立てる。
        if (along < layout.bufferStopM + 1) continue;
        posts.push(box(0.05, 0.55, 0.05, track + 0.25, y(along) + railTop - 0.1 + 0.275, z(along)));
        posts.push(box(0.4, 0.06, 0.25, track + 0.25, y(along) + trackFloor + 0.03, z(along)));
        boards.push(box(0.32, 0.42, 0.03, track + 0.25, y(along) + railTop + 0.62, z(along)));
      }
    }
    add(posts, timber, "tamaden-terminal-stop-marker-posts");
    add(boards, plaster, "tamaden-terminal-stop-markers");
  }

  // ---- 建物の外のホームの上屋。2面で形が違う（寸法と根拠は、データの canopy）。
  //  北のホーム：鋲を打った鋼の柱が1列。頭は1枚の板で、Y の字に広がり、縁に沿って弧が回る。屋根は柱の上で谷になる。
  //  南のホーム：形鋼2本を合わせた柱、線路側が高い片流れ。
  {
    const frames: THREE.BufferGeometry[] = [];
    const roofs: THREE.BufferGeometry[] = [];
    const fascias: THREE.BufferGeometry[] = [];
    // 光る管は建物の中だけ。上屋の灯は、1969年の昼の写真で点いていないので、管も笠と同じ塗りの束に入れる。
    const lamps = createTerminalInterior(group, {
      zAt: z, hallHalfWidthM: layout.hallHalfWidthM, railTopM: railTop, platformTopM: layout.platformTopM, hallCeilingM: layout.ceilingM,
      bufferStopM: layout.bufferStopM, concourseEndM: layout.concourseEndM, trackOffsetsM: layout.trackOffsetsM, platforms: layout.platforms, datum: layout.interior,
    });
    const deck = layout.platformTopM;
    const to = layout.platformWestEndM - 1;
    const { canopy } = layout;
    const CASING = 0xd3d0c4;
    const NORTH_STEEL = 0x9d9a90;
    const SOUTH_STEEL = 0x55534e;
    const LAMP_WHITE = 0xe6e4da;
    const paint = (geometry: THREE.BufferGeometry, hex: number) => { frames.push(tint(geometry, hex)); };
    /** 上屋の灯。`y` は管の芯。 */
    const canopyLamp = (x: number, y: number, zz: number) => {
      const { housing, tubes } = lampFixture(layout.interior.lampFixture, x, y, zz);
      for (const part of [...housing, ...tubes]) paint(part, LAMP_WHITE);
    };
    const rad = (deg: number) => (deg * Math.PI) / 180;
    type Point = readonly [number, number];
    /** 形鋼の縁の板（フランジ）：道筋に沿う、厚さ `thick` の帯。`side` は厚みを付ける向き。 */
    const flange = (path: readonly Point[], thick: number, width: number, zz: number, side: 1 | -1) => {
      const back = path.map(([x, y], i): Point => {
        const [ax, ay] = path[Math.max(0, i - 1)];
        const [bx, by] = path[Math.min(path.length - 1, i + 1)];
        const l = Math.hypot(bx - ax, by - ay);
        return [x - (side * thick * (by - ay)) / l, y + (side * thick * (bx - ax)) / l];
      });
      return slab([...path, ...back.reverse()], width, zz);
    };
    /**
     * 弧の頭を持つ鋼の柱。軸は `x`。`arms` は、腕を出す側（+1 が南、−1 が北）と、腕の上の線の勾配・下の線の勾配・長さ。
     * 柱の縁から弧（四分円の手前まで）で腕の下の線に接し、間は1枚の板でふさぐ。
     */
    const archedPost = (x: number, zz: number, headTop: number, arms: ReadonlyArray<{ dir: 1 | -1; arm: CanopyArm }>) => {
      const { shaftWidthM, flangeWidthM, plateM, casing, springM, radiusM } = canopy.north;
      const h = shaftWidthM / 2;
      paint(box(casing.widthM, casing.heightM, casing.depthM, x, deck + casing.heightM / 2, zz), CASING);
      const edges = ([1, -1] as const).map((dir) => {
        const arm = arms.find((a) => a.dir === dir)?.arm;
        if (!arm) return { under: [[x + dir * h, deck + casing.heightM], [x + dir * h, deck + headTop]] as Point[], tip: null };
        const end = Math.PI / 2 - rad(arm.undersideDeg);
        const under: Point[] = [[x + dir * h, deck + casing.heightM]];
        for (let k = 0; k <= 10; k += 1) {
          const t = (end * k) / 10;
          under.push([x + dir * (h + radiusM * (1 - Math.cos(t))), deck + springM + radiusM * Math.sin(t)]);
        }
        const [lx, ly] = under[under.length - 1];
        const tipX = x + dir * arm.reachM;
        under.push([tipX, ly + Math.abs(tipX - lx) * Math.tan(rad(arm.undersideDeg))]);
        return { under, tip: [tipX, deck + headTop + arm.reachM * Math.tan(rad(arm.topDeg))] as Point };
      });
      const top: Point[] = [...(edges[0].tip ? [edges[0].tip] : []), [x, deck + headTop], ...(edges[1].tip ? [edges[1].tip] : [])];
      // 腹の板は1枚。縁の板は、その縁に沿って回る。
      paint(slab([...edges[0].under, ...top, ...[...edges[1].under].reverse()], plateM, zz), NORTH_STEEL);
      paint(flange(edges[0].under, plateM, flangeWidthM, zz, 1), NORTH_STEEL);
      paint(flange(edges[1].under, plateM, flangeWidthM, zz, -1), NORTH_STEEL);
      if (top.length > 1) paint(flange(top, plateM, flangeWidthM, zz, 1), NORTH_STEEL);
    };
    (corrugated.map as THREE.Texture).repeat.set(1, (Math.abs(z(to) - z(layout.buildingFaceM)) * 13) / 8);
    // 上屋は建物の壁の際まで。壁は軌道に斜めなので、ホームの幅でいちばん奥まった所から始める。
    const spanFrom = (a: number, b: number) => {
      const from = Math.min(layout.buildingFaceAt(a), layout.buildingFaceAt((a + b) / 2), layout.buildingFaceAt(b));
      return { from, length: Math.abs(z(to) - z(from)), zc: (z(from) + z(to)) / 2 };
    };
    /** 2点を結ぶ角材。 */
    const strut = (a: THREE.Vector3, b: THREE.Vector3, size: number) => {
      const dir = b.clone().sub(a);
      const g = new THREE.BoxGeometry(size, dir.length(), size);
      g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize()));
      return g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    };
    /** 横（x）の2点のあいだを、線路方向に連続する傾いた屋根板。 */
    const slopedSheet = (x0: number, y0: number, x1: number, y1: number, thick: number, { length, zc }: { length: number; zc: number }) => {
      const w = Math.hypot(x1 - x0, y1 - y0);
      const g = new THREE.BoxGeometry(w, thick, length);
      g.rotateZ(Math.atan2(y1 - y0, x1 - x0));
      return g.translate((x0 + x1) / 2, (y0 + y1) / 2, zc);
    };
    const north = layout.platforms.find((p) => p.centerLateralM < 0);
    const south = layout.platforms.find((p) => p.centerLateralM > 0);
    if (north) {
      const { postInsetM, postRouteM, headTopM, trackArm, mouthTrackArm, backArm, roofAboveArmM, backRoofDeg, lampAxisM, speaker } = canopy.north;
      const edge = north.centerLateralM + north.widthM / 2; // 線路側の縁（負の値）
      // 上屋の奥は、背に建つ棟の壁まで（Sassy 0043・0050：奥の縁が駅ビルと連絡通路の南の面に付く）。
      // 棟の面は軌道にわずかに斜め（約0.45 m）なので、屋根板だけ壁の中へ入れて隙間を作らない。
      const back = Math.max(north.centerLateralM - north.widthM / 2, layout.northBuildingLateralM);
      const span = spanFrom(edge, back);
      const { from, length, zc } = span;
      // 蝶形：谷は柱の上、両わきへ上がり、奥の腕の先を棟にして奥の壁へ下がる（Sassy 0043）。
      const col = edge - postInsetM;
      const valley = deck + headTopM + roofAboveArmM;
      const ridge = col - backArm.reachM;
      const backEave = back - 0.45;
      /** 谷から奥の、屋根の下面の高さ。 */
      const slope = (x: number) => {
        const ridgeY = valley + backArm.reachM * Math.tan(rad(backArm.topDeg));
        return x >= ridge ? valley + (col - x) * Math.tan(rad(backArm.topDeg)) : ridgeY - (ridge - x) * Math.tan(rad(backRoofDeg));
      };
      for (const [a, b] of [[ridge, col], [backEave, ridge]]) roofs.push(slopedSheet(a, slope(a) + 0.03, b, slope(b) + 0.03, 0.06, span));
      fascias.push(box(0.03, 0.11, length, backEave, slope(backEave) + 0.01, zc));
      // 線路の側は、口に近い柱の間だけ先が長い。長い所と短い所を、次の柱までの1間でつなぐ。
      const eaveOf = ({ reachM, topDeg }: CanopyArm) => {
        const run = reachM + 0.05;
        return { x: col + run, y: valley + run * Math.tan(rad(topDeg)) };
      };
      const [wide, narrow] = [eaveOf(mouthTrackArm), eaveOf(trackArm)];
      const narrowFromM = postRouteM.find((m) => m > mouthTrackArm.toRouteM) ?? to;
      /** 線路の側の、横 `x` での屋根の下面の高さ。 */
      const trackSide = (eave: { x: number; y: number }, x: number) => valley + ((x - col) / (eave.x - col)) * (eave.y - valley);
      /** 断面（横 x0〜x1、下面の高さ y0〜y1、厚さ）を、線路の向きに `a` から `b` へ渡す。 */
      type Section = { x0: number; y0: number; x1: number; y1: number };
      const bridge = (a: Section, za: number, b: Section, zb: number, thick: number) => {
        const [p, zp, q, zq] = za < zb ? [a, za, b, zb] as const : [b, zb, a, za] as const;
        const g = new THREE.BoxGeometry(1, 1, 1);
        const position = g.getAttribute("position");
        const mix = (u: number, v: number, t: number) => u + (v - u) * t;
        for (let i = 0; i < position.count; i += 1) {
          const [u, v, w] = [position.getX(i) + 0.5, position.getY(i) + 0.5, position.getZ(i) + 0.5];
          position.setXYZ(i, mix(mix(p.x0, p.x1, u), mix(q.x0, q.x1, u), w), mix(mix(p.y0, p.y1, u), mix(q.y0, q.y1, u), w) + v * thick, mix(zp, zq, w));
        }
        g.computeVertexNormals();
        return g;
      };
      for (const [e0, m0, e1, m1] of [[wide, from, wide, mouthTrackArm.toRouteM], [wide, mouthTrackArm.toRouteM, narrow, narrowFromM], [narrow, narrowFromM, narrow, to]] as const) {
        const across = (section: (eave: typeof wide) => Section, thick: number) => bridge(section(e0), z(m0), section(e1), z(m1), thick);
        roofs.push(across((e) => ({ x0: col, y0: valley, x1: e.x, y1: e.y }), 0.06));
        fascias.push(across((e) => ({ x0: e.x - 0.015, y0: e.y - 0.045, x1: e.x + 0.015, y1: e.y - 0.045 }), 0.11));
        // 腕と屋根のあいだの母屋。
        for (const at of [() => col - 0.02, () => col + 0.6, (e: typeof wide) => e.x - 0.12]) {
          paint(across((e) => ({ x0: at(e) - 0.03, y0: trackSide(e, at(e) - 0.03) - roofAboveArmM, x1: at(e) + 0.03, y1: trackSide(e, at(e) + 0.03) - roofAboveArmM }), roofAboveArmM), NORTH_STEEL);
        }
      }
      // 柱から柱へ通る材。灯はこの下に付く（Sassy 0043・0044）。
      {
        const [first, last] = [z(postRouteM[0]), z(postRouteM[postRouteM.length - 1])];
        paint(box(0.05, 0.05, Math.abs(last - first), col, deck + lampAxisM + layout.interior.lampFixture.casing.topM + 0.025, (first + last) / 2), NORTH_STEEL);
      }
      for (const x of [col - 0.9, ridge]) paint(box(0.06, roofAboveArmM, length, x, slope(x) - roofAboveArmM / 2, zc), NORTH_STEEL);
      postRouteM.forEach((m, index) => {
        const zz = z(m);
        archedPost(col, zz, headTopM, [{ dir: 1, arm: m <= mouthTrackArm.toRouteM ? mouthTrackArm : trackArm }, { dir: -1, arm: backArm }]);
        // 奥の壁へ下がる梁。奥の端は壁の際の柱で受ける（Sassy 0043）。
        const wallPost = back + 0.25;
        paint(strut(new THREE.Vector3(wallPost, slope(wallPost) - 0.1, zz), new THREE.Vector3(ridge, slope(ridge) - 0.1, zz), 0.1), NORTH_STEEL);
        paint(box(0.12, slope(wallPost) - 0.1 - deck, 0.12, wallPost, (deck + slope(wallPost) - 0.1) / 2, zz), NORTH_STEEL);
        // 灯は柱の列の真上に、間ごとに1つ（1969年1月、Sassy 0043・0044）。
        if (index < postRouteM.length - 1) {
          canopyLamp(col, deck + lampAxisM, z((m + postRouteM[index + 1]) / 2));
          return;
        }
        // いちばん西の柱の、スピーカーの横木（Sassy 0043）。
        const y = deck + speaker.heightM + speaker.depthM / 2;
        paint(box(speaker.northM + speaker.trackM, speaker.depthM, 0.05, col + (speaker.trackM - speaker.northM) / 2, y, zz + canopy.north.flangeWidthM / 2 + 0.025), CASING);
        paint(new THREE.CylinderGeometry(0.13, 0.035, 0.22, 16).rotateX(Math.PI / 2).translate(col + speaker.trackM - 0.13, y + speaker.depthM / 2 + 0.13, zz + 0.12), NORTH_STEEL);
      });
      // ホームの背：建物の際は壁に広告板、その先は木の柵（Sassy 0043・0050）。
      // 2026-10-29、壁を route 約47 m へ延ばした。Sassy 0043・
      // 0044では、上屋の下の北のホームの背に、広告板（0044の「神戸銀行」など）の並ぶ壁が続く。
      // 木の柵は上屋の西の半分と板張りのホームの先（Sassy 0050の手前）。境は宣言値。
      const wallTo = Math.min(to, 47);
      const wl = Math.abs(z(wallTo) - z(from));
      paint(box(0.2, 2.4, wl, back + 0.1, deck + 1.2, (z(from) + z(wallTo)) / 2), 0xb9b6ac);
      const ads: THREE.BufferGeometry[] = [];
      for (let m = from + 2; m + 2 <= wallTo; m += 3.2) ads.push(box(0.05, 1.3, 2.5, back + 0.23, deck + 1.55, z(m + 1.2)));
      add(ads, plaster, "tamaden-terminal-north-ad-boards");
      const fence: THREE.BufferGeometry[] = [];
      const fl = Math.abs(z(to + 1) - z(wallTo));
      const fz = (z(wallTo) + z(to + 1)) / 2;
      for (const y of [0.35, 0.75, 1.1]) fence.push(box(0.07, 0.07, fl, back + 0.05, deck + y, fz));
      for (let m = wallTo; m <= to + 1; m += 1.6) fence.push(box(0.09, 1.15, 0.09, back + 0.05, deck + 0.575, z(m)));
      add(fence, timberPale, "tamaden-terminal-north-fence");
    }
    if (south) {
      const { mouthPost, postInsetM, firstRouteM, pitchM, member, knee, roof, beamM, purlinM, lampRailM, lampAxisM, backPostInsetM } = canopy.south;
      const edge = south.centerLateralM - south.widthM / 2; // 線路側の縁（正の値）
      const back = south.centerLateralM + south.widthM / 2;
      const span = spanFrom(edge, back);
      const { length, zc } = span;
      // 線路側が高い片流れ。
      const frontX = edge + roof.frontInsetM;
      const backX = back + 0.1;
      const fall = (roof.frontM - roof.backM) / (backX - frontX);
      const yAt = (x: number) => deck + roof.frontM - (x - frontX) * fall;
      /** 屋根を受ける梁の下面。 */
      const beamUnder = (x: number) => yAt(x) - purlinM - beamM;
      roofs.push(slopedSheet(frontX, yAt(frontX) + 0.03, backX, yAt(backX) + 0.03, 0.06, span));
      // 線路の側は、屋根より上へ立つ幅の広い鼻隠し（『よみがえる玉電』16頁の1969年1月の写真）。
      fascias.push(box(0.04, 0.42, length, frontX, yAt(frontX) + 0.16, zc));
      fascias.push(box(0.03, 0.2, length, backX, yAt(backX) - 0.05, zc));
      paint(box(0.12, 0.85, length, back - 0.06, deck + 0.425, zc), 0xb9b6ac);
      for (let k = 0; k < 6; k += 1) {
        const x = frontX + 0.1 + ((backX - frontX - 0.2) * k) / 5;
        paint(box(purlinM, purlinM, length, x, yAt(x) - purlinM / 2, zc), SOUTH_STEEL);
      }
      const beam = (zz: number) => paint(slab([[frontX, beamUnder(frontX)], [backX - 0.05, beamUnder(backX - 0.05)], [backX - 0.05, beamUnder(backX - 0.05) + beamM], [frontX, beamUnder(frontX) + beamM]], 0.1, zz), SOUTH_STEEL);
      const rearPosts = (zz: number) => {
        for (const x of [edge + backPostInsetM, back - 0.06]) paint(box(0.14, beamUnder(x) - deck, 0.14, x, (deck + beamUnder(x)) / 2, zz), SOUTH_STEEL);
      };
      // 口のすぐ外の1本：北と同じ型で、弧は線路の側だけ。腕の下の線は梁の勾配に合わせて、梁の下に接する。
      {
        const zz = z(mouthPost.routeM);
        const x = edge + mouthPost.insetM;
        const { casing, shaftWidthM, flangeWidthM, plateM, radiusM } = canopy.north;
        const h = shaftWidthM / 2;
        const slopeAngle = Math.atan(fall);
        // 弧は、柱の縁と、線路へ上がる梁の下の線の両方に接する。
        const centreX = x - h - radiusM;
        const spring = beamUnder(centreX) - radiusM / Math.cos(slopeAngle);
        const track: Point[] = [[x - h, deck + casing.heightM]];
        for (let k = 0; k <= 10; k += 1) {
          const t = ((Math.PI / 2 - slopeAngle) * k) / 10;
          track.push([centreX + radiusM * Math.cos(t), spring + radiusM * Math.sin(t)]);
        }
        const rear: Point[] = [[x + h, deck + casing.heightM], [x + h, beamUnder(x + h)]];
        paint(box(casing.widthM, casing.heightM, casing.depthM, x, deck + casing.heightM / 2, zz), CASING);
        paint(slab([...rear, ...[...track].reverse()], plateM, zz), NORTH_STEEL);
        paint(flange(track, plateM, flangeWidthM, zz, -1), NORTH_STEEL);
        paint(flange(rear, plateM, flangeWidthM, zz, 1), NORTH_STEEL);
        beam(zz);
        rearPosts(zz);
      }
      // その西：形鋼2本を、線路に直角に並べて短い板でつないだ1本の柱。線路の側の1本は、2か所で折れて梁の下へ入る。
      const pairX = edge + postInsetM;
      const { widthM: w, depthM, gapM, plateM } = member;
      const lampRailX = pairX - w - gapM / 2 - 0.026;
      for (let m = firstRouteM; m <= to; m += pitchM) {
        const zz = z(m);
        const [front, rear] = [pairX - (w + gapM) / 2, pairX + (w + gapM) / 2];
        const kneeTop = deck + knee.bendM + knee.riseM;
        const kneeX = front - knee.runM;
        const tailX = kneeX - knee.tailM;
        // 折れた先は梁の下に当てる。
        const lift = Math.max(0, beamUnder(kneeX) - kneeTop - w / 2);
        const axis: Point[] = [[front, deck], [front, deck + knee.bendM + lift], [kneeX, kneeTop + lift], [tailX, kneeTop + lift + (kneeX - tailX) * fall]];
        const straight: Point[] = [[rear, deck], [rear, beamUnder(rear)]];
        for (const path of [axis, straight]) {
          // 腹の板と、両わきの縁の板。折れ目は留めで合わせる。
          const shift = (d: number) => path.map(([x, y], i): Point => {
            const dirs = [path[i - 1] && [x - path[i - 1][0], y - path[i - 1][1]], path[i + 1] && [path[i + 1][0] - x, path[i + 1][1] - y]]
              .filter((v): v is [number, number] => Boolean(v)).map(([dx, dy]) => { const l = Math.hypot(dx, dy); return [dy / l, -dx / l]; });
            const [nx, ny] = [dirs.reduce((sum, v) => sum + v[0], 0), dirs.reduce((sum, v) => sum + v[1], 0)];
            const l = Math.hypot(nx, ny);
            const cos = (nx * dirs[0][0] + ny * dirs[0][1]) / l;
            return [x + (nx / l) * (d / cos), y + (ny / l) * (d / cos)];
          });
          const band = (d0: number, d1: number, depth: number) => slab([...shift(d0), ...shift(d1).reverse()], depth, zz);
          paint(band(-w / 2, w / 2, plateM), SOUTH_STEEL);
          paint(band(-w / 2, -w / 2 + plateM, depthM), SOUTH_STEEL);
          paint(band(w / 2 - plateM, w / 2, depthM), SOUTH_STEEL);
        }
        for (let y = member.battenPitchM; y < knee.bendM; y += member.battenPitchM) paint(box(gapM + 0.08, member.battenM, depthM + 0.012, pairX, deck + y, zz), SOUTH_STEEL);
        beam(zz);
        rearPosts(zz);
        // 灯は柱の列の芯に、間ごとに1つ。柱の線路側を通す材から、2枚の短い板で持つ（板の形は写真に写らない）。
        if (m + pitchM > to) continue;
        const lampZ = z(m + pitchM / 2);
        canopyLamp(pairX, deck + lampAxisM, lampZ);
        const plateTop = deck + lampRailM;
        const casingTop = deck + lampAxisM + layout.interior.lampFixture.casing.topM;
        for (const end of [-1, 1]) paint(box(pairX - lampRailX + 0.05, plateTop - casingTop + 0.012, 0.05, (lampRailX + pairX) / 2, (plateTop + casingTop) / 2, lampZ + end * 0.4), SOUTH_STEEL);
      }
      const railFrom = z(firstRouteM);
      const railTo = z(to);
      paint(box(0.05, 0.06, Math.abs(railTo - railFrom), lampRailX, deck + lampRailM + 0.03, (railFrom + railTo) / 2), SOUTH_STEEL);
    }
    add(frames, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.65, metalness: 0.2 }), "tamaden-terminal-canopy-frames");
    const roofMesh = add(roofs, corrugated, "tamaden-terminal-canopy-roofs");
    if (roofMesh) roofMesh.castShadow = true;
    add(fascias, paintPale, "tamaden-terminal-canopy-fascias");
    add(lamps, lampMat, "tamaden-terminal-lamps");
  }

  // ---- 屋外の高架：ホームの背の下を道まで閉じる側壁（Sassy 0049・0050）。
  {
    const walls: THREE.BufferGeometry[] = [];
    const to = layout.platformWestEndM + 6;
    for (const p of layout.platforms) {
      const x = p.centerLateralM + Math.sign(p.centerLateralM) * (p.widthM / 2 + 0.2);
      const from = layout.buildingFaceAt(x);
      const length = Math.abs(z(to) - z(from));
      const zc = (z(from) + z(to)) / 2;
      walls.push(box(0.4, layout.floorAboveStreetM, length, x, -layout.floorAboveStreetM / 2 - 0.05, zc));
    }
    add(walls, materials.concrete, "tamaden-terminal-viaduct-walls");
  }

  // ---- 頭端部の車止め（okalab）。改札から先は shibuyaTerminalInterior.ts。
  {
    const stops: THREE.BufferGeometry[] = [];
    for (const track of layout.trackOffsetsM) {
      const zz = z(layout.bufferStopM);
      for (const dx of [-0.7, 0.7]) {
        stops.push(box(0.12, 1.0, 0.12, track + dx, 0.5, zz));
        const brace = new THREE.BoxGeometry(0.1, 1.5, 0.1);
        brace.rotateX(-0.75);
        brace.translate(track + dx, 0.55, zz + 0.5);
        stops.push(brace);
      }
      stops.push(box(1.9, 0.3, 0.25, track, 0.85, zz));
    }
    add(stops, timber, "tamaden-terminal-buffer-stops");
    // 車止めの緩衝材の縞（黄）。
    add(layout.trackOffsetsM.map((track) => box(1.92, 0.12, 0.27, track, 0.85, z(layout.bufferStopM))), stripe, "tamaden-terminal-buffer-stop-stripes");

  }
  return group;
}
