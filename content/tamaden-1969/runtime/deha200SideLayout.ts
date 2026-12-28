// デハ200形の車両諸元と、側面の窓・扉の並び。three.js に依存しない純粋なデータと関数で、
// 描画（TrainSimulator.tsx）・2D照合board（scripts/render-vehicle-views.mjs）・テストが
// 同じ値をここから import する。描画の本文を文字列で読まなくてよいように分けた。
import {
  DOUBLE_LEAF_DOOR_WIDTH,
  SIDE_DOOR_GLASS_BOTTOM_Y,
  SIDE_DOOR_GLASS_TOP_Y,
  DOUBLE_DOOR_GLASS_BOTTOM_Y,
  DOUBLE_DOOR_GLASS_TOP_Y,
  SINGLE_DOOR_GLASS_WIDTH,
  DOUBLE_DOOR_GLASS_WIDTH,
  SIDE_DOOR_OUTLINE_BOTTOM_Y,
  DOOR_STEP_PANEL,
  SIDE_DOOR_OUTLINE_TOP_RADIUS,
  SIDE_DOOR_OUTLINE_TOP_Y,
  SIDE_WINDOW_CENTER_Y,
  SIDE_WINDOW_CLEAR_HEIGHT,
  SIDE_WINDOW_SASH,
  SINGLE_LEAF_DOOR_WIDTH,
} from "./deha200Geometry.ts";

// 1955年竣工時諸元と検査図面をモデル空間1unit=1mで固定する。
export const VEHICLE_LENGTH = 21;
export const VEHICLE_WIDTH = 2.3;
export const VEHICLE_HEIGHT = 3.635;
// 10.2 m is measured from the R950 nose tip to the articulation outer datum.
// Removing the 0.95 m nose projection leaves a 9.25 m swept side shell; the
// two shells are separated by the drawing's 0.6 m articulation reference.
export const CAR_BODY_LENGTH = 9.25;
export const CAR_CENTER_OFFSET = 4.925;
export const BOGIE_CENTER_OFFSET = 6.985;
export const PANTOGRAPH_Z = -7.09;
// 前面の標識灯・尾灯の中心（形式図の正面図、2026-10-10 vectorで再採取）。額の標識灯は中心から
// ±0.641 m・2.670 m、裾の尾灯は±0.752 m・0.743 m。筒と縁の大きさは FRONT_FITTINGS.lampPod。
export const FRONT_LAMP_UPPER = Object.freeze({ x: 0.641, y: 2.67 });
export const FRONT_LAMP_LOWER = Object.freeze({ x: 0.752, y: 0.743 });

// guardBar：下の窓の車内側の保護棒がある窓（形式図の側面図で下の二重線のある「930」の窓。無い窓は
// 「900」。作者が撮った保存車の写真2でも隣り合う窓の片方だけに棒と受け金具がある。2026-10-24）。
export type SideFeature = { kind: "window" | "pocket" | "singleDoor" | "doubleDoor"; z: number; width: number; guardBar?: boolean };

export const SIDE_LAYOUT_A: SideFeature[] = [
  // z measured against D-VEH-END (2026-08-13 2D re-check of
  // REF-VEH-MASTER-001's plan-view dimension chain, read via PyMuPDF word
  // extraction + page.rotation_matrix — the page carries a 90-degree
  // /Rotate that offsets get_text() coordinates from the rendered pixmap
  // unless corrected for). Every leading edge below is
  // D_VEH_END_Z + leadMm/1000 + width/2 in this facing=-1 frame.
  // Confirmed anchors: quarter-light 600/1000 mm and this door's 1200 mm
  // leading edge / 1060 mm width both match the chain's first three
  // segments exactly. Door trailing edge (2260 mm) + the chain's next
  // 220 mm segment lands window1's leading edge at 2480 mm — exactly the
  // value already confirmed directly from the 2D drawing, which is what
  // resolved the ambiguity between this row and an unrelated (roof/vent)
  // dimension row nearby. windows 2-4 follow the chain's four repeated
  // 1000 mm bay-pitch segments from there. doubleDoor's 1420 mm width
  // matches DOUBLE_LEAF_DOOR_WIDTH exactly, anchoring its zone at
  // 7110-8530 mm. window5 (8530-10200 mm zone, no finer 2D subdivision
  // available) is placed symmetrically within that zone, which happens to
  // reproduce the previous z almost exactly (cross-validation).
  //
  // 2026-08-21 CORRECTION: that last claim is wrong. Re-reading the plan view
  // at higher zoom, the 8530-10200 zone IS subdivided, as 270 | 1000 | 400
  // (summing to the 1670 the drawing prints next to the 1420 door). The bay is
  // 8800-9800, not the 8955-9775/820 placeholder below. A known difference;
  // not corrected here because the same pass showed SIDE_LAYOUT_B's four
  // leading windows are also placeholders against confirmed ticks, and both
  // sides should move together under one review rather than piecemeal.
  { kind: "singleDoor", z: -3.845, width: SINGLE_LEAF_DOOR_WIDTH },
  // 2026-10-09（作者指摘で形式図の平面図の寸法連鎖を読み直した）：戸から両開き戸
  // までの4850 mmは 220 | 窓1000 | 70 | 窓1000 | 270 | 窓1000 | 70 | 窓1000 | 220。
  // 窓は1000 mmで2枚ずつ組になり、組の中の柱が70 mm、組の間が270 mm（1969年の
  // Sassy 0117でも2枚組に見える）。旧値は900 mmの窓を1000 mmの等ピッチで並べていた。
  { kind: "window", z: -2.595, width: 1.0 },
  { kind: "window", z: -1.525, width: 1.0, guardBar: true },
  { kind: "window", z: -0.255, width: 1.0, guardBar: true },
  { kind: "window", z: 0.815, width: 1.0 },
  { kind: "doubleDoor", z: 2.245, width: DOUBLE_LEAF_DOOR_WIDTH },
  // 2026-08-21: 8530-10200 mmの区画は図面が 270 | 1000 | 400 に細分して
  // おり（両開き戸1420の隣に印字された1670の内訳）、bayは8800-9800 mm。
  // 側面図の鉛直エッジ検出でも8805 / 9784 mmに開口縁があり、平面図chainと独立に
  // 一致する。旧値 z=3.79 / 幅0.82 は「細分が無い」という誤った前提で区画の
  // 中央へ置いた暫定値で、位置が+155 mm・幅が-180 mmずれていた。
  { kind: "window", z: 3.725, width: 1.0, guardBar: true },
];

export const SIDE_LAYOUT_B: SideFeature[] = [
  // doubleDoor z (2026-08-14 2D re-check): this is Car1's OTHER (right-hand)
  // wall — a second, independent plan-view dimension chain, stacked above
  // the SIDE_LAYOUT_A chain in the same drawing, whose 6040/1420/2740 mm
  // aggregate (summing to the same 10200 mm car-1 total) the author
  // identified as this side's door. Its 1420 mm middle segment matches
  // DOUBLE_LEAF_DOOR_WIDTH exactly (same anchor technique as SIDE_LAYOUT_A);
  // measuring from Car1's own D-VEH-END (facing=-1) with a 6040 mm leading
  // edge lands the trailing edge at local z=1.885, and 1.885 + the
  // remaining 2740 mm zone lands exactly on CAR_BODY_LENGTH/2 (4.625) — the
  // flat cap plane at the car's far end — which cross-validates the whole
  // chain's datum and direction.
  //
  // With the corrected door position, zone1 (tip side of the door, 5090 mm
  // of usable flat wall once the 950 mm nose is excluded) comfortably fits
  // 4 windows, while zone3 (2740 mm, door to the far flat-cap plane) fits
  // only 2 — the reverse of what this array previously had (2 before the
  // door, 4 after), which is what produced the ~15 mm overlap this
  // reordering fixes. No individual window position has a confirmed 2D
  // anchor on this side (unlike SIDE_LAYOUT_A's window1), so each zone's
  // windows are spaced with uniform gaps as a placeholder — flagged for a
  // follow-up pass if a finer 2D reading becomes available.
  // 2026-10-09：この側の連鎖は、車端から 600 | 400（運転台脇窓） | 260 | 窓1000 |
  // 220 | 窓1000 | 70 | 窓1000 | 270 | 窓1000 | 220 | 両開き戸1420 | 270 | 窓1000 |
  // 70 | 窓1000 | 400（=6040 / 1420 / 2740）。このlocal zは第2車体の向き（前が+z）で、
  // z = 5.575 − station。
  { kind: "window", z: -3.725, width: 1.0, guardBar: true },
  { kind: "window", z: -2.655, width: 1.0, guardBar: true },
  { kind: "doubleDoor", z: -1.175, width: DOUBLE_LEAF_DOOR_WIDTH },
  { kind: "window", z: 0.255, width: 1.0 },
  { kind: "window", z: 1.525, width: 1.0, guardBar: true },
  { kind: "window", z: 2.595, width: 1.0, guardBar: true },
  { kind: "window", z: 3.815, width: 1.0, guardBar: true },
];

export function sideFeaturesFor(carIndex: number, side: -1 | 1) {
  // The plan view is point-symmetric about D-VEH-ART, not mirror-symmetric
  // about the longitudinal centre line. In either canonical side elevation,
  // the single-leaf entrance is at the left-hand cab. The physical opposite
  // side is the 180-degree plan rotation, so it swaps A/B and reverses Z.
  if (side < 0) return carIndex === 0 ? SIDE_LAYOUT_A : SIDE_LAYOUT_B;
  const opposite = carIndex === 0 ? SIDE_LAYOUT_B : SIDE_LAYOUT_A;
  return opposite.map((feature) => ({ ...feature, z: -feature.z }));
}

const SINGLE_DOOR_GLASS_HEIGHT = SIDE_DOOR_GLASS_TOP_Y - SIDE_DOOR_GLASS_BOTTOM_Y;
const SINGLE_DOOR_GLASS_CENTER_Y = (SIDE_DOOR_GLASS_TOP_Y + SIDE_DOOR_GLASS_BOTTOM_Y) / 2;
const DOUBLE_DOOR_GLASS_HEIGHT = DOUBLE_DOOR_GLASS_TOP_Y - DOUBLE_DOOR_GLASS_BOTTOM_Y;
const DOUBLE_DOOR_GLASS_CENTER_Y = (DOUBLE_DOOR_GLASS_TOP_Y + DOUBLE_DOOR_GLASS_BOTTOM_Y) / 2;

/**
 * 戸板の窓の角の半径。四隅とも同じ（2026-11-14、保存車の写真。両開きは の向かいの戸を
 * ほぼ正対で、幅の約13〜15%。片開きは の車内側で、上下とも丸く同じ大きさ）。
 * 形式図は四隅とも約0.097 m で描くが、写真の方が小さいので写真を採る（幅0.46 m で約0.06〜0.07 m）。
 * 前は上の角だけ 0.09〜0.10 m、下は直角だった（出所なし）。
 */
export const DOOR_GLASS_CORNER_RADIUS = 0.075;

export function glazingForFeature(feature: SideFeature) {
  const r = DOOR_GLASS_CORNER_RADIUS;
  if (feature.kind === "singleDoor") return [{ z: feature.z, width: SINGLE_DOOR_GLASS_WIDTH, height: SINGLE_DOOR_GLASS_HEIGHT, centerY: SINGLE_DOOR_GLASS_CENTER_Y, topRadius: r, bottomRadius: r }];
  if (feature.kind === "doubleDoor") {
    return [
      { z: feature.z - 0.35, width: DOUBLE_DOOR_GLASS_WIDTH, height: DOUBLE_DOOR_GLASS_HEIGHT, centerY: DOUBLE_DOOR_GLASS_CENTER_Y, topRadius: r, bottomRadius: r },
      { z: feature.z + 0.35, width: DOUBLE_DOOR_GLASS_WIDTH, height: DOUBLE_DOOR_GLASS_HEIGHT, centerY: DOUBLE_DOOR_GLASS_CENTER_Y, topRadius: r, bottomRadius: r },
    ];
  }
  // 客窓の開口は四隅とも角が丸い（形式図の側面図のvector、R約0.047 m。Sassy 0117・保存車）。
  return [{
    z: feature.z,
    width: feature.width,
    height: feature.kind === "pocket" ? 0.78 : SIDE_WINDOW_CLEAR_HEIGHT,
    centerY: SIDE_WINDOW_CENTER_Y,
    topRadius: SIDE_WINDOW_SASH.cornerRadius,
    bottomRadius: SIDE_WINDOW_SASH.cornerRadius,
  }];
}

export function isDoorFeature(feature: SideFeature) {
  return feature.kind === "singleDoor" || feature.kind === "doubleDoor";
}

/** 戸口の外板の開口（戸の外形）。上の両角は丸く、下は角。 */
export function doorwayForFeature(feature: SideFeature) {
  return {
    z: feature.z,
    width: feature.width,
    height: SIDE_DOOR_OUTLINE_TOP_Y - SIDE_DOOR_OUTLINE_BOTTOM_Y,
    centerY: (SIDE_DOOR_OUTLINE_TOP_Y + SIDE_DOOR_OUTLINE_BOTTOM_Y) / 2,
    topRadius: SIDE_DOOR_OUTLINE_TOP_RADIUS,
    bottomRadius: 0,
  };
}

/** せり出すステップの板の外板の穴（戸の下、戸の幅）。下の両角は丸く、上は角。しまった板がこの穴を塞ぐ。 */
export function doorStepOpeningForFeature(feature: SideFeature) {
  return {
    z: feature.z,
    width: feature.width,
    height: DOOR_STEP_PANEL.topY - DOOR_STEP_PANEL.bottomY,
    centerY: (DOOR_STEP_PANEL.topY + DOOR_STEP_PANEL.bottomY) / 2,
    topRadius: 0,
    bottomRadius: DOOR_STEP_PANEL.cornerRadius,
  };
}

/**
 * 外板に開ける穴。客窓は窓の開口、扉は戸口の全体（2026-11-02。戸板は外板と別の部品で、開けたときに
 * 戸口が抜けるように）と、その下のステップの板の穴。影の簡略形は扉もガラスの穴だけにする：戸板と
 * ステップの板は影を落とさず、簡略形が代わりに落とす。
 */
export function shellOpeningsForFeature(feature: SideFeature, detail: "full" | "shadow" = "full") {
  return isDoorFeature(feature) && detail === "full" ? [doorwayForFeature(feature), doorStepOpeningForFeature(feature)] : glazingForFeature(feature);
}
