import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { DOMParser } from "linkedom";

import {
  clickElement,
  evaluate,
  findExistingChromeDebugPort,
  findChromeExecutable,
  getPageSession,
  launchChrome,
  sleep,
  tryConnectExisting,
  waitForNewTab,
  type ChromeSession,
  type CdpConnection,
} from "./cdp.ts";
import { prepareHtmlForWechat, type ArticleMeta, type ContentImageInfo } from "./html-meta.ts";
import { renderMarkdownToHtml } from "./render-markdown.ts";

const WECHAT_URL = "https://mp.weixin.qq.com/";
const UNSUPPORTED_OPTION_NAMES = new Set([
  "html",
  "content",
  "image",
  "submit",
  "cite",
  "no-cite",
  "account",
]);

export interface CliArgs {
  markdownPath: string;
  title?: string;
  author?: string;
  summary?: string;
  profileDir?: string;
  cdpPort?: number;
  cssPath?: string;
}

export function parseCliArgs(args: string[]): CliArgs {
  let markdownPath: string | undefined;
  let title: string | undefined;
  let author: string | undefined;
  let summary: string | undefined;
  let profileDir: string | undefined;
  let cdpPort: number | undefined;

  let cssPath: string | undefined;

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? "";
    if (arg.startsWith("--") && UNSUPPORTED_OPTION_NAMES.has(arg.slice(2))) {
      throw new Error(`Unsupported option: ${arg}`);
    }

    if (arg === "--markdown" && args[index + 1]) {
      markdownPath = args[++index];
      continue;
    }
    if (arg === "--title" && args[index + 1]) {
      title = args[++index];
      continue;
    }
    if (arg === "--author" && args[index + 1]) {
      author = args[++index];
      continue;
    }
    if (arg === "--summary" && args[index + 1]) {
      summary = args[++index];
      continue;
    }
    if (arg === "--profile" && args[index + 1]) {
      profileDir = args[++index];
      continue;
    }
    if (arg === "--cdp-port" && args[index + 1]) {
      cdpPort = Number.parseInt(args[++index] ?? "", 10);
      continue;
    }
    if (arg === "--css" && args[index + 1]) {
      cssPath = args[++index];
      continue;
    }
    if (arg === "--help" || arg === "-h") {
      printUsage(0);
    }
    if (arg.startsWith("-")) {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  if (!markdownPath) {
    throw new Error("Missing required option: --markdown <path>");
  }

  return { markdownPath, title, author, summary, profileDir, cdpPort, cssPath };
}

export function mergeArticleMeta(
  extracted: ArticleMeta,
  overrides: { title?: string; author?: string; summary?: string },
): ArticleMeta {
  return {
    title: overrides.title?.trim() || extracted.title,
    author: overrides.author?.trim() || extracted.author,
    summary: overrides.summary?.trim() || extracted.summary,
    contentImages: extracted.contentImages,
  };
}

export function buildCopySelectionExpression(): string {
  return `
    (function() {
      const output = document.querySelector("#article-root")
        || document.querySelector("#output")
        || document.body;
      const range = document.createRange();
      range.selectNodeContents(output);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      return true;
    })()
  `;
}

export function shouldTranscodeImageForWechat(imagePath: string): boolean {
  return path.extname(imagePath).toLowerCase() === ".webp";
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hasExactPlaceholder(text: string, placeholder: string): boolean {
  return new RegExp(`${escapeRegExp(placeholder)}(?!\\d)`).test(text);
}

export function summarizePlaceholderCoverage(editorText: string, placeholders: string[]): {
  expectedCount: number;
  presentCount: number;
  missing: string[];
} {
  const missing: string[] = [];
  let presentCount = 0;

  for (const placeholder of placeholders) {
    if (hasExactPlaceholder(editorText, placeholder)) {
      presentCount += 1;
    } else {
      missing.push(placeholder);
    }
  }

  return {
    expectedCount: placeholders.length,
    presentCount,
    missing,
  };
}

function resolvePlaceholderForImage(
  image: Element,
  contentImages: ContentImageInfo[],
): string | null {
  const src = image.getAttribute("src")?.trim() ?? "";
  if (src.startsWith("WECHATIMGPH_")) {
    return src;
  }

  const localPath = image.getAttribute("data-local-path")?.trim() ?? "";
  if (!localPath) {
    return null;
  }

  return contentImages.find((candidate) => candidate.localPath === localPath)?.placeholder ?? null;
}

export function buildClipboardHtmlDocument(html: string, contentImages: ContentImageInfo[]): string {
  const document = new DOMParser().parseFromString(html, "text/html");
  const copyRoot = document.querySelector("#article-root")
    ?? document.querySelector("#output")
    ?? document.body;

  const images = Array.from(copyRoot.querySelectorAll("img"));
  for (const image of images) {
    const placeholder = resolvePlaceholderForImage(image, contentImages);
    if (!placeholder) {
      continue;
    }
    image.replaceWith(document.createTextNode(placeholder));
  }

  const headHtml = document.head
    ? Array.from(document.head.children)
      .map((node) => node.outerHTML)
      .join("")
    : '<meta charset="utf-8">';

  return [
    "<!doctype html>",
    "<html>",
    `<head>${headHtml || '<meta charset="utf-8">'}</head>`,
    `<body>${copyRoot.outerHTML}</body>`,
    "</html>",
  ].join("");
}

export function resolvePasteTargetApp(options: {
  platform?: NodeJS.Platform;
  env?: Record<string, string | undefined>;
  chromeExecutable?: string;
} = {}): string | undefined {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const explicit = env.WECHAT_BROWSER_APP_NAME?.trim();
  if (explicit) {
    return explicit;
  }

  if (platform !== "darwin") {
    return undefined;
  }

  const executable = options.chromeExecutable ?? findChromeExecutable();
  const normalized = executable?.replace(/\\/g, "/") ?? "";
  if (normalized.includes("/Google Chrome Canary.app/")) {
    return "Google Chrome Canary";
  }
  if (normalized.includes("/Google Chrome Beta.app/")) {
    return "Google Chrome Beta";
  }
  if (normalized.includes("/Google Chrome.app/")) {
    return "Google Chrome";
  }
  if (normalized.includes("/Chromium.app/")) {
    return "Chromium";
  }
  if (normalized.includes("/Microsoft Edge.app/")) {
    return "Microsoft Edge";
  }

  return "Google Chrome";
}

type EditorDebugState = {
  imageCount: number;
  placeholderCount: number;
  textLength: number;
  visibleFeedback: string[];
};

async function getEditorPlainText(session: ChromeSession): Promise<string> {
  return await evaluate<string>(session, `
    (function() {
      const editor = document.querySelector(".ProseMirror");
      return editor?.innerText || "";
    })()
  `);
}

async function getEditorDebugState(
  session: ChromeSession,
  placeholder?: string,
): Promise<EditorDebugState> {
  const result = await session.cdp.send<{ result: { value: EditorDebugState } }>("Runtime.evaluate", {
    expression: `
      (function() {
        const editor = document.querySelector(".ProseMirror");
        if (!editor) {
          return { imageCount: 0, placeholderCount: 0, textLength: 0, visibleFeedback: [] };
        }

        const text = editor.innerText || "";
        const placeholder = ${JSON.stringify(placeholder ?? "")};
        let placeholderCount = 0;
        if (placeholder) {
          const escaped = placeholder.replace(/[-/\\\\^$*+?.()|[\\]{}]/g, "\\\\$&");
          const matches = text.match(new RegExp(escaped + "(?!\\\\d)", "g"));
          placeholderCount = matches ? matches.length : 0;
        }

        const visibleFeedback = [];
        const selectors = [
          ".weui-desktop-dialog__bd",
          ".weui-desktop-toast",
          ".weui-desktop-tips",
          ".weui-desktop-popover__bd",
          "[class*='toast']",
          "[class*='dialog']",
          "[class*='error']",
          "[class*='warn']",
          "[class*='tips']",
        ];
        for (const selector of selectors) {
          for (const element of document.querySelectorAll(selector)) {
            const content = (element.textContent || "").replace(/\\s+/g, " ").trim();
            if (!content || visibleFeedback.includes(content)) {
              continue;
            }
            visibleFeedback.push(content);
            if (visibleFeedback.length >= 5) {
              break;
            }
          }
          if (visibleFeedback.length >= 5) {
            break;
          }
        }

        return {
          imageCount: editor.querySelectorAll("img").length,
          placeholderCount,
          textLength: text.length,
          visibleFeedback,
        };
      })()
    `,
    returnByValue: true,
  }, { sessionId: session.sessionId });

  return result.result.value;
}

async function waitForImageCountIncrease(
  session: ChromeSession,
  previousImageCount: number,
  timeoutMs = 15000,
): Promise<EditorDebugState | null> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const state = await getEditorDebugState(session);
    if (state.imageCount > previousImageCount) {
      return state;
    }
    await sleep(500);
  }
  return null;
}

function formatVisibleFeedback(feedback: string[]): string {
  if (feedback.length === 0) {
    return "";
  }
  return ` Visible feedback: ${feedback.join(" | ")}`;
}

function printUsage(exitCode = 0): never {
  console.log(`Post a Markdown article to WeChat Official Account

Usage:
  npx -y bun wechat-article.ts --markdown article.md [options]

Options:
  --markdown <path>  Markdown source file
  --title <text>     Override extracted title
  --author <text>    Override extracted author
  --summary <text>   Override extracted summary
  --css <path>       Custom CSS theme file
  --profile <dir>    Chrome profile directory
  --cdp-port <port>  Existing Chrome debug port
  --help             Show this help
`);
  process.exit(exitCode);
}

async function waitForLogin(session: ChromeSession, timeoutMs = 120000): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const url = await evaluate<string>(session, "window.location.href");
    if (url.includes("/cgi-bin/home")) {
      return true;
    }
    await sleep(2000);
  }
  return false;
}

async function waitForElement(session: ChromeSession, selector: string, timeoutMs = 10000): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const found = await evaluate<boolean>(session, `!!document.querySelector(${JSON.stringify(selector)})`);
    if (found) {
      return true;
    }
    await sleep(500);
  }
  return false;
}

async function clickMenuByText(session: ChromeSession, text: string, maxRetries = 5): Promise<void> {
  for (let attempt = 1; attempt <= maxRetries; attempt += 1) {
    const position = await session.cdp.send<{ result: { value: string } }>("Runtime.evaluate", {
      expression: `
        (function() {
          const items = document.querySelectorAll(".new-creation__menu .new-creation__menu-item");
          for (const item of items) {
            const title = item.querySelector(".new-creation__menu-title");
            if (title && title.textContent?.trim() === ${JSON.stringify(text)}) {
              item.scrollIntoView({ block: "center" });
              const rect = item.getBoundingClientRect();
              return JSON.stringify({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });
            }
          }
          return "null";
        })()
      `,
      returnByValue: true,
    }, { sessionId: session.sessionId });

    if (position.result.value !== "null") {
      const point = JSON.parse(position.result.value);
      await session.cdp.send("Input.dispatchMouseEvent", {
        type: "mousePressed",
        x: point.x,
        y: point.y,
        button: "left",
        clickCount: 1,
      }, { sessionId: session.sessionId });
      await sleep(100);
      await session.cdp.send("Input.dispatchMouseEvent", {
        type: "mouseReleased",
        x: point.x,
        y: point.y,
        button: "left",
        clickCount: 1,
      }, { sessionId: session.sessionId });
      return;
    }

    if (attempt < maxRetries) {
      await sleep(Math.min(1000 * attempt, 3000));
    }
  }

  throw new Error(`Menu not found: ${text}`);
}

async function sendCopy(cdp?: CdpConnection, sessionId?: string): Promise<void> {
  if (process.platform === "darwin") {
    spawnSync("osascript", ["-e", 'tell application "System Events" to keystroke "c" using command down']);
    return;
  }

  if (process.platform === "linux") {
    spawnSync("xdotool", ["key", "ctrl+c"]);
    return;
  }

  if (cdp && sessionId) {
    await cdp.send("Input.dispatchKeyEvent", {
      type: "keyDown",
      key: "c",
      code: "KeyC",
      modifiers: 2,
      windowsVirtualKeyCode: 67,
    }, { sessionId });
    await sleep(50);
    await cdp.send("Input.dispatchKeyEvent", {
      type: "keyUp",
      key: "c",
      code: "KeyC",
      modifiers: 2,
      windowsVirtualKeyCode: 67,
    }, { sessionId });
  }
}

async function sendPaste(cdp?: CdpConnection, sessionId?: string): Promise<void> {
  if (process.platform === "darwin") {
    spawnSync("osascript", ["-e", 'tell application "System Events" to keystroke "v" using command down']);
    return;
  }

  if (process.platform === "linux") {
    spawnSync("xdotool", ["key", "ctrl+v"]);
    return;
  }

  if (cdp && sessionId) {
    await cdp.send("Input.dispatchKeyEvent", {
      type: "keyDown",
      key: "v",
      code: "KeyV",
      modifiers: 2,
      windowsVirtualKeyCode: 86,
    }, { sessionId });
    await sleep(50);
    await cdp.send("Input.dispatchKeyEvent", {
      type: "keyUp",
      key: "v",
      code: "KeyV",
      modifiers: 2,
      windowsVirtualKeyCode: 86,
    }, { sessionId });
  }
}

async function copyImageToClipboard(imagePath: string): Promise<void> {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const copyScript = path.join(scriptDir, "copy-to-clipboard.ts");
  const result = spawnSync("npx", ["-y", "bun", copyScript, "image", imagePath], { stdio: "inherit" });
  if (result.status !== 0) {
    throw new Error(`Failed to copy image: ${imagePath}`);
  }
}

function prepareImageForWechatClipboard(imagePath: string): { imagePath: string; cleanup: () => void; converted: boolean } {
  if (!shouldTranscodeImageForWechat(imagePath)) {
    return { imagePath, cleanup: () => {}, converted: false };
  }

  if (process.platform !== "darwin") {
    return { imagePath, cleanup: () => {}, converted: false };
  }

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "post-to-wechat-image-"));
  const outputPath = path.join(
    tempDir,
    `${path.basename(imagePath, path.extname(imagePath))}.png`,
  );
  const result = spawnSync("sips", ["-s", "format", "png", imagePath, "--out", outputPath], {
    stdio: "pipe",
    encoding: "utf8",
  });

  if (result.status !== 0 || !fs.existsSync(outputPath)) {
    fs.rmSync(tempDir, { recursive: true, force: true });
    const detail = result.stderr.trim() || result.stdout.trim() || "unknown error";
    throw new Error(`Failed to convert image for WeChat: ${imagePath}. ${detail}`);
  }

  return {
    imagePath: outputPath,
    converted: true,
    cleanup: () => {
      fs.rmSync(tempDir, { recursive: true, force: true });
    },
  };
}

function copyHtmlToClipboard(htmlFilePath: string): void {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const copyScript = path.join(scriptDir, "copy-to-clipboard.ts");
  const result = spawnSync("npx", ["-y", "bun", copyScript, "html", "--file", htmlFilePath], {
    stdio: "inherit",
  });
  if (result.status !== 0) {
    throw new Error(`Failed to copy HTML: ${htmlFilePath}`);
  }
}

async function copyHtmlFromBrowser(
  cdp: CdpConnection,
  htmlFilePath: string,
  contentImages: ContentImageInfo[],
): Promise<void> {
  const originalHtml = fs.readFileSync(htmlFilePath, "utf8");
  const clipboardHtml = buildClipboardHtmlDocument(originalHtml, contentImages);
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "post-to-wechat-clipboard-"));
  const clipboardPath = path.join(tempDir, "clipboard.html");

  try {
    fs.writeFileSync(clipboardPath, clipboardHtml, "utf8");
    copyHtmlToClipboard(clipboardPath);
    return;
  } catch (error) {
    console.warn(
      `[wechat] Direct clipboard HTML copy failed, falling back to browser copy: ${error instanceof Error ? error.message : String(error)}`,
    );
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }

  const absolutePath = path.resolve(htmlFilePath);
  const fileUrl = `file://${absolutePath}`;
  const { targetId } = await cdp.send<{ targetId: string }>("Target.createTarget", { url: fileUrl });
  const { sessionId } = await cdp.send<{ sessionId: string }>("Target.attachToTarget", {
    targetId,
    flatten: true,
  });

  await cdp.send("Page.enable", {}, { sessionId });
  await cdp.send("Runtime.enable", {}, { sessionId });
  await sleep(2000);

  if (contentImages.length > 0) {
    await cdp.send("Runtime.evaluate", {
      expression: `
        (function() {
          const replacements = ${JSON.stringify(contentImages.map((image) => ({
            placeholder: image.placeholder,
            localPath: image.localPath,
          })))};
          for (const replacement of replacements) {
            const images = document.querySelectorAll('img[src="' + replacement.placeholder + '"], img[data-local-path="' + replacement.localPath + '"]');
            for (const image of images) {
              const text = document.createTextNode(replacement.placeholder);
              image.parentNode.replaceChild(text, image);
            }
          }
          return true;
        })()
      `,
      returnByValue: true,
    }, { sessionId });
    await sleep(500);
  }

  await cdp.send("Runtime.evaluate", {
    expression: buildCopySelectionExpression(),
    returnByValue: true,
  }, { sessionId });

  await sleep(300);
  await sendCopy(cdp, sessionId);
  await sleep(1000);
  await cdp.send("Target.closeTarget", { targetId });
}

async function pasteIntoEditor(session: ChromeSession): Promise<void> {
  try {
    await session.cdp.send("Page.bringToFront", {}, { sessionId: session.sessionId });
  } catch {
    // Best effort only.
  }

  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const pasteScript = path.join(scriptDir, "paste-from-clipboard.ts");
  const args = ["-y", "bun", pasteScript, "--retries", "5", "--delay", "300"];
  const targetApp = resolvePasteTargetApp();
  if (targetApp) {
    args.push("--app", targetApp);
  }

  const result = spawnSync("npx", args, { stdio: "inherit" });
  if (result.status !== 0) {
    await sendPaste(session.cdp, session.sessionId);
  }

  await sleep(1000);
}

async function selectAndReplacePlaceholder(session: ChromeSession, placeholder: string): Promise<boolean> {
  const result = await session.cdp.send<{ result: { value: boolean } }>("Runtime.evaluate", {
    expression: `
      (function() {
        const editor = document.querySelector(".ProseMirror");
        if (!editor) return false;

        const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT, null, false);
        let node;
        while ((node = walker.nextNode())) {
          const text = node.textContent || "";
          let searchStart = 0;
          let index;

          while ((index = text.indexOf(${JSON.stringify(placeholder)}, searchStart)) !== -1) {
            const afterIndex = index + ${JSON.stringify(placeholder)}.length;
            const charAfter = text[afterIndex];
            if (charAfter === undefined || !/\\d/.test(charAfter)) {
              node.parentElement.scrollIntoView({ block: "center" });
              const range = document.createRange();
              range.setStart(node, index);
              range.setEnd(node, index + ${JSON.stringify(placeholder)}.length);
              const selection = window.getSelection();
              selection.removeAllRanges();
              selection.addRange(range);
              return true;
            }
            searchStart = afterIndex;
          }
        }
        return false;
      })()
    `,
    returnByValue: true,
  }, { sessionId: session.sessionId });

  return result.result.value;
}

async function pressDeleteKey(session: ChromeSession): Promise<void> {
  await session.cdp.send("Input.dispatchKeyEvent", {
    type: "keyDown",
    key: "Backspace",
    code: "Backspace",
    windowsVirtualKeyCode: 8,
  }, { sessionId: session.sessionId });
  await sleep(50);
  await session.cdp.send("Input.dispatchKeyEvent", {
    type: "keyUp",
    key: "Backspace",
    code: "Backspace",
    windowsVirtualKeyCode: 8,
  }, { sessionId: session.sessionId });
}

async function removeExtraEmptyLineAfterImage(session: ChromeSession): Promise<void> {
  await evaluate(session, `
    (function() {
      const editor = document.querySelector(".ProseMirror");
      if (!editor) return false;

      const selection = window.getSelection();
      if (!selection || selection.rangeCount === 0) return false;

      let node = selection.anchorNode;
      if (!node) return false;
      let element = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
      if (!element || !editor.contains(element)) return false;

      const isEmptyParagraph = (candidate) => {
        if (!candidate || candidate.tagName !== "P") return false;
        const text = (candidate.textContent || "").trim();
        if (text.length > 0) return false;
        return candidate.querySelectorAll("img, figure, video, iframe").length === 0;
      };

      const hasImage = (candidate) => {
        if (!candidate) return false;
        return !!candidate.querySelector("img, figure img, picture img");
      };

      const placeCursorAfter = (candidate) => {
        const range = document.createRange();
        range.setStartAfter(candidate);
        range.collapse(true);
        selection.removeAllRanges();
        selection.addRange(range);
      };

      const emptyParagraph = element.closest("p");
      if (emptyParagraph && isEmptyParagraph(emptyParagraph)) {
        const previous = emptyParagraph.previousElementSibling;
        if (previous && hasImage(previous)) {
          emptyParagraph.remove();
          placeCursorAfter(previous);
          return true;
        }
      }

      const imageBlock = element.closest("figure, p");
      if (imageBlock && hasImage(imageBlock)) {
        const next = imageBlock.nextElementSibling;
        if (next && isEmptyParagraph(next)) {
          next.remove();
          placeCursorAfter(imageBlock);
          return true;
        }
      }

      return false;
    })()
  `);
}

async function postArticle(options: CliArgs): Promise<void> {
  const markdownPath = path.resolve(options.markdownPath);
  if (!fs.existsSync(markdownPath)) {
    throw new Error(`Markdown file not found: ${markdownPath}`);
  }

  const htmlPath = renderMarkdownToHtml(markdownPath, { cssPath: options.cssPath });
  const extractedMeta = prepareHtmlForWechat(htmlPath, markdownPath);
  const article = mergeArticleMeta(extractedMeta, options);
  console.log(`[wechat] Rendered HTML: ${htmlPath}`);
  console.log(
    `[wechat] Article prepared: title="${article.title}", author="${article.author}", summaryLength=${article.summary.length}, images=${article.contentImages.length}`,
  );

  const candidatePort = options.cdpPort ?? await findExistingChromeDebugPort(options.profileDir);
  const existing = candidatePort ? await tryConnectExisting(candidatePort) : null;
  const launched = existing ? null : await launchChrome(WECHAT_URL, options.profileDir);
  const cdp = existing ?? launched!.cdp;

  try {
    if (launched) {
      await sleep(3000);
    }

    let session = await getPageSession(cdp, "mp.weixin.qq.com").catch(async () => {
      await cdp.send("Target.createTarget", { url: WECHAT_URL });
      await sleep(5000);
      return await getPageSession(cdp, "mp.weixin.qq.com");
    });

    const currentUrl = await evaluate<string>(session, "window.location.href");
    if (!currentUrl.includes("/cgi-bin/")) {
      const loggedIn = await waitForLogin(session);
      if (!loggedIn) {
        throw new Error("Login timeout");
      }
    }

    await sleep(5000);
    const menuReady = await waitForElement(session, ".new-creation__menu", 40000);
    if (!menuReady) {
      throw new Error("Home page menu did not load");
    }

    const targets = await cdp.send<{ targetInfos: Array<{ targetId: string }> }>("Target.getTargets");
    const initialIds = new Set(targets.targetInfos.map((target) => target.targetId));

    await clickMenuByText(session, "文章");
    await sleep(3000);

    const editorTargetId = await waitForNewTab(cdp, initialIds, "mp.weixin.qq.com");
    const { sessionId } = await cdp.send<{ sessionId: string }>("Target.attachToTarget", {
      targetId: editorTargetId,
      flatten: true,
    });
    session = { cdp, sessionId, targetId: editorTargetId };

    await cdp.send("Page.enable", {}, { sessionId });
    await cdp.send("Runtime.enable", {}, { sessionId });
    await cdp.send("DOM.enable", {}, { sessionId });

    const editorLoaded = await waitForElement(session, "#title", 30000);
    if (!editorLoaded) {
      throw new Error("Editor did not load");
    }
    await waitForElement(session, ".ProseMirror", 15000);
    await sleep(2000);

    if (article.title) {
      await evaluate(session, `(function() {
        const element = document.querySelector("#title");
        if (!element) return;
        element.focus();
        element.value = ${JSON.stringify(article.title)};
        element.dispatchEvent(new Event("input", { bubbles: true }));
        element.dispatchEvent(new Event("change", { bubbles: true }));
      })()`);
    }

    if (article.author) {
      await evaluate(session, `(function() {
        const element = document.querySelector("#author");
        if (!element) return;
        element.focus();
        element.value = ${JSON.stringify(article.author)};
        element.dispatchEvent(new Event("input", { bubbles: true }));
        element.dispatchEvent(new Event("change", { bubbles: true }));
      })()`);
    }

    await clickElement(session, ".ProseMirror");
    await sleep(500);

    console.log("[wechat] Copying rendered HTML into the editor...");
    await copyHtmlFromBrowser(cdp, htmlPath, article.contentImages);
    await pasteIntoEditor(session);
    await sleep(3000);

    const editorText = await getEditorPlainText(session);
    const pastedState = await getEditorDebugState(session);
    const placeholderCoverage = summarizePlaceholderCoverage(
      editorText,
      article.contentImages.map((image) => image.placeholder),
    );
    console.log(
      `[wechat] Paste verification: textLength=${pastedState.textLength}, placeholders=${placeholderCoverage.presentCount}/${placeholderCoverage.expectedCount}, editorImages=${pastedState.imageCount}`,
    );
    if (placeholderCoverage.missing.length > 0) {
      const sample = placeholderCoverage.missing.slice(0, 8).join(", ");
      throw new Error(
        `Pasted content is missing ${placeholderCoverage.missing.length}/${placeholderCoverage.expectedCount} image placeholders. First missing: ${sample}.${formatVisibleFeedback(pastedState.visibleFeedback)}`,
      );
    }

    for (let index = 0; index < article.contentImages.length; index += 1) {
      const image = article.contentImages[index]!;
      console.log(
        `[wechat] [${index + 1}/${article.contentImages.length}] Replacing ${image.placeholder} with ${path.basename(image.localPath)}`,
      );
      const beforeState = await getEditorDebugState(session, image.placeholder);
      const found = await selectAndReplacePlaceholder(session, image.placeholder);
      if (!found) {
        throw new Error(
          `Placeholder not found before image replacement: ${image.placeholder}. editorImages=${beforeState.imageCount}.${formatVisibleFeedback(beforeState.visibleFeedback)}`,
        );
      }

      const preparedImage = prepareImageForWechatClipboard(image.localPath);
      try {
        if (preparedImage.converted) {
          console.log(
            `[wechat] [${index + 1}/${article.contentImages.length}] Converted ${path.basename(image.localPath)} -> ${path.basename(preparedImage.imagePath)} for clipboard upload`,
          );
        }

        await copyImageToClipboard(preparedImage.imagePath);
        await sleep(300);
        await pressDeleteKey(session);
        await sleep(200);
        await pasteIntoEditor(session);
        const insertedState = await waitForImageCountIncrease(session, beforeState.imageCount);
        if (!insertedState) {
          const afterState = await getEditorDebugState(session, image.placeholder);
          throw new Error(
            `Image paste did not increase editor image count for ${path.basename(image.localPath)} (${image.placeholder}). beforeImages=${beforeState.imageCount}, afterImages=${afterState.imageCount}, remainingPlaceholderCount=${afterState.placeholderCount}.${formatVisibleFeedback(afterState.visibleFeedback)}`,
          );
        }
        console.log(
          `[wechat] [${index + 1}/${article.contentImages.length}] Image inserted. editorImages=${insertedState.imageCount}`,
        );
        await sleep(1500);
        await removeExtraEmptyLineAfterImage(session);
      } finally {
        preparedImage.cleanup();
      }
    }

    if (article.contentImages.length > 0) {
      console.log("[wechat] Waiting briefly for image uploads to settle...");
      await sleep(3000);
    }

    if (article.summary) {
      await evaluate(session, `(function() {
        const element = document.querySelector("#js_description");
        if (!element) return;
        element.focus();
        element.select();
        element.value = ${JSON.stringify(article.summary)};
        element.dispatchEvent(new Event("input", { bubbles: true }));
        element.dispatchEvent(new Event("change", { bubbles: true }));
        element.dispatchEvent(new Event("blur", { bubbles: true }));
      })()`);
      await sleep(500);
    }

    await evaluate(session, `document.querySelector("#js_submit button")?.click()`);
    await sleep(3000);

    const saved = await evaluate<boolean>(session, `!!document.querySelector(".weui-desktop-toast")`);
    if (!saved) {
      const editorState = await getEditorDebugState(session);
      console.warn(
        `[wechat] Save confirmation not observed. editorImages=${editorState.imageCount}.${formatVisibleFeedback(editorState.visibleFeedback)}`,
      );
      console.warn("[wechat] Inspect the open browser window.");
    }
  } finally {
    cdp.close();
  }
}

async function main(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2));
  await postArticle(args);
}

const isMainModule = process.argv[1]
  ? path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
  : false;

if (isMainModule) {
  await main().catch((error) => {
    console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
