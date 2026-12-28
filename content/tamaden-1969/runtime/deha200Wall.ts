// デハ200形の車体の壁の厚さ（2026-11-02）。
//
// 内張りは外板と同じ形を、壁の厚さ（BODY_WALL_THICKNESS）だけ面の法線に沿って内へずらした面。
// 窓・戸口・前面窓・運転台脇窓・裾の切り欠きの小口は、外板の穴の縁（外板の geometry の境の辺）と、
// 内張りの同じ縁を結ぶ帯で、全部の穴に同じ作り方で張る。穴ごとに抱きを作らないので、壁の厚さを
// 変えても外板・内張り・小口が食い違わない。
import * as THREE from "three";

/** 境の辺の両端の点を位置で見分ける（先頭部と平坦区間の継ぎ目の点は別々の頂点だが同じ位置）。 */
function positionKey(position: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, index: number) {
  return `${Math.round(position.getX(index) * 1e5)},${Math.round(position.getY(index) * 1e5)},${Math.round(position.getZ(index) * 1e5)}`;
}

/**
 * 壁の厚さをずらす向き（外向きの単位ベクトル、頂点ごと）。ふつうは外板の法線。directions を渡すと、
 * その頂点だけ向きを替える（前面窓の縁、wallOffsetDirections）。
 */
function directionAttribute(shell: THREE.BufferGeometry, directions?: Float32Array) {
  return directions ? new THREE.BufferAttribute(directions, 3) : shell.getAttribute("normal");
}

/**
 * 壁の厚さをずらす向き（2026-11-02）。ふつうは外板の法線。運転台の前（前面窓のまわり）では、
 * 窓の面の法線（水平）へ寄せる：外板の法線に沿ってずらすと、窓の見込みが運転士の眼からの視線を
 * 横切り、中央の柱の裏の内張りが太って前面ガラスへの視線を塞いだ（cab-view.test.mjs、D-VEH-EYE）。
 * 窓の外の縁でも外板の法線のまま横へずらすと、内張りが窓の車内側の額縁を隠した。
 * 寄せる割合 windowWeight は頂点の位置のなめらかな関数にし、縁の頂点だけを替えない（替えると隣の
 * 頂点との間で内張りの三角形が折れ、窓の縁がぎざぎざに見えた）。
 */
export function wallOffsetDirections(
  shell: THREE.BufferGeometry,
  /** 窓の面の法線へ寄せる割合（0＝外板の法線、1＝窓の面の法線）。 */
  windowWeight: (x: number, y: number, z: number) => number,
  /** その位置の窓の外向きの法線。 */
  windowNormal: (x: number) => THREE.Vector3,
  /**
   * 頂点の位置での壁の厚さ ÷ 基準の厚さ（向きの長さに掛ける。運転台の前は薄い）。direction は、その頂点をずらす
   * 外向きの単位の向き（厚さを、ずらした先の面の式から解くときに使う）。
   */
  thicknessScale: (x: number, y: number, z: number, direction: THREE.Vector3) => number = () => 1,
) {
  const position = shell.getAttribute("position");
  const normal = shell.getAttribute("normal");
  const directions = new Float32Array(normal.count * 3);
  const shellNormal = new THREE.Vector3();
  for (let i = 0; i < position.count; i += 1) {
    const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)];
    shellNormal.set(normal.getX(i), normal.getY(i), normal.getZ(i));
    const w = windowWeight(x, y, z);
    if (w > 0) {
      const n = windowNormal(x);
      if (n.dot(shellNormal) < 0) n.negate();
      shellNormal.lerp(n, w).normalize();
    }
    shellNormal.multiplyScalar(thicknessScale(x, y, z, shellNormal));
    directions.set([shellNormal.x, shellNormal.y, shellNormal.z], i * 3);
  }
  return directions;
}

/** 外板の geometry の頂点を、法線（または directions）に沿って内へ depth だけずらした写し（内張り）。 */
export function offsetShellGeometry(shell: THREE.BufferGeometry, depth: number, directions?: Float32Array) {
  const liner = shell.clone();
  const position = liner.getAttribute("position") as THREE.BufferAttribute;
  const normal = directionAttribute(shell, directions);
  for (let index = 0; index < position.count; index += 1) {
    position.setXYZ(
      index,
      position.getX(index) - normal.getX(index) * depth,
      position.getY(index) - normal.getY(index) * depth,
      position.getZ(index) - normal.getZ(index) * depth,
    );
  }
  position.needsUpdate = true;
  liner.computeBoundingBox();
  liner.computeBoundingSphere();
  return liner;
}

/**
 * 内張りの法線を、内張りの形から作り直す（weight が 0 より大きい頂点だけ。1 で全部、間は元の法線と混ぜる）。
 * 内張りは外板の写しなので、法線は外板の物のまま。厚さを場所で変えた所（運転台の側の平らな面と丸み）では、
 * 形は平らでも、陰影が外板の丸みと、外板の平面の輪郭の表の読み取りのぶれ（縞と、表の終わりの折れの線）を写していた
 * （2026-12-22 作者「歪んでて全くダメ」）。同じ位置にある別々の頂点（継ぎ目）は、まとめて1つの法線にする。
 */
export function recomputeLinerNormals(liner: THREE.BufferGeometry, weight: (vertex: number) => number) {
  const index = liner.getIndex();
  if (!index) throw new Error("内張りの geometry に index が無い");
  const position = liner.getAttribute("position");
  const normal = liner.getAttribute("normal") as THREE.BufferAttribute;
  const weights = Array.from({ length: position.count }, (_, vertex) => weight(vertex));
  const sums = new Map<string, THREE.Vector3>();
  const keys = new Map<number, string>();
  const keyOf = (vertex: number) => {
    let key = keys.get(vertex);
    if (!key) { key = positionKey(position, vertex); keys.set(vertex, key); }
    return key;
  };
  const [a, b, c, face] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let i = 0; i < index.count; i += 3) {
    const tri = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
    if (!tri.some((vertex) => weights[vertex] > 0)) continue;
    a.fromBufferAttribute(position, tri[0]); b.fromBufferAttribute(position, tri[1]); c.fromBufferAttribute(position, tri[2]);
    // 面積で重みを付けた面の法線（外積のまま足す）。
    face.crossVectors(b.sub(a), c.sub(a));
    for (const vertex of tri) {
      const key = keyOf(vertex);
      const sum = sums.get(key);
      if (sum) sum.add(face); else sums.set(key, face.clone());
    }
  }
  const old = new THREE.Vector3();
  for (let vertex = 0; vertex < position.count; vertex += 1) {
    if (weights[vertex] <= 0) continue;
    const sum = sums.get(keyOf(vertex));
    if (!sum || sum.lengthSq() < 1e-20) continue;
    old.fromBufferAttribute(normal, vertex);
    const fresh = face.copy(sum).normalize();
    // 三角形の向きが外板の法線と逆なら、外板の向きにそろえる。
    if (fresh.dot(old) < 0) fresh.negate();
    old.lerp(fresh, Math.min(1, weights[vertex])).normalize();
    normal.setXYZ(vertex, old.x, old.y, old.z);
  }
  normal.needsUpdate = true;
}

/**
 * 外板の geometry の境の辺（穴の縁と、車端の縁）。三角形の向きを保ったまま、辺の両端と、
 * その辺を持つ三角形の残りの頂点を返す。
 */
export function shellBoundaryEdges(shell: THREE.BufferGeometry) {
  const index = shell.getIndex();
  if (!index) throw new Error("外板の geometry に index が無い");
  const position = shell.getAttribute("position");
  // 同じ位置の頂点に同じ番号を付け、辺の両端の番号の組で数える（辺ごとに字をつなぐと、これだけで約 0.25 秒掛かった）。
  const places = new Map<string, number>();
  const keys = Array.from({ length: position.count }, (_, vertex) => {
    const key = positionKey(position, vertex);
    let place = places.get(key);
    if (place === undefined) { place = places.size; places.set(key, place); }
    return place;
  });
  const counts = new Map<number, number>();
  const edges: Array<{ a: number; b: number; c: number; key: number }> = [];
  for (let i = 0; i < index.count; i += 3) {
    const tri = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
    for (let k = 0; k < 3; k += 1) {
      const a = tri[k];
      const b = tri[(k + 1) % 3];
      const c = tri[(k + 2) % 3];
      if (keys[a] === keys[b]) continue;
      const key = Math.min(keys[a], keys[b]) * places.size + Math.max(keys[a], keys[b]);
      counts.set(key, (counts.get(key) ?? 0) + 1);
      edges.push({ a, b, c, key });
    }
  }
  return edges.filter((edge) => counts.get(edge.key) === 1);
}

/** 小口を張る辺の種類。 */
export type RevealEdgeKind =
  /** 戸板の通らない穴（ふつうの窓・前面窓など）：外板から内張りまで、切れ目なく張る。 */
  | "plain"
  /** 開いた戸板が裏を通る窓の縁：壁の中の層（戸板の通り道）を空ける。 */
  | "leafPath"
  /** 戸口の縦の縁と上の縁：車体の軸に直角・水平に切り、壁の中の層を空ける。外の層は戸口の塗り。 */
  | "doorway"
  /** 戸口の下の縁（敷居）：水平に切る。外の層だけ（奥は床が受ける）。 */
  | "doorwaySill";

/**
 * 戸板の通り道を空けるための指定。壁は外から3層：外の層（外板と柱、0〜slotFrom）、中の層（戸板の通り道、
 * slotFrom〜slotTo）、内の層（内張りと車内側の窓枠、slotTo〜壁の厚さ）。
 */
export type RevealLeafSlots = {
  kindOf: (a: THREE.Vector3, b: THREE.Vector3) => RevealEdgeKind;
  slotFrom: number;
  slotTo: number;
  /** 戸口の外の層の塗りの uv（保存車は上から下まで緑）。 */
  doorwayUv: readonly [number, number];
  /** 通り道の両側の面（外板の裏・内張りの裏）を、縁から壁の中へ張る長さの上限。隣の穴の縁までで止める。 */
  cavityReach: number;
  /** 壁の中の暗い面を張る側。outer は外板の裏、inner は内張りの裏。省くと両方。内張りの穴が外板と違うとき（戸口の上の角）に分ける。 */
  cavitySides?: "outer" | "inner";
};

/**
 * 穴の小口：外板の縁から内張りの縁まで。外の paintedDepth までは外板の塗り（uv は外板の
 * 塗り分けの高さ、内張りと同じ uv1 の値）、その奥は内張りの材質（uv1）。面は穴の側へ向く。
 * `skipEdge` が true を返した辺には張らない（壁でない所の穴：床より下の、ステップの板の穴）。
 *
 * `leafSlots` を渡すと、戸板の通る縁（戸口と、開いた戸板が裏を通る窓）では、中の層に張らない。小口が
 * 外板から内張りまで1枚だと、開け閉めのたびに戸板がそれを突き抜ける（2026-12-19 の干渉の調べ）。空けた所から
 * 壁の中が見えるので、通り道の両側の面（外板の裏と内張りの裏に当たる所）を、暗い面（cavity）で張る。面は
 * 縁から壁の中へ、隣の穴の縁まで（上限 cavityReach）。通り道そのものは空いたまま。戸口の縁は、外板の面に直角では
 * なく、車体の軸に沿って切る：縦の縁は軸に直角な面、上と下の縁は水平（保存車の写真5：敷居の上の面は水平）。
 */
export function openingRevealGeometries(
  shell: THREE.BufferGeometry,
  depth: number,
  paintedDepth: number,
  directions?: Float32Array,
  skipEdge?: (a: THREE.Vector3, b: THREE.Vector3) => boolean,
  leafSlots?: RevealLeafSlots,
) {
  const position = shell.getAttribute("position");
  const normal = directionAttribute(shell, directions);
  const linerUv = shell.getAttribute("uv1") ?? shell.getAttribute("uv");
  const allEdges = shellBoundaryEdges(shell);
  const edges = (skipEdge ? allEdges.filter(({ a, b }) => !skipEdge(point(a, 0), point(b, 0))) : allEdges)
    .map((edge) => ({ ...edge, kind: leafSlots ? leafSlots.kindOf(point(edge.a, 0), point(edge.b, 0)) : "plain" as RevealEdgeKind }));
  function point(vertex: number, d: number) {
    return new THREE.Vector3(
      position.getX(vertex) - normal.getX(vertex) * d,
      position.getY(vertex) - normal.getY(vertex) * d,
      position.getZ(vertex) - normal.getZ(vertex) * d,
    );
  }
  /** 戸口の縁：真横（車体の中心へ）へ d。戸板の面も、外板から真横へ測った位置にある（deha200Door.ts の sidePoint）。 */
  const lateral = (vertex: number, d: number) => new THREE.Vector3(
    position.getX(vertex) - Math.sign(position.getX(vertex)) * d,
    position.getY(vertex),
    position.getZ(vertex),
  );
  const isDoorway = (kind: RevealEdgeKind) => kind === "doorway" || kind === "doorwaySill";
  const at = (kind: RevealEdgeKind, vertex: number, d: number) => (isDoorway(kind) ? lateral(vertex, d) : point(vertex, d));
  type Sink = { positions: number[]; uvs: number[] };
  const sink = (): Sink => ({ positions: [], uvs: [] });
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  /** 四角 p0-p1-p2-p3 を、面が toward へ向くように足す。 */
  const quad = (out: Sink, corners: readonly [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3], uv: ReadonlyArray<readonly [number, number]>, toward: THREE.Vector3) => {
    for (const tri of [[0, 1, 2], [0, 2, 3]] as const) {
      ab.subVectors(corners[tri[1]], corners[tri[0]]);
      ac.subVectors(corners[tri[2]], corners[tri[0]]);
      const order = ab.cross(ac).dot(toward) >= 0 ? tri : [tri[0], tri[2], tri[1]] as const;
      for (const k of order) {
        out.positions.push(corners[k].x, corners[k].y, corners[k].z);
        out.uvs.push(uv[k][0], uv[k][1]);
      }
    }
  };
  const paint = sink();
  const inner = sink();
  const cavity = sink();
  // 辺の中点から、壁の面に沿って into の向きへ進み、ほかの穴の縁に着くまでの長さ（側面の (z, y) で測る）。
  const sideSegments = allEdges.map(({ a, b }) => ({ side: Math.sign(position.getX(a)), az: position.getZ(a), ay: position.getY(a), bz: position.getZ(b), by: position.getY(b) }));
  const wallRunFrom = (a: number, b: number, into: THREE.Vector3) => {
    const side = Math.sign(position.getX(a));
    const mz = (position.getZ(a) + position.getZ(b)) / 2;
    const my = (position.getY(a) + position.getY(b)) / 2;
    const length = Math.hypot(into.z, into.y);
    if (length < 1e-6) return 0;
    const [dz, dy] = [into.z / length, into.y / length];
    let run = Infinity;
    for (const segment of sideSegments) {
      if (segment.side !== side) continue;
      const [ez, ey] = [segment.bz - segment.az, segment.by - segment.ay];
      const cross = dz * ey - dy * ez;
      if (Math.abs(cross) < 1e-12) continue;
      const t = ((segment.az - mz) * ey - (segment.ay - my) * ez) / cross;
      const u = ((segment.az - mz) * dy - (segment.ay - my) * dz) / cross;
      if (t > 1e-4 && u >= 0 && u <= 1) run = Math.min(run, t);
    }
    return run;
  };
  const outward = new THREE.Vector3();
  const uvOf = (vertex: number) => [linerUv.getX(vertex), linerUv.getY(vertex)] as const;
  for (const { a, b, c, kind } of edges) {
    // 穴の側：辺の中点から、辺を持つ三角形の残りの頂点と逆の向き。
    outward.set(
      (position.getX(a) + position.getX(b)) / 2 - position.getX(c),
      (position.getY(a) + position.getY(b)) / 2 - position.getY(c),
      (position.getZ(a) + position.getZ(b)) / 2 - position.getZ(c),
    );
    const band = (out: Sink, from: number, to: number, uvA = uvOf(a), uvB = uvOf(b)) => quad(out, [at(kind, a, from), at(kind, b, from), at(kind, b, to), at(kind, a, to)], [uvA, uvB, uvB, uvA], outward);
    if (kind === "plain" || !leafSlots) {
      band(paint, 0, paintedDepth);
      band(inner, paintedDepth, depth);
      continue;
    }
    const { slotFrom, slotTo, doorwayUv, cavityReach, cavitySides } = leafSlots;
    if (isDoorway(kind)) band(paint, 0, slotFrom, doorwayUv, doorwayUv);
    else band(paint, 0, slotFrom);
    if (kind !== "doorwaySill") {
      band(inner, slotTo, depth);
      // 戸口は真横へ切るので、内の層の端は内張りの穴の縁（外板の法線に沿ってずらした点）と少しずれる。間を張る。
      if (kind === "doorway") quad(inner, [lateral(a, depth), lateral(b, depth), point(b, depth), point(a, depth)], [uvOf(a), uvOf(b), uvOf(b), uvOf(a)], new THREE.Vector3(-Math.sign(position.getX(a)), 0, 0));
    }
    // 通り道の両側の面（外板の裏、内張りの裏）と突き当たり。縁から壁の中へ（穴と逆の向き、壁の面に沿って）。
    // 向きは、側面で見て縁に直角、壁の面に沿う（外板の法線に直角）。辺を持つ三角形の残りの頂点の側が壁。
    const across = at(kind, a, 1).sub(at(kind, a, 0));
    const [ez, ey] = [position.getZ(b) - position.getZ(a), position.getY(b) - position.getY(a)];
    const turn = (-ey) * -outward.z + ez * -outward.y >= 0 ? 1 : -1;
    const [iz, iy] = [turn * -ey, turn * ez];
    const [nx, ny, nz] = [normal.getX(a) + normal.getX(b), normal.getY(a) + normal.getY(b), normal.getZ(a) + normal.getZ(b)];
    const into = new THREE.Vector3(Math.abs(nx) > 1e-6 ? -(ny * iy + nz * iz) / nx : 0, iy, iz).normalize();
    // 敷居の下は、外板が卵形に内へ絞られる。真横へ測った面を下へ長く張ると外板の外へ出るので、短くする。
    const reach = Math.min(kind === "doorwaySill" ? 0.02 : cavityReach, wallRunFrom(a, b, into));
    if (reach < 0.005) continue;
    const deep = (vertex: number, d: number) => at(kind, vertex, d).addScaledVector(into, reach);
    const dark = [[0, 0], [0, 0], [0, 0], [0, 0]] as const;
    if (cavitySides !== "inner") quad(cavity, [at(kind, a, slotFrom), at(kind, b, slotFrom), deep(b, slotFrom), deep(a, slotFrom)], dark, across);
    if (cavitySides !== "outer") quad(cavity, [at(kind, a, slotTo), at(kind, b, slotTo), deep(b, slotTo), deep(a, slotTo)], dark, across.clone().negate());
  }
  const geometryOf = ({ positions, uvs }: Sink) => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setAttribute("uv1", new THREE.Float32BufferAttribute(uvs, 2));
    geometry.computeVertexNormals();
    return geometry;
  };
  return { paint: geometryOf(paint), inner: geometryOf(inner), cavity: geometryOf(cavity) };
}
