import { slugifyArtifactId, type ClaudeArtifactStore, type ClaudeManifestEntry } from "./claude-bridge.ts"
import type { ArtifactInfo, LocationRef, PluginClient } from "./types.ts"

export interface ClaudeSyncOptions {
  readonly claudeStore: ClaudeArtifactStore
  readonly client: PluginClient
  readonly location?: LocationRef
  readonly sessionID?: string
  readonly provider?: string
}

export interface ClaudeSyncResult {
  readonly importedToOpenCode: string[]
  readonly exportedToClaude: string[]
  readonly updatedInOpenCode: string[]
  readonly updatedInClaude: string[]
}

/**
 * Bidirectional sync between a local Claude Desktop artifact directory (`ClaudeArtifactStore`)
 * and OpenCode's `/api/experimental/artifacts` API.
 */
export async function syncClaudeWithOpenCode(options: ClaudeSyncOptions): Promise<ClaudeSyncResult> {
  const importedToOpenCode: string[] = []
  const exportedToClaude: string[] = []
  const updatedInOpenCode: string[] = []
  const updatedInClaude: string[] = []

  const withLoc = <T extends Record<string, unknown>>(params: T) =>
    options.location ? { ...params, location: options.location } : params

  const claudeList = await options.claudeStore.list()
  const ocResponse = await options.client.experimental.artifacts.list(withLoc({}))
  const ocList = ocResponse.data
  const ocById = new Map<string, ArtifactInfo>(ocList.map((info) => [info.id, info]))

  // Index Claude entries by their linked OpenCode ID and by normalized title/slug.
  const claudeByOcId = new Map<string, ClaudeManifestEntry>()
  const claudeBySlug = new Map<string, ClaudeManifestEntry>()
  for (const entry of claudeList) {
    claudeBySlug.set(entry.id, entry)
    if (entry.opencodeArtifactId) {
      claudeByOcId.set(entry.opencodeArtifactId, entry)
    }
  }

  // 1. Sync Claude Desktop artifacts -> OpenCode
  for (const claudeEntry of claudeList) {
    const record = await options.claudeStore.read(claudeEntry.id)
    if (!record) continue
    const linkedOc =
      (claudeEntry.opencodeArtifactId ? ocById.get(claudeEntry.opencodeArtifactId) : undefined) ??
      ocList.find((info) => slugifyArtifactId(info.title) === claudeEntry.id)

    const entryFile = claudeEntry.entry && record.files[claudeEntry.entry] !== undefined ? claudeEntry.entry : "index.html"

    if (!linkedOc) {
      if (!options.client.experimental.artifacts.create) continue
      const created = await options.client.experimental.artifacts.create(
        withLoc({
          title: claudeEntry.name,
          files: record.files,
          entry: entryFile,
          provider: options.provider ?? "local",
          ...(options.sessionID ?? claudeEntry.createdBySessionId
            ? { sessionID: options.sessionID ?? claudeEntry.createdBySessionId }
            : {}),
        }),
      )
      await options.claudeStore.write({
        slug: claudeEntry.id,
        title: claudeEntry.name,
        description: claudeEntry.description,
        files: record.files,
        entry: entryFile,
        opencodeArtifactId: created.data.id,
        sessionID: created.data.sessionID,
      })
      ocById.set(created.data.id, created.data)
      claudeByOcId.set(created.data.id, claudeEntry)
      importedToOpenCode.push(created.data.id)
      continue
    }

    const claudeTime = claudeEntry.updatedAt ?? claudeEntry.createdAt
    if (claudeTime > linkedOc.time.updated + 500 && options.client.experimental.artifacts.update) {
      const updated = await options.client.experimental.artifacts.update(
        withLoc({
          artifactID: linkedOc.id,
          title: claudeEntry.name,
          files: record.files,
          entry: entryFile,
          ...(linkedOc.sessionID ? { sessionID: linkedOc.sessionID } : {}),
        }),
      )
      ocById.set(linkedOc.id, updated.data)
      updatedInOpenCode.push(linkedOc.id)
    }
  }

  // 2. Sync OpenCode artifacts -> Claude Desktop
  for (const ocInfo of ocById.values()) {
    const linkedClaude =
      claudeByOcId.get(ocInfo.id) ?? claudeBySlug.get(slugifyArtifactId(ocInfo.title))

    if (!linkedClaude) {
      const contentRes = await options.client.experimental.artifacts.get(withLoc({ artifactID: ocInfo.id }))
      const files = contentRes.data.files
      if (Object.keys(files).length === 0) continue
      const written = await options.claudeStore.write({
        slug: slugifyArtifactId(ocInfo.title),
        title: ocInfo.title,
        files,
        entry: ocInfo.entry,
        sessionID: ocInfo.sessionID,
        opencodeArtifactId: ocInfo.id,
      })
      exportedToClaude.push(written.id)
      continue
    }

    const claudeTime = linkedClaude.updatedAt ?? linkedClaude.createdAt
    if (ocInfo.time.updated > claudeTime + 500) {
      const contentRes = await options.client.experimental.artifacts.get(withLoc({ artifactID: ocInfo.id }))
      const files = contentRes.data.files
      if (Object.keys(files).length === 0) continue
      const written = await options.claudeStore.write({
        slug: linkedClaude.id,
        title: ocInfo.title,
        files,
        entry: ocInfo.entry,
        sessionID: ocInfo.sessionID,
        opencodeArtifactId: ocInfo.id,
      })
      updatedInClaude.push(written.id)
    }
  }

  return {
    importedToOpenCode,
    exportedToClaude,
    updatedInOpenCode,
    updatedInClaude,
  }
}
