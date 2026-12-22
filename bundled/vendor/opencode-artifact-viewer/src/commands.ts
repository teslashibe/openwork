import type { ArtifactSelection } from "./state.ts"
import { ARTIFACTS_PANEL_NAME } from "./state.ts"
import type { ArtifactStore } from "./store.ts"
import { findArtifact } from "./tree.ts"
import type { ArtifactsPluginOptions, PluginContext } from "./types.ts"

/** Register the single `/artifact [name]` slash command and command palette entry. */
export function ArtifactCommands(props: {
  readonly context: PluginContext
  readonly options: ArtifactsPluginOptions
  readonly store: ArtifactStore
  readonly selection: ArtifactSelection
}) {
  props.context.keymap.layer(() => ({
    mode: "global",
    commands: [
      {
        id: "artifacts.open",
        title: "Open artifact viewer",
        slash: { name: props.options.slash, arguments: true },
        palette: true,
        bind: false,
        async run(input?: string) {
          const query = input?.trim() ?? ""
          const route = props.context.ui.router?.current()
          const sessionID = route?.type === "session" ? route.sessionID : props.store.activeSessionID()
          const current = props.context.ui.panel.current()

          if (
            !query &&
            current?.name === ARTIFACTS_PANEL_NAME &&
            (!sessionID || current.sessionID === sessionID)
          ) {
            props.context.ui.panel.close()
            return
          }

          if (sessionID) {
            await props.store.ensureSession(sessionID)
          }

          const list = props.store.artifacts()
          if (list.length === 0) {
            props.selection.clearSelection()
            if (query) {
              const emptyReason =
                props.store.scope() === "all" ? "no project artifacts" : "no artifacts in this session"
              props.context.ui.toast.show({
                message: `No artifact matching "${query}" — ${emptyReason}`,
                variant: "info",
              })
            }
            props.selection.openPanel()
            return
          }

          if (!query) {
            await props.selection.openArtifact(list[0]!)
            return
          }

          const matched = findArtifact(list, query)
          if (matched) {
            await props.selection.openArtifact(matched)
            return
          }

          props.context.ui.toast.show({
            message: `No artifact matching "${query}" — showing latest`,
            variant: "info",
          })
          await props.selection.openArtifact(list[0]!)
        },
      },
    ],
  }))

  return null
}
