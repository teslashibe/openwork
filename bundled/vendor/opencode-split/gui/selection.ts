import ui from "@opencode/ui"

type Model = { id: string; providerID: string; variant?: string }
export type Selection = { model?: Model; agent?: string }
export type Target = {
  slot: number; owner: string; sid: string | null; server: string; directory: string
  active: () => boolean
}
type Entry = { model: Model; name: string; provider: string; search: string }
type Picker = {
  target: Target; current?: Model; rows: Entry[]; visible: Entry[]; active: number
  loading: boolean; error?: string; revision: number
}

function effort(id?: string) {
  if (!id || id === "default") return "Default"
  if (id === "xhigh") return "Extra high"
  return id.slice(0, 1).toUpperCase() + id.slice(1)
}

function same(a: Model, b?: Model) {
  return a.id === b?.id && a.providerID === b.providerID && (a.variant || "default") === (b.variant || "default")
}

function key(target: Target) {
  return target.sid ? `${target.server}:${target.sid}` : target.owner
}

// Composer.SetModel and the host picker commands always act on the routed tab.
// Keep the same combined model/effort trigger, but write to the pane's session.
export default function createSelection(ctx: WindowContext, refresh: ScriptSignal) {
  const Server = ctx.GetService("Server")
  const Models = ctx.GetService("Models")
  const Popover = ctx.GetService("Popover")
  const Menu = ctx.GetService("Menu")
  const Toast = ctx.GetService("Toast")
  const query = ctx.CreateEditor()
  const choices: Record<string, Selection> = {}
  const pending: Record<string, boolean> = {}
  let picker: Picker | undefined
  let serial = 0
  let catalogVersion = 0

  function changed(event: ServerEvent) {
    if (!event.data?.sessionID) return
    const id = `${event.serverId}:${event.data.sessionID}`
    const value = event.type === "session.model.selected" ? { model: event.data.model } : { agent: event.data.agent }
    choices[id] = { ...choices[id], ...value }
    refresh.Fire()
  }

  function read(target: Target, session: Session | null, fallback?: Selection): Selection {
    const selected = choices[key(target)]
    let model = session?.modelId && session.providerId
      ? { id: session.modelId, providerID: session.providerId, variant: session.variant }
      : fallback?.model
    if (!model && !selected?.model && !target.sid) {
      const path = `/api/model/default?location[directory]=${Server.EncodeUri(target.directory)}`
      const item = Server.Resource(path, catalogVersion, { server: target.server }).json?.data
      if (item?.id && item.providerID) model = { id: item.id, providerID: item.providerID }
    }
    return { model: selected?.model ?? model, agent: selected?.agent ?? session?.agent ?? fallback?.agent }
  }

  function carry(owner: string, server: string, sid: string) {
    if (choices[owner]) choices[`${server}:${sid}`] = choices[owner]
    delete choices[owner]
  }

  async function save(target: Target, patch: Selection) {
    const id = key(target)
    if (!target.active() || pending[id]) return
    const before = choices[id]
    if (!target.sid) {
      choices[id] = { ...before, ...patch }
      refresh.Fire()
      return
    }
    const kind = patch.model ? "model" : "agent"
    pending[id] = true
    refresh.Fire()
    try {
      const result = await Server.RequestAsync("POST", `/api/session/${target.sid}/${kind}`, patch, { server: target.server })
      if (!result.ok) {
        Toast.Error(`Couldn’t change ${kind}`, result.error ?? `HTTP ${result.status}`)
      } else if (choices[id]?.[kind] === before?.[kind]) {
        // A selection event may have already supplied a newer value.
        choices[id] = { ...choices[id], ...patch }
      }
    } catch (error) {
      Toast.Error(`Couldn’t change ${kind}`, String(error))
    } finally {
      delete pending[id]
      refresh.Fire()
    }
  }

  async function agent(target: Target, current?: string, anchorKey = `add-${target.slot}`) {
    if (!target.active()) return
    try {
      const result = await Server.RequestAsync("GET", "/api/agent", undefined, {
        directory: target.directory, server: target.server,
      })
      if (!target.active()) return
      const items: MenuEntry[] = []
      for (const a of result.json?.data ?? []) {
        if (!a.hidden && a.mode !== "subagent") items.push({ id: a.id, title: a.name, checked: a.id === current })
      }
      if (!result.ok || !items.length) {
        Toast.Error("Couldn’t load agents", result.error ?? "No agents available")
        return
      }
      const selected = await Menu.OpenAsync({
        anchorKey, side: "top", label: "Choose agent", minWidth: 180, items,
      })
      if (selected && selected !== current) await save(target, { agent: selected })
    } catch (error) {
      Toast.Error("Couldn’t load agents", String(error))
    }
  }

  function filter(p: Picker) {
    const text = query.Text().trim().toLowerCase()
    const words = text.split(/\s+/)
    p.visible = text ? p.rows.filter((row) => words.every((word) => row.search.includes(word))) : p.rows
    p.active = text ? 0 : Math.max(0, p.visible.findIndex((row) => same(row.model, p.current)))
    p.revision = ++serial
    refresh.Fire()
  }

  async function open(target: Target, current?: Model) {
    if (!target.active() || pending[key(target)]) return
    const p: Picker = { target, current, rows: [], visible: [], active: 0, loading: true, revision: ++serial }
    picker = p
    query.SetText("")
    Popover.Open({
      id: "models", anchorKey: `model-${target.slot}`, side: "top", gap: 6, align: "start",
    })
    query.Focus()
    try {
      // Models.List omits variants. Fetch only on demand, scoped to this
      // workspace, and yield between batches even on a large provider catalog.
      let catalog
      if (Server.IsLive()) {
        const result = await Server.RequestAsync("GET", "/api/model", undefined, {
          server: target.server, directory: target.directory,
        })
        if (!result.ok) throw new Error(result.error ?? `HTTP ${result.status}`)
        catalog = result.json?.data ?? []
      } else {
        catalog = Models.List().map((m) => ({ id: m.modelId, providerID: m.providerId, name: m.name, enabled: true }))
      }
      if (picker !== p || !target.active()) return
      const providers: Record<string, string> = {}
      const first: Entry[] = []
      const other: Entry[] = []
      let count = 0
      for (const item of catalog) {
        if (++count % 48 === 0) {
          await task.wait()
          if (picker !== p || !target.active()) return
        }
        if (!item.enabled || (item.type && item.type !== "chat")) continue
        const { id, providerID } = item
        const name = item.name || id
        const provider = providers[providerID] ?? (providers[providerID] = Models.Get(providerID, id).providerName || providerID)
        const rows = id === current?.id && providerID === current?.providerID ? first : other
        const base = `${name} ${id} ${provider} ${providerID}`.toLowerCase()
        rows.push({ model: { id, providerID }, provider, name, search: `${base} default` })
        for (const v of item.variants ?? []) {
          if (!v.id || v.id === "default") continue
          rows.push({
            model: { id, providerID, variant: v.id }, provider, name,
            search: `${base} ${v.id} ${effort(v.id).toLowerCase()}`,
          })
        }
      }
      p.rows = first.concat(other)
      if (!p.rows.length) p.error = "No chat models enabled for this workspace"
    } catch (error) {
      p.error = String(error)
    }
    if (picker !== p) return
    p.loading = false
    filter(p)
  }

  async function choose(p: Picker, entry: Entry | undefined) {
    if (!entry || picker !== p || !p.target.active() || !Popover.IsOpen("models")) return
    Popover.Close()
    picker = undefined
    if (!same(entry.model, p.current)) await save(p.target, { model: entry.model })
  }

  Models.Changed.Connect(() => {
    catalogVersion++
    refresh.Fire()
  })
  query.Changed.Connect(() => { if (picker) filter(picker) })
  query.KeyPressed.Connect((key) => {
    const p = picker
    if (!p) return
    if (key === "Escape") {
      Popover.Close()
      picker = undefined
      return
    }
    p.active = Math.max(0, Math.min(p.visible.length - 1, p.active + (key === "ArrowDown" ? 1 : -1)))
    refresh.Fire()
  })

  ctx.AddPopover({
    id: "models", width: 415,
    render: () => {
      refresh.Version()
      const p = picker
      if (!p || !p.target.active()) return null
      const rows = p.visible
      const active = p.active
      const field = ui.field({
        key: "model-search", w: "full", editor: query, icon: "magnifying-glass", clearable: !!query.Text(),
        label: "Search models", placeholder: "Search models…", keys: ["ArrowUp", "ArrowDown", "Escape"],
        onSubmit: () => choose(p, p.visible[p.active]),
      })
      const list = rows.length ? ui.virtualList({
        key: "model-list", w: "full", h: Math.min(358, rows.length * 32), count: rows.length,
        estimatedRowHeight: 32, version: `${p.revision}:${active}`, scrollToIndex: active,
        renderRow: (i) => {
          const row = rows[i]
          const current = same(row.model, p.current)
          const variant = effort(row.model.variant)
          const label = `${row.name} · ${variant} · ${row.provider}`
          const parts = [
            ui.text(row.name, { size: 13, minW: 0, shrink: true, truncate: true, color: "text-chrome" }),
            ui.text(variant, { size: 13, color: "text-muted" }),
            ui.spacer(),
            ui.text(row.provider, { size: 12, maxW: 130, truncate: true, color: "text-muted" }),
          ]
          if (current) parts.push(ui.icon("check", { size: 16, color: "icon-base" }))
          return ui.row({
            key: `preset-${i}`, w: "full", h: 32, align: "center", gap: 6, px: 8, radius: 6,
            role: "button", label, help: `${row.model.providerID}/${row.model.id} · ${variant}`,
            fill: active === i ? "surface-selected" : undefined, hover: "surface-hover", press: "surface-press",
            onPress: () => choose(p, row),
          }, parts)
        },
      }) : p.loading ? ui.loader({ size: 16, label: "Loading models", m: 12 })
        : ui.text(p.error || "No matching models", { size: 13, color: "text-muted", m: 8, wrap: true })
      return ui.col({ w: 415, pad: 7, gap: 6, radius: 10, fill: "surface-1", shadow: "floating" }, [field, list])
    },
  })

  function trigger(target: Target, model: Model | undefined, width: number, disabled: boolean) {
    const info = model && Models.Get(model.providerID, model.id)
    const name = info?.modelName || model?.id || "Select model"
    const variant = model?.variant && model.variant !== "default" ? effort(model.variant) : ""
    const label = [name, variant, info?.providerName || model?.providerID].filter(Boolean).join(" · ")
    const chevron = width >= 280
    const children = [ui.text(name, {
      minW: 0, shrink: true, truncate: true, fadeOut: true, size: 13, lineHeight: 20, color: "text-chrome",
    })]
    if (variant && width >= 250) children.push(ui.text(variant, { size: 13, lineHeight: 20, color: "text-muted", ml: 2 }))
    if (chevron) children.push(ui.icon("chevron-down", { size: 16, color: "icon-weak" }))
    return ui.row({
      key: `model-${target.slot}`, h: 28, minW: 0, shrink: true, pl: chevron ? 11 : 4, pr: chevron ? 7 : 4,
      gap: 4, align: "center", radius: 6, hover: "surface-hover", press: "surface-press", role: "button",
      label: `Choose model: ${label}`, help: label, helpSide: "top", disabled, menuTrigger: true,
      onPress: () => open(target, model),
    }, children)
  }

  return {
    changed, read, carry, agent, trigger,
    version: () => catalogVersion,
    saving: (target: Target) => !!pending[key(target)],
    has: (owner: string) => !!choices[owner] || (picker?.target.owner === owner && Popover.IsOpen("models")),
    draft: (owner: string) => choices[owner] ?? {},
  }
}
