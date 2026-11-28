<p align="center">
  <img src="https://raw.githubusercontent.com/Roland0511/dsh-marktext/main/icon.svg" width="72" alt="dsh-marktext icon">
</p>

<h1 align="center">dsh-marktext</h1>

<p align="center">
  <b>Write Markdown the way it will look.</b><br/>
  MarkText's editor engine, living in the DeepSeek Harness right sidebar.
</p>

<p align="center">
  <a href="https://github.com/Roland0511/dsh-marktext/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/Roland0511/dsh-marktext?style=social"></a>
  <a href="https://opensource.org/licenses/MIT"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue"></a>
  <img alt="DSH 0.2.2-rc.5" src="https://img.shields.io/badge/DSH-0.2.2--rc.5-4d6bfe">
</p>

<p align="center">
  <a href="README.md"><b>English</b></a> · <a href="README.zh.md">简体中文</a>
</p>


**Click a `.md` and it opens as the document it will become** — headings, tables, math, diagrams and images, all editable where they stand. Fix a sentence, delete a paragraph, or **select the part you want to talk about and quote it into the chat**. No split pane, no source-and-preview dance. `⌘S` saves through a version guard, so you never overwrite someone else's edit.

> MarkText is an Electron desktop app. This plugin doesn't ship its shell — it takes the editor core MarkText extracts ([`@muyajs/core`](https://www.npmjs.com/package/@muyajs/core) / muya, MIT) and adds only the DSH integration. Everything runs locally.

## Why it feels different

- **✍️ You edit the document, not the source.** Markdown markers stay hidden; headings, lists, tables and quotes are real elements. Put the caret in a table cell and fix the cell, not a row of pipes.
- **💬 Quote straight into the chat.** Select any text, hit **Quote** in the toolbar, and a Markdown blockquote — with the file path on top — is appended to the composer draft. No retyping, no "the third bullet under section 2".
- **📊 Diagrams and math just render.** KaTeX, Mermaid, Vega and PlantUML ship with the plugin and load on demand — offline, no CDN, no account.
- **🖼️ Images land where you expect.** `![](assets/diagram.png)` resolves against the document's own folder, so docs written in your editor look right here.
- **💾 Saving is boring, in the best way.** Autosave 2.5 s after you stop typing; `⌘S` saves immediately. A file changed on disk **reloads itself in the sidebar** — unless you have unsaved edits, in which case you get a conflict banner instead of a silent overwrite.
- **🌗 It looks like DSH.** Light and dark follow the host, and the editor never adopts a foreign theme.
- **⌨️ Your fingers already know it.** `⌘Z` / `⇧⌘Z` undo and redo, `⌘S` saves, `⌘F` finds — nothing to relearn.

## Install

In DSH Web, open **Plugins → Add plugin** and select a local checkout of this fork. This fork targets DSH Web 0.2.2-rc.5.

## What you get

| | |
|---|---|
| **Open any Markdown**<br/>`*.md`, `*.markdown`, `*.mdown`, `*.mkd` in the sidebar open in an editing tab. | **Real editing**<br/>Tables, code blocks, quotes, task lists — direct manipulation, not text surgery. |
| **Quote into the chat**<br/>Select → **Quote** → a blockquote with its source path lands in the composer draft. | **File policy**<br/>Saving requires an open session. |
| **Math & diagrams**<br/>KaTeX inline/block, Mermaid, Vega-Lite, PlantUML, Prism highlighting. | **Version-guarded saves**<br/>Optimistic concurrency; external edits auto-reload when clean, otherwise conflicts surface instead of clobbering. |
| **Relative images**<br/>Resolved against the document folder through a per-document token. | **Links between files**<br/>`[next](next.md)` opens in another MarkText tab, not as raw text. |
| **Native shortcuts**<br/>`⌘S` · `⌘Z` · `⇧⌘Z`, autosave, and a dirty-state dot in the toolbar. | **Follows DSH**<br/>Light/dark theme, locale, and the host's own sidebar chrome. |

## Under the hood

```
DSH Web (React)
  lib/client.js  ── sidebar tab kind `marktext` (patterns: *.md)
      │             tab body = <iframe src="/dsh-marktext/renderer/<token>/index.html">
      │ postMessage (single envelope: __dshmkt)
      ▼
renderer/ (standalone Vite build, contains muya + mermaid)
      │ fetch
      ▼
lib/index.js (host plugin)
  · /dsh-marktext/renderer/<token>/*   bundled assets and raster images within the document folder
  · /dsh-marktext/api/open|save|stat   through ctx.fs; save requires baseVersion
  · the renderer polls stat every 2 s, so edits made elsewhere show up without reopening the tab
```

The editor runs in an iframe on purpose: muya declares its CSS variables on `:root` and appends floating toolbars to `document.body`, so inlining it would leak styles into the host. The iframe isolates all of that; only document, refresh, theme and save calls cross the boundary.

<details>
<summary>Message protocol (v1) and file policy</summary>

Envelope: `{ __dshmkt: true, dir: 'down' | 'up', type, content }`

| Direction | type | content |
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

**Quoting into the chat.** The client resolves the tab's session, asks `ctx.conversation.input.for(sessionCtx)` for the composer facade, and appends `buildQuote(selection, path)` to the current draft with `setDraft`. The composer keeps its own history, so the quote is one undo step away. If the host doesn't expose the conversation service (older DSH, or a profile without the conversation plugin), the quote goes to the clipboard instead and the toolbar says so — the feature degrades, it doesn't disappear.

**Live reload.** The renderer polls `/dsh-marktext/api/stat` every 2 s while the tab is open. When the version changes and there is nothing unsaved, it re-reads the document through `/api/open` and swaps the content in place (status: *reloaded*), then reports the fresh version up as `reloaded` so the client's save guard stays in sync. With unsaved edits it never touches the buffer: a conflict banner offers *reload* (discarding local changes) instead. If the file disappears, the banner says so and the poll keeps watching for it to come back.

**Saving and file policy.** DSH authenticates each request. The document token binds a save to the file and session opened by the editor. Each save applies the current session file policy and checks the file version through the DSH filesystem. A read-only or closed session, or a changed file version, prevents saving. The renderer’s `cwd` field carries the document token, not a directory. This fork does not export PDF to the host filesystem.

</details>

## Troubleshooting

Open `/dsh-marktext/api/diag` on the same origin in an authenticated DSH Web tab to check client registration.

## FAQ

**Is this the MarkText app?** No. It's MarkText's editor core (muya) wrapped for DSH — no Electron, no desktop shell, no second app to install.

**Where does a quote go?** Into the composer draft of the tab's own session, not the one in front of you — open a file from session A while working in session B and the quote still lands in A, the session that file belongs to.

**Will it reformat my file?** It saves what the editor serializes, which is standard CommonMark/GFM. The version guard is what protects you: if the file changed underneath, you get a conflict, not a silent rewrite.

**Does it work offline?** Yes — every asset, font, diagram engine and syntax highlighter ships with the plugin.

**Does it fight with other Markdown plugins?** Both it and `dsh-markdown-typora` claim `*.md` in the `extension` band, so install one of them, not both.

**Known limits:** Relative images must be raster images within the document directory. Saving requires an open session; an absolute-path tab without a session is read-only. Markdown is limited to 8 MiB.

## Development

```sh
npm install
npm run build:renderer            # writes renderer/ (committed; only needed when src/renderer changes)
npm test                          # host routes, version guard, traversal, origin fence, client registration, quote formatting
```

## Star history

<a href="https://www.star-history.com/?type=date&repos=Roland0511%2Fdsh-marktext">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=Roland0511/dsh-marktext&type=date&theme=dark&legend=top-left" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=Roland0511/dsh-marktext&type=date&legend=top-left" />
    <img alt="Star History Chart" src="https://api.star-history.com/chart?repos=Roland0511/dsh-marktext&type=date&legend=top-left" />
  </picture>
</a>

## License

MIT — see [LICENSE](LICENSE). Third-party components and MarkText attribution: [NOTICE.md](NOTICE.md).
