---
description: Import a teammate's shared session from teslashibe/opencode-sessions into your local OpenCode sidebar.
---

Requested session argument:

```text
$ARGUMENTS
```

- If `$ARGUMENTS` is empty, call `smore_team_sessions` with `{ "limit": 10 }`, show the latest shared sessions, and ask which session ID to pull.
- Otherwise pass the first token of `$ARGUMENTS` as `sessionID` (and an optional `--dir <path>` or second path token as `directory`) to `smore_pull_session`.
- Report the imported session title, original author, local directory, and how to open it from the OpenCode Desktop or TUI sidebar.
