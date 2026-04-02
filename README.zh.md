# Post to WeChat

通过 Chrome DevTools Protocol (CDP) 将 Markdown 文章发布到微信公众号的命令行工具。

## 功能特性

- 📝 **Markdown 转公众号** - 将 Markdown 渲染为微信公众号兼容的富文本 HTML
- 🖼️ **本地图片支持** - 自动将本地图片上传到微信公众号
- 🔗 **外链转脚注** - 将外部链接转换为脚注（微信公众号兼容格式）
- 🎨 **代码高亮** - 代码块带有精美的语法高亮
- 📊 **Mermaid 图表** - 将 Mermaid 图表渲染为 PNG 图片
- 🧮 **数学公式** - 支持 MathJax/KaTeX 数学公式
- ⚡ **浏览器自动化** - 使用 Chrome CDP 实现可靠的发布流程
- 🔄 **复用 Chrome 配置** - 保持微信登录状态，无需重复登录

## 环境要求

- [Node.js](https://nodejs.org/) 18+ 或 [Bun](https://bun.sh/)
- 已安装 Chrome、Chromium 或 Edge 浏览器
- 拥有登录凭证的微信公众号（公众号）账号

## 安装

```bash
# 克隆仓库
git clone <repository-url>
cd post-to-wechat

# 安装依赖（使用 npm）
npm install

# 或使用 bun
bun install
```

## 使用方法

### 基本用法

```bash
# 发布 Markdown 文章
npx -y bun ./scripts/wechat-article.ts --markdown ./article.md

# 指定自定义标题
npx -y bun ./scripts/wechat-article.ts --markdown ./article.md --title "我的文章标题"

# 指定作者和摘要
npx -y bun ./scripts/wechat-article.ts --markdown ./article.md \
  --author "作者名称" \
  --summary "用于微信卡片展示的文章摘要"

# 使用特定的 Chrome 配置目录
npx -y bun ./scripts/wechat-article.ts --markdown ./article.md \
  --profile /path/to/chrome/profile

# 使用自定义 CSS 主题
npx -y bun ./scripts/wechat-article.ts --markdown ./article.md \
  --css ./scripts/md-render/themes/Bauhaus.css
```

### 支持的参数

| 参数 | 说明 |
|-----------|-------------|
| `--markdown <path>` | **必需** Markdown 源文件路径 |
| `--title <text>` | 覆盖文章标题（默认：从 frontmatter 或文件名获取） |
| `--author <text>` | 覆盖作者名称（默认：从 frontmatter 获取） |
| `--summary <text>` | 覆盖文章摘要（默认：自动生成） |
| `--css <path>` | 自定义 CSS 主题文件（默认：Knowledge-Base-lesspadding.css） |
| `--profile <dir>` | Chrome 配置目录路径 |
| `--cdp-port <port>` | 连接到现有的 Chrome 调试端口 |
| `--help`, `-h` | 显示帮助信息 |

### Markdown Frontmatter

你可以在 Markdown 文件中指定元数据：

```markdown
---
title: 文章标题
author: 作者名称
date: 2024-01-01
---

# 你的文章内容

在这里编写文章...
```

## 工作原理

1. **Markdown 渲染** - 使用内置的 [md-render](../md-render) 渲染器将 Markdown 转换为微信公众号兼容的 HTML
2. **图片处理** - 扫描本地图片并准备上传
3. **浏览器自动化** - 通过 Chrome CDP 打开微信公众号编辑器
4. **内容注入** - 将 HTML 内容粘贴到编辑器中
5. **图片上传** - 用上传后的图片替换占位符
6. **保存草稿** - 在微信公众号后台保存文章为草稿

## 项目结构

```
post-to-wechat/
├── scripts/
│   ├── wechat-article.ts       # 主入口
│   ├── render-markdown.ts      # Markdown 渲染包装器
│   ├── html-meta.ts            # HTML 处理和元数据提取
│   ├── cdp.ts                  # Chrome DevTools Protocol 辅助函数
│   └── md-render/              # 内置 Markdown 渲染器
│       ├── md-render.single.cjs
│       └── README.md
├── references/
│   └── article-posting.md        # 详细工作流程文档
└── SKILL.md                    # AI 助手的 Skill 定义
```

## 渲染功能

内置的 `md-render` 渲染器支持：

- **基础 Markdown** - 标题、列表、引用、代码块、表格
- **GFM 扩展** - 任务列表、删除线、表格
- **代码高亮** - 带 Mac 风格窗口栏的语法高亮
- **Mermaid 图表** - 流程图、时序图等（渲染为 PNG）
- **数学公式** - 通过 MathJax/KaTeX 渲染 LaTeX 数学公式（渲染为 SVG）
- **外部链接** - 自动转换为脚注以兼容微信公众号
- **Emoji 支持** - 任务列表复选框转换为 emoji（✅ ❌）
- **自定义主题** - 多种内置 CSS 主题

有关渲染器特定的选项，请参阅 [`scripts/md-render/README.md`](./scripts/md-render/README.md)。

## Chrome 配置

该工具会维护一个持久的 Chrome 配置以保持微信登录状态：

- **默认位置**：`~/.post-to-wechat/chrome-profile/`
- **自定义配置**：使用 `--profile` 指定其他位置
- **会话持久化**：只需登录一次，后续发布可复用

## 故障排除

### 找不到 Chrome

如果 Chrome 未被自动检测到，请指定路径：

```bash
# macOS
--browser "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"

# Windows
--browser "C:\Program Files\Google\Chrome\Application\chrome.exe"

# Linux
--browser "/usr/bin/google-chrome"
```

### Mermaid/图片未渲染

确保已安装 Chrome。该工具使用 Puppeteer 渲染 Mermaid 图表和代码块装饰。

### 登录问题

如果微信公众号需要重新登录：
1. 删除 Chrome 配置目录
2. 再次运行工具并手动完成登录流程

## 限制

- **无 API 发布** - 仅使用浏览器自动化（无微信 API）
- **单账号** - 每次运行使用一个 Chrome 配置
- **仅草稿模式** - 创建草稿，需要手动提交发布

## 相关项目

- [md-render](../md-render) - 此工具使用的独立 Markdown 渲染器
- [WeMD](https://github.com/tenngoxars/WeMD) - 启发此渲染器的原始网页版微信 Markdown 编辑器

## 许可证

MIT

## 致谢

本项目使用 [WeMD](https://github.com/tenngoxars/WeMD) 的渲染管道进行 Markdown 到微信公众号 HTML 的转换。感谢 WeMD 团队的出色工作。
