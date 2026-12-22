# Spec: `opencode-artifact-viewer` — Generic OpenCode v2 TUI Artifact Viewer

**Status:** Implemented (v0.1.0)
**Glossary:** [GLOSSARY.md](GLOSSARY.md)
**ADRs:** [0001-experimental-artifacts-protocol-only.md](docs/adr/0001-experimental-artifacts-protocol-only.md)

---

## Problem Statement

When using OpenCode TUI with an ACP bridge or any OpenCode server that publishes artifacts through `/api/experimental/artifacts`, there is no built-in TUI surface to browse, read, or review session deliverables. OpenCode's `/api/experimental/artifacts` routes are consumed by OpenCode Desktop, not the TUI, and typing `/artifact` in the TUI sends literal text to the agent as a wasted prompt.

---

## Solution

`opencode-artifact-viewer` is a standalone, generic OpenCode v2 TUI plugin that consumes OpenCode's official `/api/experimental/artifacts` endpoints and `artifact.updated` SSE events with **zero changes to `opencode`**:

- A compact, auto-hiding **Artifact Sidebar** tree in OpenCode's right sidebar while chatting (`[ Chat | Sidebar ]`).
- A fullscreen **Viewer Panel** (`[ Viewer (left) | Tree (right) ]`) opened by clicking any sidebar item or running `/artifact [name]`, with `f` toggling a distraction-free full-width viewer (no tree), `a` toggling **Session Scope**, and `o` / `b` / `e` invoking **External Reviewers** (`plannotator`, browser, `$EDITOR`) that route **Review Feedback** back to the active session.

Any server or ACP bridge implementing the `/api/experimental/artifacts` endpoints (`providers`, `list`, `get`, `view`) and `artifact.updated` SSE events works out of the box.

---

## User Stories

1. As an OpenCode TUI user, I want to see a compact foldable **Artifact Sidebar** tree in the right sidebar whenever my session has **Artifacts**, so that I know deliverables exist without running a command.
2. As an OpenCode TUI user, I want the **Artifact Sidebar** to hide itself automatically when the active **Session Scope** has zero **Artifacts**, and to show a `Session / All` toggle on its header when visible, so that empty sessions have zero visual clutter while switching back to **Current Session** is always one click away.
3. As an OpenCode TUI user, I want to click any **Artifact** or **Artifact Entry** in the **Artifact Sidebar**, so that it opens immediately in the **Viewer Panel**.
4. As an OpenCode TUI user, I want to run `/artifact` with no arguments, so that the **Viewer Panel** opens directly on the most recently updated **Artifact** in my session.
5. As an OpenCode TUI user, I want to run `/artifact <name>`, so that the **Viewer Panel** jumps directly to the matching **Artifact** (substring match on title or entry path).
6. As an OpenCode TUI user, I want `/artifact` to still open the fullscreen **Viewer Panel** with an empty-state prompt when my session has no **Artifacts** (and show an informational toast when `<name>` matches nothing, falling back to the latest **Artifact** when artifacts exist), so that I can press `a` for **All Project Artifacts** without burning an LLM turn.
7. As an OpenCode TUI user, I want `/artifact` available in the command palette with no default global keybinding (user-bindable in `cli.json`), so that it never hijacks OpenCode's built-in `Ctrl+R` (`session.rename`).
8. As an OpenCode TUI user, I want the **Viewer Panel** to open fullscreen with the reading pane on the left and the collapsible **Artifact** tree on the right, so that I can browse and read long documents comfortably.
9. As an OpenCode TUI user, I want to press `f` inside the **Viewer Panel** to toggle a full-width viewer with the tree hidden, so that I can read wide tables, diffs, or diagrams without distraction.
10. As an OpenCode TUI user, I want to press `Esc` or `q` inside the **Viewer Panel** to return to `[ Chat | Sidebar ]`, so that switching between reading and chatting is instantaneous.
11. As an OpenCode TUI user, I want **Artifacts** grouped by **Artifact Group** (`provider`), with the group header hidden when only one provider exists, so that primary deliverables and scratch files stay cleanly separated.
12. As an OpenCode TUI user, I want single-file **Artifacts** to render as direct selectable rows and multi-file **Artifacts** (such as HTML bundles) to expand into their **Artifact Entries** (auto-selecting the primary `entry`), so that both single-file and multi-file **Artifacts** work seamlessly.
13. As an OpenCode TUI user, I want **Session Scope** to default to **Current Session** (resolving subagent child sessions to their root session), so that I see my active conversation's deliverables even while inspecting a subagent tab.
14. As an OpenCode TUI user, I want to toggle **Session Scope** between **Current Session** and **All Project Artifacts** via `a` or the `Session / All` header control in both the **Artifact Sidebar** and the **Viewer Panel**'s right-hand tree (without a redundant scope badge in the **Viewer Panel** top bar), so that scope is always visible and switchable in either panel.
15. As an OpenCode TUI user, I want Markdown **Artifact Entries** to render as formatted Markdown with `m` toggling raw Markdown source (with line numbers), so that plans and reports are pleasant to read and easy to inspect verbatim.
16. As an OpenCode TUI user, I want code, JSON, and plain-text **Artifact Entries** to render with syntax highlighting and line numbers, so that generated scripts and configs are readable inside the TUI.
17. As an OpenCode TUI user, I want HTML **Artifact Entries** to show raw source with a `"HTML artifact — press b to open in browser"` banner, and binary/image **Artifact Entries** to show a metadata card (name, MIME type, provider, updated time, size, URL) with a `"Press b to open in browser"` hint, so that non-text deliverables never render as garbled bytes.
18. As an OpenCode TUI user, I want to press `b` to open the active **Artifact**'s `url` in my browser, so that interactive HTML reports and images open natively.
19. As an OpenCode TUI user, I want to press `o` on a text/Markdown **Artifact Entry** to open it in `plannotator` (when installed on `PATH`), so that I can read Mermaid diagrams and leave line-level inline annotations.
20. As an OpenCode TUI user, I want **Review Feedback** (comments or Request Changes) from `plannotator` to be sent automatically to my active session as a prompt (or copied to clipboard if configured via `feedbackMode: "clipboard"`), so that the agent immediately acts on my review without manual copy-paste.
21. As an OpenCode TUI user, I want approving an **Artifact** in `plannotator` with no comments to show an `"Approved <title>"` toast without sending an unnecessary prompt, so that clean approvals don't waste a turn.
22. As an OpenCode TUI user, I want to press `e` to open a temporary copy of the active **Artifact Entry** in `$EDITOR`, so that I can use my preferred editor/pager when desired.
23. As an OpenCode TUI user, I want both the **Artifact Sidebar** and **Viewer Panel** to refresh automatically when `artifact.updated` SSE events arrive, so that newly generated or edited **Artifacts** appear immediately.
24. As a remote OpenCode `--server` user, I want `opencode-artifact-viewer` (including `plannotator` and `$EDITOR` via fetched temp files) to work without reading any server-local filesystem paths, so that remote/SSH sessions behave identically to local ones.
25. As an OpenCode TUI user, I want all plugin configuration to live in OpenCode v2's standard `cli.json` plugin `options` (`sidebar`, `feedbackMode`, `plannotator`, `slash`), so that there are no extra dotfiles to manage.

---

## Implementation Decisions

1. **Protocol Contract (ADR 0001):**
   - `opencode-artifact-viewer` is a standalone, generic OpenCode v2 (`>=2.2.4`) TUI plugin using Bun, TypeScript, and Solid/OpenTUI.
   - It communicates exclusively through OpenCode's `/api/experimental/artifacts` endpoints (`list`, `get`, `view`), `artifact.updated` SSE events, and `session.prompt` — zero coupling to server storage layout.

2. **Plugin Architecture (`opencode-artifact-viewer`):**
   - **Data & Store module (`src/store.ts`, `src/tree.ts`):** Wraps `experimental.artifacts.list`, `get`, and `view`; maintains per-session reactive cache invalidated by `artifact.updated` SSE; resolves child sessions to root session via `data.session.root(sessionID)`; builds the grouped tree (`Artifact Group` → `Artifact` → `Artifact Entry` for multi-file artifacts) sorted newest-updated first.
   - **Options module (`src/options.ts`):** Reads `context.options` with defaults: `sidebar: true`, `feedbackMode: "prompt"`, `plannotator: "plannotator"` (or `false`), `slash: "artifact"`.
   - **Sidebar module (`src/sidebar.tsx`):** Renders a compact, foldable **Artifact Sidebar** tree in `sidebar.content` with an inline `Session / All` header toggle when `sidebar !== false` and count > 0 in the active **Session Scope**; clicking any row sets the selected artifact/entry and opens the fullscreen **Viewer Panel**.
   - **Command module (`src/commands.ts`):** Registers a single slash command (default `/artifact`, `arguments: true`, no alias) + command palette entry with `bind: false`. Empty args select the latest artifact; non-empty args match title or entry path.
   - **Viewer Panel module (`src/viewer-panel.tsx`, `src/content-view.tsx`, `src/tree-view.tsx`):** Opens with `presentation: "fullscreen"`. Default layout is `[ Viewer (left) | Tree (right) ]` with an inline `Session / All` header toggle on the right-hand tree and `[provider]` in the top-right bar; `f` toggles full-width viewer (no tree); `a` toggles **Session Scope**; `m` toggles raw Markdown; `o` / `b` / `e` invoke **External Reviewers**; `r` refreshes; `Esc` / `q` closes the panel.
   - **External Reviewer module (`src/reviewers.ts`):** Auto-detects `plannotator` on `PATH`; exports the selected **Artifact Entry** into a scoped temp directory preserving filename, spawns `plannotator annotate <tmpFile> --gate --json`, parses JSON output (`nothingToSend` / `approved` vs annotations/feedback), cleans up temp directory in `finally`, and delivers **Review Feedback** via `session.prompt` or clipboard.

---

## Testing Decisions

### Primary Testing Seam (`Plugin.Context` Fake Seam)

- Test the plugin end-to-end through a lightweight fake `Plugin.Context` (`tests/helpers/fake-context.ts`) stubbing `client.experimental.artifacts.{list,get,view}`, `client.session.prompt`, `data.on`, `data.session.root`, `ui.panel`, `ui.toast`, `keymap.layer`, `options`, and injectable OS/process/clipboard dependencies for `plannotator`/`$EDITOR`/`openUrl`.
- Tests assert external behavior: rendering and selection for 0/1/N single-file and multi-file artifacts, `/artifact` and `/artifact <query>` selection, `f` zen toggle, `a` scope toggle, `artifact.updated` SSE refresh, and exact `session.prompt` / toast / temp-dir cleanup behavior on `plannotator` approve vs. feedback.

---

## Out of Scope

- OpenCode v1 compatibility shims.
- Local workspace file browsing outside `/api/experimental/artifacts`.
- Split-mode `[ Chat | Viewer ]` layout inside `session.panel`.
- Multi-file folder review (`Shift+O`) in `plannotator` (deferred past v1).
- Creating, editing, or deleting artifacts (`POST`/`PATCH`/`DELETE /api/experimental/artifacts`) from the TUI plugin.
