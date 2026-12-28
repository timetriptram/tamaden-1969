// 隠れた軌道の透かし（modernSightAids.ts の createTrackTrace）を、描く順と混ぜ方のとおりに重ねて確かめる。
// 建物に隠れた軌道は見せるが、透けて向こうの本物の軌道が見えている物には重ねない（重ねると、レールの脇に
// 色の違う線がもう1本出る。作者 2026-12-26）。
import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";

import { installFakeDom } from "./fakeDom.mjs";
import { loadRuntime } from "./runtimeModule.mjs";

installFakeDom();
const { createTrackTrace, installNodeSightAids } = await loadRuntime("modernSightAids.ts");
const { createSafetyZones } = await loadRuntime("safetyZones.ts");
const { mergeStaticParts } = await loadRuntime("staticPartMerge.ts");
const { STOPS } = await loadRuntime("tamadenRoute.ts");
const { BODY_MAX_HALF_WIDTH } = await loadRuntime("deha200Geometry.ts");
const { EXPRESSWAY_PHASE_ALPHA } = await loadRuntime("layers/editionLayerContext.ts");

// TSL の材質は node では動かないので、混ぜ方を持つだけの物に替える。
installNodeSightAids({
  applyVeilNodes() {},
  createEdgeLineMaterial: () => new THREE.LineBasicMaterial(),
  createFadingLineMaterial: (color) => new THREE.MeshBasicMaterial({ color }),
  NodeLine2: class extends THREE.Mesh {},
  NodeLineSegments2: class extends THREE.LineSegments {},
});

const TRACK_OFFSET_M = 1.4;
const HALF_GAUGE_M = 0.686;
const EMBEDDED_FROM_M = 400;

function traceAt(trainM) {
  const trace = createTrackTrace((d) => new THREE.Vector3(d, 0, 0), 1000, TRACK_OFFSET_M, HALF_GAUGE_M, EMBEDDED_FROM_M);
  trace.update(null, true, trainM, 1);
  return [...trace.group.children].sort((a, b) => a.renderOrder - b.renderOrder);
}

/** 不透明度 α の物に隠れた画素に、描く順に重ねる。返すのは、`picks` の名前の物の色がどれだけ画に入るか。 */
function weightOver(meshes, alpha, picks) {
  const factor = (kind, src, dst) => ({
    [THREE.ZeroFactor]: 0, [THREE.OneFactor]: 1,
    [THREE.SrcAlphaFactor]: src, [THREE.OneMinusSrcAlphaFactor]: 1 - src,
    [THREE.DstAlphaFactor]: dst, [THREE.OneMinusDstAlphaFactor]: 1 - dst,
  })[kind];
  let colour = 0;
  let dst = alpha;
  for (const { name, material: m } of meshes) {
    assert.equal(m.blending, THREE.CustomBlending, name);
    const src = m.opacity;
    // 覆いで透かす材質は、不透明度の割合のサンプルだけに描く。
    const covered = m.alphaToCoverage ? src : 1;
    const own = picks.includes(name) ? 1 : 0;
    const mixed = own * factor(m.blendSrc, src, dst) + colour * factor(m.blendDst, src, dst);
    const alphaAfter = src * factor(m.blendSrcAlpha ?? m.blendSrc, src, dst) + dst * factor(m.blendDstAlpha ?? m.blendDst, src, dst);
    colour += (mixed - colour) * covered;
    dst += (alphaAfter - dst) * covered;
  }
  return colour;
}

for (const [place, trainM, bed] of [["専用軌道", 100, "track-trace-ballast"], ["併用軌道", 600, "track-trace-paving"]]) {
  test(`${place}：不透明な建物に隠れた軌道は見え、透けた物の向こうには線を重ねない`, () => {
    const meshes = traceAt(trainM);
    const ribbon = meshes.filter((mesh) => mesh.name.startsWith(bed));
    const head = meshes.find((mesh) => mesh.name === "track-trace-rail-head");
    assert.ok(ribbon.length && head, `${place} の透かしが組めていない`);
    const pixel = [...ribbon, head].sort((a, b) => a.renderOrder - b.renderOrder);

    assert.ok(weightOver(pixel, 1, [head.name]) > 0.95, "隠れたレールの頭が出ない");
    assert.ok(weightOver(ribbon, 1, [bed]) > 0.4, "隠れた軌道の地が出ない");
    // 首都高の取付（いつも半透明）、近づいて透けた棟、その途中。
    for (const alpha of [0.16, EXPRESSWAY_PHASE_ALPHA, 0.45]) {
      const rail = weightOver(pixel, alpha, [head.name]);
      assert.ok(rail < 0.05, `不透明度 ${alpha} の物の向こうに、レールの線が ${rail.toFixed(3)} 出る`);
      assert.ok(weightOver(ribbon, alpha, [bed]) < 0.05, `不透明度 ${alpha} の物の向こうに、軌道の地が重なる`);
    }
  });
}

test("隠れた軌道は、見えている面に描かず、奥行きも書かない", () => {
  for (const { name, material } of [...traceAt(100), ...traceAt(600)]) {
    assert.equal(material.depthFunc, THREE.GreaterDepth, name);
    assert.equal(material.depthWrite, false, name);
  }
});

test("安全地帯の標識・柱・縁石には、向こうの軌道を重ねない", () => {
  // 不透明なので、軌道の線より先に描くと、建物と同じに透かされる（作者 2026-12-29、上通の V の標識）。
  const islands = createSafetyZones(STOPS, BODY_MAX_HALF_WIDTH, "islands");
  mergeStaticParts(islands, Infinity); // createScene と同じく、まとめたあとの順を見る。
  const lastTrace = Math.max(...[...traceAt(100), ...traceAt(600)].map((mesh) => mesh.renderOrder));
  const early = [];
  islands.traverse((part) => { if (part.isMesh && part.renderOrder <= lastTrace) early.push(part.name); });
  assert.deepEqual(early, []);
});

test("軌道の帯は、AO に透ける面と伝える印を消さない", () => {
  // 場面の法線の α に不透明度を書き、1を割る所には AO を掛けない（nodePostProcessing.ts の aoDepth）。
  for (const { name, material } of [...traceAt(100), ...traceAt(600)].filter((mesh) => !mesh.name.includes("-rail-"))) {
    assert.ok(material.opacity < 1, `${name} の不透明度が ${material.opacity}`);
  }
});
