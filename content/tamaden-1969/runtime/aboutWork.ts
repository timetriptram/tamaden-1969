// 作品の名前と、「この作品について」の文。並び（`lines`）は、読み込みの画面と「出典と謝辞」の窓の両方に出す。
// その正本は docs/sources.md「この作品について」。直すときは、そちらと README も同じときに直す。
// `story`・`independent`・`realCar`・`thanks` は読み込みの画面だけの文で、ここが正本。誰の物かは、窓では長い `independence` を出す。
//
// 題は、発表の表紙と同じ（2026-12-18 作者）。読み込みの画面と README では、屋号 TimeTripTram を頭に置く
// （2026-12-28 作者）。路線の名前だけだと鉄道会社の公式の物に見えるため（principles.md「範囲と完成」）。
// タブの題では後ろに、共有の札では右下に小さく置く（2026-12-23 作者）。

import type { Locale } from "./locale.ts";

/** 屋号。作品をまとめる名前で、1語で書く。 */
export const HOUSE_NAME = "TimeTripTram";
export interface AboutWorkText {
  /**
   * 題と副題。英語は題（What if …）を出さず、副題だけを出す。題は屋号 TimeTripTram と同じ事を言うので
   * 重なる。副題は PLATEAU・渋谷・玉電の名前を出すので残す（2026-12-18 作者）。
   */
  tagline: string | null;
  subtitle: string;
  /**
   * 読み込みの画面で、どんな作品かを言う文。見出しは立てず、1つの段落で、頭を1字あける（2026-12-28 作者）。並びは、なぜ誰が何を
   * 作ったか（「シミュレーターです」まで1文で言う）→ 何から考証したか → 2025年の街でも走れて見比べられる（同日作者）。
   * 玉電を知らない人に分かるよう「1969年廃止の路面電車」と言う（2026-12-30 作者）。車両はデハ200形だけなので、名前で書く（ほかの形式も選べるように読ませない、同日作者）。線路は2つの年で同じ物を使う（2025年版でも
   * 1969年の線形のまま）。区間を「渋谷〜三軒茶屋」と言う：無いと、全線に乗れるとも、2025年版は渋谷だけとも読める（2026-12-30 作者）。2025年に「復活」は、シミュレーターと言ったあとに置く（本当に復活した知らせに読ませない）。
   * 見比べるのは乗る人。電車が時間を越えるようには書かない（2026-12-27 作者「デハ200はタイムマシンではない」）。
   * 「今も走っていたら」「渋谷から消えた」は、すぐ上の題と副題が言うので重ねない。
   * 資料の話はここに書かず、下の `lines` の復元の行へ移した：説明は「何の作品で、何ができるか」だけにして、字を大きくする（2026-12-30 作者）。地形図は年代と標高の
   * 確かめだけなので「地図」とは書かない。「再現」でなく「復元」：資料の無い所を考えて埋めた物なので、同じ物をもう一度見せる
   * ように言わない。「3Dで」は、残っている実車を直したと読まれないため。
   * 英語は直訳にせず、1画面に収まるように短くする（2026-12-28 作者）。
   */
  story: string;
  /**
   * 参考にした実車（`realCar`）と、記録した方々・資料への礼（`thanks`）。読み込みの画面の「この作品について」の最後の2項目に出す（2026-12-30 作者）。
   * 「確かめました」は動作の点検にも博物館のお墨付きにも、「手本」は写し取ったようにも、「資料の持ち主の皆さま」は提供を
   * 受けたようにも読めるので使わない。礼は物でなく人に言う（2026-12-30 作者）。「出典と謝辞」の窓には詳しい礼がある。
   */
  realCar: string;
  thanks: string;
  /** 誰の物か。読み込みの画面では、短い形を「この作品について」の先頭に出す（2026-12-27 作者）。会社の名前は出さず「鉄道会社の」と書く（2026-12-28 作者）。東急グループの名前は、すぐ次の行と窓の長い形が言う。 */
  independent: string;
  independence: string;
  /**
   * 「この作品について」。`independence` に続けて、1行に1つの事：問い合わせ先でない所／名前と権利／復元と出典／作り続けていること。
   * 権利の行は、何の資料かが分かるよう「出典の資料」と言う。「参考にした資料」は、空中写真に「参考に」を使わない決まり（principles.md
   * 「資料の権利」）と合わないので、まとめて言う所では使わない。復元の行は、街と線路・車両で資料を分け、「など」でほかにもあることを示す（2026-12-30 作者）。2025年の街は PLATEAU が土台なので「1969年の」と限る。保存車は `realCar` が1行で言うので、ここには重ねない。「元の資料は載せず」は、窓の前置きと
   * docs/sources.md が言うのでここには書かない。「著作権法を守った形で」も、ここで名乗ると何かあると思わせるので書かない（同日）。
   * 問い合わせの行は、個人の鉄道のサイトや Mini Tokyo 3D が置いている断りと同じ役目
   * （相手の会社と博物館に手間をかけさせない）。
   */
  lines: readonly string[];
  /** 作り続けていること。スマホの1画面に収めるため、「出典と謝辞」の窓だけに出す（2026-12-27）。 */
  ongoing: string;
  /** 作者への連絡先の前に置く言葉。「出典と謝辞」の窓だけに出す（読み込みの画面は、待つあいだに読む行を増やさない）。 */
  contactLead: string;
  formContact: string;
  /** 数えている事の断り（rideRecord.ts と Cloudflare Web Analytics）。数えるのは配る版だけなので、手元の版には出さない（docs/sources.md にも同じ事を書く）。 */
  analytics: string;
  /** 博物館への礼。謝辞に当たるので、上の断りとは分けて持つ。 */
  museumThanks: string;
}

/**
 * 英語は日本語の訳で、正本は日本語。博物館の英語の名前は、東急の公式の英語の表記をまだ確かめていない
 *。日本語の名前を添えて、どの施設かが分かるようにしてある。
 */
export const ABOUT_WORK: Readonly<Record<Locale, AboutWorkText>> = {
  ja: {
    tagline: "あの路面電車が、今もこの街を走っていたら",
    subtitle: "PLATEAUの渋谷と消えた玉電",
    story: "1969年廃止の路面電車、玉電（たまでん）に乗ってみたかった作者が、渋谷〜三軒茶屋の路線と名車デハ\u2060200形を街ごと3Dで復元したシミュレーターです。2025年にも玉電の線路が復活し、令和と昭和の東京を見比べて走れます。",
    realCar: "「電車とバスの博物館」に展示されているデハ204を参考にさせていただきました。",
    thanks: "玉電の歴史を記録した方々と、貴重な資料を公開してくださっている方々に感謝します。",
    independent: "個人の作品です。鉄道会社の公認や監修は受けていません。",
    independence: "個人の作品です。東急グループの公認・監修は受けておらず、関係はありません。",
    lines: [
      "この作品について、東急グループ各社や「電車とバスの博物館」へのお問い合わせはご遠慮ください。",
      "「玉電」「東急」などの名称は史実を示すために使っています。名称および出典の資料の権利は各権利者にあります。",
      "1969年の街と線路は空中写真や空撮など、デハ\u2060200形は当時の資料や図面などから考証し、推定も含めて復元しました。",
    ],
    ongoing: "制作を続けながら公開しています。新しい資料が見つかれば街も電車も直していきます。",
    contactLead: "お気づきの点は作者へお知らせください。",
    formContact: "お問い合わせのフォーム",
    analytics: "このサイトでは、どこから来たか、端末の種類、無事に動いたか、遊んだ時間、着いた停留場、年代を替えたかを数えています。残すのは件数だけで、名前や IP アドレスのように人を見分ける物は残しません。訪れた人の数は Cloudflare Web Analytics でも数えています。",
    museumThanks: "デハ200形は、「電車とバスの博物館」（東急電鉄）の保存車を参考にさせていただきました。",
  },
  en: {
    tagline: null,
    subtitle: "Shibuya’s lost tram, the Tamaden",
    story: "The author wanted to ride the Tamaden, a tram line closed in 1969. This simulator rebuilds its Shibuya–Sangenjaya line and the Deha 200 in 3D, city and all. The track is back in 2025 too, so you can compare then and now.",
    realCar: "With reference to Deha 204, on display at the Train and Bus Museum.",
    thanks: "Thanks to all who recorded and share this history.",
    independent: "An independent project, not endorsed or supervised by any railway company.",
    independence: "This is an independent, one-person project. It is not endorsed or supervised by the Tokyu Group, and has no connection with it.",
    lines: [
      "Please do not contact Tokyu Group companies or the Train and Bus Museum about this work.",
      "Names such as “Tamaden” and “Tokyu” are used only to refer to history. Rights in the names and in the listed sources belong to their owners.",
      "The 1969 city and track are read from aerial photos and film, the Deha 200 from drawings and records, with some estimates.",
    ],
    ongoing: "This work is shared while it is still being made. The city and trams are revised as new sources turn up.",
    contactLead: "Corrections and questions are welcome. Please write to the author.",
    formContact: "Contact form (in Japanese)",
    analytics: "This site counts where visits come from, the type of device, whether the work ran, how long it was played, which stops were reached and whether the year was switched. Only totals are kept, and nothing that identifies a person, such as a name or IP address. Visits are also counted with Cloudflare Web Analytics.",
    museumThanks: "The Deha 200 was modelled with reference to the car preserved at the Train and Bus Museum (電車とバスの博物館, Tokyu Railways).",
  },
};
/** ソースの置き場。読み込みの画面と「出典と謝辞」の窓の「制作」は置き場の頁へ、窓の連絡先は Discussions へつなぐ。 */
export const SOURCE_REPOSITORY = "timetriptram/tamaden-1969";
export const SOURCE_REPOSITORY_URL = `https://github.com/${SOURCE_REPOSITORY}`;
export const DISCUSSIONS_URL = `${SOURCE_REPOSITORY_URL}/discussions`;
/**
 * 作者への連絡先は、GitHub（上の置き場の Discussions）を主、Google フォームを副にする（2026-12-26 作者）。
 * note の問い合わせは、送る人に会員登録かログインが要るので採らなかった。フォームはログインなしで送れる。
 * メールアドレスは、自動で集められて迷惑メールが来るので書かない。README と docs/sources.md も同じ。
 */
export const CONTACT_FORM_URL =
  "https://docs.google.com/forms/d/e/1FAIpQLScgGAqFT18XGnpGYMNiyqMDAgT9DisnopgpDUSmDnobIvUO3Q/viewform";
