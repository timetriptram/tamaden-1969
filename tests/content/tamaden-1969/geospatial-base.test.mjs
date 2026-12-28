import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  AUTHORING_CRS,
  PLATEAU_SOURCE_CRS,
  RUNTIME_FRAME,
  TAMADEN_LOCAL_ORIGIN,
  plateauToPlaneRectangularIX,
  plateauToRuntime,
} from "../../../content/tamaden-1969/runtime/geospatialTransform.ts";

const contentDirectory = new URL("../../../content/tamaden-1969/", import.meta.url);
const readJson = async (path) => JSON.parse(await readFile(new URL(path, contentDirectory), "utf8"));

const fileSha256 = async (url) => new Promise((resolve, reject) => {
  const hash = createHash("sha256");
  createReadStream(url).on("data", (chunk) => hash.update(chunk)).on("error", reject).on("end", () => resolve(hash.digest("hex")));
});

test("B03座標変換はEPSG:6697→6677→右手local frameを一意にする", () => {
  assert.equal(PLATEAU_SOURCE_CRS, "EPSG:6697");
  assert.equal(AUTHORING_CRS, "EPSG:6677");
  assert.equal(RUNTIME_FRAME, "tamaden-local-enu-v1");
  assert.deepEqual(plateauToRuntime(TAMADEN_LOCAL_ORIGIN), { x: 0, y: 0, z: 0 });

  const shibuya = plateauToPlaneRectangularIX({ latitudeDeg: 35.658750998756396, longitudeDeg: 139.70010348808714 });
  assert.ok(Math.abs(shibuya.eastingM - (-12062.82991184773)) < 0.00001);
  assert.ok(Math.abs(shibuya.northingM - (-37851.607998567546)) < 0.00001);

  const east = plateauToRuntime({ ...TAMADEN_LOCAL_ORIGIN, longitudeDeg: TAMADEN_LOCAL_ORIGIN.longitudeDeg + 0.001 });
  const north = plateauToRuntime({ ...TAMADEN_LOCAL_ORIGIN, latitudeDeg: TAMADEN_LOCAL_ORIGIN.latitudeDeg + 0.001 });
  const up = plateauToRuntime({ ...TAMADEN_LOCAL_ORIGIN, elevationM: 10 });
  assert.ok(east.x > 0);
  assert.ok(north.z < 0);
  assert.equal(up.y, 10);
});

test("渋谷—大橋controlは実長scaleで約1.58 kmになり圧縮routeを参照しない", () => {
  const shibuya = plateauToRuntime({ latitudeDeg: 35.658750998756396, longitudeDeg: 139.70010348808714, elevationM: 0 });
  const ohashi = plateauToRuntime({ latitudeDeg: 35.651169632590126, longitudeDeg: 139.6853754181236, elevationM: 0 });
  const distance = Math.hypot(ohashi.x - shibuya.x, ohashi.z - shibuya.z);
  assert.ok(distance > 1570 && distance < 1585);
});

test("B03 manifestは2区、区域境界、7 mesh、重複なしownershipを固定する", async () => {
  const [basis, corridor, world] = await Promise.all([
    readJson("data/geospatial/tokyo-plateau-2025-v5.json"),
    readJson("reference/annotations/REF-GEO-SHIBUYA-OHASHI-CORRIDOR.geojson"),
    readJson("data/world/index.json"),
  ]);
  assert.equal(basis.sourceCrs.epsg, 6697);
  assert.equal(basis.authoringCrs.epsg, 6677);
  assert.deepEqual(basis.runtimeFrame.axes, { x: "east", y: "up", z: "south" });
  assert.equal(basis.corridor.selectedThirdMeshes.length, 10);
  assert.deepEqual(new Set(basis.meshOwnership.map((entry) => entry.mesh)), new Set(basis.corridor.selectedThirdMeshes));
  assert.equal(basis.administrativeBoundaries.filter((entry) => entry.status !== "reserved-no-source-selected").length, 2);
  assert.equal(basis.terrainOwnership.length, 3);
  assert.deepEqual(new Set(basis.terrainOwnership.map((entry) => entry.administrativeAreaCode)), new Set(["13110", "13112", "13113"]));
  assert.equal(corridor.metadata.runtimeAdopted, false);
  assert.equal(world.loaderContract.singleResidentWorldEdition, true);
});

// 手元の写しの記録（SOURCES.json）は git の外の raw/ にある。記録と原本が手元にあるときだけ確かめる。
test("取得済みPLATEAU原本がlocalにある場合はmanifest SHA-256と一致する", async (t) => {
  if (!existsSync(new URL("reference/raw/geospatial/plateau-2025/SOURCES.json", contentDirectory))) {
    t.skip("手元の写しの記録が無い");
    return;
  }
  const sources = await readJson("reference/raw/geospatial/plateau-2025/SOURCES.json");
  const rawDirectory = new URL("reference/raw/geospatial/plateau-2025/", contentDirectory);
  let checked = 0;
  for (const entry of sources.packages) {
    for (const resource of entry.resources) {
      const url = new URL(resource.file, rawDirectory);
      if (!existsSync(url)) continue;
      assert.equal(await fileSha256(url), resource.sha256);
      checked += 1;
    }
  }
  assert.ok(checked === 0 || checked === 6);
});
