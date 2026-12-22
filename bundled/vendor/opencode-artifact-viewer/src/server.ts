import { isUtf8 } from "node:buffer"
import {
  createClaudeArtifactStore,
  discoverClaudeArtifactRoots,
  slugifyArtifactId,
  type ClaudeArtifactStore,
} from "./claude-bridge.ts"

/**
 * OpenCode v2 server-side entry (`exports["."]`).
 *
 * Registers the `"claude"` artifact provider on `ctx.experimental.artifact` so
 * artifacts published or updated in OpenCode are written in Claude Desktop's
 * Cowork format (`index.html` with `<script id="cowork-artifact-meta">`,
 * `versions/<timestamp>.html` snapshots, and `artifacts.json` manifest) and
 * read live from disk when edited externally in Claude Desktop.
 */
declare const __PLUGIN_VERSION__: string | undefined

export const PLUGIN_ID = "opencode-artifact-viewer"
export const PLUGIN_VERSION = typeof __PLUGIN_VERSION__ === "string" ? __PLUGIN_VERSION__ : "0.1.0"

export interface ServerArtifactFile {
  readonly bytes: Uint8Array
  readonly contentType: string
}

export interface ServerArtifactPublishInput {
  readonly id: string
  readonly title: string
  readonly entry: string
  readonly visibility: "local" | "private" | "public"
  readonly destination: string
  readonly assets: Readonly<Record<string, ServerArtifactFile>>
  readonly receipt?: unknown
  readonly sessionID?: string
}

export interface ServerArtifactProviderDefinition {
  readonly id: string
  readonly name: string
  readonly capabilities: readonly ("static" | "spa")[]
  readonly audiences: readonly ("local" | "private" | "public")[]
  readonly defaultAudience: "local" | "private" | "public"
  readonly prompt: string
  readonly destination: (target: { readonly id: string; readonly title: string; readonly receipt?: unknown }) => Promise<string>
  readonly create: (input: ServerArtifactPublishInput) => Promise<{ readonly url?: string; readonly receipt?: unknown }>
  readonly update: (
    id: string,
    input: ServerArtifactPublishInput,
  ) => Promise<{ readonly url?: string; readonly receipt?: unknown }>
  readonly read?: (id: string, receipt?: unknown) => Promise<Readonly<Record<string, Uint8Array>>>
  readonly delete: (id: string, receipt?: unknown) => Promise<void>
}

export interface ServerPluginContext {
  readonly options?: Readonly<Record<string, unknown>>
  readonly location?: { readonly directory?: string }
  readonly experimental?: {
    readonly artifact?: {
      transform(
        fn: (editor: {
          add(definition: ServerArtifactProviderDefinition): void
          remove(id: string): void
          readonly default: { get(): string | undefined; set(providerID: string | undefined): void }
        }) => void,
      ): Promise<unknown> | unknown
    }
  }
}

interface ClaudeReceipt {
  readonly slug: string
  readonly rootDir: string
}

const encoder = new TextEncoder()
const decoder = new TextDecoder()

function splitAssets(assets: Readonly<Record<string, ServerArtifactFile>>): {
  readonly files: Record<string, string>
  readonly binaryFiles: Record<string, Uint8Array>
} {
  const files: Record<string, string> = {}
  const binaryFiles: Record<string, Uint8Array> = {}
  for (const [filePath, file] of Object.entries(assets)) {
    if (isUtf8(file.bytes) && !file.bytes.includes(0)) {
      files[filePath] = decoder.decode(file.bytes)
    } else {
      binaryFiles[filePath] = file.bytes
    }
  }
  return { files, binaryFiles }
}

function viewUrlFor(id: string): string {
  return `/api/experimental/artifacts/${encodeURIComponent(id)}/view/`
}

export async function createServerClaudeProvider(
  ctx?: ServerPluginContext,
): Promise<{ readonly store: ClaudeArtifactStore; readonly definition: ServerArtifactProviderDefinition }> {
  const rawOptions = ctx?.options ?? {}
  const claudeDirOption = typeof rawOptions.claudeArtifactsDir === "string" ? rawOptions.claudeArtifactsDir.trim() : undefined
  const workspaceDir = ctx?.location?.directory
  const roots = await discoverClaudeArtifactRoots({
    ...(claudeDirOption ? { claudeArtifactsDir: claudeDirOption } : {}),
    ...(workspaceDir ? { workspaceDir } : {}),
  })
  const primaryRoot = roots[0]!
  const store = createClaudeArtifactStore(primaryRoot)

  const publish = async (input: ServerArtifactPublishInput, existingReceipt?: ClaudeReceipt) => {
    const { files, binaryFiles } = splitAssets(input.assets)
    const preferredSlug =
      existingReceipt?.slug ?? `${slugifyArtifactId(input.title).slice(0, 48)}-${input.id.slice(-6).toLowerCase()}`
    const written = await store.write({
      slug: preferredSlug,
      title: input.title,
      files,
      binaryFiles,
      entry: input.entry,
      sessionID: input.sessionID,
      opencodeArtifactId: input.id,
    })
    const receipt: ClaudeReceipt = { slug: written.id, rootDir: store.rootDir }
    return {
      url: viewUrlFor(input.id),
      receipt,
    }
  }

  const resolveSlug = async (id: string, receipt?: unknown): Promise<string | undefined> => {
    if (receipt && typeof receipt === "object" && typeof (receipt as ClaudeReceipt).slug === "string") {
      return (receipt as ClaudeReceipt).slug
    }
    const found = await store.findByOpenCodeId(id)
    return found?.id
  }

  const definition: ServerArtifactProviderDefinition = {
    id: "claude",
    name: "Claude Desktop",
    capabilities: ["static", "spa"],
    audiences: ["local", "private"],
    defaultAudience: "local",
    prompt:
      "Artifacts are saved in Claude Desktop's local Cowork format (index.html with cowork-artifact-meta, version history in versions/<timestamp>.html, and artifacts.json manifest) and served locally by OpenCode so edits in either Claude Desktop or OpenCode stay in sync.",
    destination: async () => `claude:${store.rootDir.replace(/[*?]/g, "_")}`,
    create: (input) => publish(input),
    update: (_id, input) => publish(input, input.receipt as ClaudeReceipt | undefined),
    read: async (id, receipt) => {
      const slug = await resolveSlug(id, receipt)
      if (!slug) throw new Error(`Claude artifact not found for ${id}`)
      const record = await store.read(slug)
      if (!record) throw new Error(`Claude artifact "${slug}" is missing on disk`)
      const out: Record<string, Uint8Array> = { ...record.binaryFiles }
      for (const [filePath, text] of Object.entries(record.files)) {
        out[filePath] = encoder.encode(text)
      }
      return out
    },
    delete: async (id, receipt) => {
      const slug = await resolveSlug(id, receipt)
      if (!slug) return
      await store.remove(slug, true)
    },
  }

  return { store, definition }
}

export default {
  id: PLUGIN_ID,
  async setup(ctx?: ServerPluginContext) {
    if (!ctx?.experimental?.artifact?.transform) return
    const { definition } = await createServerClaudeProvider(ctx)
    const setDefault = ctx.options?.claudeDefault === true
    await ctx.experimental.artifact.transform((editor) => {
      editor.add(definition)
      if (setDefault) {
        editor.default.set("claude")
      }
    })
  },
}
