---
name: post-to-wechat
description: Use when posting a Markdown article to WeChat Official Account through Chrome CDP only, especially when the user mentions 发布公众号文章, 微信公众号文章, post to wechat, or wants a private browser-only workflow.
---

# Post To WeChat

Posts a Markdown article to WeChat Official Account through Chrome CDP.

## Scope

This skill supports one workflow only:

- Markdown input
- Local bundled `scripts/md-render/md-render.single.cjs` renderer
- Browser automation through CDP
- Article draft creation in the WeChat editor

This skill does not support:

- API publishing
- multi-account selection
- theme or color configuration
- image-gallery posting
- plain-text or prebuilt HTML input modes

## Script Directory

Resolve this skill directory as `{baseDir}`.

| Script | Purpose |
|--------|---------|
| `scripts/wechat-article.ts` | Main article publishing entrypoint |
| `scripts/render-markdown.ts` | Calls the local Markdown renderer |
| `scripts/html-meta.ts` | Extracts metadata and rewrites local images to placeholders |
| `scripts/cdp.ts` | Local Chrome CDP helpers |
| `scripts/md-render/md-render.single.cjs` | Bundled standalone Markdown renderer |
| `scripts/md-render/README.md` | Renderer package usage and options |
| `scripts/md-render/themes/*.css` | Built-in CSS themes (default: Knowledge-Base-lesspadding.css) |

## Renderer Contract

This skill invokes the bundled renderer package in fixed mode:

```bash
node ./scripts/md-render/md-render.single.cjs <input.md> --output <output.html> --css <theme.css>
```

The wrapper strips YAML frontmatter before invoking the renderer, because the package otherwise treats frontmatter as body text.

The renderer writes a preview HTML page to the provided output path. That page may include ordinary local `<img src="...">` tags and a rendered body rooted at `#article-root`. This skill rewrites local images into WeChat placeholders after rendering.

## Workflow

1. Validate the Markdown path.
2. Render Markdown to HTML through the bundled renderer package.
3. Rewrite local `<img>` tags to `WECHATIMGPH_N` placeholders and collect their local paths.
4. Extract `title`, `author`, and `summary` from HTML, then fall back to Markdown frontmatter or file name if needed.
5. Launch or reuse Chrome through CDP.
6. Open the WeChat article editor, paste the HTML body, replace placeholders with real images, and save the draft.

## Usage

```bash
npx -y bun {baseDir}/scripts/wechat-article.ts --markdown article.md
npx -y bun {baseDir}/scripts/wechat-article.ts --markdown article.md --title "Override title"
npx -y bun {baseDir}/scripts/wechat-article.ts --markdown article.md --author "Override author" --summary "Override summary"
npx -y bun {baseDir}/scripts/wechat-article.ts --markdown article.md --profile /path/to/chrome-profile
npx -y bun {baseDir}/scripts/wechat-article.ts --markdown article.md --css /path/to/custom.css
```

## Notes

- This skill keeps one personal Chrome profile by default.
- The renderer package owns the article styling. Default theme: Knowledge-Base-lesspadding.css
- Use `--css <path>` to specify a custom theme.
