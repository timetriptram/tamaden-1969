// 2025年版の地面と路面を、1969年の軌道の高さに合わせる（道玄坂上の手前、作者 2026-11-17）。
//
// 2025年版でも電車は1969年のレールの高さを走り、レールの高さは変えない（1969年の側は変えない）。
// 2025年の地面（PLATEAU のDEM）と路面（LOD3・OSM の街路）は、道玄坂上の手前でレールより最大
// 1.3 m 高く（軌道が埋まる）、その先で最大1.5 m 低く（道床が浮く）、交差点では LOD3 の歩道が
// 併用軌道のレールを覆っていた。そこで2025年の側を、軌道の帯（中心から ±BAND_HALF_M）の中だけ
// 道床・舗装の高さへ寄せ、帯の外 FEATHER_M でもとの高さへなめらかに戻す。
//
// 2026-11-04 には、溝を切って地面を下げる案を「今は無い溝を作る」として採らず、埋まった所を
// 透かしていた（createScene の applyBuriedTrackRevealNodes）。2026-11-17 に作者が「2025側を
// 変えるべき」として、この区間は地面を合わせる方へ替えた。透かしはほかの区間のために残す。
import * as THREE from "three";
import { DEDICATED_TRACK_END_M, worldPoint } from "./routeFrame";
import { FLAT_BOTTOM_RAIL_HEIGHT_M, RAIL_TOP_Y } from "./trackGeometry.ts";
import { SHARED_TRACK_START } from "./tamadenRoute.ts";

/** 合わせる区間 [m]。始まりは、2025年の地面がレールの高さと交わる所（犬走りの外縁の下の地形を測った）。 */
export const TRACK_CONFORM_FROM_M = 300;
/** 終わり。道玄坂上の交差点（SHARED_TRACK_START）の先、LOD3 の交差点の路面を渡りきる所まで。 */
export const TRACK_CONFORM_TO_M = SHARED_TRACK_START + 20;
/** 帯の半幅 [m]。専用軌道の犬走りの外縁（routeBed.ts の DEDICATED_BED_HALF_WIDTH_M）と同じ。 */
const BAND_HALF_M = 5.3;
/** 帯の外で、もとの高さへ戻す幅 [m]（宣言値）。地面の格子（10 m）より短いと、段に見える。 */
const FEATHER_M = 6;
/** 区間の両端で、合わせる強さを0へ戻す長さ [m]。 */
const END_FADE_M = 10;
/** 専用軌道：犬走りの上面（枕木の上面の0.07 m 下）の、さらに0.05 m 下。道床が地面の上に見える。 */
const DEDICATED_SURFACE_Y_M = RAIL_TOP_Y - FLAT_BOTTOM_RAIL_HEIGHT_M - 0.07 - 0.05;
/** 併用軌道：レール面の0.03 m 下。1969年の舗装（レール面の0.003 m 下）とレールの頭が上に見える。 */
const EMBEDDED_SURFACE_Y_M = RAIL_TOP_Y - 0.03;
/** 専用軌道から併用軌道へ、目標の高さを移す長さ [m]。 */
const TRANSITION_M = 4;
/** 細かく割る三角形の辺の長さ [m]。 */
const SUBDIVIDE_STEP_M = 1;

export interface TrackConform {
  /** 合わせる範囲の外接矩形（帯と戻す幅を含む）。 */
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  /** (x, z) の面の高さ y を、合わせた高さにする。範囲の外では y のまま。 */
  conform(x: number, y: number, z: number): number;
  /** (x, z) が合わせる範囲（帯と戻す幅）にかかるか。 */
  touches(x: number, z: number, marginM: number): boolean;
}

/**
 * `offsetM` は目標の高さからのずらし。地面は路面より下に置く（-0.05 m）。同じ目標へ寄せると、
 * 帯の脇で地面と LOD3 の路面が同じ高さになってちらついた（もとは地面が路面の下にある、
 * corridorFabric.ts の clampHeightGrid）。
 */
export function createTrackConform(offsetM = 0, fromM = TRACK_CONFORM_FROM_M, toM = TRACK_CONFORM_TO_M): TrackConform {
  const points: Array<{ x: number; z: number; s: number; target: number }> = [];
  for (let s = fromM; s <= toM + 1e-6; s += 1) {
    const p = worldPoint(s);
    const t = THREE.MathUtils.clamp((s - DEDICATED_TRACK_END_M) / TRANSITION_M + 0.5, 0, 1);
    points.push({ x: p.x, z: p.z, s, target: p.y + THREE.MathUtils.lerp(DEDICATED_SURFACE_Y_M, EMBEDDED_SURFACE_Y_M, t) + offsetM });
  }
  const reach = BAND_HALF_M + FEATHER_M;
  const bounds = {
    minX: Math.min(...points.map((p) => p.x)) - reach, maxX: Math.max(...points.map((p) => p.x)) + reach,
    minZ: Math.min(...points.map((p) => p.z)) - reach, maxZ: Math.max(...points.map((p) => p.z)) + reach,
  };
  // 線分を CHUNK 本ずつ外接箱にまとめ、箱までの距離が今の最短以上か `cutoff` 以上の束は飛ばす。
  // 束は番号順に調べ、等距離は先の線分が勝つので、最短が `cutoff` より近ければ全部なめたときと同じ答えになる。
  // `cutoff` より遠いときは、使う側（帯にかかるか）の答えが同じになる。道の頂点ごとに呼ぶので、全部なめて
  // いた間は2025年版の街路の組み立ての大半がここだった（2026-11-30）。
  const CHUNK = 8;
  const chunks: Array<{ first: number; last: number; minX: number; maxX: number; minZ: number; maxZ: number }> = [];
  for (let first = 0; first + 1 < points.length; first += CHUNK) {
    const last = Math.min(first + CHUNK, points.length - 1);
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = first; i <= last; i += 1) {
      minX = Math.min(minX, points[i].x); maxX = Math.max(maxX, points[i].x);
      minZ = Math.min(minZ, points[i].z); maxZ = Math.max(maxZ, points[i].z);
    }
    chunks.push({ first, last, minX, maxX, minZ, maxZ });
  }
  // 答えの入れ物は1つを使い回す（道の頂点の数だけ呼ぶ）。次に呼ぶまでに読み終えること。
  const found = { d: Infinity, s: 0, target: 0 };
  /** 中心線までの水平距離と、その点の距離程・目標の高さ。 */
  const nearest = (x: number, z: number, cutoff: number) => {
    let best = Infinity;
    let s = 0;
    let target = 0;
    for (const chunk of chunks) {
      if (Math.hypot(Math.max(chunk.minX - x, 0, x - chunk.maxX), Math.max(chunk.minZ - z, 0, z - chunk.maxZ)) >= Math.min(best, cutoff)) continue;
      for (let i = chunk.first; i < chunk.last; i += 1) {
        const a = points[i];
        const b = points[i + 1];
        const abx = b.x - a.x;
        const abz = b.z - a.z;
        const k = THREE.MathUtils.clamp(((x - a.x) * abx + (z - a.z) * abz) / (abx * abx + abz * abz || 1), 0, 1);
        const d = Math.hypot(x - (a.x + abx * k), z - (a.z + abz * k));
        if (d < best) {
          best = d;
          s = a.s + (b.s - a.s) * k;
          target = a.target + (b.target - a.target) * k;
        }
      }
    }
    found.d = best;
    found.s = s;
    found.target = target;
    return found;
  };
  const inBounds = (x: number, z: number, margin: number) =>
    x >= bounds.minX - margin && x <= bounds.maxX + margin && z >= bounds.minZ - margin && z <= bounds.maxZ + margin;
  return {
    bounds,
    conform(x, y, z) {
      if (!inBounds(x, z, 0)) return y;
      const { d, s, target } = nearest(x, z, reach);
      if (d >= reach) return y;
      const across = 1 - THREE.MathUtils.smoothstep(d, BAND_HALF_M, reach);
      const along = Math.min(THREE.MathUtils.smoothstep(s, fromM, fromM + END_FADE_M), 1 - THREE.MathUtils.smoothstep(s, toM - END_FADE_M, toM));
      return y + (target - y) * across * along;
    },
    touches(x, z, marginM) {
      return inBounds(x, z, marginM) && nearest(x, z, reach + marginM).d < reach + marginM;
    },
  };
}

/**
 * 形を、合わせる範囲にかかる三角形だけ細かく割ってから、高さを合わせた写しにする。
 * 範囲にかからない三角形はそのまま。position・uv・color を持ち越し、法線は作り直す。
 * 割らない三角形と接する辺は、合わせる強さが0の所にあるので、割った側の点も辺の上に乗る。
 */
export function conformGeometryToTrack(geometry: THREE.BufferGeometry, conform: TrackConform): THREE.BufferGeometry {
  const source = geometry.index ? geometry.toNonIndexed() : geometry;
  const position = source.getAttribute("position");
  // 三角形ごと・割った点ごとに小さな配列を作ると、街1つで数百 MB の使い捨てになる（2026-12-27）。
  // 書き出しは伸びる入れ物へ、途中の値は決まった置き場へ書く。
  const channels = ["position", "uv", "color"].filter((name) => source.getAttribute(name)).map((name) => {
    const attribute = source.getAttribute(name);
    return { name, attribute, itemSize: attribute.itemSize, corners: new Float64Array(3 * attribute.itemSize), out: new Float32Array(position.count * attribute.itemSize), length: 0 };
  });
  const room = (channel: (typeof channels)[number]) => {
    if (channel.length + channel.itemSize <= channel.out.length) return;
    const wider = new Float32Array(Math.max(channel.out.length * 2, 64));
    wider.set(channel.out);
    channel.out = wider;
  };
  const point = new Float64Array(3);
  /** 三角形の角からの割合 (u, v) の点を、高さを合わせて書き足す。 */
  const emit = (u: number, v: number) => {
    for (const channel of channels) {
      const { corners, itemSize } = channel;
      room(channel);
      const isPosition = channel.name === "position";
      const { out } = channel;
      for (let k = 0; k < itemSize; k += 1) {
        const value = corners[k] * (1 - u - v) + corners[itemSize + k] * u + corners[2 * itemSize + k] * v;
        if (isPosition) point[k] = value;
        else out[channel.length + k] = value;
      }
      if (isPosition) {
        out[channel.length] = point[0];
        out[channel.length + 1] = conform.conform(point[0], point[1], point[2]);
        out[channel.length + 2] = point[2];
      }
      channel.length += itemSize;
    }
  };
  /** `back` 個前に書いた点を、もう一度書く（隣の三角形と同じ点）。 */
  const repeat = (back: number) => {
    for (const channel of channels) {
      room(channel);
      channel.out.copyWithin(channel.length, channel.length - back * channel.itemSize, channel.length - (back - 1) * channel.itemSize);
      channel.length += channel.itemSize;
    }
  };
  const p = channels[0].corners;
  let changed = false;
  for (let t = 0; t < position.count; t += 3) {
    for (const { attribute, itemSize, corners } of channels) {
      for (let corner = 0; corner < 3; corner += 1) for (let k = 0; k < itemSize; k += 1) corners[corner * itemSize + k] = attribute.getComponent(t + corner, k);
    }
    const longest = Math.max(
      Math.hypot(p[0] - p[3], p[2] - p[5]),
      Math.hypot(p[3] - p[6], p[5] - p[8]),
      Math.hypot(p[6] - p[0], p[8] - p[2]),
    );
    const cx = (p[0] + p[3] + p[6]) / 3;
    const cz = (p[2] + p[5] + p[8]) / 3;
    if (!conform.touches(cx, cz, longest)) {
      for (const channel of channels) {
        for (let k = 0; k < 3 * channel.itemSize; k += channel.itemSize) {
          room(channel);
          for (let c = 0; c < channel.itemSize; c += 1) channel.out[channel.length + c] = channel.corners[k + c];
          channel.length += channel.itemSize;
        }
      }
      continue;
    }
    changed = true;
    const n = Math.max(1, Math.min(48, Math.ceil(longest / SUBDIVIDE_STEP_M)));
    for (let j = 0; j < n; j += 1) {
      for (let i = 0; i + j < n; i += 1) {
        emit(i / n, j / n);
        emit((i + 1) / n, j / n);
        emit(i / n, (j + 1) / n);
        if (i + j + 1 >= n) continue;
        repeat(2);
        emit((i + 1) / n, (j + 1) / n);
        repeat(3);
      }
    }
  }
  if (!changed) {
    if (source !== geometry) source.dispose();
    return geometry;
  }
  const result = new THREE.BufferGeometry();
  for (const { name, itemSize, out, length } of channels) result.setAttribute(name, new THREE.BufferAttribute(out.slice(0, length), itemSize));
  result.computeVertexNormals();
  result.computeBoundingSphere();
  if (source !== geometry) source.dispose();
  geometry.dispose();
  return result;
}
