import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";

// 内装はcanvasでtextureを焼く。nodeにはcanvasが無いので、描画しない最小の代役を置く。
globalThis.document ??= {
  createElement: () => ({ width: 0, height: 0, getContext: () => ({ fillRect() {}, fillStyle: "" }) }),
};

const geometryModule = await import("../../../content/tamaden-1969/runtime/deha200Geometry.ts");
const doorModule = await import("../../../content/tamaden-1969/runtime/deha200Door.ts");
const sideLayout = await import("../../../content/tamaden-1969/runtime/deha200SideLayout.ts");
const interiorModule = await import("../../../content/tamaden-1969/runtime/deha200Interior.ts");
const { MERGEABLE_PART_CLASSES, mergeStaticVehicleParts } = await import("../../../content/tamaden-1969/runtime/vehicleRenderMerge.ts");

const { bodyPaintTextureV, bodySideXAt, DOOR_LEAF_THICKNESS, NOSE_LOWER_RADIUS, SIDE_DOOR_OUTLINE_BOTTOM_Y, SIDE_DOOR_OUTLINE_TOP_Y } = geometryModule;
const { createDoorLeaves } = doorModule;
const { CAR_BODY_LENGTH, doorwayForFeature, glazingForFeature, isDoorFeature, shellOpeningsForFeature, sideFeaturesFor } = sideLayout;
const { shellHalfWidthAt, INTERIOR_FLOOR_TOP_Y } = interiorModule;

// 第1車体（前が −z）。車体 local の z から車端からの station へ。
const TIP_LOCAL_Z = -(CAR_BODY_LENGTH / 2 + NOSE_LOWER_RADIUS);
const stationOf = (localZ) => localZ - TIP_LOCAL_Z;
// 外板そのものの絞り（deha200Body.ts の shellScaleAtCarLocalZ と同じ式）。
const shellScaleAt = (localZ, y) => shellHalfWidthAt(stationOf(localZ), y) / bodySideXAt(y);

const materials = {
  body: new THREE.MeshStandardMaterial({ name: "body" }),
  seam: new THREE.MeshStandardMaterial({ name: "seam" }),
  glass: new THREE.MeshStandardMaterial({ name: "glass" }),
  inside: new THREE.MeshStandardMaterial({ name: "inside" }),
  sash: new THREE.MeshStandardMaterial({ name: "sash" }),
};

const doors = ([-1, 1]).flatMap((side) => sideFeaturesFor(0, side).filter(isDoorFeature).map((feature) => ({ side, feature })));
const leavesOf = ({ side, feature }) => createDoorLeaves(side, feature, feature.z, (dz, y) => shellScaleAt(feature.z + dz, y), materials);
const faceOf = (leaf) => leaf.children.find((mesh) => mesh.material === materials.body);

test("第1車体の扉は片開き1・両開き2で、戸板は片開き1枚・両開き2枚", () => {
  assert.deepEqual(doors.map(({ feature }) => feature.kind).sort(), ["doubleDoor", "doubleDoor", "singleDoor"]);
  for (const door of doors) assert.equal(leavesOf(door).length, door.feature.kind === "doubleDoor" ? 2 : 1);
});

test("外板は戸口の全体とステップの板の形を抜き、影の簡略形はガラスの穴だけを抜く", () => {
  for (const { feature } of doors) {
    const [full, step] = shellOpeningsForFeature(feature, "full");
    assert.deepEqual(full, doorwayForFeature(feature));
    // 戸の下は、ステップの板の形に抜く（板が外板の代わりに塞ぐ）。
    assert.equal(step.centerY - step.height / 2, geometryModule.DOOR_STEP_PANEL.bottomY);
    assert.equal(step.centerY + step.height / 2, geometryModule.DOOR_STEP_PANEL.topY);
    assert.equal(step.width, feature.width);
    assert.equal(full.centerY - full.height / 2, SIDE_DOOR_OUTLINE_BOTTOM_Y);
    assert.equal(full.centerY + full.height / 2, SIDE_DOOR_OUTLINE_TOP_Y);
    assert.deepEqual(shellOpeningsForFeature(feature, "shadow"), glazingForFeature(feature));
  }
});

test("戸板は閉めた位置で戸口をちょうど塞ぐ", () => {
  for (const door of doors) {
    const box = new THREE.Box3();
    for (const leaf of leavesOf(door)) {
      leaf.updateMatrixWorld(true);
      box.expandByObject(faceOf(leaf));
    }
    assert.ok(Math.abs(box.min.z - (door.feature.z - door.feature.width / 2)) < 1e-6, `${door.feature.kind} の前の縁`);
    assert.ok(Math.abs(box.max.z - (door.feature.z + door.feature.width / 2)) < 1e-6, `${door.feature.kind} の後ろの縁`);
    assert.ok(Math.abs(box.min.y - SIDE_DOOR_OUTLINE_BOTTOM_Y) < 1e-6);
    assert.ok(Math.abs(box.max.y - SIDE_DOOR_OUTLINE_TOP_Y) < 1e-6);
  }
});

test("戸板の塗り分けは外板と同じ高さで変わる", () => {
  // 外板の uv の v は bodyPaintTextureV(y)（deha200Body.ts の createEggBodyGeometry）。戸板の外の面・
  // 小口も同じ式なら、白帯の境目は戸の縁でつながる。
  for (const door of doors) {
    for (const leaf of leavesOf(door)) {
      const face = faceOf(leaf);
      assert.ok(face, "戸板の外の面が外板の材質で描かれていない");
      const position = face.geometry.getAttribute("position");
      const uv = face.geometry.getAttribute("uv");
      for (let index = 0; index < position.count; index += 1) {
        assert.ok(Math.abs(uv.getY(index) - bodyPaintTextureV(position.getY(index))) < 1e-6, `${leaf.name} の塗り分けの v が外板とずれる`);
      }
    }
  }
});

test("戸板は外板の外へ出ず、片開き戸は後ろへ戸板の幅だけ滑らせても外へ出ない", () => {
  const worstOutside = (leaf, shiftZ) => {
    leaf.updateMatrixWorld(true);
    const face = faceOf(leaf);
    const position = face.geometry.getAttribute("position");
    const point = new THREE.Vector3();
    let worst = -Infinity;
    for (let index = 0; index < position.count; index += 1) {
      point.fromBufferAttribute(position, index).applyMatrix4(face.matrixWorld);
      const z = point.z + shiftZ;
      worst = Math.max(worst, Math.abs(point.x) - bodySideXAt(point.y) * shellScaleAt(z, point.y));
    }
    return worst;
  };
  for (const door of doors) {
    for (const leaf of leavesOf(door)) assert.ok(worstOutside(leaf, 0) < 1e-6, `${leaf.name} が外板から ${(worstOutside(leaf, 0) * 1000).toFixed(2)} mm 出る`);
  }
  // 第1車体の後ろは +z（車体が広がる向き）。
  const single = doors.find(({ feature }) => feature.kind === "singleDoor");
  const [leaf] = leavesOf(single);
  const shifted = worstOutside(leaf, single.feature.width);
  assert.ok(shifted < 1e-6, `後ろへ滑らせた片開き戸が外板から ${(shifted * 1000).toFixed(2)} mm 出る`);
});

test("閉めた戸板は平面図の破線の位置（外板から戸板の奥行きと厚さ）で、壁の中にある", () => {
  const door = doors.find(({ feature }) => feature.kind === "doubleDoor");
  for (const leaf of leavesOf(door)) {
    const inside = leaf.children.find((mesh) => mesh.material === materials.inside);
    const face = faceOf(leaf);
    const depthAtMid = (mesh) => {
      const position = mesh.geometry.getAttribute("position");
      let best = { dy: Infinity, depth: 0 };
      for (let index = 0; index < position.count; index += 1) {
        const y = position.getY(index);
        const z = position.getZ(index) + leaf.position.z;
        const depth = bodySideXAt(y) * shellScaleAt(z, y) - Math.abs(position.getX(index));
        if (Math.abs(y - 1.0) < best.dy) best = { dy: Math.abs(y - 1.0), depth };
      }
      return best.depth;
    };
    assert.ok(Math.abs(depthAtMid(face) - geometryModule.DOOR_LEAF_OUTER_RECESS) < 1e-6, "閉めた戸板の外の面が外板から破線の奥行きにない");
    assert.ok(Math.abs(depthAtMid(inside) - depthAtMid(face) - DOOR_LEAF_THICKNESS) < 1e-6);
    assert.ok(depthAtMid(inside) <= geometryModule.BODY_WALL_THICKNESS + 1e-6, "閉めた戸板が内張りより車内へ出る");
  }
});

test("しまったステップの板は、外板の穴をちょうど塞ぎ、外の面が裾の外板と同じ面になる（守谷 p.132）", () => {
  const { bottomY, topY, fitGap } = geometryModule.DOOR_STEP_PANEL;
  const stepMaterials = { body: materials.body, tread: materials.inside, steel: materials.sash };
  for (const { side, feature } of doors) {
    const scale = (dz, y) => shellScaleAt(feature.z + dz, y);
    const step = doorModule.createDoorStep(side, feature, feature.z, scale, stepMaterials);
    step.updateMatrixWorld(true);
    const board = step.children.find((child) => child.name.endsWith("-board"));
    const face = board.children.find((mesh) => mesh.material === materials.body);
    const position = face.geometry.getAttribute("position");
    const box = new THREE.Box3();
    let onSkin = 0;
    for (let i = 0; i < position.count; i += 1) {
      const p = new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(face.matrixWorld);
      box.expandByPoint(p);
      // 外板の面：その高さの断面の半幅に、その所の平面の絞りを掛けた所。板は、そこより外へ出ない。
      const out = p.x * side - bodySideXAt(p.y) * scale(p.z - feature.z, p.y);
      assert.ok(out < 1e-6, `しまった板が外板より ${(out * 1000).toFixed(2)} mm 外へ出る`);
      if (out > -1e-6) onSkin += 1;
    }
    // 外の面の頂点は外板の上にあり（小口の踏面の側の縁だけが内）、板は穴（戸の幅、側面図の長方形の高さ）より、
    // すきまの分だけ小さい。すきまは、外板の面に沿って四辺とも同じ幅（作りと取り付けの誤差から決めた幅。枠の線として
    // 太らせない。2026-12-19 作者）。
    assert.ok(onSkin / position.count > 0.9, "板の外の面が外板の上に無い");
    const [, hole] = shellOpeningsForFeature(feature, "full");
    assert.ok(fitGap > 0, "板と穴のすきまが無い");
    assert.ok(Math.abs(box.min.z - (hole.z - hole.width / 2 + fitGap)) < 1e-6 && Math.abs(box.max.z - (hole.z + hole.width / 2 - fitGap)) < 1e-6);
    const alongSkin = (from, to) => {
      let length = 0;
      for (let i = 0; i < 50; i += 1) {
        const y0 = from + ((to - from) * i) / 50;
        const y1 = from + ((to - from) * (i + 1)) / 50;
        length += Math.hypot(y1 - y0, bodySideXAt(y1) - bodySideXAt(y0));
      }
      return length;
    };
    for (const [edge, holeY, boardY] of [["下", bottomY, box.min.y], ["上", topY, box.max.y]]) {
      const gap = alongSkin(holeY, boardY);
      assert.ok(Math.abs(gap - fitGap) < fitGap * 0.05, `${edge}の辺のすきまが、面に沿って ${(gap * 1000).toFixed(2)} mm（決めた幅は ${fitGap * 1000} mm）`);
    }
    // 塗り分けは外板と同じ高さの v。
    const uv = face.geometry.getAttribute("uv");
    for (let i = 0; i < position.count; i += 1) {
      const y = new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(face.matrixWorld).y;
      assert.ok(Math.abs(uv.getY(i) - bodyPaintTextureV(y)) < 1e-6);
    }
  }
});

test("戸板とステップは描画のまとめに入らない（動かす部品）", () => {
  assert.equal(MERGEABLE_PART_CLASSES.has("door-leaf"), false);
  assert.equal(MERGEABLE_PART_CLASSES.has("door-step"), false);
  const body = new THREE.Group();
  const door = doors.find(({ feature }) => feature.kind === "doubleDoor");
  const leaves = leavesOf(door);
  body.add(...leaves);
  // 同じ材質の動かない部品が2つあれば、まとめは動く。
  [0, 1].forEach(() => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), materials.body);
    mesh.userData.partClass = "vehicle-part";
    body.add(mesh);
  });
  const result = mergeStaticVehicleParts([body]);
  assert.equal(result.merged.length, 1);
  for (const leaf of leaves) {
    assert.equal(leaf.parent, body);
    leaf.traverse((object) => {
      assert.equal(object.userData.partClass, "door-leaf");
      assert.ok(object.layers.isEnabled(0), `${object.name} がまとめの元として隠された`);
    });
  }
});

test("戸口でも床は切り欠かず、閉めた戸板の下まで平らに続く（保存車の姿、2026-11-12）", () => {
  const interior = interiorModule.createDeha200Interior({ tipZ: 0 });
  const floor = [];
  interior.front.traverse((object) => {
    if (object instanceof THREE.Mesh && object.material.name === "deha200-interior-floor") floor.push(object);
  });
  assert.ok(floor.length > 0);
  // 床の上の面を、戸口の中ほどで外へたどると、閉めた戸板の内の面（外板から 30＋30 mm）まで届く。
  const down = new THREE.Vector3(0, -1, 0);
  const raycaster = new THREE.Raycaster();
  for (const { side, feature } of doors) {
    const station = stationOf(feature.z);
    const leafInner = shellHalfWidthAt(station, INTERIOR_FLOOR_TOP_Y) - geometryModule.DOOR_LEAF_OUTER_RECESS - DOOR_LEAF_THICKNESS;
    for (const mesh of floor) mesh.updateWorldMatrix(true, false);
    raycaster.set(new THREE.Vector3(side * (leafInner - 0.005), INTERIOR_FLOOR_TOP_Y + 0.2, station), down);
    const hits = raycaster.intersectObjects(floor, false);
    assert.ok(hits.length > 0, `station ${station.toFixed(2)} の戸口で、床が戸板の下まで届いていない`);
    assert.ok(Math.abs(hits[0].point.y - INTERIOR_FLOOR_TOP_Y) < 1e-6, "戸口の床が床の高さに無い（段がある）");
  }
});

test("床の小口は、戸板の下の縁の通り道（外板から戸板の内の面まで）に入らない", () => {
  const interior = interiorModule.createDeha200Interior({ tipZ: 0 });
  const floor = [];
  interior.front.traverse((object) => {
    if (object instanceof THREE.Mesh && object.material.name === "deha200-interior-floor") floor.push(object);
  });
  for (const mesh of floor) mesh.updateWorldMatrix(true, false);
  const raycaster = new THREE.Raycaster();
  const leafInner = geometryModule.DOOR_LEAF_OUTER_RECESS + DOOR_LEAF_THICKNESS;
  for (const { side, feature } of doors) {
    // 戸口と、戸板が開いた先（戸の幅だけ前後）まで。高さは、戸板の下の辺から床の上面のすぐ下まで。
    for (let dz = -feature.width * 1.4; dz <= feature.width * 1.4; dz += feature.width / 10) {
      const station = stationOf(feature.z + dz);
      for (const y of [geometryModule.SIDE_DOOR_OUTLINE_BOTTOM_Y + 0.002, INTERIOR_FLOOR_TOP_Y - 0.003]) {
        const shell = shellHalfWidthAt(station, y);
        if (!(shell > 0.5)) continue;
        // 外から車内へ、水平に。最初に当たる床の面が、戸板の内の面より内。
        raycaster.set(new THREE.Vector3(side * (shell + 0.5), y, station), new THREE.Vector3(-side, 0, 0));
        const hits = raycaster.intersectObjects(floor, false);
        if (!hits.length) continue;
        const fromShell = shell - hits[0].point.x * side;
        assert.ok(fromShell >= leafInner - 1e-6, `station ${station.toFixed(2)}、高さ ${y.toFixed(3)} m で、床が外板から ${(fromShell * 1000).toFixed(0)} mm まで出る（戸板の内の面は ${(leafInner * 1000).toFixed(0)} mm）`);
      }
    }
  }
});

test("内張りは外板を壁の厚さだけ法線に沿って内へずらした面で、穴の小口は外板から内張りまで", async () => {
  const { offsetShellGeometry, openingRevealGeometries } = await import("../../../content/tamaden-1969/runtime/deha200Wall.ts");
  const { mergeVertices } = await import("three/examples/jsm/utils/BufferGeometryUtils.js");
  const { BODY_WALL_THICKNESS, DOORWAY_REVEAL } = geometryModule;
  // 両開き戸の戸口を抜いた側面の板を外板の代わりに使う（外板の geometry は deha200Body.ts の中で作る）。
  const door = doors.find(({ feature }) => feature.kind === "doubleDoor");
  const half = door.feature.width / 2;
  const panel = doorModule.createSideShapeGeometry(door.side, doorModule.roundedRectOutline(-1.5, 1.5, 0.7, 2.5, {}), [doorModule.roundedRectOutline(-half, half, 1.0, 2.2, {})], 0, 1, true);
  const shell = mergeVertices(panel, 1e-6);
  const liner = offsetShellGeometry(shell, BODY_WALL_THICKNESS);
  const a = shell.getAttribute("position");
  const b = liner.getAttribute("position");
  for (let i = 0; i < a.count; i += 1) {
    const d = Math.hypot(a.getX(i) - b.getX(i), a.getY(i) - b.getY(i), a.getZ(i) - b.getZ(i));
    assert.ok(Math.abs(d - BODY_WALL_THICKNESS) < 1e-6, "内張りが外板から壁の厚さだけ離れていない");
  }
  const { paint, inner } = openingRevealGeometries(shell, BODY_WALL_THICKNESS, DOORWAY_REVEAL.paintedDepth);
  // どの点も外板から壁の厚さまでの間にあり、穴の縦の縁の小口は穴の側（z = 0）を向く。
  for (const [geometry, from, to] of [[paint, 0, DOORWAY_REVEAL.paintedDepth], [inner, DOORWAY_REVEAL.paintedDepth, BODY_WALL_THICKNESS]]) {
    const p = geometry.getAttribute("position");
    const n = geometry.getAttribute("normal");
    assert.ok(p.count > 0);
    let holeEdges = 0;
    for (let i = 0; i < p.count; i += 1) {
      const depth = bodySideXAt(p.getY(i)) - Math.abs(p.getX(i));
      assert.ok(depth > from - 0.01 && depth < to + 0.01, `小口の点が壁の厚さの外 (${depth.toFixed(3)} m)`);
      const z = p.getZ(i);
      const y = p.getY(i);
      if (Math.abs(Math.abs(z) - half) < 1e-4 && y > 1.2 && y < 2.0) {
        holeEdges += 1;
        assert.ok(n.getZ(i) * Math.sign(z) < -0.9, "穴の縁の小口が穴の側を向いていない");
      }
    }
    assert.ok(holeEdges > 0, "穴の縦の縁に小口が無い");
  }
});

test("車内の部品は内張りより内にある（壁の厚さ）", () => {
  const interior = interiorModule.createDeha200Interior({ tipZ: TIP_LOCAL_Z });
  const point = new THREE.Vector3();
  const worst = new Map();
  interior.front.updateMatrixWorld(true);
  interior.front.traverse((mesh) => {
    if (!(mesh instanceof THREE.Mesh)) return;
    const position = mesh.geometry.getAttribute("position");
    for (let i = 0; i < position.count; i += 1) {
      point.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld);
      const station = stationOf(point.z);
      // 側壁の高さ（床の上、天井の弧の下の縁まで）。前面窓のまわり（平面図で壁の内の線は車端から
      // 0.6 m より前で前面窓の線になり、前面窓の車内側の枠は 0.67 m まで来る）と、連接側の妻は除く。
      if (point.y < INTERIOR_FLOOR_TOP_Y + 0.01 || point.y > 2.37 || station < 0.7 || station > 10.0) continue;
      const over = Math.abs(point.x) - interiorModule.linerHalfWidthAt(station, point.y);
      const key = mesh.material.name || mesh.name;
      if (over > (worst.get(key)?.over ?? 0.002)) worst.set(key, { over, station: station.toFixed(2), y: point.y.toFixed(2) });
    }
  });
  assert.deepEqual([...worst.entries()].map(([key, w]) => `${key}: ${(w.over * 1000).toFixed(0)} mm @ station ${w.station}, y ${w.y}`), []);
});

test("側窓のガラスは上下とも開いた戸板の通り道より外にある（作者が撮った保存車の写真2・5）", () => {
  const { SIDE_WINDOW_SASH, DOOR_LEAF_OUTER_RECESS } = geometryModule;
  assert.ok(SIDE_WINDOW_SASH.upperGlassRecess < SIDE_WINDOW_SASH.lowerGlassRecess, "上の窓が外の溝でない");
  assert.ok(SIDE_WINDOW_SASH.lowerGlassRecess < DOOR_LEAF_OUTER_RECESS, "下の窓のガラスが戸板の通り道に入る");
});

test("運転台の前の壁は、片開き戸の前で側の厚さへ戻り、中央の柱はガラスの車内側の面まで", () => {
  const { CAB_FRONT_WALL, FRONT_GLASS_RECESS, FRONT_GLASS_THICKNESS, BODY_WALL_THICKNESS, bodyWallThicknessAtStation } = geometryModule;
  const glassInside = FRONT_GLASS_RECESS + FRONT_GLASS_THICKNESS;
  assert.ok(Math.abs(CAB_FRONT_WALL.pillarDepth - glassInside) < 1e-9);
  assert.equal(bodyWallThicknessAtStation(0), CAB_FRONT_WALL.thickness);
  assert.equal(bodyWallThicknessAtStation(CAB_FRONT_WALL.toStation), BODY_WALL_THICKNESS);
  // 片開き戸（車端から1.2 m〜）より後ろは側の厚さ。戸口の抱きと戸板の位置は側の厚さで決めてある。
  const single = doors.find(({ feature }) => feature.kind === "singleDoor");
  assert.equal(bodyWallThicknessAtStation(stationOf(single.feature.z - single.feature.width / 2)), BODY_WALL_THICKNESS);
});

test("運転台の側の内張りは、平らな面と、前面窓の外の縁へ回り込む1本の丸み（2026-11-07 のスキャン）", () => {
  const { cabCornerJambThinning, CAB_CORNER_PILLAR, frontWindowGlassCorners3D } = geometryModule;
  const { cabSideWallTarget, linerHalfWidthAt } = interiorModule;
  // 前面窓のガラスの外の縁：内張りの穴の縁が額縁の裏へ入る厚さ（スキャンの水平の断面 1.5・1.9 m で、
  // 柱の面は額縁の外の縁から後ろへ走る）。
  for (const corner of frontWindowGlassCorners3D(-1).filter((point) => Math.abs(point.x) > 0.5)) {
    assert.ok(Math.abs(cabCornerJambThinning(NOSE_LOWER_RADIUS - corner.z - 0.005, corner.y) - CAB_CORNER_PILLAR.jambThinningM) < 0.002, "前面窓の外の縁で、内張りの穴の縁が額縁の裏へ入るほど薄くない");
  }
  // 縁から後ろへ、壁は外へ出るだけで戻らず、傾きは後ろほどゆるくなって、平らな面で一定になる（途中で傾きが
  // 増えたり、壁が室内へ戻ったりすると、机の左の端と壁に波が出る。2026-12-22 作者「へんな窪み」「歪んでて全くダメ」）。
  // 机の面のすぐ上、前面窓の中ほど、脇窓の中ほどの高さで。
  for (const y of [1.38, 1.55, 1.9]) {
    const from = cabSideWallTarget(0, y).startStation;
    const wall = Array.from({ length: Math.floor((1.0 - from) / 0.01) }, (_, i) => linerHalfWidthAt(from + 0.01 * i, y));
    const steps = wall.slice(1).map((value, i) => value - wall[i]);
    assert.ok(steps.every((step) => step > 0), `高さ ${y} m で、壁が後ろへ行くほど外へ出ていない`);
    assert.ok(steps.slice(1).every((step, i) => step <= steps[i] + 1e-7), `高さ ${y} m で、壁の傾きが途中で増える（波）`);
    const flat = steps.slice(-20);
    assert.ok(Math.max(...flat) - Math.min(...flat) < 1e-7, `高さ ${y} m で、脇窓のまわりの壁が平らでない`);
    assert.ok(steps[0] > flat[0] * 5, `高さ ${y} m で、柱の面が前面窓の縁へ回り込んでいない`);
  }
  // 脇窓のまわりは1枚の平らな面（枠の座）：3点で決めた面に、4点目が載る。
  const at = (station, y) => [linerHalfWidthAt(station, y), y, station];
  const [a, b, c, d] = [at(0.62, 1.45), at(0.95, 1.45), at(0.95, 2.2), at(0.8, 1.9)];
  const normal = new THREE.Vector3().crossVectors(new THREE.Vector3(...b).sub(new THREE.Vector3(...a)), new THREE.Vector3(...c).sub(new THREE.Vector3(...a))).normalize();
  assert.ok(Math.abs(new THREE.Vector3(...d).sub(new THREE.Vector3(...a)).dot(normal)) < 1e-6, "脇窓のまわりの壁が1枚の平らな面でない");
  // 枠の外の線より下は、まっすぐ下りる（スキャンの縦の断面で、壁は机の下まで左右に動かない）。机の上の板（1.30〜1.37 m）と、
  // その 3 cm 下の箱の上の面で、壁の位置が同じ（板の端が箱から浮かない。2026-11-12 作者「すきま」）。
  assert.ok(Math.abs(linerHalfWidthAt(0.55, 1.28) - linerHalfWidthAt(0.55, 1.22)) < 1e-6, "脇窓の下で、壁がまっすぐ下りていない");
  assert.ok(Math.abs(linerHalfWidthAt(0.45, 1.3) - linerHalfWidthAt(0.45, 1.27)) < 0.0005, "机の板と箱の上の面で、壁の位置がちがう");
  // 机の箱の下の方、窓の上の桟より上、脇窓の後ろの枠より後ろでは、この面を効かせない（外板を壁の厚さだけずらした面のまま）。
  assert.equal(cabSideWallTarget(0.6, 0.9).weight, 0, "机の箱の下の方で、運転台の側の面が効いている");
  assert.equal(cabSideWallTarget(0.6, 2.6).weight, 0, "窓の上の桟より上で、運転台の側の面が効いている");
  assert.equal(cabSideWallTarget(1.2, 1.9).weight, 0, "片開き戸の前で、運転台の側の面が効いている");
});
