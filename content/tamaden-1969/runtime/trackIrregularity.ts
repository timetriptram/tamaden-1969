/*
 * レールの上下の凹凸（2026-12-30）。three.js には依存しない。
 *
 * 揺れの元を、車両でなく線路の側に置く。凹凸は距離程に固定してあり、5軸が順に同じ所を踏む。
 * だから、遅く走ればゆっくり、速く走れば細かく揺れ、戻って来れば同じ所で同じに揺れる。
 *
 * - 形は、米国の連邦鉄道局（FRA）が線路の実測からまとめた、軌道の級ごとの波数スペクトル。
 *     上下        S_v(Ω) = k·A_v·Ω_c² / (Ω²·(Ω²＋Ω_c²))
 *     左右の高さの差 S_c(Ω) = 4k·A_v·Ω_c² / ((Ω²＋Ω_c²)(Ω²＋Ω_s²))
 *   このスペクトルになるように、波長の違う正弦波を、決まった種の位相で足す。
 * - 波長は 1.524 m（スペクトルの範囲の下の端）から、定尺レールの1本分まで。それより長い
 *   うねりは、線路の縦断（tamadenRoute.ts）が持つので、ここでは二重に入れない。
 * - 継目は、その中の深いくぼみとして、左右のレールの同じ所に入れる。
 *
 * 玉川線の線路を測った記録は無いので、どの級に当たるかは置いた値（assumed）。
 * 値と根拠は `REF-VEH-DEHA200-PERFORMANCE` の `ride.trackIrregularity`。
 */
import vehicle from "../reference/annotations/REF-VEH-DEHA200-PERFORMANCE.json" with { type: "json" };
import { RAIL_JOINT_PITCH_M } from "./railJoints.ts";
import { ROUTE_LENGTH } from "./tamadenRoute.ts";

const SPEC = vehicle.ride.trackIrregularity;
const DIP = vehicle.ride.verticalModel;

export interface TrackSpectrum { av: number; omegaC: number; omegaS: number }
export const TRACK_SPECTRA = SPEC.classes.value as Record<string, TrackSpectrum>;

const CM2 = 1e-4;
/** 上下の凹凸のスペクトル（m²/(rad/m)）。 */
export const profileSpectrum = (omega: number, { av, omegaC }: TrackSpectrum) => (
  (SPEC.k.value * av * CM2 * omegaC ** 2) / (omega ** 2 * (omega ** 2 + omegaC ** 2))
);
/** 左右のレールの高さの差のスペクトル（m²/(rad/m)）。 */
export const crossLevelSpectrum = (omega: number, { av, omegaC, omegaS }: TrackSpectrum) => (
  (4 * SPEC.k.value * av * CM2 * omegaC ** 2) / ((omega ** 2 + omegaC ** 2) * (omega ** 2 + omegaS ** 2))
);

const OMEGA_MIN = (2 * Math.PI) / RAIL_JOINT_PITCH_M;
const OMEGA_MAX = (2 * Math.PI) / SPEC.shortestWavelength_m.value;
const WAVES = 48;
/** 表の刻み（m）。継目のくぼみ（1 m）を通せる細かさ。 */
const TABLE_STEP_M = 0.125;
/** 車輪が線路の端の外へ出る分（m）。 */
const MARGIN_M = 30;

interface IrregularityTable { profile: Float32Array; crossLevel: Float32Array }

/** 1本の線路の凹凸を、距離程の表にする。`seed` が同じなら、いつ作っても同じ線路になる。 */
export function buildIrregularityTable(spectrum: TrackSpectrum, seed: number, lengthM = ROUTE_LENGTH): IrregularityTable {
  let state = seed >>> 0;
  const random = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
  for (let i = 0; i < 8; i += 1) random();
  const count = Math.ceil((lengthM + 2 * MARGIN_M) / TABLE_STEP_M) + 2;
  const table = { profile: new Float32Array(count), crossLevel: new Float32Array(count) };
  const ratio = (OMEGA_MAX / OMEGA_MIN) ** (1 / WAVES);
  const add = (out: Float32Array, density: (omega: number, spectrum: TrackSpectrum) => number) => {
    for (let wave = 0; wave < WAVES; wave += 1) {
      const low = OMEGA_MIN * ratio ** wave;
      const omega = low * ratio ** random();
      const amplitude = Math.sqrt(2 * density(omega, spectrum) * low * (ratio - 1));
      const phase = 2 * Math.PI * random();
      // 正弦波を、1つ前の2点から順に作る（cos を点ごとに呼ばない）。
      const turn = 2 * Math.cos(omega * TABLE_STEP_M);
      let before = amplitude * Math.cos(phase - omega * TABLE_STEP_M);
      let now = amplitude * Math.cos(phase);
      for (let i = 0; i < count; i += 1) {
        out[i] += now;
        [before, now] = [now, turn * now - before];
      }
    }
  };
  add(table.profile, profileSpectrum);
  add(table.crossLevel, crossLevelSpectrum);
  return table;
}

const read = (table: Float32Array, routeM: number) => {
  const at = Math.max(0, Math.min(table.length - 1.001, (routeM + MARGIN_M) / TABLE_STEP_M));
  const i = Math.floor(at);
  return table[i] + (table[i + 1] - table[i]) * (at - i);
};

/** 継目のくぼみ（m、負）。継目の前後で低くなる。 */
export function jointDipM(routeM: number, pitchM = RAIL_JOINT_PITCH_M) {
  const from = routeM - Math.round(routeM / pitchM) * pitchM;
  const half = DIP.jointDipLength_m.value / 2;
  return Math.abs(from) >= half ? 0 : -DIP.jointDip_m.value * Math.cos((Math.PI * from) / (2 * half));
}

const tables = new Map<number, IrregularityTable>();
const tableFor = (track: 1 | -1) => {
  let table = tables.get(track);
  if (!table) {
    table = buildIrregularityTable(TRACK_SPECTRA[SPEC.assumedClass.value], track > 0 ? 1969 : 1907);
    tables.set(track, table);
  }
  return table;
};

/** 上り・下りの線路の凹凸の表を、走り出す前に作っておく。 */
export function prepareTrackIrregularity() {
  tableFor(1);
  tableFor(-1);
}

/** 走る線路 `track`（運転の向き）の `routeM` での、左右のレールの高さの平均（m）。継目を含む。 */
export const railProfileM = (routeM: number, track: 1 | -1) => read(tableFor(track).profile, routeM) + jointDipM(routeM);
/** 左右のレールの高さの差（m）。正は、距離程の増える向きに見て右が高い。 */
export const railCrossLevelM = (routeM: number, track: 1 | -1) => read(tableFor(track).crossLevel, routeM);
