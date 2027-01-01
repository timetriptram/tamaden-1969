// 「出典と謝辞」の窓の、寸法や形を判読した資料と、作者の資料。正本は docs/sources.md で、
// そちらを先に直してここを合わせる。見出しの分け方と並びも sources.md と同じ（作品のどこに使ったかで分ける）。
// 持ち主の単位で、入口の頁へのリンクを1本だけ張る。
// 写真・映像・図そのものは入れていない。1点ずつの頁へはリンクしない（1本の映像や記事を参考にした物は、その頁が入口）。
type SourceEntry = { use: string; source: string; href?: string };

export const REFERENCE_GROUPS: ReadonlyArray<{ title: { ja: string; en: string }; entries: ReadonlyArray<SourceEntry> }> = [
  {
    title: { ja: "作品のあちこちで使った資料", en: "Used in many parts of the work" },
    entries: [
      { use: "1969年版：渋谷の玉電ビルとハチ公前の広場、沿道の建物・道・停留場・道を走る車", source: "東急フォトミュージアム（東急株式会社）", href: "https://tokyu.shibuyaphotomuseum.jp/" },
      { use: "1969年版：車両の外形と字、架線、停留場", source: "「さっしいのホームページ・ぽこぺん」（Sassy）", href: "https://sassy.la.coocan.jp/" },
      { use: "1969年版：停留場、上通の先の線路と沿道の建物、車道の色、渋谷の玉電ビル、銀座線の車庫、デハ200形の額の灯", source: "井口悦男・三瓶嶺良『鉄道今昔 よみがえる玉電　車両・停留場・街角の記憶』（学研パブリッシング、2011年10月25日）" },
      { use: "1969年版：渋谷の駅のホーム・上屋・架線の柱、銀座線の車庫の線、大橋の車庫、目黒川の橋、玉川通りの車道と歩道の幅", source: "『新玉川線建設史』（東京急行電鉄株式会社、1980年8月）", href: "https://www.tokyu.co.jp/history/" },
      { use: "1969年版：銀座線の車両、看板建築と木造の店の正面、枕木の色、2025年版：高架、駅の入口、道の色、大橋ジャンクションの壁", source: "Wikimedia Commons の写真（撮影者と条件は各ファイルの頁）", href: "https://commons.wikimedia.org/" },
      { use: "1969年版：道を走る車の大きさ、銀座線の車両、渋谷の建物、看板建築、玉電池尻・三宿・三軒茶屋の停留場と分岐、井の頭線の駅、2025年版：渋谷マークシティ", source: "ウィキペディア日本語版の各車種・「営団2000形電車」「営団1500形電車」「営団1700形電車」「東急百貨店東横店」「東急文化会館」「看板建築」「三軒茶屋駅」「池尻大橋駅」「三宿」「東急玉川線」「渋谷駅」「渋谷マークシティ」などと、英語版「Volkswagen Type 2 (T2)」", href: "https://ja.wikipedia.org/" },
    ],
  },
  {
    title: { ja: "渋谷の駅と建物（1969年版）", en: "Shibuya: stations and buildings (1969)" },
    entries: [
      { use: "渋谷の駅まわりの建物、上通の線路と沿道の北西側の一部（映像は入れていない）", source: "「東京ヘリ撮50年　玉電が渋谷の路面を駆けたころ」（ANNnewsCH、2021年11月19日）", href: "https://www.youtube.com/watch?v=xiJIt_cM9lw" },
      { use: "ハチ公前の広場の噴水の池と、像の台のまわり", source: "「都議選PR看板の取付け（ハチ公広場）」（SHIBUYA CITY RECORD、渋谷区、P028K108、1969年6月21日）", href: "https://shibuya-city-record.tokyo/" },
      { use: "ハチ公像", source: "オーストラリア戦争記念館の写真 MELJ1239（1956年。Wikimedia Commons）", href: "https://commons.wikimedia.org/wiki/File:1RAR_soldiers_on_leave_in_Tokyo_with_Hachiko_statue.jpg" },
      { use: "ハチ公前の広場の噴水の池と、像の台のまわり", source: "「１９６６年（昭和４１年）　渋谷駅西口・ハチ公前広場　公衆電話と噴水」（朝日新聞社、アマナイメージズ 23027009895、1966年11月12日）", href: "https://amanaimages.com/info/infoRM.aspx?SearchKey=23027009895" },
      { use: "ハチ公前の広場の小屋", source: "師岡宏次 撮影「渋谷駅西口」（昭和47（1972）年。ブログ「読んで♪観て♪歩く」、2026年2月8日の記事に載った、本の頁の写し）", href: "https://ameblo.jp/kak-dela/entry-12955998665.html" },
      { use: "ハチ公前の広場の噴水の池の柵", source: "『東京・昔といま』（KKベストセラーズ、昭和46年初版）の写真（ブログ「bluegreenbooksのビンテージブックレビュー」、2016年11月30日の記事に載った写し）", href: "https://ameblo.jp/bluegreenbooks/entry-12224290608.html" },
      { use: "ハチ公前の広場の噴水の池と小屋", source: "「ハチ公前広場｜映像の中の渋谷」（東京ポチ袋）に載った、1966〜1967年の映画とドラマの場面", href: "https://tokyofukubukuro.com/pochi-2/?p=26985" },
      { use: "ハチ公前の広場のハチ公像の向きと、噴水のできた時期", source: "「今昔写真から振り返る『あの日の渋谷』vol.3　テーマ：『1964年の渋谷駅ハチ公前広場』」（渋谷文化プロジェクト、2018年2月14日）", href: "https://www.shibuyabunka.com/blog.php?id=939" },
      { use: "ハチ公前の広場のハチ公像の向き", source: "写真特集「時代を見つめた忠犬ハチ公」の「改札口を向いたハチ公像」の説明（時事通信社、時事ドットコム）", href: "https://www.jiji.com/jc/d4?p=ckh888-jpp087037769&d=d4_animal" },
      { use: "渋谷の井の頭線と専用軌道のまわり", source: "「廃線から半世紀、今なお愛される「玉電」玉川本線と砧線跡をたどる」（マイナビニュース、2018年7月8日）", href: "https://news.mynavi.jp/article/20180708-tamaden/" },
      { use: "渋谷の井の頭線と専用軌道のまわり", source: "楽天ブログ「気になる広場」の「旧渋谷界隈の様子」（2013年2月27日）", href: "https://plaza.rakuten.co.jp/isehara/" },
      { use: "玉電の渋谷駅", source: "工藤直通「廃止から57年、玉川と渋谷を結んでいた玉電・玉川線　在りし日の貴重画像に驚く渋谷や三軒茶屋の今昔」（おとなの週末Web、2026年2月14日）", href: "https://otonano-shumatsu.com/articles/534146/" },
      { use: "渋谷の駅と道路", source: "『東急100年史』（東急株式会社）", href: "https://www.tokyu.co.jp/history/" },
      { use: "東横百貨店の東館", source: "「第56回　東横百貨店―ターミナルビルのさきがけ」『鹿島の軌跡』（鹿島建設株式会社）", href: "https://www.kajima.co.jp/gallery/kiseki/kiseki56/index-j.html" },
      { use: "玉電の渋谷駅", source: "「玉電ビル」（Oka Laboratory 備忘録、2017年1月）", href: "http://okalab.cocolog-nifty.com/blog/" },
      { use: "玉電ビル（東急会館）と東急文化会館", source: "シブヤ経済新聞「渋谷の「骨格」が消える　ターミナルデパート「東急東横店」ヒストリー」（2020年3月27日）、「渋谷のシンボルが47年の歴史に幕　サヨナラ「渋谷東急文化会館」」（2003年6月6日）", href: "https://www.shibukei.com/" },
      { use: "玉電ビル（東急会館）", source: "旅の写真のサイト rondougherty.com の、1971年1月21日の頁", href: "https://rondougherty.com/photoalbum/1971/19710117JapanIndex/19710121/19710121.htm" },
      { use: "玉電ビル（東急会館）", source: "「56年前まで東京・渋谷にあった「駅ビル2階に乗り入れる路面電車」広島で復活」（鉄道プレスネット、2025年8月2日）", href: "https://news.railway-pressnet.com/archives/78982" },
      { use: "玉電ビル（東急会館）", source: "「廃止される渋谷駅「玉川改札」の由来は、かつて在った路面電車」（鉄道コム、2020年9月25日）", href: "https://www.tetsudo.com/report/277/" },
    ],
  },
  {
    title: { ja: "沿線の道・停留場・建物（1969年版）", en: "Along the line: streets, stops and buildings (1969)" },
    entries: [
      { use: "上通の先の線路、上通の先と道玄坂上の敷石、三宿・玉電池尻の停留場、車道の色", source: "「【昭和原風景】Landscape on Showa era in Japan　路面電車,ちんちん電車,たまでん,玉電,玉川電気鉄道,懐かしの昭和,日本の原風景」（懐かしの昭和原風景、2020年5月27日）", href: "https://www.youtube.com/watch?v=V7GWmHzqnMo" },
      { use: "道玄坂上の建物", source: "「玉電 世田谷線 砧線 大橋車庫 昭和44年」（オヤジの8mmフィルム、2021年10月17日）", href: "https://www.youtube.com/watch?v=o227aCP1UUk" },
      { use: "上通の停留場", source: "泉麻人「中１の春に消えた玉電のこと（前編）」（東京新聞デジタル、2021年8月11日）", href: "https://www.tokyo-np.co.jp/article/122382" },
      { use: "道の年代の確かめ", source: "時系列地形図閲覧サイト「今昔マップ on the web」（©谷 謙二）", href: "https://ktgis.net/kjmapw/" },
      { use: "道路の線と標示、軌道の敷石の幅、2025年版：首都高の橋脚の梁", source: "「道路標識、区画線及び道路標示に関する命令」（昭和35年総理府・建設省令第3号）、「軌道建設規程」（大正12年内務省・鉄道省令）、「道路構造令」。e-Gov 法令検索", href: "https://laws.e-gov.go.jp/" },
      { use: "玉川通りの幅", source: "「三軒茶屋・二子玉川」『このまちアーカイブス』（三井住友トラスト不動産）", href: "https://smtrc.jp/town-archives/city/sangenjaya/index.html" },
      { use: "看板建築", source: "藤森照信『看板建築』（三省堂、1988年）" },
      { use: "停留場", source: "「Chokopy's Train-Page」", href: "https://www.train.chokopy.net/" },
      { use: "玉電池尻・三宿の停留場", source: "「鉄道歴史地図」", href: "https://rail-history.org/" },
      { use: "三宿の停留場", source: "レール・ブルー（rail.blue）", href: "https://rail.blue/" },
    ],
  },
  {
    title: { ja: "デハ200形の形とつくり", en: "Deha 200: shape and construction" },
    entries: [
      { use: "デハ200形の寸法", source: "岡田哲也「東急玉川線を走る“200”型軽量連節車」『工芸ニュース』23巻9号（工業技術院産業工芸試験所 編、丸善、1955年9月）。国立国会図書館デジタルコレクション", href: "https://dl.ndl.go.jp/" },
      { use: "デハ200形の構造（台車・ステップ・連接部・屋根）と機器", source: "守谷之男「玉電200形 その技術」『鉄道ピクトリアル』2004年7月臨時増刊号（通巻749号）特集：東京急行電鉄（鉄道図書刊行会）", href: "http://www.tetsupic.com/" },
      { use: "デハ200形の扉・窓・灯具・曲面R", source: "「東京急行電鉄 デハ200形 形式図」（鉄道CAD製作所）", href: "https://tecs.g2.xrea.com/" },
      { use: "デハ200形の台車", source: "「博物館の台車2／玉電デハ200形」（鉄道ホビダス「台車近影」、2006年3月9日）", href: "https://rail.hobidas.com/" },
      { use: "デハ200形のステップと戸の動く速さ", source: "久保澤稔・金子榮「路面電車用日立DY-24型戸閉装置について」『日立評論』第33巻第10号（株式会社日立製作所、1951年10月）", href: "https://www.hitachihyoron.com/jp/" },
    ],
  },
  {
    title: { ja: "デハ200形の走り・音・運転", en: "Deha 200: performance, sound and operation" },
    entries: [
      { use: "デハ200形の走り（加速・カム軸の制御・ブレーキ）", source: "『三菱電機』（三菱電機株式会社の技報）1954〜1959年の各号。管田恵之助「電車用電空併用ブレーキの発達」Vol.33 No.2（1959年2月）、相田茂夫「南海電鉄（軌道線）納電車制御装置」Vol.32 No.8（1958年8月）ほか", href: "https://www.mitsubishielectric.co.jp/giho/1950s/" },
      { use: "デハ200形の走り（加速・カム軸の制御・ブレーキ）", source: "『日立評論』（株式会社日立製作所）。平田憲一「路面電車の起動加速度及び表定速度上昇に関する一考察」第33巻第7号（1951年8月）ほか", href: "https://www.hitachihyoron.com/jp/" },
      { use: "デハ200形の走り（加速・カム軸の制御・ブレーキ）", source: "Albert S. Richey『Electric Railway Handbook』第1版（McGraw-Hill、1915年）。Internet Archive", href: "https://archive.org/" },
      { use: "デハ200形の走り（加速・カム軸の制御・ブレーキ）", source: "「東急電車の制御装置（抵抗制御、高性能車）」（w0s.jp）", href: "https://w0s.jp/" },
      { use: "デハ200形の走り（加速・カム軸の制御・ブレーキ）", source: "ウィキペディア日本語版「東急デハ200形電車」", href: "https://ja.wikipedia.org/" },
      { use: "デハ200形の走行音（録音は入れていない）", source: "YouTube の走行音の動画。「【さらば5014号】熊本市電5000形(元西鉄福岡市内線1000形) 5014号 走行音映像(ミニ)」（みとら、2025年2月22日）、「【走行音】東急世田谷線に在籍していた80形（カルダン車）…」（列車のうたごえちゃんねる、2020年10月29日）、「【鉄道走行音】阪堺電軌モ501形」（自遊氣ままな鉄道動画、2023年8月24日）、「【抵抗制御】阪堺モ501形走行音」（ecodaichi、2022年10月12日）", href: "https://www.youtube.com/" },
      { use: "デハ200形の扉の音（録音は入れていない）", source: "YouTube の扉の開け閉めの動画。「阪堺電気軌道モ501形501 ドア開閉」（fusocarol、2023年5月13日）、「阪堺電気軌道モ161形166 ドア開閉」（fusocarol、2023年3月4日）、「阪堺電車 モ161形162号車 ドア開閉」（Chupi Channelしまやん、2018年8月2日）、「阪堺モ501形 ドア閉」「阪堺モ161形 ドア閉」（阪急700形、2026年5月17日）", href: "https://www.youtube.com/" },
      { use: "デハ200形の揺れ（線路の凹凸）", source: "Lifeng Xin ほか「Research on characterization methods for track irregularities」Railway Engineering Science（2025年）", href: "https://doi.org/10.1007/s40534-024-00367-z" },
      { use: "デハ200形の走行音（歯車の音の決まり）", source: "『日本音響学会誌』73巻11号（一般社団法人日本音響学会、2017年）。J-STAGE", href: "https://www.jstage.jst.go.jp/" },
      { use: "運転台の並び、電車の運転間隔、三軒茶屋の分岐", source: "「がんばれぼくらの世田谷線〜東急世田谷線ファンサイト〜」", href: "https://setagaya-line.com/" },
    ],
  },
  {
    title: { ja: "銀座線の車両と、道を走る車（1969年版）", en: "Ginza Line trains and road vehicles (1969)" },
    entries: [
      { use: "銀座線の車両", source: "「銀座線旧型車形態一覧」（しゃとるーむ）", href: "https://shtr-m.net/" },
      { use: "銀座線の車両", source: "「1分でわかる地下鉄車両アルバム 銀座線Vol.2」（メトロアーカイブアルバム、メトロ文化財団）", href: "https://metroarchive.jp/" },
      { use: "銀座線の車両", source: "「営団地下鉄２０００形」『日本の旅・鉄道見聞録』（裏辺研究所）", href: "https://www.uraken.net/" },
      { use: "道を走る車の割合", source: "『東京都統計年鑑 昭和44年』表70「自動車保有台数」（東京都）", href: "https://www.toukei.metro.tokyo.lg.jp/" },
      { use: "道を走る車の色", source: "都営バスの塗色の変遷（東京都交通局「都営交通」）", href: "https://www.kotsu.metro.tokyo.jp/project-toei/column/single/170220_085916.html" },
      { use: "道を走る車の色", source: "「数減らす「東京四社カラー」タクシー」（乗りものニュース、2019年11月4日）", href: "https://trafficnews.jp/post/91020" },
      { use: "道を走る車の色", source: "ベストカーWeb「【ヴェルファイアといえば何色?】ボディカラー人気の変遷をたどる」（2019年4月21日。日本流行色協会の集計）、「全国各地で東急カラーのバスが走っているってマジ!?」（2023年10月21日）", href: "https://bestcarweb.jp/" },
    ],
  },
  {
    title: { ja: "2025年版の高架", en: "Viaduct (2025)" },
    entries: [
      { use: "高架の下", source: "Mapillary の写真（撮影者と条件は各画像の頁）", href: "https://www.mapillary.com/" },
    ],
  },
];

/** 作者が撮った写真と3Dスキャン。一部は作品にも使っているので、読むだけの資料とは分ける。 */
export const AUTHOR_SOURCES: ReadonlyArray<SourceEntry> = [
  { use: "車両の形・車内・運転台", source: "電車とバスの博物館（東急電鉄）に保存されたデハ204を、作者が撮った写真と3Dスキャン", href: "https://www.denbus.jp/" },
];
