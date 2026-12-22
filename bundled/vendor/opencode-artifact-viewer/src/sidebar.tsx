/** @jsxImportSource @opentui/solid */
import { TextAttributes } from "@opentui/core"
import { createEffect, createSignal, For, Show } from "solid-js"
import type { ArtifactSelection } from "./state.ts"
import { ScopeSwitcher } from "./scope-switcher.tsx"
import type { ArtifactStore } from "./store.ts"
import { leftClick, panelThemeColors } from "./theme.ts"
import type { ArtifactNode } from "./tree.ts"
import type { PluginContext } from "./types.ts"

function ArtifactTitleRow(props: {
  readonly label: string
  readonly selected: boolean
  readonly colors: { readonly base: string; readonly accent: string }
  readonly onClick: () => void
}) {
  return (
    <box flexDirection="row" paddingLeft={1} onMouseUp={leftClick(props.onClick)}>
      <text
        fg={props.selected ? props.colors.accent : props.colors.base}
        attributes={props.selected ? TextAttributes.BOLD : 0}
        wrapMode="none"
        truncate
      >
        {props.label}
      </text>
    </box>
  )
}

/** Compact, foldable Artifact Sidebar tree mounted in OpenCode's `sidebar.content` slot. */
export function ArtifactSidebar(props: {
  readonly sessionID: string
  readonly context: PluginContext
  readonly store: ArtifactStore
  readonly selection: ArtifactSelection
}) {
  const [sectionOpen, setSectionOpen] = createSignal(true)
  const [collapsedGroups, setCollapsedGroups] = createSignal<Record<string, boolean>>({})
  const [expandedArtifacts, setExpandedArtifacts] = createSignal<Record<string, boolean>>({})

  createEffect(() => {
    const sid = props.sessionID
    if (sid) {
      void props.store.ensureSession(sid)
    }
  })

  const colors = () => {
    const c = panelThemeColors(props.context)
    return { base: c.textBase, muted: c.textMuted, accent: c.accent }
  }
  const tree = () => props.store.tree()

  const isGroupOpen = (provider: string) => !collapsedGroups()[provider]
  const toggleGroup = (provider: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [provider]: !prev[provider] }))
  }

  const isArtifactOpen = (artifactId: string) => Boolean(expandedArtifacts()[artifactId])
  const toggleArtifact = (artifactId: string) => {
    setExpandedArtifacts((prev) => ({ ...prev, [artifactId]: !prev[artifactId] }))
  }

  const renderArtifactRow = (node: ArtifactNode) => {
    const isSelected = () => props.selection.selectedArtifactId() === node.artifact.id
    return (
      <Show
        when={node.isMultiFile}
        fallback={
          <ArtifactTitleRow
            label={`• ${node.artifact.title}`}
            selected={isSelected()}
            colors={colors()}
            onClick={() => void props.selection.openArtifact(node.artifact)}
          />
        }
      >
        <box flexDirection="column">
          <ArtifactTitleRow
            label={`${isArtifactOpen(node.artifact.id) ? "▼" : "▶"} ${node.artifact.title}`}
            selected={isSelected()}
            colors={colors()}
            onClick={() => toggleArtifact(node.artifact.id)}
          />
          <Show when={isArtifactOpen(node.artifact.id)}>
            <For each={node.entries}>
              {(entry) => {
                const entrySelected = () =>
                  isSelected() && props.selection.selectedEntryPath() === entry.path
                return (
                  <box
                    flexDirection="row"
                    paddingLeft={3}
                    onMouseUp={leftClick(() => {
                      void props.selection.openArtifact(node.artifact, entry.path)
                    })}
                  >
                    <text
                      fg={entrySelected() ? colors().accent : colors().muted}
                      wrapMode="none"
                      truncate
                    >
                      {entry.label}
                    </text>
                  </box>
                )
              }}
            </For>
          </Show>
        </box>
      </Show>
    )
  }

  return (
    <Show when={tree().totalCount > 0}>
      <box flexDirection="column" flexShrink={0}>
        {/* Keep header 1-row fixed height so sibling overflow never collapses Session / All in OpenTUI >=0.9. */}
        <box flexDirection="row" height={1} flexShrink={0} gap={1}>
          <box
            flexGrow={1}
            minWidth={0}
            onMouseUp={leftClick(() => setSectionOpen((open) => !open))}
          >
            <text fg={colors().base} attributes={TextAttributes.BOLD} wrapMode="none" truncate>
              {`${sectionOpen() ? "▼" : "▶"} Artifacts (${tree().totalCount})`}
            </text>
          </box>
          <ScopeSwitcher
            context={props.context}
            scope={props.store.scope()}
            onSetScope={(next) => {
              void props.store.setScope(next)
            }}
          />
        </box>
        <Show when={sectionOpen()}>
          <box flexDirection="column">
            <For each={tree().groups}>
              {(group) => (
                <box flexDirection="column">
                  <Show when={tree().showGroupHeaders}>
                    <box
                      flexDirection="row"
                      paddingLeft={1}
                      onMouseUp={leftClick(() => toggleGroup(group.provider))}
                    >
                      <text fg={colors().muted} wrapMode="none">
                        {`${isGroupOpen(group.provider) ? "▼" : "▶"} ${group.label}`}
                      </text>
                    </box>
                  </Show>
                  <Show when={!tree().showGroupHeaders || isGroupOpen(group.provider)}>
                    <For each={group.artifacts}>{renderArtifactRow}</For>
                  </Show>
                </box>
              )}
            </For>
          </box>
        </Show>
      </box>
    </Show>
  )
}
