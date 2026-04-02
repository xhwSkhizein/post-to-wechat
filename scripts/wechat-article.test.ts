import assert from "node:assert/strict";
import test from "node:test";

import {
  buildClipboardHtmlDocument,
  buildCopySelectionExpression,
  mergeArticleMeta,
  parseCliArgs,
  resolvePasteTargetApp,
  shouldTranscodeImageForWechat,
  summarizePlaceholderCoverage,
} from "./wechat-article.ts";

test("parseCliArgs accepts the markdown-only workflow", () => {
  const result = parseCliArgs([
    "--markdown", "article.md",
    "--title", "Override",
    "--author", "Author",
    "--summary", "Summary",
    "--profile", "/tmp/profile",
    "--cdp-port", "9222",
  ]);

  assert.deepEqual(result, {
    markdownPath: "article.md",
    title: "Override",
    author: "Author",
    summary: "Summary",
    profileDir: "/tmp/profile",
    cdpPort: 9222,
  });
});

test("parseCliArgs rejects removed legacy options", () => {
  assert.throws(() => parseCliArgs(["--html", "article.html"]), /Unsupported option: --html/);
  assert.throws(() => parseCliArgs(["--content", "body"]), /Unsupported option: --content/);
  assert.throws(() => parseCliArgs(["--image", "cover.png"]), /Unsupported option: --image/);
  assert.throws(() => parseCliArgs(["--theme", "grace"]), /Unsupported option: --theme/);
  assert.throws(() => parseCliArgs(["--account", "main"]), /Unsupported option: --account/);
});

test("mergeArticleMeta prefers CLI overrides over extracted metadata", () => {
  const result = mergeArticleMeta(
    {
      title: "HTML Title",
      author: "HTML Author",
      summary: "HTML Summary",
      contentImages: [],
    },
    {
      title: "CLI Title",
      author: undefined,
      summary: "CLI Summary",
    },
  );

  assert.equal(result.title, "CLI Title");
  assert.equal(result.author, "HTML Author");
  assert.equal(result.summary, "CLI Summary");
});

test("buildCopySelectionExpression prefers article-root before legacy output container", () => {
  const expression = buildCopySelectionExpression();

  const articleRootIndex = expression.indexOf("#article-root");
  const outputIndex = expression.indexOf("#output");

  assert.notEqual(articleRootIndex, -1);
  assert.notEqual(outputIndex, -1);
  assert.ok(articleRootIndex < outputIndex);
});

test("buildClipboardHtmlDocument extracts article-root and rewrites local images to placeholder text", () => {
  const html = [
    "<html>",
    "<body>",
    '<div class="toolbar">ignore me</div>',
    '<article id="article-root"><p>Before</p><img src="WECHATIMGPH_1" data-local-path="/tmp/cover.png"><p>After</p></article>',
    "</body>",
    "</html>",
  ].join("");

  const clipboardHtml = buildClipboardHtmlDocument(html, [
    {
      placeholder: "WECHATIMGPH_1",
      localPath: "/tmp/cover.png",
      originalPath: "./cover.png",
    },
  ]);

  assert.match(clipboardHtml, /<article[^>]*id="article-root"/);
  assert.doesNotMatch(clipboardHtml, /ignore me/);
  assert.match(clipboardHtml, />WECHATIMGPH_1</);
  assert.doesNotMatch(clipboardHtml, /<img[^>]*WECHATIMGPH_1/i);
});

test("buildClipboardHtmlDocument falls back to legacy output container", () => {
  const html = [
    "<html>",
    "<body>",
    '<div id="output"><p>Legacy output</p></div>',
    "</body>",
    "</html>",
  ].join("");

  const clipboardHtml = buildClipboardHtmlDocument(html, []);

  assert.match(clipboardHtml, /Legacy output/);
  assert.match(clipboardHtml, /<div[^>]*id="output"/);
});

test("resolvePasteTargetApp respects explicit app override", () => {
  const target = resolvePasteTargetApp({
    platform: "darwin",
    env: { WECHAT_BROWSER_APP_NAME: "Google Chrome Beta" },
  });

  assert.equal(target, "Google Chrome Beta");
});

test("resolvePasteTargetApp infers the macOS browser app from the executable path", () => {
  assert.equal(
    resolvePasteTargetApp({
      platform: "darwin",
      chromeExecutable: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    }),
    "Google Chrome",
  );

  assert.equal(
    resolvePasteTargetApp({
      platform: "darwin",
      chromeExecutable: "/Applications/Chromium.app/Contents/MacOS/Chromium",
    }),
    "Chromium",
  );

  assert.equal(
    resolvePasteTargetApp({
      platform: "darwin",
      chromeExecutable: "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    }),
    "Microsoft Edge",
  );
});

test("summarizePlaceholderCoverage reports missing placeholders without prefix collisions", () => {
  const summary = summarizePlaceholderCoverage(
    [
      "Intro",
      "WECHATIMGPH_2",
      "middle",
      "WECHATIMGPH_10",
      "tail",
    ].join(" "),
    [
      "WECHATIMGPH_1",
      "WECHATIMGPH_2",
      "WECHATIMGPH_10",
    ],
  );

  assert.equal(summary.expectedCount, 3);
  assert.equal(summary.presentCount, 2);
  assert.deepEqual(summary.missing, ["WECHATIMGPH_1"]);
});

test("shouldTranscodeImageForWechat flags webp images for clipboard upload", () => {
  assert.equal(shouldTranscodeImageForWechat("/tmp/fresh.webp"), true);
  assert.equal(shouldTranscodeImageForWechat("/tmp/fresh.WEBP"), true);
  assert.equal(shouldTranscodeImageForWechat("/tmp/cover.png"), false);
  assert.equal(shouldTranscodeImageForWechat("/tmp/photo.jpg"), false);
});
