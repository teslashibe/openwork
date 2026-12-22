/** @jsxImportSource @opentui/solid */
import { TextAttributes, type InputRenderable, type ScrollBoxRenderable } from "@opentui/core"
import { useRenderer } from "@opentui/solid"
import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import {
  createCommentStore,
  formatArtifactComments,
  resolveQuoteLineLabel,
  truncateInline,
  type CommentStore,
} from "./comments.ts"
import { classifyContent, ContentView, isMarkdownEntry } from "./content-view.tsx"
import { parseOptions } from "./options.ts"
import {
  deliverReviewFeedback,
  detectPlannotator,
  openInBrowser,
  openInEditor,
  reviewWithPlannotator,
  type ReviewerDeps,
} from "./reviewers.ts"
import { createReviewerStatusTracker, type ArtifactSelection, type ReviewerStatusTracker } from "./state.ts"
import { PLUGIN_VERSION } from "./server.ts"
import type { ArtifactStore } from "./store.ts"
import { panelThemeColors } from "./theme.ts"
import { providerLabel } from "./tree.ts"
import { flattenTreeRows, TreeView, type TreeCursor, type TreeRow } from "./tree-view.tsx"
import type { ArtifactInfo, ArtifactsPluginOptions, PanelInput, PluginContext, SessionScope } from "./types.ts"

const FOOTER_PADDING_X = 2
const FOOTER_GAP = 2
const HINT_SEPARATOR = "  "

/** Fullscreen `session.panel` Viewer Panel (`[ Viewer (left) | Tree (right) ]`). */
export function ViewerPanel(props: {
  readonly context: PluginContext
  readonly options?: ArtifactsPluginOptions
  readonly store: ArtifactStore
  readonly selection: ArtifactSelection
  readonly panel: PanelInput
  readonly plannotatorCommand?: string | false
  readonly inFlightReviews?: Set<string>
  readonly reviewerStatus?: ReviewerStatusTracker
  readonly commentStore?: CommentStore
  readonly reviewerDeps?: ReviewerDeps
}) {
  const renderer = useRenderer()
  const [treeVisible, setTreeVisible] = createSignal(true)
  const [focusPane, setFocusPane] = createSignal<"viewer" | "tree">("viewer")
  const [rawMarkdown, setRawMarkdown] = createSignal(false)
  const [collapsedArtifacts, setCollapsedArtifacts] = createSignal<Record<string, boolean>>({})
  const [treeCursor, setTreeCursor] = createSignal<TreeCursor | undefined>(undefined)
  type ComposeTarget = {
    readonly artifactId: string
    readonly entryPath: string
    readonly rawContent: string
    readonly quote?: string
    readonly lineLabel?: string
  }
  type ViewerMode =
    | { readonly kind: "normal" }
    | { readonly kind: "compose"; readonly target: ComposeTarget }
    | { readonly kind: "list" }
    | { readonly kind: "confirm-close" }

  const [viewerMode, setViewerMode] = createSignal<ViewerMode>({ kind: "normal" })
  const [pendingSelection, setPendingSelection] = createSignal<string | undefined>(undefined)
  const [listCursor, setListCursor] = createSignal(0)
  let sendingComments = false
  let contentScroll: ScrollBoxRenderable | undefined
  let commentInput: InputRenderable | undefined

  const isTreeFocused = () => treeVisible() && focusPane() === "tree"

  createEffect(() => {
    const sid = props.panel.sessionID
    if (sid) {
      void props.store.ensureSession(sid)
    }
  })

  const activeArtifact = createMemo(() => {
    const list = props.store.artifacts()
    const id = props.selection.selectedArtifactId()
    return list.find((artifact) => artifact.id === id) ?? list[0]
  })

  createEffect(() => {
    const art = activeArtifact()
    if (!art) return
    props.store.setTrackedArtifactID(art.id)
    if (!props.store.getContent(art.id)) {
      void props.store.loadContent(art.id)
    }
  })

  const activeContent = createMemo(() => {
    const art = activeArtifact()
    return art ? props.store.getContent(art.id) : undefined
  })

  const activeEntryPath = createMemo(() => {
    const art = activeArtifact()
    if (!art) return undefined
    const selected = props.selection.selectedEntryPath()
    const content = activeContent()
    if (selected && (!content || Object.hasOwn(content.files, selected))) {
      return selected
    }
    return art.entry
  })

  const colors = () => panelThemeColors(props.context)
  const treeWidth = () => Math.min(36, Math.max(31, Math.floor(props.panel.width * 0.28)))

  const treeRows = createMemo(() => flattenTreeRows(props.store.tree(), collapsedArtifacts()))

  const resolvedCursorIndex = () => {
    const rows = treeRows()
    if (rows.length === 0) return -1
    const cur = treeCursor()
    if (cur) {
      const exact = rows.findIndex((row) =>
        row.kind === "artifact"
          ? cur.entryPath === undefined && row.artifact.id === cur.artifactId
          : row.artifact.id === cur.artifactId && row.entry.path === cur.entryPath,
      )
      if (exact >= 0) return exact
    }
    const activeId = activeArtifact()?.id
    if (activeId) {
      const artIdx = rows.findIndex((row) => row.kind === "artifact" && row.artifact.id === activeId)
      if (artIdx >= 0) return artIdx
    }
    return 0
  }

  const selectRow = async (row: TreeRow) => {
    if (row.kind === "artifact") {
      setTreeCursor({ artifactId: row.artifact.id })
      await props.selection.selectArtifact(row.artifact, row.artifact.entry)
    } else {
      setTreeCursor({ artifactId: row.artifact.id, entryPath: row.entry.path })
      await props.selection.selectArtifact(row.artifact, row.entry.path)
    }
    contentScroll?.scrollTo(0)
  }

  const moveTree = async (delta: -1 | 1) => {
    const rows = treeRows()
    if (rows.length === 0) return
    const currentIdx = resolvedCursorIndex()
    const baseIdx = currentIdx >= 0 ? currentIdx : 0
    const nextIdx = Math.max(0, Math.min(rows.length - 1, baseIdx + delta))
    const nextRow = rows[nextIdx]
    if (nextRow) {
      await selectRow(nextRow)
    }
  }

  const toggleOrActivateCursor = async () => {
    const rows = treeRows()
    const idx = resolvedCursorIndex()
    const row = idx >= 0 ? rows[idx] : undefined
    if (!row) return
    if (row.kind === "artifact") {
      if (row.isMultiFile) {
        setCollapsedArtifacts((prev) => ({ ...prev, [row.artifact.id]: !prev[row.artifact.id] }))
      } else {
        await selectRow(row)
      }
      return
    }
    await selectRow(row)
  }

  const syncSelectionAfterListChange = async () => {
    const list = props.store.artifacts()
    if (list.length === 0) {
      setTreeCursor(undefined)
      props.selection.clearSelection()
      contentScroll?.scrollTo(0)
      return
    }
    const currentId = props.selection.selectedArtifactId()
    if (!currentId || !list.some((artifact) => artifact.id === currentId)) {
      setTreeCursor({ artifactId: list[0]!.id })
      await props.selection.selectArtifact(list[0]!)
      contentScroll?.scrollTo(0)
    }
  }

  const setScope = async (next: SessionScope) => {
    await props.store.setScope(next)
    await syncSelectionAfterListChange()
  }

  const toggleScope = async () => {
    await props.store.toggleScope()
    await syncSelectionAfterListChange()
  }

  const refreshActive = async () => {
    await props.store.refresh({ reloadArtifactID: activeArtifact()?.id })
    await syncSelectionAfterListChange()
  }

  const options = createMemo(() => props.options ?? parseOptions(props.context.options))
  const plannotatorCommand = createMemo(() =>
    props.plannotatorCommand !== undefined
      ? props.plannotatorCommand
      : detectPlannotator(options().plannotator, props.reviewerDeps),
  )
  const localInFlightReviews = new Set<string>()
  const inFlightReviews = () => props.inFlightReviews ?? localInFlightReviews
  const reviewerStatus = props.reviewerStatus ?? createReviewerStatusTracker()
  const comments = props.commentStore ?? createCommentStore()

  const activeComments = createMemo(() => {
    const art = activeArtifact()
    return art ? comments.list(art.id) : []
  })

  // Clear stale selection snapshot and transient sub-modes only when the active artifact/entry changes.
  let prevTargetKey: string | undefined
  createEffect(() => {
    const nextKey = `${activeArtifact()?.id ?? ""}:${activeEntryPath() ?? ""}`
    if (prevTargetKey !== undefined && prevTargetKey !== nextKey) {
      setPendingSelection(undefined)
      setViewerMode({ kind: "normal" })
    }
    prevTargetKey = nextKey
  })

  const openCommentComposer = () => {
    const resolved = resolveTextEntry("Inline comments")
    if (!resolved) return
    const liveSelection = renderer.getSelection()?.getSelectedText()?.trim()
    const quote = liveSelection || pendingSelection() || undefined
    const lineLabel = quote ? resolveQuoteLineLabel(resolved.text, quote) : undefined
    setViewerMode({
      kind: "compose",
      target: {
        artifactId: resolved.artifact.id,
        entryPath: resolved.entryPath,
        rawContent: resolved.text,
        quote,
        lineLabel,
      },
    })
    queueMicrotask(() => commentInput?.focus())
  }

  const submitComment = (value: string) => {
    const current = viewerMode()
    const text = value.trim()
    if (current.kind === "compose" && text) {
      comments.add({
        artifactId: current.target.artifactId,
        entryPath: current.target.entryPath,
        quote: current.target.quote,
        lineLabel: current.target.lineLabel,
        text,
      })
      setPendingSelection(undefined)
      renderer.clearSelection()
    }
    setViewerMode({ kind: "normal" })
  }

  const cancelCompose = () => {
    setViewerMode({ kind: "normal" })
  }

  const openCommentsList = () => {
    const list = activeComments()
    if (list.length === 0) {
      props.context.ui.toast.show({ message: "No comments on this artifact", variant: "info" })
      return
    }
    setListCursor((cur) => Math.max(0, Math.min(cur, list.length - 1)))
    setViewerMode({ kind: "list" })
  }

  const deleteSelectedComment = () => {
    const art = activeArtifact()
    const list = activeComments()
    if (!art || list.length === 0) {
      setViewerMode({ kind: "normal" })
      return
    }
    const idx = Math.max(0, Math.min(listCursor(), list.length - 1))
    const target = list[idx]
    if (target) {
      comments.remove(art.id, target.id)
    }
    const remaining = comments.list(art.id)
    if (remaining.length === 0) {
      setViewerMode({ kind: "normal" })
      setListCursor(0)
    } else {
      setListCursor(Math.min(idx, remaining.length - 1))
    }
  }

  const sendActiveComments = async (): Promise<boolean> => {
    if (sendingComments) return false
    const art = activeArtifact()
    const list = activeComments()
    if (!art || list.length === 0) {
      props.context.ui.toast.show({ message: "No comments to send", variant: "info" })
      return false
    }
    sendingComments = true
    const formatted = formatArtifactComments(art.title, art.entry, list)
    const sessionID = props.panel.sessionID || props.store.activeSessionID()
    try {
      const delivered = await deliverReviewFeedback(
        {
          formatted,
          sessionID,
          feedbackMode: options().feedbackMode,
          client: props.context.client,
          toast: props.context.ui.toast,
          renderer: props.context.renderer,
        },
        props.reviewerDeps,
      )
      if (!delivered) return false
      comments.clear(art.id)
      setPendingSelection(undefined)
      setViewerMode({ kind: "normal" })
      props.panel.close()
      return true
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      props.context.ui.toast.show({ message: `Failed to send feedback: ${message}`, variant: "error" })
      return false
    } finally {
      sendingComments = false
    }
  }

  const requestClose = () => {
    if (activeComments().length > 0) {
      setViewerMode({ kind: "confirm-close" })
      return
    }
    props.panel.close()
  }

  const resolveTextEntry = (toolLabel: string) => {
    const art = activeArtifact()
    const entry = activeEntryPath()
    const content = activeContent()
    if (!art || !entry) return undefined
    if (!content) {
      props.context.ui.toast.show({ message: "Artifact content not loaded yet", variant: "info" })
      return undefined
    }
    const classified = classifyContent(entry, content)
    if (classified.kind === "binary") {
      props.context.ui.toast.show({
        message: `${toolLabel} only supports text and Markdown Artifact Entries (press b for browser)`,
        variant: "info",
      })
      return undefined
    }
    return { artifact: art, entryPath: entry, text: classified.text }
  }

  const launchPlannotator = () => {
    const cmd = plannotatorCommand()
    if (!cmd) {
      props.context.ui.toast.show({
        message:
          options().plannotator === false
            ? "Plannotator integration is disabled"
            : "plannotator not found on PATH",
        variant: "info",
      })
      return
    }
    const resolved = resolveTextEntry("Plannotator")
    if (!resolved) return
    const sessionID = props.panel.sessionID || props.store.activeSessionID()
    const statusKey = `plannotator:${resolved.artifact.id}:${resolved.entryPath}`
    void reviewWithPlannotator(
      {
        artifact: resolved.artifact,
        entryPath: resolved.entryPath,
        content: resolved.text,
        command: cmd,
        sessionID,
        feedbackMode: options().feedbackMode,
        client: props.context.client,
        toast: props.context.ui.toast,
        renderer: props.context.renderer,
        inFlight: inFlightReviews(),
        onStatus: (status) => reviewerStatus.set(statusKey, status),
      },
      props.reviewerDeps,
    )
  }

  const launchBrowser = () => {
    const art = activeArtifact()
    if (!art) return
    void openInBrowser(
      {
        url: art.url,
        client: props.context.client,
        toast: props.context.ui.toast,
      },
      props.reviewerDeps,
    )
  }

  const launchEditor = () => {
    const resolved = resolveTextEntry("$EDITOR")
    if (!resolved) return
    const currentFiles = activeContent()?.files ?? {}
    void openInEditor(
      {
        entryPath: resolved.entryPath,
        content: resolved.text,
        renderer: props.context.renderer,
        toast: props.context.ui.toast,
        onSave: async (updatedText) => {
          const updateFn = props.context.client.experimental.artifacts.update
          if (!updateFn) return
          const sessionID = props.panel.sessionID || props.store.activeSessionID() || undefined
          const location = props.context.location
          await updateFn({
            artifactID: resolved.artifact.id,
            files: { ...currentFiles, [resolved.entryPath]: updatedText },
            entry: resolved.artifact.entry,
            ...(sessionID ? { sessionID } : {}),
            ...(location ? { location } : {}),
          })
          await props.store.refresh({ reloadArtifactID: resolved.artifact.id })
          props.context.ui.toast.show({
            message: `Saved changes to ${resolved.artifact.title}`,
            variant: "success",
          })
        },
      },
      props.reviewerDeps,
    )
  }

  interface FooterHint {
    readonly key: string
    readonly label: string
  }

  const hintItems = createMemo((): FooterHint[] => {
    const items: FooterHint[] = [{ key: "c", label: "comment" }]
    if (plannotatorCommand()) items.push({ key: "o", label: "plannotator" })
    items.push(
      { key: "e", label: "editor" },
      { key: "b", label: "browser" },
      { key: "f", label: "tree" },
      { key: "a", label: "scope" },
    )
    if (isMarkdownEntry(activeEntryPath())) {
      items.push({ key: "m", label: rawMarkdown() ? "md" : "raw" })
    }
    items.push({ key: "r", label: "refresh" }, { key: "Esc/q", label: "close" })
    return items
  })

  const hintWidth = () =>
    hintItems().reduce(
      (sum, item, index) => sum + (index > 0 ? HINT_SEPARATOR.length : 0) + item.key.length + 1 + item.label.length,
      0,
    )

  props.context.keymap.layer(() => {
    const currentMode = viewerMode().kind
    if (currentMode === "compose") {
      return {
        mode: "global",
        enabled: () => props.panel.focused,
        commands: [
          {
            bind: "escape",
            title: "Cancel comment composer",
            run: () => cancelCompose(),
          },
        ],
      }
    }
    if (currentMode === "list") {
      return {
        mode: "global",
        enabled: () => props.panel.focused,
        commands: [
          {
            bind: "down,j",
            title: "Next comment",
            run: () => {
              const len = activeComments().length
              if (len > 0) setListCursor((cur) => Math.min(len - 1, cur + 1))
            },
          },
          {
            bind: "up,k",
            title: "Previous comment",
            run: () => {
              setListCursor((cur) => Math.max(0, cur - 1))
            },
          },
          {
            bind: "d,backspace",
            title: "Delete selected comment",
            run: () => deleteSelectedComment(),
          },
          {
            bind: "shift+s",
            title: "Send queued comments and close",
            run: async () => {
              await sendActiveComments()
            },
          },
          {
            bind: "escape,shift+c,q",
            title: "Close comments list",
            run: () => setViewerMode({ kind: "normal" }),
          },
        ],
      }
    }
    if (currentMode === "confirm-close") {
      return {
        mode: "global",
        enabled: () => props.panel.focused,
        commands: [
          {
            bind: "return,y,shift+y",
            title: "Send unsent comments and close",
            run: async () => {
              await sendActiveComments()
            },
          },
          {
            bind: "n,shift+n",
            title: "Close without sending comments",
            run: () => {
              setViewerMode({ kind: "normal" })
              props.panel.close()
            },
          },
          {
            bind: "escape",
            title: "Cancel close",
            run: () => setViewerMode({ kind: "normal" }),
          },
        ],
      }
    }
    return {
      mode: "global",
      enabled: () => props.panel.focused,
      commands: [
        {
          bind: "tab",
          title: "Switch focus between viewer and tree",
          run: () => {
            if (!treeVisible()) return
            setFocusPane((pane) => {
              const next = pane === "viewer" ? "tree" : "viewer"
              if (next === "tree" && !treeCursor() && activeArtifact()) {
                setTreeCursor({ artifactId: activeArtifact()!.id })
              }
              return next
            })
          },
        },
        {
          bind: "down,j",
          title: "Scroll down or move down in tree",
          run: () => {
            if (isTreeFocused()) {
              return moveTree(1)
            }
            contentScroll?.scrollBy(1)
          },
        },
        {
          bind: "up,k",
          title: "Scroll up or move up in tree",
          run: () => {
            if (isTreeFocused()) {
              return moveTree(-1)
            }
            contentScroll?.scrollBy(-1)
          },
        },
        {
          bind: "return,space",
          title: "Expand or select artifact in tree",
          run: () => {
            if (isTreeFocused()) {
              return toggleOrActivateCursor()
            }
          },
        },
        {
          bind: "c",
          title: "Add inline comment",
          run: () => openCommentComposer(),
        },
        {
          bind: "shift+s",
          title: "Send queued comments and close",
          run: async () => {
            await sendActiveComments()
          },
        },
        {
          bind: "shift+c",
          title: "Inspect queued comments",
          run: () => openCommentsList(),
        },
        {
          bind: "m",
          title: "Toggle raw Markdown",
          run: () => {
            if (isMarkdownEntry(activeEntryPath())) {
              setRawMarkdown((raw) => !raw)
            }
          },
        },
        {
          bind: "f",
          title: "Toggle artifact tree",
          run: () => {
            setTreeVisible((visible) => !visible)
          },
        },
        {
          bind: "a",
          title: "Toggle session scope",
          run: () => toggleScope(),
        },
        {
          bind: "r",
          title: "Refresh artifacts",
          run: () => refreshActive(),
        },
        {
          bind: "o",
          title: "Open in plannotator",
          run: () => launchPlannotator(),
        },
        {
          bind: "b",
          title: "Open artifact in browser",
          run: () => launchBrowser(),
        },
        {
          bind: "e",
          title: "Open in $EDITOR",
          run: () => launchEditor(),
        },
        {
          bind: "escape,q",
          title: "Close artifact viewer",
          run: () => requestClose(),
        },
      ],
    }
  })

  const showDistinctEntry = () => {
    const art = activeArtifact()
    const entry = activeEntryPath()
    return Boolean(art && entry && entry !== art.title)
  }

  const versionLabel = `v${PLUGIN_VERSION}`
  const commentStatus = () => {
    const count = activeComments().length
    if (count > 0) return `${count} comment${count === 1 ? "" : "s"} · S send · C list`
    if (pendingSelection()) return "Selection ready · c comment"
    return ""
  }
  const footerStatus = () => reviewerStatus.text() ?? commentStatus()
  // Only show the idle version when it fits without clipping or squeezing hints.
  const idleVersion = () =>
    props.panel.width >= hintWidth() + versionLabel.length + FOOTER_PADDING_X * 2 + FOOTER_GAP ? versionLabel : ""
  const footerLeftText = () => footerStatus() || idleVersion()

  return (
    <box width="100%" height="100%" flexDirection="column" backgroundColor={colors().bgBase}>
      <box
        height={2}
        flexShrink={0}
        flexDirection="row"
        paddingLeft={2}
        paddingRight={2}
        gap={2}
        border={["bottom"]}
        borderColor={colors().border}
      >
        <box flexDirection="row" flexGrow={1} minWidth={0} gap={1}>
          <text fg={colors().textBase} attributes={TextAttributes.BOLD} wrapMode="none" truncate>
            {activeArtifact()?.title ?? "Artifacts"}
          </text>
          <Show when={showDistinctEntry()}>
            <text fg={colors().textMuted} wrapMode="none" truncate>
              {`· ${activeEntryPath()}`}
            </text>
          </Show>
        </box>
        <box flexDirection="row" flexShrink={0}>
          <Show when={activeArtifact()}>
            {(art) => (
              <text fg={colors().accent} wrapMode="none">
                {`[${providerLabel(art().provider)}]`}
              </text>
            )}
          </Show>
        </box>
      </box>
      <box flexDirection="row" flexGrow={1} minHeight={0}>
        <ContentView
          context={props.context}
          artifact={activeArtifact()}
          entryPath={activeEntryPath()}
          content={activeContent()}
          scope={props.store.scope()}
          loading={props.store.loading()}
          error={props.store.error()}
          rawMarkdown={rawMarkdown()}
          onScrollRef={(scroll) => {
            contentScroll = scroll
          }}
          onSelectionChange={(text) => setPendingSelection(text)}
        />
        <Show when={treeVisible()}>
          <TreeView
            context={props.context}
            tree={props.store.tree()}
            scope={props.store.scope()}
            width={treeWidth()}
            focused={isTreeFocused()}
            selectedArtifactId={activeArtifact()?.id}
            selectedEntryPath={activeEntryPath()}
            cursor={treeCursor() ?? (activeArtifact() ? { artifactId: activeArtifact()!.id } : undefined)}
            collapsedArtifacts={collapsedArtifacts()}
            onSetScope={(next) => void setScope(next)}
            onSelectArtifact={(art: ArtifactInfo, entryPath?: string) => {
              setTreeCursor(entryPath ? { artifactId: art.id, entryPath } : { artifactId: art.id })
              contentScroll?.scrollTo(0)
              void props.selection.selectArtifact(art, entryPath)
            }}
            onToggleArtifact={(id) =>
              setCollapsedArtifacts((prev) => ({ ...prev, [id]: !prev[id] }))
            }
          />
        </Show>
      </box>
      <Show
        when={(() => {
          const current = viewerMode()
          return current.kind === "compose" ? current.target : undefined
        })()}
      >
        {(target) => (
          <box
            flexShrink={0}
            flexDirection="column"
            paddingLeft={2}
            paddingRight={2}
            paddingTop={1}
            paddingBottom={1}
            border={["top"]}
            borderColor={colors().accent}
            backgroundColor={colors().bgRaised}
          >
            <box flexDirection="row" justifyContent="space-between" gap={2}>
              <text fg={colors().accent} attributes={TextAttributes.BOLD} wrapMode="none" truncate>
                {target().quote
                  ? `On: "${truncateInline(target().quote!, 72)}"${target().lineLabel ? ` (${target().lineLabel})` : ""}`
                  : `General comment on ${target().entryPath}`}
              </text>
              <text fg={colors().textFaint} wrapMode="none">
                Enter add · Esc cancel
              </text>
            </box>
            <input
              ref={(el: InputRenderable) => {
                commentInput = el
              }}
              focused={true}
              width="100%"
              placeholder="Write comment…"
              backgroundColor={colors().bgBase}
              focusedBackgroundColor={colors().bgBase}
              textColor={colors().textBase}
              focusedTextColor={colors().textBase}
              placeholderColor={colors().textFaint}
              onSubmit={(value) => submitComment(typeof value === "string" ? value : (commentInput?.value ?? ""))}
            />
          </box>
        )}
      </Show>
      <Show when={viewerMode().kind === "list"}>
        <box
          flexShrink={0}
          flexDirection="column"
          paddingLeft={2}
          paddingRight={2}
          paddingTop={1}
          paddingBottom={1}
          border={["top"]}
          borderColor={colors().accent}
          backgroundColor={colors().bgRaised}
        >
          <box flexDirection="row" justifyContent="space-between" gap={2}>
            <text fg={colors().accent} attributes={TextAttributes.BOLD} wrapMode="none">
              {`Comments (${activeComments().length})`}
            </text>
            <text fg={colors().textFaint} wrapMode="none">
              j/k select · d delete · S send · Esc back
            </text>
          </box>
          <scrollbox maxHeight={6}>
            <box flexDirection="column">
              <For each={activeComments()}>
                {(item, idx) => {
                  const selected = () => idx() === Math.min(listCursor(), activeComments().length - 1)
                  const prefix = () => {
                    const parts: string[] = [`${idx() + 1}.`]
                    if (item.entryPath && item.entryPath !== activeArtifact()?.entry) {
                      parts.push(`[${item.entryPath}]`)
                    }
                    if (item.lineLabel) parts.push(`(${item.lineLabel})`)
                    if (item.quote) parts.push(`"${truncateInline(item.quote, 32)}"`)
                    return parts.join(" ")
                  }
                  return (
                    <text
                      fg={selected() ? colors().textBase : colors().textMuted}
                      bg={selected() ? colors().bgSelection : undefined}
                      wrapMode="none"
                      truncate
                    >
                      {`${selected() ? "▸" : " "} ${prefix()} → ${truncateInline(item.text, 48)}`}
                    </text>
                  )
                }}
              </For>
            </box>
          </scrollbox>
        </box>
      </Show>
      <Show when={viewerMode().kind === "confirm-close"}>
        <box
          flexShrink={0}
          flexDirection="row"
          justifyContent="space-between"
          paddingLeft={2}
          paddingRight={2}
          height={2}
          border={["top"]}
          borderColor={colors().warning}
          backgroundColor={colors().bgRaised}
          gap={2}
        >
          <text fg={colors().warning} attributes={TextAttributes.BOLD} wrapMode="none" truncate>
            {`${activeComments().length} unsent comment${activeComments().length === 1 ? "" : "s"} — Send? [Y/n]`}
          </text>
          <text fg={colors().textMuted} wrapMode="none">
            Enter/y send · n close · Esc cancel
          </text>
        </box>
      </Show>
      <box
        height={2}
        flexShrink={0}
        flexDirection="row"
        paddingLeft={FOOTER_PADDING_X}
        paddingRight={FOOTER_PADDING_X}
        gap={footerLeftText() ? FOOTER_GAP : 0}
        border={["top"]}
        borderColor={colors().border}
      >
        <box flexGrow={1} flexShrink={footerStatus() ? 1 : 100} minWidth={0}>
          <text
            fg={footerStatus() ? colors().accent : colors().textFaint}
            attributes={footerStatus() ? TextAttributes.BOLD : 0}
            wrapMode="none"
            truncate
          >
            {footerLeftText()}
          </text>
        </box>
        {/* Give active status shrink priority over trailing shortcut hints on narrow terminals. */}
        <box flexShrink={footerStatus() ? 100 : 1} minWidth={0}>
          <text wrapMode="none" truncate>
            <For each={hintItems()}>
              {(item, index) => (
                <>
                  <Show when={index() > 0}>
                    <span style={{ fg: colors().textFaint }}>{HINT_SEPARATOR}</span>
                  </Show>
                  <span style={{ fg: colors().textMuted }}>
                    <b>{item.key}</b>
                  </span>
                  <span style={{ fg: colors().textFaint }}>{` ${item.label}`}</span>
                </>
              )}
            </For>
          </text>
        </box>
      </box>
    </box>
  )
}
