// 遊べるサイトの記録を受ける口（Cloudflare Pages Functions、POST /ride）。
//
// 残すのは「日・来た所・端末・ブラウザ・出来事」ごとの件数だけ。IP アドレス、ブラウザの名乗りの文、時刻は書かない。
// 決まった言葉（content/tamaden-1969/runtime/rideRecord.ts）のほかは受けない。
import { readRideMessage } from "../../content/tamaden-1969/runtime/rideRecord.ts";

interface Statement { bind(...values: string[]): Statement }
interface Context {
  request: Request;
  env: { RIDES?: { prepare(sql: string): Statement; batch(statements: Statement[]): Promise<unknown> } };
}

const LONGEST_BODY = 2000;
/** 本番のサイトと手元だけで数える。試しに置いた版（<印>.timetriptram-tamaden.pages.dev）は数えない。 */
const COUNTED_HOSTS = ["timetriptram-tamaden.pages.dev", "localhost", "127.0.0.1"];

/** 日本の日付（2026-12-28）。 */
export const dayInJapan = (now: Date) => new Date(now.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);

export async function onRequestPost({ request, env }: Context): Promise<Response> {
  const { origin, hostname } = new URL(request.url);
  if (request.headers.get("origin") !== origin) return new Response(null, { status: 403 });
  const body = await request.text();
  let message = null;
  try { message = body.length <= LONGEST_BODY ? readRideMessage(JSON.parse(body)) : null; } catch { /* 下で断る */ }
  if (!message) return new Response(null, { status: 400 });
  if (env.RIDES && COUNTED_HOSTS.includes(hostname)) {
    const { from, device, browser, marks } = message;
    const day = dayInJapan(new Date());
    const add = env.RIDES.prepare(
      "INSERT INTO tally (day, source, device, browser, kind, value, n) VALUES (?, ?, ?, ?, ?, ?, 1) "
      + "ON CONFLICT (day, source, device, browser, kind, value) DO UPDATE SET n = n + 1",
    );
    await env.RIDES.batch(marks.map(([kind, value]) => add.bind(day, from, device, browser, kind, value)));
  }
  return new Response(null, { status: 204 });
}
