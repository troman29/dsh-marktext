<p align="center">
  <img src="https://raw.githubusercontent.com/Roland0511/dsh-marktext/main/icon.svg" width="72" alt="dsh-marktext 图标">
</p>

<h1 align="center">dsh-marktext</h1>

<p align="center">
  <b>写 Markdown，所见即成品。</b><br/>
  把 MarkText 的编辑器内核搬进 DeepSeek Harness 右侧栏。
</p>

<p align="center">
  <a href="https://github.com/Roland0511/dsh-marktext/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/Roland0511/dsh-marktext?style=social"></a>
  <a href="https://opensource.org/licenses/MIT"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue"></a>
  <img alt="DSH 0.2.2-rc.5" src="https://img.shields.io/badge/DSH-0.2.2--rc.5-4d6bfe">
</p>

<p align="center">
  <a href="README.md">English</a> · <a href="README.zh.md"><b>简体中文</b></a>
</p>


**点开侧栏里的 `.md`，它就是排版好的成品**——标题、表格、公式、图表、图片，全都能就地编辑。改一句话、删一段，或者**选中想聊的那段，直接引用到对话里**。没有左右分屏，没有「源码 ↔ 预览」来回切。`⌘S` 保存，文件经版本校验写回磁盘，不会盖掉别人的修改。

> MarkText 是 Electron 桌面应用，本插件**没有搬运它的桌面壳**，只用它拆出来的编辑器内核（[`@muyajs/core`](https://www.npmjs.com/package/@muyajs/core) / muya，MIT），外面套一层 DSH 集成。全部本地运行。

## 为什么它手感不一样

- **✍️ 你编辑的是文档，不是源码。** Markdown 标记全程隐藏，标题、列表、表格、引用都是真实元素——想改表格就点单元格，不用去数那一排竖线。
- **💬 引用直接进对话。** 选中任意文字，点顶栏 **引用**，一段带上文件路径的 Markdown 引用块就追加进输入框草稿。不用重打一遍，也不用说「第二节第三个列表项」。
- **📊 公式和图表直接渲染。** KaTeX、Mermaid、Vega、PlantUML 随插件一起发，按需加载，**离线可用**，不依赖 CDN，也不用登录。
- **🖼️ 图片落在该在的位置。** `![](assets/diagram.png)` 按文档所在目录解析，在别处写的文档搬进来照样显示正常。
- **💾 保存这件事很无聊，但这正是它该有的样子。** 停手 2.5 秒自动保存，`⌘S` 立即保存；磁盘上的文件被别人改过，**侧栏会自动刷新成新内容**——除非你有还没保存的修改，那就弹冲突横幅让你决定，绝不静默覆盖。
- **🌗 长得就像 DSH。** 明暗跟随宿主，不会突然变成另一套皮肤。
- **⌨️ 手指不用重新学。** `⌘Z` / `⇧⌘Z` 撤销重做、`⌘S` 保存、`⌘F` 查找。

## 安装

在 DSH Web 的 **Plugins → Add plugin** 中选择本地 fork 目录。此 fork 面向 DSH Web 0.2.2-rc.5。

## 你会得到什么

| | |
|---|---|
| **任何 Markdown 都能开**<br/>`*.md`、`*.markdown`、`*.mdown`、`*.mkd` 在侧栏直接以编辑页签打开。 | **真正的编辑**<br/>表格、代码块、引用、任务列表都能直接操作，不是拿文本改来改去。 |
| **引用到对话**<br/>选中 → **引用** → 带出处路径的引用块落进输入框草稿。 | **文件策略**<br/>保存需要打开的会话。 |
| **公式与图表**<br/>KaTeX 行内/块级、Mermaid、Vega-Lite、PlantUML、Prism 高亮。 | **带版本校验的保存**<br/>乐观并发；没有未保存修改时外部改动自动刷新，否则暴露冲突而不是覆盖。 |
| **相对路径图片**<br/>按文档目录解析，走每个文档自己的令牌。 | **文件之间的链接**<br/>`[next](next.md)` 在另一个 MarkText 页签打开，而不是当纯文本。 |
| **原生快捷键**<br/>`⌘S` · `⌘Z` · `⇧⌘Z`，自动保存，顶栏有未保存小圆点。 | **跟随 DSH**<br/>明暗主题、语言、宿主自己的侧栏外观。 |

## 内部长什么样

```
DSH Web (React)
  lib/client.js  ── 侧栏页签类型 `marktext`（匹配 *.md）
      │             tab body = <iframe src="/dsh-marktext/renderer/<token>/index.html">
      │ postMessage（统一信封：__dshmkt）
      ▼
renderer/（独立 Vite 构建，内含 muya + mermaid）
      │ fetch
      ▼
lib/index.js（宿主侧插件）
  · /dsh-marktext/renderer/<token>/*   静态资源和文档目录内的位图
  · /dsh-marktext/api/open|save|stat   经 ctx.fs；保存必须带 baseVersion
  · 渲染器每 2 秒轮询 stat，别处改的文件不重开页签也能看到
```

编辑器放在 iframe 里是刻意的：muya 把 CSS 变量声明在 `:root` 上，浮动工具栏又挂在 `document.body` 上，内联进宿主会漏样式。iframe 把这些全隔开，跨边界的只有文档、刷新、主题和保存。

<details>
<summary>消息协议（v1）与文件策略</summary>

信封：`{ __dshmkt: true, dir: 'down' | 'up', type, content }`

| 方向 | type | content |
|---|---|---|
| down | `doc` | `{ path, displayPath, cwd, text, version, dark, locale }` |
| down | `saved` | `{ version }` |
| down | `save-error` | `{ code, message }` |
| down | `theme` | `{ dark }` |
| down | `chat-inserted` | `{ mode: 'draft' \| 'clipboard' \| 'none' }` |
| down | `pdf-error` | `{ code, message }` |
| up | `ready` | — |
| up | `dirty` | `{ dirty }` |
| up | `save` | `{ text, baseVersion }` |
| up | `reload` | — |
| up | `reloaded` | `{ path, version }` |
| up | `insert-chat` | `{ text }` |
| up | `open-external` | `{ href }` |

**引用怎么进对话。** 客户端先解析页签所属的 session，向 `ctx.conversation.input.for(sessionCtx)` 要输入框门面，再用 `setDraft` 把 `buildQuote(选区, 路径)` 追加到当前草稿后面——输入框自己的撤销栈还在，一次撤销就能退回去。宿主没有 conversation 服务时（老版本 DSH，或 profile 里没装对话插件），引用改放剪贴板，并在顶栏如实提示：功能降级，但不会消失。

**外部修改自动刷新。** 页签打开期间，渲染器每 2 秒向 `/dsh-marktext/api/stat` 问一次版本。版本变了且没有未保存修改时，它通过 `/api/open` 重新读盘、原地换掉编辑器内容（状态栏显示「已自动刷新」），再把新版本用 `reloaded` 上报给客户端，保证保存版本守卫同步。有未保存修改时绝不覆盖：弹冲突横幅，点「重新加载」才丢弃本地修改；文件被删除/移走时也会提示，并继续轮询等它回来。

**保存与文件策略。** DSH 验证 HTTP 请求。服务器按文档令牌找到会话，每次保存都解析当前文件策略，并通过 DSH 文件系统服务检查版本后写入。只读会话、已关闭的会话和版本冲突都拒绝保存。消息中的 `cwd` 字段承载文档令牌，并不指定目录。此 fork 不向宿主文件系统导出 PDF。

</details>

## 出问题怎么办

在已登录的 DSH Web 标签页中打开同源的 `/dsh-marktext/api/diag`，检查客户端注册状态。

## 常见问题

**这就是 MarkText 吗？** 不是。它是 MarkText 的编辑器内核（muya）套了 DSH 集成——没有 Electron，没有桌面壳，不用再装第二个 app。

**引用会进哪个对话？** 进这个页签所属 session 的草稿，不是你现在正在看的那个——从 A 会话打开的文件，在 B 会话里点引用，引用仍然落在 A，那是文件所属的会话。

**会不会把我的文件重排？** 它保存的是编辑器序列化出来的结果，标准 CommonMark/GFM。真正保护你的是版本守卫：文件在下面被改了，你得到的是冲突，不是静默重写。

**离线能用吗？** 能。所有资源、字体、图表引擎、语法高亮都随插件发布。

**会和其他 Markdown 插件打架吗？** 它和 `dsh-markdown-typora` 都在 `extension` 档抢 `*.md`，装一个就好。

**已知限制：** 相对图片限于文档目录内的位图。保存需要已打开的会话；独立绝对路径的文档仅可读取。文档大小上限为 8 MiB。

## 开发

```sh
npm install
npm run build:renderer            # 写出 renderer/（已入库；只有改 src/renderer 时才需要）
npm test                          # 宿主路由、版本守卫、目录穿越、来源围栏、客户端注册、引用格式化
```

## Star 曲线

<a href="https://www.star-history.com/?type=date&repos=Roland0511%2Fdsh-marktext">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=Roland0511/dsh-marktext&type=date&theme=dark&legend=top-left" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=Roland0511/dsh-marktext&type=date&legend=top-left" />
    <img alt="Star History Chart" src="https://api.star-history.com/chart?repos=Roland0511/dsh-marktext&type=date&legend=top-left" />
  </picture>
</a>

## 许可证

MIT —— 见 [LICENSE](LICENSE)。第三方组件与 MarkText 署名见 [NOTICE.md](NOTICE.md)。
