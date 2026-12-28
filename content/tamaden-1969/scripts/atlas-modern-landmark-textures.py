# -*- coding: utf-8 -*-
# 現代editionのLOD2ランドマークのテクスチャを、棟ごとに1枚（入らなければ数枚）の
# atlasへまとめる。extract-plateau-lod2-landmark.mjs の出力を、その場で書き換える。
#
# なぜ：PLATEAUは面の種類ごと・撮影ごとにJPEGを分けて配っていて、717棟で1,826枚
# あった。runtimeは1枚ごとに材質を作るので、そのまま draw call とリクエストの数に
# なる（route 295 m で同時に1,250 draw call）。棟ごとに1枚へまとめれば、
# 棟あたりの描画は「atlas 1枚＋テクスチャの無い面＋内側の殻」で済む。
#
# あわせて、1辺 MAX_TEXTURE_PX を超えるテクスチャは縮める。iOS SafariのWebGLは
# 4096 pxを超えるテクスチャを作れず、8192 pxの1枚がそのまま載っていた。
#
# UVの量子化は 1/4096 から 1/65536 へ変える（`quantisation.uv`）。atlasは最大
# 4096 pxなので、1/4096では1画素ぶんずれる。
#
# 使い方：  python3 content/tamaden-1969/scripts/atlas-modern-landmark-textures.py [--dry-run]
# extract-plateau-lod2-landmark.mjs を走らせ直したら、続けてこれを走らせる。
# 2度走らせても何もしない（atlas済みの棟は飛ばす）。
import gzip
import hashlib
import io
import json
import math
import os
import sys

import numpy as np
from PIL import Image

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "../../.."))
LANDMARKS = os.path.join(ROOT, "public/tamaden-1969/modern/landmarks")
MAX_TEXTURE_PX = 2048
MAX_ATLAS_PX = 4096
# 縁の画素を外へ延ばす幅。mipmapで隣の絵が滲まないように（8 pxで3段目まで）。
GUTTER_PX = 8
UV_SCALE_IN = 4096
UV_SCALE_OUT = 65536
# 元のPLATEAUのJPEGは量子化表の先頭が6（品質80前後）。それより上げても容量が増えるだけ。
JPEG_QUALITY = int(os.environ.get("ATLAS_JPEG_QUALITY", "80"))
ATLAS_MARK = "atlas-v1"
# 帯の外（渋谷駅の円で足した棟、`index-station.json` だけにある棟）の atlas は、縦横を
# この倍率にする。軌道から 120 m より遠く、追尾や運転台からは細部が見えない。元の細かさ
# のままだと、PC の Chrome で GPU の側のメモリが約 410 MB 増えた。半分で約 44 MB
# （2026-12-13、M2 Max。近い側の看板の字はぼける。作者が半分を選んだ）。
FAR_ATLAS_SCALE = 0.5
DRY_RUN = "--dry-run" in sys.argv


def round_up(value, step):
    return int(math.ceil(value / step) * step)


def load_tile(path):
    image = Image.open(path).convert("RGB")
    longest = max(image.size)
    if longest > MAX_TEXTURE_PX:
        scale = MAX_TEXTURE_PX / longest
        image = image.resize((max(1, round(image.width * scale)), max(1, round(image.height * scale))), Image.LANCZOS)
    pixels = np.asarray(image)
    padded = np.pad(pixels, ((GUTTER_PX, GUTTER_PX), (GUTTER_PX, GUTTER_PX), (0, 0)), mode="edge")
    return image.size, padded


def pack(tiles):
    """棚詰め。高い順に並べ、幅 page_width の棚へ左から置く。入りきらなければ次のページ。"""
    order = sorted(range(len(tiles)), key=lambda i: -tiles[i][1].shape[0])
    area = sum(t[1].shape[0] * t[1].shape[1] for t in tiles)
    widest = max(t[1].shape[1] for t in tiles)
    page_width = min(MAX_ATLAS_PX, max(widest, round_up(math.sqrt(area) * 1.15, 4)))
    pages = [[]]
    x = y = shelf = 0
    placement = {}
    for i in order:
        h, w = tiles[i][1].shape[:2]
        if x + w > page_width:
            x, y, shelf = 0, y + shelf, 0
        if y + h > MAX_ATLAS_PX:
            pages.append([])
            x = y = shelf = 0
        placement[i] = (len(pages) - 1, x, y)
        pages[-1].append(i)
        x += w
        shelf = max(shelf, h)
    sizes = []
    for page in pages:
        width = round_up(max(placement[i][1] + tiles[i][1].shape[1] for i in page), 4)
        height = round_up(max(placement[i][2] + tiles[i][1].shape[0] for i in page), 4)
        sizes.append((width, height))
    return placement, sizes


def atlas_landmark(path, scale=1.0):
    with open(path, encoding="utf-8") as handle:
        pkg = json.load(handle)
    if pkg.get("quantisation", {}).get("atlas") == ATLAS_MARK:
        return None
    textured = [g for g in pkg["groups"] if g.get("texture")]
    if not textured:
        return None
    tiles = [load_tile(os.path.join(LANDMARKS, g["texture"])) for g in textured]
    placement, sizes = pack(tiles)
    canvases = [np.zeros((h, w, 3), dtype=np.uint8) for (w, h) in sizes]
    merged = [{"texture": None, "triangleCount": 0, "positions": [], "uvs": []} for _ in sizes]
    for index, group in enumerate(textured):
        (tw, th), padded = tiles[index]
        page, px, py = placement[index]
        ph, pw = padded.shape[:2]
        canvases[page][py:py + ph, px:px + pw] = padded
        aw, ah = sizes[page]
        target = merged[page]
        target["positions"].extend(group["positions"])
        target["triangleCount"] += group["triangleCount"]
        uvs = group["uvs"]
        for k in range(0, len(uvs), 2):
            u = uvs[k] / UV_SCALE_IN
            v = uvs[k + 1] / UV_SCALE_IN
            # PLATEAUのUVは左下原点、画像の行は上から。atlasでも左下原点で返す。
            au = (px + GUTTER_PX + u * tw) / aw
            av = 1 - (py + GUTTER_PX + (1 - v) * th) / ah
            target["uvs"].append(round(au * UV_SCALE_OUT))
            target["uvs"].append(round(av * UV_SCALE_OUT))
    textures = []
    for page, canvas in enumerate(canvases):
        name = f"{pkg['landmarkId']}-atlas-{page}.jpg"
        buffer = io.BytesIO()
        image = Image.fromarray(canvas)
        if scale != 1.0:
            # UV は 0–1 で持っているので、絵を縮めても当たる所は変わらない。
            image = image.resize((round_up(image.width * scale, 4), round_up(image.height * scale, 4)), Image.LANCZOS)
        image.save(buffer, "JPEG", quality=JPEG_QUALITY, optimize=True, subsampling=2)
        data = buffer.getvalue()
        merged[page]["texture"] = name
        textures.append({"name": name, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest(), "data": data,
                         "width": image.width, "height": image.height})
    # テクスチャの無い面は、元の順のまま後ろへ。材質はgroupの順で作られる。
    pkg["groups"] = merged + [g for g in pkg["groups"] if not g.get("texture")]
    pkg["quantisation"]["uv"] = f"1/{UV_SCALE_OUT}"
    pkg["quantisation"]["atlas"] = ATLAS_MARK
    return pkg, textures, [g["texture"] for g in textured]


def main():
    indexes = {name: os.path.join(LANDMARKS, name) for name in ("index.json", "index-all.json", "index-station.json")}
    manifests = {"index.json": "textures.json", "index-all.json": "textures-all.json", "index-station.json": "textures-station.json"}
    paths = sorted(f for f in os.listdir(LANDMARKS) if f.endswith(".json") and not f.startswith(("index", "textures")))
    # 帯の外の棟：駅の円までの索引にあって、全棟の索引に無い棟。
    def landmark_ids(index_name):
        with open(indexes[index_name], encoding="utf-8") as handle:
            return {entry["id"] for entry in json.load(handle)["landmarks"]}
    far = landmark_ids("index-station.json") - landmark_ids("index-all.json")
    results = {}
    before = {"textures": 0, "bytes": 0}
    after = {"textures": 0, "bytes": 0}
    for name in paths:
        path = os.path.join(LANDMARKS, name)
        done = atlas_landmark(path, FAR_ATLAS_SCALE if name[:-5] in far else 1.0)
        if not done:
            continue
        pkg, textures, old = done
        before["textures"] += len(old)
        before["bytes"] += sum(os.path.getsize(os.path.join(LANDMARKS, t)) for t in old)
        after["textures"] += len(textures)
        after["bytes"] += sum(t["bytes"] for t in textures)
        body = json.dumps(pkg, ensure_ascii=False, separators=(",", ":"))
        results[pkg["landmarkId"]] = {
            "textures": [{k: t[k] for k in ("name", "bytes", "sha256")} for t in textures],
            "geometryGzipBytes": len(gzip.compress(body.encode("utf-8"), compresslevel=9)),
        }
        if not DRY_RUN:
            for t in textures:
                with open(os.path.join(LANDMARKS, t["name"]), "wb") as handle:
                    handle.write(t["data"])
            with open(path, "w", encoding="utf-8") as handle:
                handle.write(body)
            for t in old:
                os.remove(os.path.join(LANDMARKS, t))
    print(f"atlas: {len(results)}棟  テクスチャ {before['textures']}枚 {before['bytes']:,} byte → {after['textures']}枚 {after['bytes']:,} byte")
    if DRY_RUN or not results:
        return

    for index_name, index_path in indexes.items():
        with open(index_path, encoding="utf-8") as handle:
            index = json.load(handle)
        manifest_path = os.path.join(LANDMARKS, manifests[index_name])
        with open(manifest_path, encoding="utf-8") as handle:
            manifest = json.load(handle)
        by_id = {entry["id"]: entry for entry in manifest["landmarks"]}
        for entry in index["landmarks"]:
            done = results.get(entry["id"])
            if not done:
                continue
            entry["textureCount"] = len(done["textures"])
            entry["textureBytes"] = sum(t["bytes"] for t in done["textures"])
            entry["geometryGzipBytes"] = done["geometryGzipBytes"]
            by_id[entry["id"]]["textures"] = done["textures"]
        measured = index["measured"]
        measured["textureCount"] = sum(e["textureCount"] for e in index["landmarks"])
        measured["textureBytes"] = sum(e["textureBytes"] for e in index["landmarks"])
        measured["geometryGzipBytes"] = sum(e["geometryGzipBytes"] for e in index["landmarks"])
        # 走行中に同時に載る量（extract-plateau-lod2-landmark.mjs と同じ数え方）。
        approach = index["area"]["approachM"]
        peak = {"maxBuildings": 0, "maxBytes": 0, "maxDrawCalls": 0, "atRouteM": 0}
        d = 0
        while d <= index["area"]["routeLengthM"]:
            near = [e for e in index["landmarks"] if e["routeRangeM"][0] - approach <= d <= e["routeRangeM"][1] + approach]
            size = sum(e["textureBytes"] + e["geometryGzipBytes"] for e in near)
            if size > peak["maxBytes"]:
                peak["maxBytes"], peak["atRouteM"] = size, d
            peak["maxBuildings"] = max(peak["maxBuildings"], len(near))
            peak["maxDrawCalls"] = max(peak["maxDrawCalls"], sum(e["textureCount"] + 1 for e in near))
            d += 5
        measured["concurrent"] = {"approachM": approach, **peak}
        with open(index_path, "w", encoding="utf-8") as handle:
            handle.write(json.dumps(index, ensure_ascii=False, separators=(",", ":")))
        with open(manifest_path, "w", encoding="utf-8") as handle:
            handle.write(json.dumps(manifest, ensure_ascii=False, separators=(",", ":")))
        print(f"{index_name}: {measured['textureCount']}枚 {measured['textureBytes']:,} byte、同時最大 draw call {peak['maxDrawCalls']}（route {peak['atRouteM']} m）")


if __name__ == "__main__":
    main()
