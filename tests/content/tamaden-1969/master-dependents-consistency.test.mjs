import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";

import { enuFromGeo, routeReferenceFor } from "../../../content/tamaden-1969/runtime/worldPlacement.ts";

const contentDirectory = new URL("../../../content/tamaden-1969/", import.meta.url);
const worldDirectory = new URL("data/world/", contentDirectory);

async function readJsonFiles(directoryUrl) {
  const entries = await readdir(directoryUrl);
  const files = entries.filter((name) => name.endsWith(".json") && name !== "index.json");
  return Promise.all(
    files.map(async (name) => ({
      name,
      data: JSON.parse(await readFile(new URL(name, directoryUrl), "utf8")),
    })),
  );
}

/** Every `placement` object anywhere in a world file, with a path for messages. */
function collectPlacements(node, path = "") {
  const found = [];
  if (Array.isArray(node)) {
    node.forEach((item, index) => found.push(...collectPlacements(item, `${path}[${index}]`)));
    return found;
  }
  if (!node || typeof node !== "object") return found;
  for (const [key, value] of Object.entries(node)) {
    const here = path ? `${path}.${key}` : key;
    if (key === "placement" && value && typeof value === "object") {
      found.push({ path: here, placement: value, owner: node });
      continue;
    }
    found.push(...collectPlacements(value, here));
  }
  return found;
}

// B12より前、このtestは「routeが再較正されたのにworld側のdistanceM anchorが追随
// していない」状態をrouteDependency.recalibrationPendingで検出していた。B12で
// 座標系そのものを絶対座標へ移したため、その乖離は原理的に起きなくなった
// （routeを引き直しても建物・横道は動かない）。
//
// ただし「検出したい嘘」が消えたわけではなく、対象が入れ替わった:
//   旧: routeが動いたのにworldが追随していないのを黙っている
//   新: 航空写真的裏付けがまだ無い凍結座標を、実測値であるかのように見せる
// このtestは後者を機械的に検出する契約へ書き換えたものである。
test("data/world配下の全fileはabsolute-placement契約を自己申告する", async () => {
  const worldFiles = await readJsonFiles(worldDirectory);
  assert.ok(worldFiles.length > 0, "data/world配下にfileが見つからない");
  for (const { name, data } of worldFiles) {
    assert.ok(data.routeId, `${name}: routeIdが必須`);
    assert.ok(data.routeDependency, `${name}: routeDependencyが必須`);
    assert.equal(
      data.routeDependency.contract,
      "absolute-placement-v1",
      `${name}: routeDependency.contractは"absolute-placement-v1"であること`,
    );
    assert.ok(
      typeof data.routeDependency.note === "string" && data.routeDependency.note.trim().length > 0,
      `${name}: 座標系の扱い（どれが絶対座標で、どれがroute追従か）をnoteへ明記する`,
    );
    assert.ok(
      !("recalibrationPending" in data.routeDependency),
      `${name}: recalibrationPendingはB12で廃止。route全長との突き合わせによる再較正はもう存在しない`,
    );
  }
});

test("route相対anchorへの逆戻りを禁止する", async () => {
  const worldFiles = await readJsonFiles(worldDirectory);
  for (const { name, data } of worldFiles) {
    for (const asset of data.assets ?? []) {
      assert.ok(
        !asset.anchor,
        `${name}: asset "${asset.id}" がroute相対のanchorを持っている。位置はplacement（絶対local-ENU）で書く。旧anchorの記録が要るならlegacyAnchorへ`,
      );
      assert.ok(
        asset.placement,
        `${name}: asset "${asset.id}" にplacementが無い`,
      );
    }
  }
});

test("placementは有効な絶対座標を持ち、geoがx/zと一致する", async () => {
  const worldFiles = await readJsonFiles(worldDirectory);
  let checked = 0;
  for (const { name, data } of worldFiles) {
    for (const { path, placement } of collectPlacements(data)) {
      const where = `${name}:${path}`;
      assert.equal(placement.frame, "tamaden-local-enu-v1", `${where}: frameが不正`);
      assert.ok(Number.isFinite(placement.x) && Number.isFinite(placement.z), `${where}: x/zが有限値でない`);
      assert.ok(
        placement.headingDeg >= 0 && placement.headingDeg < 360,
        `${where}: headingDegは[0,360)へ正規化する（実際: ${placement.headingDeg}）`,
      );
      // geoはx/zからの派生値。手編集で片方だけ書き換えると静かに食い違うので、
      // 往復させて一致を確認する。0.05mは記録桁（緯度経度7桁≒11mm）由来の余裕。
      const fromGeo = enuFromGeo(placement.geo.latitudeDeg, placement.geo.longitudeDeg);
      const drift = Math.hypot(fromGeo.x - placement.x, fromGeo.z - placement.z);
      assert.ok(drift < 0.05, `${where}: geoとx/zが${drift.toFixed(3)}m食い違っている（どちらかを手編集した可能性）`);
      checked += 1;
    }
  }
  assert.ok(checked >= 17, `placementの検査数が少なすぎる（${checked}件）。収集ロジックが壊れていないか確認する`);
});

test("写真的裏付けの無い凍結座標は必ずlegacyAnchorで正体を明かす", async () => {
  const worldFiles = await readJsonFiles(worldDirectory);
  const frozen = [];
  for (const { name, data } of worldFiles) {
    for (const { path, placement, owner } of collectPlacements(data)) {
      assert.ok(
        // osm-copied: 1969年から位置が変わっていない鉄道の線をOSMから写したもの（作者、2026-10-30）。
        // 航空写真に重ねて確かめてあり、凍結座標ではない。
        // osm-derived: osm-copied の線から、写真と図面で測った距離だけずらして置いたもの（東横線の駅の4線）。
        // video-reconstruction: 1968年の渋谷の空撮を立体に復元し、作品の座標に重ねて読んだ形（2026-11-08）。
        // plateau-registered: 解体前の姿が残る PLATEAU の古い年度版の外形に、位置を合わせたもの（2026-12-24）。
        // photo-measured: 停留場の写真のカメラをレールから解き、建物線と写真の角の交わりで読んだもの（2026-12-24）。
        ["photo-measured", "aerial-trace", "legacy-distanceM-freeze", "terminal-datum", "route-stop-projection", "osm-copied", "osm-derived", "video-reconstruction", "plateau-registered"].includes(placement.source),
        `${name}:${path}: placement.sourceが不正（${placement.source}）`,
      );
      if (placement.source !== "legacy-distanceM-freeze") {
        assert.ok(
          !owner.legacyAnchor,
          `${name}:${path}: 再traceが済んだ（source=${placement.source}）のにlegacyAnchorが残っている。削除する`,
        );
        continue;
      }
      assert.ok(
        owner.legacyAnchor && Number.isFinite(owner.legacyAnchor.frozenAgainstRouteLengthM),
        `${name}:${path}: source=legacy-distanceM-freezeは旧anchorをlegacyAnchorへ記録する。これが無いと、写真から起こした実測座標と見分けがつかない`,
      );
      frozen.push(`${name}:${path}`);
    }
  }
  // B12 Phase 1直後は全件が凍結。Phase 2/3でaerial-traceへ置換されるたびに減る。
  assert.ok(frozen.length > 0, "凍結座標が0件。Phase 2/3が完了したならこのtestの意図を見直す");
});

test("assetのplacementはroute回廊の近傍にある", async () => {
  const worldFiles = await readJsonFiles(worldDirectory);
  for (const { name, data } of worldFiles) {
    for (const asset of data.assets ?? []) {
      const { offsetM } = routeReferenceFor(asset.placement.x, asset.placement.z);
      // 絶対座標にした以上、routeからの距離は制約ではなく観測値になる。ここでは
      // 座標系の取り違え（緯度経度をmとして書く等）だけを捕まえる粗い網とする。
      assert.ok(
        offsetM < 400,
        `${name}: asset "${asset.id}" がrouteから${offsetM.toFixed(0)}m離れている。単位・座標系の取り違えを疑う`,
      );
    }
  }
});
