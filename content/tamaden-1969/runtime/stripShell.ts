/**
 * 外板を「断面の線に沿った帯」の列として張る共通部品。
 *
 * 外板は、断面の折れ線の各点を通って長手方向へ伸びる線（line）の束として
 * 扱える。平坦区間では線は z 方向の直線、先頭部では輪の位置 λ に沿った曲線
 * になる。隣り合う2本の線のあいだが帯で、開口は帯の中の「長手方向の区間」
 * （両端の線で幅の違う台形）として表せる。
 *
 * - 線は、断面の頂点に加えて、開口の縁の高さが断面の辺を横切るところに足す。
 *   これで帯の中の開口の縁は、輪郭の1辺（または円弧の1区間）だけになる。
 * - 帯は開口の縁と、呼び出し側が渡す基準点（先頭部の輪など）でだけ区切る。
 * - 帯の境の線上の点は両側の帯で共有するので、T字の継ぎ目ができない。
 *
 * 三角形は (線の番号 u, 長手の位置 v) の平面で反時計回りに作る。v が z の
 * 増える向きなら外向き（従来の格子と同じ巻き方）。逆なら呼び出し側で裏返す。
 */

export type SectionPoint = Readonly<{ x: number; y: number }>;

/** 断面上の線。edge は断面の辺の番号、t はその辺の上の位置（0 なら頂点）。 */
export type SectionLine = Readonly<{ x: number; y: number; nx: number; ny: number; edge: number; t: number }>;

/** 帯の中で面を張る区間。両端の線での長手位置。 */
export type BandInterval = { la: number; ra: number; lb: number; rb: number };

export const STRIP_EPSILON = 1e-9;

/** 断面の辺の外向き法線（z が増える向きに輪を並べた従来の巻き方と同じ）。 */
export function edgeNormal(a: SectionPoint, b: SectionPoint) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  return { nx: dy / length, ny: -dx / length, length };
}

/**
 * 断面頂点の法線。従来の格子（四角形を対角で2分割、刻みは等間隔）では、
 * 頂点に接する三角形が両側の帯に3枚ずつで、面積は辺の長さに比例する。
 */
export function sectionVertexNormals(section: ReadonlyArray<SectionPoint>) {
  const edgeCount = section.length - 1;
  const edges = Array.from({ length: edgeCount }, (_, k) => edgeNormal(section[k], section[k + 1]));
  return section.map((_, k) => {
    const before = edges[(k - 1 + edgeCount) % edgeCount];
    const after = edges[k % edgeCount];
    const nx = before.nx * before.length + after.nx * after.length;
    const ny = before.ny * before.length + after.ny * after.length;
    const length = Math.hypot(nx, ny);
    return { nx: nx / length, ny: ny / length };
  });
}

function uniqueSorted(values: ReadonlyArray<number>) {
  const sorted = [...values].sort((p, q) => p - q);
  return sorted.filter((value, index) => index === 0 || value - sorted[index - 1] > STRIP_EPSILON);
}

/**
 * 線の列。閉じた断面（先頭と末尾が同じ点）の各頂点と、各側（xの符号）の
 * 高さ levels が辺を横切る点。最後の辺は最初の線へ戻る（θ=2π の線は作らない）。
 * 平坦区間と先頭部は同じ levels でこれを呼ぶので、継ぎ目で線が一致する。
 */
export function buildSectionLines(section: ReadonlyArray<SectionPoint>, levelsBySide: ReadonlyMap<number, ReadonlyArray<number>>): SectionLine[] {
  const edgeCount = section.length - 1;
  const vertexNormals = sectionVertexNormals(section);
  const lines: SectionLine[] = [];
  for (let k = 0; k < edgeCount; k += 1) {
    const a = section[k];
    const b = section[k + 1];
    const na = vertexNormals[k];
    const nb = vertexNormals[k + 1];
    lines.push({ x: a.x, y: a.y, nx: na.nx, ny: na.ny, edge: k, t: 0 });
    const side = (a.x + b.x) / 2 >= 0 ? 1 : -1;
    const low = Math.min(a.y, b.y);
    const high = Math.max(a.y, b.y);
    // 同じ高さが別の計算経路で僅かに違う値になっても（1.84−0.45 と 1.39 など）、
    // ほぼ重なった線を2本作らないよう、近い高さは1つにまとめる。
    const params = uniqueSorted((levelsBySide.get(side) ?? [])
      .filter((y) => y > low + STRIP_EPSILON && y < high - STRIP_EPSILON))
      .map((y) => (y - a.y) / (b.y - a.y))
      .sort((p, q) => p - q);
    params.forEach((t) => {
      const nx = na.nx + (nb.nx - na.nx) * t;
      const ny = na.ny + (nb.ny - na.ny) * t;
      const length = Math.hypot(nx, ny);
      lines.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, nx: nx / length, ny: ny / length, edge: k, t });
    });
  }
  return lines;
}

/**
 * 長手区間 [v0, v1] から穴の区間を除いた、面を張る区間の列。
 * 穴は帯の両端の線での区間 {la, ra, lb, rb}。重ならない前提で、左から順に並べる。
 */
export function solidIntervals(v0: number, v1: number, holes: ReadonlyArray<BandInterval>): BandInterval[] {
  const sorted = [...holes].sort((p, q) => (p.la + p.lb) - (q.la + q.lb));
  const intervals: BandInterval[] = [];
  let la = v0;
  let lb = v0;
  sorted.forEach((hole) => {
    const holeLa = Math.max(v0, Math.min(v1, hole.la));
    const holeLb = Math.max(v0, Math.min(v1, hole.lb));
    if (holeLa > la + STRIP_EPSILON || holeLb > lb + STRIP_EPSILON) {
      intervals.push({ la, ra: Math.max(la, holeLa), lb, rb: Math.max(lb, holeLb) });
    }
    la = Math.max(la, Math.min(v1, hole.ra));
    lb = Math.max(lb, Math.min(v1, hole.rb));
  });
  if (la < v1 - STRIP_EPSILON || lb < v1 - STRIP_EPSILON) intervals.push({ la, ra: v1, lb, rb: v1 });
  return intervals;
}

export type StitchInput = Readonly<{
  lineCount: number;
  /** 帯 j（線 j と線 (j+1)%lineCount のあいだ）の面を張る区間。 */
  bandIntervals: ReadonlyArray<ReadonlyArray<BandInterval>>;
  /** 線ごとに必ず置く点（両端、先頭部の輪の位置など）。区間の外のものは使われない。 */
  basePoints: (line: number) => ReadonlyArray<number>;
  /** 線 line の長手位置 v に頂点を作り、その番号を返す（同じ点では1回だけ呼ばれる）。 */
  createVertex: (line: number, v: number) => number;
  /** v が z の増える向きと逆なら true。三角形を裏返す。 */
  flip: boolean;
}>;

/**
 * 帯を三角形で張る。indices は頂点番号の3つ組の列、pointsOnLine は線ごとの
 * 点の位置（昇順）。開口の上下の辺は線に沿うので、縁を一周するときはこの点を使う。
 */
export function stitchStrips(input: StitchInput) {
  const { lineCount, bandIntervals, basePoints, createVertex, flip } = input;
  const next = (j: number) => (j + 1) % lineCount;

  // 線ごとの点。基準点と、隣り合う2本の帯の区間端をすべて集める。
  const pointsOnLine = Array.from({ length: lineCount }, (_, j) => new Set<number>(basePoints(j)));
  bandIntervals.forEach((intervals, j) => intervals.forEach(({ la, ra, lb, rb }) => {
    pointsOnLine[j].add(la).add(ra);
    pointsOnLine[next(j)].add(lb).add(rb);
  }));
  const sortedPoints = pointsOnLine.map((points) => {
    const sorted = [...points].sort((p, q) => p - q);
    return sorted.filter((value, index) => index === 0 || value - sorted[index - 1] > STRIP_EPSILON);
  });
  const vertexCache = sortedPoints.map((points) => new Array<number | undefined>(points.length));
  const vertexAt = (line: number, index: number) => {
    let vertex = vertexCache[line][index];
    if (vertex === undefined) {
      vertex = createVertex(line, sortedPoints[line][index]);
      vertexCache[line][index] = vertex;
    }
    return vertex;
  };

  const indices: number[] = [];
  const push = (p: number, q: number, r: number) => {
    if (flip) indices.push(p, r, q);
    else indices.push(p, q, r);
  };
  bandIntervals.forEach((intervals, j) => {
    intervals.forEach(({ la, ra, lb, rb }) => {
      const pick = (line: number, from: number, to: number) => {
        const picked: Array<{ v: number; vertex: () => number }> = [];
        sortedPoints[line].forEach((v, index) => {
          if (v >= from - STRIP_EPSILON && v <= to + STRIP_EPSILON) picked.push({ v, vertex: () => vertexAt(line, index) });
        });
        return picked;
      };
      const sideA = pick(j, la, ra);
      const sideB = pick(next(j), lb, rb);
      if (sideA.length + sideB.length < 3) return;
      // 2本の折れ線のあいだをジッパーのように閉じる。長手位置の小さいほうから
      // 進む。(u, v) 平面ではどの順に進んでも三角形は裏返らないが、位置の近い
      // 点どうしを結ぶと三角形が帯を斜めに横切らない——先頭部は長手方向にも
      // 曲がっているので、斜めの細長い三角形は面から浮く。両側の点が同じ位置に
      // 並ぶとき（穴の無い帯）は、従来の格子と同じ対角線になる。
      let i = 0;
      let k = 0;
      while (i < sideA.length - 1 || k < sideB.length - 1) {
        const advanceA = k >= sideB.length - 1
          || (i < sideA.length - 1 && sideA[i + 1].v <= sideB[k + 1].v);
        if (advanceA) {
          push(sideA[i].vertex(), sideB[k].vertex(), sideA[i + 1].vertex());
          i += 1;
        } else {
          push(sideA[i].vertex(), sideB[k].vertex(), sideB[k + 1].vertex());
          k += 1;
        }
      }
    });
  });
  return { indices, pointsOnLine: sortedPoints, vertexAt };
}
