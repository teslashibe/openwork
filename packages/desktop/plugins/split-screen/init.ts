import plugin from "@opencode/plugin"
import ui from "@opencode/ui"
import createTimeline from "./timeline"
import createSelection from "./selection"
import type { Target, Selection } from "./selection"
import createAttachments from "./attachments"
import createHeader from "./header"

type LayoutMode = "single" | "columns" | "rows" | "quad"
type SplitState = {
  schema: number
  layout: LayoutMode
  panes: Array<string | null>
  sidebars: boolean[]
  zoom: number | null
}

type Choice = { id: string; title: string; directory: string; isTab: boolean; selection?: Selection; cost?: number }
type Catalog = { server: string; version: string; choices: Choice[] }
type PaneSize = { width: number; height: number }
type PaneAction = { icon: BuiltinIconName; title: string; run: () => void }

const DEFAULT_STATE: SplitState = {
  schema: 2,
  layout: "single",
  panes: [null, null, null, null],
  sidebars: [false, false, false, false],
  zoom: null,
}
const LAYOUTS: UiSegmentedItem[] = [
  { id: "single", icon: "split-single", label: "Single" },
  { id: "columns", icon: "split-columns", label: "Columns" },
  { id: "rows", icon: "split-rows", label: "Rows" },
  { id: "quad", icon: "split-grid", label: "Quadrants" },
]
const RECENT = "/api/session?limit=20&order=desc&parentID=null&archived=false"
const BOTTOM = 4
const TOOLBAR_HEIGHT = 40
const HANDLE = 6
const LABEL = Object.freeze({
  size: 13, lineHeight: 16, tracking: -0.04, minW: 0, shrink: true, truncate: true, fadeOut: true,
})

function iconButton(key: string, action: PaneAction, props: Partial<UiIconButtonProps> = {}) {
  return ui.iconButton({
    key, icon: action.icon, variant: "ghost-muted", label: action.title, help: action.title,
    onPress: action.run, ...props,
  })
}

export default plugin.defineWindow((ctx) => {
  const Layout = ctx.GetService("Layout")
  const Sessions = ctx.GetService("Sessions")
  const Server = ctx.GetService("Server")
  const Servers = ctx.GetService("Servers")
  const Dialog = ctx.GetService("Dialog")
  const Tabs = ctx.GetService("Tabs")
  const Theme = ctx.GetService("Theme")
  const Toast = ctx.GetService("Toast")
  const App = ctx.GetService("App")
  const Store = ctx.GetService("Store")
  const split = Store.SessionValue<SplitState>("split-state", DEFAULT_STATE)
  const bottom = Store.SessionValue<string>("watched-bottom", "")
  const bottomSidebar = Store.SessionValue<boolean>("sidebar-open", false)
  const refresh = ctx.CreateSignal<[]>()
  const selection = createSelection(ctx, refresh)
  const attachments = createAttachments(ctx, refresh)
  const timeline = createTimeline(ctx, refresh, attachments.fileCard)
  const header = createHeader(ctx, refresh)
  const sendShortcut = App.Platform === "macos" ? "⌘Enter" : "Ctrl+Enter"
  const editors = [ctx.CreateEditor(), ctx.CreateEditor(), ctx.CreateEditor(), ctx.CreateEditor(), ctx.CreateEditor()]
  const owners: string[] = []
  const drafts: Record<string, string> = {}
  const submitting: Record<string, boolean> = {}
  const shortcuts: Array<(key: string) => void> = []
  editors.forEach((editor, slot) => editor.KeyPressed.Connect((key) => shortcuts[slot]?.(key)))
  const watching: Array<string | null> = []
  const mounted: string[] = []
  const versions: Record<string, number> = {}
  const pending: Record<string, TaskHandle> = {}
  const defaults: Record<string, Array<string | null>> = {}
  const sizes: Record<string, { extent: number; size: number }> = {}
  let lastWidth: number | undefined
  let catalog: Catalog | undefined
  let recentVersion = 0
  let tabVersion = 0

  function state(id: string): SplitState {
    const saved = split.Get(id)
    const panes = DEFAULT_STATE.panes.map((_, i) => saved?.panes?.[i] || null)
    const sidebars = DEFAULT_STATE.sidebars.map((_, i) => !!saved?.sidebars?.[i])
    // Older builds put the main session in the first column automatically.
    // Promote its neighbour without overwriting explicit assignments in new layouts.
    const legacy = saved?.schema !== 2 && (!panes[0] || panes[0] === id)
    if (legacy) {
      panes.push(null)
      panes.shift()
      sidebars.push(false)
      sidebars.shift()
    }
    const layout = saved?.layout === "rows" || saved?.layout === "quad" ? saved.layout
      : saved?.layout === "columns" && !legacy ? "columns" : "single"
    const zoom = saved?.zoom
    return {
      schema: 2, layout, panes, sidebars,
      zoom: !legacy && layout !== "single" && typeof zoom === "number" && zoom >= 0 &&
        zoom < (layout === "quad" ? 4 : 2) ? zoom : null,
    }
  }

  function update(id: string, patch: Partial<SplitState>) {
    split.Set(id, { ...state(id), ...patch })
    refresh.Fire()
  }

  function toggleSidebar(id: string, slot: number) {
    if (slot === BOTTOM) {
      bottomSidebar.Set(id, !bottomSidebar.Get(id))
      refresh.Fire()
    } else {
      const { sidebars } = state(id)
      sidebars[slot] = !sidebars[slot]
      update(id, { sidebars })
    }
  }

  function release(slot: number) {
    mounted[slot] = ""
    watching[slot] = null
    timeline.release(slot)
  }

  function refreshMessages(sid: string) {
    versions[sid] = (versions[sid] ?? 0) + 1
    refresh.Fire()
  }

  function refreshRecent() {
    recentVersion++
    refresh.Fire()
  }

  Tabs.Changed.Connect(() => {
    tabVersion++
    refresh.Fire()
  })

  Server.OnEvent("session.").Connect((event) => {
    if (event.type === "session.renamed") header.renamed(event.serverId, event.data.sessionID, event.data.title)
    if (event.type === "session.model.selected" || event.type === "session.agent.selected") {
      selection.changed(event)
      return
    }
    if (["session.created", "session.deleted", "session.renamed", "session.archived",
      "session.unarchived", "session.moved"].includes(event.type)) {
      refreshRecent()
      return
    }
    const sid = event.data?.sessionID
    if (!sid || !watching.includes(sid) || pending[sid]) return
    if (event.type.startsWith("session.reasoning.") || event.type.startsWith("session.tool.input.")) return
    // Throttle, so a continuous stream still advances. A versioned read keeps the
    // previous transcript visible until the new answer arrives.
    pending[sid] = task.delay(0.25, () => {
      delete pending[sid]
      if (watching.includes(sid)) refreshMessages(sid)
    })
  })

  function getCatalog(): Catalog {
    const recent = Server.Resource(RECENT, recentVersion)
    const server = Servers.Current() ?? "local"
    const version = `${server}:${tabVersion}:${recent.generation}`
    if (catalog?.version === version) return catalog
    const seen: Record<string, Choice> = {}
    const choices: Choice[] = []
    for (const tab of Tabs.List()) {
      const id = tab.sessionId
      if (tab.server !== server || tab.kind !== "session" || !id || seen[id]) continue
      const entry = { id, title: tab.title || "Untitled", directory: tab.directory, isTab: true }
      choices.push(entry)
      seen[id] = entry
    }
    for (const session of recent.json?.data ?? []) {
      if (!session.id || session.parentID) continue
      const entry: Choice = seen[session.id] ?? {
        id: session.id, title: session.title || "Untitled",
        directory: session.location?.directory || "", isTab: false,
      }
      entry.selection = { model: session.model, agent: session.agent }
      entry.cost = session.cost
      if (!seen[entry.id]) choices.push(entry)
      seen[entry.id] = entry
    }
    catalog = { server, version, choices }
    return catalog
  }

  // Keep the initial choices stable when recent sessions reorder or a tab opens.
  function resolve(id: string, { server, choices }: Catalog, dock: boolean) {
    const { panes } = state(id)
    const scope = `${server}:${id}`
    const prior = defaults[scope] ?? []
    const hasDraft = (slot: number) => {
      const owner = `${scope}:${slot}:`
      return !!submitting[owner] || attachments.has(owner) || selection.has(owner) ||
        (owners[slot] === owner ? !!editors[slot].Text() : !!drafts[owner])
    }
    // Only reserve a bottom chat while the dock is in use. A newly opened
    // panel should never claim another visible pane's automatic assignment.
    const visible = (slot: number) => mounted[slot]?.startsWith(`${scope}:${slot}:`)
    if (dock) {
      const inSide = (next: string | null) => watching.some((sid, i) => i < BOTTOM && visible(i) && next === sid)
      const keep = visible(BOTTOM) || !inSide(prior[BOTTOM])
      prior[BOTTOM] = bottom.Get(id) || (keep && prior[BOTTOM]) ||
        (!hasDraft(BOTTOM) && choices.find((c) => c.id !== id && !inSide(c.id))?.id) || null
      defaults[scope] = prior
      return prior
    }
    const below = visible(BOTTOM) ? watching[BOTTOM] : null
    for (let i = 0; i < BOTTOM; i++) {
      if (!visible(i) && prior[i] === below) continue
      if (!panes[i] && prior[i] && !panes.includes(prior[i])) panes[i] = prior[i]
    }
    for (let i = 0; i < BOTTOM; i++) {
      if (!panes[i] && !hasDraft(i)) {
        panes[i] = choices.find((c) => c.id !== id && c.id !== below && !panes.includes(c.id))?.id ?? null
      }
    }
    panes[BOTTOM] = prior[BOTTOM] ?? null
    defaults[scope] = panes
    return panes
  }

  // The host owns one editor per pane. Park its unsent text when the session changes.
  function bindEditor(slot: number, owner: string) {
    const editor = editors[slot]
    const previous = owners[slot]
    if (previous && previous !== owner) {
      const text = editor.Text()
      if (text) drafts[previous] = text
      if (text || drafts[owner]) editor.SetText(drafts[owner] ?? "")
      delete drafts[owner]
    }
    owners[slot] = owner
  }

  async function createSession({ directory, server }: Target, settings: Selection = {}) {
    const body = directory ? { location: { directory }, ...settings } : settings
    const result = await Server.RequestAsync("POST", "/api/session", body, { server })
    const id: string | undefined = result.json?.data?.id ?? result.json?.id
    if (!result.ok || !id) {
      Toast.Error("Couldn’t create session", result.error ?? `HTTP ${result.status}`)
      return null
    }
    refreshRecent()
    return id
  }

  function sidebar(
    view: View, slot: number, id: string, sid: string | null, width: number | "full",
    sessions: Catalog, look: string, choose: () => void, assign: (id: string) => void,
  ) {
    const { choices } = sessions
    const version = `${id}:${sid}:${width}:${sessions.version}:${look}`
    return view.Memo(`sidebar-${slot}`, version, () => {
      const selected = choices.findIndex((c) => c.id === sid)
      const rows = ui.virtualList({
        key: `sessions-${slot}`, w: "full", grow: 1, minH: 0, version,
        count: choices.length, estimatedRowHeight: 28, gap: 3,
        scrollToIndex: selected < 0 ? undefined : selected,
        rowKey: (i) => choices[i].id,
        renderRow: (i) => {
          const item = choices[i]
          const active = item.id === sid
          return ui.row({
            key: `session-${slot}-${item.id}`, w: "full", minW: 0, h: 28, px: 8, gap: 8,
            role: "button", label: item.title, help: [item.title, item.directory].filter(Boolean).join("\n"),
            align: "center", radius: 6, hoverGroup: true, hover: "surface-hover", press: "surface-press",
            selected: active, fill: active ? "surface-selected" : undefined, onPress: () => assign(item.id),
          }, [
            ui.icon(item.isTab ? "comment" : "clock", {
              size: 16, color: active ? "icon-base" : "icon-weak", hoverGroupColor: "icon-base",
            }),
            ui.text(item.title, {
              ...LABEL, dir: "auto", color: active ? "text-chrome" : "text-muted", hoverGroupColor: "text-chrome",
            }),
          ])
        },
      })
      return ui.col({
        key: `sidebar-${slot}`, w: width, h: "full", minH: 0, px: 6, pb: 6, gap: 3, fill: "bg-weak",
      }, [
        ui.row({ w: "full", h: 32, pl: 8, align: "center" }, [
          ui.text("Sessions", { ...LABEL, color: "text-muted", grow: 1 }),
          iconButton(`search-${slot}`, { icon: "magnifying-glass", title: "Search sessions", run: choose }, {
            size: "small",
          }),
        ]),
        rows,
      ])
    })
  }

  function composer(
    view: View, target: Target, size: PaneSize, session: Session | null, current: Selection, busy: boolean,
    look: string, send: (text: string, queue?: boolean) => void, stop: () => void,
  ) {
    const { slot, owner } = target
    const editor = editors[slot]
    const { model, agent } = current
    const choosing = selection.saving(target)
    const sending = !!submitting[owner]
    const short = size.height < 300
    const small = size.width < 250
    const text = editor.Text()
    // Only the bare host field can sit directly on the composer surface. Hand
    // longer drafts to the wrapping text area, keeping the same native editor.
    const multiline = text.includes("\n") || text.length * 8 > Math.min(720, size.width) - 64
    const hasMessages = !!session?.messages
    const add = (direct = false) => attachments.pick(target, agent || "Default", () => selection.agent(target, agent), direct)
    shortcuts[slot] = (key) => {
      if (key === "Mod+U") return add(true)
      if (key === "Enter") return send(editor.Text())
      if (key === "Mod+Enter") return send(editor.Text(), busy)
      if (key === "Shift+Enter") editor.Insert("\n")
    }
    const version = JSON.stringify([owner, target.directory, editor.Version(), session?.title, model, agent,
      selection.version(), choosing, attachments.version(owner), hasMessages, busy, sending, short, size.width, look])
    return view.Memo(`composer-${slot}`, version, () => {
      const tray = attachments.tray(target)
      const ready = !!text.trim() || !!tray
      const stopping = busy && !ready && !sending
      const disabled = sending || (!stopping && (choosing || !ready))
      const label = stopping ? "Stop" : sending ? "Sending…" : "Send message"
      const controls = [ui.box({
        key: `add-${slot}`, w: 28, h: 28, center: true, radius: 6, hover: "surface-hover", press: "surface-press",
        role: "button", label: "Add", help: "Add files or choose agent", helpSide: "top",
        menuTrigger: true, onPress: () => add(),
      }, [ui.icon("plus", { size: 16, color: "icon-weak" })])]
      if (agent && agent !== "build" && size.width >= 420) {
        controls.push(ui.button({
          key: `agent-${slot}`, text: agent.slice(0, 1).toUpperCase() + agent.slice(1), variant: "ghost-muted",
          label: "Choose agent", maxW: 108, disabled: choosing || sending,
          onPress: () => selection.agent(target, agent, `agent-${slot}`),
        }))
      }
      controls.push(selection.trigger(target, model, size.width, choosing || sending), ui.spacer())
      if (busy && size.width >= 320) {
        const queue = [ui.text("Queue", { size: 13, color: "text-muted" })]
        if (size.width >= 460) queue.push(ui.keybind({ keys: "mod+enter" }))
        controls.push(ui.row({
          key: `queue-${slot}`, h: 28, px: 8, gap: 6, align: "center", radius: 6, role: "button",
          label: "Queue", help: `Queue (${sendShortcut})`, helpSide: "top", hover: "surface-hover",
          disabled: !ready || disabled, opacity: !ready || disabled ? 0.6 : 1, onPress: () => send(editor.Text(), true),
        }, queue))
      }
      controls.push(ui.box({
        key: `submit-${slot}`, w: 28, h: 28, radius: 6, center: true, role: "button",
        label, help: stopping ? label : `${label} (Enter)`, helpSide: "top",
        fill: "surface-inverse", opacity: disabled ? 0.4 : 1, shadow: "raised",
        disabled, focusable: !disabled, pressScale: 0.96,
        onPress: disabled ? undefined : stopping ? stop : () => send(editor.Text()),
      }, [
        sending ? ui.loader({ size: 14 }) : ui.icon(stopping ? "stop" : "arrow-up", { size: 16, color: "bg-base" }),
      ]))
      const children = tray ? [tray] : []
      const field = ui.field({
        key: `field-${slot}`, editor, multiline, w: "full", h: multiline ? (short ? 72 : 144) : 21,
        variant: multiline ? "default" : "bare", dir: "auto", label: `Prompt for ${session?.title || "new session"}`,
        keys: ["Enter", "Mod+U", "Mod+Enter", "Shift+Enter"],
        placeholder: hasMessages ? "Send a follow-up…" : "Ask anything…",
        onSubmit: (ev) => send(ev.text ?? editor.Text(), busy && multiline),
        onPaste: (ev) => {
          if (!target.active()) return
          if (ev.hasImage) Toast.Error("Use + or drop an image file to attach it")
          // The host flattens a bare field's paste after this handler returns.
          // Restore the selected range only if the expected edit landed.
          if (multiline || !ev.text || !/[\r\n]/.test(ev.text)) return
          const pasted = ev.text.replace(/\r\n?/g, "\n")
          const plain = pasted.replace(/\n/g, "")
          const before = editor.Text()
          const { start, stop } = editor.SelectionUtf16()
          const expected = before.slice(0, start) + plain + before.slice(stop)
          task.delay(0.001, () => {
            if (!target.active() || editor.Text() !== expected) return
            editor.SetSelectionUtf16(start, start + plain.length)
            editor.Insert(pasted)
          })
        },
      })
      children.push(
        ui.col({
          key: `editor-${slot}`, w: "full", minW: 0, minH: short ? 36 : 45, justify: "center",
          px: multiline ? 6 : small ? 10 : 16, pt: multiline ? 6 : short ? 10 : 19, cursor: "text", onPress: () => editor.Focus(),
        }, [field]),
        ui.row({ w: "full", h: short ? 36 : 44, px: 8, gap: 2, align: "center" }, controls),
      )
      return ui.col({ w: "full", px: small ? 6 : 12, pb: short ? 6 : 12, pt: 4, align: "center" }, [
        ui.frame({
          key: `composer-${slot}`, direction: "col", w: "full", maxW: 720, minW: 0, radius: 10, shadow: "raised",
          fill: view.dark ? "surface-1" : "bg-base",
          onFileDrop: (ev) => attachments.drop(target, ev.paths ?? []),
        }, children),
      ])
    })
  }

  function renderPane(
    view: View, props: PanelProps, slot: number, size: PaneSize, sessions: Catalog, look: string,
    sid: string | null, showSidebar: boolean, zoomed: boolean, budget: { remaining: number },
  ): UiNode {
    const id = props.sessionId
    const dock = slot === BOTTOM
    const server = sessions.server
    const scope = `${server}:${id}`
    const owner = `${scope}:${slot}:${sid ?? ""}`
    const editor = editors[slot]
    const session = sid ? Sessions.Get(sid, server) : null
    const choice = sessions.choices.find((c) => c.id === sid)
    const directory = session?.directory || choice?.directory || props.directory
    const target: Target = {
      slot, owner, server, directory, sid,
      active: () => owners[slot] === owner && mounted[slot] === owner && (Servers.Current() ?? "local") === server,
    }
    const title = session?.title || choice?.title || (sid ? "Untitled" : "New session")
    const busy = !!session?.busy
    const status = session?.status ?? (busy ? "busy" : "idle")
    const waiting = status === "waiting-permission" || status === "waiting-question"
    const drawer = size.width < 390
    const sidebarWidth = drawer ? "full" : Math.min(212, Math.floor(size.width * 0.38))
    const bodyWidth = size.width - (showSidebar && typeof sidebarWidth === "number" ? sidebarWidth + 1 : 0)
    watching[slot] = sid
    mounted[slot] = owner
    bindEditor(slot, owner)

    function assign(next: string, carryDraft = false) {
      if (!target.active()) return
      const nextOwner = `${scope}:${slot}:${next}`
      if (carryDraft) {
        attachments.carry(owner, nextOwner)
        selection.carry(owner, server, next)
        owners[slot] = nextOwner
      } else bindEditor(slot, nextOwner)
      if (dock) {
        bottom.Set(id, next)
        if (drawer) bottomSidebar.Set(id, false)
        refresh.Fire()
      } else {
        const { panes, sidebars } = state(id)
        const initial = defaults[scope]
        for (let i = 0; i < BOTTOM; i++) {
          // A hidden pane's automatic choice must not duplicate this pick
          // when the user returns to a larger layout.
          if ((!mounted[i] || (carryDraft && !panes[i])) && (panes[i] || initial?.[i]) === next) panes[i] = null
          else if (mounted[i]) panes[i] = panes[i] || initial?.[i] || null
        }
        panes[slot] = next
        if (drawer) sidebars[slot] = false
        update(id, { panes, sidebars })
      }
    }

    async function choose() {
      const picked = await Dialog.SelectAsync({
        title: "Switch session", placeholder: "Search sessions…", value: sid ?? undefined,
        options: sessions.choices.map((c) => ({
          value: c.id, label: c.title, description: c.directory || undefined,
          group: c.isTab ? "Open tabs" : "Recent sessions",
        })),
      })
      if (picked) assign(picked)
    }

    async function start() {
      if (submitting[owner]) return
      submitting[owner] = true
      try {
        const next = await createSession(target, sid ? {} : selection.draft(owner))
        if (next) assign(next, !sid)
      } catch (error) {
        Toast.Error("Couldn’t create session", String(error))
      } finally {
        delete submitting[owner]
        refresh.Fire()
      }
    }

    async function send(text: string, queue = false) {
      const prompt = text.trim()
      const files = attachments.snapshot(owner)
      if ((!prompt && !files.length) || submitting[owner] || !target.active() || selection.saving(target)) return
      submitting[owner] = true
      refresh.Fire()
      let sendingTo = owner
      try {
        const destination = sid || await createSession(target, selection.draft(owner))
        if (!destination) return
        if (!sid) {
          if (!target.active()) return
          assign(destination, true)
          sendingTo = owners[slot]
          submitting[sendingTo] = true
        }
        const result = await Server.RequestAsync("POST", `/api/session/${destination}/prompt`, {
          text: prompt,
          ...(files.length ? { files: files.map(({ uri, name }) => ({ uri, name })) } : {}),
          ...(queue ? { delivery: "queue" } : {}),
        }, { server })
        if (!result.ok) {
          Toast.Error("Couldn’t send message", result.error ?? `HTTP ${result.status}`)
          return
        }
        if (owners[slot] === sendingTo && editor.Text() === text) editor.SetText("")
        else if (drafts[sendingTo] === text) delete drafts[sendingTo]
        if (files.length) attachments.remove(sendingTo, files)
        refreshMessages(destination)
      } catch (error) {
        Toast.Error("Couldn’t send message", String(error))
      } finally {
        delete submitting[sendingTo]
        delete submitting[owner]
        refresh.Fire()
      }
    }

    async function stop() {
      if (!sid) return
      const result = await Server.RequestAsync("POST", `/api/session/${sid}/interrupt`, {}, { server })
      if (!result.ok) Toast.Error("Couldn’t stop session", result.error ?? `HTTP ${result.status}`)
      refreshMessages(sid)
    }

    const openTab = () => { if (sid) Tabs.Open({ sessionId: sid, server }) }
    const actions: PaneAction[] = [{ icon: "new-session", title: "New session", run: start }]
    if (sid) actions.push({ icon: "square-arrow-top-right", title: "Open in tab", run: openTab })
    let paneAction: PaneAction | undefined
    if (dock) {
      paneAction = { icon: "close", title: "Close panel", run: () => Layout.ClosePanel("bottom") }
    } else if (state(id).layout !== "single") {
      paneAction = {
        icon: zoomed ? "collapse" : "expand", title: zoomed ? "Restore layout" : "Maximize pane",
        run: () => update(id, { zoom: zoomed ? null : slot }),
      }
    }

    const list = showSidebar
      ? sidebar(view, slot, id, sid, sidebarWidth, sessions, look, choose, assign)
      : null
    const body: UiNode[] = []
    if (list) {
      body.push(list)
      if (!drawer) body.push(ui.divider({ vertical: true }))
    }
    if (!list || !drawer) {
      const content: UiNode[] = []
      if (sid) {
        const revision = `${session?.messagesVersion ?? 0}:${versions[sid] ?? 0}`
        const result = Server.Resource(`/api/session/${sid}/message?limit=16&order=desc`, revision, true)
        const transcript = timeline.render(view, slot, sid, result, busy && !waiting,
          bodyWidth < 500, look, budget, () => refreshMessages(sid))
        if (transcript) content.push(transcript)
      } else {
        timeline.release(slot)
        content.push(ui.col({ w: "full", grow: 1, minH: 0, center: true }, [
          ui.button({ text: "Choose session", icon: "comment", size: "small", variant: "ghost-muted", onPress: choose }),
        ]))
      }
      if (waiting) {
        const notice = status === "waiting-permission" ? "Permission requested" : "Waiting for your answer"
        content.push(ui.row({
          w: "full", gap: 8, px: 12, py: 8, align: "center", role: "button",
          label: `${notice}. Respond in tab`, help: "Respond in tab", hover: "surface-hover", onPress: openTab,
        }, [
          ui.icon(status === "waiting-permission" ? "shield" : "comment", { color: "status-warning", size: 16 }),
          ui.text(notice, { ...LABEL, color: "text-chrome", grow: 1 }),
          ui.icon("square-arrow-top-right", { size: 16, color: "icon-weak" }),
        ]))
      }
      const current = selection.read(target, session, choice?.selection)
      const input = composer(view, target, { width: bodyWidth, height: size.height }, session, current, busy, look, send, stop)
      if (input) content.push(input)
      body.push(ui.col({ grow: 1, shrink: true, minH: 0, minW: 0, h: "full" }, content))
    }
    const head = header.render({
      target, ...size, title, status, session, sidebar: showSidebar, actions, paneAction, choose, assign,
      cost: choice?.cost, lastStep: session?.usage ? undefined : timeline.lastStep(slot, sid),
      toggle: () => toggleSidebar(id, slot),
    })
    return ui.col({
      key: `pane-${slot}`, w: "full", h: "full", minW: 0, minH: 0, clip: true, fill: "bg-base",
      label: dock ? "Split below" : `Pane ${slot + 1}`, role: "region",
    }, [head, ui.row({ w: "full", grow: 1, minH: 0, minW: 0 }, body)])
  }

  // Track the host's drag measurements so each side can fold its own controls.
  function pair(
    key: string, dir: SplitDirection, size: PaneSize,
    first: (size: PaneSize) => UiNode, second: (size: PaneSize) => UiNode,
  ) {
    const horizontal = dir === "horizontal"
    const extent = Math.max(0, (horizontal ? size.width : size.height) - HANDLE)
    const half = Math.floor(extent / 2)
    const minSize = Math.min(half, horizontal ? 220 : 180)
    if (sizes[key]?.extent !== extent) sizes[key] = { extent, size: half }
    const a = Math.max(minSize, Math.min(extent - minSize, sizes[key].size))
    const child = (n: number) => horizontal ? { ...size, width: n } : { ...size, height: n }
    return ui.splitPane({
      key, dir, w: "full", h: "full", minW: 0, minH: 0,
      size: half, minSize, maxSize: extent - minSize,
      onResize: (ev) => {
        if (typeof ev.size === "number") {
          sizes[key] = { extent, size: ev.size }
          refresh.Fire()
        }
      },
    }, [first(child(a)), second(child(extent - a))])
  }

  function render(view: View, props: PanelProps, dock: boolean) {
    refresh.Version()
    const id = props.sessionId
    const sessions = getCatalog()
    const resolved = resolve(id, sessions, dock)
    const look = `${Theme.Current().id}:${view.dark}:${App.Locale()}`
    const budget = timeline.budget()
    if (dock) {
      return renderPane(view, props, BOTTOM, props, sessions, look, resolved[BOTTOM], bottomSidebar.Get(id), false, budget)
    }
    const { layout, zoom, sidebars } = state(id)
    const visible = zoom !== null ? [zoom] : layout === "single" ? [0] : layout === "quad" ? [0, 1, 2, 3] : [0, 1]
    for (let i = 0; i < BOTTOM; i++) if (!visible.includes(i)) release(i)
    const anyOpen = visible.some((i) => sidebars[i])
    const toolbar: UiNode[] = [
      ui.segmented({
        key: "layout", value: layout, items: LAYOUTS, showLabels: props.width >= 530,
        onChange: (event) => {
          const next = event.value
          if (next === "single" || next === "columns" || next === "rows" || next === "quad") {
            update(id, { layout: next, zoom: null })
          }
        },
      }),
      ui.spacer(),
      iconButton("sidebars", {
        icon: anyOpen ? "sidebar-active" : "sidebar",
        title: anyOpen ? "Hide session lists" : "Show session lists",
        run: () => {
          const next = state(id).sidebars
          for (const i of visible) next[i] = !anyOpen
          update(id, { sidebars: next })
        },
      }, { pressed: anyOpen }),
    ]
    if (props.pane === "side" || (!props.pane && props.placement === "side")) {
      toolbar.push(iconButton("width", {
        icon: lastWidth == null ? "layout-right-full" : "layout-right-partial",
        title: lastWidth == null ? "Widen panel" : "Restore panel width",
        run: () => {
          if (lastWidth == null) {
            lastWidth = Layout.SideWidth()
            Layout.ResizeSide(Math.max(1080, lastWidth + 280))
          } else {
            Layout.ResizeSide(lastWidth)
            lastWidth = undefined
          }
          refresh.Fire()
        },
      }))
    }
    const pane = (i: number) => (size: PaneSize) =>
      renderPane(view, props, i, size, sessions, look, resolved[i], sidebars[i], zoom === i, budget)
    const bounds = { width: props.width, height: Math.max(0, props.height - TOOLBAR_HEIGHT - 1) }
    let grid: UiNode
    if (layout === "single") grid = pane(0)(bounds)
    else if (zoom !== null) grid = pane(zoom)(bounds)
    else if (layout === "columns") grid = pair("columns", "horizontal", bounds, pane(0), pane(1))
    else if (layout === "rows") grid = pair("rows", "vertical", bounds, pane(0), pane(1))
    else {
      grid = pair("quad", "vertical", bounds,
        (size) => pair("quad-top", "horizontal", size, pane(0), pane(1)),
        (size) => pair("quad-bottom", "horizontal", size, pane(2), pane(3)))
    }
    return ui.col({ w: "full", h: "full", minW: 0, minH: 0, fill: "bg-base" }, [
      ui.row({ w: "full", h: TOOLBAR_HEIGHT, px: 10, gap: 4, align: "center" }, toolbar),
      ui.divider(),
      ui.box({ w: "full", grow: 1, minW: 0, minH: 0 }, [grid]),
    ])
  }

  ctx.AddPanel({
    id: "side", title: "Split", description: "Open one, two or four sessions alongside this chat", icon: "split-columns",
    width: 680, pane: "side", mobile: { title: "Split", order: 40, kind: "drawer" },
    render: (view, props) => render(view, props, false),
    onClose: () => { for (let i = 0; i < BOTTOM; i++) release(i) },
  })
  ctx.AddPanel({
    id: "bottom", title: "Split below", description: "Open another session below this one", icon: "split-rows",
    pane: "bottom", mobile: { title: "Split below", order: 41, kind: "drawer" },
    render: (view, props) => render(view, props, true),
    onClose: () => release(BOTTOM),
  })

  function open(input = "") {
    const arg = input.trim().toLowerCase()
    if (arg.startsWith("bot")) {
      Layout.OpenPanel("bottom", { pane: "bottom" })
      return
    }
    const routed = Sessions.Routed()?.id
    if (routed) {
      if (arg === "single" || arg === "right" || arg === "1") update(routed, { layout: "single", zoom: null })
      else if (arg.startsWith("quad") || arg === "4") update(routed, { layout: "quad", zoom: null })
      else if (arg.startsWith("row") || arg.startsWith("stack")) update(routed, { layout: "rows", zoom: null })
      else if (arg.startsWith("col") || arg === "2") update(routed, { layout: "columns", zoom: null })
    }
    Layout.OpenPanel("side", { pane: "side" })
  }

  ctx.AddCommand({
    id: "open", title: "Split: Open sessions", description: "Choose a single session, columns, rows or quadrants",
    keywords: "split screen side by side single right quad quadrants columns rows", section: "session",
    bind: "mod+alt+s", slash: { name: "split", arguments: true }, requiresSession: true,
    run: (input) => open(input ?? ""),
  })
  ctx.AddCommand({
    id: "single", title: "Split: Open one session on the right", section: "session",
    slash: { name: "split-single" }, requiresSession: true, run: () => open("single"),
  })
  ctx.AddCommand({
    id: "quad", title: "Split: Open quadrants", keywords: "split quad quadrants 4 grid",
    section: "session", slash: { name: "split-quad" }, requiresSession: true,
    run: () => {
      open("quad")
      if (Layout.SideWidth() < 900) Layout.ResizeSide(1080)
    },
  })
  ctx.AddCommand({
    id: "open-bottom", title: "Split: Open session below", section: "session",
    slash: { name: "split-bottom" }, requiresSession: true, run: () => open("bottom"),
  })
})
