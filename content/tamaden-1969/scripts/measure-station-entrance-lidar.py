"""田園都市線（池尻大橋・三軒茶屋）の、歩道に立つ出入口の上屋を、東京都の区部点群から測る。

  python3 -I content/tamaden-1969/scripts/measure-station-entrance-lidar.py

2025年版の玉川通りは、高架の下と歩道が要点。歩道には地下の駅へ下りる階段の上屋が立っている。
1969年には無い物（新玉川線は 1977年開業）で、2025年版だけに出す。

- どこを見るか：OSM の `railway=subway_entrance` の点（reference/raw/osm/denentoshi-station-entrances.json、
  Overpass、2026-11-26）。OSM から採るのは「このあたりに出入口がある」ことと名前だけで、形と位置は点群で測る。
- 点群：measure-expressway-deck-lidar.py と同じ（東京都デジタルツイン実現プロジェクト 区部点群データ 2024年度、
  クリエイティブ・コモンズ 表示）。
- 上屋の屋根：出入口の点から SEARCH_M 以内で、地盤でない点のうち地面から ROOF_MIN_M〜ROOF_MAX_M の升（0.25 m）の、
  点にいちばん近いつながり。高さがその中央値から FLAT_M を超えて外れる升は除く（木の枝、勾配のある別の屋根）。
- 形：升の主軸に沿った長方形（両端 2% を落とした幅）。長方形を升が埋める割合が FILL_MIN に届かない物
  （L字や、建物の庇とつながった物）は、屋根の高さ ±TRIM_FLAT_M の升だけにして、幅 TRIM_OPEN_M に満たない出っ張りを
  削ってから測り直す（`trimmed`。隣の低い箱や、脇に立つ道標を外す）。それでも届かなければ長方形として出さない（`rect: null`）。
- 屋根の色：屋根の点の色の平均 ÷ 近くの地盤の点の色の平均。
- 測れない物：どちらの端が口か、壁の作り（ガラスか板か）、柱。高架の真下の出入口は点群に写らない。

出す物：reference/geospatial-derived/tamaden-station-entrance-lidar-v1.json
"""
import glob, json, math, os, zipfile
import numpy as np
from scipy import ndimage

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
PC_DIR = os.path.join(ROOT, "reference/raw/geospatial/tokyo-pointcloud-2024")
OSM = os.path.join(ROOT, "reference/raw/osm/denentoshi-station-entrances.json")
OUT = os.path.join(ROOT, "reference/geospatial-derived/tamaden-station-entrance-lidar-v1.json")
R = 14.0
CELL_M = 0.25
SEARCH_M = 3.0
ROOF_MIN_M, ROOF_MAX_M = 2.0, 3.8
FLAT_M = 0.35
FILL_MIN = 0.8
MIN_AREA_M2 = 6.0
TRIM_FLAT_M = 0.2
TRIM_OPEN_M = 2.0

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

osm = json.load(open(OSM, encoding="utf-8"))
ents = []
for el in osm["elements"]:
    if el["type"] == "node" and el.get("tags", {}).get("railway") == "subway_entrance":
        n, e = ll_to_plane(el["lat"], el["lon"])
        ents.append({"osmNode": el["id"], "name": el["tags"].get("name") or el["tags"].get("ref"), "n": n, "e": e})

LAS = np.dtype([("x", "<i4"), ("y", "<i4"), ("z", "<i4"), ("i", "<u2"), ("f", "u1"), ("c", "u1"),
                ("a", "i1"), ("u", "u1"), ("p", "<u2"), ("t", "<f8"), ("r", "<u2"), ("g", "<u2"), ("b", "<u2")])
got = {e["osmNode"]: [] for e in ents}; used = set()
for zp in sorted(glob.glob(os.path.join(PC_DIR, "*.zip"))):
    with zipfile.ZipFile(zp) as zf:
        name = [n for n in zf.namelist() if n.lower().endswith(".las")][0]
        with zf.open(name) as fh: hdr = fh.read(227)
        scale = np.frombuffer(hdr[131:155], "<f8"); offs = np.frombuffer(hdr[155:179], "<f8")
        ex, en, nx_, nn = np.frombuffer(hdr[179:211], "<f8")
        hit = [e for e in ents if en - R <= e["e"] <= ex + R and nn - R <= e["n"] <= nx_ + R]
        if not hit: continue
        raw = zf.read(name)
    off = int.from_bytes(raw[96:100], "little"); n = int.from_bytes(raw[107:111], "little")
    assert raw[104] == 3, "点の形式 3 を想定"
    pts = np.frombuffer(raw, LAS, count=n, offset=off)
    E = pts["x"] * scale[0] + offs[0]; N = pts["y"] * scale[1] + offs[1]; H = pts["z"] * scale[2] + offs[2]
    for e in hit:
        ok = (np.abs(E - e["e"]) < R) & (np.abs(N - e["n"]) < R)
        if ok.any():
            got[e["osmNode"]].append(np.stack([E[ok] - e["e"], e["n"] - N[ok], H[ok], (pts["c"] & 0x1F)[ok],
                                                pts["r"][ok], pts["g"][ok], pts["b"][ok]], 1))
            used.add(os.path.basename(zp)[:-4])

M = int(2 * R / CELL_M)
out = []
for e in ents:
    rec = {"osmNode": e["osmNode"], "name": e["name"], "nodeM": [round(e["e"] - OE, 2), round(ON - e["n"], 2)], "rect": None}
    out.append(rec)
    if not got[e["osmNode"]]: rec["why"] = "点群の範囲の外"; continue
    p = np.concatenate(got[e["osmNode"]]); g = p[p[:, 3] == 2]
    near_g = g[np.hypot(g[:, 0], g[:, 1]) < 6]
    if len(near_g) < 20: rec["why"] = "近くに地盤の点が無い（建物の中か高架の真下）"; continue
    g0 = float(np.median(near_g[:, 2]))
    q = p[(p[:, 3] != 2) & (p[:, 2] - g0 >= ROOF_MIN_M) & (p[:, 2] - g0 <= ROOF_MAX_M)]
    ix = ((q[:, 0] + R) / CELL_M).astype(int).clip(0, M - 1); iz = ((q[:, 1] + R) / CELL_M).astype(int).clip(0, M - 1)
    cnt = np.zeros((M, M)); np.add.at(cnt, (iz, ix), 1); hsum = np.zeros((M, M)); np.add.at(hsum, (iz, ix), q[:, 2] - g0)
    mask = ndimage.binary_closing(cnt > 0, iterations=2)
    lab, nlab = ndimage.label(mask)
    zz, xx = np.mgrid[0:M, 0:M]; cx = (xx + 0.5) * CELL_M - R; cz = (zz + 0.5) * CELL_M - R
    best = None
    for k in range(1, nlab + 1):
        m = lab == k
        if m.sum() * CELL_M ** 2 < MIN_AREA_M2: continue
        d = float(np.hypot(cx[m], cz[m]).min())
        if d <= SEARCH_M and (best is None or d < best[0]): best = (d, k)
    if best is None: rec["why"] = "点の近くに、地面から 2〜3.8 m の面が無い"; continue
    m = (lab == best[1]) & (cnt > 0)
    def fit(m, flat_m):
        hh = hsum[m] / cnt[m]; med = float(np.median(hh))
        keep = np.abs(hh - med) <= flat_m
        px = cx[m][keep]; pz = cz[m][keep]
        c0 = np.array([px.mean(), pz.mean()]); d = np.stack([px, pz], 1) - c0
        w, v = np.linalg.eigh(np.cov(d.T)); ax = v[:, 1]; bx = np.array([-ax[1], ax[0]])
        a = d @ ax; b = d @ bx
        a0, a1 = np.percentile(a, [2, 98]); b0, b1 = np.percentile(b, [2, 98])
        length = float(a1 - a0 + CELL_M); width = float(b1 - b0 + CELL_M)
        fill = float(len(px) * CELL_M ** 2 / (length * width))
        centre = c0 + ax * (a0 + a1) / 2 + bx * (b0 + b1) / 2
        return med, float(keep.mean()), ax, bx, length, width, fill, centre
    med, flat_share, ax, bx, length, width, fill, centre = fit(m, FLAT_M)
    trimmed = False
    if fill < FILL_MIN or flat_share < 0.7 or length > 14:
        # 隣の物とつながっている（北口B の端の低い箱、世田谷通り口の脇の大山道の道標）。
        # 屋根の高さ ±TRIM_FLAT_M の升だけを残し、幅 TRIM_OPEN_M に満たない出っ張りを削って、いちばん広いつながりで測り直す。
        hmean = np.where(cnt > 0, hsum / np.maximum(cnt, 1), np.nan)
        level = (lab == best[1]) & (np.abs(hmean - med) <= TRIM_FLAT_M)
        k = int(TRIM_OPEN_M / CELL_M); yy, xx2 = np.mgrid[-k:k + 1, -k:k + 1]
        core = ndimage.binary_opening(ndimage.binary_closing(level, iterations=1), structure=(yy * yy + xx2 * xx2) <= (k / 2) ** 2)
        # 削ると長方形の隅も丸くなるので、残った芯から 2 升までの升は戻す。
        core = ndimage.binary_dilation(core, iterations=2) & level
        clab, cn = ndimage.label(core)
        if cn:
            big = 1 + int(np.argmax(ndimage.sum(core, clab, range(1, cn + 1))))
            m2 = (clab == big) & (cnt > 0)
            if m2.sum() * CELL_M ** 2 >= MIN_AREA_M2:
                med, flat_share, ax, bx, length, width, fill, centre = fit(m2, TRIM_FLAT_M)
                trimmed = True
    rec.update({"roofAboveGroundM": round(med, 2), "groundElevationM": round(g0, 2), "fill": round(fill, 2),
                "flatShare": round(flat_share, 2)})
    if trimmed: rec["trimmed"] = True
    if fill < FILL_MIN or flat_share < 0.7 or length > 14:
        rec["why"] = "長方形の上屋として測れない（L字・勾配・ほかの屋根とつながる）"
        rec["extentM"] = [round(length, 2), round(width, 2)]
        continue
    sel = (np.abs((np.stack([q[:, 0], q[:, 1]], 1) - centre) @ ax) < length / 2) & (np.abs((np.stack([q[:, 0], q[:, 1]], 1) - centre) @ bx) < width / 2)
    roof_rgb = q[sel, 4:7].mean(0); ground_rgb = near_g[:, 4:7].mean(0)
    node_along = float(-centre @ ax)
    rec["rect"] = {"centreM": [round(e["e"] - OE + float(centre[0]), 2), round(ON - e["n"] + float(centre[1]), 2)],
                   "axis": [round(float(ax[0]), 4), round(float(ax[1]), 4)], "lengthM": round(length, 2), "widthM": round(width, 2)}
    rec["roofOverGroundRgb"] = [round(float(x), 3) for x in roof_rgb / ground_rgb]
    rec["nodeAlongAxisM"] = round(node_along, 2)
    print(e["name"], rec["rect"], rec["roofAboveGroundM"], "fill", rec["fill"], "node along", rec["nodeAlongAxisM"])
for r in out:
    if r["rect"] is None: print("—", r["name"], r["osmNode"], r.get("why"), r.get("extentM"), r.get("fill"))

json.dump({
    "source": "東京都デジタルツイン実現プロジェクト 区部点群データ（2024年度）",
    "license": "CC BY 4.0",
    "where": "OpenStreetMap の railway=subway_entrance の点のまわり（© OpenStreetMap contributors、ODbL 1.0。形と位置は点群から）",
    "frame": "x 東・z 南、原点 35.65875, 139.7001（平面直角座標 IX 系の差）",
    "tiles": sorted(used),
    "parameters": {"cellM": CELL_M, "searchM": SEARCH_M, "roofMinM": ROOF_MIN_M, "roofMaxM": ROOF_MAX_M, "flatM": FLAT_M, "fillMin": FILL_MIN, "trimFlatM": TRIM_FLAT_M, "trimOpenM": TRIM_OPEN_M},
    "entrances": out,
}, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print("wrote", OUT)
