---
description: Pull and list shared team sessions from teslashibe/opencode-sessions.
---

Call `smore_team_sessions` and display the shared sessions table clearly.

Optional filter from the user:

```text
$ARGUMENTS
```

- If `$ARGUMENTS` matches a GitHub username (`teslashibe` or `crungjuice`), pass it as `owner`.
- Otherwise, if `$ARGUMENTS` is non-empty, pass it as `query`.
- Remind the user they can import any listed session into their local OpenCode sidebar with `/pull-session <sessionID>`.
