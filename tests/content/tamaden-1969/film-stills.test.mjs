import assert from "node:assert/strict";
import test from "node:test";
import { stillTurn } from "../../../content/tamaden-1969/runtime/filmProps.ts";
import { filmStills } from "../../../content/tamaden-1969/runtime/openingFilm.ts";

const COUNT = filmStills().length;
const turns = Array.from({ length: COUNT }, (_, index) => stillTurn(index, COUNT));
const valueAt = (frames, key, share) => {
  let i = 0;
  while (i < frames.length - 2 && share >= frames[i + 1].offset) i += 1;
  const [a, b] = [frames[i], frames[i + 1]];
  const t = b.offset === a.offset ? 1 : Math.min(1, Math.max(0, (share - a.offset) / (b.offset - a.offset)));
  return a[key] + (b[key] - a[key]) * t;
};

test("待つあいだの絵は、くり返しの切れ目でも急に出たり消えたりせず、2巡目からも同じ絵が順に出る", () => {
  const { cycleMs } = turns[0];
  /** 上から重ねた、それぞれの絵の見える割合。 */
  const shares = (ms) => {
    let left = 1;
    const seen = [];
    for (let index = COUNT - 1; index >= 0; index -= 1) {
      const { fade, fadeMs } = turns[index];
      const opacity = valueAt(fade, "opacity", index === 0 ? Math.min(1, ms / fadeMs) : (ms % fadeMs) / fadeMs);
      seen[index] = left * opacity;
      left *= 1 - opacity;
    }
    return seen;
  };
  const shown = [];
  let previous = shares(0);
  for (let ms = 10; ms <= cycleMs * 2; ms += 10) {
    const now = shares(ms);
    now.forEach((share, index) => assert.ok(Math.abs(share - previous[index]) < 0.05, `${ms} ms、${index + 1}枚目が ${previous[index]} → ${share}`));
    if (ms > 1000) assert.ok(now.reduce((sum, share) => sum + share, 0) > 0.999, `${ms} ms で絵が抜ける`);
    const top = now.indexOf(Math.max(...now));
    if (now[top] > 0.99 && shown.at(-1) !== top) shown.push(top);
    previous = now;
  }
  const order = turns.map((_, index) => index);
  assert.deepEqual(shown.slice(0, COUNT * 2), [...order, ...order]);
});

test("流しても振っても、絵の端は画面の中に入らない", () => {
  const read = (transform, name) => Number(new RegExp(`${name}\\((-?[\\d.]+)`).exec(transform)[1]);
  for (const [width, height] of [[390, 844], [844, 390], [768, 1024], [1440, 900]]) {
    for (const { move } of turns) for (const { transform } of move) {
      const scale = read(transform, "scale");
      const [x, y] = /translate\((-?[\d.]+)%, (-?[\d.]+)%\)/.exec(transform).slice(1).map((value) => Number(value) / 100);
      const angle = (read(transform, "rotateY") * Math.PI) / 180;
      const distance = (read(transform, "perspective") / 100) * Math.max(width, height);
      for (const sx of [-0.5, 0.5]) for (const sy of [-0.5, 0.5]) {
        const [px, py] = [(sx + x) * scale * width, (sy + y) * scale * height];
        const near = distance / (distance + px * Math.sin(angle));
        assert.ok(Math.abs(px * Math.cos(angle) * near) > width / 2, `${width}×${height} の横の端が見える`);
        assert.ok(Math.abs(py * near) > height / 2, `${width}×${height} の縦の端が見える`);
      }
    }
  }
});
