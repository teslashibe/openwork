---
description: List shared sessions in your team’s private repository
---

Call `smore_team_sessions` and display the shared sessions table clearly.

Optional filter from the user:

```text
$ARGUMENTS
```

- If `$ARGUMENTS` starts with `@`, pass the GitHub username without the `@` as `owner`.
- Otherwise, if `$ARGUMENTS` is non-empty, pass it as `query`.
- Remind the user they can import any listed session into their local OpenCode sidebar with `/pull-session <sessionID>`.
