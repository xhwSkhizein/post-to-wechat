# Article Posting

Publish a Markdown article to WeChat Official Account through Chrome CDP.

## Usage

```bash
npx -y bun ./scripts/wechat-article.ts --markdown ./article.md
npx -y bun ./scripts/wechat-article.ts --markdown ./article.md --title "覆盖标题"
npx -y bun ./scripts/wechat-article.ts --markdown ./article.md --author "覆盖作者" --summary "覆盖摘要"
npx -y bun ./scripts/wechat-article.ts --markdown ./article.md --profile /absolute/path/to/profile
npx -y bun ./scripts/wechat-article.ts --markdown ./article.md --css ./scripts/md-render/themes/Bauhaus.css
```

## Supported Parameters

| Parameter | Description |
|-----------|-------------|
| `--markdown <path>` | Markdown source file |
| `--title <text>` | Optional title override |
| `--author <text>` | Optional author override |
| `--summary <text>` | Optional summary override |
| `--css <path>` | Optional CSS theme file (default: Knowledge-Base-lesspadding.css) |
| `--profile <dir>` | Optional Chrome profile override |
| `--cdp-port <port>` | Optional existing Chrome debug port |

## Render Contract

The renderer is bundled inside this skill:

```bash
node ./scripts/md-render/md-render.single.cjs ./article.md --output ./article.wechat.html --css ./scripts/md-render/themes/Knowledge-Base-lesspadding.css
```

`render-markdown.ts` strips YAML frontmatter before invoking the package. The rendering package then generates the preview HTML page used by the publishing pipeline, which will:

1. read the HTML
2. extract metadata
3. rewrite local images into `WECHATIMGPH_N`
4. paste HTML into the editor
5. replace each placeholder with the real local image

## Draft Flow

1. render Markdown to HTML
2. prepare metadata and image placeholders
3. open or reuse a logged-in Chrome session
4. enter the article editor
5. paste HTML
6. replace local image placeholders
7. fill summary if available
8. save the draft

For renderer-specific options and theme assets, see `scripts/md-render/README.md`. Use `--css` to specify a custom theme.
