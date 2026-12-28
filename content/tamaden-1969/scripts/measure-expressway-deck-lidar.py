"""首都高の床の上の面を、東京都の区部点群（2024年度、航空レーザ）から 0.5 m 升で測る。

  python3 -I content/tamaden-1969/scripts/measure-expressway-deck-lidar.py

PLATEAU に橋のデータ（brid）が無い目黒区側と、世田谷区の brid の切れ目では、首都高の床は OSM の中心線から
起こしている。その高さと幅を、地面から一定の高さを延ばした値ではなく、測った値にするための下ごしらえ。

- 点群：東京都デジタルツイン実現プロジェクト 区部点群データ（2024年度、G空間情報センター tokyopc-23ku-2024、
  クリエイティブ・コモンズ 表示）。1/500 図郭の zip を reference/raw/geospatial/tokyo-pointcloud-2024/ に置く
  （git の対象外。区画の zip は https://gic-tokyo.s3.ap-northeast-1.amazonaws.com/2024/dig/lp/<図郭>.zip）。
  LAS 1.2・点の形式 3、平面直角座標系 IX系、高さは標高。分類 2 が地盤。
- 測る所：道路の網（tamaden-corridor-osm-road-graph-v1.json）の首都高（motorway・motorway_link）で
  layer が 1 以上の中心線から MARGIN_M 以内。
- 升の値：地盤でない点のうち、地面（地盤の点の升の平均、空きは近い升から）より MIN_ABOVE_GROUND_M 以上高い
  点の、低い方から LOW_QUANTILE の高さ。いちばん高い点にしないのは、遮音壁・標識・車の屋根を拾わないため。
- 航空レーザは上からしか見えない。床が上下に重なる所（大橋JCT、池尻の先）では上の床だけが入る。
  どの道がどの床かは、使う側（build-runtime-modern.mjs）が OSM の layer で分ける。

- 縁の壁（高欄・遮音壁）の天端を測るため、同じ点の高い方の分位（HIGH_QUANTILE）の升も出す。
- 出入口の取付（地面から高架へ上がる区間）は、地面から MIN_ABOVE_GROUND_M に届かないので上の升に入らない。
  OSM で layer の無い motorway_link のうち、layer が 1 以上の首都高とつながる物の中心線から APPROACH_MARGIN_M
  以内は、別の升（lowHeightsCm・lowTopHeightsCm）を出す。点の分類は問わず（擁壁の坂は地盤に分類される
  ことがある）、まわり APPROACH_STREET_RADIUS_M の地盤のいちばん低い高さ（下の車道）から
  APPROACH_MAX_ABOVE_STREET_M までの点を使う。それより上は、取付の上をまたぐ本線の床（下の車道から 9 m 以上）。

出す物：reference/geospatial-derived/tamaden-expressway-deck-lidar-v1.json
"""
import glob, json, math, os, zipfile
import numpy as np
from scipy import ndimage

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
PC_DIR = os.path.join(ROOT, "reference/raw/geospatial/tokyo-pointcloud-2024")
OUT = os.path.join(ROOT, "reference/geospatial-derived/tamaden-expressway-deck-lidar-v1.json")
CELL_M = 0.5
MARGIN_M = 24
MIN_ABOVE_GROUND_M = 3.5
LOW_QUANTILE = 0.25
HIGH_QUANTILE = 0.9
MIN_POINTS = 2
APPROACH_MARGIN_M = 10
APPROACH_STREET_RADIUS_M = 15
APPROACH_MAX_ABOVE_STREET_M = 7.5

# 玉電の原点（runtime/geospatialTransform.ts の TAMADEN_LOCAL_ORIGIN）の IX系の座標。x は東、z は南。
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

graph = json.load(open(os.path.join(ROOT, "reference/geospatial-derived/tamaden-corridor-osm-road-graph-v1.json"), encoding="utf-8"))
lines = [np.array(e["polyline"], float) for e in graph["edges"]
         if e["osmKind"] in ("motorway", "motorway_link") and float(e["attributes"].get("layer", 0) or 0) > 0]
elevated_nodes = set()
for e in graph["edges"]:
    if e["osmKind"] in ("motorway", "motorway_link") and float(e["attributes"].get("layer", 0) or 0) > 0:
        elevated_nodes.update((e["startNode"], e["endNode"]))
approach_lines = [np.array(e["polyline"], float) for e in graph["edges"]
                  if e["osmKind"] == "motorway_link" and not e["attributes"].get("layer") and not e["attributes"].get("tunnel")
                  and (e["startNode"] in elevated_nodes or e["endNode"] in elevated_nodes)]
allp = np.concatenate(lines + approach_lines)
x0 = math.floor(allp[:, 0].min() - MARGIN_M - 2); z0 = math.floor(allp[:, 1].min() - MARGIN_M - 2)
NX = int(math.ceil((allp[:, 0].max() + MARGIN_M + 2 - x0) / CELL_M)); NZ = int(math.ceil((allp[:, 1].max() + MARGIN_M + 2 - z0) / CELL_M))

# 中心線から MARGIN_M 以内の升。
def within(some_lines, margin):
    mask = np.zeros((NZ, NX), bool)
    for line in some_lines:
        for a, b in zip(line[:-1], line[1:]):
            n = max(1, int(np.hypot(*(b - a)) / (CELL_M / 2)))
            t = np.linspace(0, 1, n + 1)[:, None]
            p = a + (b - a) * t
            mask[np.clip(((p[:, 1] - z0) / CELL_M).astype(int), 0, NZ - 1), np.clip(((p[:, 0] - x0) / CELL_M).astype(int), 0, NX - 1)] = True
    return ndimage.distance_transform_edt(~mask) * CELL_M <= margin
near_deck = within(lines, MARGIN_M)
near_approach = within(approach_lines, APPROACH_MARGIN_M) if approach_lines else np.zeros((NZ, NX), bool)
# 地盤（下の車道の高さ）は、取付のまわり APPROACH_STREET_RADIUS_M まで要る。
near = near_deck | (within(approach_lines, APPROACH_MARGIN_M + APPROACH_STREET_RADIUS_M) if approach_lines else near_approach)

LAS = np.dtype([("x", "<i4"), ("y", "<i4"), ("z", "<i4"), ("i", "<u2"), ("f", "u1"), ("c", "u1"),
                ("a", "i1"), ("u", "u1"), ("p", "<u2"), ("t", "<f8"), ("r", "<u2"), ("g", "<u2"), ("b", "<u2")])
gsum = np.zeros((NZ, NX)); gcnt = np.zeros((NZ, NX))
keep_cell = []; keep_h = []
low_cell = []; low_h = []
covered = np.zeros((NZ, NX), bool)
used = []
for zp in sorted(glob.glob(os.path.join(PC_DIR, "*.zip"))):
    with zipfile.ZipFile(zp) as zf:
        name = [n for n in zf.namelist() if n.lower().endswith(".las")][0]
        with zf.open(name) as fh: hdr = fh.read(227)
        scale = np.frombuffer(hdr[131:155], "<f8"); offs = np.frombuffer(hdr[155:179], "<f8")
        # 図郭が測る範囲に掛からなければ読まない（ヘッダの最大・最小：x 最大, x 最小, y 最大, y 最小）。
        ex, en, nx_, nn = np.frombuffer(hdr[179:211], "<f8")
        if ex - OE < x0 or en - OE > x0 + NX * CELL_M or ON - nn < z0 or ON - nx_ > z0 + NZ * CELL_M: continue
        raw = zf.read(name)
    off = int.from_bytes(raw[96:100], "little"); n = int.from_bytes(raw[107:111], "little")
    assert raw[104] == 3, "点の形式 3 を想定"
    pts = np.frombuffer(raw, LAS, count=n, offset=off)
    lx = pts["x"] * scale[0] + offs[0] - OE; lz = ON - (pts["y"] * scale[1] + offs[1]); H = pts["z"] * scale[2] + offs[2]
    ix = np.floor((lx - x0) / CELL_M).astype(np.int64); iz = np.floor((lz - z0) / CELL_M).astype(np.int64)
    ok = (ix >= 0) & (ix < NX) & (iz >= 0) & (iz < NZ)
    ix, iz, H, cls = ix[ok], iz[ok], H[ok], (pts["c"] & 0x1F)[ok]
    ok = near[iz, ix]
    ix, iz, H, cls = ix[ok], iz[ok], H[ok], cls[ok]
    covered[iz, ix] = True
    g = cls == 2
    np.add.at(gsum, (iz[g], ix[g]), H[g]); np.add.at(gcnt, (iz[g], ix[g]), 1)
    keep_cell.append((iz[~g] * NX + ix[~g]).astype(np.int64)); keep_h.append(H[~g].astype(np.float32))
    a = near_approach[iz, ix]
    low_cell.append((iz[a] * NX + ix[a]).astype(np.int64)); low_h.append(H[a].astype(np.float32))
    if ok.any(): used.append(os.path.basename(zp)[:-4])
    print(os.path.basename(zp), n, "near", int(ok.sum()))
    del raw, pts

ground = np.where(gcnt > 0, gsum / np.maximum(gcnt, 1), np.nan)
# 取付の下の車道の高さ：まわり APPROACH_STREET_RADIUS_M の地盤の升のいちばん低い値。
r = int(APPROACH_STREET_RADIUS_M / CELL_M)
yy, xx = np.ogrid[-r:r + 1, -r:r + 1]
street = ndimage.minimum_filter(np.where(np.isnan(ground), np.inf, ground), footprint=(yy * yy + xx * xx <= r * r), mode="nearest")
# 床の升が使う地面は、床の中心線のまわり（near_deck）の地盤だけから作る（取付を足す前と同じ値にする）。
ground = np.where(near_deck, ground, np.nan)
_, (ni, nj) = ndimage.distance_transform_edt(np.isnan(ground), return_indices=True)
ground = ground[ni, nj]

cell = np.concatenate(keep_cell); h = np.concatenate(keep_h)
high = (h >= ground.ravel()[cell] + MIN_ABOVE_GROUND_M) & near_deck.ravel()[cell]
cell, h = cell[high], h[high]
order = np.lexsort((h, cell)); cell, h = cell[order], h[order]
uniq, start, count = np.unique(cell, return_index=True, return_counts=True)
pick = start + np.floor((count - 1) * LOW_QUANTILE).astype(np.int64)
surface = np.full(NZ * NX, np.nan, np.float32)
okc = count >= MIN_POINTS
surface[uniq[okc]] = h[pick[okc]]
surface = surface.reshape(NZ, NX)
surface[~near_deck] = np.nan
# 縁の壁（高欄・遮音壁）の天端を測るための、升ごとの高い方の値（HIGH_QUANTILE）。標識・照明の柱の先は
# 升の点の数が少ないので、この分位では拾いにくい。
pick_hi = start + np.floor((count - 1) * HIGH_QUANTILE).astype(np.int64)
top = np.full(NZ * NX, np.nan, np.float32)
top[uniq[okc]] = h[pick_hi[okc]]
top = top.reshape(NZ, NX)
top[~near_deck] = np.nan

def quantile_grids(cell, h):
    """升ごとの LOW_QUANTILE と HIGH_QUANTILE の高さ。"""
    order = np.lexsort((h, cell)); cell, h = cell[order], h[order]
    uniq, start, count = np.unique(cell, return_index=True, return_counts=True)
    okc = count >= MIN_POINTS
    out = []
    for q in (LOW_QUANTILE, HIGH_QUANTILE):
        grid = np.full(NZ * NX, np.nan, np.float32)
        grid[uniq[okc]] = h[(start + np.floor((count - 1) * q).astype(np.int64))[okc]]
        out.append(grid.reshape(NZ, NX))
    return out
lcell = np.concatenate(low_cell); lh = np.concatenate(low_h)
under = lh <= street.ravel()[lcell] + APPROACH_MAX_ABOVE_STREET_M
low_surface, low_top = quantile_grids(lcell[under], lh[under])

# 行ごとに、値のある升のひと続きを [最初の列, [高さ(cm)…]] で持つ。
def pack(grid):
    rows = {}
    for i in range(NZ):
        valid = ~np.isnan(grid[i])
        if not valid.any(): continue
        idx = np.where(valid)[0]
        runs = []; s = idx[0]; p = idx[0]
        for j in idx[1:]:
            if j != p + 1: runs.append((s, p)); s = j
            p = j
        runs.append((s, p))
        rows[str(i)] = [[int(a), [int(round(float(v) * 100)) for v in grid[i, a:b + 1]]] for a, b in runs]
    return rows
rows = pack(surface)
top_rows = pack(top)
low_rows = pack(low_surface); low_top_rows = pack(low_top)

# 点群のある範囲（中心線の頂点ごと）。無い所を「床が無い」と読まないために持つ。
covered &= near_deck
cov_rows = {}
for i in range(NZ):
    idx = np.where(covered[i])[0]
    if len(idx): cov_rows[str(i)] = [int(idx[0]), int(idx[-1])]

out = {
    "schemaVersion": "0.1.0",
    "id": "tamaden-expressway-deck-lidar-v1",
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
        "cellM": CELL_M, "marginM": MARGIN_M, "minAboveGroundM": MIN_ABOVE_GROUND_M, "lowQuantile": LOW_QUANTILE, "minPoints": MIN_POINTS, "highQuantile": HIGH_QUANTILE,
        "approachMarginM": APPROACH_MARGIN_M, "approachStreetRadiusM": APPROACH_STREET_RADIUS_M, "approachMaxAboveStreetM": APPROACH_MAX_ABOVE_STREET_M,
        "approachNote": "lowHeightsCm・lowTopHeightsCm は、出入口の取付（layer の無い motorway_link で高架とつながる物）の中心線から approachMarginM 以内。分類を問わず、まわりの地盤のいちばん低い高さから approachMaxAboveStreetM までの点の lowQuantile・highQuantile。",
        "note": "heightsCm は、地面より minAboveGroundM 以上高い地盤でない点の、低い方から lowQuantile の標高（cm、床の上の面）。topHeightsCm は同じ点の highQuantile の標高（縁の壁の天端を測るため）。上からしか見えないので、床が重なる所は上の床。",
    },
    "grid": {"originX": x0, "originZ": z0, "cellM": CELL_M, "cols": NX, "rows": NZ},
    "heightsCm": rows,
    "topHeightsCm": top_rows,
    "lowHeightsCm": low_rows,
    "lowTopHeightsCm": low_top_rows,
    "coverage": cov_rows,
}
json.dump(out, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
print("cells", int((~np.isnan(surface)).sum()), "bytes", os.path.getsize(OUT), "tiles", used)
