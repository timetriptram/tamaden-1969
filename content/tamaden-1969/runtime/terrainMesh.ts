// Pure query functions over a PLATEAU-derived terrain triangle mesh
// (see scripts/extract-plateau-dem.mjs for how the data is produced).
//
// Deliberately has NO file I/O. reference/licenses/PLATEAU_2025_V5_2026-08-12.md
// says PLATEAU-derived data is not cleared for runtime distribution until
// F01B, so nothing in this file may `import ... from ".../*.json"` the DEM —
// only a Node script (readFileSync, never bundled) may load the data and hand
// it to `buildTerrainIndex` here.
export interface TerrainMesh {
  /** Flat [x,y,z, x,y,z, x,y,z] per triangle, runtime tamaden-local-enu-v1 frame. */
  triangles: number[][];
}

export interface TerrainIndex {
  cellSizeM: number;
  bins: Map<string, number[]>;
  triangles: number[][];
}

const binKey = (bx: number, bz: number) => `${bx},${bz}`;

/**
 * Bin every triangle by its (x,z) bounding box so a query only has to look at
 * one cell. cellSizeM should be a few times the mesh's triangle size (PLATEAU
 * LOD1 relief here runs a few metres) so most triangles land in exactly one
 * bin and lookups stay O(1).
 */
export function buildTerrainIndex(mesh: TerrainMesh, cellSizeM = 20): TerrainIndex {
  const bins = new Map<string, number[]>();
  mesh.triangles.forEach((tri, index) => {
    const [x0, , z0, x1, , z1, x2, , z2] = tri;
    const minBX = Math.floor(Math.min(x0, x1, x2) / cellSizeM);
    const maxBX = Math.floor(Math.max(x0, x1, x2) / cellSizeM);
    const minBZ = Math.floor(Math.min(z0, z1, z2) / cellSizeM);
    const maxBZ = Math.floor(Math.max(z0, z1, z2) / cellSizeM);
    for (let bx = minBX; bx <= maxBX; bx += 1) {
      for (let bz = minBZ; bz <= maxBZ; bz += 1) {
        const key = binKey(bx, bz);
        let bucket = bins.get(key);
        if (!bucket) { bucket = []; bins.set(key, bucket); }
        bucket.push(index);
      }
    }
  });
  return { cellSizeM, bins, triangles: mesh.triangles };
}

/** Barycentric weights of (x,z) in triangle (x0,z0)(x1,z1)(x2,z2), ignoring y. */
function barycentric(x: number, z: number, x0: number, z0: number, x1: number, z1: number, x2: number, z2: number) {
  const denom = (z1 - z2) * (x0 - x2) + (x2 - x1) * (z0 - z2);
  if (Math.abs(denom) < 1e-9) return null; // degenerate triangle
  const w0 = ((z1 - z2) * (x - x2) + (x2 - x1) * (z - z2)) / denom;
  const w1 = ((z2 - z0) * (x - x2) + (x0 - x2) * (z - z2)) / denom;
  const w2 = 1 - w0 - w1;
  return { w0, w1, w2 };
}

const EPS = 1e-6;

/**
 * Interpolated terrain height at (x,z), or null if no triangle in the index
 * covers that point (outside the extracted corridor, or a genuine gap — e.g.
 * PLATEAU relief typically has no ground triangle under a building footprint
 * cut-out).
 */
export function heightAt(index: TerrainIndex, x: number, z: number): number | null {
  const bx = Math.floor(x / index.cellSizeM);
  const bz = Math.floor(z / index.cellSizeM);
  const bucket = index.bins.get(binKey(bx, bz));
  if (!bucket) return null;
  for (const i of bucket) {
    const [x0, y0, z0, x1, y1, z1, x2, y2, z2] = index.triangles[i];
    const bary = barycentric(x, z, x0, z0, x1, z1, x2, z2);
    if (!bary) continue;
    const { w0, w1, w2 } = bary;
    if (w0 < -EPS || w1 < -EPS || w2 < -EPS) continue;
    return w0 * y0 + w1 * y1 + w2 * y2;
  }
  return null;
}

/**
 * Same as heightAt, but if the exact bin has no covering triangle (typically
 * a point right on a bin boundary, or a small gap in the TIN), widen the
 * search to the 8 neighbouring bins before giving up. Slower; use for
 * validation/authoring tools, not per-frame queries.
 */
export function heightAtLenient(index: TerrainIndex, x: number, z: number): number | null {
  const direct = heightAt(index, x, z);
  if (direct !== null) return direct;
  const bx = Math.floor(x / index.cellSizeM);
  const bz = Math.floor(z / index.cellSizeM);
  const seen = new Set<number>();
  for (let dx = -1; dx <= 1; dx += 1) {
    for (let dz = -1; dz <= 1; dz += 1) {
      if (dx === 0 && dz === 0) continue;
      const bucket = index.bins.get(binKey(bx + dx, bz + dz));
      if (!bucket) continue;
      for (const i of bucket) {
        if (seen.has(i)) continue;
        seen.add(i);
        const [x0, y0, z0, x1, y1, z1, x2, y2, z2] = index.triangles[i];
        const bary = barycentric(x, z, x0, z0, x1, z1, x2, z2);
        if (!bary) continue;
        const { w0, w1, w2 } = bary;
        if (w0 < -EPS || w1 < -EPS || w2 < -EPS) continue;
        return w0 * y0 + w1 * y1 + w2 * y2;
      }
    }
  }
  return null;
}
