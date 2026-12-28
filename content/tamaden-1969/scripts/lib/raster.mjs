// Small raster helpers shared by the Phase 2 road-network pipeline.
// Node-only tooling (operates on PLATEAU-derived and aerial data, neither of
// which may ship).

/** Fixed-resolution occupancy grid over a runtime-frame bounding box. */
export function createGrid(bounds, cellSizeM) {
  const width = Math.ceil((bounds.maxX - bounds.minX) / cellSizeM);
  const height = Math.ceil((bounds.maxZ - bounds.minZ) / cellSizeM);
  return {
    bounds,
    cellSizeM,
    width,
    height,
    data: new Uint8Array(width * height),
    worldOf(col, row) {
      return {
        x: bounds.minX + (col + 0.5) * cellSizeM,
        z: bounds.minZ + (row + 0.5) * cellSizeM,
      };
    },
    cellOf(x, z) {
      return {
        col: Math.floor((x - bounds.minX) / cellSizeM),
        row: Math.floor((z - bounds.minZ) / cellSizeM),
      };
    },
    at(col, row) {
      if (col < 0 || row < 0 || col >= width || row >= height) return 0;
      return this.data[row * width + col];
    },
    set(col, row, value) {
      if (col < 0 || row < 0 || col >= width || row >= height) return;
      this.data[row * width + col] = value;
    },
  };
}

/**
 * Scanline-fill a polygon ring (array of [x,z]) into the grid.
 * Uses the even-odd rule against cell centres, which is what makes adjacent
 * road polygons sharing an edge fill without leaving a one-cell seam between
 * them - important here because PLATEAU splits a single carriageway into many
 * abutting surfaces.
 */
export function fillRing(grid, ring, value = 1) {
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const [, z] of ring) {
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  const startRow = Math.max(0, grid.cellOf(0, minZ).row);
  const endRow = Math.min(grid.height - 1, grid.cellOf(0, maxZ).row);
  for (let row = startRow; row <= endRow; row += 1) {
    const zLine = grid.bounds.minZ + (row + 0.5) * grid.cellSizeM;
    const crossings = [];
    for (let i = 0; i < ring.length; i += 1) {
      const [x0, z0] = ring[i];
      const [x1, z1] = ring[(i + 1) % ring.length];
      if (z0 === z1) continue;
      if (zLine < Math.min(z0, z1) || zLine >= Math.max(z0, z1)) continue;
      crossings.push(x0 + ((zLine - z0) / (z1 - z0)) * (x1 - x0));
    }
    if (crossings.length < 2) continue;
    crossings.sort((a, b) => a - b);
    for (let i = 0; i + 1 < crossings.length; i += 2) {
      const colStart = Math.max(0, grid.cellOf(crossings[i], 0).col);
      const colEnd = Math.min(grid.width - 1, grid.cellOf(crossings[i + 1], 0).col);
      for (let col = colStart; col <= colEnd; col += 1) grid.set(col, row, value);
    }
  }
}

/**
 * Chamfer distance transform (3-4 kernel), in cells, from every zero cell to
 * the nearest non-zero cell — or with `invert`, from every non-zero cell to
 * the nearest zero cell (i.e. distance to the edge of the filled area, which
 * is what gives a road's half-width at its centreline).
 */
export function distanceTransform(grid, { invert = false } = {}) {
  const { width, height } = grid;
  const INF = 1e9;
  const dist = new Float32Array(width * height);
  for (let i = 0; i < dist.length; i += 1) {
    const filled = grid.data[i] !== 0;
    const isSource = invert ? !filled : filled;
    dist[i] = isSource ? 0 : INF;
  }
  const D1 = 1;
  const D2 = Math.SQRT2;
  for (let row = 0; row < height; row += 1) {
    for (let col = 0; col < width; col += 1) {
      const i = row * width + col;
      let best = dist[i];
      if (col > 0) best = Math.min(best, dist[i - 1] + D1);
      if (row > 0) best = Math.min(best, dist[i - width] + D1);
      if (row > 0 && col > 0) best = Math.min(best, dist[i - width - 1] + D2);
      if (row > 0 && col + 1 < width) best = Math.min(best, dist[i - width + 1] + D2);
      dist[i] = best;
    }
  }
  for (let row = height - 1; row >= 0; row -= 1) {
    for (let col = width - 1; col >= 0; col -= 1) {
      const i = row * width + col;
      let best = dist[i];
      if (col + 1 < width) best = Math.min(best, dist[i + 1] + D1);
      if (row + 1 < height) best = Math.min(best, dist[i + width] + D1);
      if (row + 1 < height && col + 1 < width) best = Math.min(best, dist[i + width + 1] + D2);
      if (row + 1 < height && col > 0) best = Math.min(best, dist[i + width - 1] + D2);
      dist[i] = best;
    }
  }
  return dist;
}

/**
 * Morphological closing (dilate then erode) by a square structuring element.
 * PLATEAU splits one carriageway into many abutting surfaces whose shared
 * edges do not always land on the same rasterised cell, leaving hairline
 * gaps; those gaps become spurious skeleton branches and false junctions.
 * Closing first is what makes the skeleton usable.
 */
export function close(grid, radiusCells = 1) {
  const { width, height } = grid;
  const dilated = new Uint8Array(grid.data.length);
  for (let row = 0; row < height; row += 1) {
    for (let col = 0; col < width; col += 1) {
      let hit = 0;
      for (let dr = -radiusCells; dr <= radiusCells && !hit; dr += 1) {
        for (let dc = -radiusCells; dc <= radiusCells; dc += 1) {
          if (grid.at(col + dc, row + dr)) { hit = 1; break; }
        }
      }
      dilated[row * width + col] = hit;
    }
  }
  const at = (data, col, row) => (col < 0 || row < 0 || col >= width || row >= height ? 0 : data[row * width + col]);
  const eroded = new Uint8Array(grid.data.length);
  for (let row = 0; row < height; row += 1) {
    for (let col = 0; col < width; col += 1) {
      let all = 1;
      for (let dr = -radiusCells; dr <= radiusCells && all; dr += 1) {
        for (let dc = -radiusCells; dc <= radiusCells; dc += 1) {
          if (!at(dilated, col + dc, row + dr)) { all = 0; break; }
        }
      }
      eroded[row * width + col] = all;
    }
  }
  grid.data.set(eroded);
  return grid;
}

/**
 * Remove skeleton spurs: short dead-end branches produced by irregularities
 * on the boundary of the filled area rather than by real streets. Without
 * this, thinning a wide carriageway yields a centreline plus a bristle of
 * stubs, every one of which registers as a junction.
 */
export function pruneSpurs(skeleton, width, height, maxLengthCells, rounds = 6) {
  const NEIGHBOURS8 = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]];
  const at = (col, row) => (col < 0 || row < 0 || col >= width || row >= height ? 0 : skeleton[row * width + col]);
  const neighbours = (col, row) => {
    const out = [];
    for (const [dc, dr] of NEIGHBOURS8) if (at(col + dc, row + dr)) out.push([col + dc, row + dr]);
    return out;
  };
  for (let round = 0; round < rounds; round += 1) {
    const endpoints = [];
    for (let row = 0; row < height; row += 1) {
      for (let col = 0; col < width; col += 1) {
        if (skeleton[row * width + col] && neighbours(col, row).length === 1) endpoints.push([col, row]);
      }
    }
    if (endpoints.length === 0) break;
    let removed = 0;
    for (const [startCol, startRow] of endpoints) {
      if (!at(startCol, startRow)) continue;
      const branch = [[startCol, startRow]];
      let prev = null;
      let cur = [startCol, startRow];
      let hitJunction = false;
      while (branch.length <= maxLengthCells) {
        const next = neighbours(cur[0], cur[1]).filter(([c, r]) => !(prev && c === prev[0] && r === prev[1]));
        if (next.length === 0) break;          // isolated fragment
        if (next.length > 1) { hitJunction = true; break; } // reached a real junction
        prev = cur;
        cur = next[0];
        branch.push(cur);
      }
      // Delete only if the branch is short AND terminates at a junction (a
      // genuine stub off a street). A short isolated fragment is left alone;
      // it may be a real short street the raster clipped.
      if (hitJunction && branch.length <= maxLengthCells) {
        for (const [c, r] of branch.slice(0, -1)) skeleton[r * width + c] = 0;
        removed += 1;
      }
    }
    if (removed === 0) break;
  }
  return skeleton;
}

/**
 * Zhang-Suen thinning to a 1-cell-wide skeleton. Operates on a copy; returns
 * a new Uint8Array. This is what turns PLATEAU's road AREAS into something
 * that can carry centrelines and junctions, which the source data has none of.
 */
export function thin(grid) {
  const { width, height } = grid;
  const image = Uint8Array.from(grid.data, (v) => (v ? 1 : 0));
  const at = (col, row) => (col < 0 || row < 0 || col >= width || row >= height ? 0 : image[row * width + col]);
  let changed = true;
  let guard = 0;
  while (changed && guard < 200) {
    changed = false;
    guard += 1;
    for (const step of [0, 1]) {
      const doomed = [];
      for (let row = 1; row < height - 1; row += 1) {
        for (let col = 1; col < width - 1; col += 1) {
          if (!at(col, row)) continue;
          const p2 = at(col, row - 1);
          const p3 = at(col + 1, row - 1);
          const p4 = at(col + 1, row);
          const p5 = at(col + 1, row + 1);
          const p6 = at(col, row + 1);
          const p7 = at(col - 1, row + 1);
          const p8 = at(col - 1, row);
          const p9 = at(col - 1, row - 1);
          const neighbours = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
          if (neighbours < 2 || neighbours > 6) continue;
          const sequence = [p2, p3, p4, p5, p6, p7, p8, p9, p2];
          let transitions = 0;
          for (let i = 0; i < 8; i += 1) if (sequence[i] === 0 && sequence[i + 1] === 1) transitions += 1;
          if (transitions !== 1) continue;
          if (step === 0) {
            if (p2 * p4 * p6 !== 0) continue;
            if (p4 * p6 * p8 !== 0) continue;
          } else {
            if (p2 * p4 * p8 !== 0) continue;
            if (p2 * p6 * p8 !== 0) continue;
          }
          doomed.push(row * width + col);
        }
      }
      if (doomed.length > 0) {
        changed = true;
        for (const i of doomed) image[i] = 0;
      }
    }
  }
  return image;
}
