/**
 * 先頭部の外板を、開口の輪郭で正確に切って張る。
 *
 * 先頭部の外板は「断面の線（stripShell の SectionLine）× 輪の位置 λ」で表せる。
 * 線 (edge k, 辺上の位置 t) の λ での点は、断面の頂点 k と k+1 の λ での点を
 * t で結んだ点：
 *
 *   P_k(λ) = (sectionX_k·λ, y_k, tipZ − facing·station(λ, y_k))
 *
 * λ=0 が中心線、λ=1 が絞り終端（平坦区間との継ぎ目）。λ は従来の輪と同じ
 * 列を基準点に使うので、開口の無いところの面は従来の格子と同じになる。
 *
 * 開口は帯ごとの λ の区間として切る。
 *   - 前面窓（kind "front"）：正面投影の輪郭（凸多角形）を線の高さで横に切った
 *     x の範囲。線上の x は λ に比例するので λ = |x| / |線の x(λ=1)|。
 *   - 車端からの距離で決まる開口（kind "station"）：運転台脇窓と、先頭部に
 *     かかる客窓・扉。線上の station(λ) を二分法で解く。
 * 輪郭の角の高さには線を足しておく（呼び出し側が levels に含める）ので、
 * 帯の中の開口の縁は輪郭の1辺だけになり、縁の点は輪郭の上にちょうど載る。
 *
 * 開口ごとに縁の頂点を一周の順に返す。枠・ガラスはこの点から作るので、
 * 外板と枠の継ぎ目は同じ座標を共有し、隙間が構成上できない。
 */
import {
  STRIP_EPSILON,
  buildSectionLines,
  solidIntervals,
  stitchStrips,
  type BandInterval,
  type SectionLine,
  type SectionPoint,
} from "./stripShell.ts";

export type NoseHole =
  | Readonly<{ kind: "front"; side: -1 | 1; polygon: ReadonlyArray<SectionPoint> }>
  | Readonly<{
    kind: "station";
    side: -1 | 1;
    bottom: number;
    top: number;
    /** 高さ y での開口の station 区間 [前, 後]。開口の外なら null。 */
    stationRangeAt: (y: number) => readonly [number, number] | null;
    /** 左右とも床下まで切る（裾の台車の切り欠き）。side を見ない。縁の一周は作らない。 */
    bothSides?: boolean;
  }>;

export type NoseShellInput = Readonly<{
  section: ReadonlyArray<SectionPoint>;
  levelsBySide: ReadonlyMap<number, ReadonlyArray<number>>;
  facing: -1 | 1;
  tipZ: number;
  /** 輪の位置。0 から 1 へ昇順。 */
  lambdas: ReadonlyArray<number>;
  /** 車端からの後退。deha200Geometry の bodySurfaceStationAt。 */
  stationAt: (lambda: number, y: number) => number;
  holes: ReadonlyArray<NoseHole>;
  uvAt: (x: number, y: number, z: number) => readonly [number, number];
  /**
   * 地と違う色で塗る領域（クリームのローブ）。同じ面の上で、網目を領域の縁で分け、領域の中の頂点には
   * `paintUvAt` の uv を与える。縁の頂点は、地の側と領域の側で別に持つ（位置と法線は同じ、uv だけ違う）。
   * 1つの三角形の中で色が変わらないので、塗り分けの縁は網目の辺そのものになる。
   */
  paintRegions?: ReadonlyArray<NosePaintRegion>;
  paintUvAt?: (x: number, y: number, z: number) => readonly [number, number];
}>;

/** 高さ y の線での、塗る領域の正面投影の x の区間 [内, 外]（外が側面まで続くなら Infinity）。 */
export type NosePaintRegion = Readonly<{
  side: -1 | 1;
  bottom: number;
  top: number;
  xRangeAt: (y: number) => readonly [number, number] | null;
  /** 車端からこの距離より前だけを塗る（額の屋根の色は、ルーバーの前端まで）。 */
  rearStation?: number;
  /**
   * 別の材質で描く領域（額の屋根の色）。三角形は `indices` に入れず `detachedIndices` に返す。
   * 面は同じ外板で、頂点の位置と法線は地と同じ。
   */
  detached?: boolean;
}>;

export type NoseShell = {
  positions: number[];
  normals: number[];
  uvs: number[];
  indices: number[];
  /** `detached` の領域の三角形（同じ頂点の列を指す）。 */
  detachedIndices: number[];
  lines: SectionLine[];
  /** 開口ごとの縁の頂点（一周の順）。 */
  holeLoops: number[][];
  /** λ=1（平坦区間との継ぎ目）の頂点と、その線。 */
  joinVertices: Array<{ vertex: number; line: number }>;
  /** 頂点がどの線のどの λ から作られたか（まとめた頂点は複数）。検査用。 */
  vertexSources: Array<{ vertex: number; line: number; lambda: number }>;
};

/** 凸多角形を水平線 y で切った x の範囲。交わらなければ null。 */
export function polygonSpanAtY(polygon: ReadonlyArray<SectionPoint>, y: number) {
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < polygon.length; i += 1) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    const low = Math.min(a.y, b.y);
    const high = Math.max(a.y, b.y);
    if (y < low - STRIP_EPSILON || y > high + STRIP_EPSILON) continue;
    if (Math.abs(b.y - a.y) < STRIP_EPSILON) {
      min = Math.min(min, a.x, b.x);
      max = Math.max(max, a.x, b.x);
      continue;
    }
    const t = Math.max(0, Math.min(1, (y - a.y) / (b.y - a.y)));
    const x = a.x + (b.x - a.x) * t;
    min = Math.min(min, x);
    max = Math.max(max, x);
  }
  return min <= max ? [min, max] as const : null;
}

export function buildNoseShell(input: NoseShellInput): NoseShell {
  const { section, levelsBySide, facing, tipZ, lambdas, stationAt, holes, uvAt } = input;
  const paintRegions = input.paintRegions ?? [];
  const paintUvAt = input.paintUvAt ?? uvAt;
  const lines = buildSectionLines(section, levelsBySide);
  const lineCount = lines.length;
  const next = (j: number) => (j + 1) % lineCount;

  const sectionPoint = (k: number) => section[k];
  /** 線 j の λ での station（両端の断面頂点の station を t で結ぶ）。 */
  const lineStation = (j: number, lambda: number) => {
    const { edge, t } = lines[j];
    const a = stationAt(lambda, sectionPoint(edge).y);
    if (t === 0) return a;
    return a + (stationAt(lambda, sectionPoint(edge + 1).y) - a) * t;
  };
  const linePoint = (j: number, lambda: number) => {
    const line = lines[j];
    return { x: line.x * lambda, y: line.y, z: tipZ - facing * lineStation(j, lambda) };
  };
  /** 線 j で station が s になる λ（station は λ について単調に増える）。 */
  const lambdaAtStation = (j: number, s: number) => {
    if (s <= lineStation(j, 0)) return 0;
    if (s >= lineStation(j, 1)) return 1;
    let low = 0;
    let high = 1;
    for (let iteration = 0; iteration < 60; iteration += 1) {
      const middle = (low + high) / 2;
      if (lineStation(j, middle) < s) low = middle;
      else high = middle;
    }
    return (low + high) / 2;
  };
  const lineSide = (j: number) => (lines[j].x >= 0 ? 1 : -1);

  /** 角（区間が1点に縮むところ）では両端を同じ値にする。浮動小数の差で同じ点が2つの頂点にならないように。 */
  const pinCorner = (front: number, rear: number): readonly [number, number] => (rear - front < 1e-9 ? [front, front] : [front, rear]);
  /** 線 j での開口 hole の λ 区間 [前, 後]（前＝λ の小さい側）。開口に掛からなければ null。 */
  const holeSpanOnLine = (hole: NoseHole, j: number): readonly [number, number] | null => {
    const line = lines[j];
    if (lineSide(j) !== hole.side && !(hole.kind === "station" && hole.bothSides)) return null;
    if (hole.kind === "front") {
      if (Math.abs(line.x) < STRIP_EPSILON) return null;
      const span = polygonSpanAtY(hole.polygon, line.y);
      if (!span) return null;
      const lambdas = span.map((x) => Math.abs(x) / Math.abs(line.x)).sort((p, q) => p - q);
      return pinCorner(Math.max(0, lambdas[0]), Math.min(1, lambdas[1]));
    }
    if (line.y < hole.bottom - STRIP_EPSILON || line.y > hole.top + STRIP_EPSILON) return null;
    const range = hole.stationRangeAt(line.y);
    if (!range) return null;
    const lambdas = range.map((s) => lambdaAtStation(j, s)).sort((p, q) => p - q);
    return pinCorner(lambdas[0], lambdas[1]);
  };
  const holeYRange = (hole: NoseHole) => (hole.kind === "front"
    ? [Math.min(...hole.polygon.map((p) => p.y)), Math.max(...hole.polygon.map((p) => p.y))] as const
    : [hole.bottom, hole.top] as const);

  // 線ごとの開口の区間はここで一度だけ求める。帯の両側と縁の一周が同じ値を
  // 使うので、同じ点が別の浮動小数で二重に作られることがない。
  const spans = holes.map((hole) => lines.map((_, j) => holeSpanOnLine(hole, j)));

  // 塗る領域の、線ごとの λ の区間。x は線の上で λ に比例する（前面窓の開口と同じ）。
  const paintSpans = paintRegions.map((region) => lines.map((line, j) => {
    // 屋根の頂の線（x = 0）は左右どちらの領域にも属する。x から λ が決まらないので、車端からの距離で
    // 区切る領域（rearStation）だけが掛かる。
    const onCrown = Math.abs(line.x) < STRIP_EPSILON;
    if (onCrown ? region.rearStation === undefined : lineSide(j) !== region.side) return null;
    if (line.y < region.bottom - STRIP_EPSILON || line.y > region.top + STRIP_EPSILON) return null;
    const range = region.xRangeAt(line.y);
    if (!range) return null;
    if (onCrown && range[0] > STRIP_EPSILON) return null;
    const toLambda = (x: number) => (onCrown ? (x > 0 ? 1 : 0) : Math.max(0, Math.min(1, Math.abs(x) / Math.abs(line.x))));
    const rear = Math.min(toLambda(range[1]), region.rearStation === undefined ? 1 : lambdaAtStation(j, region.rearStation));
    return pinCorner(Math.min(toLambda(range[0]), rear), rear);
  }));

  /** 帯 j に掛かる、開口の区間と、塗る領域の区間。 */
  const bandParts = lines.map((a, j) => {
    const b = lines[next(j)];
    const my = (a.y + b.y) / 2;
    const mx = (a.x + b.x) / 2;
    const bandHoles: BandInterval[] = [];
    holes.forEach((hole, h) => {
      if ((mx >= 0 ? 1 : -1) !== hole.side && !(hole.kind === "station" && hole.bothSides)) return;
      const [low, high] = holeYRange(hole);
      if (my <= low || my >= high) return;
      const spanA = spans[h][j];
      const spanB = spans[h][next(j)];
      if (!spanA || !spanB) return;
      bandHoles.push({ la: spanA[0], ra: spanA[1], lb: spanB[0], rb: spanB[1] });
    });
    const bandPaint: BandInterval[] = [];
    const bandDetached: BandInterval[] = [];
    paintRegions.forEach((region, r) => {
      if ((mx >= 0 ? 1 : -1) !== region.side) return;
      if (my <= region.bottom || my >= region.top) return;
      const spanA = paintSpans[r][j];
      const spanB = paintSpans[r][next(j)];
      if (!spanA || !spanB) return;
      (region.detached ? bandDetached : bandPaint).push({ la: spanA[0], ra: spanA[1], lb: spanB[0], rb: spanB[1] });
    });
    return { bandHoles, bandPaint, bandDetached };
  });
  // 地：開口と、塗る領域を除いた所。
  const bandIntervals = bandParts.map(({ bandHoles, bandPaint, bandDetached }) => solidIntervals(0, 1, [...bandHoles, ...bandPaint, ...bandDetached]));
  // 塗る領域：領域の区間から、開口を除いた所（片開き戸の戸口はローブを横切る）。
  const regionIntervals = (bandHoles: BandInterval[], regions: BandInterval[]) => regions.flatMap((region) => {
    const sorted = [...bandHoles].sort((p, q) => (p.la + p.lb) - (q.la + q.lb));
    const intervals: BandInterval[] = [];
    let la = region.la;
    let lb = region.lb;
    const clampA = (v: number) => Math.max(region.la, Math.min(region.ra, v));
    const clampB = (v: number) => Math.max(region.lb, Math.min(region.rb, v));
    sorted.forEach((hole) => {
      const holeLa = clampA(hole.la);
      const holeLb = clampB(hole.lb);
      if (holeLa > la + STRIP_EPSILON || holeLb > lb + STRIP_EPSILON) intervals.push({ la, ra: Math.max(la, holeLa), lb, rb: Math.max(lb, holeLb) });
      la = Math.max(la, clampA(hole.ra));
      lb = Math.max(lb, clampB(hole.rb));
    });
    if (la < region.ra - STRIP_EPSILON || lb < region.rb - STRIP_EPSILON) intervals.push({ la, ra: region.ra, lb, rb: region.rb });
    return intervals;
  });
  const paintIntervals = bandParts.map(({ bandHoles, bandPaint }) => regionIntervals(bandHoles, bandPaint));
  const detachedIntervals = bandParts.map(({ bandHoles, bandDetached }) => regionIntervals(bandHoles, bandDetached));

  // 法線は「開口の無い従来の格子」の頂点法線を補間して与える。
  //
  // 従来の外板は断面の頂点 × 輪の格子で、法線は面の面積重み平均だった。開口の
  // 高さに足した線の頂点でメッシュの面から平均し直すと、両側が同じ平らな帯なので
  // 帯の法線そのものになって横縞の陰影が出る。面の式の偏微分は曲がりの強いところで
  // 従来と陰影が変わる（額の両端が暗くなる）。そこで、従来と同じ格子・同じ巻き方で
  // 頂点法線を求め、各頂点ではそれを断面方向（辺の上の位置 t）と輪の方向（λ）に
  // 線形補間する。格子の頂点では従来とまったく同じ値になる。
  const edgeCount = section.length - 1;
  const ringCount = lambdas.length;
  const gridPoint = (k: number, r: number) => {
    const point = section[k % edgeCount];
    const lambda = lambdas[r];
    return { x: point.x * lambda, y: point.y, z: tipZ - facing * stationAt(lambda, point.y) };
  };
  const gridPoints = Array.from({ length: ringCount }, (_, r) => Array.from({ length: edgeCount }, (_, k) => gridPoint(k, r)));
  const gridNormals = Array.from({ length: ringCount }, () => Array.from({ length: edgeCount }, () => ({ x: 0, y: 0, z: 0 })));
  // λ が増えると z が増える（facing<0）とき、従来の巻き (r,k)→(r,k+1)→(r+1,k) が外向き。
  const orientation = facing < 0 ? 1 : -1;
  const accumulate = (corners: Array<[number, number]>) => {
    const [a, b, c] = corners.map(([r, k]) => gridPoints[r][k % edgeCount]);
    const ux = b.x - a.x;
    const uy = b.y - a.y;
    const uz = b.z - a.z;
    const vx = c.x - a.x;
    const vy = c.y - a.y;
    const vz = c.z - a.z;
    const nx = orientation * (uy * vz - uz * vy);
    const ny = orientation * (uz * vx - ux * vz);
    const nz = orientation * (ux * vy - uy * vx);
    corners.forEach(([r, k]) => {
      const target = gridNormals[r][k % edgeCount];
      target.x += nx;
      target.y += ny;
      target.z += nz;
    });
  };
  for (let r = 0; r < ringCount - 1; r += 1) {
    for (let k = 0; k < edgeCount; k += 1) {
      accumulate([[r, k], [r, k + 1], [r + 1, k]]);
      accumulate([[r + 1, k], [r, k + 1], [r + 1, k + 1]]);
    }
  }
  /** λ を挟む輪の番号と、その間の位置。 */
  const ringAt = (lambda: number) => {
    let low = 0;
    let high = ringCount - 1;
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (lambdas[middle] <= lambda) low = middle;
      else high = middle;
    }
    const span = lambdas[high] - lambdas[low];
    return { r: low, s: span > 0 ? Math.max(0, Math.min(1, (lambda - lambdas[low]) / span)) : 0 };
  };
  const normalAt = (j: number, lambda: number) => {
    const line = lines[j];
    const { r, s } = ringAt(lambda);
    const k0 = line.edge % edgeCount;
    const k1 = (line.edge + 1) % edgeCount;
    const pick = (rr: number, kk: number, weight: number) => {
      const n = gridNormals[rr][kk];
      const length = Math.hypot(n.x, n.y, n.z) || 1;
      return { x: (n.x / length) * weight, y: (n.y / length) * weight, z: (n.z / length) * weight };
    };
    const r1 = Math.min(ringCount - 1, r + 1);
    const parts = [
      pick(r, k0, (1 - line.t) * (1 - s)),
      pick(r, k1, line.t * (1 - s)),
      pick(r1, k0, (1 - line.t) * s),
      pick(r1, k1, line.t * s),
    ];
    const x = parts.reduce((sum, part) => sum + part.x, 0);
    const y = parts.reduce((sum, part) => sum + part.y, 0);
    const z = parts.reduce((sum, part) => sum + part.z, 0);
    const length = Math.hypot(x, y, z);
    if (length < 1e-12) return { x: line.nx, y: line.ny, z: 0 };
    return { x: x / length, y: y / length, z: z / length };
  };

  const positions: number[] = [];
  const normalSums: number[] = [];
  const uvs: number[] = [];
  // 同じ位置に来る点は1つの頂点にまとめる。中心線（λ=0）では左右の線が同じ
  // 点に集まり、屋根の頂部と床の中心（x=0）では正面部の輪が同じ点に重なる。
  // 別の頂点のままだと、ピラーに陰影の筋が出たり、面積0の三角形が残ったりする。
  /** 頂点がどの線のどの λ から作られたか（まとめた頂点は複数）。検査用。 */
  const vertexSources: Array<{ vertex: number; line: number; lambda: number }> = [];
  // 地と、塗る領域は、頂点を別に持つ（同じ位置でも uv が違う）。層ごとに「同じ位置は1つの頂点」にまとめる。
  const vertexLayer = (layerUvAt: NoseShellInput["uvAt"]) => {
    const vertexByPosition = new Map<string, number>();
    const vertexByLine = lines.map(() => new Map<number, number>());
    const has = (j: number, lambda: number) => vertexByLine[j].has(lambda);
    const create = (j: number, lambda: number) => {
      const known = vertexByLine[j].get(lambda);
      if (known !== undefined) return known;
      const { x, y, z } = linePoint(j, lambda);
      const key = `${x.toFixed(9)}:${y.toFixed(9)}:${z.toFixed(9)}`;
      let vertex = vertexByPosition.get(key);
      if (vertex === undefined) {
        positions.push(x, y, z);
        normalSums.push(0, 0, 0);
        uvs.push(...layerUvAt(x, y, z));
        vertex = positions.length / 3 - 1;
        vertexByPosition.set(key, vertex);
      }
      // まとめた頂点（中心線では左右の線）は、それぞれの線から見た法線を平均する。
      const normal = normalAt(j, lambda);
      normalSums[vertex * 3] += normal.x;
      normalSums[vertex * 3 + 1] += normal.y;
      normalSums[vertex * 3 + 2] += normal.z;
      vertexByLine[j].set(lambda, vertex);
      vertexSources.push({ vertex, line: j, lambda });
      return vertex;
    };
    return { create, has };
  };
  const { create: createVertex } = vertexLayer(uvAt);
  const paintLayer = vertexLayer(paintUvAt);
  const createPaintVertex = paintLayer.create;
  const createDetachedVertex = vertexLayer(uvAt).create;

  const stitched = stitchStrips({
    lineCount,
    bandIntervals,
    basePoints: () => lambdas,
    createVertex,
    // λ が増えると z は facing と逆向きへ進む（facing<0 なら z が増える）。
    flip: facing > 0,
  });
  const { pointsOnLine } = stitched;
  // 塗る領域。線の上の点は、地の側の点（輪の位置と、開口・領域の縁）も全部使う。地と領域が線の上で
  // 隣り合う所（領域の上下の辺）で、片方だけが辺を割ると、T 字に突き当たる頂点になる。
  const stitchRegion = (intervals: BandInterval[][], create: (j: number, lambda: number) => number) => (intervals.some((band) => band.length)
    ? stitchStrips({ lineCount, bandIntervals: intervals, basePoints: (j) => pointsOnLine[j], createVertex: create, flip: facing > 0 })
    : null);
  const painted = stitchRegion(paintIntervals, createPaintVertex);
  const detached = stitchRegion(detachedIntervals, createDetachedVertex);
  // 領域の区間の端は、地の側では開口の端として同じ線に置かれるので、逆向きの T 字もできない。
  // 頂点をまとめた結果、同じ頂点を2回使う三角形（面積0）は捨てる。
  const solidTriangles = (sources: ReadonlyArray<ReadonlyArray<number>>) => {
    const kept: number[] = [];
    for (const source of sources) {
      for (let t = 0; t < source.length; t += 3) {
        const [p, q, r] = [source[t], source[t + 1], source[t + 2]];
        if (p !== q && q !== r && r !== p) kept.push(p, q, r);
      }
    }
    return kept;
  };
  const indices = solidTriangles([stitched.indices, painted?.indices ?? []]);
  const detachedIndices = solidTriangles([detached?.indices ?? []]);

  // 開口の縁を一周の順に並べる：前の縁（λ の小さい側）を下から上へ、
  // 上の辺を前から後へ、後の縁を上から下へ、下の辺を後から前へ。上下の辺は
  // 線に沿うので、外側の帯がその線に置いた点（輪の位置など）も縁に含める。
  // 角では前後が同じ点になるので重複を除く。
  const holeLoops = holes.map((hole, h) => {
    if (hole.kind === "station" && hole.bothSides) return [];
    const onHole = lines
      .map((line, j) => ({ j, y: line.y, span: spans[h][j] }))
      .filter((entry): entry is { j: number; y: number; span: readonly [number, number] } => entry.span !== null)
      .sort((p, q) => p.y - q.y);
    const loop: number[] = [];
    const add = (vertex: number) => {
      if (loop[loop.length - 1] !== vertex && loop[0] !== vertex) loop.push(vertex);
    };
    const between = (j: number, from: number, to: number) => pointsOnLine[j]
      .filter((v) => v > from + STRIP_EPSILON && v < to - STRIP_EPSILON);
    if (onHole.length === 0) return loop;
    const first = onHole[0];
    const last = onHole[onHole.length - 1];
    onHole.forEach(({ j, span }) => add(createVertex(j, span[0])));
    between(last.j, last.span[0], last.span[1]).forEach((v) => add(createVertex(last.j, v)));
    [...onHole].reverse().forEach(({ j, span }) => add(createVertex(j, span[1])));
    between(first.j, first.span[0], first.span[1]).reverse().forEach((v) => add(createVertex(first.j, v)));
    return loop;
  });

  // 継ぎ目（λ=1）の頂点。塗る領域が継ぎ目まで続く線では、領域の側の頂点も挙げる。
  const joinVertices = lines.map((_, j) => ({ vertex: createVertex(j, 1), line: j }));
  lines.forEach((_, j) => {
    if (paintLayer.has(j, 1)) joinVertices.push({ vertex: createPaintVertex(j, 1), line: j });
  });
  const normals = normalSums.map((value, index) => {
    const base = index - (index % 3);
    const length = Math.hypot(normalSums[base], normalSums[base + 1], normalSums[base + 2]);
    return length > 0 ? value / length : 0;
  });
  return { positions, normals, uvs, indices, detachedIndices, lines, holeLoops, joinVertices, vertexSources };
}
