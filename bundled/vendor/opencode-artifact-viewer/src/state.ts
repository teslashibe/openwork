import { createSignal } from "solid-js"
import type { ArtifactStore } from "./store.ts"
import type { ArtifactInfo, PluginContext } from "./types.ts"

export const ARTIFACTS_PANEL_NAME = "artifacts"

export interface ArtifactSelection {
  readonly selectedArtifactId: () => string | undefined
  readonly selectedEntryPath: () => string | undefined
  clearSelection(): void
  selectArtifact(artifact: ArtifactInfo, entryPath?: string): Promise<void>
  openPanel(): boolean
  openArtifact(artifact: ArtifactInfo, entryPath?: string): Promise<boolean>
}

/** Shared Artifact/Entry selection and fullscreen Viewer Panel launcher. */
export function createArtifactSelection(context: PluginContext, store: ArtifactStore): ArtifactSelection {
  const [selectedArtifactId, setSelectedArtifactId] = createSignal<string | undefined>(undefined)
  const [selectedEntryPath, setSelectedEntryPath] = createSignal<string | undefined>(undefined)

  const clearSelection = () => {
    setSelectedArtifactId(undefined)
    setSelectedEntryPath(undefined)
    store.setTrackedArtifactID(undefined)
  }

  const applySelection = (artifact: ArtifactInfo, entryPath?: string) => {
    setSelectedArtifactId(artifact.id)
    setSelectedEntryPath(entryPath ?? artifact.entry)
    store.setTrackedArtifactID(artifact.id)
  }

  const selectArtifact = async (artifact: ArtifactInfo, entryPath?: string): Promise<void> => {
    applySelection(artifact, entryPath)
    await store.loadContent(artifact.id)
  }

  const openPanel = (): boolean => {
    context.ui.dialog?.clear()
    return context.ui.panel.open(ARTIFACTS_PANEL_NAME, { presentation: "fullscreen" })
  }

  const openArtifact = async (artifact: ArtifactInfo, entryPath?: string): Promise<boolean> => {
    applySelection(artifact, entryPath)
    const opened = openPanel()
    await store.loadContent(artifact.id)
    return opened
  }

  return {
    selectedArtifactId,
    selectedEntryPath,
    clearSelection,
    selectArtifact,
    openPanel,
    openArtifact,
  }
}

export interface ReviewerStatusTracker {
  readonly text: () => string | undefined
  set(key: string, status: string | undefined): void
}

/** Reactive status tracker for in-flight external reviewer actions. */
export function createReviewerStatusTracker(): ReviewerStatusTracker {
  const [entries, setEntries] = createSignal<ReadonlyArray<readonly [string, string]>>([])
  return {
    text: () => {
      const list = entries()
      return list.length > 0 ? list[list.length - 1]![1] : undefined
    },
    set(key: string, status: string | undefined) {
      setEntries((prev) => {
        const filtered = prev.filter(([k]) => k !== key)
        return status ? [...filtered, [key, status] as const] : filtered
      })
    },
  }
}
