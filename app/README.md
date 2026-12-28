# Web Application Shell

このディレクトリはcontent pack選択、routing、共通layout、global style、hosting adapterだけを担当する。玉電固有の車両・路線・景観・文字列は置かない。

現在は移行措置として `tamaden-1969/runtime/TrainSimulator.tsx` を直接importしている。将来はcontent registryと共通packageを通して起動する。
