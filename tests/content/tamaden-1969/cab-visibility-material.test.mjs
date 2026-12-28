import assert from "node:assert/strict";
import test from "node:test";
import {
  DEHA200_MATERIAL_CONTRACT,
  isCabGlassOpticallyClear,
} from "../../../content/tamaden-1969/runtime/deha200Materials.ts";

test("外装・暫定内装・ガラスのface責務を分離する", () => {
  assert.equal(DEHA200_MATERIAL_CONTRACT.bodyExterior.faceMode, "front");
  assert.equal(DEHA200_MATERIAL_CONTRACT.bodyExterior.alphaMode, "opaque");
  assert.equal(DEHA200_MATERIAL_CONTRACT.cabInteriorPlaceholder.faceMode, "back");
  assert.equal(DEHA200_MATERIAL_CONTRACT.cabInteriorPlaceholder.provisional, true);
  assert.equal(DEHA200_MATERIAL_CONTRACT.frontGlass.faceMode, "front");
  assert.equal(DEHA200_MATERIAL_CONTRACT.sideGlass.faceMode, "front");
});

test("前面ガラスは単面物理透過の光学契約を満たす", () => {
  const glass = DEHA200_MATERIAL_CONTRACT.frontGlass;
  assert.equal(glass.alphaMode, "transmission");
  assert.equal(glass.opacity, 1);
  assert.ok(glass.transmission >= 0.85);
  assert.ok(glass.thickness > 0);
  assert.equal(glass.depthWrite, true);
  assert.equal(isCabGlassOpticallyClear(glass), true);
});

test("旧設定に相当する高alpha・低transmission・DoubleSideを不合格にする", () => {
  const broken = {
    ...DEHA200_MATERIAL_CONTRACT.frontGlass,
    faceMode: "double",
    alphaMode: "opaque",
    opacity: 0.72,
    transmission: 0.018,
    depthWrite: false,
  };
  assert.equal(isCabGlassOpticallyClear(broken), false);
});
