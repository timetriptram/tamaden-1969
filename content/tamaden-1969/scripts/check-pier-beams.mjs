// 首都高の橋脚の梁を、「梁は荷を受けて柱へ流す物」という見方で掃いて、おかしい物を並べる（段の付いた梁の段の所の端は、相手の梁につながるとみる）。
// 決まりは principles.md「高架と橋脚の形」。テストではない：出た物を、絵と写真で1本ずつ見るための一覧。
//   node content/tamaden-1969/scripts/check-pier-beams.mjs [streets-base.json] [routeM から] [routeM まで]
import fs from "node:fs";

const file = process.argv[2] || "public/tamaden-1969/modern/streets-base.json";
const fromM = Number(process.argv[3] ?? -Infinity);
const toM = Number(process.argv[4] ?? Infinity);
const base = JSON.parse(fs.readFileSync(file, "utf8"));

const LOAD_BAND_M = 1.5; // 床の下面が梁の天端からこれより離れていたら、その床はこの梁に載っていない
const STEP_M = 0.25;
const NO_LOAD_M = 1.0; // 床の載る長さがこれより短い梁は、荷が無いとみる
const IDLE_END_M = 1.5; // 柱の面と、床の載る所の両方より、これ以上先へ出ている端
const CANTILEVER_M = 3.0; // 片側だけがこれより長く出る張り出しは、理由を1本ずつ見る（左右に同じだけ出る形は普通）
const SAME_ROW_M = 3.0;
const INTRUDE_M = 0.8; // 梁の天端が床の下面よりこれ以上高ければ、床の中へ食い込む
const STEP_TOUCH_M = 0.6; // 段の付いた梁：上の梁の下面と下の梁の天端の差がこれ未満で、端が相手の梁に重なれば、つながった1本

const normalAt = (p, i) => {
  const [px, pz] = p[Math.max(0, i - 1)];
  const [nx, nz] = p[Math.min(p.length - 1, i + 1)];
  const l = Math.hypot(nx - px, nz - pz) || 1;
  return [-(nz - pz) / l, (nx - px) / l];
};
const quads = [];
for (const road of base.roads) {
  if (!road.deckProfileM || road.approach) continue;
  const edge = road.polyline.map(([x, z], i) => {
    const [ox, oz] = normalAt(road.polyline, i);
    const [a, b] = road.deckEdgesM?.[i] ?? [road.widthM / 2, road.widthM / 2];
    return [[x + ox * a, z + oz * a], [x - ox * b, z - oz * b]];
  });
  for (let i = 0; i + 1 < edge.length; i += 1) {
    const depth = ((road.deckDepthM?.[i] ?? 2.53) + (road.deckDepthM?.[i + 1] ?? 2.53)) / 2;
    quads.push({
      id: road.id,
      q: [edge[i][0], edge[i + 1][0], edge[i + 1][1], edge[i][1]],
      surfaceM: (road.deckProfileM[i] + road.deckProfileM[i + 1]) / 2,
      depthM: depth,
      depthKnown: Boolean(road.deckDepthM), // PLATEAU の床は厚みの値が無い（2.53 m とみた値）ので、食い込みは見ない
      framedOnPiers: Boolean(road.deckBasis?.framedOnPiers), // ランプの桁を梁に組み込んだ床（三軒茶屋入口）
    });
  }
}
const inside = (q, x, z) => {
  let c = false;
  for (let i = 0, k = 3; i < 4; k = i, i += 1) {
    const [xi, zi] = q[i];
    const [xk, zk] = q[k];
    if (zi > z !== zk > z && x < ((xk - xi) * (z - zi)) / (zk - zi) + xi) c = !c;
  }
  return c;
};

const beams = base.expresswayPiers.bents
  .filter((bent) => bent.routeM >= fromM && bent.routeM <= toM)
  .map((bent) => {
    const [[ax, az], [bx, bz]] = bent.beam;
    const length = Math.hypot(bx - ax, bz - az);
    const ux = (bx - ax) / length;
    const uz = (bz - az) / length;
    const loads = new Set();
    let loadedM = 0;
    let intrudedM = 0;
    let firstLoad = Infinity;
    let lastLoad = -Infinity;
    for (let t = 0; t <= length + 1e-6; t += STEP_M) {
      const x = ax + ux * t;
      const z = az + uz * t;
      const over = quads.filter((quad) => inside(quad.q, x, z));
      const hit = over.filter((quad) => quad.surfaceM > bent.topM && quad.surfaceM - quad.depthM - bent.topM <= LOAD_BAND_M);
      // 床の中へ食い込む：梁の天端が床の下面より上で、梁の下面が床の路面より下。下面の作り値との差が小さい所は、床を受けている所。
      // 梁に組み込んだランプの桁（bent.framed と deckBasis.framedOnPiers）は、梁がその桁の丈の中を通るのが形そのもの。
      if (over.some((quad) => quad.depthKnown && !(bent.framed && quad.framedOnPiers) && quad.surfaceM - quad.depthM < bent.topM - INTRUDE_M && quad.surfaceM > bent.topM - bent.beamDepthM)) intrudedM += STEP_M;
      if (!hit.length) continue;
      for (const quad of hit) loads.add(quad.id);
      loadedM += STEP_M;
      firstLoad = Math.min(firstLoad, t);
      lastLoad = Math.max(lastLoad, t);
    }
    const columns = bent.columns.map((c) => ({ t: (c.x - ax) * ux + (c.z - az) * uz, half: c.sideM / 2, x: c.x, z: c.z }));
    const colLo = Math.min(...columns.map((c) => c.t - c.half));
    const colHi = Math.max(...columns.map((c) => c.t + c.half));
    return { bent, length, ax, az, ux, uz, loads, loadedM, intrudedM, firstLoad, lastLoad, columns, colLo, colHi };
  })
  .sort((a, b) => a.bent.routeM - b.bent.routeM || a.bent.topM - b.bent.topM);

const name = (b) => `route ${b.bent.routeM.toFixed(0)} m 天端 ${b.bent.topM.toFixed(1)} m（長さ ${b.length.toFixed(1)} m、柱 ${b.bent.columns.length} 本${b.bent.topBasis ? "、" + b.bent.topBasis : ""}）`;
const out = { 荷が無い: [], 床に食い込む: [], 荷の無い端: [], 同じ径間に2本: [], 片側だけの張り出し: [] };
// 段の付いた梁の段の所：その端が、同じ列の、上下に触れる別の梁の上（か下）に重なっていれば、端はその梁につながる。
const joinedTo = (b, t, o) => {
  const x = b.ax + b.ux * t; const z = b.az + b.uz * t;
  return o !== b && Math.abs(o.bent.routeM - b.bent.routeM) <= SAME_ROW_M
    && Math.abs(-(x - o.ax) * o.uz + (z - o.az) * o.ux) <= 1.5
    && ((x - o.ax) * o.ux + (z - o.az) * o.uz) >= -0.3 && ((x - o.ax) * o.ux + (z - o.az) * o.uz) <= o.length + 0.3
    && (Math.abs(o.bent.topM - o.bent.beamDepthM - b.bent.topM) < STEP_TOUCH_M || Math.abs(b.bent.topM - b.bent.beamDepthM - o.bent.topM) < STEP_TOUCH_M);
};
const joined = (b, t) => beams.some((o) => joinedTo(b, t, o));

for (const b of beams) {
  // 段の所の継ぎ目（柱の上の塊、stepJoint）は、両わきの梁の一部なので、それだけで荷や張り出しを見ない。
  if (b.bent.stepJoint) continue;
  if (b.loadedM < NO_LOAD_M) {
    out["荷が無い"].push(`${name(b)}：上に載る床が無い`);
    continue;
  }
  if (b.intrudedM >= 1) out["床に食い込む"].push(`${name(b)}：${b.intrudedM.toFixed(1)} m にわたって、別の床の中を通る`);
  const over = [joined(b, 0) ? 0 : b.colLo, joined(b, b.length) ? 0 : b.length - b.colHi];
  const idle = [joined(b, 0) ? 0 : Math.min(over[0], b.firstLoad), joined(b, b.length) ? 0 : Math.min(over[1], b.length - b.lastLoad)];
  // 釣り合いは橋脚ごとに見る：柱を分け合う梁（上下2段の枠・段の付いた梁の切れ端）をまとめた1つの橋脚として、
  // 両側へ出る長さを比べる。池尻の2本組は、上り・下りで高さの違う床を、別の梁で両側へ同じほど張り出して受ける。
  // 柱を分け合う同じ列の梁を、たどれるだけたどる（段の付いた梁は、低い所の梁を介して両側の切れ端がつながる）。
  const group = [b];
  {
    const shares = (o, q) => o.columns.some((c) => q.columns.some((d) => Math.hypot(c.x - d.x, c.z - d.z) < 0.05));
    const steps = (o, q) => [0, o.length].some((t) => joinedTo(o, t, q)) || [0, q.length].some((t) => joinedTo(q, t, o));
    for (let g = 0; g < group.length; g += 1) for (const o of beams) if (!group.includes(o) && Math.abs(o.bent.routeM - b.bent.routeM) <= SAME_ROW_M && (shares(o, group[g]) || steps(o, group[g])) && Math.abs(-(o.ax - b.ax) * b.uz + (o.az - b.az) * b.ux) <= 1.5) group.push(o);
  }
  if (group.length > 1) {
    const ts = group.flatMap((o) => o.bent.beam.map(([x, z]) => (x - b.ax) * b.ux + (z - b.az) * b.uz));
    const cs = group.flatMap((o) => o.columns.map((c) => (c.x - b.ax) * b.ux + (c.z - b.az) * b.uz));
    // 柱の面は柱の幅の半分（約 0.8 m）。軸の向きで、梁の始め・終わりのどちらの側かを決める。
    over[0] = Math.max(0, Math.min(...cs) - Math.min(...ts) - 0.8); over[1] = Math.max(0, Math.max(...ts) - Math.max(...cs) - 0.8);
  }

  ["始め", "終わり"].forEach((side, i) => {
    if (idle[i] > IDLE_END_M) out["荷の無い端"].push(`${name(b)}：${side}の端が、柱の面と床の載る所より ${idle[i].toFixed(1)} m 先まで出る`);
  });
  if (Math.max(...over) > CANTILEVER_M && Math.abs(over[0] - over[1]) > CANTILEVER_M) {
    const trimmed = b.bent.overhangTrimmedM ? `、${b.bent.overhangTrimmedM} m 縮めた後` : "";
    out["片側だけの張り出し"].push(`${name(b)}：柱の外へ ${over[0].toFixed(1)} m と ${over[1].toFixed(1)} m${trimmed}`);
  }
}
for (let i = 0; i < beams.length; i += 1) {
  for (let k = i + 1; k < beams.length; k += 1) {
    const p = beams[i];
    const q = beams[k];
    if (Math.abs(p.bent.routeM - q.bent.routeM) > SAME_ROW_M) continue;
    const ts = q.bent.beam.map(([x, z]) => (x - p.ax) * p.ux + (z - p.az) * p.uz);
    const off = q.bent.beam.map(([x, z]) => Math.abs(-(x - p.ax) * p.uz + (z - p.az) * p.ux));
    if (Math.max(...off) > 1.5) continue;
    const lapM = Math.min(p.length, Math.max(...ts)) - Math.max(0, Math.min(...ts));
    if (lapM < 2.5) continue; // 柱の上の段（柱の幅＋重ね 1 m）は、段の付いた梁のつなぎ目
    const shared = [...p.loads].filter((id) => q.loads.has(id));
    const idle = [p, q].filter((b) => b.loadedM < NO_LOAD_M);
    const why = idle.length ? `低い方に載る床が無い` : shared.length ? `同じ床を2本が受ける` : null;
    if (why) out["同じ径間に2本"].push(`route ${p.bent.routeM.toFixed(0)} m：天端 ${p.bent.topM.toFixed(1)} m と ${q.bent.topM.toFixed(1)} m が ${lapM.toFixed(1)} m 重なる（${why}）`);
  }
}
console.log(`梁 ${beams.length} 本`);
for (const [title, lines] of Object.entries(out)) {
  console.log(`\n${title}：${lines.length}`);
  for (const line of lines) console.log(`  ${line}`);
}
