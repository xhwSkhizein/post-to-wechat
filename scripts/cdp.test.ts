import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

import { resolveChromeProfileDir } from "./cdp.ts";

test("resolveChromeProfileDir prefers WECHAT_BROWSER_PROFILE_DIR", () => {
  const result = resolveChromeProfileDir({
    env: { WECHAT_BROWSER_PROFILE_DIR: "/tmp/custom-wechat-profile" },
    homeDir: "/Users/tester",
    platform: "darwin",
  });

  assert.equal(result, "/tmp/custom-wechat-profile");
});

test("resolveChromeProfileDir falls back to the personal default path on macOS", () => {
  const result = resolveChromeProfileDir({
    env: {},
    homeDir: "/Users/tester",
    platform: "darwin",
  });

  assert.equal(
    result,
    path.join("/Users/tester", "Library", "Application Support", "post-to-wechat", "chrome-profile"),
  );
});
