import path from "node:path"
import type { ArtifactContent, ArtifactInfo } from "./types.ts"

export interface ArtifactEntryNode {
  readonly kind: "entry"
  readonly artifactId: string
  readonly path: string
  readonly label: string
  readonly isEntry: boolean
}

export interface ArtifactNode {
  readonly kind: "artifact"
  readonly artifact: ArtifactInfo
  readonly entries: readonly ArtifactEntryNode[]
  readonly isMultiFile: boolean
}

export interface ArtifactGroup {
  readonly provider: string
  readonly label: string
  readonly artifacts: readonly ArtifactNode[]
}

export interface ArtifactTree {
  readonly groups: readonly ArtifactGroup[]
  readonly showGroupHeaders: boolean
  readonly totalCount: number
}

const PROVIDER_LABELS: Record<string, string> = {
  "agy-brain": "Artifacts",
  "agy-scratch": "Scratch",
  claude: "Claude",
  local: "Local",
}

/** Map a provider ID to its human-readable Artifact Group label. */
export function providerLabel(provider: string): string {
  const known = PROVIDER_LABELS[provider]
  if (known) return known
  const trimmed = provider.trim()
  if (!trimmed) return "Artifacts"
  return trimmed[0]!.toUpperCase() + trimmed.slice(1)
}

/** Sort Artifacts newest `time.updated` first, breaking ties deterministically by ID. */
export function sortArtifactsNewestFirst(artifacts: readonly ArtifactInfo[]): ArtifactInfo[] {
  return [...artifacts].sort((a, b) => b.time.updated - a.time.updated || a.id.localeCompare(b.id))
}

function buildEntries(artifact: ArtifactInfo, content: ArtifactContent | undefined): {
  entries: ArtifactEntryNode[]
  isMultiFile: boolean
} {
  const filePaths = content ? Object.keys(content.files) : []
  if (filePaths.length <= 1) {
    const entryPath = filePaths[0] ?? artifact.entry
    return {
      isMultiFile: false,
      entries: [
        {
          kind: "entry",
          artifactId: artifact.id,
          path: entryPath,
          label: entryPath,
          isEntry: true,
        },
      ],
    }
  }

  const sortedPaths = [...filePaths].sort((a, b) => {
    if (a === artifact.entry) return -1
    if (b === artifact.entry) return 1
    return a.localeCompare(b)
  })

  return {
    isMultiFile: true,
    entries: sortedPaths.map((filePath) => ({
      kind: "entry",
      artifactId: artifact.id,
      path: filePath,
      label: filePath,
      isEntry: filePath === artifact.entry,
    })),
  }
}

/** Group Artifacts by provider, newest-updated first, hiding group headers for a single provider. */
export function buildArtifactTree(
  artifacts: readonly ArtifactInfo[],
  contentById?: ReadonlyMap<string, ArtifactContent>,
): ArtifactTree {
  const sorted = sortArtifactsNewestFirst(artifacts)
  const byProvider = new Map<string, ArtifactNode[]>()

  for (const artifact of sorted) {
    const provider = artifact.provider || "default"
    let list = byProvider.get(provider)
    if (!list) {
      list = []
      byProvider.set(provider, list)
    }
    const content = contentById?.get(artifact.id)
    const { entries, isMultiFile } = buildEntries(artifact, content)
    list.push({
      kind: "artifact",
      artifact,
      entries,
      isMultiFile,
    })
  }

  const groups: ArtifactGroup[] = [...byProvider.entries()].map(([provider, items]) => ({
    provider,
    label: providerLabel(provider),
    artifacts: items,
  }))

  return {
    groups,
    showGroupHeaders: groups.length > 1,
    totalCount: sorted.length,
  }
}

function matchRank(artifact: ArtifactInfo, needle: string): number {
  const title = artifact.title.toLowerCase()
  const entry = artifact.entry.toLowerCase()
  const base = path.posix.basename(entry)

  if (title === needle || entry === needle || base === needle) return 0
  if (title.startsWith(needle) || entry.startsWith(needle) || base.startsWith(needle)) return 1
  if (title.includes(needle) || entry.includes(needle)) return 2
  return Number.POSITIVE_INFINITY
}

/** Find the best matching Artifact for `/artifact [name]`, preferring exact > prefix > substring > newest. */
export function findArtifact(artifacts: readonly ArtifactInfo[], query: string): ArtifactInfo | undefined {
  const sorted = sortArtifactsNewestFirst(artifacts)
  if (sorted.length === 0) return undefined

  const needle = query.trim().toLowerCase()
  if (!needle) return sorted[0]

  let best: ArtifactInfo | undefined
  let bestRank = Number.POSITIVE_INFINITY
  for (const artifact of sorted) {
    const rank = matchRank(artifact, needle)
    if (rank < bestRank) {
      bestRank = rank
      best = artifact
    }
  }
  return best
}
