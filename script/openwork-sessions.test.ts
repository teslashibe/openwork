import { expect, test } from "bun:test"
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import plugin from "../bundled/vendor/smore-sessions"

test("session sharing stops before exporting or syncing to an unverified destination", async () => {
  const root = await mkdtemp(join(tmpdir(), "openwork-sharing-"))
  const checkout = join(root, "checkout")
  const before = { ...process.env }
  const tools = new Map<string, () => Promise<unknown>>()
  try {
    await mkdir(join(checkout, ".git"), { recursive: true })
    await writeFile(join(root, "gh"), `#!/bin/sh
printf '{"visibility":"%s","nameWithOwner":"team/sessions"}\\n' "$TEST_VISIBILITY"
`)
    await writeFile(join(root, "git"), `#!/bin/sh
case "$1" in
  remote) if [ "$3" = "--push" ]; then echo "$TEST_PUSH"; else echo https://github.com/team/sessions.git; fi ;;
  branch) echo main ;;
  status) echo "$TEST_STATUS" ;;
  pull) echo pull >> "$TEST_LOG" ;;
  *) exit 1 ;;
esac
`)
    await writeFile(join(root, "opencode"), '#!/bin/sh\necho export >> "$TEST_LOG"\nexit 1\n')
    for (const cmd of ["gh", "git", "opencode"]) await chmod(join(root, cmd), 0o700)
    process.env.PATH = root
    process.env.TEST_LOG = join(root, "log")
    await writeFile(process.env.TEST_LOG, "")
    process.env.SMORE_SESSIONS_DIR = checkout
    delete process.env.SMORE_SESSIONS_REPO
    await plugin.setup({
      location: { directory: root, project: { directory: root } },
      tool: {
        async transform(register) {
          register({ add(tool) {
            tools.set(tool.name, () => tool.execute({ sessionID: "ses_test" }, {
              sessionID: "ses_test", signal: new AbortController().signal, agent: "", messageID: "", id: "",
            }))
          } })
          return { dispose() {} }
        },
      },
    })
    expect(tools.size).toBe(3)
    for (const run of tools.values()) await expect(run()).rejects.toThrow("SMORE_SESSIONS_REPO")
    process.env.SMORE_SESSIONS_REPO = "team/sessions"
    process.env.TEST_VISIBILITY = "PUBLIC"
    const share = tools.get("smore_share_session")!
    await expect(share()).rejects.toThrow("private repository")
    process.env.TEST_VISIBILITY = "PRIVATE"
    process.env.TEST_PUSH = "git@github.com:other/sessions.git"
    await expect(share()).rejects.toThrow("fetch and push")
    process.env.TEST_PUSH = "git@github.com:team/sessions.git"
    process.env.TEST_STATUS = "M another-file"
    await expect(share()).rejects.toThrow("clean")
    expect(await readFile(process.env.TEST_LOG, "utf8")).toBe("")
    process.env.TEST_STATUS = ""
    await tools.get("smore_team_sessions")!()
    expect(await readFile(process.env.TEST_LOG, "utf8")).toBe("pull\n")
  } finally {
    for (const key of ["PATH", "SMORE_SESSIONS_DIR", "SMORE_SESSIONS_REPO", "TEST_LOG", "TEST_VISIBILITY", "TEST_PUSH", "TEST_STATUS"]) {
      if (before[key] === undefined) delete process.env[key]
      else process.env[key] = before[key]
    }
    await rm(root, { recursive: true, force: true })
  }
})
