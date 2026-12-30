// ハチ公前の広場（data/world/hachiko-plaza-1969.json）の配置の約束。
// 写真と空撮から読んだ関係（像は池の中心線の上で池を向く、池も小屋も玉電ビルと平行、物は舗装の上で
// たがいに重ならない）が、値を直しても保たれることを確かめる。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { decodeStreetSurfaceMesh, makeTerrainPlaneSampler } from "../../../content/tamaden-1969/runtime/corridorFabric.ts";
import { landmarkOutlines } from "../../../content/tamaden-1969/scripts/lib/layer-a-outlines.mjs";

const read = (path) => JSON.parse(readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8"));
const plaza = read("content/tamaden-1969/data/world/hachiko-plaza-1969.json");

// 方位（0 が北＝−z、90 が東＝+x）の向きと、その右手。
const axes = (headingDeg) => {
  const t = (headingDeg * Math.PI) / 180;
  return { north: [Math.sin(t), -Math.cos(t)], east: [Math.cos(t), Math.sin(t)] };
};
/** 中心・方位・間口・奥行きの長方形の4隅。 */
const rectangle = (x, z, headingDeg, width, depth) => {
  const { north, east } = axes(headingDeg);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([e, n]) => [
    x + (e * width * east[0] + n * depth * north[0]) / 2,
    z + (e * width * east[1] + n * depth * north[1]) / 2,
  ]);
};
/** 2つの向きが平行か（逆向きも平行とみる）。角度の差を返す。 */
const askew = (a, b) => Math.abs(((((a - b) % 180) + 270) % 180) - 90);
/** 凸な多角形どうしが離れているか（分ける線を辺の向きから探す）。 */
const apart = (a, b) => [a, b].some((ring) => ring.some(([x, z], i) => {
  const [nx, nz] = [ring[(i + 1) % ring.length][1] - z, x - ring[(i + 1) % ring.length][0]];
  const span = (points) => points.map(([px, pz]) => px * nx + pz * nz);
  const [sa, sb] = [span(a), span(b)];
  return Math.max(...sa) <= Math.min(...sb) + 1e-6 || Math.max(...sb) <= Math.min(...sa) + 1e-6;
}));

const { pond, mallEntrance, northBox, stairShelter, pedestal, statueFloor, stele, planterWall, ringPlanters, lamps } = plaza;
/** 像の台の中心から東・南への範囲で書いた長方形の4隅。 */
const inCourt = ([west, east], [front, rear]) => {
  const { north, east: right } = axes(pedestal.facingDeg);
  const [e, s] = [(west + east) / 2, (front + rear) / 2];
  return rectangle(pedestal.x + e * right[0] - s * north[0], pedestal.z + e * right[1] - s * north[1], pedestal.facingDeg, east - west, rear - front);
};
const footprintOf = ({ x, z, headingDeg, sizeM }) => rectangle(x, z, headingDeg, ...sizeM);
const things = [
  ["池", rectangle(pond.x, pond.z, pond.headingDeg, ...pond.sizeM)],
  ["像の石の床", inCourt(statueFloor.eastM, statueFloor.southM)],
  ["西の植え込み", inCourt(planterWall.westBoxEastM, [planterWall.frontSouthM, planterWall.rearSouthM])],
  ["東の植え込み", inCourt(planterWall.eastBoxEastM, [planterWall.frontSouthM, planterWall.rearSouthM])],
  ["奥の植え込み", inCourt([planterWall.westBoxEastM[1], planterWall.eastBoxEastM[0]], [planterWall.recessSouthM, planterWall.rearSouthM])],
  ...ringPlanters.centres.map(([x, z], i) => [`鉢${i + 1}`, rectangle(x, z, pond.headingDeg, ringPlanters.outerDiameterM, ringPlanters.outerDiameterM)]),
  ["地下商店街の入口", footprintOf(mallEntrance)],
  ["北の棟", footprintOf(northBox)],
  ["階段の上屋", footprintOf(stairShelter)],
];

test("像の台は池の南北の中心線の上にあり、池越しに北を向く", () => {
  const { north, east } = axes(pond.headingDeg);
  const [dx, dz] = [pedestal.x - pond.x, pedestal.z - pond.z];
  assert.ok(dx * north[0] + dz * north[1] < -pond.sizeM[1] / 2, "台は池の南の縁より南");
  // 写真4枚を同時に解いた、池と台の相対の誤差が ±0.15 m。
  assert.ok(Math.abs(dx * east[0] + dz * east[1]) <= 0.3, "台が中心線から外れている");
  assert.ok(askew(pedestal.facingDeg, pond.headingDeg) <= 2, "台が池と平行でない");
});

test("像の台と碑は石の床の上にあり、たがいに当たらず、碑は植え込みより低い", () => {
  const [halfWidth, halfDepth] = [pedestal.sizeM[0] / 2, pedestal.sizeM[1] / 2];
  const lean = Math.tan((stele.leanDeg * Math.PI) / 180);
  assert.ok(statueFloor.eastM[0] < -halfWidth && halfWidth < statueFloor.eastM[1], "台が床の東西からはみ出す");
  assert.ok(statueFloor.southM[0] < -halfDepth, "台の前に床が残らない");
  assert.ok(statueFloor.eastM[0] <= stele.eastM[0] && stele.eastM[1] <= statueFloor.eastM[1], "碑が床の東西からはみ出す");
  assert.ok(stele.faceSouthM > halfDepth, "碑が台に当たる");
  // 後ろへ寝た板の背が、笠石の高さで奥の壁に食い込まない。
  const backAtCoping = stele.faceSouthM + (planterWall.heightM - stele.bottomM) * lean + stele.thicknessM / Math.cos(Math.atan(lean));
  assert.ok(backAtCoping <= planterWall.recessSouthM, "碑が奥の壁に食い込む");
  assert.ok(stele.topM < planterWall.hedgeTopM);
});

test("池と小屋は、玉電ビルの北の面と平行に置く", () => {
  const { ring } = landmarkOutlines().find(({ id }) => id === "shibuya-tamaden-building");
  // 広場に向く長い辺。
  const sides = ring.map(([x, z], i) => {
    const [bx, bz] = ring[(i + 1) % ring.length];
    return { length: Math.hypot(bx - x, bz - z), bearing: (Math.atan2(bx - x, z - bz) * 180) / Math.PI, z: (z + bz) / 2 };
  }).filter(({ length }) => length > 30).sort((a, b) => a.z - b.z);
  const face = sides[0].bearing - 90;
  for (const [name, heading] of [["池", pond.headingDeg], ["地下商店街の入口", mallEntrance.headingDeg], ["北の棟", northBox.headingDeg], ["階段の上屋", stairShelter.headingDeg]]) {
    assert.ok(askew(heading, face) <= 2, `${name} の向き ${heading}° が、北の面 ${face.toFixed(1)}° と平行でない`);
  }
});

test("広場の物は、たがいに重ならない", () => {
  for (let i = 0; i < things.length; i += 1) {
    for (let j = i + 1; j < things.length; j += 1) assert.ok(apart(things[i][1], things[j][1]), `${things[i][0]}と${things[j][0]}が重なる`);
  }
});

test("広場の物は、玉電ビルの外で、舗装の面の上にある（車道に出ない）", () => {
  const { ring } = landmarkOutlines().find(({ id }) => id === "shibuya-tamaden-building");
  const triangles = (part) => read("public/tamaden-1969/historical/surface-index.json").tiles.slice(0, 2).flatMap(({ path }) => {
    const { xz, tri } = decodeStreetSurfaceMesh(read(`public/tamaden-1969/historical/${path}`)[part]);
    return Array.from({ length: tri.length / 3 }, (_, t) => [0, 1, 2].map((k) => [xz[tri[t * 3 + k] * 2], xz[tri[t * 3 + k] * 2 + 1]]));
  });
  const paving = triangles("footway");
  const roadway = triangles("road");
  const inside = (corners, x, z) => {
    const turns = corners.map(([ax, az], i) => {
      const [bx, bz] = corners[(i + 1) % corners.length];
      return (bx - ax) * (z - az) - (bz - az) * (x - ax);
    });
    return turns.every((t) => t >= -1e-6) || turns.every((t) => t <= 1e-6);
  };
  const crossesBuilding = ([x, z]) => {
    let hit = false;
    ring.forEach(([ax, az], i) => {
      const [bx, bz] = ring[(i + 1) % ring.length];
      if ((az > z) !== (bz > z) && x < ((bx - ax) * (z - az)) / (bz - az) + ax) hit = !hit;
    });
    return hit;
  };
  for (const [name, corners] of [...things, ...lamps.posts.map(({ x, z }, i) => [`街灯${i + 1}`, [[x, z]]])]) {
    for (const [x, z] of corners) {
      const at = `${name}の (${x.toFixed(1)}, ${z.toFixed(1)})`;
      assert.ok(paving.some((t) => inside(t, x, z)), `${at} が舗装の外`);
      assert.ok(!roadway.some((t) => inside(t, x, z)), `${at} が車道の上`);
      assert.ok(!crossesBuilding([x, z]), `${at} が玉電ビルの中`);
    }
  }
});

test("噴水のしぶきは透けているので、描画ループが影を落とす物をそろえても、影を落とさない", async () => {
  const { loadRuntime } = await import("./runtimeModule.mjs");
  const { buildHachikoPlaza1969 } = await loadRuntime("sites/hachikoPlaza1969.ts");
  const { syncShadowCasters } = await loadRuntime("renderPipeline.ts");
  const group = buildHachikoPlaza1969(() => 0);
  syncShadowCasters(group);
  const casts = (name) => group.getObjectByName(name).castShadow;
  assert.equal(casts("hachiko-plaza-fountain-spray"), false);
  assert.equal(casts("hachiko-plaza-matte"), true);
});

/** 実際の舗装の高さで広場を組む。 */
const buildOnPaving = async () => {
  const { loadRuntime } = await import("./runtimeModule.mjs");
  const { buildHachikoPlaza1969 } = await loadRuntime("sites/hachikoPlaza1969.ts");
  const planeAt = makeTerrainPlaneSampler(read("public/tamaden-1969/corridor-runtime-v1.json").heightGrid);
  const pavingAt = (x, z) => planeAt(x, z) + 0.24;
  const group = buildHachikoPlaza1969(pavingAt);
  group.updateMatrixWorld(true);
  const pointsOf = (name) => {
    const { position } = group.getObjectByName(name).geometry.attributes;
    return Array.from({ length: position.count }, (_, v) => [position.getX(v), position.getY(v), position.getZ(v)]);
  };
  return { pavingAt, pointsOf };
};

test("地面に着く物は、舗装の高低があっても、どの隅も足元が浮かない", async () => {
  const { pavingAt, pointsOf } = await buildOnPaving();
  const solid = ["hachiko-plaza-brick", "hachiko-plaza-matte", "hachiko-plaza-sheen"].flatMap(pointsOf);
  const inShed = ({ x, z, headingDeg }, [west, east], [north, south]) => {
    const { north: up, east: right } = axes(headingDeg);
    const [e, n] = [(west + east) / 2, -(north + south) / 2];
    return rectangle(x + e * right[0] + n * up[0], z + e * right[1] + n * up[1], headingDeg, east - west, south - north);
  };
  const half = ({ sizeM }) => sizeM.map((length) => length / 2);
  const [mallX, mallZ] = half(mallEntrance);
  const { eaveM } = mallEntrance;
  const [boxX, boxZ] = northBox.wallsM.map((length) => length / 2);
  const shelterEast = stairShelter.sizeM[0] / 2 - stairShelter.eastOverhangM + stairShelter.entrance.stepOutM;
  const seatBase = ringPlanters.outerDiameterM / 2 - ringPlanters.baseInsetM;
  // 屋根や座面の張り出しを除いた、地面に着く形の隅。
  const feet = [
    ["池", footprintOf(pond)],
    ["像の石の床の前", inCourt(statueFloor.eastM, statueFloor.southM).slice(2)],
    ["植え込みの外まわり", inCourt([planterWall.westBoxEastM[0], planterWall.eastBoxEastM[1]], [planterWall.frontSouthM, planterWall.rearSouthM])],
    ...ringPlanters.centres.map(([x, z], i) => [`鉢${i + 1}`, Array.from({ length: 4 }, (_, k) => [x + seatBase * Math.cos(k * Math.PI / 2), z + seatBase * Math.sin(k * Math.PI / 2)])]),
    ["地下商店街の入口", inShed(mallEntrance, [-mallX + eaveM.west, mallX - eaveM.others], [-mallZ + eaveM.others, mallZ - eaveM.others])],
    ["北の棟", inShed(northBox, [-boxX, boxX], [-boxZ, boxZ])],
    ["階段の上屋の口", inShed(stairShelter, [0, shelterEast], [-stairShelter.clearWidthM / 2 - 0.17, stairShelter.clearWidthM / 2 + 0.17]).filter(([x]) => x > stairShelter.x + 1)],
  ];
  for (const [name, corners] of feet) {
    for (const [x, z] of corners) {
      const near = solid.filter(([px, , pz]) => Math.hypot(px - x, pz - z) < 0.1);
      assert.ok(near.length, `${name}の (${x.toFixed(1)}, ${z.toFixed(1)}) に形が無い`);
      const [lx, ly, lz] = near.reduce((low, point) => (point[1] < low[1] ? point : low));
      assert.ok(ly <= pavingAt(lx, lz), `${name}の (${lx.toFixed(1)}, ${lz.toFixed(1)}) が ${((ly - pavingAt(lx, lz)) * 100).toFixed(1)} cm 浮く`);
    }
  }
});

test("池の柵の横棒は、低木に隠れず端から端まで外から見え、低木は笠石と水ぎわの縁石へはみ出さない", async () => {
  const { pavingAt, pointsOf } = await buildOnPaving();
  const { north, east } = axes(pond.headingDeg);
  const barBottom = pavingAt(pond.x, pond.z) + pond.railTopM - pond.railBarHeightM;
  let checked = 0;
  for (const [x, y, z] of pointsOf("hachiko-plaza-shrub")) {
    const [dx, dz] = [x - pond.x, z - pond.z];
    const across = Math.abs(dx * east[0] + dz * east[1]);
    const along = Math.abs(dx * north[0] + dz * north[1]);
    // 壁の外の面からの奥行き。像の後ろの植え込みは負になる。
    const depth = Math.min(pond.sizeM[0] / 2 - across, pond.sizeM[1] / 2 - along);
    if (depth < 0) continue;
    checked += 1;
    assert.ok(depth >= pond.wallThicknessM && depth <= pond.waterCurbFromFaceM, `低木が土の帯から ${depth.toFixed(2)} m の所へはみ出す`);
    if (depth <= pond.railInsetM + 0.045) assert.ok(y < barBottom, `柵の外の低木が、横棒の下の端より ${((y - barBottom) * 100).toFixed(1)} cm 高い`);
  }
  assert.ok(checked > 0);
});

test("噴水の弧の噴き口は水面の中にあり、弧は中央の噴き上げより低い", () => {
  const water = Math.min(...pond.sizeM) / 2 - pond.waterCurbFromFaceM - pond.waterCurbWidthM;
  assert.ok(plaza.fountain.ringRadiusM < water, "弧の噴き口が水面の外");
  assert.ok(plaza.fountain.ringApexM < plaza.fountain.centreJetHeightM, "弧が中央の噴き上げより高い");
});

test("小屋の専用の形がある所にも、広場を動かす前の所にも、型の建物の行が残っていない", () => {
  const rows = read("public/tamaden-1969/buildings-runtime-v1.json").buildings.map(([xCm, zCm]) => [xCm / 100, zCm / 100]);
  for (const shed of [mallEntrance, northBox]) {
    const reach = Math.min(...shed.sizeM) / 2;
    assert.deepEqual(rows.filter(([x, z]) => Math.hypot(x - shed.x, z - shed.z) < reach), [], "同じ所に2つの建物が重なって描かれる");
  }
  const { removals } = read("content/tamaden-1969/reference/annotations/REF-WRD-BUILDING-OVERRIDES.json");
  for (const [cx, cz] of removals.find(({ id }) => id === "hachiko-plaza-sheds-1969").centres) {
    assert.deepEqual(rows.filter(([x, z]) => Math.hypot(x - cx, z - cz) < 1), [], `外すはずの行が (${cx}, ${cz}) に残っている`);
  }
});

test("階段の上屋は、屋根の下で舗装から2段上がり、手すりは床から西へ下がって暗い面へ消える", () => {
  const { entrance, curbM, sillM, midRailM, roofTopM, fasciaHeightM } = stairShelter;
  const east = stairShelter.sizeM[0] / 2 - stairShelter.eastOverhangM;
  const west = -stairShelter.sizeM[0] / 2 + stairShelter.westWallInsetM;
  const foot = east - (entrance.floorM + stairShelter.handrailHeightM) / Math.tan((stairShelter.stairSlopeDeg * Math.PI) / 180);
  assert.ok(foot > west, "手すりが西の壁を突き抜ける");
  assert.ok(curbM < entrance.floorM && entrance.floorM < sillM, "段・床・下枠の高さの順が違う");
  assert.ok(entrance.floorOutM < entrance.stepOutM && entrance.stepOutM <= stairShelter.eastOverhangM, "段が屋根の外へ出る");
  assert.ok(sillM < midRailM && midRailM < roofTopM - fasciaHeightM);
  assert.ok(stairShelter.clearWidthM < stairShelter.sizeM[1], "柱の列が屋根の外に出る");
});

test("ハチ公像は台からはみ出さず、岩座の上に座り、池の側を向く", async () => {
  const { hachikoStatueParts } = await import("../../../content/tamaden-1969/runtime/sites/hachikoStatue1969.ts");
  const [plinth, ...bronze] = hachikoStatueParts().map((part) => { part.computeBoundingBox(); return part.boundingBox; });
  const [halfWidth, halfDepth] = pedestal.sizeM.map((m) => m / 2);
  for (const box of [plinth, ...bronze]) {
    assert.ok(-halfWidth <= box.min.x && box.max.x <= halfWidth && -halfDepth <= box.min.z && box.max.z <= halfDepth, "台からはみ出す");
  }
  const { heightM } = plaza.statue.plinth;
  assert.ok(Math.abs(Math.min(...bronze.map((box) => box.min.y)) - heightM) < 0.02, "像が岩座から浮くか、沈む");
  assert.ok(Math.abs(Math.max(...bronze.map((box) => box.max.y)) - heightM - plaza.statue.overallHeightM) < 0.04, "像の高さが、写真の読みと違う");
  const [body, head] = bronze;
  assert.ok(head.min.z < body.min.z, "鼻先が池の側（−z）を向いていない");
});
