/**
 * opencode-split — split-screen sessions for the OpenCode TUI.
 *
 * Opens a custom route that renders 2 or 4 session panes (columns, rows, or
 * quadrants). Every pane has its own session sidebar, live transcript, and
 * input box, so two or four sessions can be watched and driven side by side.
 *
 * Open with /split, the command palette, or Ctrl+X then Z.
 */
import { Plugin } from "@opencode/plugin/tui"
import type { SessionInfo, SessionMessageAssistantTool, SessionMessageInfo } from "@opencode/client"
import { createSignal, For, onMount, Show } from "solid-js"
import type { ScrollBoxRenderable, TextareaRenderable } from "@opentui/core"
import { generateSyntax } from "@opencode/theme/tui"

type Layout = "columns" | "rows" | "quad"
type PaneState = { sessionID: string | null; sidebar: boolean }
type SplitState = {
  layout: Layout
  panes: PaneState[]
  focus: number
  target: "input" | "sidebar"
  zoom: number | null
  drafts: string[]
}

const emptyPane = (): PaneState => ({ sessionID: null, sidebar: false })

export default Plugin.define({
  id: "split.screen",
  setup(context) {
    const theme = context.theme
    const accent = theme.hue.accent[500]
    const syntax = generateSyntax(theme, context.renderer.nativeScene)

    const [state, setState] = context.storage.store<SplitState>("split", {
      initial: {
        layout: "columns",
        panes: [emptyPane(), emptyPane(), emptyPane(), emptyPane()],
        focus: 0,
        target: "input",
        zoom: null,
        drafts: ["", "", "", ""],
      },
    })

    // Bumped whenever cached data changes; memos read it so the view refreshes
    // even when the host data layer is not itself reactive.
    const [version, setVersion] = createSignal(0)
    const bump = () => setVersion((v) => v + 1)

    const scrollRefs: Array<ScrollBoxRenderable | undefined> = [undefined, undefined, undefined, undefined]
    const inputRefs: Array<TextareaRenderable | undefined> = [undefined, undefined, undefined, undefined]

    const paneCount = () => (state.layout === "quad" ? 4 : 2)
    const paneSessions = () =>
      state.panes
        .slice(0, paneCount())
        .map((p) => p.sessionID)
        .filter((id): id is string => id != null)

    // --- live data -----------------------------------------------------------

    const timers = new Map<string, ReturnType<typeof setTimeout>>()
    function scheduleSync(sid: string) {
      const existing = timers.get(sid)
      if (existing) clearTimeout(existing)
      timers.set(
        sid,
        setTimeout(() => {
          timers.delete(sid)
          context.data.session.message.invalidate(sid)
          context.data.session.message
            .sync(sid)
            .catch(() => {})
            .finally(() => bump())
        }, 200),
      )
    }

    async function ensureSessionData(sid: string) {
      await Promise.allSettled([
        context.data.session.sync(sid),
        context.data.session.message.sync(sid),
        context.data.session.permission.sync(sid),
      ])
      bump()
    }

    const stopListen = context.data.listen(({ details }) => {
      const t = details.type
      if (
        t === "session.created" ||
        t === "session.renamed" ||
        t === "session.deleted" ||
        t === "session.archived" ||
        t === "session.unarchived"
      ) {
        bump()
        return
      }
      const sid = (details as { data?: { sessionID?: string } }).data?.sessionID
      if (!sid || !state.panes.some((p) => p.sessionID === sid)) return
      if (t === "permission.asked" || t === "permission.replied") {
        context.data.session.permission.sync(sid).catch(() => {})
        bump()
        return
      }
      if (t === "session.status" || t === "session.idle" || t.startsWith("session.execution")) bump()
      scheduleSync(sid)
    })

    function sessionList(): SessionInfo[] {
      version()
      return (context.data.session.list() ?? [])
        .filter((s) => !s.parentID && !s.time.archived)
        .sort((a, b) => b.time.updated - a.time.updated)
        .slice(0, 100)
    }

    // --- pane actions --------------------------------------------------------

    function focusPane(i: number) {
      if (i < 0 || i >= paneCount()) return
      setState((d) => { d.focus = i })
      if (state.zoom != null && state.zoom !== i) setState((d) => { d.zoom = null })
      if (!state.panes[i].sidebar && state.target === "sidebar") setState((d) => { d.target = "input" })
    }

    function moveFocus(dir: "left" | "right" | "up" | "down") {
      const i = state.focus
      const n = paneCount()
      let next = i
      if (state.layout === "quad") {
        if (dir === "left" && i % 2 === 1) next = i - 1
        if (dir === "right" && i % 2 === 0) next = i + 1
        if (dir === "up" && i >= 2) next = i - 2
        if (dir === "down" && i < 2) next = i + 2
      } else if (state.layout === "columns") {
        if (dir === "left") next = i - 1
        if (dir === "right") next = i + 1
      } else {
        if (dir === "up") next = i - 1
        if (dir === "down") next = i + 1
      }
      if (next >= 0 && next < n) focusPane(next)
    }

    function cycleLayout() {
      const order: Layout[] = ["columns", "rows", "quad"]
      const next = order[(order.indexOf(state.layout) + 1) % order.length]
      setState((d) => { d.layout = next })
      setState((d) => { d.zoom = null })
      if (state.focus >= (next === "quad" ? 4 : 2)) setState((d) => { d.focus = 0 })
      for (const sid of paneSessions()) ensureSessionData(sid)
    }

    function toggleSidebar() {
      const i = state.focus
      const open = !state.panes[i].sidebar
      setState((d) => { d.panes[i].sidebar = open })
      setState((d) => { d.target = open ? "sidebar" : "input" })
    }

    function toggleZoom() {
      setState((d) => { d.zoom = d.zoom == null ? d.focus : null })
    }

    function assign(i: number, sid: string) {
      setState((d) => { d.panes[i].sessionID = sid })
      setState((d) => { d.target = "input" })
      ensureSessionData(sid)
    }

    async function createSession(): Promise<string> {
      const directory = context.location?.directory ?? context.data.location.default().directory
      const created = await context.client.session.create({ location: { directory } })
      return created.id
    }

    async function newSession(i: number) {
      try {
        assign(i, await createSession())
      } catch (e) {
        context.ui.toast.show({ message: `Split: could not create session: ${String(e)}`, variant: "error" })
      }
    }

    async function pickSession(i: number) {
      const options = sessionList().map((s) => ({
        title: s.title ?? "Untitled",
        value: s.id,
        description: (s.location as { directory?: string } | undefined)?.directory,
      }))
      if (options.length === 0) {
        context.ui.toast.show({ message: "Split: no sessions yet — alt+n creates one", variant: "info" })
        return
      }
      try {
        const value = await context.ui.dialog.select({
          title: `Session for pane ${i + 1}`,
          placeholder: "Search sessions",
          options,
          search: (query, opts) => opts.filter((o) => o.title.toLowerCase().includes(query.toLowerCase())),
        })
        if (value) assign(i, value)
      } catch (e) {
        context.ui.toast.show({ message: `Split: session picker failed: ${String(e)}`, variant: "error" })
      }
    }

    async function send(i: number) {
      const text = (state.drafts[i] ?? "").trim()
      if (!text) return
      let sid = state.panes[i].sessionID
      try {
        if (!sid) {
          sid = await createSession()
          setState((d) => { d.panes[i].sessionID = sid })
          await ensureSessionData(sid)
        }
        setState((d) => { d.drafts[i] = "" })
        inputRefs[i]?.clear()
        await context.client.session.prompt({ sessionID: sid, text })
        scheduleSync(sid)
      } catch (e) {
        context.ui.toast.show({ message: `Split: send failed: ${String(e)}`, variant: "error" })
      }
    }

    async function interruptPane(i: number) {
      const sid = state.panes[i].sessionID
      if (!sid) return
      try {
        await context.client.session.interrupt({ sessionID: sid })
      } catch (e) {
        context.ui.toast.show({ message: `Split: interrupt failed: ${String(e)}`, variant: "error" })
      }
    }

    async function respondPermission(i: number) {
      const sid = state.panes[i].sessionID
      if (!sid) return
      await context.data.session.permission.sync(sid).catch(() => {})
      const requests = context.data.session.permission.list(sid) ?? []
      if (requests.length === 0) {
        context.ui.toast.show({ message: "Split: no pending permission in this pane", variant: "info" })
        return
      }
      const request = requests[0]
      const decision = await context.ui.dialog.select({
        title: `Permission: ${request.action} — ${request.resources.join(", ")}`,
        options: [
          { title: "Allow once", value: "once" as const },
          { title: "Always allow", value: "always" as const },
          { title: "Reject", value: "reject" as const },
        ],
      })
      if (!decision) return
      try {
        await context.client.permission.reply({ sessionID: sid, requestID: request.id, decision })
      } catch (e) {
        context.ui.toast.show({ message: `Split: permission reply failed: ${String(e)}`, variant: "error" })
      }
      bump()
    }

    function scrollFocused(delta: number) {
      scrollRefs[state.focus]?.scrollBy(delta)
    }

    function closeSplit() {
      const sid = state.panes[state.focus]?.sessionID
      context.ui.router.navigate(sid ? { type: "session", sessionID: sid } : { type: "home" })
    }

    function openSplit(input?: string) {
      const arg = (input ?? "").trim().toLowerCase()
      const current = context.ui.router.current()
      if (arg) {
        const layout: Layout = /quad|^4/.test(arg) ? "quad" : /row|stack|vert/.test(arg) ? "rows" : "columns"
        setState((d) => { d.layout = layout })
        setState((d) => { d.zoom = null })
        if (state.focus >= (layout === "quad" ? 4 : 2)) setState((d) => { d.focus = 0 })
      } else if (current.type === "plugin" && current.name === "split") {
        cycleLayout()
        return
      }
      if (current.type === "session") {
        const existing = state.panes.findIndex((p) => p.sessionID === current.sessionID)
        if (existing >= 0 && existing < paneCount()) {
          setState((d) => { d.focus = existing })
        } else {
          setState((d) => { d.panes[0].sessionID = current.sessionID })
          setState((d) => { d.focus = 0 })
        }
      }
      context.ui.router.navigate({ type: "plugin", name: "split" })
      for (const sid of paneSessions()) ensureSessionData(sid)
    }

    // --- commands ------------------------------------------------------------

    context.keymap.layer(() => ({
      mode: "global",
      priority: 10,
      commands: [
        {
          id: "split.open",
          title: "Split screen",
          description: "Open split-screen sessions: /split, /split rows, /split quad",
          group: "Split",
          bind: "<leader>z",
          palette: true,
          slash: { name: "split", arguments: true },
          run: (input) => openSplit(input),
        },
      ],
    }))

    // --- views ---------------------------------------------------------------

    function toolSummary(part: SessionMessageAssistantTool): string {
      const input = ((part.state as { input?: Record<string, unknown> }).input ?? {}) as Record<string, unknown>
      const value =
        input.command ?? input.filePath ?? input.path ?? input.url ?? input.pattern ?? input.query ?? input.description ?? ""
      const text = String(value).replace(/\s+/g, " ")
      return text.length > 60 ? text.slice(0, 57) + "…" : text
    }

    function ToolLine(props: { part: SessionMessageAssistantTool }) {
      const status = () => props.part.state.status
      const color = () =>
        status() === "error"
          ? theme.text.feedback.error.base
          : status() === "completed"
            ? theme.text.faint
            : accent
      const mark = () => (status() === "error" ? "✗" : status() === "completed" ? "✓" : "…")
      return (
        <text fg={color()} wrapMode="none">
          {`⚙ ${props.part.name} ${toolSummary(props.part)} ${mark()}`}
        </text>
      )
    }

    function MessageView(props: { message: SessionMessageInfo }) {
      const m = () => props.message
      return (
        <Show
          when={m().type === "user" || m().type === "assistant" || m().type === "shell" || m().type === "compaction"}
          fallback={null}
        >
          {(() => {
            const msg = m()
            if (msg.type === "user") {
              return (
                <box backgroundColor={theme.background.raised.base} paddingLeft={1} paddingRight={1} flexDirection="row" gap={1}>
                  <text fg={accent}>❯</text>
                  <text fg={theme.text.base} wrapMode="word" flexGrow={1}>
                    {msg.text}
                  </text>
                </box>
              )
            }
            if (msg.type === "assistant") {
              return (
                <box flexDirection="column">
                  <For each={msg.content}>
                    {(part) =>
                      part.type === "text" ? (
                        <markdown content={part.text} syntaxStyle={syntax} />
                      ) : part.type === "tool" ? (
                        <ToolLine part={part} />
                      ) : null
                    }
                  </For>
                  <Show when={msg.error}>
                    <text fg={theme.text.feedback.error.base} wrapMode="word">
                      {`Error: ${String((msg.error as { message?: string; name?: string } | undefined)?.message ?? (msg.error as { name?: string } | undefined)?.name ?? "unknown")}`}
                    </text>
                  </Show>
                </box>
              )
            }
            if (msg.type === "shell") {
              return (
                <text fg={theme.text.muted} wrapMode="none">
                  {`$ ${msg.command} (${msg.status})`}
                </text>
              )
            }
            return (
              <text fg={theme.text.faint} wrapMode="none">
                · context compacted ·
              </text>
            )
          })()}
        </Show>
      )
    }

    function PaneView(props: { index: number }) {
      const i = props.index
      const pane = () => state.panes[i]
      const focused = () => state.focus === i && state.zoom == null
      const sid = () => pane().sessionID
      const session = () => {
        version()
        const id = sid()
        return id ? context.data.session.get(id) : undefined
      }
      const messages = () => {
        version()
        const id = sid()
        return id ? (context.data.session.message.list(id) ?? []) : []
      }
      const running = () => {
        version()
        const id = sid()
        return id ? context.data.session.status(id) === "running" : false
      }
      const permissions = () => {
        version()
        const id = sid()
        return id ? (context.data.session.permission.list(id) ?? []) : []
      }
      const title = () => session()?.title ?? (sid() ? "…" : `pane ${i + 1}`)
      const sidebarOptions = () =>
        sessionList().map((s) => ({
          name: s.title ?? "Untitled",
          description: "",
          value: s.id,
        }))

      return (
        <box
          flexDirection="row"
          flexGrow={1}
          flexBasis={0}
          border
          borderStyle="rounded"
          borderColor={focused() || state.zoom === i ? accent : theme.border.base}
          on:mousedown={() => focusPane(i)}
        >
          <Show when={pane().sidebar}>
            <box width={30} flexDirection="column" border={["right"]} borderColor={theme.border.base} paddingRight={1}>
              <text fg={theme.text.muted} paddingLeft={1}>
                Sessions
              </text>
              <select
                flexGrow={1}
                options={sidebarOptions()}
                focused={focused() && state.target === "sidebar"}
                showDescription={false}
                onSelect={(_index, option) => {
                  if (option?.value) assign(i, String(option.value))
                }}
              />
            </box>
          </Show>
          <box flexDirection="column" flexGrow={1} flexBasis={0}>
            <box height={1} flexDirection="row" gap={1} paddingLeft={1} paddingRight={1}>
              <text fg={theme.text.faint}>{String(i + 1)}</text>
              <text fg={running() ? accent : theme.text.faint}>{running() ? "●" : "○"}</text>
              <text fg={theme.text.base} wrapMode="none" flexGrow={1}>
                {title()}
              </text>
              <Show when={permissions().length > 0}>
                <text fg={theme.text.feedback.warning.base} wrapMode="none">
                  ⚠ alt+p
                </text>
              </Show>
            </box>
            <scrollbox
              ref={(el: ScrollBoxRenderable) => (scrollRefs[i] = el)}
              flexGrow={1}
              stickyScroll
              stickyStart="bottom"
              scrollY
            >
              <box flexDirection="column" gap={1} paddingLeft={1} paddingRight={1} paddingTop={1} paddingBottom={1}>
                <Show when={!sid()}>
                  <text fg={theme.text.faint} wrapMode="word">
                    Type below to start a new session here, or alt+s to pick one, alt+n for a fresh session
                  </text>
                </Show>
                <For each={messages()}>{(message) => <MessageView message={message} />}</For>
              </box>
            </scrollbox>
            <Show when={permissions().length > 0}>
              <text fg={theme.text.feedback.warning.base} paddingLeft={1} wrapMode="none">
                {`Permission waiting: ${permissions()[0].action} — alt+p to respond`}
              </text>
            </Show>
            <textarea
              ref={(el: TextareaRenderable) => (inputRefs[i] = el)}
              minHeight={1}
              maxHeight={6}
              flexShrink={0}
              focused={focused() && state.target === "input"}
              placeholder={sid() ? `Send to ${title()}…` : "New session — type and press Enter"}
              placeholderColor={theme.text.faint}
              backgroundColor={theme.background.raised.base}
              textColor={theme.text.base}
              focusedBackgroundColor={theme.background.raised.high}
              focusedTextColor={theme.text.base}
              initialValue={state.drafts[i] ?? ""}
              keyBindings={[
                { name: "return", action: "submit" },
                { name: "return", shift: true, action: "newline" },
              ]}
              onSubmit={() => send(i)}
              onContentChange={() => setState((d) => { d.drafts[i] = inputRefs[i]?.plainText ?? "" })}
            />
          </box>
        </box>
      )
    }

    function SplitView() {
      // Base mode (not global): the host pushes "modal" while a dialog is open,
      // which must deactivate these bindings so the dialog owns escape and keys.
      context.keymap.layer(() => ({
        priority: 50,
        commands: [
          { bind: "alt+1", run: () => focusPane(0) },
          { bind: "alt+2", run: () => focusPane(1) },
          { bind: "alt+3", run: () => focusPane(2) },
          { bind: "alt+4", run: () => focusPane(3) },
          { bind: "alt+left", run: () => moveFocus("left") },
          { bind: "alt+right", run: () => moveFocus("right") },
          { bind: "alt+up", run: () => moveFocus("up") },
          { bind: "alt+down", run: () => moveFocus("down") },
          { id: "split.layout", title: "Cycle split layout", group: "Split", bind: "alt+l", run: cycleLayout },
          { bind: "alt+b", run: toggleSidebar },
          { bind: "alt+i", run: () => setState((d) => { d.target = "input" }) },
          { bind: "alt+s", run: () => pickSession(state.focus) },
          { bind: "alt+n", run: () => newSession(state.focus) },
          { bind: "alt+x", run: () => interruptPane(state.focus) },
          { bind: "alt+p", run: () => respondPermission(state.focus) },
          { bind: "alt+f", run: toggleZoom },
          { id: "split.close", title: "Close split screen", group: "Split", bind: "alt+q", run: closeSplit },
          {
            bind: "escape",
            run: () => {
              if (!(state.drafts[state.focus] ?? "").trim()) {
                closeSplit()
                return
              }
              return false
            },
          },
          { bind: "pageup", run: () => scrollFocused(-8) },
          { bind: "pagedown", run: () => scrollFocused(8) },
        ],
      }))

      onMount(() => {
        for (const sid of paneSessions()) ensureSessionData(sid)
      })

      const layout = () => state.layout
      const zoomed = () => state.zoom
      const help =
        "alt+l layout · alt+1-4 focus · alt+b sidebar · alt+s session · alt+n new · alt+x stop · alt+f zoom · alt+q close"
      return (
        <box flexDirection="column" width="100%" height="100%" backgroundColor={theme.background.base}>
          <box height={1} flexDirection="row" justifyContent="space-between" paddingLeft={1} paddingRight={1}>
            <text fg={accent} wrapMode="none">
              {`SPLIT · ${layout()}${zoomed() != null ? " · zoom" : ""}`}
            </text>
            <text fg={theme.text.faint} wrapMode="none">
              {help}
            </text>
          </box>
          <Show
            when={zoomed() == null}
            fallback={
              <box flexDirection="row" flexGrow={1}>
                <PaneView index={zoomed() ?? 0} />
              </box>
            }
          >
            <Show
              when={layout() === "quad"}
              fallback={
                <box flexDirection={layout() === "rows" ? "column" : "row"} flexGrow={1}>
                  <PaneView index={0} />
                  <PaneView index={1} />
                </box>
              }
            >
              <box flexDirection="column" flexGrow={1}>
                <box flexDirection="row" flexGrow={1}>
                  <PaneView index={0} />
                  <PaneView index={1} />
                </box>
                <box flexDirection="row" flexGrow={1}>
                  <PaneView index={2} />
                  <PaneView index={3} />
                </box>
              </box>
            </Show>
          </Show>
        </box>
      )
    }

    const unregister = context.ui.router.register({
      name: "split",
      render: () => <SplitView />,
    })

    return () => {
      stopListen()
      for (const timer of timers.values()) clearTimeout(timer)
      unregister()
      context.renderer
        .idle()
        .then(() => syntax.destroy())
        .catch(() => {})
    }
  },
})