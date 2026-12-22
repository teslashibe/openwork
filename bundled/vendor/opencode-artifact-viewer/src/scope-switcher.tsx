/** @jsxImportSource @opentui/solid */
import { TextAttributes } from "@opentui/core"
import { leftClick, panelThemeColors } from "./theme.ts"
import type { PluginContext, SessionScope } from "./types.ts"

/** Inline `Session / All` segmented control shared by ArtifactSidebar and TreeView headers. */
export function ScopeSwitcher(props: {
  readonly context: PluginContext
  readonly scope: SessionScope
  readonly onSetScope: (scope: SessionScope) => void
}) {
  const colors = () => panelThemeColors(props.context)
  return (
    <box flexDirection="row" flexShrink={0}>
      <text
        fg={props.scope === "current" ? colors().textBase : colors().textMuted}
        attributes={props.scope === "current" ? TextAttributes.BOLD : 0}
        wrapMode="none"
        onMouseUp={leftClick(() => props.onSetScope("current"))}
      >
        Session
      </text>
      <text fg={colors().textFaint} wrapMode="none">
        {" / "}
      </text>
      <text
        fg={props.scope === "all" ? colors().warning : colors().textFaint}
        attributes={props.scope === "all" ? TextAttributes.BOLD : 0}
        wrapMode="none"
        onMouseUp={leftClick(() => props.onSetScope("all"))}
      >
        All
      </text>
    </box>
  )
}
