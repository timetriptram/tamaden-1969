/**
 * 押し出し面に開口を開けて三角形へ分ける。
 *
 * デハ200の外板は、絞り終端（車端から3,540 mm）より後ろでは同じ断面を
 * まっすぐ伸ばしただけの形をしている。従来はここも先頭部と同じ格子で
 * 34.7 mmごとの輪に刻み、窓と扉は「マスの中心が開口内なら捨てる」で
 * 開けていた。縁が格子へ量子化されるので、縁にかかるマスだけを
 * 8×8に細分していた。結果、形の上では1区間で足りる平坦区間が
 * 1両あたり約14万三角形になっていた。
 *
 * ここでは押し出し面を「断面の折れ線の各辺が作る、z方向に長い帯」の列として
 * 扱う。帯は平面なので、帯の中の開口は z の区間（角の丸みは台形）になる。
 * 帯を長さ方向に区切るのは開口の縁だけで、開口の上下端と角の円弧の高さには
 * 断面の辺の上に線を足す。
 *
 * - 面の形は変わらない。足す点は断面の辺（弦）の上に置くので、作られる面は
 *   従来の格子の面とまったく同じ平面の集まりになる。
 * - 開口の縁は格子の刻みではなく開口の輪郭そのものに載る。角の円弧だけは
 *   折れ線で近似する（既定の16分割で、半径100 mmの角の誤差は0.12 mm。
 *   従来の格子では縁が刻み46 mmの1/8＝約6 mmへ量子化されていた）。
 * - 帯の境の線上の点は両側の帯で共有するので、T字の継ぎ目はできない。
 * - 法線は面から解析的に与える。断面の頂点では従来の格子と同じ重み
 *   （両側の辺の長さ）、辺の途中の点では両端の法線の線形補間——従来の
 *   描画で画素ごとに補間されていた値と同じになる。
 */

import {
  STRIP_EPSILON,
  buildSectionLines,
  sectionVertexNormals,
  solidIntervals,
  stitchStrips,
  type BandInterval,
  type SectionPoint,
} from "./stripShell.ts";

export { sectionVertexNormals, type SectionPoint };

/** 側面の開口1つ。z は中心、上辺の両角は半径 topRadius、下辺の両角は bottomRadius の円弧。 */
export type ExtrusionOpening = Readonly<{
  side: -1 | 1;
  z: number;
  halfWidth: number;
  bottom: number;
  top: number;
  topRadius: number;
  /** 下辺の両角の半径（客窓、2026-10-23）。無ければ角は尖る。 */
  bottomRadius?: number;
  /**
   * 断面を左右とも床下まで切る（裾の台車の切り欠き）。side と onSideWall を見ない。
   * bottom は断面の底より下に置く。
   */
  throughSection?: boolean;
}>;

export type ExtrudedShellInput = Readonly<{
  /** 閉じた断面の折れ線。先頭と末尾は同じ点（θ=0 と 2π）。 */
  section: ReadonlyArray<SectionPoint>;
  /** 押し出しの両端。z0 < z1。 */
  z0: number;
  z1: number;
  openings: ReadonlyArray<ExtrusionOpening>;
  /** 開口を開けてよい側壁か。従来の判定と同じ条件を渡す。 */
  onSideWall: (x: number, y: number) => boolean;
  uvAt: (x: number, y: number, z: number) => readonly [number, number];
  /** 角の円弧（90°）の分割数。 */
  arcSegments?: number;
  /**
   * 線を足す高さ。省略すると開口の高さから決める。先頭部と継ぐときは、
   * 先頭部の開口の高さも含めた同じ値を両方へ渡す（継ぎ目で線が一致する）。
   */
  levelsBySide?: ReadonlyMap<number, ReadonlyArray<number>>;
}>;

export type ExtrudedShell = {
  positions: number[];
  normals: number[];
  uvs: number[];
  indices: number[];
};

/** 高さ y での開口の半幅。開口の外なら null。 */
export function openingHalfWidthAt(opening: ExtrusionOpening, y: number) {
  if (y < opening.bottom - STRIP_EPSILON || y > opening.top + STRIP_EPSILON) return null;
  const r = opening.topRadius;
  const rb = opening.bottomRadius ?? 0;
  if (rb && y < opening.bottom + rb) {
    const dy = Math.min(rb, opening.bottom + rb - y);
    return opening.halfWidth - rb + Math.sqrt(Math.max(0, rb * rb - dy * dy));
  }
  if (!r || y <= opening.top - r) return opening.halfWidth;
  const dy = Math.min(r, y - (opening.top - r));
  return opening.halfWidth - r + Math.sqrt(Math.max(0, r * r - dy * dy));
}

/** 開口の輪郭を折れ線で近似するときの高さの列（下端・円弧の標本・上端）。 */
export function openingLevels(opening: ExtrusionOpening, arcSegments = 16) {
  const levels = [opening.bottom, opening.top];
  const r = opening.topRadius;
  if (r) {
    for (let m = 0; m <= arcSegments; m += 1) {
      levels.push(opening.top - r + r * Math.sin((m / arcSegments) * (Math.PI / 2)));
    }
  }
  const rb = opening.bottomRadius ?? 0;
  if (rb) {
    for (let m = 0; m <= arcSegments; m += 1) {
      levels.push(opening.bottom + rb - rb * Math.sin((m / arcSegments) * (Math.PI / 2)));
    }
  }
  return levels;
}

/** 開口の高さを側ごとにまとめる。 */
export function openingLevelsBySide(openings: ReadonlyArray<ExtrusionOpening>, arcSegments = 16) {
  const levelsBySide = new Map<number, number[]>([[-1, []], [1, []]]);
  openings.forEach((opening) => {
    const sides = opening.throughSection ? [-1, 1] : [opening.side];
    sides.forEach((side) => levelsBySide.get(side)!.push(...openingLevels(opening, arcSegments)));
  });
  return levelsBySide;
}

export function buildExtrudedShell(input: ExtrudedShellInput): ExtrudedShell {
  const { section, z0, z1, openings, onSideWall, uvAt } = input;
  const arcSegments = input.arcSegments ?? 16;
  // 断面頂点と、開口の高さが辺を横切る点を通る線。足す点は断面の辺（弦）の
  // 上なので、面は従来の格子と同じ平面の集まりのまま。
  const lines = buildSectionLines(section, input.levelsBySide ?? openingLevelsBySide(openings, arcSegments));
  const lineCount = lines.length;
  const next = (j: number) => (j + 1) % lineCount;

  // 帯ごとの「面を張る区間」。両端の線での z の区間を持つ（角の丸みでは
  // 両端で幅が違う台形になる）。
  const bandIntervals = lines.map((a, j) => {
    const b = lines[next(j)];
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    const side = mx >= 0 ? 1 : -1;
    const holes: BandInterval[] = openings
      .filter((opening) => my > opening.bottom && my < opening.top
        && (opening.throughSection || (opening.side === side && onSideWall(mx, my))))
      .map((opening) => {
        const ha = openingHalfWidthAt(opening, a.y) ?? 0;
        const hb = openingHalfWidthAt(opening, b.y) ?? 0;
        return { la: opening.z - ha, ra: opening.z + ha, lb: opening.z - hb, rb: opening.z + hb };
      });
    return solidIntervals(z0, z1, holes);
  });

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const { indices } = stitchStrips({
    lineCount,
    bandIntervals,
    basePoints: () => [z0, z1],
    createVertex: (j, z) => {
      const line = lines[j];
      positions.push(line.x, line.y, z);
      normals.push(line.nx, line.ny, 0);
      uvs.push(...uvAt(line.x, line.y, z));
      return positions.length / 3 - 1;
    },
    // z は増える向きに並べている。
    flip: false,
  });
  return { positions, normals, uvs, indices };
}
