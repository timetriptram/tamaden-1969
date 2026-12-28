import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

import { SLEEPER_LENGTH_M, SLEEPER_WIDTH_M } from "./trackGeometry.ts";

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
 *   線路のあいだは平らな床に枕木とタイプレートが並び、砕石は見えない。
 * - Sassy 0102（1969-05）：建物の中のホームの車止め側に「入口」の札。
 * - 鐵道趣味（2020）：建物の中の柱の列のあいだに線路、柱の1〜2 m脇にホーム。
 *   柱は装飾の無い角柱。
 *
 * 寸法は図面が無く、写真の見えからの宣言値（REC-3）。原点はホールの局所座標
 * （+z が route の向き、x が横、y はレール面＝2階の床）。
 */

export interface TerminalFittingsLayout {
  /** route の距離程 → ホール局所 z。 */
  zAt: (routeM: number) => number;
  /** 建物の西面（これより西は屋外）。軌道の中心での値と、横の位置ごとの値。 */
  buildingFaceM: number;
  buildingFaceAt: (lateralM: number) => number;
  /** 車止め、改札の列、コンコース東端の壁。 */
  bufferStopM: number;
  gateLineM: number;
  concourseEndM: number;
  /** 屋外のホームの西端。 */
  platformWestEndM: number;
  /** ホール（建物の中の空き）の半幅と天井の高さ。 */
  hallHalfWidthM: number;
  ceilingM: number;
  /** 2階の床から外の道までの高さ（高架の側壁）。 */
  floorAboveStreetM: number;
  platforms: ReadonlyArray<{ id: string; centerLateralM: number; widthM: number }>;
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
  const terrazzo = new THREE.MeshStandardMaterial({ color: 0xb9b4a8, roughness: 0.55 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x1d1d1b, roughness: 0.95 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x2c3433, roughness: 0.15, metalness: 0.3 });
  const lampMat = new THREE.MeshStandardMaterial({ color: 0xf4f1e6, emissive: 0xf2eedd, emissiveIntensity: 0.9, roughness: 0.4 });
  const stripe = new THREE.MeshStandardMaterial({ color: 0xd9c84a, roughness: 0.7 });
  // 上屋の骨は明るい塗装（Sassy 0043・0044で柱と方杖は白っぽく写る）。
  const paintPale = new THREE.MeshStandardMaterial({ color: 0xb9b6ac, roughness: 0.65, metalness: 0.2 });
  const timberPale = new THREE.MeshStandardMaterial({ color: 0xa79c88, roughness: 0.85 });
  const corrugated = new THREE.MeshStandardMaterial({ color: 0x8a877f, roughness: 0.8, metalness: 0.25, side: THREE.DoubleSide, map: corrugationTexture() });

  const z = layout.zAt;
  const half = layout.hallHalfWidthM;

  const railTop = layout.railTopM;
  const sleeperTop = railTop - 0.1222;

  // ---- 建物の中の柱：装飾の無い角柱。鐵道趣味（2020）「柱の列のあいだに線路、
  // 柱の1〜2 m脇にホーム」。列の位置と間隔は、『新玉川線建設史』（東京急行電鉄、1980年）
  // p.292 の「渋谷バスターミナル平面図」（1970年5月）を模型の座標へ当てはめて判読した
  // （2026-12-22）。2026-12-24、図の建物を PLATEAU 2020年度版の外形に合わせ直した：西の面の柱が
  // route 約 15 m（±0.7 m）、間隔は約 6.5 m（±0.2 m）、列は約 4.6 m（±0.1 m）。前の 21.5・6.1・4.3 m は、
  // ずれていた模型の建物を目印にした読み。西の面の柱は壁の厚みの中なので、その次から立てる。
  // 建物の柱なので、玉電の時と同じとみた（inferred）。
  {
    const parts: THREE.BufferGeometry[] = [];
    const pitch = 6.5;
    const rowM = 4.6;
    for (let m = 15 - pitch; m > layout.concourseEndM + 4; m -= pitch) {
      for (const p of layout.platforms) {
        parts.push(box(0.7, layout.ceilingM, 0.7, Math.sign(p.centerLateralM) * rowM, layout.ceilingM / 2, z(m)));
      }
    }
    add(parts, plaster, "tamaden-terminal-building-columns");
  }

  // ---- 駅の中の軌道：砕石は見えず、平らな床に枕木の上面とタイプレートが
  // 並ぶ（Sassy 0043・0044・0050、建物の外のホームのあいだも同じ）。床の上面は
  // 枕木の上面のわずか下。専用軌道の砕石（route 0から）の上にかぶせる。
  // 以前は建物の中だけ砕石色の箱で、枕木の上面がレール面より上に出ていた。
  {
    const bed = new THREE.MeshStandardMaterial({ color: 0x67655f, roughness: 0.97 });
    const sleeperMat = new THREE.MeshStandardMaterial({ color: 0x45413b, roughness: 0.97 });
    const plateMat = new THREE.MeshStandardMaterial({ color: 0x2f2e2c, roughness: 0.7, metalness: 0.4 });
    // 建物の中（route 0まで）。route 0から先は専用軌道の側が同じ床を敷く
    // （線形が上り始めるので、ホールの水平な座標では床が砕石に沈む）。
    const fromM = layout.bufferStopM - 1;
    const toM = 0;
    const y = layout.heightAt;
    const inner = Math.min(...layout.platforms.map((p) => Math.abs(p.centerLateralM) - p.widthM / 2));
    add([box(inner * 2, 0.4, Math.abs(z(toM) - z(fromM)), 0, sleeperTop - 0.003 - 0.2, (z(fromM) + z(toM)) / 2)], bed, "tamaden-terminal-track-floor");
    const sleepers: THREE.BufferGeometry[] = [];
    const plates: THREE.BufferGeometry[] = [];
    for (let m = layout.bufferStopM + 0.4; m < toM; m += 0.6) {
      for (const track of layout.trackOffsetsM) {
        sleepers.push(box(SLEEPER_LENGTH_M, 0.03, SLEEPER_WIDTH_M, track, sleeperTop - 0.015 + 0.004, z(m)));
        for (const rail of [-0.686, 0.686]) plates.push(box(0.3, 0.016, 0.17, track + rail, sleeperTop + 0.008, z(m)));
      }
    }
    add(sleepers, sleeperMat, "tamaden-terminal-sleepers");
    add(plates, plateMat, "tamaden-terminal-tie-plates");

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
        posts.push(box(0.05, 0.55, 0.05, track + 0.25, y(along) + railTop - 0.1 + 0.275, z(along)));
        posts.push(box(0.4, 0.06, 0.25, track + 0.25, y(along) + sleeperTop + 0.03, z(along)));
        boards.push(box(0.32, 0.42, 0.03, track + 0.25, y(along) + railTop + 0.62, z(along)));
      }
    }
    add(posts, timber, "tamaden-terminal-stop-marker-posts");
    add(boards, plaster, "tamaden-terminal-stop-markers");
  }

  // ---- 建物の外のホームの上屋。2面で形が違う（Sassy 0043・0044・0050）。
  //  北のホーム：柱は1列、屋根は柱の上で谷になり両側へ上がる V 字（蝶形）。
  //    柱の肩から両側へ弧を描く鋳物風の方杖が、Y の字に屋根を受ける。
  //  南のホーム：2本1組の形鋼の柱、線路側が高い片流れ。線路側に深い鼻隠し。
  // 寸法は写真の見えからの宣言値（REC-3）。高さはホームの上面から。
  {
    const frames: THREE.BufferGeometry[] = [];
    const roofs: THREE.BufferGeometry[] = [];
    const fascias: THREE.BufferGeometry[] = [];
    const lamps: THREE.BufferGeometry[] = [];
    const deck = layout.platformTopM;
    const to = layout.platformWestEndM - 1;
    const pitch = 6.5;
    // 柱の並び（route 17・23.5・30…49.5 m）は宣言値で、建物の壁の位置とは結び付けない。
    const firstPostM = 17;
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
    // 断面の寸法は、『新玉川線建設史』（東京急行電鉄、1980年）p.292 の駅の断面図（1970年5月の
    // バスターミナル。橋の上、西向き）を、線路の軌間 1,372 mm とバスの幅を物差しに判読した
    // （2026-12-22、約 92 画素/m、±5%）。破線は撤去した物、実線は残した物。高さは、破線の
    // 古いホームの上面から。形は Sassy 0043・0044（1969年2月）と同じなので、実線の屋根も
    // 玉電の時からとみた（inferred）。前の値は、写真の見えからの宣言値だった。
    if (north) {
      const edge = north.centerLateralM + north.widthM / 2; // 線路側の縁（負の値）
      // 上屋の奥は、背に建つ棟の壁まで（Sassy 0043・0050：奥の縁が駅ビルと連絡通路の南の面に付く）。
      // 棟の面は軌道にわずかに斜め（約0.45 m）なので、屋根板だけ壁の中へ入れて隙間を作らない。
      const back = Math.max(north.centerLateralM - north.widthM / 2, layout.northBuildingLateralM);
      const span = spanFrom(edge, back);
      const { from, length, zc } = span;
      // 蝶形（破線）：柱は縁から 1.62 m、腕は両側へ約 1.6 m、線路側の先はホームの縁の上。
      // 谷は 3.12 m、先は約 3.7 m。その奥は、蝶形の奥の先を棟にして奥の壁へ下がる1枚
      // （実線。奥の壁で 3.3 m）。Sassy 0043 でも、蝶形の奥に、奥へ下がる屋根が続く。
      const col = edge - 1.62;
      const valley = deck + 3.12;
      const eave = deck + 3.7;
      const trackEave = edge;
      const ridge = col - 1.6;
      const backEave = back - 0.45;
      const backY = deck + 3.3;
      const slope = (x: number) => (x >= ridge
        ? valley + (eave - valley) * Math.abs(x - col) / 1.6
        : eave + (backY - eave) * (ridge - x) / (ridge - backEave));
      roofs.push(slopedSheet(col, valley + 0.05, trackEave, slope(trackEave) + 0.05, 0.06, span));
      roofs.push(slopedSheet(ridge, eave + 0.05, col, valley + 0.05, 0.06, span));
      roofs.push(slopedSheet(backEave, backY + 0.05, ridge, eave + 0.05, 0.06, span));
      fascias.push(box(0.03, 0.22, length, trackEave, slope(trackEave) - 0.03, zc));
      fascias.push(box(0.03, 0.22, length, backEave, backY - 0.03, zc));
      for (let m = firstPostM; m <= to; m += pitch) {
        const zz = z(m);
        frames.push(box(0.24, valley - deck, 0.24, col, deck + (valley - deck) / 2, zz));
        frames.push(box(0.4, 0.12, 0.4, col, deck + 0.06, zz)); // 根巻き
        frames.push(box(0.34, 0.1, 0.34, col, valley - 0.75, zz)); // 柱頭の帯
        // 屋根を受ける梁（V 字）と、奥の壁へ下がる梁。奥の端は壁の際の柱で受ける（Sassy 0043）。
        frames.push(strut(new THREE.Vector3(col, valley - 0.02, zz), new THREE.Vector3(trackEave, slope(trackEave) - 0.02, zz), 0.14));
        frames.push(strut(new THREE.Vector3(ridge, eave - 0.02, zz), new THREE.Vector3(col, valley - 0.02, zz), 0.14));
        frames.push(strut(new THREE.Vector3(backEave + 0.1, backY - 0.02, zz), new THREE.Vector3(ridge, eave - 0.02, zz), 0.14));
        frames.push(box(0.16, backY - deck, 0.16, back + 0.25, deck + (backY - deck) / 2, zz));
        // Y の字の方杖：柱の肩から外へ、四分円で梁の下面へ。
        for (const dir of [1, -1]) {
          const reach = 1.25;
          const startY = valley - 1.35;
          let prev = new THREE.Vector3(col, startY, zz);
          for (let k = 1; k <= 6; k += 1) {
            const t = (k / 6) * (Math.PI / 2);
            const x = col + dir * reach * (1 - Math.cos(t));
            const y = startY + (slope(x) - 0.08 - startY) * Math.sin(t);
            const next = new THREE.Vector3(x, y, zz);
            frames.push(strut(prev, next, 0.1));
            prev = next;
          }
        }
        lamps.push(box(0.12, 0.06, 1.2, col + 1.1, slope(col + 1.1) - 0.2, zz + 3.2 * Math.sign(z(1) - z(0))));
      }
      // ホームの背：建物の際は壁に広告板、その先は木の柵（Sassy 0043・0050）。
      // 2026-10-29、壁を route 約47 m へ延ばした。Sassy 0043・
      // 0044では、上屋の下の北のホームの背に、広告板（0044の「神戸銀行」など）の並ぶ壁が続く。
      // 木の柵は上屋の西の半分と板張りのホームの先（Sassy 0050の手前）。境は宣言値。
      const wallTo = Math.min(to, 47);
      const wl = Math.abs(z(wallTo) - z(from));
      frames.push(box(0.2, 2.4, wl, back + 0.1, deck + 1.2, (z(from) + z(wallTo)) / 2));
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
      const edge = south.centerLateralM - south.widthM / 2; // 線路側の縁（正の値）
      const back = south.centerLateralM + south.widthM / 2;
      const span = spanFrom(edge, back);
      const { from, length, zc } = span;
      // 片流れ（実線）：線路側の先は縁から 0.66 m 外で 4.2 m、奥は外の柱の列で 2.7 m（約 13°）。
      // 柱は縁から 2.36 m（Sassy 0044 の2本組）、5.16 m、外の列 6.2 m（腰の高さ 0.85 m の壁）。
      const col = edge + 2.36;
      const midCol = edge + 5.16;
      const frontX = edge - 0.66;
      const frontY = deck + 4.2;
      const backX = back + 0.1;
      const backY = deck + 2.7;
      const yAt = (x: number) => frontY + (backY - frontY) * (x - frontX) / (backX - frontX);
      roofs.push(slopedSheet(frontX, frontY + 0.05, backX, backY + 0.05, 0.06, span));
      fascias.push(box(0.04, 0.5, length, frontX, frontY - 0.2, zc));
      fascias.push(box(0.03, 0.2, length, backX, backY - 0.05, zc));
      frames.push(box(0.12, 0.85, length, back - 0.06, deck + 0.425, zc));
      for (let m = firstPostM; m <= to; m += pitch) {
        const zz = z(m);
        const top = yAt(col);
        for (const dz of [-0.22, 0.22]) {
          frames.push(box(0.16, top - deck, 0.12, col, deck + (top - deck) / 2, zz + dz));
          frames.push(strut(new THREE.Vector3(frontX + 0.05, frontY - 0.05, zz + dz), new THREE.Vector3(backX - 0.05, backY - 0.05, zz + dz), 0.1));
          frames.push(strut(new THREE.Vector3(col, top - 1.3, zz + dz), new THREE.Vector3(col - 1.4, yAt(col - 1.4) - 0.08, zz + dz), 0.08));
        }
        frames.push(box(0.14, yAt(midCol) - deck, 0.14, midCol, deck + (yAt(midCol) - deck) / 2, zz));
        frames.push(box(0.14, yAt(back - 0.06) - deck, 0.14, back - 0.06, deck + (yAt(back - 0.06) - deck) / 2, zz));
        lamps.push(box(0.12, 0.06, 1.2, col - 1.2, yAt(col - 1.2) - 0.2, zz + 3.2 * Math.sign(z(1) - z(0))));
      }
    }
    add(frames, paintPale, "tamaden-terminal-canopy-frames");
    const roofMesh = add(roofs, corrugated, "tamaden-terminal-canopy-roofs");
    if (roofMesh) roofMesh.castShadow = true;
    add(fascias, paintPale, "tamaden-terminal-canopy-fascias");
    add(lamps, lampMat, "tamaden-terminal-canopy-lamps");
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

  // 改札とコンコースの床はホームの上面と同じ高さ（ホームから段無しで出る）。
  const deckY = layout.platformTopM;

  // ---- 頭端部：車止め、改札（ラッチ）の列、出札・案内の窓口（okalab）。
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

    // 改札：腰高の木の箱（ラッチ）を、通路を空けて横一列に並べる。
    const gates: THREE.BufferGeometry[] = [];
    const zg = z(layout.gateLineM);
    for (let x = -half + 1.6; x <= half - 1.6; x += 1.45) {
      gates.push(box(0.45, 1.0, 1.1, x, deckY + 0.5, zg));
      gates.push(box(0.55, 0.05, 1.2, x, deckY + 1.03, zg));
    }
    add(gates, timber, "tamaden-terminal-ticket-gates");

    // 出札・案内の窓口：改札の脇（北側）の小さな部屋。窓は暗いガラスの帯。
    const office = new THREE.Group();
    office.name = "tamaden-terminal-ticket-office";
    const officeWidth = 4.2;
    const officeDepth = 3.2;
    const x0 = -half + officeWidth / 2 + 0.2;
    const z0 = z(layout.gateLineM - officeDepth / 2 - 0.6);
    const officeBody = new THREE.Mesh(box(officeWidth, 2.6, officeDepth, x0, deckY + 1.3, z0), plaster);
    const windowBand = new THREE.Mesh(box(officeWidth * 0.8, 0.75, 0.05, x0, deckY + 1.35, z0 + Math.sign(z(1) - z(0)) * (officeDepth / 2 + 0.02)), glassMat);
    const counter = new THREE.Mesh(box(officeWidth * 0.82, 0.08, 0.3, x0, deckY + 0.98, z0 + Math.sign(z(1) - z(0)) * (officeDepth / 2 + 0.15)), timber);
    for (const mesh of [officeBody, windowBand, counter]) { mesh.castShadow = true; mesh.receiveShadow = true; office.add(mesh); }
    group.add(office);
  }

  // ---- コンコース：テラゾーの床、東端の壁と出入口、北の階段（銀座線へ）。
  {
    const zFrom = z(layout.concourseEndM);
    const zTo = z(layout.gateLineM);
    const length = Math.abs(zTo - zFrom);
    const zc = (zFrom + zTo) / 2;
    add([box(half * 2, deckY + 0.04, length + 1, 0, (deckY + 0.04) / 2, zc)], terrazzo, "tamaden-terminal-concourse-floor");
    // 東端の壁：右手（南）へ山手線（玉川改札）、中央は通路。開口は暗く抜く。
    const wall: THREE.BufferGeometry[] = [];
    const openings: Array<[number, number]> = [[-1.5, 1.5], [half - 5.2, half - 1.2]];
    let cursor = -half;
    for (const [a, b] of openings) {
      if (a > cursor) wall.push(box(a - cursor, layout.ceilingM, 0.4, (cursor + a) / 2, layout.ceilingM / 2, zFrom));
      wall.push(box(b - a, layout.ceilingM - 2.6, 0.4, (a + b) / 2, 2.6 + (layout.ceilingM - 2.6) / 2, zFrom));
      cursor = b;
    }
    if (half > cursor) wall.push(box(half - cursor, layout.ceilingM, 0.4, (cursor + half) / 2, layout.ceilingM / 2, zFrom));
    add(wall, plaster, "tamaden-terminal-concourse-end-wall");
    add(openings.map(([a, b]) => box(b - a, 2.6, 0.1, (a + b) / 2, deckY + 1.3, zFrom - Math.sign(zTo - zFrom) * 0.4)), dark, "tamaden-terminal-concourse-openings");
    // 北側の上り階段（3階の銀座線へ）。段は踏面0.3 m・蹴上0.17 mの塊で表す。
    const steps: THREE.BufferGeometry[] = [];
    const stairX = -half + 1.5;
    const dir = Math.sign(zTo - zFrom);
    for (let i = 0; i < 18; i += 1) {
      const h = 0.17 * (i + 1);
      steps.push(box(2.4, h, 0.3, stairX, deckY + h / 2, zFrom + dir * (1.2 + 0.3 * (17 - i))));
    }
    add(steps, terrazzo, "tamaden-terminal-stairs-to-ginza");
    // 天井の蛍光灯：ホームと線路の上に2列（1969年の写真の天井は暗いが灯具が並ぶ）。
    const lamps: THREE.BufferGeometry[] = [];
    for (let m = layout.concourseEndM + 2; m < layout.buildingFaceM; m += 4) {
      for (const x of [-4.4, 0, 4.4]) lamps.push(box(0.14, 0.06, 1.25, x, layout.ceilingM - 0.05, z(m)));
    }
    add(lamps, lampMat, "tamaden-terminal-ceiling-lamps");
  }
  return group;
}
