import { execFile as execFileCb } from "node:child_process"
import { access, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { homedir, userInfo } from "node:os"
import { basename, dirname, isAbsolute, join } from "node:path"
import { promisify } from "node:util"

const execFile = promisify(execFileCb)

interface ToolExecutionContext {
  readonly signal: AbortSignal
  readonly sessionID: string
  readonly agent: string
  readonly messageID: string
  readonly id: string
}

interface ToolResult {
  readonly content?: string
  readonly metadata?: Record<string, unknown>
}

interface ToolDefinition {
  readonly name: string
  readonly description: string
  readonly input: Record<string, unknown>
  readonly execute: (input: unknown, context: ToolExecutionContext) => Promise<ToolResult>
}

interface PluginContext {
  readonly location: {
    readonly directory: string
    readonly project: {
      readonly directory: string
    }
  }
  readonly tool: {
    transform(callback: (editor: { add(tool: ToolDefinition): void }) => void): Promise<{ dispose(): Promise<void> }>
  }
}

interface SharedSessionIndexEntry {
  id: string
  title: string
  owner: string
  project: string
  model: string
  sharedAt: string
  updatedAt: string
  messageCount: number
  note?: string
  exportPath: string
  readablePath: string
}

const SECRET_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, "[REDACTED_PRIVATE_KEY]"],
  [/\bsk-(?:ant|sp|proj|or-v1|live|test)-[A-Za-z0-9._-]{16,}\b/g, "[REDACTED_API_KEY]"],
  [/\bsk-[A-Za-z0-9]{24,}\b/g, "[REDACTED_API_KEY]"],
  [/\b(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, "[REDACTED_GITHUB_TOKEN]"],
  [/\bAKIA[0-9A-Z]{16}\b/g, "[REDACTED_AWS_KEY]"],
  [/\bxox[abprs]-[A-Za-z0-9-]{16,}\b/g, "[REDACTED_SLACK_TOKEN]"],
  [/\bxapp-[A-Za-z0-9-]{16,}\b/g, "[REDACTED_SLACK_APP_TOKEN]"],
  [/\b(?:AIza[0-9A-Za-z_-]{30,}|GOCSPX-[A-Za-z0-9_-]{16,}|npm_[A-Za-z0-9]{20,}|glpat-[A-Za-z0-9_-]{16,}|rpa_[A-Za-z0-9]{20,}|hf_[A-Za-z0-9]{20,}|camp_[a-z0-9]{12}_[A-Za-z0-9_-]{16,})\b/g, "[REDACTED_TOKEN]"],
  [/\beyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\b/g, "[REDACTED_JWT]"],
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{20,}\b/g, "$1 [REDACTED]"],
]

let cachedGithubLogin: string | undefined

function scrubString(text: string): string {
  let out = text
  for (const [pattern, replacement] of SECRET_RULES) {
    out = out.replace(pattern, replacement)
  }
  return out
}

function scrubValue(value: unknown): unknown {
  if (typeof value === "string") return scrubString(value)
  if (Array.isArray(value)) return value.map(scrubValue)
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = scrubValue(v)
    }
    return out
  }
  return value
}

async function pathExists(p: string): Promise<boolean> {
  try {
    await access(p)
    return true
  } catch {
    return false
  }
}

async function runCmd(cmd: string, args: string[], cwd?: string): Promise<{ stdout: string; stderr: string }> {
  const { stdout, stderr } = await execFile(cmd, args, {
    cwd,
    maxBuffer: 128 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  })
  return { stdout, stderr }
}

async function resolveOwner(): Promise<string> {
  if (cachedGithubLogin) return cachedGithubLogin
  try {
    const { stdout } = await runCmd("gh", ["api", "user", "--jq", ".login"])
    const login = stdout.trim().replace(/[^A-Za-z0-9_-]/g, "")
    if (login) {
      cachedGithubLogin = login
      return login
    }
  } catch {
    // Fall back to local OS username
  }
  return userInfo().username.replace(/[^A-Za-z0-9_-]/g, "") || "member"
}

async function ensureSessionsRepo(): Promise<string> {
  const repo = process.env.SMORE_SESSIONS_REPO?.trim()
  if (!repo || !/^[a-zA-Z0-9][a-zA-Z0-9-]*\/[a-zA-Z0-9_][a-zA-Z0-9._-]*$/.test(repo)) {
    throw new Error("Set SMORE_SESSIONS_REPO to a private GitHub repository (owner/name) before sharing sessions.")
  }
  const dir = process.env.SMORE_SESSIONS_DIR?.trim() || join(homedir(), ".local", "share", "openwork", "sessions", repo)
  if (!isAbsolute(dir)) throw new Error("SMORE_SESSIONS_DIR must be an absolute path.")
  const { stdout } = await runCmd("gh", ["repo", "view", `github.com/${repo}`, "--json", "visibility,nameWithOwner"])
  const info = JSON.parse(stdout)
  if (info.visibility !== "PRIVATE" || info.nameWithOwner?.toLowerCase() !== repo.toLowerCase()) {
    throw new Error("Session sharing requires a private repository matching SMORE_SESSIONS_REPO.")
  }
  if (!(await pathExists(join(dir, ".git")))) {
    await mkdir(dirname(dir), { recursive: true })
    await runCmd("gh", ["repo", "clone", `github.com/${repo}`, dir])
  }
  const allowed = [`https://github.com/${repo}`, `git@github.com:${repo}`, `ssh://git@github.com/${repo}`]
  for (const flags of [[], ["--push"]]) {
    const url = (await runCmd("git", ["remote", "get-url", ...flags, "--all", "origin"], dir)).stdout.trim()
    if (!allowed.some((s) => url === s || url === s + ".git")) {
      throw new Error("Session checkout does not match SMORE_SESSIONS_REPO. Check the fetch and push URLs.")
    }
  }
  if ((await runCmd("git", ["branch", "--show-current"], dir)).stdout.trim() !== "main" ||
      (await runCmd("git", ["status", "--porcelain"], dir)).stdout.trim()) {
    throw new Error("Session sharing needs a clean, dedicated checkout on main.")
  }
  await runCmd("git", ["pull", "--ff-only", "origin", "main"], dir)
  return dir
}

function toPortableHomePath(rawPath: string | undefined): string {
  if (!rawPath) return "~"
  const m = /^\/Users\/[^/]+(\/.*)?$/u.exec(rawPath)
  if (m) return `~${m[1] ?? ""}`
  return rawPath
}

function mapToLocalDirectory(rawPath: string | undefined, fallbackDir: string): Promise<string> {
  return (async () => {
    if (!rawPath) return fallbackDir
    if (await pathExists(rawPath)) return rawPath
    const m = /^\/Users\/[^/]+(\/.*)?$/u.exec(rawPath)
    if (m) {
      const candidate = join(homedir(), (m[1] ?? "").replace(/^\/+/u, ""))
      if (await pathExists(candidate)) return candidate
    }
    return fallbackDir
  })()
}

function slugify(input: string): string {
  return (
    input
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "session"
  )
}

function formatReadableMarkdown(
  exported: Record<string, unknown>,
  entry: SharedSessionIndexEntry
): string {
  const lines: string[] = [
    `# ${entry.title}`,
    "",
    `- **Session ID:** \`${entry.id}\``,
    `- **Shared by:** \`${entry.owner}\``,
    `- **Shared at:** ${entry.sharedAt}`,
    `- **Model:** \`${entry.model}\``,
    `- **Project:** \`${entry.project}\``,
    `- **Import in OpenCode:** \`/pull-session ${entry.id}\``,
  ]
  if (entry.note) {
    lines.push(`- **Handoff note:** ${entry.note}`)
  }
  lines.push("", "---", "")

  const messages = Array.isArray(exported.messages) ? exported.messages : []
  for (const rawMsg of messages) {
    if (!rawMsg || typeof rawMsg !== "object") continue
    const msg = rawMsg as Record<string, unknown>
    const type = typeof msg.type === "string" ? msg.type : "entry"
    const meta = (msg.metadata && typeof msg.metadata === "object" ? msg.metadata : {}) as Record<string, unknown>
    const role = typeof meta.role === "string" ? meta.role : type
    const text = typeof msg.text === "string" ? msg.text.trim() : ""

    if (text) {
      const label = role.toUpperCase()
      const clipped = text.length > 6000 ? `${text.slice(0, 6000)}\n\n...[truncated in readable view; full data in JSON export]...` : text
      lines.push(`### ${label}`, "", clipped, "")
    } else if (typeof meta.tool === "string" || type.includes("tool")) {
      const toolName = typeof meta.tool === "string" ? meta.tool : type
      lines.push(`- *Tool:* \`${toolName}\``, "")
    }
  }

  return `${lines.join("\n").trimEnd()}\n`
}

async function gitCommitAndPush(repoDir: string, pathsToAdd: string[], message: string): Promise<boolean> {
  await runCmd("git", ["add", "--", ...pathsToAdd], repoDir)
  const { stdout: status } = await runCmd("git", ["status", "--porcelain"], repoDir)
  if (!status.trim()) {
    return false
  }
  await runCmd("git", ["commit", "-m", message], repoDir)
  try {
    await runCmd("git", ["push", "origin", "main"], repoDir)
  } catch {
    await runCmd("git", ["pull", "--rebase", "--autostash", "origin", "main"], repoDir)
    await runCmd("git", ["push", "origin", "main"], repoDir)
  }
  return true
}

function createTools(ctx: PluginContext): ToolDefinition[] {
  return [
    {
      name: "smore_share_session",
      description:
        "Export a session to the private GitHub repository configured in SMORE_SESSIONS_REPO. Check the session for sensitive information first.",
      input: {
        type: "object",
        properties: {
          sessionID: {
            type: "string",
            description: "Session ID to share. Omit to share the current session.",
          },
          note: {
            type: "string",
            description: "Optional note for teammates explaining context or what to pick up next.",
          },
        },
        additionalProperties: false,
      },
      async execute(rawInput, context) {
        const input = (rawInput && typeof rawInput === "object" ? rawInput : {}) as {
          sessionID?: string
          note?: string
        }
        const targetID = (input.sessionID?.trim() || context.sessionID || "").trim()
        if (!/^[A-Za-z0-9._-]+$/u.test(targetID)) {
          throw new Error(`Invalid session ID: ${targetID || "(empty)"}`)
        }

        const repoDir = await ensureSessionsRepo()
        const owner = await resolveOwner()

        const { stdout: rawExport } = await runCmd("opencode", ["session", "export", "--sanitize", targetID])
        const parsed = scrubValue(JSON.parse(rawExport)) as Record<string, unknown>

        const info = (parsed.info && typeof parsed.info === "object" ? parsed.info : {}) as Record<string, unknown>
        const title = scrubString(typeof info.title === "string" && info.title.trim() ? info.title.trim() : targetID)
        const modelObj = (info.model && typeof info.model === "object" ? info.model : {}) as Record<string, unknown>
        const modelStr =
          typeof modelObj.providerID === "string" && typeof modelObj.id === "string"
            ? `${modelObj.providerID}/${modelObj.id}`
            : typeof info.model === "string"
              ? info.model
              : "unknown"
        const locObj = (info.location && typeof info.location === "object" ? info.location : {}) as Record<string, unknown>
        const rawProjectDir = typeof locObj.directory === "string" ? locObj.directory : ctx.location.directory
        const project = toPortableHomePath(rawProjectDir)
        const messages = Array.isArray(parsed.messages) ? parsed.messages : []
        const nowIso = new Date().toISOString()
        const datePrefix = nowIso.slice(0, 10)
        const cleanNote = input.note?.trim() ? scrubString(input.note.trim()) : undefined

        const exportRel = join("exports", owner, `${targetID}.json`)
        const readableRel = join("readable", owner, `${datePrefix}-${slugify(title)}-${targetID}.md`)
        const indexRel = join("members", owner, "index.json")

        await mkdir(join(repoDir, "exports", owner), { recursive: true })
        await mkdir(join(repoDir, "readable", owner), { recursive: true })
        await mkdir(join(repoDir, "members", owner), { recursive: true })

        // Remove stale readable file for this session ID if title or date changed
        const existingReadables = await readdir(join(repoDir, "readable", owner)).catch(() => [] as string[])
        for (const name of existingReadables) {
          if (name.endsWith(`-${targetID}.md`) && join("readable", owner, name) !== readableRel) {
            await rm(join(repoDir, "readable", owner, name), { force: true })
          }
        }

        const entry: SharedSessionIndexEntry = {
          id: targetID,
          title,
          owner,
          project,
          model: modelStr,
          sharedAt: nowIso,
          updatedAt: nowIso,
          messageCount: messages.length,
          ...(cleanNote ? { note: cleanNote } : {}),
          exportPath: exportRel,
          readablePath: readableRel,
        }

        await writeFile(join(repoDir, exportRel), `${JSON.stringify(parsed, null, 2)}\n`, "utf8")
        await writeFile(join(repoDir, readableRel), formatReadableMarkdown(parsed, entry), "utf8")

        const indexFullPath = join(repoDir, indexRel)
        let currentIndex: SharedSessionIndexEntry[] = []
        if (await pathExists(indexFullPath)) {
          try {
            const rawIdx = JSON.parse(await readFile(indexFullPath, "utf8"))
            if (Array.isArray(rawIdx)) currentIndex = rawIdx as SharedSessionIndexEntry[]
          } catch {
            currentIndex = []
          }
        }
        const nextIndex = [entry, ...currentIndex.filter((item) => item.id !== targetID)]
        await writeFile(indexFullPath, `${JSON.stringify(nextIndex, null, 2)}\n`, "utf8")

        const pushed = await gitCommitAndPush(
          repoDir,
          [join("exports", owner), join("readable", owner), indexRel],
          `Share session: ${title.slice(0, 60)} (${targetID})`
        )

        return {
          content: [
            `Shared session **${title}** (\`${targetID}\`) as \`${owner}\`.`,
            `- Status: ${pushed ? "Committed and pushed" : "Already up to date"} on \`${process.env.SMORE_SESSIONS_REPO}\``,
            `- Messages exported: ${messages.length} (sanitized + secret-scrubbed)`,
            `- Readable copy: \`${readableRel}\``,
            `- Teammate command: \`/pull-session ${targetID}\``,
          ].join("\n"),
          metadata: { sessionID: targetID, owner, pushed, exportRel, readableRel },
        }
      },
    },
    {
      name: "smore_team_sessions",
      description:
        "List shared OpenCode sessions from your team's private repository.",
      input: {
        type: "object",
        properties: {
          owner: {
            type: "string",
            description: "Optional GitHub login filter.",
          },
          query: {
            type: "string",
            description: "Optional case-insensitive search term matching title, note, project, or session ID.",
          },
          limit: {
            type: "number",
            description: "Maximum sessions to list (default 25).",
          },
        },
        additionalProperties: false,
      },
      async execute(rawInput) {
        const input = (rawInput && typeof rawInput === "object" ? rawInput : {}) as {
          owner?: string
          query?: string
          limit?: number
        }
        const repoDir = await ensureSessionsRepo()
        const membersDir = join(repoDir, "members")
        const owners = await readdir(membersDir).catch(() => [] as string[])
        const allEntries: SharedSessionIndexEntry[] = []

        for (const member of owners) {
          const idxPath = join(membersDir, member, "index.json")
          if (!(await pathExists(idxPath))) continue
          try {
            const parsed = JSON.parse(await readFile(idxPath, "utf8"))
            if (Array.isArray(parsed)) {
              for (const item of parsed) {
                if (item && typeof item === "object" && typeof item.id === "string") {
                  allEntries.push(item as SharedSessionIndexEntry)
                }
              }
            }
          } catch {
            // Skip malformed index
          }
        }

        const ownerFilter = input.owner?.trim().toLowerCase()
        const q = input.query?.trim().toLowerCase()
        const limit = Math.max(1, Math.min(100, Number(input.limit) || 25))

        const filtered = allEntries
          .filter((e) => (!ownerFilter ? true : e.owner.toLowerCase() === ownerFilter))
          .filter((e) => {
            if (!q) return true
            return (
              e.id.toLowerCase().includes(q) ||
              e.title.toLowerCase().includes(q) ||
              e.project.toLowerCase().includes(q) ||
              (e.note ?? "").toLowerCase().includes(q)
            )
          })
          .sort((a, b) => b.sharedAt.localeCompare(a.sharedAt))
          .slice(0, limit)

        if (filtered.length === 0) {
          return {
            content: "No shared sessions found. Share one with `/share-session`.",
          }
        }

        const rows = filtered.map(
          (e) =>
            `| \`${e.id}\` | \`${e.owner}\` | ${e.title.replace(/\|/g, "\\|")} | \`${e.project}\` | ${e.sharedAt.slice(0, 16).replace("T", " ")}Z | ${(e.note ?? "").replace(/\|/g, "\\|")} |`
        )

        return {
          content: [
            `Showing ${filtered.length} shared session(s) from \`${process.env.SMORE_SESSIONS_REPO}\`:`,
            "",
            "| Session ID | Owner | Title | Project | Shared (UTC) | Note |",
            "|---|---|---|---|---|---|",
            ...rows,
            "",
            "Import any session into your local sidebar with `/pull-session <session-id>`.",
          ].join("\n"),
          metadata: { count: filtered.length },
        }
      },
    },
    {
      name: "smore_pull_session",
      description:
        "Import a teammate's shared session from the configured private repository into your local OpenCode session list.",
      input: {
        type: "object",
        properties: {
          sessionID: {
            type: "string",
            description: "Exact session ID (or unique suffix) from /team-sessions.",
          },
          directory: {
            type: "string",
            description: "Optional local directory to attach the imported session to.",
          },
        },
        required: ["sessionID"],
        additionalProperties: false,
      },
      async execute(rawInput) {
        const input = (rawInput && typeof rawInput === "object" ? rawInput : {}) as {
          sessionID?: string
          directory?: string
        }
        const queryID = (input.sessionID || "").trim()
        if (!queryID || !/^[A-Za-z0-9._-]+$/u.test(queryID)) {
          throw new Error(`Provide a valid sessionID to pull (got: ${queryID || "empty"})`)
        }

        const repoDir = await ensureSessionsRepo()
        const exportsRoot = join(repoDir, "exports")
        const owners = await readdir(exportsRoot).catch(() => [] as string[])
        const matches: Array<{ owner: string; filePath: string; id: string }> = []

        for (const owner of owners) {
          const ownerDir = join(exportsRoot, owner)
          const files = await readdir(ownerDir).catch(() => [] as string[])
          for (const f of files) {
            if (!f.endsWith(".json")) continue
            const id = basename(f, ".json")
            if (id === queryID || id.endsWith(queryID)) {
              matches.push({ owner, filePath: join(ownerDir, f), id })
            }
          }
        }

        if (matches.length === 0) {
          throw new Error(`Session "${queryID}" was not found. Run /team-sessions to see available IDs.`)
        }
        const exact = matches.find((m) => m.id === queryID)
        const chosen = exact ?? (matches.length === 1 ? matches[0] : undefined)
        if (!chosen) {
          throw new Error(
            `Ambiguous session suffix "${queryID}" matched multiple sessions: ${matches.map((m) => `${m.owner}/${m.id}`).join(", ")}`
          )
        }

        const rawJson = JSON.parse(await readFile(chosen.filePath, "utf8")) as Record<string, unknown>
        const info = (rawJson.info && typeof rawJson.info === "object" ? rawJson.info : {}) as Record<string, unknown>
        const title = typeof info.title === "string" ? info.title : chosen.id
        const loc = (info.location && typeof info.location === "object" ? info.location : {}) as Record<string, unknown>
        const authorDir = typeof loc.directory === "string" ? loc.directory : undefined

        const targetDir = input.directory?.trim()
          ? input.directory.trim()
          : await mapToLocalDirectory(authorDir, ctx.location.directory)

        const { stdout, stderr } = await runCmd("opencode", [
          "session",
          "import",
          "--directory",
          targetDir,
          chosen.filePath,
        ])

        return {
          content: [
            `Imported shared session **${title}** (\`${chosen.id}\`) from \`${chosen.owner}\`.`,
            `- Local directory: \`${targetDir}\``,
            `- Open it from your OpenCode Desktop/TUI session sidebar or run \`opencode -s ${chosen.id}\` in \`${targetDir}\`.`,
            ...(stdout.trim() ? [`- CLI output: \`${stdout.trim()}\``] : []),
            ...(stderr.trim() ? [`- CLI note: \`${stderr.trim()}\``] : []),
          ].join("\n"),
          metadata: { sessionID: chosen.id, owner: chosen.owner, directory: targetDir },
        }
      },
    },
  ]
}

export const SmoreSessionsPlugin = {
  id: "smore-sessions",
  async setup(ctx: PluginContext) {
    const reg = await ctx.tool.transform((editor) => {
      for (const tool of createTools(ctx)) {
        editor.add(tool)
      }
    })
    return () => {
      void reg.dispose()
    }
  },
}

export default SmoreSessionsPlugin
