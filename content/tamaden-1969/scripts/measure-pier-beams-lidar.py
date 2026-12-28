"""首都高の橋脚の梁の天端を、東京都の区部点群から測る。

  python3 -I content/tamaden-1969/scripts/measure-pier-beams-lidar.py

航空レーザは上からしか見えないが、梁は床の縁の外へはみ出す所があり、そこでは梁の天端が写る。道路台帳附図から
読んだ柱（tamaden-expressway-piers-ledger-v1.json）を、線路に沿って同じ位置の列にまとめ、列の線（両端の柱の外へ
REACH_M まで）の上で点群を引く。
- 線の上（左右 HALF_WIDTH_M）のいちばん高い点が、線から道に沿って前後 SIDE_OFFSET_M 離れた所のいちばん高い点の
  どちらよりも MIN_STEP_M 以上高ければ、そこは「道を横切る細い物の天端」。
- 梁の天端は平ら：その STEP_M の中で、線の上の点の FLAT_SHARE 以上が、いちばん高い点から FLAT_M 以内にある
  （木の枝や電線は、点がばらける）。
- 続いた STEP_M ごとの値が LEVEL_TOL_M の中に収まるあいだを1本にまとめ、MIN_LENGTH_M 以上の物だけ残す。
- 列の柱から COLUMN_NEAR_M 以内に端か中身がある物だけを梁とする（柱から離れた細い物は、標識の門柱などと
  区別がつかない）。
出す物：reference/geospatial-derived/tamaden-expressway-pier-beams-lidar-v1.json（列ごとの、梁の天端の標高と両端）。
点群は measure-expressway-deck-lidar.py と同じ（CC BY 4.0）。原本は reference/raw/geospatial/tokyo-pointcloud-2024/。
"""
import glob, json, math, os, zipfile
import numpy as np

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
PC_DIR = os.path.join(ROOT, "reference/raw/geospatial/tokyo-pointcloud-2024")
LEDGER = os.path.join(ROOT, "reference/geospatial-derived/tamaden-expressway-piers-ledger-v1.json")
OUT = os.path.join(ROOT, "reference/geospatial-derived/tamaden-expressway-pier-beams-lidar-v1.json")
ROW_ALONG_M = 2.5
REACH_M = 4.0
HALF_WIDTH_M = 0.7
SIDE_OFFSET_M = 3.0
MIN_STEP_M = 3.0
STEP_M = 0.5
LEVEL_TOL_M = 0.4
MIN_LENGTH_M = 1.5
COLUMN_NEAR_M = 3.0
MIN_ABOVE_GROUND_M = 4.0
FLAT_M = 0.3
FLAT_SHARE = 0.4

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
def enu(lat, lon):
    n, e = ll_to_plane(lat, lon)
    return e - OE, ON - n

ledger = json.load(open(LEDGER, encoding="utf-8"))
columns = [enu(c["lat"], c["lon"]) for c in ledger["columns"]]
# 列：道の向きは、まわり ROAD_NEIGHBOUR_M 以内の柱の広がりの主軸（列は道に沿って約 30 m おき、列の中の柱は
# 横に 16 m おきなので、主軸は道に沿う）。道に沿ったずれが ROW_ALONG_M 以内で、ROW_ACROSS_M より近い柱を同じ列にする。
ROAD_NEIGHBOUR_M = 80.0
ROW_ACROSS_M = 45.0
pts = np.array(columns)
rows = []; taken = np.zeros(len(pts), bool)
for i in range(len(pts)):
    if taken[i]: continue
    d = np.hypot(*(pts - pts[i]).T)
    around = pts[d < ROAD_NEIGHBOUR_M]
    if len(around) < 3: taken[i] = True; continue
    _, _, vt = np.linalg.svd(around - around.mean(axis=0)); road = vt[0]
    members = [int(j) for j in np.where((d < ROW_ACROSS_M) & ~taken & (np.abs((pts - pts[i]) @ road) <= ROW_ALONG_M))[0]]
    for j in members: taken[j] = True
    if len(members) >= 2: rows.append(members)

# 列の線の近くの点だけ読む（2 m の升の印）。
X0, X1 = pts[:, 0].min() - 20, pts[:, 0].max() + 20; Z0, Z1 = pts[:, 1].min() - 20, pts[:, 1].max() + 20
MASK = 2.0; NX = int((X1 - X0) / MASK) + 1; NZ = int((Z1 - Z0) / MASK) + 1
mask = np.zeros((NZ, NX), bool)
lines = []
for row in rows:
    p = pts[row]; c = p.mean(axis=0); w = p - c
    _, _, vt = np.linalg.svd(w); u = vt[0]; t = w @ u
    a = c + u * (t.min() - REACH_M); b = c + u * (t.max() + REACH_M)
    lines.append((a, b, u, row))
    for s in np.arange(0, np.hypot(*(b - a)) + 1, 1.0):
        q = a + u * s
        i0 = int((q[0] - X0) / MASK); k0 = int((q[1] - Z0) / MASK)
        mask[max(0, k0 - 3):k0 + 4, max(0, i0 - 3):i0 + 4] = True

LAS = np.dtype([("x", "<i4"), ("y", "<i4"), ("z", "<i4"), ("i", "<u2"), ("f", "u1"), ("c", "u1"),
                ("a", "i1"), ("u", "u1"), ("p", "<u2"), ("t", "<f8"), ("r", "<u2"), ("g", "<u2"), ("b", "<u2")])
keep = []; used = []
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
    p = np.frombuffer(raw, LAS, count=n, offset=off)
    lx = p["x"] * scale[0] + offs[0] - OE; lz = ON - (p["y"] * scale[1] + offs[1]); h = p["z"] * scale[2] + offs[2]
    ix = ((lx - X0) / MASK).astype(np.int64); iz = ((lz - Z0) / MASK).astype(np.int64)
    ok = (ix >= 0) & (ix < NX) & (iz >= 0) & (iz < NZ)
    ok[ok] = mask[iz[ok], ix[ok]]
    if not ok.any(): continue
    keep.append(np.stack([lx[ok], h[ok], lz[ok], ((p["c"] & 0x1F)[ok] == 2).astype(np.float64)], 1)); used.append(os.path.basename(zp)[:-4])
    print(os.path.basename(zp), int(ok.sum()))
P = np.concatenate(keep)

out_rows = []
for a, b, u, row in lines:
    n = np.array([-u[1], u[0]]); length = float(np.hypot(*(b - a)))
    d = P[:, [0, 2]] - a; t = d @ u; s = d @ n
    near = (t >= 0) & (t < length) & (np.abs(s) < SIDE_OFFSET_M + HALF_WIDTH_M)
    if not near.any(): continue
    tt = t[near]; ss = s[near]; hh = P[near, 1]; gg = P[near, 3] > 0
    ground = float(np.median(hh[gg])) if gg.any() else float(np.percentile(hh, 2))
    def top(offset, q, flat=False):
        m = (tt >= q) & (tt < q + STEP_M) & (np.abs(ss - offset) < HALF_WIDTH_M)
        if not m.any(): return None
        if flat and (m.sum() < 4 or (hh[m] > hh[m].max() - FLAT_M).mean() < FLAT_SHARE): return None
        return float(hh[m].max())
    steps = []
    for q in np.arange(0, length, STEP_M):
        on = top(0.0, q, True); fore = top(SIDE_OFFSET_M, q); aft = top(-SIDE_OFFSET_M, q)
        exposed = on is not None and fore is not None and aft is not None and on - max(fore, aft) >= MIN_STEP_M and on - ground >= MIN_ABOVE_GROUND_M
        steps.append((float(q), on if exposed else None))
    segments = []; run = []
    def flush():
        if run and run[-1][0] + STEP_M - run[0][0] >= MIN_LENGTH_M:
            segments.append((run[0][0], run[-1][0] + STEP_M, float(np.median([v for _, v in run]))))
    for q, v in steps:
        if v is not None and (not run or abs(v - np.median([w for _, w in run])) <= LEVEL_TOL_M): run.append((q, v))
        else:
            flush(); run = [(q, v)] if v is not None else []
    flush()
    cols_t = [float((pts[j] - a) @ u) for j in row]
    beams = []
    for t0, t1, level in segments:
        if min(max(t0 - c, c - t1, 0) for c in cols_t) > COLUMN_NEAR_M: continue
        p0 = a + u * t0; p1 = a + u * t1
        beams.append({"topM": round(level, 2), "from": [round(float(p0[0]), 2), round(float(p0[1]), 2)], "to": [round(float(p1[0]), 2), round(float(p1[1]), 2)]})
    if beams:
        out_rows.append({"columns": [[round(float(pts[j][0]), 2), round(float(pts[j][1]), 2)] for j in row], "groundM": round(ground, 2), "beams": beams})
out_rows.sort(key=lambda r: -r["columns"][0][0])
doc = {
    "schemaVersion": "0.1.0",
    "id": "tamaden-expressway-pier-beams-lidar-v1",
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
        "what": "道路台帳附図から読んだ柱の列の線の上で、床の縁の外へはみ出した梁の天端を測った。床に覆われた所の梁は写らない。",
        "rowAlongM": ROW_ALONG_M, "reachM": REACH_M, "halfWidthM": HALF_WIDTH_M, "sideOffsetM": SIDE_OFFSET_M, "minStepM": MIN_STEP_M,
        "stepM": STEP_M, "levelTolM": LEVEL_TOL_M, "minLengthM": MIN_LENGTH_M, "columnNearM": COLUMN_NEAR_M, "minAboveGroundM": MIN_ABOVE_GROUND_M, "flatM": FLAT_M, "flatShare": FLAT_SHARE,
        "note": "beams の topM は梁の天端の標高、from・to は写っている範囲の両端（模型の座標 x・z）。columns はその列の柱。",
    },
    "rows": out_rows,
}
json.dump(doc, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
print("rows with beams", len(out_rows), "beams", sum(len(r["beams"]) for r in out_rows))
