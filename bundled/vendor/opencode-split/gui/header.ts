import ui from "@opencode/ui"
import type { Target } from "./selection"

type Action = { icon: BuiltinIconName; title: string; run: () => void }
type Header = {
  target: Target; width: number; height: number; title: string; session: Session | null
  status: SessionStatus; sidebar: boolean; toggle: () => void; choose: () => void
  actions: Action[]; paneAction?: Action; assign: (sid: string) => void
  cost?: number; lastStep?: { usage: SessionUsage; model?: { id: string; providerID: string } }
}
type Info = { title: string; items: [string, string][]; action?: { label: string; run: () => void } }
type Location = { server: string; directory: string; revision: number }

const label = Object.freeze({
  size: 13, lineHeight: 16, tracking: -0.04, minW: 0, shrink: true, truncate: true, fadeOut: true,
})

export default function createHeader(ctx: WindowContext, refresh: ScriptSignal) {
  const Models = ctx.GetService("Models")
  const I18n = ctx.GetService("I18n")
  const Menu = ctx.GetService("Menu")
  const Toast = ctx.GetService("Toast")
  const Server = ctx.GetService("Server")
  const Servers = ctx.GetService("Servers")
  const System = ctx.GetService("System")
  const Popover = ctx.GetService("Popover")
  const renameField = ctx.CreateEditor()
  const renamed: Record<string, string> = {}
  let editing: string | undefined
  let revision = 0

  renameField.KeyPressed.Connect(() => { editing = undefined; refresh.Fire() })
  renameField.FocusChanged.Connect((focused) => {
    if (!focused && editing) {
      editing = undefined
      refresh.Fire()
    }
  })

  function icon(key: string, action: Action, menuTrigger = false) {
    return ui.iconButton({
      key, icon: action.icon, label: action.title, help: action.title, variant: "ghost-muted",
      menuTrigger, onPress: action.run,
    })
  }

  function infoCard(info: Info) {
    const children = [ui.text(info.title, { size: 13, weight: "medium", color: "text-chrome", mb: 4 })]
    for (const [name, value] of info.items) {
      children.push(ui.row({ w: "full", gap: 12, align: "center" }, [
        ui.text(name, { size: 12, color: "text-muted", grow: 1 }),
        ui.text(value, { size: 12, tabular: true, minW: 0, shrink: true, truncate: true, help: value }),
      ]))
    }
    if (info.action) children.push(ui.button({
      text: info.action.label, size: "small", variant: "ghost-muted", onPress: info.action.run,
    }))
    return ui.col({ w: 280, pad: 12, gap: 8, radius: 8, fill: "surface-1", shadow: "floating" }, children)
  }

  function scoped(path: string, directory: string) {
    return directory ? `${path}?location[directory]=${Server.EncodeUri(directory)}` : path
  }

  ctx.AddPopover<Location>({
    id: "location", width: 280,
    render: (_, { data }) => {
      if (!data) return null
      const { directory, server } = data
      const vcs = Server.Resource(scoped("/api/vcs", directory), data.revision, { server })
      const items: Info["items"] = [["Folder", directory], ["Server", server]]
      const branch = vcs.json?.data?.branch?.current
      if (branch) items.push(["Branch", branch])
      return infoCard({
        title: "Project location", items,
        action: { label: "Copy path", run: () => { System.CopyText(directory); Popover.Close() } },
      })
    },
  })

  function serviceList(data: Location, path: string) {
    return Server.Resource(scoped(`/api/${path}`, data.directory), data.revision, true, { server: data.server })
  }

  ctx.AddPopover<Location>({
    id: "details", title: "Session details", width: 280,
    render: (_, { data }) => {
      if (!data) return null
      const server = Servers.List().find((s) => s.key === data.server)
      const children = [ui.row({ w: "full", minH: 28, pl: 12, pr: 36, py: 4, align: "center" }, [
        ui.text(server?.name || data.server, { ...label, color: "text-muted" }),
      ])]
      for (const [path, name] of [["mcp", "MCP servers"], ["plugin", "Plugins"], ["skill", "Skills"]]) {
        const result = serviceList(data, path)
        const count = result.items?.length ?? 0
        children.push(ui.flyoutRow({
          key: `details-${path}`, text: name, detail: count ? String(count) : undefined,
          icon: path === "mcp" ? "mcp" : path === "plugin" ? "extensions" : "post-skill",
          alert: result.status === "error", popover: "list", props: { ...data, path }, side: "left",
        }))
      }
      return ui.col({ w: 280, pad: 2, gap: 2, radius: 6, fill: "surface-1", shadow: "floating" }, children)
    },
  })

  ctx.AddPopover<Location & { path: string }>({
    id: "list", width: 280,
    render: (_, { data }) => {
      if (!data) return null
      const result = serviceList(data, data.path)
      const items = result.items ?? []
      const empty = result.status === "error" ? "Unavailable" : result.status === "loading" ? "Loading…" : "None configured"
      // The skill list can include the full text of every skill. Only decode visible rows.
      const body = items.length ? ui.virtualList({
        key: `list-${data.path}`, w: "full", h: Math.min(336, items.length * 28), count: items.length,
        version: `${data.server}:${data.revision}:${result.generation}`, estimatedRowHeight: 28,
        renderRow: (index) => {
          const value = JSON.parse(items[index].text)
          const name = value.title || value.name || value.id || value.source?.target || value.source?.path || "Unknown"
          const status = value.status?.status || value.state?.status || ""
          return ui.row({ w: "full", h: 28, px: 10, gap: 8, align: "center", help: value.path || name }, [
            ui.text(name, { ...label, grow: 1, color: "text-chrome" }),
            ui.text(status, { size: 12, color: "text-muted" }),
          ])
        },
      }) : ui.text(empty, { size: 13, color: "text-muted", m: 10, help: result.error })
      return ui.col({ w: 280, pad: 4, radius: 6, fill: "surface-1", shadow: "floating" }, [body])
    },
  })

  ctx.AddPopover<{ items: Info["items"]; sid: string; server: string }>({
    id: "usage", width: 280,
    render: (_, { data }) => {
      if (!data) return null
      return infoCard({
        title: "Context usage", items: data.items,
        action: {
          label: "Compact session",
          run: async () => {
            Popover.Close()
            const result = await Server.RequestAsync("POST", `/api/session/${data.sid}/compact`, {}, { server: data.server })
            if (!result.ok) Toast.Error("Couldn’t compact session", result.error ?? `HTTP ${result.status}`)
          },
        },
      })
    },
  })

  function meter({ target, session, width, lastStep, cost: recentCost }: Header) {
    const { slot, sid, server } = target
    const usage = session?.usage ?? lastStep?.usage
    // The model that last reported usage may differ from the next turn's model.
    const provider = session?.usage ? session.usageProviderId : lastStep?.model?.providerID
    const modelId = session?.usage ? session.usageModelId : lastStep?.model?.id
    const model = provider && modelId ? Models.Get(provider, modelId) : undefined
    const limit = model?.contextLimit
    const total = usage && usage.input + usage.output + usage.reasoning + usage.cacheRead + usage.cacheWrite
    const percent = limit && total ? Math.min(100, Math.round(total * 100 / limit)) : 0
    const count = total == null ? "—" : I18n.Number(total, { notation: "compact" })
    const amount = session?.cost ?? recentCost
    const cost = amount == null ? "—" : I18n.Number(amount, { style: "currency", currency: "USD" })
    const summary = total == null ? "Context not measured yet"
      : limit ? `${I18n.Number(total)} of ${I18n.Number(limit)} tokens (${percent}%)` : `${I18n.Number(total)} tokens`
    const items: Info["items"] = [["Tokens", total == null ? "—" : I18n.Number(total)]]
    if (limit) items.push(["Context window", I18n.Number(limit)])
    if (usage) {
      items.push(["Input", I18n.Number(usage.input)], ["Output", I18n.Number(usage.output)],
        ["Reasoning", I18n.Number(usage.reasoning)], ["Cache read", I18n.Number(usage.cacheRead)],
        ["Cache write", I18n.Number(usage.cacheWrite)])
    }
    items.push(["Session cost", cost])
    const children = [ui.progressCircle({ size: 16, strokeWidth: 1.5, percentage: percent })]
    if (width >= 480) {
      children.push(ui.text(count, { size: 13, tabular: true, color: "text-muted" }))
      if (amount != null && (amount > 0 || (model?.paid && provider !== "opencode-go"))) {
        children.push(ui.text("·", { size: 13, color: "text-faint" }),
          ui.text(cost, { size: 13, tabular: true, color: "text-muted" }))
      }
    }
    const key = `context-${slot}`
    return ui.row({
      key, role: "button", label: "View context usage", help: `${summary}\n${cost}`, h: 28, px: 6,
      gap: 8, align: "center", radius: 6, hover: "surface-hover", press: "surface-press",
      onPress: () => Popover.Toggle({ id: "usage", anchorKey: key, align: "end", data: { items, sid, server } }),
    }, children)
  }

  function render(h: Header) {
    refresh.Version()
    const { target, session, status, width, actions, paneAction } = h
    const { slot, owner, directory, server, sid } = target
    const compact = width < 300
    const nameKey = `${server}:${sid}`
    const title = renamed[nameKey] || h.title
    const controls: UiNode[] = []
    const toggle: Action = {
      icon: h.sidebar ? "sidebar-active" : "sidebar", title: h.sidebar ? "Hide sessions" : "Show sessions", run: h.toggle,
    }
    if (paneAction) controls.push(icon(`sidebar-btn-${slot}`, toggle))
    const folder = directory.split(/[/\\]/).filter(Boolean).pop()
    const open = (id: string) => Popover.Toggle({
      id, anchorKey: `${id}-${slot}`, align: id === "location" ? "start" : "end",
      data: { directory, server, revision: ++revision },
    })
    if (folder && width >= 360) {
      const project = [ui.box({ w: 16, h: 16, radius: 4, fill: "surface-2", center: true }, [
        ui.text(folder.slice(0, 1).toUpperCase(), { size: 11, weight: "medium", color: "text-chrome" }),
      ])]
      if (width >= 480) project.push(ui.text(folder, { ...label, color: "text-muted", hoverGroupColor: "text-chrome" }))
      controls.push(ui.row({
        key: `location-${slot}`, role: "button", label: folder, help: directory, h: 28,
        maxW: Math.min(174, width * 0.27), gap: 8, px: 4, align: "center", radius: 6,
        hoverGroup: true, hover: "surface-hover", press: "surface-press", onPress: () => open("location"),
      }, project), ui.text("/", { size: 13, color: "text-faint", mx: 4 }))
    }
    if (status !== "busy" && status !== "idle") {
      controls.push(ui.box({
        w: 7, h: 7, radius: 4, mx: 4, fill: status === "error" ? "status-danger" : "status-warning",
        role: "img", label: status === "error" ? "Session failed" : "Waiting for input",
      }))
    }
    function rename() {
      if (!sid || !target.active()) return
      editing = owner
      renameField.SetText(title)
      refresh.Fire()
      renameField.Focus()
      renameField.SelectAll()
    }
    const titleNode = editing === owner
      ? ui.field({
          key: `rename-${slot}`, editor: renameField, variant: "bare", keys: ["Escape"], label: "Rename session",
          minW: 0, shrink: true, grow: 1,
          onSubmit: async (ev) => {
            const next = (ev.text ?? renameField.Text()).trim()
            editing = undefined
            refresh.Fire()
            if (!next || next === title || !sid || !target.active()) return
            const result = await Server.RequestAsync("PATCH", `/api/session/${sid}`, { title: next }, { server })
            if (!result.ok) Toast.Error("Couldn’t rename session", result.error ?? `HTTP ${result.status}`)
            else renamed[nameKey] = next
            refresh.Fire()
          },
        })
      : ui.row({
          key: `pick-${slot}`, h: 28, minW: 0, shrink: true, px: 4, align: "center", radius: 6,
          hover: "surface-hover", press: "surface-press", role: "button", label: title,
          help: sid ? `Rename session\n${title}` : "Switch session", onPress: sid ? rename : h.choose,
        }, [ui.text(title, { ...label, dir: "auto", weight: "medium", color: "text-chrome" })])
    const menu: Action[] = [{ icon: "comment", title: "Switch session", run: h.choose }, ...actions]
    if (sid) {
      menu.push({ icon: "pencil-line", title: "Rename session", run: rename }, {
        icon: "fork", title: "Fork session", run: async () => {
          const result = await Server.RequestAsync("POST", `/api/session/${sid}/fork`, {}, { server })
          if (result.ok && result.json?.data?.id) h.assign(result.json.data.id)
          else Toast.Error("Couldn’t fork session", result.error ?? `HTTP ${result.status}`)
        },
      }, { icon: "copy", title: "Copy session ID", run: () => System.CopyText(sid) })
    }
    if (!paneAction) menu.push(toggle)
    if (compact && paneAction) menu.push(paneAction)
    const more = `more-${slot}`
    const dots = icon(more, {
      icon: "outline-dots", title: "Pane actions",
      run: async () => {
        const picked = await Menu.OpenAsync({
          anchorKey: more, label: "Pane actions", minWidth: 180,
          items: menu.map((a) => ({ id: a.icon, title: a.title, icon: a.icon })),
        })
        if (picked && target.active()) await menu.find((a) => a.icon === picked)?.run()
      },
    }, true)
    controls.push(ui.row({ grow: 1, minW: 0, shrink: true, align: "center", gap: 2 }, [titleNode, dots]))
    if (sid && !compact) {
      controls.push(meter(h))
      controls.push(icon(`details-${slot}`, { icon: "window-analytics", title: "Session details", run: () => open("details") }))
    }
    if (!compact && paneAction) controls.push(icon(`${paneAction.icon}-${slot}`, paneAction))
    return ui.row({
      key: `header-${slot}`, w: "full", h: h.height < 300 ? 36 : 48, pl: compact ? 4 : 10, pr: compact ? 4 : 12,
      gap: 2, align: "center",
    }, controls)
  }
  return { render, renamed: (server: string, sid: string, title: string) => { renamed[`${server}:${sid}`] = title } }
}
