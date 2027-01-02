import assert from "node:assert/strict";
import test from "node:test";
import { openAgain } from "../../../content/tamaden-1969/runtime/pageRestart.ts";

test("開き直すと、年代などの指定は残し、# は落とす（付いたままだと頁の中の移動になり、開き直さない）", () => {
  const opened = [];
  openAgain({ pathname: "/", search: "?scenario=tamaden-1969", hash: "#x", replace: (url) => opened.push(url) });
  assert.deepEqual(opened, ["/?scenario=tamaden-1969"]);
});
