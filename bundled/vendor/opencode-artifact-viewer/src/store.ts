import { createMemo, createSignal } from "solid-js"
import { buildArtifactTree, sortArtifactsNewestFirst, type ArtifactTree } from "./tree.ts"
import type { ArtifactContent, ArtifactInfo, PluginContext, SessionScope } from "./types.ts"

export interface ArtifactStore {
  readonly scope: () => SessionScope
  readonly activeSessionID: () => string
  readonly rootSessionID: () => string
  readonly artifacts: () => readonly ArtifactInfo[]
  readonly contents: () => ReadonlyMap<string, ArtifactContent>
  readonly tree: () => ArtifactTree
  readonly loading: () => boolean
  readonly error: () => string | undefined
  resolveRootSessionID(sessionID: string): string
  ensureSession(sessionID: string): Promise<void>
  setScope(scope: SessionScope): Promise<void>
  toggleScope(): Promise<void>
  refresh(options?: { readonly sessionID?: string; readonly reloadArtifactID?: string }): Promise<void>
  getContent(artifactID: string): ArtifactContent | undefined
  loadContent(artifactID: string, force?: boolean): Promise<ArtifactContent | undefined>
  loadBinary(artifactID: string, path: string): Promise<Uint8Array>
  setTrackedArtifactID(artifactID: string | undefined): void
  dispose(): void
}

function scopeCacheKey(scope: SessionScope, rootSessionID: string): string | undefined {
  if (scope === "all") return "all:*"
  return rootSessionID ? `current:${rootSessionID}` : undefined
}

/** Reactive `/api/experimental/artifacts` store with SSE invalidation and root-session resolution. */
export function createArtifactStore(context: PluginContext): ArtifactStore {
  const [scope, setScopeSignal] = createSignal<SessionScope>("current")
  const [activeSessionID, setActiveSessionID] = createSignal("")
  const [artifacts, setArtifacts] = createSignal<readonly ArtifactInfo[]>([])
  const [contents, setContents] = createSignal<ReadonlyMap<string, ArtifactContent>>(new Map())
  const [loading, setLoading] = createSignal(false)
  const [error, setError] = createSignal<string | undefined>(undefined)

  let trackedArtifactID: string | undefined
  let loadedForKey: string | undefined
  let refreshSeq = 0
  let cacheGeneration = 0
  const inFlightContent = new Map<string, Promise<ArtifactContent | undefined>>()

  const withLocation = <T extends Record<string, unknown>>(params: T) =>
    context.location ? { ...params, location: context.location } : params

  const resolveRootSessionID = (sessionID: string): string => {
    if (!sessionID) return ""
    return context.data.session.root(sessionID) || sessionID
  }

  const rootSessionID = createMemo(() => resolveRootSessionID(activeSessionID()))
  const tree = createMemo(() => buildArtifactTree(artifacts(), contents()))

  const refresh = async (options?: { readonly sessionID?: string; readonly reloadArtifactID?: string }) => {
    if (options?.sessionID !== undefined) {
      setActiveSessionID(options.sessionID)
    }
    const seq = ++refreshSeq
    const currentScope = scope()
    const root = resolveRootSessionID(options?.sessionID ?? activeSessionID())
    const key = scopeCacheKey(currentScope, root)
    if (!key) {
      loadedForKey = undefined
      setArtifacts([])
      setError(undefined)
      setLoading(false)
      return
    }

    const sessionID = currentScope === "current" ? root : undefined
    setLoading(true)
    setError(undefined)
    try {
      const response = await context.client.experimental.artifacts.list(
        withLocation(sessionID ? { sessionID } : {}),
      )
      if (seq !== refreshSeq) return
      loadedForKey = key
      setArtifacts(sortArtifactsNewestFirst(response.data ?? []))
      const reloadID = options?.reloadArtifactID ?? trackedArtifactID
      if (reloadID) {
        await loadContent(reloadID, true)
      }
    } catch (err) {
      if (seq !== refreshSeq) return
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (seq === refreshSeq) setLoading(false)
    }
  }

  const ensureSession = async (sessionID: string) => {
    if (!sessionID) return
    setActiveSessionID(sessionID)
    const key = scopeCacheKey(scope(), resolveRootSessionID(sessionID))
    if (key && loadedForKey === key) return
    await refresh({ sessionID })
  }

  const setScope = async (next: SessionScope) => {
    if (scope() === next) return
    setScopeSignal(next)
    await refresh()
  }

  const toggleScope = async () => {
    await setScope(scope() === "current" ? "all" : "current")
  }

  const getContent = (artifactID: string): ArtifactContent | undefined => contents().get(artifactID)

  const loadContent = async (artifactID: string, force = false): Promise<ArtifactContent | undefined> => {
    if (!artifactID) return undefined
    if (!force) {
      const cached = contents().get(artifactID)
      if (cached) return cached
      const pending = inFlightContent.get(artifactID)
      if (pending) return pending
    }

    const gen = cacheGeneration
    const run = async (): Promise<ArtifactContent | undefined> => {
      try {
        const response = await context.client.experimental.artifacts.get(
          withLocation({ artifactID }),
        )
        if (gen === cacheGeneration) {
          const next = new Map(contents())
          next.set(artifactID, response.data)
          setContents(next)
        }
        return response.data
      } catch (err) {
        if (gen === cacheGeneration) {
          setError(err instanceof Error ? err.message : String(err))
        }
        return undefined
      } finally {
        if (inFlightContent.get(artifactID) === request) {
          inFlightContent.delete(artifactID)
        }
      }
    }

    const request = run()
    inFlightContent.set(artifactID, request)
    return request
  }

  const loadBinary = (artifactID: string, path: string): Promise<Uint8Array> =>
    context.client.experimental.artifacts.view(withLocation({ artifactID, path }))

  const unsubscribe = context.data.on("artifact.updated", () => {
    cacheGeneration++
    inFlightContent.clear()
    const prev = contents()
    const kept = trackedArtifactID ? prev.get(trackedArtifactID) : undefined
    setContents(kept ? new Map([[trackedArtifactID!, kept]]) : new Map())
    void refresh({ reloadArtifactID: trackedArtifactID })
  })

  return {
    scope,
    activeSessionID,
    rootSessionID,
    artifacts,
    contents,
    tree,
    loading,
    error,
    resolveRootSessionID,
    ensureSession,
    setScope,
    toggleScope,
    refresh,
    getContent,
    loadContent,
    loadBinary,
    setTrackedArtifactID(artifactID) {
      trackedArtifactID = artifactID
    },
    dispose() {
      unsubscribe()
    },
  }
}
