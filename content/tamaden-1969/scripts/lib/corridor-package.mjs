// Pieces of the shipped street package that do not belong to one era.
//
// The modern edition is the UPSTREAM of the same
// pipeline the 1969 edition runs: both read REF-GEO-OSM-ROAD-GRAPH-V1, and the
// 1969 build is that graph plus a series of declared 1969-isations (the
// track-traced carriageway, the era overrides, the later-road removal). What is
// left when those are taken away is what lives here, so that the two builders
// cannot drift apart in the parts where they genuinely agree.
//
// Nothing in this file knows about a year. If a function here needs to ask
// "was this here in 1969?", it belongs in build-runtime-corridor.mjs instead.
import { gzipSync } from "node:zlib";

/**
 * Andrew's monotone chain. Returns the hull in order; fewer than 3 input points
 * are returned unchanged.
 */
export function convexHull(points) {
  const pts = [...points].sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
  if (pts.length < 3) return pts;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const build = (list) => {
    const out = [];
    for (const p of list) {
      while (out.length >= 2 && cross(out[out.length - 2], out[out.length - 1], p) <= 0) out.pop();
      out.push(p);
    }
    out.pop();
    return out;
  };
  return [...build(pts), ...build([...pts].reverse())];
}

/**
 * The paved area where streets meet, as a polygon per node.
 *
 * Without this every street is an independent strip of quads: two streets that
 * meet in the world share no vertex, so the mouth of a junction is whatever the
 * two rectangles happen to leave, and from above the network reads as a pile of
 * butt ends. That is what the 2026-08-26 review called
 * 「途切れていて全く道路に見えない」.
 *
 * A face is built at every node where three or more of the SUPPLIED roads meet
 * — degree is recomputed over that set, so a node whose third arm was excluded
 * (a footway in the 1969 build, a driveway in either) is not a junction. Each
 * arm contributes its two kerb corners at radius R, the widest incident
 * half-width, so the face reaches across the widest street it joins; the convex
 * hull of those corners is the paved area. Convex is right here and not a
 * simplification to apologise for: a junction of straight kerbs IS the convex
 * region they bound, and any concavity would be a notch of bare ground inside
 * the tarmac.
 *
 * Which roads are passed in is the caller's decision, and it is exactly where
 * the two editions differ: the 1969 build passes its adopted 1969 streets, the
 * modern build passes the 2025 carriageways including the expressway ramps that
 * 1969 rejects.
 */
export function buildJunctionFaces(roads, nodes) {
  const degree = new Map();
  for (const road of roads) {
    degree.set(road.startNode, (degree.get(road.startNode) ?? 0) + 1);
    degree.set(road.endNode, (degree.get(road.endNode) ?? 0) + 1);
  }
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const armsByNode = new Map();
  for (const road of roads) {
    for (const [nodeId, end] of [[road.startNode, "start"], [road.endNode, "end"]]) {
      const node = nodeById.get(nodeId);
      if (!node) continue;
      // Direction pointing AWAY from the node, taken from the first span so a
      // curving street leaves the junction the way it actually leaves it.
      const pts = end === "start" ? road.polyline : [...road.polyline].reverse();
      let dx = 0;
      let dz = 0;
      for (let i = 1; i < pts.length; i += 1) {
        dx = pts[i][0] - pts[0][0];
        dz = pts[i][1] - pts[0][1];
        if (Math.hypot(dx, dz) > 1) break;
      }
      const len = Math.hypot(dx, dz);
      if (len < 1e-6) continue;
      if (!armsByNode.has(nodeId)) armsByNode.set(nodeId, []);
      armsByNode.get(nodeId).push({ x: node.x, z: node.z, dx: dx / len, dz: dz / len, half: Math.max(1.2, road.widthM / 2) });
    }
  }

  const junctions = [];
  for (const [nodeId, arms] of armsByNode) {
    if ((degree.get(nodeId) ?? 0) < 3) continue;
    const node = nodeById.get(nodeId);
    const radius = Math.max(...arms.map((a) => a.half));
    const corners = [];
    for (const arm of arms) {
      const px = arm.x + arm.dx * radius;
      const pz = arm.z + arm.dz * radius;
      corners.push([px - arm.dz * arm.half, pz + arm.dx * arm.half]);
      corners.push([px + arm.dz * arm.half, pz - arm.dx * arm.half]);
    }
    const hull = convexHull(corners);
    if (hull.length < 3) continue;
    junctions.push({
      id: nodeId,
      x: node.x,
      z: node.z,
      edgeCount: degree.get(nodeId),
      radiusM: Math.round(radius * 100) / 100,
      polygon: hull.map(([x, z]) => [Math.round(x * 100) / 100, Math.round(z * 100) / 100]),
    });
  }
  return junctions;
}

/**
 * The ODbL notice that has to travel with any file carrying OSM-derived
 * coordinates or attributes.
 *
 * Both editions' street layers are Derivative Databases of OpenStreetMap, so
 * both carry this and both stay in their own file — share-alike reaches the
 * file it is attached to and not the PLATEAU terrain, the aerial-traced
 * buildings, the route or the vehicle, which is the whole point of the split.
 */
export function odblLicence(extraNote = "") {
  return {
    licenceId: "ODbL-1.0",
    url: "https://www.openstreetmap.org/copyright",
    attribution: "© OpenStreetMap contributors",
    note:
      "この文書は OpenStreetMap データベースの派生データベース（Derivative Database）であり ODbL 1.0 に従う。"
      + "share-alike はこのファイルに及ぶ。これを描画した画面・画像は Produced Work であり、表示（attribution）のみでよい。"
      + "地形（PLATEAU）、建物・路線（航空写真trace）、車両（形式図）には ODbL は及ばない。"
      + extraNote,
    appliesTo: "この文書の全内容",
  };
}

/**
 * Raw and gzip size of a package, reported the way the transfer budget counts it: as
 * TRANSFER bytes, whether the file ends up in a chunk or under public/.
 */
export function reportPackageBytes(label, value) {
  const json = typeof value === "string" ? value : JSON.stringify(value);
  const gzip = gzipSync(Buffer.from(json), { level: 9 }).length;
  console.log(`${label}: raw ${json.length.toLocaleString()} / gzip ${gzip.toLocaleString()} bytes`);
  return { json, raw: json.length, gzip };
}
