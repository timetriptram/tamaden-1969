import { test } from "node:test";
import assert from "node:assert/strict";
import {
  NOSE_LOWER_RADIUS,
  cabQuarterWindowCorners,
  isInsideCabQuarterWindow,
} from "../../../content/tamaden-1969/runtime/deha200Geometry.ts";
import { CAR_BODY_LENGTH, glazingForFeature, sideFeaturesFor } from "../../../content/tamaden-1969/runtime/deha200SideLayout.ts";
import { installFakeDom } from "./fakeDom.mjs";
import { loadRuntime } from "./runtimeModule.mjs";

// D-VEH-END (the nose tip) sits NOSE_LOWER_RADIUS ahead of the flat-shell
// cap plane at facing*CAR_BODY_LENGTH/2. Mirrors TrainSimulator.tsx's noseZ.
function noseTipZ(carBodyLength, facing) {
  return facing * carBodyLength / 2 + facing * NOSE_LOWER_RADIUS;
}

// This test does not re-implement TrainSimulator.tsx's cab-end layout by
// hand (that duplicate would silently drift from the real source, which is
// exactly how the door/quarter-window mismatches this file guards against
// went unnoticed). SIDE_LAYOUT_A/B, sideFeaturesFor and glazingForFeature
// live in deha200SideLayout.ts and are imported as-is, so these assertions
// run against the literal code that ships.
// 外板の頂点は createEggBodyGeometry を呼んで、本物を使う（以前は刻み方を手で写し、
// 写しが本物とずれないことを本文の照合で守っていた）。
installFakeDom();
const { createEggBodyGeometry } = await loadRuntime("deha200Body.ts");

test("SIDE_LAYOUT_A/Bが既知の実装値と一致する(乖離検知)", () => {
  assert.equal(CAR_BODY_LENGTH, 9.25);
  const carZeroLeft = sideFeaturesFor(0, -1);
  assert.equal(carZeroLeft[0].kind, "singleDoor");
  assert.equal(carZeroLeft.length, 7);
});

/** 第1車体（carIndex 0）の外板の、高さ yMin〜yMax の頂点。 */
function cabEndVertices(yMin, yMax) {
  const position = createEggBodyGeometry(CAR_BODY_LENGTH, 0).getAttribute("position");
  const vertices = [];
  for (let index = 0; index < position.count; index += 1) {
    const y = position.getY(index);
    if (y >= yMin && y <= yMax) vertices.push({ x: position.getX(index), y, z: position.getZ(index) });
  }
  return vertices;
}

test("先頭側カットアウトは、実際に生成される頂点でシェルが届く範囲を超えない(隙間の作りバグを検知)", () => {
  const facing = -1; // car index 0
  const tipZ = noseTipZ(CAR_BODY_LENGTH, facing);
  const corners = cabQuarterWindowCorners();
  const yMin = Math.min(...corners.map((c) => c.y));
  const yMax = Math.max(...corners.map((c) => c.y));
  const vertices = cabEndVertices(yMin - 0.05, yMax + 0.05);
  assert.ok(vertices.length > 50, `expected many candidate vertices near the cab end, got ${vertices.length}`);

  const cut = vertices
    .map((v) => ({ inset: facing * (tipZ - v.z), y: v.y }))
    .filter((p) => isInsideCabQuarterWindow(p.inset, p.y));
  assert.ok(cut.length > 10, `expected real mesh vertices to fall inside the cab quarter-light cutout, got ${cut.length} (geometry may not reach far enough forward)`);

  // FIXED (2026-08-17, was KNOWN OPEN ISSUE since 2026-08-13): the taper
  // rings shrink the cross-section's own lateral extent toward the tip, so
  // real vertices now reach noseSurfaceDepthAt's interior instead of always
  // sampling its boundary value (which was 0 through this whole height band,
  // truncating the opening at ~0.85-0.95 m). With 32 taper rings the closest
  // reachable inset lands within ~35 mm of the polygon's own 0.6 m front
  // edge — tightening this bound further just means adding more rings.
  const minInsetReached = Math.min(...cut.map((p) => p.inset));
  assert.ok(minInsetReached < 0.65,
    `closest reachable inset was ${minInsetReached.toFixed(3)} m — expected the taper to reach near the quarter-light's 0.6 m front edge`);
});

test("先頭側のドア・客窓・三角窓は隣同士で重ならない(Z方向の間隔を実測)", () => {
  const facing = -1;
  const carZeroLeft = sideFeaturesFor(0, -1);
  const doorAndWindowCutouts = carZeroLeft.flatMap(glazingForFeature).map((cutout) => ({
    label: `${cutout.z}`,
    front: cutout.z - cutout.width / 2,
    rear: cutout.z + cutout.width / 2,
  }));
  const quarterRearInset = Math.max(...cabQuarterWindowCorners().map((c) => c.inset));
  const quarterRearZ = noseTipZ(CAR_BODY_LENGTH, facing) - facing * quarterRearInset;
  const allEdges = [{ label: "cab-quarter-light", front: NaN, rear: quarterRearZ }, ...doorAndWindowCutouts].sort((a, b) => a.rear - b.rear);

  const gaps = [];
  for (let index = 1; index < allEdges.length; index += 1) {
    const gap = allEdges[index].front - allEdges[index - 1].rear;
    gaps.push({ between: `${allEdges[index - 1].label} -> ${allEdges[index].label}`, gapMm: Math.round(gap * 1000) });
  }
  console.log("cab-end gaps (mm):", JSON.stringify(gaps, null, 2));
  const negative = gaps.filter((g) => g.gapMm < 0);
  assert.deepEqual(negative, [], `overlapping cutouts found: ${JSON.stringify(negative)}`);
});

test("三角窓・ドアはD-VEH-END基準の2D再測定値(2026-08-13)と一致する", () => {
  const facing = -1;
  const tipZ = noseTipZ(CAR_BODY_LENGTH, facing);
  const mmFromTip = (z) => Math.round(facing * (tipZ - z) * 1000);

  const [frontCorner, , rearCorner] = cabQuarterWindowCorners();
  assert.equal(mmFromTip(tipZ - facing * frontCorner.inset), 600, "quarter-light front edge");
  assert.equal(mmFromTip(tipZ - facing * rearCorner.inset), 1000, "quarter-light rear edge");

  const carZeroLeft = sideFeaturesFor(0, -1);
  const door = carZeroLeft.find((feature) => feature.kind === "singleDoor");
  const doorLeadingZ = door.z - door.width / 2; // full 1.06 m leaf, not the narrower glazing cutout
  assert.equal(mmFromTip(doorLeadingZ), 1200, "single door leading edge (full leaf width)");

  // windows 1-4 and the double door (2026-08-14 2D re-check, same plan-view
  // dimension chain): window1's leading edge matches the door's own
  // trailing edge (1200 + 1060 = 2260 mm) plus the chain's next 220 mm
  // segment; windows 2-4 follow the chain's four repeated 1000 mm bay
  // pitch from there; the double door's zone is anchored by its 1420 mm
  // width matching DOUBLE_LEAF_DOOR_WIDTH exactly. window5 is not
  // independently confirmed against a finer 2D subdivision (SIDE_LAYOUT_A
  // comment has the full derivation).
  const [, window1, window2, window3, window4, doubleDoor] = carZeroLeft;
  assert.equal(window1.kind, "window");
  assert.equal(mmFromTip(window1.z - window1.width / 2), 2480, "window1 leading edge");
  // 2026-10-09：連鎖の4850 mmは 220 | 1000 | 70 | 1000 | 270 | 1000 | 70 | 1000 | 220。
  // 窓は1000 mmの2枚組（組の中70 mm、組の間270 mm）で、等ピッチではない。
  assert.equal(mmFromTip(window2.z - window2.width / 2), 3550, "window2 leading edge");
  assert.equal(mmFromTip(window3.z - window3.width / 2), 4820, "window3 leading edge");
  assert.equal(mmFromTip(window4.z - window4.width / 2), 5890, "window4 leading edge");
  assert.equal(mmFromTip(window4.z + window4.width / 2), 6890, "window4 trailing edge (220 mm before the double door)");
  for (const windowFeature of [window1, window2, window3, window4]) assert.equal(windowFeature.width, 1.0);
  assert.equal(doubleDoor.kind, "doubleDoor");
  assert.equal(mmFromTip(doubleDoor.z - doubleDoor.width / 2), 7110, "double door leading edge");
});
