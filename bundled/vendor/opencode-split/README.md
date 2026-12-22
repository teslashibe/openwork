# opencode-split

Work in several OpenCode sessions at once, on Desktop or in the terminal

Each pane has its own transcript, prompt box and session list. You can send a prompt in one pane while another session runs.

## Install

For the terminal, add the path to your checkout to `plugins` in `~/.config/opencode/cli.json`:

```json
{
  "$schema": "https://opencode.ai/v2/cli.json",
  "plugins": ["/absolute/path/to/opencode-split"]
}
```

To link a local checkout to Desktop, run these commands from the repository root:

```sh
mkdir -p ~/.config/opencode/plugins
ln -s "$PWD/gui" ~/.config/opencode/plugins/split-screen
```

Enable **Split Screen** in **Settings > Extensions > Plugins**. It uses `server-write` to manage sessions, change models and agents, send prompts and interrupt turns. Use **Reload** there after a code change. OpenCode may ask you to approve the updated files.

The terminal plugin requires OpenCode v2.5 or later. The Desktop plugin targets GUI contract 1.22.

## Desktop app

Run `/split` or press **⌘⌥S** on macOS (**Ctrl+Alt+S** on Windows and Linux). The first time you open Split, your chat stays on the left and one other session opens on the right. Split picks from open tabs first, then recent sessions. If there’s no other chat, you can start one by sending a prompt.

Split remembers the layout for each main chat. Choose **Single** or run `/split right` to return to one session on the right. If you’re upgrading from a two-column layout that repeated the main chat, Single keeps the other conversation.

| Command | Layout |
| --- | --- |
| `/split right`, `/split single` or `/split-single` | One session on the right |
| `/split columns` | Two panes side by side |
| `/split rows` | Two stacked panes |
| `/split quad` or `/split-quad` | Four panes in a 2×2 grid |
| `/split bottom` or `/split-bottom` | One session in the bottom dock |

Drag a divider to resize panes. Use the top bar to change layouts, toggle session lists or widen the panel. **Maximize pane** fills the panel with one chat. **Restore layout** brings the others back.

### Session header

Click the project name to see the folder, server and branch. Click the session title to rename it. Use **… → Switch session** to search open tabs and recent chats. The same menu lets you start a session, fork the current one or open it in a tab.

The context ring shows token usage and cost when available. Click it for the breakdown or to compact the session. **Session details** lists MCP servers, plugins and skills for that workspace.

In a grid, each pane has its own sidebar button. In a narrow pane, the list covers the chat until you pick a session. Look under **…** for actions that don’t fit in the header.

### Prompts and attachments

- Click the model name to search by model, provider or effort. Use **↑** and **↓** to select a result and **Enter** to apply it to that session
- Use **+** to choose an agent, attach files or a folder, or search the workspace. Drop files onto the prompt box or press **⌘U** (**Ctrl+U** on Windows and Linux) to attach files. For remote sessions, use workspace search
- Press **Enter** to send and **Shift+Enter** for a new line. During a turn, use **Queue** or **⌘Enter** (**Ctrl+Enter** on Windows and Linux) to send after the turn finishes. An empty prompt box shows **Stop** while the session runs

You can send attachments on their own. Switching sessions keeps the text and attachments in memory for that pane. If a send fails, the draft stays available for another attempt.

Hover over a message to copy it. Expand a group of tool calls to see the individual steps. Split shows up to 14 recent messages per pane. Use **Open in tab** for the full history or to answer a permission request or question.

Desktop’s plugin API ties its full composer and model picker to the main tab. Split builds the pane controls from Desktop’s UI components and sends changes to each session directly. Clipboard images and other plugins’ composer buttons are available in the main tab. To attach an image in Split, use **+** or drop the image file.

## Terminal TUI

### Open the split view

- `/split` from the prompt, or **Ctrl+X then Z**, or the command palette ("Split screen")
- `/split quad` opens four quadrants directly; `/split rows` stacks two panes; `/split columns` puts them side by side
- Opening from a session puts that session in a pane; running `/split` again inside the view cycles the layout

### Keys inside the split view

| Key | Action |
| --- | --- |
| `alt+1` … `alt+4` | Focus panes 1 through 4 |
| `alt+←/→/↑/↓` | Move focus between panes |
| `alt+l` | Cycle layout: columns → rows → quadrants |
| `alt+b` | Toggle the focused pane's session sidebar |
| `alt+s` | Pick a session for the focused pane (searchable dialog) |
| `alt+n` | New session in the focused pane |
| `alt+x` | Interrupt the focused pane's session |
| `alt+p` | Answer a permission request waiting in the focused pane |
| `alt+f` | Zoom the focused pane full-screen (press again to restore) |
| `alt+q` | Close the split and return to the focused pane's session |
| `escape` | Close the split when the input is empty |
| `PageUp` / `PageDown` | Scroll the focused pane's transcript |
| `Enter` | Send the focused pane's input |
| `Shift+Enter` | New line in the input |

Clicking a pane focuses it. Layout, pane assignments, and drafts persist across restarts.

### Notes

- Panes show root sessions of the current service; a pane with no session creates one on the first prompt you send
- Permission requests in pane sessions surface as a banner in the pane; answer with `alt+p`
- The transcript renders user messages, assistant markdown, and one-line tool summaries; reasoning blocks are hidden

## Development

```sh
cd ~/opencode-split
npx tsc --noEmit -p tsconfig.json       # TUI plugin
npx tsc --noEmit -p gui/tsconfig.json   # desktop plugin
npm test                               # Desktop tests with simulated host services (Node 24+)
```

The terminal entry is `src/tui.tsx`. Desktop loads `gui/init.ts` through `gui/plugin.toml`. The header, model picker, attachments and transcript live in separate modules under `gui/`. To try the terminal plugin in a scratch project without editing your config:

```sh
OPENCODE_CLI_CONFIG_CONTENT="{\"plugins\":[\"$PWD\"]}" opencode ~/some/scratch-dir
```
