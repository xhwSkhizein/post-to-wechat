import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { prepareHtmlForWechat } from "./html-meta.ts";

async function makeTempDir(prefix: string): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

test("prepareHtmlForWechat extracts HTML metadata and rewrites local image sources", async () => {
  const root = await makeTempDir("post-to-wechat-html-");
  const markdownPath = path.join(root, "article.md");
  const htmlPath = path.join(root, "article.wechat.html");

  await fs.writeFile(markdownPath, "# ignored\n", "utf8");
  await fs.writeFile(
    htmlPath,
    [
      "<html>",
      "<head>",
      "<title>Article Title</title>",
      '<meta name="author" content="Author Name">',
      '<meta name="description" content="Short summary">',
      "</head>",
      "<body>",
      '<p>Paragraph body</p>',
      '<img src="./images/cover.png" alt="cover">',
      '<img src="https://example.com/remote.png" alt="remote">',
      "</body>",
      "</html>",
    ].join(""),
    "utf8",
  );

  const meta = prepareHtmlForWechat(htmlPath, markdownPath);
  assert.equal(meta.title, "Article Title");
  assert.equal(meta.author, "Author Name");
  assert.equal(meta.summary, "Short summary");
  assert.equal(meta.contentImages.length, 1);
  assert.equal(meta.contentImages[0]?.placeholder, "WECHATIMGPH_1");
  assert.equal(meta.contentImages[0]?.localPath, path.join(root, "images", "cover.png"));

  const rewrittenHtml = await fs.readFile(htmlPath, "utf8");
  assert.match(rewrittenHtml, /src="WECHATIMGPH_1"/);
  assert.match(rewrittenHtml, /data-local-path="[^"]*images\/cover\.png"/);
  assert.match(rewrittenHtml, /src="https:\/\/example\.com\/remote\.png"/);
});

test("prepareHtmlForWechat falls back to markdown frontmatter and first paragraph summary", async () => {
  const root = await makeTempDir("post-to-wechat-frontmatter-");
  const markdownPath = path.join(root, "article.md");
  const htmlPath = path.join(root, "article.wechat.html");

  await fs.writeFile(
    markdownPath,
    [
      "---",
      "title: Frontmatter Title",
      "author: Frontmatter Author",
      "summary: Frontmatter Summary",
      "---",
      "",
      "# Heading",
    ].join("\n"),
    "utf8",
  );

  await fs.writeFile(
    htmlPath,
    "<html><body><p>First paragraph summary fallback.</p></body></html>",
    "utf8",
  );

  const meta = prepareHtmlForWechat(htmlPath, markdownPath);
  assert.equal(meta.title, "Frontmatter Title");
  assert.equal(meta.author, "Frontmatter Author");
  assert.equal(meta.summary, "Frontmatter Summary");
});

test("prepareHtmlForWechat ignores renderer preview file titles and prefers markdown title sources", async () => {
  const root = await makeTempDir("post-to-wechat-renderer-title-");
  const markdownPath = path.join(root, "my-article.md");
  const htmlPath = path.join(root, "my-article.wechat.html");

  await fs.writeFile(
    markdownPath,
    [
      "---",
      "title: Frontmatter Title",
      "---",
      "",
      "# Heading Title",
      "",
      "Body paragraph",
    ].join("\n"),
    "utf8",
  );

  await fs.writeFile(
    htmlPath,
    [
      "<html>",
      "<head>",
      "<title>.my-article.post-to-wechat-render-123-demo.md</title>",
      "</head>",
      "<body>",
      "<h1>Heading Title</h1>",
      "<p>Body paragraph</p>",
      "</body>",
      "</html>",
    ].join(""),
    "utf8",
  );

  const meta = prepareHtmlForWechat(htmlPath, markdownPath);
  assert.equal(meta.title, "Frontmatter Title");
});

test("prepareHtmlForWechat falls back to the first heading before file-name preview titles", async () => {
  const root = await makeTempDir("post-to-wechat-heading-title-");
  const markdownPath = path.join(root, "sample-article.md");
  const htmlPath = path.join(root, "sample-article.wechat.html");

  await fs.writeFile(markdownPath, "# Heading Title\n", "utf8");
  await fs.writeFile(
    htmlPath,
    [
      "<html>",
      "<head>",
      "<title>sample-article.md</title>",
      "</head>",
      "<body>",
      "<h1>Heading Title</h1>",
      "</body>",
      "</html>",
    ].join(""),
    "utf8",
  );

  const meta = prepareHtmlForWechat(htmlPath, markdownPath);
  assert.equal(meta.title, "Heading Title");
});

test("prepareHtmlForWechat derives title from file name when both HTML and frontmatter are missing", async () => {
  const root = await makeTempDir("post-to-wechat-fallback-");
  const markdownPath = path.join(root, "untitled-article.md");
  const htmlPath = path.join(root, "untitled-article.wechat.html");

  await fs.writeFile(markdownPath, "No frontmatter\n", "utf8");
  await fs.writeFile(htmlPath, "<html><body><p>Short body summary.</p></body></html>", "utf8");

  const meta = prepareHtmlForWechat(htmlPath, markdownPath);
  assert.equal(meta.title, "untitled-article");
  assert.equal(meta.author, "");
  assert.equal(meta.summary, "Short body summary.");
});

test("prepareHtmlForWechat removes non-mp.weixin.qq.com links before publishing", async () => {
  const root = await makeTempDir("post-to-wechat-links-");
  const markdownPath = path.join(root, "article.md");
  const htmlPath = path.join(root, "article.wechat.html");

  await fs.writeFile(markdownPath, "# Links\n", "utf8");
  await fs.writeFile(
    htmlPath,
    [
      "<html>",
      "<body>",
      '<p><a href="https://example.com/post">External Link</a></p>',
      '<p><a href="https://mp.weixin.qq.com/s/example">WeChat Link</a></p>',
      '<p><a href="#footnote-1">Footnote Link</a></p>',
      "</body>",
      "</html>",
    ].join(""),
    "utf8",
  );

  prepareHtmlForWechat(htmlPath, markdownPath);
  const rewrittenHtml = await fs.readFile(htmlPath, "utf8");

  assert.doesNotMatch(rewrittenHtml, /href="https:\/\/example\.com\/post"/);
  assert.match(rewrittenHtml, /<a[^>]*>External Link<\/a>/);
  assert.match(rewrittenHtml, /href="https:\/\/mp\.weixin\.qq\.com\/s\/example"/);
  assert.match(rewrittenHtml, /href="#footnote-1"/);
});
