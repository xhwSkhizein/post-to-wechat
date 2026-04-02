import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

export type RenderMarkdownOptions = {
  outputPath?: string;
  rendererPath?: string;
  cssPath?: string;
};

function scriptDir(): string {
  return path.dirname(fileURLToPath(import.meta.url));
}

export function defaultRendererPath(): string {
  return path.join(
    scriptDir(),
    "md-render",
    "md-render.single.cjs",
  );
}

export function defaultCssPath(): string {
  return path.join(
    scriptDir(),
    "md-render",
    "themes",
    "Knowledge-Base-lesspadding.css",
  );
}

export function defaultOutputPath(markdownPath: string): string {
  const absoluteMarkdownPath = path.resolve(markdownPath);
  const directory = path.dirname(absoluteMarkdownPath);
  const baseName = path.basename(absoluteMarkdownPath, path.extname(absoluteMarkdownPath));
  return path.join(directory, `${baseName}.wechat.html`);
}

function stripFrontmatter(markdown: string): string {
  const match = markdown.match(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n)?/);
  if (!match) {
    return markdown;
  }

  return markdown.slice(match[0].length);
}

function createRendererInput(markdownPath: string): { inputPath: string; cleanup: () => void } {
  const content = fs.readFileSync(markdownPath, "utf8");
  const stripped = stripFrontmatter(content);
  if (stripped === content) {
    return { inputPath: markdownPath, cleanup: () => {} };
  }

  const directory = path.dirname(markdownPath);
  const extension = path.extname(markdownPath) || ".md";
  const baseName = path.basename(markdownPath, extension);
  const tempInputPath = path.join(
    directory,
    `.${baseName}.post-to-wechat-render-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}${extension}`,
  );
  fs.writeFileSync(tempInputPath, stripped, "utf8");

  return {
    inputPath: tempInputPath,
    cleanup: () => {
      try {
        fs.unlinkSync(tempInputPath);
      } catch {
        // Best effort cleanup only.
      }
    },
  };
}

export function renderMarkdownToHtml(markdownPath: string, options: RenderMarkdownOptions = {}): string {
  const absoluteMarkdownPath = path.resolve(markdownPath);
  if (!fs.existsSync(absoluteMarkdownPath)) {
    throw new Error(`Markdown file not found: ${absoluteMarkdownPath}`);
  }

  const cssPath = options.cssPath ? path.resolve(options.cssPath) : defaultCssPath();
  const rendererPath = path.resolve(options.rendererPath ?? defaultRendererPath());
  const outputPath = path.resolve(options.outputPath ?? defaultOutputPath(absoluteMarkdownPath));
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });

  const { inputPath, cleanup } = createRendererInput(absoluteMarkdownPath);

  const result = spawnSync(
    process.execPath,
    [rendererPath, inputPath, "--output", outputPath, "--css", cssPath],
    {
      cwd: path.dirname(absoluteMarkdownPath),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    },
  );

  cleanup();

  if (result.status !== 0) {
    const detail = result.stderr.trim() || result.stdout.trim() || `exit ${result.status ?? 1}`;
    throw new Error(`Markdown renderer failed: ${detail}`);
  }

  if (!fs.existsSync(outputPath)) {
    throw new Error(`Markdown renderer did not create output file: ${outputPath}`);
  }

  return outputPath;
}
