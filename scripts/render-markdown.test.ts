import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { defaultOutputPath, defaultRendererPath, renderMarkdownToHtml } from "./render-markdown.ts";

async function makeTempDir(prefix: string): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

test("renderMarkdownToHtml runs the provided renderer and returns the output path", async () => {
  const root = await makeTempDir("post-to-wechat-render-");
  const markdownPath = path.join(root, "article.md");
  const rendererPath = path.join(root, "renderer.mjs");
  const outputPath = path.join(root, "article.html");

  await fs.writeFile(markdownPath, "# Title\n\nHello\n", "utf8");
  await fs.writeFile(
    rendererPath,
    [
      "import fs from 'node:fs';",
      "const args = process.argv.slice(2);",
      "const inputPath = args[0];",
      "const outputPath = args[args.indexOf('--output') + 1];",
      "const markdown = fs.readFileSync(inputPath, 'utf8');",
      "const title = markdown.match(/^#\\s*(.+)$/m)?.[1] ?? 'Untitled';",
      "fs.writeFileSync(outputPath, `<title>${title}</title><p>OK</p>`, 'utf8');",
    ].join("\n"),
    "utf8",
  );

  const result = renderMarkdownToHtml(markdownPath, { rendererPath, outputPath });
  assert.equal(result, outputPath);
  const html = await fs.readFile(outputPath, "utf8");
  assert.match(html, /<title>Title<\/title>/);
});

test("renderMarkdownToHtml throws when the renderer exits non-zero", async () => {
  const root = await makeTempDir("post-to-wechat-render-fail-");
  const markdownPath = path.join(root, "article.md");
  const rendererPath = path.join(root, "renderer.mjs");

  await fs.writeFile(markdownPath, "# Title\n", "utf8");
  await fs.writeFile(
    rendererPath,
    "process.stderr.write('renderer failed\\n'); process.exit(2);",
    "utf8",
  );

  assert.throws(
    () => renderMarkdownToHtml(markdownPath, { rendererPath }),
    /renderer failed/,
  );
});

test("renderMarkdownToHtml throws when the renderer does not create the expected file", async () => {
  const root = await makeTempDir("post-to-wechat-render-missing-");
  const markdownPath = path.join(root, "article.md");
  const rendererPath = path.join(root, "renderer.mjs");
  const outputPath = path.join(root, "article.html");

  await fs.writeFile(markdownPath, "# Title\n", "utf8");
  await fs.writeFile(rendererPath, "process.exit(0);", "utf8");

  assert.throws(
    () => renderMarkdownToHtml(markdownPath, { rendererPath, outputPath }),
    /did not create output file/,
  );
});

test("renderMarkdownToHtml strips markdown frontmatter before invoking the renderer", async () => {
  const root = await makeTempDir("post-to-wechat-render-frontmatter-");
  const markdownPath = path.join(root, "article.md");
  const rendererPath = path.join(root, "renderer.mjs");
  const outputPath = path.join(root, "article.html");

  await fs.writeFile(
    markdownPath,
    [
      "---",
      "title: Frontmatter Title",
      "author: Frontmatter Author",
      "---",
      "",
      "# Body Title",
      "",
      "正文内容",
    ].join("\n"),
    "utf8",
  );
  await fs.writeFile(
    rendererPath,
    [
      "import fs from 'node:fs';",
      "const args = process.argv.slice(2);",
      "const inputPath = args[0];",
      "const outputPath = args[args.indexOf('--output') + 1];",
      "const markdown = fs.readFileSync(inputPath, 'utf8');",
      "fs.writeFileSync(outputPath, markdown, 'utf8');",
    ].join("\n"),
    "utf8",
  );

  renderMarkdownToHtml(markdownPath, { rendererPath, outputPath });
  const rendered = await fs.readFile(outputPath, "utf8");

  assert.doesNotMatch(rendered, /title:\s*Frontmatter Title/);
  assert.match(rendered, /^# Body Title/m);
});

test("defaultRendererPath points at the bundled md-render package entry", () => {
  assert.match(
    defaultRendererPath(),
    /md-render\/md-render\.single\.cjs$/,
  );
});

test("defaultOutputPath rewrites the markdown extension to .wechat.html", () => {
  assert.equal(
    defaultOutputPath("/tmp/example/article.md"),
    "/tmp/example/article.wechat.html",
  );
});
