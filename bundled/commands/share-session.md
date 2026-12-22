---
description: Share the current session with your team through a private GitHub repository
---

Check that the user wants to share this session with everyone who can read the private repository configured in `SMORE_SESSIONS_REPO`. Call `smore_share_session` once on confirmation. Automatic redaction can miss sensitive information.

Optional arguments from the user:

```text
$ARGUMENTS
```

Rules:

- If `$ARGUMENTS` starts with `ses_` (or a session ID token followed by optional text), pass that token as `sessionID` and any remaining text as `note`.
- Otherwise omit `sessionID` (so the current session is shared) and pass non-empty `$ARGUMENTS` as `note`.
- Report the session title, session ID, push status, and a one-line Slack handoff command (`/pull-session <sessionID>`) the user can send to their teammate.
