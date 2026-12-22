import { lstat, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import type { AddCommentInput, ArtifactComment } from "./comments.ts"

export const COWORK_META_ID = "cowork-artifact-meta"
const MAX_VERSIONS = 100
const SLUG_PATTERN = /^[a-z0-9_-]{1,128}$/
const RESERVED_ROOT_FILES = new Set(["index.html", "comments.json", "thumbnail.png", "debug.jsonl", "versions"])

export interface CoworkArtifactMeta {
  readonly name: string
  readonly description?: string
  readonly mcpTools?: readonly string[]
  readonly mcpServerNames?: readonly string[]
  readonly schemaVersion: 1
}

export interface ClaudeManifestEntry {
  readonly id: string
  readonly name: string
  readonly description?: string
  readonly createdAt: number
  readonly updatedAt?: number
  readonly versions?: readonly number[]
  readonly isStarred?: boolean
  readonly createdBySessionId?: string
  readonly lastModifiedBySessionId?: string
  readonly mcpTools?: readonly string[]
  readonly opencodeArtifactId?: string
  readonly entry?: string
}

export interface PersistedArtifactComment extends ArtifactComment {
  readonly createdAt: number
}

export interface ClaudeArtifactRecord {
  readonly manifest: ClaudeManifestEntry
  readonly meta: CoworkArtifactMeta
  readonly html: string
  readonly cleanHtml: string
  readonly files: Record<string, string>
  readonly binaryFiles: Record<string, Uint8Array>
}

export interface ClaudeWriteInput {
  readonly slug?: string
  readonly title: string
  readonly description?: string
  readonly files: Readonly<Record<string, string>>
  readonly binaryFiles?: Readonly<Record<string, Uint8Array>>
  readonly entry?: string
  readonly sessionID?: string
  readonly opencodeArtifactId?: string
  readonly mcpTools?: readonly string[]
  readonly viaRestore?: boolean
}

export interface ClaudeArtifactStore {
  readonly rootDir: string
  readonly manifestPath: string
  list(): Promise<ClaudeManifestEntry[]>
  read(slug: string): Promise<ClaudeArtifactRecord | undefined>
  findByOpenCodeId(artifactId: string): Promise<ClaudeManifestEntry | undefined>
  write(input: ClaudeWriteInput): Promise<ClaudeManifestEntry>
  remove(slug: string, removeFiles?: boolean): Promise<boolean>
  listVersions(slug: string): Promise<readonly number[]>
  readVersion(slug: string, version: number): Promise<string | undefined>
  restoreVersion(slug: string, version: number): Promise<ClaudeManifestEntry | undefined>
  listComments(slug: string): Promise<readonly PersistedArtifactComment[]>
  addComment(slug: string, input: AddCommentInput): Promise<PersistedArtifactComment | undefined>
  removeComment(slug: string, commentId: string): Promise<readonly PersistedArtifactComment[]>
  clearComments(slug: string): Promise<void>
}

const META_PREFIX_RE = new RegExp(
  `^(\\s*<!DOCTYPE[^>]*>)?\\s*<script\\b[^>]*\\bid=["']${COWORK_META_ID}["'][^>]*>([\\s\\S]*?)<\\/script>\\s*`,
  "i",
)

const META_TAG_GLOBAL_RE = new RegExp(
  `<script\\b[^>]*\\bid=["']${COWORK_META_ID}["'][^>]*>[\\s\\S]*?<\\/script>\\s*`,
  "gi",
)

/** Normalize a title or identifier into a safe Claude Desktop artifact slug (`[a-z0-9_-]+`). */
export function slugifyArtifactId(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "")
    .slice(0, 64)
    .replace(/[-_]+$/g, "")
  return cleaned || "artifact"
}

/** Convert a hyphen/underscore slug into a human-readable title, matching Claude Desktop's `create()`. */
export function titleFromSlug(slug: string): string {
  const words = slug
    .split(/[-_]/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
  return words.join(" ") || "Artifact"
}

/** Parse the leading `<script type="application/json" id="cowork-artifact-meta">` block from HTML. */
export function parseCoworkArtifactMeta(html: string): CoworkArtifactMeta | undefined {
  const match = META_PREFIX_RE.exec(html)
  if (!match || !match[2]) return undefined
  try {
    const parsed = JSON.parse(match[2]) as Record<string, unknown>
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined
    const name = typeof parsed.name === "string" ? parsed.name : ""
    const description = typeof parsed.description === "string" ? parsed.description : undefined
    const mcpTools = Array.isArray(parsed.mcpTools)
      ? parsed.mcpTools.filter((item): item is string => typeof item === "string")
      : undefined
    const mcpServerNames = Array.isArray(parsed.mcpServerNames)
      ? parsed.mcpServerNames.filter((item): item is string => typeof item === "string")
      : undefined
    return {
      name,
      ...(description ? { description } : {}),
      ...(mcpTools ? { mcpTools } : {}),
      ...(mcpServerNames ? { mcpServerNames } : {}),
      schemaVersion: 1,
    }
  } catch {
    return undefined
  }
}

/** Remove any `<script type="application/json" id="cowork-artifact-meta">` blocks from HTML. */
export function stripCoworkArtifactMeta(html: string): string {
  return html.replace(META_TAG_GLOBAL_RE, "")
}

/** Inject `<script type="application/json" id="cowork-artifact-meta">` after `<!DOCTYPE html>` (or at start). */
export function injectCoworkArtifactMeta(html: string, meta: CoworkArtifactMeta): string {
  const stripped = stripCoworkArtifactMeta(html)
  const payload = JSON.stringify(
    {
      name: meta.name,
      schemaVersion: 1,
      ...(meta.description ? { description: meta.description } : {}),
      ...(meta.mcpTools && meta.mcpTools.length > 0 ? { mcpTools: meta.mcpTools } : {}),
      ...(meta.mcpServerNames && meta.mcpServerNames.length > 0 ? { mcpServerNames: meta.mcpServerNames } : {}),
    },
    null,
    2,
  ).replace(/<\//g, "<\\/")
  const scriptBlock = `<script type="application/json" id="${COWORK_META_ID}">\n${payload}\n</script>\n`
  const doctypeMatch = /^\s*<!DOCTYPE[^>]*>\s*/i.exec(stripped)
  if (doctypeMatch) {
    const prefix = doctypeMatch[0]
    return prefix + scriptBlock + stripped.slice(prefix.length)
  }
  return scriptBlock + stripped
}

/** Wrap a Markdown or plain-text entry into a self-contained HTML document for Claude Desktop compatibility. */
export function renderMarkdownForClaudeHtml(title: string, markdown: string): string {
  const escapedTitle = escapeHtml(title)
  const escapedBody = escapeHtml(markdown)
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapedTitle}</title>
<style>
  :root { color-scheme: light dark; --bg: #ffffff; --fg: #141413; --muted: #6b6a65; --surface: #f5f4ef; --border: #e5e4dd; }
  @media (prefers-color-scheme: dark) { :root { --bg: #1a1a19; --fg: #f0efec; --muted: #9e9d95; --surface: #252523; --border: #363633; } }
  body { margin: 0; padding: 32px 24px; background: var(--bg); color: var(--fg); font: 15px/1.65 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
  main { max-width: 760px; margin: 0 auto; }
  h1 { font-size: 22px; margin: 0 0 16px; }
  pre.markdown-source { white-space: pre-wrap; word-break: break-word; background: var(--surface); border: 1px solid var(--border); border-radius: 8px; padding: 16px; font: 13px/1.55 ui-monospace, SFMono-Regular, Menlo, monospace; }
</style>
</head>
<body>
<main>
  <h1>${escapedTitle}</h1>
  <pre class="markdown-source" data-opencode-markdown="true">${escapedBody}</pre>
</main>
</body>
</html>`
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
}

/** Build the client-side `window.cowork` and comment selection bridge injected into HTML previews. */
export function buildClaudeBridgeScript(artifactId: string): string {
  const safeId = JSON.stringify(artifactId)
  return `<script data-opencode-claude-bridge="1">
(function() {
  var artifactId = ${safeId};
  function sendToHost(payload) {
    var message = Object.assign({ source: "opencode-artifact-bridge", artifactId: artifactId }, payload);
    try {
      if (window.opencode && typeof window.opencode.postMessage === "function") {
        window.opencode.postMessage(message);
        return true;
      }
    } catch (_) {}
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage(message, "*");
        return true;
      }
    } catch (_) {}
    return false;
  }
  if (!window.cowork) {
    window.cowork = {
      askClaude: function(prompt, context) {
        sendToHost({ type: "askClaude", prompt: String(prompt || ""), context: context || null });
        return Promise.resolve({ ok: true });
      },
      callMcpTool: function(toolName, args) {
        sendToHost({ type: "callMcpTool", toolName: String(toolName || ""), args: args || {} });
        return Promise.resolve({ ok: true, content: [] });
      },
      runScheduledTask: function(taskId) {
        sendToHost({ type: "runScheduledTask", taskId: String(taskId || "") });
        return Promise.resolve({ ok: true });
      },
      sendComment: function(text, quote) {
        sendToHost({ type: "sendComment", text: String(text || ""), quote: quote ? String(quote) : undefined });
        return Promise.resolve("sent");
      }
    };
  }
  document.addEventListener("mouseup", function() {
    try {
      var sel = window.getSelection ? String(window.getSelection()).trim() : "";
      if (sel) sendToHost({ type: "selectionChanged", quote: sel.slice(0, 2000) });
    } catch (_) {}
  });
})();
</script>`
}

/** Discover candidate Claude Desktop artifact directories on the current machine. */
export async function discoverClaudeArtifactRoots(options?: {
  readonly claudeArtifactsDir?: string
  readonly workspaceDir?: string
  readonly homeDir?: string
}): Promise<string[]> {
  const roots: string[] = []
  const home = options?.homeDir || os.homedir()

  if (options?.claudeArtifactsDir) {
    roots.push(path.resolve(options.claudeArtifactsDir))
  }
  if (options?.workspaceDir) {
    roots.push(path.join(path.resolve(options.workspaceDir), ".claude", "artifacts"))
  }

  const appSupport =
    process.platform === "darwin"
      ? path.join(home, "Library", "Application Support", "Claude")
      : process.platform === "win32"
        ? path.join(process.env.APPDATA || path.join(home, "AppData", "Roaming"), "Claude")
        : path.join(process.env.XDG_CONFIG_HOME || path.join(home, ".config"), "Claude")

  const candidates = [
    path.join(appSupport, "cowork-managed", "Artifacts"),
    path.join(home, "Claude", "Artifacts"),
    path.join(home, "Documents", "Claude", "Artifacts"),
    path.join(appSupport, "cowork-user-files", "Artifacts"),
  ]

  for (const candidate of candidates) {
    const exists = await stat(candidate)
      .then((info) => info.isDirectory())
      .catch(() => false)
    if (exists && !roots.includes(candidate)) {
      roots.push(candidate)
    }
  }

  if (roots.length === 0) {
    roots.push(path.join(home, "Claude", "Artifacts"))
  }
  return roots
}

function parseVersionFilename(file: string): number {
  const match = /^(\d+)\.html$/.exec(file)
  return match?.[1] ? Number(match[1]) : Number.NaN
}

/** Normalize and validate a relative asset path inside an artifact directory, rejecting traversal or reserved names. */
export function sanitizeArtifactRelativePath(rawPath: string): string | undefined {
  if (!rawPath || rawPath.includes("\0")) return undefined
  const normalized = rawPath.replaceAll("\\", "/").replace(/^(?:\.\/)+/, "").replace(/^\/+/, "")
  if (!normalized) return undefined
  const segments = normalized.split("/")
  if (segments.some((seg) => !seg || seg === "." || seg === ".." || seg.startsWith("."))) {
    return undefined
  }
  if (RESERVED_ROOT_FILES.has(segments[0]!)) {
    return undefined
  }
  return segments.join("/")
}

async function rejectSymlink(targetPath: string): Promise<void> {
  try {
    const info = await lstat(targetPath)
    if (info.isSymbolicLink()) {
      throw new Error(`Refusing to access symlink in artifact store: ${targetPath}`)
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return
    throw err
  }
}

async function atomicWriteFile(targetPath: string, content: string | Uint8Array): Promise<void> {
  await rejectSymlink(targetPath)
  await mkdir(path.dirname(targetPath), { recursive: true })
  const tmpPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`
  await writeFile(tmpPath, content)
  await rename(tmpPath, targetPath)
}

async function readJsonFile<T>(filePath: string): Promise<T | undefined> {
  try {
    await rejectSymlink(filePath)
    const raw = await readFile(filePath, "utf8")
    return JSON.parse(raw) as T
  } catch {
    return undefined
  }
}

/** Create an on-disk Claude Desktop / Cowork-compatible artifact store rooted at `rootDir`. */
export function createClaudeArtifactStore(rootDir: string, customManifestPath?: string): ClaudeArtifactStore {
  const resolvedRoot = path.resolve(rootDir)
  const manifestPath = customManifestPath ? path.resolve(customManifestPath) : path.join(resolvedRoot, "artifacts.json")

  const readManifestEntries = async (): Promise<Map<string, ClaudeManifestEntry>> => {
    const map = new Map<string, ClaudeManifestEntry>()
    const raw = await readJsonFile<unknown[]>(manifestPath)
    if (Array.isArray(raw)) {
      for (const item of raw) {
        if (!item || typeof item !== "object") continue
        const obj = item as Record<string, unknown>
        const id = typeof obj.id === "string" ? obj.id : ""
        if (!SLUG_PATTERN.test(id)) continue
        const name = typeof obj.name === "string" && obj.name.trim() ? obj.name : titleFromSlug(id)
        const createdAt = typeof obj.createdAt === "number" && Number.isFinite(obj.createdAt) ? obj.createdAt : Date.now()
        const updatedAt = typeof obj.updatedAt === "number" && Number.isFinite(obj.updatedAt) ? obj.updatedAt : undefined
        const versions = Array.isArray(obj.versions)
          ? obj.versions.filter((v): v is number => typeof v === "number" && Number.isSafeInteger(v))
          : undefined
        map.set(id, {
          id,
          name,
          createdAt,
          ...(updatedAt !== undefined ? { updatedAt } : {}),
          ...(typeof obj.description === "string" ? { description: obj.description } : {}),
          ...(versions && versions.length > 0 ? { versions } : {}),
          ...(typeof obj.isStarred === "boolean" ? { isStarred: obj.isStarred } : {}),
          ...(typeof obj.createdBySessionId === "string" ? { createdBySessionId: obj.createdBySessionId } : {}),
          ...(typeof obj.lastModifiedBySessionId === "string"
            ? { lastModifiedBySessionId: obj.lastModifiedBySessionId }
            : {}),
          ...(Array.isArray(obj.mcpTools)
            ? { mcpTools: obj.mcpTools.filter((t): t is string => typeof t === "string") }
            : {}),
          ...(typeof obj.opencodeArtifactId === "string" ? { opencodeArtifactId: obj.opencodeArtifactId } : {}),
          ...(typeof obj.entry === "string" ? { entry: obj.entry } : {}),
        })
      }
    }

    // Also discover any unindexed `<root>/<slug>/index.html` directories dropped on disk by Claude Desktop or user.
    const dirEntries = await readdir(resolvedRoot, { withFileTypes: true }).catch(() => [])
    for (const dirent of dirEntries) {
      if (!dirent.isDirectory() || dirent.isSymbolicLink() || !SLUG_PATTERN.test(dirent.name) || map.has(dirent.name)) {
        continue
      }
      const indexHtml = path.join(resolvedRoot, dirent.name, "index.html")
      const indexStat = await lstat(indexHtml).catch(() => undefined)
      if (!indexStat?.isFile() || indexStat.isSymbolicLink()) continue
      const html = await readFile(indexHtml, "utf8").catch(() => "")
      const meta = parseCoworkArtifactMeta(html)
      const versionsDir = path.join(resolvedRoot, dirent.name, "versions")
      const versionFiles = await readdir(versionsDir).catch(() => [])
      const versions = versionFiles
        .map(parseVersionFilename)
        .filter((num) => Number.isSafeInteger(num))
        .sort((a, b) => a - b)

      map.set(dirent.name, {
        id: dirent.name,
        name: meta?.name || titleFromSlug(dirent.name),
        ...(meta?.description ? { description: meta.description } : {}),
        ...(meta?.mcpTools ? { mcpTools: meta.mcpTools } : {}),
        createdAt: Math.floor(indexStat.birthtimeMs || indexStat.mtimeMs),
        updatedAt: Math.floor(indexStat.mtimeMs),
        ...(versions.length > 0 ? { versions } : {}),
      })
    }

    return map
  }

  const saveManifestEntries = async (map: ReadonlyMap<string, ClaudeManifestEntry>): Promise<void> => {
    const sorted = [...map.values()].sort(
      (a, b) => (b.updatedAt ?? b.createdAt) - (a.updatedAt ?? a.createdAt) || a.id.localeCompare(b.id),
    )
    await atomicWriteFile(manifestPath, JSON.stringify(sorted, null, 2))
  }

  const list = async (): Promise<ClaudeManifestEntry[]> => {
    const map = await readManifestEntries()
    return [...map.values()].sort(
      (a, b) => (b.updatedAt ?? b.createdAt) - (a.updatedAt ?? a.createdAt) || a.id.localeCompare(b.id),
    )
  }

  const findByOpenCodeId = async (artifactId: string): Promise<ClaudeManifestEntry | undefined> => {
    const entries = await list()
    return entries.find((item) => item.opencodeArtifactId === artifactId)
  }

  const read = async (slug: string): Promise<ClaudeArtifactRecord | undefined> => {
    if (!SLUG_PATTERN.test(slug)) return undefined
    const artifactDir = path.join(resolvedRoot, slug)
    const dirStat = await lstat(artifactDir).catch(() => undefined)
    if (!dirStat?.isDirectory() || dirStat.isSymbolicLink()) return undefined

    const indexPath = path.join(artifactDir, "index.html")
    const indexStat = await lstat(indexPath).catch(() => undefined)
    if (!indexStat?.isFile() || indexStat.isSymbolicLink()) return undefined

    const html = await readFile(indexPath, "utf8").catch(() => undefined)
    if (html === undefined) return undefined

    const map = await readManifestEntries()
    const manifest = map.get(slug)

    const meta = parseCoworkArtifactMeta(html) ?? {
      name: manifest?.name ?? titleFromSlug(slug),
      ...(manifest?.description ? { description: manifest.description } : {}),
      ...(manifest?.mcpTools ? { mcpTools: manifest.mcpTools } : {}),
      schemaVersion: 1,
    }
    const cleanHtml = stripCoworkArtifactMeta(html)
    const files: Record<string, string> = { "index.html": cleanHtml }
    const binaryFiles: Record<string, Uint8Array> = {}

    // Recursively walk sibling files and subdirectories (excluding reserved files, dotfiles, and symlinks).
    const walkDir = async (currentDir: string, prefix: string): Promise<void> => {
      const entries = await readdir(currentDir, { withFileTypes: true }).catch(() => [])
      for (const entry of entries) {
        if (entry.name.startsWith(".") || entry.isSymbolicLink()) continue
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name
        if (!prefix && RESERVED_ROOT_FILES.has(entry.name)) continue
        const fullPath = path.join(currentDir, entry.name)
        const entryStat = await lstat(fullPath).catch(() => undefined)
        if (!entryStat || entryStat.isSymbolicLink()) continue
        if (entryStat.isDirectory()) {
          await walkDir(fullPath, rel)
          continue
        }
        if (!entryStat.isFile()) continue
        const buf = await readFile(fullPath).catch(() => undefined)
        if (!buf) continue
        const bytes = new Uint8Array(buf)
        if (bytes.includes(0)) {
          binaryFiles[rel] = bytes
        } else {
          files[rel] = buf.toString("utf8")
        }
      }
    }

    await walkDir(artifactDir, "")

    const effectiveManifest: ClaudeManifestEntry = manifest ?? {
      id: slug,
      name: meta.name || titleFromSlug(slug),
      ...(meta.description ? { description: meta.description } : {}),
      createdAt: Date.now(),
    }

    return {
      manifest: effectiveManifest,
      meta,
      html,
      cleanHtml,
      files,
      binaryFiles,
    }
  }

  const write = async (input: ClaudeWriteInput): Promise<ClaudeManifestEntry> => {
    const map = await readManifestEntries()
    const existingByOcId = input.opencodeArtifactId
      ? [...map.values()].find((item) => item.opencodeArtifactId === input.opencodeArtifactId)
      : undefined
    const slug = existingByOcId?.id ?? slugifyArtifactId(input.slug || input.title)
    const existing = map.get(slug)
    const now = Date.now()
    const artifactDir = path.join(resolvedRoot, slug)
    await rejectSymlink(artifactDir)
    const indexPath = path.join(artifactDir, "index.html")
    await mkdir(artifactDir, { recursive: true })

    // If `index.html` already exists on disk, snapshot it into `versions/<timestamp>.html` (max 100 versions).
    const versions = [...(existing?.versions ?? [])]
    const currentHtml = await readFile(indexPath, "utf8").catch(() => undefined)
    if (currentHtml !== undefined) {
      const versionsDir = path.join(artifactDir, "versions")
      await rejectSymlink(versionsDir)
      await mkdir(versionsDir, { recursive: true })
      const baseTs = existing?.updatedAt ?? existing?.createdAt ?? now
      let versionStamp = baseTs
      while (versions.includes(versionStamp)) {
        versionStamp += 1
      }
      await atomicWriteFile(path.join(versionsDir, `${versionStamp}.html`), currentHtml)
      versions.push(versionStamp)
      while (versions.length > MAX_VERSIONS) {
        const oldest = versions.shift()
        if (oldest !== undefined) {
          await rm(path.join(versionsDir, `${oldest}.html`), { force: true }).catch(() => {})
        }
      }
    }

    const entryName =
      input.entry ||
      existing?.entry ||
      (input.files["index.html"] !== undefined ? "index.html" : Object.keys(input.files)[0] || "index.html")
    const primaryContent = input.files[entryName] ?? input.files["index.html"] ?? ""
    const isHtmlEntry = entryName.endsWith(".html") || entryName.endsWith(".htm")
    const rawHtml = isHtmlEntry ? primaryContent : renderMarkdownForClaudeHtml(input.title, primaryContent)

    const meta: CoworkArtifactMeta = {
      name: input.title.trim() || existing?.name || titleFromSlug(slug),
      ...(input.description ?? existing?.description ? { description: input.description ?? existing?.description } : {}),
      ...(input.mcpTools ?? existing?.mcpTools ? { mcpTools: input.mcpTools ?? existing?.mcpTools } : {}),
      schemaVersion: 1,
    }
    const wrappedHtml = injectCoworkArtifactMeta(rawHtml, meta)
    await atomicWriteFile(indexPath, wrappedHtml)

    // Write any additional text files alongside `index.html` with strict path confinement.
    for (const [relPath, fileContent] of Object.entries(input.files)) {
      if (relPath === "index.html") continue
      const safeRel = sanitizeArtifactRelativePath(relPath)
      if (!safeRel) continue
      const destPath = path.resolve(artifactDir, ...safeRel.split("/"))
      if (!destPath.startsWith(artifactDir + path.sep)) continue
      await atomicWriteFile(destPath, fileContent)
    }

    // Write any binary files alongside `index.html` with strict path confinement.
    if (input.binaryFiles) {
      for (const [relPath, fileBytes] of Object.entries(input.binaryFiles)) {
        const safeRel = sanitizeArtifactRelativePath(relPath)
        if (!safeRel) continue
        const destPath = path.resolve(artifactDir, ...safeRel.split("/"))
        if (!destPath.startsWith(artifactDir + path.sep)) continue
        await atomicWriteFile(destPath, fileBytes)
      }
    }

    const updatedEntry: ClaudeManifestEntry = {
      id: slug,
      name: meta.name,
      createdAt: existing?.createdAt ?? now,
      ...(existing || currentHtml !== undefined ? { updatedAt: now } : {}),
      ...(meta.description ? { description: meta.description } : {}),
      ...(versions.length > 0 ? { versions } : {}),
      isStarred: existing?.isStarred ?? true,
      ...(existing?.createdBySessionId ?? input.sessionID
        ? { createdBySessionId: existing?.createdBySessionId ?? input.sessionID }
        : {}),
      ...(input.sessionID ?? existing?.lastModifiedBySessionId
        ? { lastModifiedBySessionId: input.sessionID ?? existing?.lastModifiedBySessionId }
        : {}),
      ...(meta.mcpTools ? { mcpTools: meta.mcpTools } : {}),
      ...(input.opencodeArtifactId ?? existing?.opencodeArtifactId
        ? { opencodeArtifactId: input.opencodeArtifactId ?? existing?.opencodeArtifactId }
        : {}),
      entry: entryName,
    }

    map.set(slug, updatedEntry)
    await saveManifestEntries(map)
    return updatedEntry
  }

  const remove = async (slug: string, removeFiles = true): Promise<boolean> => {
    if (!SLUG_PATTERN.test(slug)) return false
    const map = await readManifestEntries()
    const existed = map.delete(slug)
    if (existed) {
      await saveManifestEntries(map)
    }
    if (removeFiles) {
      await rm(path.join(resolvedRoot, slug), { recursive: true, force: true }).catch(() => {})
    }
    return existed
  }

  const listVersions = async (slug: string): Promise<readonly number[]> => {
    if (!SLUG_PATTERN.test(slug)) return []
    const map = await readManifestEntries()
    const entry = map.get(slug)
    if (entry?.versions && entry.versions.length > 0) {
      return entry.versions
    }
    const versionsDir = path.join(resolvedRoot, slug, "versions")
    const files = await readdir(versionsDir).catch(() => [])
    return files
      .map(parseVersionFilename)
      .filter((num) => Number.isSafeInteger(num))
      .sort((a, b) => a - b)
  }

  const readVersion = async (slug: string, version: number): Promise<string | undefined> => {
    if (!SLUG_PATTERN.test(slug) || !Number.isSafeInteger(version)) return undefined
    const versionPath = path.join(resolvedRoot, slug, "versions", `${version}.html`)
    await rejectSymlink(versionPath)
    const html = await readFile(versionPath, "utf8").catch(() => undefined)
    return html !== undefined ? stripCoworkArtifactMeta(html) : undefined
  }

  const restoreVersion = async (slug: string, version: number): Promise<ClaudeManifestEntry | undefined> => {
    const cleanHtml = await readVersion(slug, version)
    if (cleanHtml === undefined) return undefined
    const current = await read(slug)
    if (!current) return undefined
    const targetEntry = current.manifest.entry || "index.html"
    return write({
      slug,
      title: current.manifest.name,
      description: current.manifest.description,
      files: { ...current.files, [targetEntry]: cleanHtml, "index.html": cleanHtml },
      binaryFiles: current.binaryFiles,
      entry: targetEntry,
      opencodeArtifactId: current.manifest.opencodeArtifactId,
      mcpTools: current.manifest.mcpTools,
      viaRestore: true,
    })
  }

  const commentsFilePath = (slug: string) => path.join(resolvedRoot, slug, "comments.json")

  const listComments = async (slug: string): Promise<readonly PersistedArtifactComment[]> => {
    if (!SLUG_PATTERN.test(slug)) return []
    const list = await readJsonFile<PersistedArtifactComment[]>(commentsFilePath(slug))
    return Array.isArray(list) ? list : []
  }

  const addComment = async (slug: string, input: AddCommentInput): Promise<PersistedArtifactComment | undefined> => {
    if (!SLUG_PATTERN.test(slug)) return undefined
    const text = input.text.trim()
    if (!text) return undefined
    const existing = [...(await listComments(slug))]
    const comment: PersistedArtifactComment = {
      id: `cmt_${Date.now()}_${existing.length + 1}`,
      artifactId: input.artifactId,
      entryPath: input.entryPath,
      ...(input.quote?.trim() ? { quote: input.quote.trim() } : {}),
      ...(input.lineLabel ? { lineLabel: input.lineLabel } : {}),
      text,
      createdAt: Date.now(),
    }
    existing.push(comment)
    await atomicWriteFile(commentsFilePath(slug), JSON.stringify(existing, null, 2))
    return comment
  }

  const removeComment = async (slug: string, commentId: string): Promise<readonly PersistedArtifactComment[]> => {
    if (!SLUG_PATTERN.test(slug)) return []
    const existing = await listComments(slug)
    const filtered = existing.filter((item) => item.id !== commentId)
    await atomicWriteFile(commentsFilePath(slug), JSON.stringify(filtered, null, 2))
    return filtered
  }

  const clearComments = async (slug: string): Promise<void> => {
    if (!SLUG_PATTERN.test(slug)) return
    await rm(commentsFilePath(slug), { force: true }).catch(() => {})
  }

  return {
    rootDir: resolvedRoot,
    manifestPath,
    list,
    read,
    findByOpenCodeId,
    write,
    remove,
    listVersions,
    readVersion,
    restoreVersion,
    listComments,
    addComment,
    removeComment,
    clearComments,
  }
}
