---
description: Check connected Slack workspaces and show how to sign into multiple Slack workspaces via browser or OAuth.
---

Check the current multi-workspace Slack MCP status and guide the user without ever asking them to paste Slack tokens (`xoxp-`, `xoxc-`, `xoxd-`, `xoxb-`) into chat.

1. Call `slack`'s `list_accounts` tool (via `execute` in Code Mode, searching namespace `slack`) and check `~/.config/opencode/bin/slack-workspace list` via `shell` (this command verifies accounts and never prints secret tokens).
2. Show the user which Slack workspaces are currently active.
3. Show the one-command browser login script they can run in their terminal to sign into all of their workspaces (`smore`, `aligned`, `trifetch`, etc.) with zero DevTools copy-pasting:
   ```bash
   ~/.config/opencode/bin/slack-workspace login smore aligned trifetch
   ```
   Explain what it does: opens an isolated Chrome window, captures & verifies each workspace as they sign in, opens a new sign-in tab for the next workspace automatically, saves to `~/.config/opencode/slack.env` (`0600`), and hot-reconnects OpenCode's `slack` MCP server with no restart.
4. Mention that for permanent `xoxp-` User OAuth tokens on owned workspaces, they can also run `~/.config/opencode/bin/slack-workspace manifest` followed by `~/.config/opencode/bin/slack-workspace add <alias>`.
5. Note the active safety rules: read/search tools run automatically, every post/edit/reaction/draft/upload tool triggers an OpenCode confirmation prompt (`ask`), and multi-workspace writes always require an explicit `account`.
