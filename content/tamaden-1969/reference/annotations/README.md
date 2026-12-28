# 資料から判読した値の記録

写真・空中写真・図・文書から判読した値を、根拠と一緒に JSON と GeoJSON で置く。資料の写真や図そのものは入れていない。

名前の頭で、何についての物かが分かる。

| 名前の頭 | 何について |
|---|---|
| `REF-RTE-` | 線路、停留場、安全地帯、運転の間隔 |
| `REF-VEH-` | デハ200形と銀座線の電車。寸法、走りと音の元の値、塗り分け |
| `REF-WRD-` | 街。道と建物の形、階の数、色、目印の建物 |
| `REF-TRF-` | 1969年の道を走る車 |
| `REF-GEO-`・`REF-INT-` | PLATEAU から取り出した範囲、電車が通るのに要る空き |

気をつけること：

- 下高井戸線（`REF-RTE-SHIMOTAKAIDO-` で始まる物）は調べかけの案で、作品では使っていない。`REF-RTE-SHIMOTAKAIDO-CURRENT-CONTROL.geojson` は OpenStreetMap から取った今の線路で、1969年の根拠にはしない。
- `REF-RTE-SHIBUYA-OHASHI-SOURCE-REGISTRY.json` は、渋谷—大橋の線路を引くのに使った資料の一覧である。
- `REF-VEH-DEHA200-PERFORMANCE.json` の性能の値は、Wikipedia などの二次資料とメーカーの技報から読んだ物を含む。実車の性能曲線は見つかっていない。値ごとの確かさは中に書いた。
- `REF-WRD-OWN-PHOTO-VANTAGES.json` は、作者が街で撮った写真の、撮った場所と向きの記録である。写真に写る建物の角を PLATEAU の同じ角に合わせて求めた。定点の視点の元にする。
