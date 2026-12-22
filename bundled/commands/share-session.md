---
description: Export, sanitize, scrub secrets, and push the current OpenCode session to teslashibe/opencode-sessions.
---

Call `smore_share_session` once to share the current OpenCode session with the S'more team.

Optional arguments from the user:

```text
$ARGUMENTS
```

Rules:

- If `$ARGUMENTS` starts with `ses_` (or a session ID token followed by optional text), pass that token as `sessionID` and any remaining text as `note`.
- Otherwise omit `sessionID` (so the current session is shared) and pass non-empty `$ARGUMENTS` as `note`.
- Report the session title, session ID, push status, and a one-line Slack handoff command (`/pull-session <sessionID>`) the user can send to their teammate.
