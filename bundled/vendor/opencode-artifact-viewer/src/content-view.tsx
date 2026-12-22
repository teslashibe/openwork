/** @jsxImportSource @opentui/solid */
import path from "node:path"
import { TextAttributes, type ScrollBoxRenderable } from "@opentui/core"
import { useRenderer } from "@opentui/solid"
import { createMemo, Match, onCleanup, Show, Switch } from "solid-js"
import { createPluginSyntaxStyle, panelThemeColors } from "./theme.ts"
import { providerLabel } from "./tree.ts"
import type { ArtifactContent, ArtifactInfo, PluginContext, SessionScope } from "./types.ts"

const MARKDOWN_EXTENSIONS = new Set([".md", ".mdx", ".markdown"])
const HTML_EXTENSIONS = new Set([".html", ".htm"])
const BINARY_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".svg",
  ".ico",
  ".bmp",
  ".avif",
  ".pdf",
  ".zip",
  ".tar",
  ".gz",
  ".tgz",
  ".wasm",
  ".bin",
  ".exe",
  ".dll",
  ".so",
  ".dylib",
  ".mp3",
  ".wav",
  ".mp4",
  ".webm",
  ".mov",
  ".ttf",
  ".otf",
  ".woff",
  ".woff2",
])

const CODE_EXTENSIONS: Record<string, string> = {
  ".bash": "bash",
  ".c": "c",
  ".cc": "cpp",
  ".cjs": "typescript",
  ".cpp": "cpp",
  ".css": "css",
  ".diff": "diff",
  ".go": "go",
  ".h": "c",
  ".hpp": "cpp",
  ".htm": "html",
  ".html": "html",
  ".java": "java",
  ".js": "typescript",
  ".json": "json",
  ".jsonc": "json",
  ".jsx": "typescript",
  ".ksh": "bash",
  ".lua": "lua",
  ".markdown": "markdown",
  ".md": "markdown",
  ".mdx": "markdown",
  ".mjs": "typescript",
  ".mts": "typescript",
  ".patch": "diff",
  ".py": "python",
  ".rb": "ruby",
  ".rs": "rust",
  ".scss": "scss",
  ".sh": "bash",
  ".sql": "sql",
  ".svelte": "svelte",
  ".toml": "toml",
  ".ts": "typescript",
  ".tsx": "typescript",
  ".txt": "none",
  ".log": "none",
  ".vue": "vue",
  ".xml": "xml",
  ".yaml": "yaml",
  ".yml": "yaml",
  ".zig": "zig",
  ".zsh": "bash",
}

const MIME_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".bmp": "image/bmp",
  ".avif": "image/avif",
  ".pdf": "application/pdf",
  ".zip": "application/zip",
  ".tar": "application/x-tar",
  ".gz": "application/gzip",
  ".tgz": "application/gzip",
  ".wasm": "application/wasm",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
}

export type ClassifiedContent =
  | { readonly kind: "markdown"; readonly filetype: "markdown"; readonly text: string }
  | { readonly kind: "html"; readonly filetype: "html"; readonly text: string }
  | { readonly kind: "code"; readonly filetype: string; readonly text: string }
  | {
      readonly kind: "binary"
      readonly filetype: "none"
      readonly mimeType: string
      readonly sizeBytes?: number
    }

/** Infer a MIME type for binary Artifact Entries from extension. */
export function inferMimeType(entryPath: string): string {
  const ext = path.posix.extname(entryPath).toLowerCase()
  return MIME_TYPES[ext] ?? "application/octet-stream"
}

/** Infer OpenTUI tree-sitter filetype from an Artifact Entry path. */
export function inferFiletype(entryPath: string): string {
  const base = path.posix.basename(entryPath).toLowerCase()
  if (base === "makefile") return "makefile"
  if (base === "dockerfile") return "dockerfile"
  const ext = path.posix.extname(base)
  return CODE_EXTENSIONS[ext] ?? "none"
}

/** Classify an Artifact Entry into markdown, html, code/text, or binary metadata card. */
export function classifyContent(entryPath: string, content: ArtifactContent): ClassifiedContent {
  const ext = path.posix.extname(entryPath).toLowerCase()
  const omittedBytes = content.omitted?.[entryPath]
  const hasFile = Object.hasOwn(content.files, entryPath)
  const raw = content.files[entryPath]
  const sizeBytes = omittedBytes ?? (raw !== undefined ? Buffer.byteLength(raw, "utf8") : undefined)
  const mimeType = inferMimeType(entryPath)

  if (BINARY_EXTENSIONS.has(ext)) {
    return { kind: "binary", filetype: "none", mimeType, sizeBytes }
  }
  if (omittedBytes !== undefined && !hasFile) {
    return { kind: "binary", filetype: "none", mimeType, sizeBytes }
  }
  if (raw !== undefined && (raw.includes("\u0000") || raw.includes("\uFFFD"))) {
    return { kind: "binary", filetype: "none", mimeType, sizeBytes }
  }
  if (!hasFile) {
    return { kind: "binary", filetype: "none", mimeType, sizeBytes }
  }

  const text = raw ?? ""
  if (!text && !MARKDOWN_EXTENSIONS.has(ext) && !HTML_EXTENSIONS.has(ext) && !Object.hasOwn(CODE_EXTENSIONS, ext)) {
    return { kind: "binary", filetype: "none", mimeType, sizeBytes }
  }
  if (MARKDOWN_EXTENSIONS.has(ext)) {
    return { kind: "markdown", filetype: "markdown", text }
  }
  if (HTML_EXTENSIONS.has(ext)) {
    return { kind: "html", filetype: "html", text }
  }
  return { kind: "code", filetype: inferFiletype(entryPath), text }
}

export function isMarkdownEntry(entryPath: string | undefined): boolean {
  if (!entryPath) return false
  return MARKDOWN_EXTENSIONS.has(path.posix.extname(entryPath).toLowerCase())
}

function formatUpdatedTime(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return "Unknown"
  return new Date(timestamp).toISOString().replace("T", " ").replace(/\.\d{3}Z$/, " UTC")
}

function GutteredCode(props: {
  readonly filetype: string
  readonly text: string
  readonly syntaxStyle: ReturnType<typeof createPluginSyntaxStyle>
  readonly fg: string
  readonly gutterFg: string
}) {
  return (
    <line_number fg={props.gutterFg} minWidth={3} paddingRight={1}>
      <code
        width="100%"
        conceal={false}
        wrapMode="char"
        fg={props.fg}
        filetype={props.filetype}
        syntaxStyle={props.syntaxStyle}
        content={props.text}
      />
    </line_number>
  )
}

const EMPTY_SCOPE_COPY: Record<SessionScope, { readonly title: string; readonly hint: string }> = {
  current: {
    title: "No artifacts in this session.",
    hint: "Press a to show All Project Artifacts",
  },
  all: {
    title: "No artifacts in this project.",
    hint: "Press a to return to Current Session",
  },
}

function StatusMessage(props: {
  readonly error?: string
  readonly text: string
  readonly warningColor: string
  readonly mutedColor: string
}) {
  return (
    <text fg={props.error ? props.warningColor : props.mutedColor}>
      {props.error ? `Error: ${props.error}` : props.text}
    </text>
  )
}

/** Content pane inside the fullscreen Viewer Panel. */
export function ContentView(props: {
  readonly context: PluginContext
  readonly artifact: ArtifactInfo | undefined
  readonly entryPath: string | undefined
  readonly content: ArtifactContent | undefined
  readonly scope: SessionScope
  readonly loading: boolean
  readonly error?: string
  readonly rawMarkdown: boolean
  readonly onScrollRef?: (scroll: ScrollBoxRenderable | undefined) => void
  readonly onSelectionChange?: (selectedText: string | undefined) => void
}) {
  const renderer = useRenderer()
  const colors = () => panelThemeColors(props.context)
  const syntax = createMemo(() => {
    const style = createPluginSyntaxStyle(props.context, renderer.nativeScene)
    onCleanup(() => style.destroy())
    return style
  })

  const classified = createMemo<ClassifiedContent | undefined>(() => {
    const art = props.artifact
    const content = props.content
    const entry = props.entryPath ?? art?.entry
    if (!art || !content || !entry) return undefined
    return classifyContent(entry, content)
  })

  const captureSelection = () => {
    const selected = renderer.getSelection()?.getSelectedText()?.trim()
    props.onSelectionChange?.(selected || undefined)
  }

  return (
    <box flexGrow={1} height="100%" minWidth={0} minHeight={0} flexDirection="column" backgroundColor={colors().bgBase}>
      <scrollbox
        ref={(el: ScrollBoxRenderable) => props.onScrollRef?.(el)}
        flexGrow={1}
        minHeight={0}
        onMouseUp={captureSelection}
      >
        <box flexDirection="column" paddingLeft={2} paddingRight={2} paddingTop={1} paddingBottom={1}>
          <Show
            when={props.artifact}
            fallback={
              <Show
                when={!props.error && !props.loading}
                fallback={
                  <StatusMessage
                    error={props.error}
                    text="Loading artifacts…"
                    warningColor={colors().warning}
                    mutedColor={colors().textMuted}
                  />
                }
              >
                <box flexDirection="column" gap={1}>
                  <text fg={colors().textMuted}>{EMPTY_SCOPE_COPY[props.scope].title}</text>
                  <text fg={colors().textFaint}>{EMPTY_SCOPE_COPY[props.scope].hint}</text>
                </box>
              </Show>
            }
          >
            <Show
              when={classified()}
              fallback={
                <StatusMessage
                  error={props.error}
                  text={props.loading ? "Loading artifact…" : "Content unavailable."}
                  warningColor={colors().warning}
                  mutedColor={colors().textMuted}
                />
              }
            >
              {(classifiedContent) => (
                <Switch>
                  <Match
                    when={
                      classifiedContent().kind === "binary"
                        ? (classifiedContent() as Extract<ClassifiedContent, { kind: "binary" }>)
                        : undefined
                    }
                  >
                    {(info) => {
                      const art = props.artifact!
                      const entry = props.entryPath ?? art.entry
                      return (
                        <box
                          flexDirection="column"
                          border={["top", "right", "bottom", "left"]}
                          borderColor={colors().border}
                          backgroundColor={colors().bgRaised}
                          paddingLeft={2}
                          paddingRight={2}
                          paddingTop={1}
                          paddingBottom={1}
                          gap={1}
                        >
                          <text fg={colors().textBase} attributes={TextAttributes.BOLD}>
                            {entry}
                          </text>
                          <box flexDirection="column">
                            <text fg={colors().textMuted}>{`MIME:     ${info().mimeType}`}</text>
                            <text fg={colors().textMuted}>{`Provider: ${providerLabel(art.provider)} (${art.provider})`}</text>
                            <text fg={colors().textMuted}>{`Updated:  ${formatUpdatedTime(art.time.updated)}`}</text>
                            <Show when={info().sizeBytes !== undefined}>
                              <text fg={colors().textMuted}>{`Size:     ${info().sizeBytes} bytes`}</text>
                            </Show>
                            <text fg={colors().textMuted}>{`URL:      ${art.url}`}</text>
                          </box>
                          <text fg={colors().accent} attributes={TextAttributes.BOLD}>
                            Press b to open in browser
                          </text>
                        </box>
                      )
                    }}
                  </Match>
                  <Match when={classifiedContent().kind === "html"}>
                    <box flexDirection="column" gap={1}>
                      <box
                        border={["top", "right", "bottom", "left"]}
                        borderColor={colors().border}
                        backgroundColor={colors().bgRaised}
                        paddingLeft={1}
                        paddingRight={1}
                      >
                        <text fg={colors().warning} attributes={TextAttributes.BOLD}>
                          HTML artifact — press b to open in browser
                        </text>
                      </box>
                      <GutteredCode
                        filetype="html"
                        text={(classifiedContent() as Extract<ClassifiedContent, { kind: "html" }>).text}
                        syntaxStyle={syntax()}
                        fg={colors().textBase}
                        gutterFg={colors().textFaint}
                      />
                    </box>
                  </Match>
                  <Match when={classifiedContent().kind === "markdown" && !props.rawMarkdown}>
                    <markdown
                      width="100%"
                      conceal={true}
                      syntaxStyle={syntax()}
                      content={(classifiedContent() as Extract<ClassifiedContent, { kind: "markdown" }>).text}
                      fg={colors().textBase}
                      bg={colors().bgBase}
                      tableOptions={{ style: "grid", cellPaddingX: 1, borderColor: colors().border }}
                    />
                  </Match>
                  <Match when={classifiedContent().kind === "markdown" || classifiedContent().kind === "code"}>
                    <GutteredCode
                      filetype={classifiedContent().filetype}
                      text={(classifiedContent() as Extract<ClassifiedContent, { kind: "markdown" | "code" }>).text}
                      syntaxStyle={syntax()}
                      fg={colors().textBase}
                      gutterFg={colors().textFaint}
                    />
                  </Match>
                </Switch>
              )}
            </Show>
          </Show>
        </box>
      </scrollbox>
    </box>
  )
}
