// 作品の名前と、「この作品について」の文。並び（`lines`）は「出典と謝辞」の窓に出し、読み込みの画面からは GitHub の同じ文へつなぐ（2026-12-31 作者）。
// その正本は docs/sources.md「この作品について」。直すときは、そちらと README も同じときに直す。
// `story`・`independent`・`thanks` は読み込みの画面だけの文で、ここが正本。誰の物かは、窓では長い `independence` を出す。
//
// 題は、発表の表紙と同じ（2026-12-18 作者）。読み込みの画面と README では、屋号 TimeTripTram を頭に置く
// （2026-12-28 作者）。路線の名前だけだと鉄道会社の公式の物に見えるため（principles.md「範囲と完成」）。
// タブの題では後ろに、共有の札では右下に小さく置く（2026-12-23 作者）。

import type { Locale } from "./locale.ts";

/** 屋号。作品をまとめる名前で、1語で書く。 */
export const HOUSE_NAME = "TimeTripTram";
export interface AboutWorkText {
  /**
   * 題と副題。読み込みの画面では、題を2行にしていちばん大きく出す（2026-12-31 作者）。英語は題（What if …）を出さず、副題を題の大きさで出す。題は屋号 TimeTripTram と同じ事を言うので
   * 重なる。副題は PLATEAU・渋谷・玉電の名前を出すので残す（2026-12-18 作者）。
   */
  tagline: string | null;
  subtitle: string;
  /**
   * 読み込みの画面で、どんな作品かを言う文。見出しは立てず、1文で言う（2026-12-31 作者「ちょっと多すぎる」）。
   * 廃止は区間に掛ける：「廃止された路面電車、玉電」だと、世田谷線として残った三軒茶屋〜下高井戸まで無くなったと読める。
   * 「玉電（渋谷〜三軒茶屋）」と括弧で添えると、玉電の全線がこの区間だったと読める。
   * 「再現」でなく「復元」：資料の無い所を考えて埋めた物なので、同じ物をもう一度見せるようには言わない。
   * 見比べるのは乗る人。電車が時間を越えるようには書かない（2026-12-27 作者「デハ200はタイムマシンではない」）。
   * 英語は直訳にせず、1画面に収まるように短くする（2026-12-28 作者）。
   */
  story: string;
  /** 始めの大きな題の下に出す、何の作品か（2026-12-31 作者）。行ごとに持つ。詳しくは `story`。 */
  what: readonly string[];
  /**
   * 礼。読み込みの画面のいちばん下に出す（2026-12-31 作者）。博物館に許可や協力をもらったと読めないよう、個人の作品の断りより後に置く。
   * 「資料の持ち主の皆さま」は提供を受けたように読めるので使わない（2026-12-30 作者）。詳しい礼は sources.md「謝辞」と窓にある。
   */
  thanks: string;
  /** 誰の物か。読み込みの画面では、短い形を説明のすぐ下に太字の1行で出す（2026-12-31 作者）。会社の名前は出さず「鉄道会社の」と書く（2026-12-28 作者）。東急グループの名前は、窓の長い形が言う。 */
  independent: string;
  independence: string;
  /**
   * 「この作品について」。`independence` に続けて、1行に1つの事：問い合わせ先でない所／名前と権利／復元と出典／作り続けていること。
   * 権利の行は、何の資料かが分かるよう「出典の資料」と言う。「参考にした資料」は、空中写真に「参考に」を使わない決まり（principles.md
   * 「資料の権利」）と合わないので、まとめて言う所では使わない。復元の行は、街と線路・車両で資料を分け、「など」でほかにもあることを示す（2026-12-30 作者）。2025年の街は PLATEAU が土台なので「1969年の」と限る。保存車への礼は窓の謝辞が言うので、ここには重ねない。「元の資料は載せず」は、窓の前置きと
   * docs/sources.md が言うのでここには書かない。「著作権法を守った形で」も、ここで名乗ると何かあると思わせるので書かない（同日）。
   * 問い合わせの行は、個人の鉄道のサイトや Mini Tokyo 3D が置いている断りと同じ役目
   * （相手の会社と博物館に手間をかけさせない）。
   */
  lines: readonly string[];
  /** 作り続けていること。 */
  ongoing: string;
  /** 作者への連絡先の前に置く言葉。「出典と謝辞」の窓だけに出す（読み込みの画面は、待つあいだに読む行を増やさない）。 */
  contactLead: string;
  formContact: string;
  /** 数えている事の断り（rideRecord.ts と Cloudflare Web Analytics）。数えるのは配る版だけなので、手元の版には出さない（docs/sources.md にも同じ事を書く）。 */
  analytics: string;
  /** 博物館への礼。謝辞に当たるので、上の断りとは分けて持つ。 */
  museumThanks: string;
  makingNotes: string;
}

/**
 * 英語は日本語の訳で、正本は日本語。博物館の英語の名前は、東急の公式の英語の表記をまだ確かめていない
 *。日本語の名前を添えて、どの施設かが分かるようにしてある。
 */
/** 途中で折り返さない言葉。字と字の間に、折り返しを止める印（U+2060）を挟む。 */
const unbroken = (word: string) => [...word].join("\u2060");

export const ABOUT_WORK: Readonly<Record<Locale, AboutWorkText>> = {
  ja: {
    tagline: "あの路面電車が、今もこの街を走っていたら",
    subtitle: "PLATEAUの渋谷と消えた玉電",
    story: `1969年5月に廃止された玉電（${unbroken("たまでん")}）の${unbroken("渋谷〜三軒茶屋")}を、資料から復元した当時の街と、${unbroken("今の街の両方で")}運転できる${unbroken("シミュレーターです。")}`,
    what: ["1969年に廃止された玉電の渋谷〜三軒茶屋を", "運転できるシミュレーターです。"],
    thanks: `「${unbroken("電車とバスの博物館")}」と、玉電の歴史を記録し、貴重な資料を${unbroken("公開")}してくださっている方々に${unbroken("感謝します。")}`,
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
    analytics: "このサイトでは、どこから来たか、端末の種類と画面の大きさ、無事に動いたか、遊んだ時間、着いた停留場、年代を替えたかを数えています。残すのは件数だけで、名前や IP アドレスのように人を見分ける物は残しません。訪れた人の数は Cloudflare Web Analytics でも数えています。",
    museumThanks: "デハ200形は、「電車とバスの博物館」（東急電鉄）の保存車を参考にさせていただきました。",
    makingNotes: "作成録",
  },
  en: {
    tagline: null,
    subtitle: "Shibuya’s lost tram, the Tamaden",
    story: "Drive the Tamaden tram line from Shibuya to Sangenjaya, a stretch closed in May 1969, through the city of that time, reconstructed from historical sources, and the city of today.",
    what: ["Drive a Tokyo tram line closed in 1969,", "from Shibuya to Sangenjaya."],
    thanks: "With thanks to the Train and Bus Museum, and to all who recorded and share the Tamaden’s history.",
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
    analytics: "This site counts where visits come from, the type of device and its screen size, whether the work ran, how long it was played, which stops were reached and whether the year was switched. Only totals are kept, and nothing that identifies a person, such as a name or IP address. Visits are also counted with Cloudflare Web Analytics.",
    museumThanks: "The Deha 200 was modelled with reference to the car preserved at the Train and Bus Museum (電車とバスの博物館, Tokyu Railways).",
    makingNotes: "Making-of notes (in Japanese)",
  },
};
/** ソースの置き場。読み込みの画面と「出典と謝辞」の窓の「制作」は置き場の頁へ、窓の連絡先は Discussions へつなぐ。 */
export const SOURCE_REPOSITORY = "timetriptram/tamaden-1969";
export const SOURCE_REPOSITORY_URL = `https://github.com/${SOURCE_REPOSITORY}`;
/** 読み込みの画面の「この作品について・資料と権利」の行き先。英語は、断りの節がある英語の README（sources.md は日本語だけ）。 */
export const ABOUT_WORK_URL: Readonly<Record<Locale, string>> = {
  ja: `${SOURCE_REPOSITORY_URL}/blob/main/content/tamaden-1969/docs/sources.md#この作品について`,
  en: `${SOURCE_REPOSITORY_URL}/blob/main/README.en.md#an-independent-work`,
};
/** どう作ったかの記録のサイト。「出典と謝辞」の窓の制作の下からつなぐ。 */
export const MAKING_NOTES_URL = "https://timetriptram.github.io/tamaden-1969/";
export const DISCUSSIONS_URL = `${SOURCE_REPOSITORY_URL}/discussions`;
/**
 * 作者への連絡先は、GitHub（上の置き場の Discussions）を主、Google フォームを副にする（2026-12-26 作者）。
 * note の問い合わせは、送る人に会員登録かログインが要るので採らなかった。フォームはログインなしで送れる。
 * メールアドレスは、自動で集められて迷惑メールが来るので書かない。README と docs/sources.md も同じ。
 */
export const CONTACT_FORM_URL =
  "https://docs.google.com/forms/d/e/1FAIpQLScgGAqFT18XGnpGYMNiyqMDAgT9DisnopgpDUSmDnobIvUO3Q/viewform";
