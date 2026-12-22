# Consume Only OpenCode's `/api/experimental/artifacts` Protocol

`opencode-artifact-viewer` fetches all artifact lists, file contents, binary assets, and live updates exclusively through OpenCode's `/api/experimental/artifacts` HTTP endpoints and `artifact.updated` SSE events — never by reading local filesystem paths (such as `~/.gemini/antigravity-cli/brain/` or `~/.opencode-acp-client/sessions.json`).

## Considered Options

- **Read local agent/bridge directories directly from the plugin**: Zero bridge changes for local `agy` sessions, but couples the plugin to `opencode-acp-client` internals, breaks over remote `--server` / SSH, and cannot work with native OpenCode server artifacts.
- **Custom bridge-only endpoints**: Decouples from disk layout, but invents a proprietary API that only one ACP bridge implements.
- **Official `/api/experimental/artifacts` contract (chosen)**: Already typed in `@opencode/client` and supported by native OpenCode servers; any ACP bridge (such as `opencode-acp-client`) can implement the same endpoints, making the plugin 100% agent-agnostic and remote-safe.

## Consequences

- `opencode-acp-client` needs a small bridge patch to expose `brain/` and `scratch/` over `/api/experimental/artifacts`.
- External reviewers like `plannotator` receive a temporary copy written from fetched artifact content rather than a direct path into agent storage, which also makes external review work over remote `--server`.
