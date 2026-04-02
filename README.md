# Post to WeChat

A command-line tool to publish Markdown articles to WeChat Official Account through Chrome DevTools Protocol (CDP).

## Features

- 📝 **Markdown to WeChat** - Render Markdown to WeChat-compatible rich text HTML
- 🖼️ **Local Image Support** - Automatically upload local images to WeChat
- 🔗 **External Link Footnotes** - Convert external links to footnotes (WeChat compatible)
- 🎨 **Syntax Highlighting** - Code blocks with beautiful syntax highlighting
- 📊 **Mermaid Diagrams** - Render Mermaid diagrams as PNG images
- 🧮 **Math Formulas** - MathJax/KaTeX formula support
- ⚡ **Browser Automation** - Use Chrome CDP for reliable publishing
- 🔄 **Reusable Chrome Profile** - Keep your WeChat login session

## Prerequisites

- [Node.js](https://nodejs.org/) 18+ or [Bun](https://bun.sh/)
- Chrome, Chromium, or Edge browser installed
- A WeChat Official Account (公众号) with login credentials

## Installation

```bash
# Clone the repository
git clone <repository-url>
cd post-to-wechat

# Install dependencies (if using npm)
npm install

# Or use bun
bun install
```

## Usage

### Basic Usage

```bash
# Publish a Markdown article
npx -y bun ./scripts/wechat-article.ts --markdown ./article.md

# With custom title
npx -y bun ./scripts/wechat-article.ts --markdown ./article.md --title "My Article Title"

# With author and summary
npx -y bun ./scripts/wechat-article.ts --markdown ./article.md \
  --author "Author Name" \
  --summary "Article summary for WeCard display"

# Use a specific Chrome profile
npx -y bun ./scripts/wechat-article.ts --markdown ./article.md \
  --profile /path/to/chrome/profile

# Use a custom CSS theme
npx -y bun ./scripts/wechat-article.ts --markdown ./article.md \
  --css ./scripts/md-render/themes/Bauhaus.css
```

### Supported Parameters

| Parameter | Description |
|-----------|-------------|
| `--markdown <path>` | **Required** Path to Markdown source file |
| `--title <text>` | Override article title (default: from frontmatter or filename) |
| `--author <text>` | Override author name (default: from frontmatter) |
| `--summary <text>` | Override article summary (default: auto-generated) |
| `--css <path>` | Custom CSS theme file (default: Knowledge-Base-lesspadding.css) |
| `--profile <dir>` | Chrome profile directory path |
| `--cdp-port <port>` | Connect to existing Chrome debug port |
| `--help`, `-h` | Show help message |

### Markdown Frontmatter

You can specify metadata in your Markdown file:

```markdown
---
title: Article Title
author: Author Name
date: 2024-01-01
---

# Your Article Content

Write your article here...
```

## How It Works

1. **Markdown Rendering** - Converts Markdown to WeChat-compatible HTML using the bundled [md-render](../md-render) renderer
2. **Image Processing** - Scans for local images and prepares them for upload
3. **Browser Automation** - Opens WeChat MP editor via Chrome CDP
4. **Content Injection** - Pastes HTML content into the editor
5. **Image Upload** - Replaces placeholders with uploaded images
6. **Draft Saving** - Saves the article as a draft in WeChat MP

## Project Structure

```
post-to-wechat/
├── scripts/
│   ├── wechat-article.ts       # Main entry point
│   ├── render-markdown.ts      # Markdown rendering wrapper
│   ├── html-meta.ts            # HTML processing & metadata extraction
│   ├── cdp.ts                  # Chrome DevTools Protocol helpers
│   └── md-render/              # Bundled Markdown renderer
│       ├── md-render.single.cjs
│       └── README.md
├── references/
│   └── article-posting.md      # Detailed workflow documentation
└── SKILL.md                    # Skill definition for AI assistants
```

## Rendering Features

The bundled `md-render` renderer supports:

- **Basic Markdown** - Headers, lists, quotes, code blocks, tables
- **GFM Extensions** - Task lists, strikethrough, tables
- **Code Highlighting** - Syntax highlighting with mac-style window bars
- **Mermaid Diagrams** - Flowcharts, sequence diagrams, etc. (rendered as PNG)
- **Math Formulas** - LaTeX math via MathJax/KaTeX (rendered as SVG)
- **External Links** - Auto-converted to footnotes for WeChat compatibility
- **Emoji Support** - Task list checkboxes converted to emoji (✅ ❌)
- **Custom Themes** - Multiple built-in CSS themes

For renderer-specific options, see [`scripts/md-render/README.md`](./scripts/md-render/README.md).

## Chrome Profile

The tool maintains a persistent Chrome profile to keep your WeChat login session:

- **Default Location**: `~/.post-to-wechat/chrome-profile/`
- **Custom Profile**: Use `--profile` to specify a different location
- **Session Persistence**: Login once, reuse for subsequent publishes

## Troubleshooting

### Chrome Not Found

If Chrome is not automatically detected, specify the path:

```bash
# macOS
--browser "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"

# Windows
--browser "C:\Program Files\Google\Chrome\Application\chrome.exe"

# Linux
--browser "/usr/bin/google-chrome"
```

### Mermaid/Images Not Rendering

Ensure Chrome is installed. The tool uses Puppeteer to render Mermaid diagrams and code block decorations.

### Login Issues

If WeChat MP requires re-login:
1. Delete the Chrome profile directory
2. Run the tool again and complete the login flow manually

## Limitations

- **No API Publishing** - Uses browser automation only (no WeChat API)
- **Single Account** - One Chrome profile per run
- **Draft Mode Only** - Creates drafts, manual submission required

## Related Projects

- [md-render](../md-render) - The standalone Markdown renderer used by this tool
- [WeMD](https://github.com/tenngoxars/WeMD) - The original web-based WeChat Markdown editor that inspired the renderer

## License

MIT

## Acknowledgments

This project uses [WeMD](https://github.com/tenngoxars/WeMD)'s rendering pipeline for Markdown-to-WeChat HTML conversion. Thanks to the WeMD team for their excellent work.
