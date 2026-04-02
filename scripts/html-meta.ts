import fs from "node:fs";
import path from "node:path";
import { DOMParser } from "linkedom";

export interface ContentImageInfo {
  placeholder: string;
  localPath: string;
  originalPath: string;
}

export interface ArticleMeta {
  title: string;
  author: string;
  summary: string;
  contentImages: ContentImageInfo[];
}

function stripWrappingQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function parseFrontmatter(markdownPath: string): Record<string, string> {
  if (!fs.existsSync(markdownPath)) {
    return {};
  }

  const content = fs.readFileSync(markdownPath, "utf8");
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) {
    return {};
  }

  const frontmatter: Record<string, string> = {};
  for (const line of match[1].split(/\r?\n/)) {
    const separatorIndex = line.indexOf(":");
    if (separatorIndex <= 0) {
      continue;
    }

    const key = line.slice(0, separatorIndex).trim();
    const value = stripWrappingQuotes(line.slice(separatorIndex + 1));
    if (key && value) {
      frontmatter[key] = value;
    }
  }

  return frontmatter;
}

function extractTagContent(html: string, pattern: RegExp): string {
  const match = html.match(pattern);
  return match?.[1]?.trim() ?? "";
}

function stripHtmlTags(value: string): string {
  return value.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
}

function extractHeadingTitle(html: string): string {
  const heading =
    extractTagContent(html, /<h1[^>]*>([\s\S]*?)<\/h1>/i) ||
    extractTagContent(html, /<h2[^>]*>([\s\S]*?)<\/h2>/i);
  return stripHtmlTags(heading);
}

function isPreviewFileTitle(title: string, markdownPath: string): boolean {
  const trimmed = title.trim();
  if (!trimmed) {
    return false;
  }

  const markdownBaseName = path.basename(markdownPath);
  const markdownStem = path.basename(markdownPath, path.extname(markdownPath));
  if (trimmed === markdownBaseName || trimmed === markdownStem) {
    return true;
  }

  if (/\.post-to-wechat-render-\d+-[a-z0-9]+(?:\.[A-Za-z0-9_-]+)?\.md$/i.test(trimmed)) {
    return true;
  }

  return /\.(md|markdown)$/i.test(trimmed);
}

function extractSummaryFromFirstParagraph(html: string): string {
  const paragraph = extractTagContent(html, /<p[^>]*>([\s\S]*?)<\/p>/i);
  return stripHtmlTags(paragraph);
}

function resolveLocalImagePath(src: string, markdownPath: string): string {
  if (src.startsWith("file://")) {
    return decodeURIComponent(src.slice("file://".length));
  }

  const markdownDirectory = path.dirname(path.resolve(markdownPath));
  return path.resolve(markdownDirectory, src);
}

function isAllowedWechatHref(href: string): boolean {
  const trimmed = href.trim();
  if (!trimmed) {
    return false;
  }

  if (trimmed.startsWith("#")) {
    return true;
  }

  try {
    const url = new URL(trimmed, "https://mp.weixin.qq.com");
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return false;
    }
    return url.hostname === "mp.weixin.qq.com";
  } catch {
    return false;
  }
}

function sanitizeLinksForWechat(html: string): string {
  const document = new DOMParser().parseFromString(html, "text/html");

  for (const link of Array.from(document.querySelectorAll("a[href]"))) {
    const href = link.getAttribute("href")?.trim() ?? "";
    if (isAllowedWechatHref(href)) {
      continue;
    }

    link.removeAttribute("href");
    link.removeAttribute("target");
    link.removeAttribute("rel");
    link.removeAttribute("data-linktype");
    link.removeAttribute("data-url");
  }

  return document.toString();
}

function rewriteLocalImages(
  html: string,
  markdownPath: string,
): { html: string; contentImages: ContentImageInfo[] } {
  let imageIndex = 0;
  const contentImages: ContentImageInfo[] = [];

  const rewrittenHtml = html.replace(
    /<img\b([^>]*?)\bsrc=(["'])([^"']+)\2([^>]*)>/gi,
    (fullTag, beforeSrc, _quote, src, afterSrc) => {
      if (
        src.startsWith("http://") ||
        src.startsWith("https://") ||
        src.startsWith("data:") ||
        src.startsWith("WECHATIMGPH_")
      ) {
        return fullTag;
      }

      imageIndex += 1;
      const placeholder = `WECHATIMGPH_${imageIndex}`;
      const localPath = resolveLocalImagePath(src, markdownPath);
      contentImages.push({
        placeholder,
        localPath,
        originalPath: src,
      });

      const cleanedAfterSrc = String(afterSrc).replace(/\sdata-local-path=(["']).*?\1/i, "");
      return `<img${beforeSrc}src="${placeholder}" data-local-path="${localPath}"${cleanedAfterSrc}>`;
    },
  );

  return { html: rewrittenHtml, contentImages };
}

export function prepareHtmlForWechat(htmlPath: string, markdownPath: string): ArticleMeta {
  const absoluteHtmlPath = path.resolve(htmlPath);
  const absoluteMarkdownPath = path.resolve(markdownPath);
  const originalHtml = fs.readFileSync(absoluteHtmlPath, "utf8");
  const frontmatter = parseFrontmatter(absoluteMarkdownPath);
  const rewritten = rewriteLocalImages(originalHtml, absoluteMarkdownPath);
  const sanitizedHtml = sanitizeLinksForWechat(rewritten.html);

  if (sanitizedHtml !== originalHtml) {
    fs.writeFileSync(absoluteHtmlPath, sanitizedHtml, "utf8");
  }

  const htmlTitle = stripHtmlTags(extractTagContent(sanitizedHtml, /<title>([\s\S]*?)<\/title>/i));
  const headingTitle = extractHeadingTitle(sanitizedHtml);

  const title =
    frontmatter.title ||
    headingTitle ||
    (isPreviewFileTitle(htmlTitle, absoluteMarkdownPath) ? "" : htmlTitle) ||
    path.basename(absoluteMarkdownPath, path.extname(absoluteMarkdownPath));

  const author =
    extractTagContent(sanitizedHtml, /<meta\s+name=["']author["']\s+content=["']([^"']+)["']/i) ||
    extractTagContent(sanitizedHtml, /<meta\s+content=["']([^"']+)["']\s+name=["']author["']/i) ||
    frontmatter.author ||
    "";

  const summary =
    extractTagContent(sanitizedHtml, /<meta\s+name=["']description["']\s+content=["']([^"']+)["']/i) ||
    extractTagContent(sanitizedHtml, /<meta\s+content=["']([^"']+)["']\s+name=["']description["']/i) ||
    frontmatter.description ||
    frontmatter.summary ||
    extractSummaryFromFirstParagraph(sanitizedHtml);

  return {
    title,
    author,
    summary,
    contentImages: rewritten.contentImages,
  };
}
