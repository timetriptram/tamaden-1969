# Content Schema

作品のデータの形を決める JSON Schema を4つ持つ：作品の pack（`content-pack.schema.json`）、路線（`route.schema.json`）、年代と版（`scenario.schema.json`）、車両の寸法と根拠（`vehicle-geometry.schema.json`）。作品のデータが `$schema` でこれを指す。テストは、車両の寸法のデータが `vehicle-geometry.schema.json` の必須の項目を持つことを確かめる。検証のコードは持たない。
