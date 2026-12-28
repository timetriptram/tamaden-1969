// three（r185）は、組んだシェーダを使い回す鍵を元の材質の上で作り、元の材質に置いたノードは中身に
// よらず `{}` と数える。nodeMaterialHooks.ts の差し込みは、その鍵へ差し込みの中身を足す。足さないと、
// 首都高の桁が先に組んだ路面のシェーダで描かれ、視線の筒で抜けなかった（2026-12-01）。
import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { loadRuntime } from "./runtimeModule.mjs";

const hooks = await loadRuntime("nodeMaterialHooks.ts");

const holder = (value) => ({ value });
function portalUniforms() {
  return {
    portalEye: holder(new THREE.Vector3()),
    portalCentre: holder(new THREE.Vector3()),
    portalRadiusM: holder(9),
    portalFeatherM: holder(6.75),
    portalTrainFront: holder(new THREE.Vector3()),
    portalTrainRear: holder(new THREE.Vector3()),
    portalMinAlpha: holder(0.16),
    portalEnabled: holder(1),
    portalSightEnabled: holder(1),
  };
}
const deckFade = (u) => ({ minAlpha: u.portalMinAlpha, rimAlpha: 0.2, backFaceAlpha: 1, sightOnly: true, maxAlpha: 1 });
/** 桁の床（createScene の withPortalFade）と路面（applyTrainFootprintCutNodes）は、旗の同じ材質。 */
const plain = () => new THREE.MeshStandardMaterial({ color: 0x808080, roughness: 0.9 });

test("差し込みの違う材質は、旗が同じでもシェーダの鍵が違う", () => {
  const u = portalUniforms();
  const deck = plain();
  const road = plain();
  assert.equal(deck.customProgramCacheKey(), road.customProgramCacheKey());
  hooks.applyPortalFadeNodes(deck, u, deckFade(u));
  hooks.applyTrainFootprintCutNodes(road, u, { halfWidthM: 1.25, aboveRailM: 0.45 });
  assert.notEqual(deck.customProgramCacheKey(), road.customProgramCacheKey());
});

test("同じ差し込みを同じ値で掛けた材質は、鍵が同じで、シェーダを使い回せる", () => {
  const u = portalUniforms();
  const floor = plain();
  const wall = new THREE.MeshStandardMaterial({ color: 0xcfd6dc, roughness: 0.6 });
  hooks.applyPortalFadeNodes(floor, u, deckFade(u));
  hooks.applyPortalFadeNodes(wall, u, deckFade(u));
  assert.equal(floor.customProgramCacheKey(), wall.customProgramCacheKey());
});

test("シェーダに焼く値が違えば、同じ差し込みでも鍵が違う", () => {
  const u = portalUniforms();
  const keep = plain();
  const phase = plain();
  hooks.applyPortalFadeNodes(keep, u, deckFade(u));
  hooks.applyPortalFadeNodes(phase, u, { ...deckFade(u), maxAlpha: 0.28 });
  assert.notEqual(keep.customProgramCacheKey(), phase.customProgramCacheKey());
});

test("重ねた差し込みは、重ねた順のまま鍵に入る", () => {
  const u = portalUniforms();
  const once = plain();
  const twice = plain();
  hooks.applyTrainFootprintCutNodes(once, u, { halfWidthM: 1.25, aboveRailM: 0.45 });
  hooks.applyTrainFootprintCutNodes(twice, u, { halfWidthM: 1.25, aboveRailM: 0.45 });
  hooks.applyPortalFadeNodes(twice, u, deckFade(u));
  assert.notEqual(once.customProgramCacheKey(), twice.customProgramCacheKey());
});
