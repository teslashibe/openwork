# opencode-artifact-viewer

[![npm version](https://img.shields.io/npm/v/opencode-artifact-viewer)](https://www.npmjs.com/package/opencode-artifact-viewer)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

OpenCode v2 artifact viewer, editor, reviewer, and Claude Desktop bridge for OpenCode Desktop (Rune), the terminal UI, and the OpenCode server

- **OpenCode Desktop (Rune) GUI plugin** (`./gui-experimental` -> `gui/plugin.toml`, contract `1.22`) with an `Artifacts` side panel, a collapsible left-sidebar section (`sidebar.section`), a composer pill, live HTML/Markdown/Code preview, inline editing (`Cmd/Ctrl+S`), comment threads, and version rollback
- **Claude Desktop Cowork compatibility and two-way sync** (`src/claude-bridge.ts`, `src/claude-sync.ts`, `src/server.ts`) reading and writing `<CoworkRoot>/Artifacts/<slug>/index.html` with `<script type="application/json" id="cowork-artifact-meta">`, `versions/<timestamp>.html` snapshots, `artifacts.json` manifests, and a client-side `window.cowork` bridge (`askClaude`, `callMcpTool`, `runScheduledTask`, `sendComment`)
- **Auto-hiding TUI Artifact Sidebar** in OpenCode's right sidebar (`sidebar.content`) that stays hidden when a session has zero artifacts
- **Fullscreen TUI Viewer Panel** (`[ Viewer | Tree ]`) with formatted Markdown, syntax-highlighted code/JSON with line numbers, inline quote/line comments (`c`, `C`, `S`), and two-way `$EDITOR` editing (`e`) that saves changes back to the artifact
- **External Reviewers**: one-key handoff to [`plannotator`](https://github.com/backnotprop/plannotator) (`o`), `$EDITOR` (`e`), or browser (`b`), routing review feedback straight back to the active session
- **Live SSE updates** on `artifact.updated` and subagent-to-root session resolution

![Viewer Panel](./docs/assets/viewer-panel.png)

### Artifact Sidebar

![Artifact Sidebar](./docs/assets/artifact-sidebar.png)

## Requirements

- **OpenCode v2** (`>= 2.2.4`, Desktop Rune `>= 2.6.0` for GUI panel, bundled **OpenTUI `>= 0.6.6`** for TUI)
- `"experimental": { "artifacts": true }` enabled in `opencode.json`
- Optional: [`plannotator`](https://github.com/backnotprop/plannotator) on `PATH` for interactive line-level Markdown/Mermaid review (`o` in TUI)

## Installation

Add `"opencode-artifact-viewer"` (or a local checkout path) to `plugins` and enable experimental artifacts in `~/.config/opencode/opencode.json`:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "experimental": {
    "artifacts": true
  },
  "plugins": [
    "opencode-artifact-viewer"
  ]
}
```

For TUI-only configuration in `~/.config/opencode/cli.json`:

```json
{
  "plugins": [
    "opencode-artifact-viewer"
  ]
}
```

## Configuration

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `sidebar` | `boolean` | `true` | Mount the TUI **Artifact Sidebar** in `sidebar.content`. |
| `feedbackMode` | `"prompt" \| "clipboard"` | `"prompt"` | Send **Review Feedback** as a session prompt or copy to clipboard. |
| `plannotator` | `string \| false` | `"plannotator"` | Executable name/path for `plannotator`, or `false` to disable integration. |
| `slash` | `string` | `"artifact"` | Slash command name (leading `/` stripped). |
| `claudeArtifactsDir` | `string` | auto-discovered | Directory for Claude Desktop Cowork artifacts (`~/Claude/Artifacts`, `~/Library/Application Support/Claude/cowork-managed/Artifacts`, or `<workspace>/.claude/artifacts`). |
| `claudeDefault` | `boolean` | `false` | Set `"claude"` as the default artifact provider on the server. |

## Usage

### OpenCode Desktop (Rune)

- Press `Cmd/Ctrl+Shift+A`, click the `Artifacts · N` pill above the composer, click an item in the left sidebar's **Artifacts** section, or run `/artifact [query]` to open the **Artifacts** side panel.
- Switch between **Preview**, **Code**, **Edit**, **Comments**, and **Versions** in the panel header.
- In **Preview** mode, Markdown renders natively on the GPU (`ui.markdown`) and HTML renders inside an isolated `ui.embed` surface with a `window.cowork` bridge (`askClaude`, `sendComment`, text-selection capture).
- In **Edit** mode, edit the artifact source with line numbers and press `Cmd/Ctrl+S` (or click **Save & Sync**) to update the OpenCode artifact and write a versioned snapshot to `.claude/artifacts/<slug>/`.
- In **Comments** mode, add review comments (anchored to selected quotes when present) and click **Send to Session** to attach a structured review note and prompt the active session to update the artifact in place.
- Run `/artifact-sync` or click the sync button to synchronize `.claude/artifacts` with the current project's artifacts.

### Terminal UI Keybindings

| Key | Action |
| --- | --- |
| `Tab` | Switch focus between viewer pane and right-hand tree |
| `j` / `k`, `Down` / `Up` | Scroll viewer content or move cursor in tree |
| `Enter` / `Space` | Expand/collapse multi-file artifact or select entry in tree |
| `c` | Add an inline comment (uses current mouse selection if highlighted) |
| `C` (`Shift+c`) | Inspect and delete queued comments on the active artifact |
| `S` (`Shift+s`) | Send all queued comments to the active session and close |
| `e` | Open active text/Markdown entry in `$VISUAL` / `$EDITOR` and save edits back to the artifact |
| `o` | Open active text/Markdown entry in `plannotator` |
| `b` | Open active artifact URL in default browser |
| `f` | Toggle right-hand artifact tree (full-width view) |
| `a` | Toggle **Session Scope** (`Current Session` / `All Project Artifacts`) |
| `m` | Toggle formatted Markdown vs. raw source with line numbers |
| `r` | Refresh artifact list and active content |
| `Esc` / `q` | Close **Viewer Panel** (prompts to send queued comments if any exist) |

## Architecture and Docs

- [docs/claude-desktop-artifacts.md](./docs/claude-desktop-artifacts.md): clean-room specification of Claude Desktop's artifact formats, version history, and preload bridges
- [SPEC.md](./SPEC.md): design spec, user stories, and testing seams
- [GLOSSARY.md](./GLOSSARY.md): domain terminology
- [docs/adr/0001-experimental-artifacts-protocol-only.md](./docs/adr/0001-experimental-artifacts-protocol-only.md): protocol-only boundary ADR

## Development

```bash
bun install
bun run check        # Run 69-test suite + TypeScript typecheck
bun run build        # Build dist/tui.js + dist/build-info.json
```

## License

[MIT](./LICENSE)
