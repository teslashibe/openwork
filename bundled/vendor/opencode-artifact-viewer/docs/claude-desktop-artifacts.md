# Claude Desktop artifact architecture and OpenCode bridge

Clean-room specification of Claude Desktop's local and cloud artifact subsystems and how `opencode-artifact-viewer` maps them into OpenCode

## Overview

Claude Desktop (version 19.39161.4) ships two artifact runtimes inside `app.asar` and `ion-dist.asar`. The first is the local Cowork artifact manager (`CoworkArtifacts`), which stores self-contained HTML pages and version snapshots on disk. The second is the frame shell (`cowork-artifact://shell` and `resources/frame/shell/frame-shell.html`), which hosts cloud and typed artifacts (`design`, `slides`, `docs`, `sheets`) inside a sandboxed Electron `WebContentsView`.

`opencode-artifact-viewer` implements the local Cowork disk format, version history, comment threads, and preload bridge (`window.cowork`) across all three OpenCode v2 plugin surfaces:

- Server (`exports["."]`, `src/server.ts`): registers the `claude` artifact provider on `ctx.experimental.artifact` and syncs `.claude/artifacts` and `~/Claude/Artifacts` with `/api/experimental/artifacts`.
- Desktop GUI (`exports["./gui-experimental"]`, `gui/plugin.toml`): adds an `Artifacts` side panel, a collapsible `sidebar.section` slot, a composer pill, live HTML/Markdown/Code preview, an inline code editor with `Cmd/Ctrl+S` save and sync, comment threads, and version rollback for OpenCode Desktop (Rune, contract `1.22`).
- Terminal UI (`exports["./tui"]`, `dist/tui.js`): adds the `sidebar.content` tree and fullscreen viewer panel with `$EDITOR` two-way save, `plannotator` review, and inline comments.

## On-disk layout of Cowork artifacts

Claude Desktop resolves its local Cowork files root in this order:

1. `~/Library/Application Support/Claude/cowork-managed` when `.migrated.json` is present
2. The user's configured `coworkUserFilesPath`
3. `~/Claude` or `~/Documents/Claude`
4. `~/Library/Application Support/Claude/cowork-user-files`

Under that root, artifacts live in `Artifacts/<slug>/`:

```text
<CoworkRoot>/Artifacts/
├── <slug>/
│   ├── index.html
│   ├── versions/
│   │   ├── 1766240000000.html
│   │   └── 1766240050000.html
│   ├── thumbnail.png
│   └── comments.json
└── artifacts.json
```

 Claude Desktop also maintains per-account manifests at `~/Library/Application Support/Claude/local-agent-mode-sessions/<accountUuid>/<orgUuid>/artifacts.json`.

### Metadata script header

Every `index.html` written by `CoworkArtifacts` starts with a JSON metadata script tag placed immediately after `<!DOCTYPE html>` (or at byte 0 if no doctype is present):

```html
<!DOCTYPE html>
<script type="application/json" id="cowork-artifact-meta">
{
  "name": "Deploy Dashboard",
  "description": "Weekly deploy failure breakdown",
  "mcpTools": ["mcp__github__list_prs"],
  "mcpServerNames": ["github"],
  "schemaVersion": 1
}
</script>
```

When serving `cowork-artifact://local/<slug>/index.html`, Claude Desktop strips the `<script id="cowork-artifact-meta">` block, computes SHA-256 CSP script hashes when safe, and rewrites known CDN URLs (`chart.js@4.5.0`, `gridjs@5.0.2`, `mermaid@11.17.2`) to offline copies in `resources/artifact-libs/`.

### Version history

Before overwriting `<slug>/index.html` on an update, `CoworkArtifacts.updateLocked` copies the existing `index.html` to `<slug>/versions/<timestamp>.html` and appends `<timestamp>` to the manifest entry's `versions` array. Up to 100 snapshots are kept per artifact, and older snapshots are deleted from `versions/`.

## Preload bridges and IPC channels

Claude Desktop injects three preload scripts into artifact views:

| Script | Target view | Exposed API or IPC |
| --- | --- | --- |
| `coworkArtifact.js` | `cowork-artifact://local/<slug>/...` | `window.cowork = { callMcpTool(tool, args), askClaude(prompt, opts), runScheduledTask(id) }` |
| `artifactShell.js` | `cowork-artifact://shell` | `ArtifactShellTransport`: `hello`, `sendComment(uuid, text, images)`, `handPageSend(uuid, send)`, `reportWork`, `reportHeader`, `onSetClaudeActivity`, `onSetCommentsTaken` |
| `artifactAppWindow.js` | Popout app windows | `desktop_port` `MessageChannel` RPC (`fs`, `os`, `shell`, `window`, `notification`, `screen`, `install`) and `artifact-app:drag-regions` |

In OpenCode Desktop, `gui/init.js` and `src/claude-bridge.ts` inject a compatible `window.cowork` shim (`askClaude`, `callMcpTool`, `runScheduledTask`, `sendComment`) and a text-selection listener into HTML previews rendered through `ui.embed`. Calls from inside the preview forward over `window.opencode.postMessage` to `Embeds.Message`, where the plugin attaches review notes or sends prompts to the active OpenCode session.
