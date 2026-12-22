/** @jsxImportSource @opentui/solid */
import { Show } from "solid-js"
import { ArtifactCommands } from "./commands.ts"
import { createCommentStore } from "./comments.ts"
import { parseOptions } from "./options.ts"
import { createPlannotatorDetector, type ReviewerDeps } from "./reviewers.ts"
import { PLUGIN_ID, PLUGIN_VERSION } from "./server.ts"
import { ArtifactSidebar } from "./sidebar.tsx"
import { ARTIFACTS_PANEL_NAME, createArtifactSelection, createReviewerStatusTracker } from "./state.ts"
import { createArtifactStore } from "./store.ts"
import type { PanelInput, PluginContext } from "./types.ts"
import { ViewerPanel } from "./viewer-panel.tsx"

export { PLUGIN_ID, PLUGIN_VERSION }

/** OpenCode v2 TUI plugin entrypoint (`exports["./tui"]`). */
export const setup = (context: PluginContext, reviewerDeps?: ReviewerDeps) => {
  const options = parseOptions(context.options)
  const store = createArtifactStore(context)
  const selection = createArtifactSelection(context, store)
  const plannotatorCommand = createPlannotatorDetector(reviewerDeps).detect(options.plannotator)
  const inFlightReviews = new Set<string>()
  const reviewerStatus = createReviewerStatusTracker()
  const commentStore = createCommentStore()

  const cleanups: Array<(() => void) | undefined> = []

  if (options.sidebar) {
    // Do not destructure `props`: reading `props.sessionID` inside JSX preserves
    // OpenCode v2's reactive Slot proxy across session tab switches.
    cleanups.push(
      context.ui.slot({
        append: "sidebar.content",
        render: (props: { readonly sessionID?: string }) => (
          <ArtifactSidebar
            sessionID={props.sessionID ?? ""}
            context={context}
            store={store}
            selection={selection}
          />
        ),
      }),
    )
  }

  cleanups.push(
    context.ui.slot({
      append: "session.panel",
      render: (panel: PanelInput) => (
        <Show when={panel.name === ARTIFACTS_PANEL_NAME}>
          <ViewerPanel
            context={context}
            options={options}
            store={store}
            selection={selection}
            panel={panel}
            plannotatorCommand={plannotatorCommand}
            inFlightReviews={inFlightReviews}
            reviewerStatus={reviewerStatus}
            commentStore={commentStore}
            reviewerDeps={reviewerDeps}
          />
        </Show>
      ),
    }),
  )

  cleanups.push(
    context.ui.slot({
      append: "app",
      render: () => <ArtifactCommands context={context} options={options} store={store} selection={selection} />,
    }),
  )

  return () => {
    for (const cleanup of cleanups) cleanup?.()
    store.dispose()
  }
}

const plugin = { id: PLUGIN_ID, setup }
export default plugin
