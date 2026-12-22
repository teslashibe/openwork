import ui from "@opencode/ui"

// Desktop's session column is 696 pt wide, with up to 24 pt of padding per side.
const CONTENT_WIDTH = 696
const BUBBLE_WIDTH = 570.5
const DISPLAY_LIMIT = 14
const PARSE_BUDGET = 24 * 1024

type Tool = { kind: "tool"; name: string; detail: string; status: string }
type Part = Tool | { kind: "text"; text: string }
type Turn = {
  parts: Part[]
  completed: boolean
  error?: string
  agent?: string
  model?: { id: string; providerID: string }
  duration?: number
  usage?: SessionUsage
  compacted?: boolean
  files?: { name: string; folder: boolean }[]
}

type Row = {
  item: ResourceItem
  revision: number
  pending: boolean
  turn?: Turn
  expanded: Record<number, boolean>
}

type Transcript = {
  sid: string
  rows: Row[]
  revision: number
  copied?: string
  copyTimer?: TaskHandle
}

const TOOL_LABELS: Record<string, [BuiltinIconName, string]> = {
  shell: ["outline-console", "Shell"],
  bash: ["outline-console", "Shell"],
  read: ["file-document", "Read"],
  write: ["edit", "Write"],
  edit: ["edit", "Edit"],
  patch: ["edit", "Patch"],
  grep: ["magnifying-glass", "Search"],
  glob: ["folder", "Find files"],
  websearch: ["outline-globe", "Web search"],
  webfetch: ["outline-globe", "Fetch"],
  subagent: ["task", "Subagent"],
}

function parse(item: ResourceItem): Turn {
  const parts: Part[] = []
  let files: Turn["files"]
  try {
    const msg = JSON.parse(item.text)
    if (item.kind === "user") {
      const refs = Array.isArray(msg.metadata?.attachments) ? msg.metadata.attachments : []
      files = [...refs, ...(msg.files ?? [])].map((file) => ({
        name: file.name || file.mime || "Attachment", folder: file.mime === "application/x-directory",
      }))
      const display = Array.isArray(msg.metadata?.comments) ? msg.metadata.displayText : undefined
      parts.push({ kind: "text", text: typeof display === "string" ? display : msg.text || "" })
    } else if (item.kind === "shell") {
      parts.push({ kind: "tool", name: "shell", detail: msg.command ?? "", status: msg.status })
    } else if (item.kind === "assistant") {
      for (const part of msg.content ?? []) {
        if (part.type === "text" && part.text) {
          parts.push({ kind: "text", text: part.text })
        } else if (part.type === "tool") {
          const input = part.state?.input ?? {}
          const detail = input.description ?? input.command ?? input.filePath ?? input.path ??
            input.url ?? input.pattern ?? input.query ?? ""
          parts.push({
            kind: "tool",
            name: part.name ?? "Tool",
            detail: String(detail).slice(0, 240).replace(/\s+/g, " "),
            status: part.state?.status ?? "running",
          })
        }
      }
    }
    const start = msg.time?.created
    const end = msg.time?.completed
    const tokens = item.kind === "assistant" && msg.tokens
    return {
      parts, files,
      agent: msg.agent,
      model: msg.model,
      usage: tokens?.cache ? {
        input: tokens.input, output: tokens.output, reasoning: tokens.reasoning,
        cacheRead: tokens.cache.read, cacheWrite: tokens.cache.write,
      } : undefined,
      compacted: item.kind === "compaction" && msg.status === "completed",
      completed: item.kind !== "assistant" || end != null,
      duration: end >= start ? Math.round((end - start) / 1000) : undefined,
      error: msg.error ? String(msg.error.message ?? msg.error.name ?? "Request failed") : undefined,
    }
  } catch {
    return { parts: [], completed: true, error: "Couldn’t read this message" }
  }
}

function activity(tools: Tool[]) {
  let commands = 0
  let reads = 0
  let searches = 0
  let other = 0
  for (const tool of tools) {
    if (tool.name === "shell" || tool.name === "bash") commands++
    else if (tool.name === "read") reads++
    else if (tool.name === "grep" || tool.name === "glob") searches++
    else other++
  }
  const summary: string[] = []
  if (commands) summary.push(`Ran ${commands} command${commands === 1 ? "" : "s"}`)
  if (reads) summary.push(`Read ${reads} file${reads === 1 ? "" : "s"}`)
  if (searches) summary.push(`${searches} search${searches === 1 ? "" : "es"}`)
  if (other) summary.push(`${other} tool call${other === 1 ? "" : "s"}`)
  return summary.join("  ·  ")
}

function toolRow(tool: Tool): UiNode {
  const [icon, label] = TOOL_LABELS[tool.name] ?? ["code", tool.name]
  const failed = ["error", "killed", "timeout"].includes(tool.status)
  const running = tool.status === "running" || tool.status === "streaming"
  return ui.row({ w: "full", minW: 0, h: 28, gap: 6, align: "center", help: tool.detail }, [
    running
      ? ui.loader({ size: 14 })
      : ui.icon(failed ? "circle-exclamation" : icon, {
          size: 16, color: failed ? "status-danger" : "icon-weak",
        }),
    ui.text(label, {
      size: 13, weight: "medium", color: failed ? "status-danger" : "text-muted",
      truncate: true, shrink: true, minW: 0,
    }),
    ui.text(tool.detail, {
      size: 12, color: "text-faint", mono: true, minW: 0, shrink: true, truncate: true,
    }),
  ])
}

export default function createTimeline(ctx: WindowContext, refresh: ScriptSignal, fileCard: (name: string, folder: boolean) => UiNode) {
  const System = ctx.GetService("System")
  const I18n = ctx.GetService("I18n")
  const Models = ctx.GetService("Models")
  const slots: Record<number, Transcript> = {}
  let serial = 0
  let scheduled = false

  function release(slot: number) {
    const timer = slots[slot]?.copyTimer
    if (timer) task.cancel(timer)
    delete slots[slot]
  }

  function lastStep(index: number, sid: string | null) {
    const slot = slots[index]
    if (slot?.sid !== sid) return
    for (const { turn } of slot.rows) {
      if (turn?.compacted) return
      const usage = turn?.usage
      if (usage && (usage.input || usage.output || usage.reasoning || usage.cacheRead || usage.cacheWrite)) {
        return { usage, model: turn.model }
      }
    }
  }

  function decode(row: Row) {
    row.turn = parse(row.item)
    row.revision = ++serial
    row.pending = false
  }

  // Only current rows can be queued. Switching sessions drops any outstanding work
  // for the old session, and a newer stream update replaces its pending snapshot.
  function schedule() {
    if (scheduled) return
    scheduled = true
    task.delay(0.016, () => {
      scheduled = false
      let remaining = 2
      for (const slot of Object.values(slots)) {
        for (const row of slot.rows) {
          if (!row.pending) continue
          if (remaining === 0) {
            schedule()
            refresh.Fire()
            return
          }
          decode(row)
          slot.revision = ++serial
          remaining--
        }
      }
      refresh.Fire()
    })
  }

  function updateRows(slot: Transcript, items: ResourceItem[], budget: { remaining: number }) {
    const next: Row[] = []
    for (const item of items) {
      if (!["user", "assistant", "shell", "compaction"].includes(item.kind)) continue
      const last = slot.rows.find((row) => row.item.id === item.id)
      // Native string equality also catches edits that preserve the message length.
      if (last && last.item.text === item.text) {
        next.push(last)
      } else {
        const row: Row = {
          item, revision: last?.revision ?? ++serial, turn: last?.turn,
          expanded: last?.expanded ?? {}, pending: true,
        }
        if (item.text.length <= budget.remaining) {
          budget.remaining -= item.text.length
          decode(row)
        } else {
          schedule()
        }
        next.push(row)
      }
      if (next.length === DISPLAY_LIMIT) break
    }
    slot.rows = next
  }

  function footer(slot: Transcript, row: Row, turn: Turn, user: boolean): UiNode {
    const id = row.item.id
    const copied = slot.copied === id
    const hint = copied ? "Copied" : user ? "Copy message" : "Copy answer"
    const action = ui.iconButton({
      key: `copy-${id}`, icon: copied ? "check" : "outline-copy", size: "small",
      variant: "ghost-muted", label: hint, help: hint, helpSide: "top", helpOpen: copied,
      onPress: () => {
        const text = turn.parts.map((part) => part.kind === "text" ? part.text : "").filter(Boolean)
        System.CopyText(text.join("\n\n"))
        if (slot.copyTimer) task.cancel(slot.copyTimer)
        slot.copied = id
        slot.revision = ++serial
        refresh.Fire()
        slot.copyTimer = task.delay(2, () => {
          slot.copied = undefined
          slot.copyTimer = undefined
          slot.revision = ++serial
          refresh.Fire()
        })
      },
    })
    const info: string[] = []
    if (turn.agent) info.push(turn.agent.slice(0, 1).toUpperCase() + turn.agent.slice(1))
    if (turn.model?.providerID && turn.model.id) {
      info.push(Models.Get(turn.model.providerID, turn.model.id).modelName || turn.model.id)
    }
    if (user && row.item.created != null) info.push(I18n.Date(row.item.created, "time"))
    const s = turn.duration
    if (s != null && s > 0) info.push(s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`)
    const meta = ui.text(info.join(" · "), {
      size: 12, lineHeight: 18, tracking: 0.05, color: "text-faint", shrink: true, minW: 0, truncate: true,
    })
    return ui.row({
      w: "full", h: 20, mt: 8, gap: user ? 8 : 4, align: "center", justify: user ? "end" : "start",
      revealOnHover: !copied,
    }, user ? [meta, action] : [action, meta])
  }

  function message(slot: Transcript, row: Row): UiNode | null {
    const { item, turn } = row
    if (!turn) return ui.shimmer("Loading message…", { size: 12 })
    if (item.kind === "compaction") {
      return ui.row({ w: "full", gap: 8, align: "center" }, [
        ui.box({ grow: 1, h: 1, fill: "border-weak" }),
        ui.text("Context compacted", { size: 12, color: "text-faint" }),
        ui.box({ grow: 1, h: 1, fill: "border-weak" }),
      ])
    }
    const first = turn.parts[0]
    if (item.kind === "user" && first?.kind === "text") {
      const content: UiNode[] = []
      if (turn.files?.length) {
        content.push(ui.row({
          key: `files-${item.id}`, w: "82%", maxW: BUBBLE_WIDTH, justify: "end", gap: 8, wrap: true, mb: 8,
        }, turn.files.map((file) => fileCard(file.name, file.folder))))
      }
      if (first.text) {
        content.push(ui.row({ w: "82%", justify: "end" }, [
          ui.col({ maxW: BUBBLE_WIDTH, shrink: true, px: 12, py: 8, radius: 10, fill: "surface-2" }, [
            ui.text(first.text, {
              size: 14, lineHeight: 21, color: "text-chrome", wrap: true, dir: "auto", selectable: true,
            }),
          ]),
        ]), footer(slot, row, turn, true))
      }
      return ui.col({ key: item.id, w: "full", align: "end", hoverGroup: true }, content)
    }
    const children: UiNode[] = []
    let hasText = false
    let i = 0
    while (i < turn.parts.length) {
      const part = turn.parts[i]
      if (part.kind === "text") {
        hasText = true
        children.push(ui.markdown({
          source: part.text, lineHeight: 25.2, w: "full", selectable: true, streaming: !turn.completed,
        }))
        i++
        continue
      }
      // Only fold consecutive successful calls. Keep errors and active calls visible.
      const start = i
      while (i < turn.parts.length) {
        const tool = turn.parts[i]
        if (tool.kind !== "tool" || tool.status !== "completed") break
        i++
      }
      if (i - start < 3) {
        children.push(toolRow(part))
        i = start + 1
        continue
      }
      const open = !!row.expanded[start]
      const group = turn.parts.slice(start, i) as Tool[]
      children.push(ui.collapsible({
        key: `tools-${item.id}-${start}`, title: activity(group),
        ghost: true, open, arrow: "after-title",
        onToggle: () => {
          row.expanded[start] = !open
          slot.revision = ++serial
          refresh.Fire()
        },
      }, open ? group.map(toolRow) : []))
    }
    if (turn.error) {
      children.push(ui.text(turn.error, { wrap: true, color: "status-danger", size: 13 }))
    }
    if (!children.length) return null
    if (hasText && turn.completed) children.push(footer(slot, row, turn, false))
    return ui.col({ key: item.id, w: "full", minW: 0, gap: 2, hoverGroup: true }, children)
  }

  function render(
    view: View, index: number, sid: string, result: Resource, busy: boolean,
    narrow: boolean, look: string, budget: { remaining: number }, retry: () => void,
  ): UiNode | null {
    if (slots[index]?.sid !== sid) {
      release(index)
      slots[index] = { sid, rows: [], revision: ++serial }
    }
    const slot = slots[index]
    const items = result.items ?? []
    const state = items.length && result.status === "loading" ? "ready" : result.status
    const version = `${sid}:${result.generation}:${state}:${slot.revision}:${busy}:${look}:${narrow}`
    return view.Memo(`timeline-${index}-${sid}`, version, () => {
      updateRows(slot, items, budget)
      const body: UiNode[] = []
      // The API and decode queue are newest-first. Display in reading order.
      for (let i = slot.rows.length - 1; i >= 0; i--) {
        const row = slot.rows[i]
        if (row.turn && !row.turn.parts.length && !row.turn.error && row.item.kind !== "compaction") continue
        const id = row.item.id
        const expanded = JSON.stringify(row.expanded)
        const key = `${row.revision}:${slot.copied === id}:${expanded}:${look}`
        const node = view.Memo(`message-${index}-${id}`, key, () => message(slot, row))
        if (node) body.push(node)
      }
      if (state === "error") {
        body.push(ui.col({ w: "full", gap: 6, align: "center", role: "alert" }, [
          ui.text("Couldn’t load messages", { size: 13, color: "text-muted", help: result.error }),
          ui.button({ text: "Retry", size: "small", variant: "outline", onPress: retry }),
        ]))
      } else if (busy) {
        body.push(ui.row({ role: "status", h: 28, align: "center" }, [
          ui.shimmer("Working…", { size: 13, weight: "medium", lineHeight: 16 }),
        ]))
      } else if (!body.length && state === "loading") {
        body.push(ui.loader({ size: 16, label: "Loading conversation" }))
      }
      return ui.col({
        key: `scroll-${index}-${sid}`, w: "full", grow: 1, minH: 0, scrollY: true,
        align: "center", stickBottom: true, px: narrow ? 16 : 24,
      }, [
        ui.col({ w: "full", maxW: CONTENT_WIDTH, minW: 0, pt: 12, pb: 16, gap: 12 }, body),
      ])
    })
  }

  return { render, release, lastStep, budget: () => ({ remaining: PARSE_BUDGET }) }
}
