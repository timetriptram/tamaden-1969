"""大橋JCT のループ（屋上が目黒天空庭園の、楕円の輪の建物）の屋根の高さを、東京都の区部点群から升で測る。

  python3 -I content/tamaden-1969/scripts/measure-ohashi-loop-lidar.py

PLATEAU（目黒区は LOD1）には、ループの北側の一部（換気所と一続きの棟）しか建物として入っておらず、
残りの輪は 2025年版に無かった。玉川通りの線路から約 45 m 南に立つ、高さ 11〜35 m の壁なので、無いと変に見える。

- 点群：measure-expressway-deck-lidar.py と同じ（東京都デジタルツイン実現プロジェクト 区部点群データ 2024年度、
  クリエイティブ・コモンズ 表示）。原本は reference/raw/geospatial/tokyo-pointcloud-2024/（git の対象外）。
- 升（1 m）：地盤でない点のうち、地面より MIN_ABOVE_GROUND_M 以上高い点の、低い方から LOW_QUANTILE の高さ
  （屋上の庭園の木を拾わないため）。
- ループの範囲：その升のうち、もう描いている物（OSM から起こした高架の床、PLATEAU の建物）を除き、細い
  つながりを切って、輪の上の1点（SEED）とつながる所。OSM で tunnel の、ループへ出入りするランプの覆いも、
  輪とつながっているのでここに入る。
- 縁から EDGE_INSET_M 以内の升は、いちばん近い内側の升の高さ（縁ではレーザが壁の面に当たって低く出る）。
- 出す升は CELL_OUT_M。屋根の色は、点群の色の、輪の屋根の平均 ÷ 幹線道路の路面（地盤の点）の平均。
  描く側は、街路のアスファルトの色にこの比を掛ける。

出す物：reference/geospatial-derived/tamaden-ohashi-loop-lidar-v1.json
"""
import glob, json, math, os, zipfile
import numpy as np
from scipy import ndimage
from PIL import Image, ImageDraw

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
PC_DIR = os.path.join(ROOT, "reference/raw/geospatial/tokyo-pointcloud-2024")
OUT = os.path.join(ROOT, "reference/geospatial-derived/tamaden-ohashi-loop-lidar-v1.json")
X0, X1, Z0, Z1 = -1250, -1020, 750, 975
SEED = (-1080, 870)
CELL_M = 1.0
CELL_OUT_M = 2.0
MIN_ABOVE_GROUND_M = 6.0
LOW_QUANTILE = 0.25
DRAWN_MARGIN_M = 1.5
EDGE_INSET_M = 3.0
ROAD_COLOUR_WITHIN_M = 6.0

A = 6378137.0; F = 1 / 298.257222101; E2 = F * (2 - F); EP2 = E2 / (1 - E2); K0 = 0.9999
def _arc(lat):
    e4 = E2 * E2; e6 = e4 * E2
    return A * ((1 - E2 / 4 - 3 * e4 / 64 - 5 * e6 / 256) * lat - (3 * E2 / 8 + 3 * e4 / 32 + 45 * e6 / 1024) * math.sin(2 * lat)
                + (15 * e4 / 256 + 45 * e6 / 1024) * math.sin(4 * lat) - (35 * e6 / 3072) * math.sin(6 * lat))
def ll_to_plane(lat_deg, lon_deg):
    lat = math.radians(lat_deg); lon = math.radians(lon_deg); lon0 = math.radians(139 + 50 / 60)
    s = math.sin(lat); c0 = math.cos(lat); t = math.tan(lat); t2 = t * t; c = EP2 * c0 * c0
    a = c0 * (lon - lon0); n = A / math.sqrt(1 - E2 * s * s)
    e = K0 * n * (a + (1 - t2 + c) * a**3 / 6 + (5 - 18 * t2 + t2 * t2 + 72 * c - 58 * EP2) * a**5 / 120)
    nn = K0 * (_arc(lat) - _arc(math.radians(36)) + n * t * (a * a / 2 + (5 - t2 + 9 * c + 4 * c * c) * a**4 / 24
                                                            + (61 - 58 * t2 + t2 * t2 + 600 * c - 330 * EP2) * a**6 / 720))
    return nn, e
ON, OE = ll_to_plane(35.65875, 139.7001)
NX = int((X1 - X0) / CELL_M); NZ = int((Z1 - Z0) / CELL_M)

LAS = np.dtype([("x", "<i4"), ("y", "<i4"), ("z", "<i4"), ("i", "<u2"), ("f", "u1"), ("c", "u1"),
                ("a", "i1"), ("u", "u1"), ("p", "<u2"), ("t", "<f8"), ("r", "<u2"), ("g", "<u2"), ("b", "<u2")])
cells = []; hs = []; cls = []; rgbs = []; used = []
for zp in sorted(glob.glob(os.path.join(PC_DIR, "*.zip"))):
    with zipfile.ZipFile(zp) as zf:
        name = [n for n in zf.namelist() if n.lower().endswith(".las")][0]
        with zf.open(name) as fh: hdr = fh.read(227)
        scale = np.frombuffer(hdr[131:155], "<f8"); offs = np.frombuffer(hdr[155:179], "<f8")
        ex, en, nx_, nn = np.frombuffer(hdr[179:211], "<f8")
        if ex - OE < X0 or en - OE > X1 or ON - nn < Z0 or ON - nx_ > Z1: continue
        raw = zf.read(name)
    off = int.from_bytes(raw[96:100], "little"); n = int.from_bytes(raw[107:111], "little")
    assert raw[104] == 3, "点の形式 3 を想定"
    pts = np.frombuffer(raw, LAS, count=n, offset=off)
    lx = pts["x"] * scale[0] + offs[0] - OE; lz = ON - (pts["y"] * scale[1] + offs[1]); H = pts["z"] * scale[2] + offs[2]
    ix = np.floor((lx - X0) / CELL_M).astype(np.int64); iz = np.floor((lz - Z0) / CELL_M).astype(np.int64)
    ok = (ix >= 0) & (ix < NX) & (iz >= 0) & (iz < NZ)
    if not ok.any(): continue
    cells.append(iz[ok] * NX + ix[ok]); hs.append(H[ok].astype(np.float32)); cls.append((pts["c"] & 0x1F)[ok])
    rgbs.append(np.stack([pts["r"][ok], pts["g"][ok], pts["b"][ok]], 1).astype(np.float64))
    used.append(os.path.basename(zp)[:-4])
    print(os.path.basename(zp), int(ok.sum()))
cell = np.concatenate(cells); h = np.concatenate(hs); c = np.concatenate(cls); rgb = np.concatenate(rgbs)

def quantile_grid(cell, h, q):
    order = np.lexsort((h, cell)); cc, hh = cell[order], h[order]
    uniq, start, count = np.unique(cc, return_index=True, return_counts=True)
    grid = np.full(NX * NZ, np.nan); grid[uniq] = hh[start + np.floor((count - 1) * q).astype(np.int64)]
    return grid.reshape(NZ, NX)

is_ground = c == 2
ground = quantile_grid(cell[is_ground], h[is_ground], 0.5)
_, (ni, nj) = ndimage.distance_transform_edt(np.isnan(ground), return_indices=True)
ground = ground[ni, nj]
high = ~is_ground & (h >= ground.ravel()[cell] + MIN_ABOVE_GROUND_M)
roof = quantile_grid(cell[high], h[high], LOW_QUANTILE)

def paint(polygons):
    image = Image.new("L", (NX, NZ), 0); draw = ImageDraw.Draw(image)
    for polygon in polygons: draw.polygon([((x - X0) / CELL_M, (z - Z0) / CELL_M) for x, z in polygon], fill=255)
    return np.array(image) > 0

# もう描いている物：OSM から起こした高架の床（縁から DRAWN_MARGIN_M まで）と、PLATEAU の建物。
roads = json.load(open(os.path.join(ROOT, "../../public/tamaden-1969/modern/streets-osm-v1.json"), encoding="utf-8"))["roads"]
quads = []
for road in roads:
    if road.get("deckSource") != "derived-from-osm-layer": continue
    line = np.array(road["polyline"], float); edges = road.get("deckEdgesM") or [[road["widthM"] / 2] * 2] * len(line)
    left = []; right = []
    for i, p in enumerate(line):
        t = line[min(len(line) - 1, i + 1)] - line[max(0, i - 1)]; t = t / (np.hypot(*t) or 1); o = np.array([-t[1], t[0]])
        left.append(p + o * (edges[i][0] + DRAWN_MARGIN_M)); right.append(p - o * (edges[i][1] + DRAWN_MARGIN_M))
    quads += [[left[i], left[i + 1], right[i + 1], right[i]] for i in range(len(line) - 1)]
decks = paint(quads)
buildings = json.load(open(os.path.join(ROOT, "reference/geospatial-derived/tamaden-corridor-bldg-2025-v1.json"), encoding="utf-8"))["buildings"]
footprints = ndimage.binary_dilation(paint([b["rings"][0] for b in buildings
                                            if max(p[0] for p in b["rings"][0]) > X0 and min(p[0] for p in b["rings"][0]) < X1
                                            and max(p[1] for p in b["rings"][0]) > Z0 and min(p[1] for p in b["rings"][0]) < Z1]))
candidate = ndimage.binary_opening(~np.isnan(roof) & ~decks & ~footprints, iterations=2)
labels, _ = ndimage.label(candidate)
loop = labels == labels[int((SEED[1] - Z0) / CELL_M), int((SEED[0] - X0) / CELL_M)]
assert loop.sum() > 5000, "ループが見つからない"

# 屋根の升：木や手すりの飛びを、輪の中だけの 7 m の中央値でならす。
# 縁から EDGE_INSET_M 以内の升は、レーザが壁の面や足もとに当たって低く出る（壁の天端がのこぎりの歯になる）。
# そこは、いちばん近い内側の升の高さにする。
inner = ndimage.binary_erosion(loop, iterations=int(EDGE_INSET_M / CELL_M))
_, (ei, ej) = ndimage.distance_transform_edt(~inner, return_indices=True)
roof = np.where(loop, roof[ei, ej], np.nan)
height = np.where(loop, roof, np.nan)
smooth = ndimage.generic_filter(height, np.nanmedian, size=7, mode="constant", cval=np.nan)
height = np.where(loop, smooth, np.nan)
k = int(CELL_OUT_M / CELL_M); ox, oz = NX // k, NZ // k
blocks = height[:oz * k, :ox * k].reshape(oz, k, ox, k).transpose(0, 2, 1, 3).reshape(oz, ox, k * k)
filled = np.sum(~np.isnan(blocks), axis=2)
with np.errstate(all="ignore"): out = np.where(filled >= k * k / 2, np.nanmedian(blocks, axis=2), np.nan)

# 色：輪の屋根の点の平均 ÷ 幹線道路（trunk・primary の中心線から ROAD_COLOUR_WITHIN_M 以内）の地盤の点の平均。
graph = json.load(open(os.path.join(ROOT, "reference/geospatial-derived/tamaden-corridor-osm-road-graph-v1.json"), encoding="utf-8"))
road_mask = np.zeros((NZ, NX), bool)
for edge in graph["edges"]:
    if edge["osmKind"] not in ("trunk", "primary") or edge["attributes"].get("layer") or edge["attributes"].get("tunnel"): continue
    line = np.array(edge["polyline"], float)
    for a, b in zip(line[:-1], line[1:]):
        t = np.linspace(0, 1, max(2, int(np.hypot(*(b - a)) * 2)))[:, None]; p = a + (b - a) * t
        keep = (p[:, 0] >= X0) & (p[:, 0] < X1) & (p[:, 1] >= Z0) & (p[:, 1] < Z1)
        road_mask[((p[keep, 1] - Z0) / CELL_M).astype(int), ((p[keep, 0] - X0) / CELL_M).astype(int)] = True
road_mask = ndimage.distance_transform_edt(~road_mask) * CELL_M <= ROAD_COLOUR_WITHIN_M
on_roof = high & loop.ravel()[cell]
on_road = is_ground & road_mask.ravel()[cell] & ~decks.ravel()[cell]
ratio = rgb[on_roof].mean(axis=0) / rgb[on_road].mean(axis=0)

doc = {
    "schemaVersion": "0.1.0",
    "id": "tamaden-ohashi-loop-lidar-v1",
    "frame": "tamaden-local-enu-v1",
    "representedYear": 2024,
    "source": {
        "title": "東京都デジタルツイン実現プロジェクト 区部点群データ（2024年度、航空レーザ）",
        "catalog": "https://www.geospatial.jp/ckan/dataset/tokyopc-23ku-2024",
        "licence": "CC BY 4.0",
        "attribution": "東京都デジタルツイン実現プロジェクト 区部点群データ（2024年度）から測った値",
        "tiles": used,
    },
    "method": {
        "cellM": CELL_OUT_M, "measureCellM": CELL_M, "minAboveGroundM": MIN_ABOVE_GROUND_M, "lowQuantile": LOW_QUANTILE,
        "seed": SEED, "drawnMarginM": DRAWN_MARGIN_M,
        "note": "heightsCm は升の屋根の標高（cm）、ループの外は -1。OSM から起こした高架の床と PLATEAU の建物の所は除いてある。",
        "roofColour": "roofOverRoadRgb は、点群の色の、屋根の点の平均 ÷ 幹線道路の路面の点の平均（R, G, B）。",
        "roofPoints": int(on_roof.sum()), "roadPoints": int(on_road.sum()),
    },
    "originM": [X0, Z0],
    "size": [int(ox), int(oz)],
    "roofOverRoadRgb": [round(float(v), 3) for v in ratio],
    "heightsCm": [int(round(v * 100)) if not math.isnan(v) else -1 for v in out.ravel()],
}
json.dump(doc, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
inside = out[~np.isnan(out)]
print("cells", inside.size, "roof", round(float(inside.min()), 1), "-", round(float(inside.max()), 1), "m; roof/road rgb", doc["roofOverRoadRgb"])
