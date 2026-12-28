# -*- coding: utf-8 -*-
# 2025年版の LOD2 の建物から、遠景用のタイルを作る。
#
# なぜ：LOD2（実写テクスチャつき）は1棟ずつの形と atlas で、軌道の前後 200 m しか
# 読まない。その外と、俯瞰で大きく引いたときは LOD1（無地の押し出し）が立つので、
# 写真の街が見ている所だけの島になる。全棟を1棟ずつ読むと、写真が 163 Mpx・
# draw call が棟の数だけ要る。
#
# そこで、LOD1 の建物のタイル（route 250 m ごと、buildings-index.json）と同じ区切りで、
# LOD2 の棟（index-station.json：帯の中の 717 棟と、渋谷駅の円で足した 542 棟）の外皮を
# 1つの形にまとめ、棟ごとの atlas を元の細かさの縦横 FAR_SCALE に縮めて詰める。1タイルが形1つ・写真1枚（4096 px に
# 収まらなければ2枚以上）になり、draw call は写真の枚数だけ。
# 内側の殻は入れない（遠景は外からしか見ない）。
#
# 入力は、extract-plateau-lod2-landmark.mjs と atlas-modern-landmark-textures.py が書いた
# 1棟ずつの package と atlas（public/tamaden-1969/modern/landmarks/）。形も写真も、そこから
# 写すだけで、新しく読む資料は無い。
#
# 使い方：  python3 content/tamaden-1969/scripts/build-runtime-modern-landmarks-far.py
#           node content/tamaden-1969/scripts/encode-ktx2-textures.mjs
# 1棟ずつの package か atlas を作り直したら、続けてこれを走らせる。
import gzip
import hashlib
import io
import json
import math
import os
import subprocess
import sys

import numpy as np
from PIL import Image

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "../../.."))
MODERN = os.path.join(ROOT, "public/tamaden-1969/modern")
LANDMARKS = os.path.join(MODERN, "landmarks")
OUT = os.path.join(MODERN, "landmarks-far")
# 縦横の倍率。外壁の写真は 1 m あたり 4〜8 画素。遠景用のタイルが立つのは軌道の注視点から
# 200 m より先で、1,000 m 引いた俯瞰の画面は 1 m あたり 1〜2 画素。
FAR_SCALE = float(os.environ.get("FAR_SCALE", "0.25"))
MAX_ATLAS_PX = 4096
# 縮めたあとの島の外へ、縁の画素を延ばす幅。
GUTTER_PX = 2
# 渋谷駅の円で足した棟の atlas の倍率（atlas-modern-landmark-textures.py の FAR_ATLAS_SCALE と同じ値）。
STATION_ATLAS_SCALE = 0.5
# 1頁に詰める島の面積の目安。棚詰めのすき間を見て、4096² より小さくしておく。
PAGE_BUDGET_PX = int(MAX_ATLAS_PX * MAX_ATLAS_PX * 0.7)
UV_SCALE = 65536
JPEG_QUALITY = 80
# 写真の無い面の色。landmarks2025.ts が写真の無い面に使う材質の色と同じ（sRGB）。
PLAIN_RGB = (0xBD, 0xBC, 0xB6)
PLAIN_PX = 8


def round_up(value, step):
    return int(math.ceil(value / step) * step)


def load_json(path):
    with open(path, encoding="utf-8") as handle:
        return json.load(handle)


def pack(sizes):
    """棚詰め。高い順に並べ、左から置く。1枚に収める。戻り値は (置き場, 幅, 高さ)。"""
    order = sorted(range(len(sizes)), key=lambda i: -sizes[i][1])
    area = sum(w * h for w, h in sizes)
    widest = max(w for w, _ in sizes)
    page_width = min(MAX_ATLAS_PX, max(widest, round_up(math.sqrt(area) * 1.1, 4)))
    while True:
        x = y = shelf = 0
        placement = {}
        for i in order:
            w, h = sizes[i]
            if x + w > page_width:
                x, y, shelf = 0, y + shelf, 0
            placement[i] = (x, y)
            x += w
            shelf = max(shelf, h)
        height = y + shelf
        if height <= MAX_ATLAS_PX:
            width = max(placement[i][0] + sizes[i][0] for i in order)
            return placement, round_up(width, 4), round_up(height, 4)
        if page_width >= MAX_ATLAS_PX:
            raise SystemExit(f"atlas が {MAX_ATLAS_PX} px に収まらない（FAR_SCALE={FAR_SCALE}）")
        page_width = min(MAX_ATLAS_PX, round_up(page_width * 1.15, 4))


def face_normal(a, b, c):
    ux, uy, uz = b[0] - a[0], b[1] - a[1], b[2] - a[2]
    vx, vy, vz = c[0] - a[0], c[1] - a[1], c[2] - a[2]
    nx, ny, nz = uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx
    length = math.sqrt(nx * nx + ny * ny + nz * nz)
    if length == 0:
        return (0, 0, 0)
    # 同じ面の頂点だけを共有する。向きを 1/50 刻みに丸めて鍵にする。
    return (round(nx / length * 50), round(ny / length * 50), round(nz / length * 50))


def build_tile(tile_spec, ids, specs, half_res):
    """1タイル。ids はこのタイルに入る棟。"""
    packages = [load_json(os.path.join(LANDMARKS, specs[i]["path"])) for i in ids]
    # 写真の島：棟の atlas 1枚が1つ。棟は、順に頁（写真1枚）へ割り当てる。1棟の島は同じ頁に置く。
    # 頁の先頭は、写真の無い面のための無地の島。
    pages = [{"islands": [Image.new("RGB", (PLAIN_PX, PLAIN_PX), PLAIN_RGB)], "area": 0}]
    island_of = {}
    page_of = []
    source_px = 0
    for pkg in packages:
        own = []
        for group in pkg["groups"]:
            name = group.get("texture")
            if not name or name in island_of or any(name == n for n, _ in own):
                continue
            image = Image.open(os.path.join(LANDMARKS, name)).convert("RGB")
            # 円で足した棟の atlas は、もう縦横半分になっている（atlas-modern-landmark-textures.py の
            # FAR_ATLAS_SCALE）。元の細かさから数えて、どの棟も同じ倍率にする。
            half = pkg["landmarkId"] in half_res
            scale = FAR_SCALE / STATION_ATLAS_SCALE if half else FAR_SCALE
            source_px += round(image.width * image.height / (STATION_ATLAS_SCALE ** 2 if half else 1))
            own.append((name, image.resize((max(1, round(image.width * scale)), max(1, round(image.height * scale))), Image.LANCZOS)))
        area = sum((image.width + 2 * GUTTER_PX) * (image.height + 2 * GUTTER_PX) for _, image in own)
        if pages[-1]["area"] and pages[-1]["area"] + area > PAGE_BUDGET_PX:
            pages.append({"islands": [Image.new("RGB", (PLAIN_PX, PLAIN_PX), PLAIN_RGB)], "area": 0})
        page = pages[-1]
        page["area"] += area
        for name, image in own:
            island_of[name] = (len(pages) - 1, len(page["islands"]))
            page["islands"].append(image)
        page_of.append(len(pages) - 1)
    for page in pages:
        sizes = [(image.width + 2 * GUTTER_PX, image.height + 2 * GUTTER_PX) for image in page["islands"]]
        page["placement"], page["w"], page["h"] = pack(sizes)
        canvas = np.zeros((page["h"], page["w"], 3), dtype=np.uint8)
        canvas[:, :] = PLAIN_RGB
        for i, image in enumerate(page["islands"]):
            x, y = page["placement"][i]
            padded = np.pad(np.asarray(image), ((GUTTER_PX, GUTTER_PX), (GUTTER_PX, GUTTER_PX), (0, 0)), mode="edge")
            canvas[y:y + padded.shape[0], x:x + padded.shape[1]] = padded
        page["canvas"] = canvas

    # タイルの基準点：棟の重心の平均（cm）。
    centroid = [round(sum(pkg["centroid"][k] for pkg in packages) / len(packages)) for k in range(3)]
    positions, uvs, indices, ranges = [], [], [], []
    triangle_count = 0
    for at, pkg in enumerate(packages):
        page = pages[page_of[at]]
        placement, atlas_w, atlas_h = page["placement"], page["w"], page["h"]
        plain_x, plain_y = placement[0]
        plain_u = round((plain_x + GUTTER_PX + PLAIN_PX / 2) / atlas_w * UV_SCALE)
        plain_v = round((1 - (plain_y + GUTTER_PX + PLAIN_PX / 2) / atlas_h) * UV_SCALE)
        if pkg.get("quantisation", {}).get("uv") != f"1/{UV_SCALE}":
            raise SystemExit(f"{pkg['landmarkId']}：atlas-modern-landmark-textures.py を先に走らせる")
        offset = [pkg["centroid"][k] - centroid[k] for k in range(3)]
        start = len(indices)
        vertex_of = {}
        for group in pkg["groups"]:
            name = group.get("texture")
            p, t = group["positions"], group["uvs"]
            if name:
                island = island_of[name][1]
                ix, iy = placement[island]
                iw, ih = page["islands"][island].size
            for tri in range(0, len(p) // 9):
                corners = [(p[tri * 9 + c * 3] + offset[0], p[tri * 9 + c * 3 + 1] + offset[1], p[tri * 9 + c * 3 + 2] + offset[2]) for c in range(3)]
                normal = face_normal(*corners)
                for c in range(3):
                    if name:
                        u = t[tri * 6 + c * 2] / UV_SCALE
                        v = t[tri * 6 + c * 2 + 1] / UV_SCALE
                        # 棟の atlas も左下原点。タイルの atlas でも左下原点で返す。
                        au = round((ix + GUTTER_PX + u * iw) / atlas_w * UV_SCALE)
                        av = round((1 - (iy + GUTTER_PX + (1 - v) * ih) / atlas_h) * UV_SCALE)
                    else:
                        au, av = plain_u, plain_v
                    key = (corners[c], au, av, normal)
                    index = vertex_of.get(key)
                    if index is None:
                        index = len(positions) // 3
                        vertex_of[key] = index
                        positions.extend(corners[c])
                        uvs.extend((au, av))
                    indices.append(index)
                triangle_count += 1
        ranges.extend((start, len(indices) - start))

    photos = []
    for number, page in enumerate(pages):
        buffer = io.BytesIO()
        Image.fromarray(page["canvas"]).save(buffer, "JPEG", quality=JPEG_QUALITY, optimize=True, subsampling=2)
        photos.append((f"tile-{tile_spec['id']}-atlas-{number}.jpg", buffer.getvalue()))
    first = packages[0]
    source_ids = sorted({master for pkg in packages for master in pkg["attribution"]["sourceMasterIds"]})
    tile = {
        "schemaVersion": "0.1.0",
        "id": f"tamaden-modern-landmarks-far-tile-{tile_spec['id']}",
        "frame": first["frame"],
        "edition": "2025",
        "tileId": tile_spec["id"],
        "routeRangeM": [tile_spec["fromM"], tile_spec["toM"]],
        "centroid": centroid,
        "quantisation": {"position": "cm, relative to the centroid", "uv": f"1/{UV_SCALE}", "atlasScale": FAR_SCALE},
        "attribution": {
            **first["attribution"],
            "sourceMasterIds": source_ids,
            "processing": "1棟ずつの LOD2 の package（extract-plateau-lod2-landmark.mjs、atlas-modern-landmark-textures.py）の外皮を、"
                          f"建物のタイルと同じ route 250 m の区切りで1つの形にまとめ、棟ごとの atlas を縦横 {FAR_SCALE} に縮めて詰めた加工済み派生成果。"
                          "同じ面の中で位置と UV が同じ頂点は共有した。写真の無い面は、無地の色の島を指す。",
        },
        "provenance": {
            "geometry": first["provenance"]["geometry"],
            "texture": {"basis": first["provenance"]["texture"]["basis"],
                        "note": f"棟ごとの atlas を縦横 {FAR_SCALE} に縮めて詰めた。遠景用で、近くでは1棟ずつの package に替わる"},
            "builtBy": "content/tamaden-1969/scripts/build-runtime-modern-landmarks-far.py",
        },
        # 写真（頁）ごとに1つ。1棟ずつの package と同じ読み方（texture の名前）に合わせた。
        "groups": [{"texture": name} for name, _ in photos],
        "landmarkIds": ids,
        # landmarkIds と同じ順の、その棟の頁（groups の番号）。小さい順に並ぶ。
        "landmarkPages": page_of,
        # landmarkIds と同じ順に、index の [始まり, 数] を並べた。
        "indexRanges": ranges,
        "positions": positions,
        "uvs": uvs,
        "indices": indices,
    }
    body = json.dumps(tile, ensure_ascii=False, separators=(",", ":"))
    return {
        "body": body,
        "photos": photos,
        "spec": {
            "id": tile_spec["id"],
            "fromM": tile_spec["fromM"],
            "toM": tile_spec["toM"],
            "path": f"tile-{tile_spec['id']}.json",
            "buildingCount": len(ids),
            "triangleCount": triangle_count,
            "vertexCount": len(positions) // 3,
            "geometryGzipBytes": len(gzip.compress(body.encode("utf-8"), compresslevel=9)),
            "textureBytes": sum(len(data) for _, data in photos),
            "textures": [{"name": name, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()} for name, data in photos],
            "atlasPx": [[page["w"], page["h"]] for page in pages],
            "sourcePx": source_px,
        },
    }


def main():
    # 円まで入れた索引。帯の中だけの索引（index-all.json）の棟は、みなこの中にある。
    index_all = load_json(os.path.join(LANDMARKS, "index-station.json"))
    specs = {entry["id"]: entry for entry in index_all["landmarks"]}
    band = {entry["id"] for entry in load_json(os.path.join(LANDMARKS, "index-all.json"))["landmarks"]}
    half_res = set(specs) - band
    buildings = load_json(os.path.join(MODERN, "buildings-index.json"))
    os.makedirs(OUT, exist_ok=True)
    tiles = []
    placed = set()
    for tile_spec in buildings["tiles"]:
        lod1 = load_json(os.path.join(MODERN, tile_spec["path"]))
        # LOD1 のタイルが持つ棟のうち、LOD2 のある棟。LOD1 から抜く相手と同じ棟になる。
        ids = [i for i in lod1.get("lod2Ids", []) if i in specs and i not in placed]
        if not ids:
            continue
        placed.update(ids)
        done = build_tile(tile_spec, ids, specs, half_res)
        with open(os.path.join(OUT, done["spec"]["path"]), "w", encoding="utf-8") as handle:
            handle.write(done["body"])
        for name, data in done["photos"]:
            with open(os.path.join(OUT, name), "wb") as handle:
                handle.write(data)
        tiles.append(done["spec"])
        s = done["spec"]
        print(f"tile {s['id']}: {s['buildingCount']}棟 {s['triangleCount']}三角形 {s['vertexCount']}頂点 "
              f"形 {s['geometryGzipBytes']:,} byte(gzip) 写真 {'・'.join(f'{w}×{h}' for w, h in s['atlasPx'])} {s['textureBytes']:,} byte")
    missing = set(specs) - placed
    if missing:
        raise SystemExit(f"LOD1 のタイルに無い棟：{sorted(missing)[:5]} ほか {len(missing)} 棟")
    index = {
        "schemaVersion": "0.1.0",
        "id": "tamaden-modern-landmarks-far-v1",
        "edition": "2025",
        "selectionId": index_all["selectionId"],
        "note": "LOD2 の棟の遠景用。建物のタイル（buildings-index.json）と同じ区切りで、同じ窓で読む。"
                "1棟ずつの LOD2 が立っている棟は、遠景用の形から抜く。",
        "tileLengthM": buildings["tileLengthM"],
        "tileCount": len(buildings["tiles"]),
        "atlasScale": FAR_SCALE,
        "measured": {
            "buildingCount": len(placed),
            "bandBuildingCount": len(placed & band),
            "stationDiscBuildingCount": len(placed - band),
            "triangleCount": sum(t["triangleCount"] for t in tiles),
            "geometryGzipBytes": sum(t["geometryGzipBytes"] for t in tiles),
            "textureBytes": sum(t["textureBytes"] for t in tiles),
            "atlasPx": sum(w * h for t in tiles for w, h in t["atlasPx"]),
            "sourcePx": sum(t["sourcePx"] for t in tiles),
        },
        "tiles": tiles,
    }
    with open(os.path.join(OUT, "index.json"), "w", encoding="utf-8") as handle:
        handle.write(json.dumps(index, ensure_ascii=False, separators=(",", ":")))
    # 頂点の配列を小さく詰める（tile-N.mesh）。
    subprocess.run(["node", os.path.join(os.path.dirname(os.path.abspath(__file__)), "pack-far-tiles.mjs")], check=True)
    m = index["measured"]
    print(f"合計：{m['buildingCount']}棟 {m['triangleCount']}三角形 形 {m['geometryGzipBytes']:,} byte(gzip) "
          f"写真 {m['sourcePx'] / 1e6:.1f} → {m['atlasPx'] / 1e6:.1f} Mpx {m['textureBytes']:,} byte")


if __name__ == "__main__":
    sys.exit(main())
