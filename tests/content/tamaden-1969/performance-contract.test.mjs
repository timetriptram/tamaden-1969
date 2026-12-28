import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { gzipSync } from "node:zlib";


const contentDirectory = new URL("../../../content/tamaden-1969/", import.meta.url);

async function fixture() {
  return { budget: JSON.parse(await readFile(new URL("data/performance/basic-performance-budget.json", contentDirectory), "utf8")) };
}

test("B10 budgetはproduction計測と30分soakを必須にする", async () => {
  const { budget } = await fixture();
  assert.equal(budget.buildProfile, "production");
  assert.equal(budget.measurementProtocol.soakMinutes, 30);
  assert.equal(budget.measurementProtocol.rejectDevelopmentServerFps, true);
  assert.deepEqual(budget.measurementProtocol.cameraModes, ["cab", "follow", "map"]);
  assert.equal(budget.approval.productionMeasurement, "pending");
});

test("対象viewportごとにFPS・1% low・描画上限を持つ", async () => {
  const { budget } = await fixture();
  assert.deepEqual(budget.profiles.map(({ id }) => id), ["desktop-high-reference", "narrow-high-reference"]);
  budget.profiles.forEach((profile) => {
    assert.ok(profile.minimumAverageFps >= 24);
    assert.ok(profile.minimumOnePercentLowFps >= 16);
    assert.ok(profile.maximumDrawCalls <= 2000);
    // 転送量はprofileではなくtransferBudgetが持つ（maximumClientChunkGzipBytes は
    // chunk 1本しか見ていなかったので廃止した）。
    assert.equal(profile.maximumClientChunkGzipBytes, undefined);
  });
});

test("架線設備は個別Meshでなく4種のInstancedMeshへ統合する", async () => {
  const { budget } = await fixture();
  assert.equal(budget.implementation.overheadRendering, "four-instanced-draws");
  // 架線は contactLine.ts（2026-10-20、スパン線式に作り直した）。柱・電線・碍子・金具の4種。
  const { createContactLine } = await import("../../../content/tamaden-1969/runtime/contactLine.ts");
  const THREE = await import("three");
  const parent = new THREE.Group();
  const stats = createContactLine(parent, new THREE.MeshBasicMaterial(), {
    pointAt: (d, lateral) => new THREE.Vector3(lateral, 0, d),
    fromM: 0, toM: 300, trackOffsetsM: [-1.6, 1.6], poleOffsetAt: () => 11, railTopY: 0.025,
  });
  assert.equal(stats.drawCalls, 4);
  assert.equal(parent.children.length, 4);
  assert.ok(parent.children.every((mesh) => mesh.isInstancedMesh));
});

test("soakはcontext loss・error・camera誤差・heap増加を判定する", async () => {
  const { budget } = await fixture();
  const acceptance = budget.stabilityAcceptance;
  assert.equal(acceptance.maximumWebglContextLosses, 0);
  assert.equal(acceptance.maximumUnhandledErrors, 0);
  assert.ok(acceptance.maximumCameraPoseErrorM <= 0.02);
  assert.ok(acceptance.maximumHeapGrowthPercentAfterWarmup <= 15);
  assert.equal(acceptance.requiresVisualEvidenceAtEveryRouteAnchor, true);
});

test("転送予算はchunkとfetchされるpackageを合わせて測る", async () => {
  const { budget } = await fixture();
  const transfer = budget.transferBudget;
  assert.ok(transfer.tiers.vendorAndApp.baselineGzipBytes > 0);
  // 2026-10-28 作者承認：転送は律速にしない。上限は「回線で待つ時間がシーンを組む
  // CPUの時間を超えない」ところで、計測した起動時間と回線のプロファイルから導く。
  assert.equal(transfer.approval.thresholds, "approved-by-author-2026-10-28");
  assert.ok(transfer.tiers.vendorAndApp.maxGzipBytes > transfer.tiers.vendorAndApp.baselineGzipBytes);
  assert.ok(transfer.tiers.contentInitial.maxGzipBytes > 0);
  assert.ok(transfer.networkProfiles.some(({ id }) => id === "mobile-4g"));
  assert.ok(transfer.loadMeasurements.rows.length > 0 && transfer.renderingMeasurements.summary.triangles);
  // 上限まで読んでも、4Gで回線が足す時間はスマホ相当のCPUで組む時間より短い。
  const total = transfer.tiers.vendorAndApp.maxGzipBytes + transfer.tiers.contentInitial.maxGzipBytes;
  const mobile = transfer.networkProfiles.find(({ id }) => id === "mobile-4g");
  const cpuReady = transfer.loadMeasurements.rows.find(({ condition }) => condition.includes("CPU×4、回線なし")).readyS;
  assert.ok((total * 8) / (mobile.downMbps * 1e6) < cpuReady, `${total} byte`);

  for (const [id, edition] of Object.entries(transfer.editions)) {
    const packageSum = Object.values(edition.packageBaselinesGzipBytes).reduce((a, b) => a + b, 0);
    assert.equal(packageSum, edition.contentInitialGzipBytes, `${id}: packageの基準線の合計がcontentInitialと合わない`);
    assert.equal(
      edition.totalBaselineGzipBytes,
      transfer.tiers.vendorAndApp.baselineGzipBytes + edition.contentInitialGzipBytes,
      `${id}: 合計の基準線がchunk+contentと合わない`,
    );
  }
});

test("productionの実転送は承認した上限を超えていない", async () => {
  const { budget } = await fixture();
  const transfer = budget.transferBudget;

  const chunksDirectory = new URL("../../../dist/client/_next/static/chunks/", import.meta.url);
  let chunkBytes = 0;
  for (const name of await readdir(chunksDirectory)) {
    chunkBytes += gzipSync(await readFile(new URL(name, chunksDirectory))).byteLength;
  }
  assert.ok(
    chunkBytes <= transfer.tiers.vendorAndApp.maxGzipBytes,
    `初期chunk ${chunkBytes} > 上限 ${transfer.tiers.vendorAndApp.maxGzipBytes}`,
  );

  const publicDirectory = new URL("../../../public/tamaden-1969/", import.meta.url);
  for (const [id, edition] of Object.entries(transfer.editions)) {
    let contentBytes = 0;
    for (const name of Object.keys(edition.packageBaselinesGzipBytes)) {
      contentBytes += gzipSync(await readFile(new URL(name, publicDirectory))).byteLength;
    }
    assert.ok(
      contentBytes <= transfer.tiers.contentInitial.maxGzipBytes,
      `${id}: content ${contentBytes} > 上限 ${transfer.tiers.contentInitial.maxGzipBytes}`,
    );
  }
});
