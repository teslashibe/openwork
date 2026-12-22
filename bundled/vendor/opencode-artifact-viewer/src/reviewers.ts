import { spawn } from "node:child_process"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import {
  createClipboard,
  createHostClipboard,
  createRendererClipboardAdapter,
  type RendererClipboardBoundary,
} from "@opentui/core"
import type { ArtifactInfo, FeedbackMode, PluginClient, PluginContext, ToastOptions } from "./types.ts"

export interface CommandRunInput {
  readonly command: string
  readonly args: readonly string[]
  readonly stdio?: "pipe" | "inherit"
  readonly onStderrLine?: (line: string) => void
}

export interface CommandRunResult {
  readonly exitCode: number
  readonly stdout: string
  readonly stderr: string
}

export interface ReviewerDeps {
  readonly which?: (command: string) => string | null
  readonly runCommand?: (input: CommandRunInput) => Promise<CommandRunResult>
  readonly openUrl?: (url: string) => Promise<void>
  readonly copyToClipboard?: (text: string) => Promise<void>
  readonly tempRoot?: string
  readonly env?: Readonly<Record<string, string | undefined>>
}

export interface PlannotatorDetector {
  detect(option: string | false): string | false
}

export interface PlannotatorReviewInput {
  readonly artifact: ArtifactInfo
  readonly entryPath: string
  readonly content: string
  readonly command: string
  readonly sessionID: string
  readonly feedbackMode: FeedbackMode
  readonly client: PluginClient
  readonly toast: { readonly show: (options: ToastOptions) => void }
  readonly renderer?: PluginContext["renderer"]
  readonly inFlight?: Set<string>
  readonly onStatus?: (status: string | undefined) => void
}

export interface BrowserOpenInput {
  readonly url: string
  readonly client: PluginClient
  readonly toast: { readonly show: (options: ToastOptions) => void }
}

export interface EditorOpenInput {
  readonly entryPath: string
  readonly content: string
  readonly renderer?: PluginContext["renderer"]
  readonly toast: { readonly show: (options: ToastOptions) => void }
  readonly onSave?: (updatedContent: string) => Promise<void> | void
}

interface PlannotatorDecision {
  readonly decision?: "approved" | "annotated" | "dismissed" | string
  readonly approved?: boolean
  readonly feedback?: string
  readonly nothingToSend?: boolean
  readonly annotationCount?: number
}

const defaultWhich = (command: string): string | null => Bun.which(command)

async function defaultRunCommand(input: CommandRunInput): Promise<CommandRunResult> {
  const mode = input.stdio ?? "pipe"
  return new Promise<CommandRunResult>((resolve, reject) => {
    const child = spawn(input.command, [...input.args], {
      stdio: mode === "inherit" ? "inherit" : ["ignore", "pipe", "pipe"],
    })
    let stdout = ""
    let stderr = ""
    let stderrLineBuffer = ""
    if (mode === "pipe") {
      child.stdout?.setEncoding("utf8")
      child.stdout?.on("data", (chunk: string) => {
        stdout += chunk
      })
      child.stderr?.setEncoding("utf8")
      child.stderr?.on("data", (chunk: string) => {
        stderr += chunk
        if (input.onStderrLine) {
          stderrLineBuffer += chunk
          const lines = stderrLineBuffer.split(/\r?\n/)
          stderrLineBuffer = lines.pop() ?? ""
          for (const line of lines) {
            input.onStderrLine(line)
          }
        }
      })
    }
    child.on("error", reject)
    child.on("exit", (code, signal) => {
      if (input.onStderrLine && stderrLineBuffer.length > 0) {
        input.onStderrLine(stderrLineBuffer)
        stderrLineBuffer = ""
      }
      resolve({
        exitCode: code ?? (signal ? 1 : 0),
        stdout,
        stderr,
      })
    })
  })
}

function isRendererClipboardBoundary(value: unknown): value is RendererClipboardBoundary {
  if (!value || typeof value !== "object") return false
  const candidate = value as Partial<RendererClipboardBoundary>
  return (
    typeof candidate.copyToClipboardOSC52 === "function" &&
    typeof candidate.clearClipboardOSC52 === "function" &&
    "capabilities" in candidate
  )
}

async function defaultCopyToClipboard(text: string, renderer?: PluginContext["renderer"]): Promise<void> {
  const sanitized = text.replaceAll("\0", "")
  if (isRendererClipboardBoundary(renderer)) {
    const clipboard = createClipboard({
      host: createHostClipboard(),
      terminal: createRendererClipboardAdapter(renderer),
    })
    try {
      const result = await clipboard.writeText(sanitized, {
        destination: "all-available",
        selection: "clipboard",
      })
      if (result.host.status === "written" || result.terminal.status === "attempted") return
      if (result.host.status === "failed") throw result.host.error
      throw new Error(`Clipboard write failed (host: ${result.host.status}, terminal: ${result.terminal.status})`)
    } finally {
      await clipboard.dispose().catch(() => {})
    }
  }

  const host = createHostClipboard()
  try {
    const result = await host.writeText(sanitized, { selection: "clipboard" })
    if (result.status === "written") return
    if (result.status === "failed") throw result.error
    throw new Error(`Clipboard write failed (${result.status})`)
  } finally {
    await host.dispose().catch(() => {})
  }
}

function safeEntryFilename(entryPath: string): string {
  const base = path.posix.basename(entryPath).trim()
  if (!base || base === "." || base === "..") return "artifact.md"
  return base
}

async function withTempEntryFile<T>(
  entryPath: string,
  content: string,
  tempRoot: string,
  fn: (tmpFile: string) => Promise<T>,
): Promise<T> {
  const tmpDir = await mkdtemp(path.join(tempRoot, "opencode-artifact-viewer-"))
  const tmpFile = path.join(tmpDir, safeEntryFilename(entryPath))
  try {
    await writeFile(tmpFile, content, "utf8")
    return await fn(tmpFile)
  } finally {
    await rm(tmpDir, { recursive: true, force: true }).catch(() => {})
  }
}

function splitCommandLine(spec: string): string[] {
  const args: string[] = []
  let current = ""
  let quote: "'" | '"' | undefined
  let hasToken = false

  for (let i = 0; i < spec.length; i++) {
    const ch = spec[i]!
    if (quote) {
      if (ch === quote) {
        quote = undefined
      } else if (ch === "\\" && quote === '"' && (spec[i + 1] === '"' || spec[i + 1] === "\\")) {
        current += spec[++i]!
      } else {
        current += ch
      }
      hasToken = true
      continue
    }

    if (ch === "'" || ch === '"') {
      quote = ch
      hasToken = true
      continue
    }
    if (ch === "\\" && process.platform !== "win32" && i + 1 < spec.length) {
      current += spec[++i]!
      hasToken = true
      continue
    }
    if (/\s/.test(ch)) {
      if (hasToken) {
        args.push(current)
        current = ""
        hasToken = false
      }
      continue
    }
    current += ch
    hasToken = true
  }

  if (hasToken) args.push(current)
  return args
}

function formatExitFailure(label: string, result: CommandRunResult): string {
  const reason = result.stderr.trim() || `exited with code ${result.exitCode}`
  return `${label} failed: ${reason}`
}

async function defaultOpenUrl(url: string): Promise<void> {
  const [command, args, verbatim]: [string, string[], boolean] =
    process.platform === "darwin"
      ? ["open", [url], false]
      : process.platform === "win32"
        ? ["cmd", ["/c", "start", "", `"${url}"`], true]
        : ["xdg-open", [url], false]

  await new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, {
      detached: true,
      stdio: ["ignore", "ignore", "pipe"],
      windowsVerbatimArguments: verbatim,
    })
    let stderr = ""
    let settled = false
    let graceTimer: ReturnType<typeof setTimeout> | undefined

    const finish = (err?: Error) => {
      if (settled) return
      settled = true
      if (graceTimer) clearTimeout(graceTimer)
      if (err) reject(err)
      else resolve()
    }

    child.stderr?.setEncoding("utf8")
    child.stderr?.on("data", (chunk: string) => {
      stderr += chunk
    })
    child.once("error", (err) => finish(err))
    child.once("exit", (code, signal) => {
      if (code === 0) {
        finish()
      } else {
        const reason = stderr.trim() || (signal ? `signal ${signal}` : `exited with code ${code ?? 1}`)
        finish(new Error(reason))
      }
    })
    child.once("spawn", () => {
      // Wait briefly so immediate launcher errors (e.g. missing browser/DISPLAY) surface as toasts,
      // while long-lived GUI browser processes detach cleanly without blocking.
      graceTimer = setTimeout(() => {
        child.unref()
        child.stderr?.destroy()
        finish()
      }, 1500)
    })
  })
}

async function resolveBrowserUrl(rawUrl: string, client: PluginClient): Promise<string> {
  const trimmed = rawUrl.trim()
  if (!trimmed) throw new Error("Artifact has no URL")

  let baseUrl = client.baseUrl
  if (!baseUrl && client.server?.info) {
    const info = await client.server.info()
    baseUrl = info.urls?.[0]
  }

  let parsed: URL
  try {
    parsed = baseUrl ? new URL(trimmed, baseUrl) : new URL(trimmed)
  } catch {
    throw new Error(`Invalid URL: ${trimmed}`)
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Only http and https links can be opened in the browser: ${parsed.href}`)
  }
  return parsed.href
}

function parsePlannotatorStdout(stdout: string): PlannotatorDecision | undefined {
  const trimmed = stdout.trim()
  if (!trimmed) return undefined
  try {
    const parsed = JSON.parse(trimmed)
    if (parsed && typeof parsed === "object") return parsed as PlannotatorDecision
  } catch {
    const lines = trimmed.split(/\r?\n/)
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i]?.trim()
      if (!line || !line.startsWith("{")) continue
      try {
        const parsed = JSON.parse(line)
        if (parsed && typeof parsed === "object") return parsed as PlannotatorDecision
      } catch {
        // continue scanning
      }
    }
  }
  return undefined
}

export interface FeedbackDeliveryInput {
  readonly formatted: string
  readonly sessionID: string
  readonly feedbackMode: FeedbackMode
  readonly client: PluginClient
  readonly toast: { readonly show: (options: ToastOptions) => void }
  readonly renderer?: PluginContext["renderer"]
}

export function formatReviewFeedback(title: string, entryPath: string, feedback: string): string {
  return `Review feedback for artifact "${title}" (${entryPath}):\n\n${feedback}`
}

/** Deliver formatted Review Feedback to the active session prompt or clipboard. Returns true on success. */
export async function deliverReviewFeedback(
  input: FeedbackDeliveryInput,
  deps: Pick<ReviewerDeps, "copyToClipboard"> = {},
): Promise<boolean> {
  if (input.feedbackMode === "clipboard") {
    const copy = deps.copyToClipboard ?? ((text: string) => defaultCopyToClipboard(text, input.renderer))
    await copy(input.formatted)
    input.toast.show({ message: "Copied review feedback to clipboard", variant: "info" })
    return true
  }
  if (!input.sessionID) {
    input.toast.show({ message: "No active session to receive review feedback", variant: "error" })
    return false
  }
  await input.client.session.prompt({ sessionID: input.sessionID, text: input.formatted })
  input.toast.show({ message: "Sent review feedback to session", variant: "info" })
  return true
}

/** Create a cached `plannotator` binary detector keyed by configured command. */
export function createPlannotatorDetector(deps: Pick<ReviewerDeps, "which"> = {}): PlannotatorDetector {
  const which = deps.which ?? defaultWhich
  const cache = new Map<string, string | false>()

  return {
    detect(option: string | false): string | false {
      if (option === false) return false
      const command = option.trim()
      if (!command) return false
      if (cache.has(command)) return cache.get(command)!
      const resolved = which(command) ?? false
      cache.set(command, resolved)
      return resolved
    },
  }
}

const sharedDetector = createPlannotatorDetector()
const sharedInFlightReviews = new Set<string>()

/** Detect `plannotator` on PATH (or explicit path); returns resolved path or `false`. */
export function detectPlannotator(option: string | false, deps?: Pick<ReviewerDeps, "which">): string | false {
  if (deps) return createPlannotatorDetector(deps).detect(option)
  return sharedDetector.detect(option)
}

const PLANNOTATOR_READY_PREFIX = "Plannotator session ready:"
const PLANNOTATOR_BROWSER_FAILED = "Could not open a browser automatically"

/** Export a single Artifact Entry to a scoped temp dir, run `plannotator annotate --gate --json`, and deliver feedback. */
export async function reviewWithPlannotator(input: PlannotatorReviewInput, deps: ReviewerDeps = {}): Promise<void> {
  const inFlight = input.inFlight ?? sharedInFlightReviews
  const lockKey = `${input.artifact.id}:${input.entryPath}`
  if (inFlight.has(lockKey)) {
    input.toast.show({
      message: `Plannotator review already open for "${input.artifact.title}"`,
      variant: "info",
    })
    return
  }

  inFlight.add(lockKey)
  input.onStatus?.("Starting plannotator…")
  const runCommand = deps.runCommand ?? defaultRunCommand
  const tempRoot = deps.tempRoot ?? os.tmpdir()
  let readyUrl: string | undefined

  try {
    await withTempEntryFile(input.entryPath, input.content, tempRoot, async (tmpFile) => {
      const result = await runCommand({
        command: input.command,
        args: ["annotate", tmpFile, "--gate", "--json"],
        stdio: "pipe",
        onStderrLine: (line) => {
          const trimmed = line.trim()
          if (trimmed.startsWith(PLANNOTATOR_READY_PREFIX)) {
            readyUrl = trimmed.slice(PLANNOTATOR_READY_PREFIX.length).trim() || undefined
            input.onStatus?.(readyUrl ? `Plannotator ready · ${readyUrl}` : "Plannotator ready")
            return
          }
          if (trimmed.includes(PLANNOTATOR_BROWSER_FAILED)) {
            input.onStatus?.(readyUrl ? `Open in browser: ${readyUrl}` : "Open plannotator URL in browser")
          }
        },
      })

      const parsed = parsePlannotatorStdout(result.stdout)
      if (!parsed) {
        if (result.exitCode !== 0) {
          input.toast.show({ message: formatExitFailure("Plannotator", result), variant: "error" })
        }
        return
      }

      if (parsed.decision === "dismissed") return

      const rawFeedback = typeof parsed.feedback === "string" ? parsed.feedback.trim() : ""
      const feedback = parsed.nothingToSend === true ? "" : rawFeedback
      if (feedback) {
        const formatted = formatReviewFeedback(input.artifact.title, input.entryPath, feedback)
        await deliverReviewFeedback(
          {
            formatted,
            sessionID: input.sessionID,
            feedbackMode: input.feedbackMode,
            client: input.client,
            toast: input.toast,
            renderer: input.renderer,
          },
          deps,
        )
        return
      }

      if (parsed.decision === "approved" || parsed.approved === true) {
        input.toast.show({ message: `Approved ${input.artifact.title}`, variant: "info" })
      }
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    input.toast.show({ message: `Plannotator failed: ${message}`, variant: "error" })
  } finally {
    inFlight.delete(lockKey)
    input.onStatus?.(undefined)
  }
}

/** Resolve an Artifact URL against the OpenCode server baseUrl and open it in the browser. */
export async function openInBrowser(input: BrowserOpenInput, deps: ReviewerDeps = {}): Promise<void> {
  const opener = deps.openUrl ?? defaultOpenUrl
  try {
    const resolved = await resolveBrowserUrl(input.url, input.client)
    await opener(resolved)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    input.toast.show({ message: `Failed to open browser: ${message}`, variant: "error" })
  }
}

/** Export a single Artifact Entry to a temp dir, suspend the TUI renderer, launch `$VISUAL`/`$EDITOR`, and clean up. */
export async function openInEditor(input: EditorOpenInput, deps: ReviewerDeps = {}): Promise<void> {
  const env = deps.env ?? process.env
  const editorSpec = (env.VISUAL || env.EDITOR || "").trim()
  if (!editorSpec) {
    input.toast.show({
      message: "Set $VISUAL or $EDITOR to open an external editor",
      variant: "warning",
    })
    return
  }

  const parts = splitCommandLine(editorSpec)
  const command = parts[0]
  if (!command) {
    input.toast.show({
      message: "Set $VISUAL or $EDITOR to open an external editor",
      variant: "warning",
    })
    return
  }
  const baseArgs = parts.slice(1)
  const runCommand = deps.runCommand ?? defaultRunCommand
  const tempRoot = deps.tempRoot ?? os.tmpdir()

  try {
    await withTempEntryFile(input.entryPath, input.content, tempRoot, async (tmpFile) => {
      await input.renderer?.suspend?.()
      try {
        const result = await runCommand({
          command,
          args: [...baseArgs, tmpFile],
          stdio: "inherit",
        })
        if (result.exitCode !== 0) {
          input.toast.show({ message: formatExitFailure("Editor", result), variant: "error" })
          return
        }
        if (input.onSave) {
          const edited = await readFile(tmpFile, "utf8").catch(() => undefined)
          if (edited !== undefined && edited !== input.content) {
            await input.onSave(edited)
          }
        }
      } finally {
        await input.renderer?.resume?.().catch(() => {})
      }
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    input.toast.show({ message: `Editor failed: ${message}`, variant: "error" })
  }
}
