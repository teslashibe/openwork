#!/usr/bin/env bun
/**
 * Render realistic TUI screenshots of `opencode-artifact-viewer` (Viewer Panel and
 * Artifact Sidebar) from the real Solid/OpenTUI components into PNGs for README.
 *
 *   bun run screenshot
 *   bun --conditions=browser --preload @opentui/solid/preload scripts/render-screenshot.ts
 *   bun run screenshot -- --html-only /tmp/opencode-artifacts-shot
 */

import { spawnSync } from "node:child_process"
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { TextAttributes, type CapturedFrame, type RGBA } from "@opentui/core"
import { testRender } from "@opentui/solid"
import plugin from "../src/plugin.tsx"
import type { ArtifactInfo } from "../src/types.ts"
import { createFakeContext } from "../tests/helpers/fake-context.ts"

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const DEFAULT_VIEWER_OUT = join(ROOT, "docs", "assets", "viewer-panel.png")
const DEFAULT_SIDEBAR_OUT = join(ROOT, "docs", "assets", "artifact-sidebar.png")

type ViewTarget = "viewer" | "sidebar" | "both"

interface ScreenshotArgs {
  readonly view: ViewTarget
  readonly output?: string
  readonly htmlOnly?: string
  readonly browser?: string
  readonly help: boolean
}

const USAGE =
  "usage: bun run screenshot [-- --view viewer|sidebar|both] [-o path] [--html-only dir] [--browser cmd]\n" +
  "  --view        which view to capture (default: both)\n" +
  "  -o, --output  output PNG path (only with --view viewer or --view sidebar)\n" +
  "  --html-only   write demo HTML files to dir and skip headless browser capture\n" +
  "  --browser     Chromium/Chrome binary (auto-detects google-chrome-stable, chromium)"

function parseArgs(argv: string[]): ScreenshotArgs {
  let view: ViewTarget = "both"
  let output: string | undefined
  let htmlOnly: string | undefined
  let browser: string | undefined
  let help = false

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    if (arg === "-h" || arg === "--help") {
      help = true
    } else if (arg === "--view") {
      const next = argv[++i]
      if (next !== "viewer" && next !== "sidebar" && next !== "both") {
        throw new Error("--view must be viewer, sidebar, or both")
      }
      view = next
    } else if (arg === "-o" || arg === "--output") {
      const next = argv[++i]
      if (!next) throw new Error("-o/--output requires a path")
      output = resolve(next)
    } else if (arg === "--html-only") {
      const next = argv[++i]
      if (!next) throw new Error("--html-only requires a directory")
      htmlOnly = resolve(next)
    } else if (arg === "--browser") {
      const next = argv[++i]
      if (!next) throw new Error("--browser requires a command")
      browser = next
    } else {
      throw new Error(`unknown argument: ${arg}`)
    }
  }

  if (output && view === "both") {
    throw new Error("-o/--output requires --view viewer or --view sidebar")
  }
  return { view, output, htmlOnly, browser, help }
}

function findBrowser(preferred?: string): string | null {
  const candidates = preferred
    ? [preferred]
    : ["google-chrome-stable", "google-chrome", "chromium", "chromium-browser"]
  for (const cmd of candidates) {
    const res = spawnSync("which", [cmd], { encoding: "utf8" })
    if (res.status === 0 && res.stdout.trim()) return res.stdout.trim()
  }
  return null
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
}

function rgbaCss(color: RGBA, fallback: string): string {
  const [r, g, b, a] = color.toInts()
  if (a === 0) return fallback
  if (a >= 255) return `rgb(${r}, ${g}, ${b})`
  return `rgba(${r}, ${g}, ${b}, ${(a / 255).toFixed(3)})`
}

function frameToHtml(frame: CapturedFrame, title: string): string {
  const linesHtml = frame.lines
    .map((line) => {
      const spansHtml = line.spans
        .map((span) => {
          const styles: string[] = [`color:${rgbaCss(span.fg, "#e6edf3")}`]
          const [, , , bgA] = span.bg.toInts()
          if (bgA > 0) {
            styles.push(`background:${rgbaCss(span.bg, "#0d1117")}`)
          }
          if (span.attributes & TextAttributes.BOLD) styles.push("font-weight:700")
          if (span.attributes & TextAttributes.DIM) styles.push("opacity:0.65")
          if (span.attributes & TextAttributes.ITALIC) styles.push("font-style:italic")
          if (span.attributes & TextAttributes.UNDERLINE) styles.push("text-decoration:underline")
          return `<span style="${styles.join(";")}">${escapeHtml(span.text)}</span>`
        })
        .join("")
      return `<div class="row">${spansHtml || " "}</div>`
    })
    .join("")

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${escapeHtml(title)}</title>
<style>
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: #090d13;
    font-family: "DejaVu Sans Mono", "Liberation Mono", "MesloLGS Nerd Font Mono", ui-monospace, monospace;
  }
  .stage {
    display: inline-block;
    padding: 18px;
    background: #090d13;
  }
  .window {
    border: 1px solid #30363d;
    border-radius: 10px;
    overflow: hidden;
    background: #0d1117;
    box-shadow: 0 18px 48px rgba(0, 0, 0, 0.55);
  }
  .titlebar {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 9px 14px;
    background: #161b22;
    border-bottom: 1px solid #30363d;
    color: #8b949e;
    font-size: 12px;
  }
  .dot {
    width: 11px;
    height: 11px;
    border-radius: 50%;
    display: inline-block;
  }
  .dot.red { background: #ff5f56; }
  .dot.yellow { background: #ffbd2e; }
  .dot.green { background: #27c93f; }
  .title {
    margin-left: 6px;
    letter-spacing: 0.02em;
  }
  .term {
    display: flex;
    flex-direction: column;
    padding: 10px 14px;
    background: #0d1117;
    color: #e6edf3;
    font-size: 14px;
    font-variant-ligatures: none;
  }
  .row {
    white-space: pre;
    height: 16px;
    line-height: 16px;
  }
  .row > span {
    display: inline-block;
    height: 100%;
    vertical-align: top;
  }
</style>
</head>
<body>
  <div class="stage">
    <div class="window">
      <div class="titlebar">
        <span class="dot red"></span>
        <span class="dot yellow"></span>
        <span class="dot green"></span>
        <span class="title">${escapeHtml(title)}</span>
      </div>
      <div class="term">${linesHtml}</div>
    </div>
  </div>
</body>
</html>
`
}

function createDemoSetup() {
  const plan: ArtifactInfo = {
    id: "art_plan",
    provider: "artifacts",
    sessionID: "ses_demo",
    title: "Architecture Plan",
    entry: "plan.md",
    url: "/api/experimental/artifacts/art_plan/view/plan.md",
    time: { created: 100, updated: 300 },
  }
  const report: ArtifactInfo = {
    id: "art_report",
    provider: "artifacts",
    sessionID: "ses_demo",
    title: "Latency Benchmark Report",
    entry: "index.html",
    url: "/api/experimental/artifacts/art_report/view/index.html",
    time: { created: 90, updated: 240 },
  }
  const notes: ArtifactInfo = {
    id: "art_notes",
    provider: "scratch",
    sessionID: "ses_demo",
    title: "API Contract Notes",
    entry: "scratch/contract.md",
    url: "/api/experimental/artifacts/art_notes/view/scratch/contract.md",
    time: { created: 80, updated: 150 },
  }

  const fake = createFakeContext({
    sessionID: "ses_demo",
    artifacts: [plan, report, notes],
    contents: {
      art_plan: {
        info: plan,
        files: {
          "plan.md": [
            "# OpenCode Artifacts — Viewer Architecture",
            "",
            "Session deliverables are fetched via `/api/experimental/artifacts`",
            "and updated live over `artifact.updated` SSE events.",
            "",
            "| Surface | Shortcut | Purpose |",
            "| --- | --- | --- |",
            "| **Artifact Sidebar** | click row | Auto-hiding right sidebar tree |",
            "| **Viewer Panel** | `/artifact` | Fullscreen Viewer + Tree surface |",
            "| **Plannotator** | `o` | Line-level review routed back to session |",
            "",
            "```ts",
            'export const PLUGIN_ID = "opencode-artifact-viewer"',
            "```",
            "",
            "- Press `f` to toggle distraction-free full width",
            "- Press `a` to switch between **Current Session** and **All Project Artifacts**",
          ].join("\n"),
        },
      },
      art_report: {
        info: report,
        files: {
          "index.html": "<!doctype html><html><body><h1>Latency Report</h1></body></html>",
          "styles.css": "body { font-family: system-ui; }",
          "chart.png": "\u0000PNG",
        },
        omitted: {
          "chart.png": 48210,
        },
      },
      art_notes: {
        info: notes,
        files: {
          "scratch/contract.md": "# API Contract Notes\n\nAll endpoints are read-only.",
        },
      },
    },
  })

  return fake
}

async function waitForStableFrame(
  view: Awaited<ReturnType<typeof testRender>>,
  predicate: (frame: string) => boolean,
): Promise<CapturedFrame> {
  for (let i = 0; i < 60; i++) {
    await view.renderOnce()
    if (predicate(view.captureCharFrame())) {
      await Bun.sleep(60)
      await view.renderOnce()
      return view.captureSpans()
    }
    await Bun.sleep(15)
  }
  await view.waitForFrame(predicate)
  return view.captureSpans()
}

async function captureViewerHtml(): Promise<string> {
  const fake = createDemoSetup()
  const cleanup = await plugin.setup(fake.context, {
    which: (cmd) => (cmd === "plannotator" ? "/usr/local/bin/plannotator" : null),
  })
  const appSlot = fake.slots.get("app")?.[0]
  const panelSlot = fake.slots.get("session.panel")?.[0]
  if (!appSlot || !panelSlot) throw new Error("Expected app and session.panel slots")

  const view = await testRender(
    () => [
      appSlot({}) as never,
      (() => {
        const panel = fake.panelInput()
        return (panel ? panelSlot!(panel) : null) as never
      }) as never,
    ],
    { width: 118, height: 32 },
  )

  try {
    const openCmd = fake.getCommands().find((c) => c.id === "artifacts.open")
    if (!openCmd) throw new Error("Expected artifacts.open command")
    await openCmd.run("Latency")
    await view.waitForFrame((f) => f.includes("HTML artifact"))
    await openCmd.run("Architecture")

    const frame = await waitForStableFrame(
      view,
      (f) =>
        f.includes("Viewer Architecture") &&
        f.includes("Latency Benchmark Report") &&
        f.includes("index.html") &&
        f.includes("o plannotator"),
    )
    return frameToHtml(frame, "opencode — /artifact (Viewer Panel)")
  } finally {
    await view.dispose()
    cleanup?.()
  }
}

async function captureSidebarHtml(): Promise<string> {
  const fake = createDemoSetup()
  const cleanup = await plugin.setup(fake.context)
  const sidebarSlot = fake.slots.get("sidebar.content")?.[0]
  if (!sidebarSlot) throw new Error("Expected sidebar.content slot")

  const view = await testRender(() => sidebarSlot({ sessionID: "ses_demo" }) as never, {
    width: 38,
    height: 11,
  })

  try {
    const frame = await waitForStableFrame(
      view,
      (f) =>
        f.includes("Artifacts (3)") &&
        f.includes("Architecture Plan") &&
        f.includes("API Contract Notes"),
    )
    return frameToHtml(frame, "opencode — Artifact Sidebar")
  } finally {
    await view.dispose()
    cleanup?.()
  }
}

function renderHtmlToPng(browser: string, htmlPath: string, outPath: string, widthPx: number, heightPx: number): void {
  mkdirSync(dirname(outPath), { recursive: true })
  const tmpRaw = `${outPath}.raw.png`
  try {
    const res = spawnSync(
      browser,
      [
        "--headless=new",
        "--disable-gpu",
        "--hide-scrollbars",
        "--force-device-scale-factor=2",
        `--window-size=${widthPx},${heightPx}`,
        `--screenshot=${tmpRaw}`,
        `file://${htmlPath}`,
      ],
      { stdio: "inherit" },
    )
    if (res.status !== 0) {
      throw new Error(`Browser screenshot failed with exit ${res.status ?? 1}`)
    }
    const magick = spawnSync("which", ["magick"], { encoding: "utf8" })
    if (magick.status === 0 && magick.stdout.trim()) {
      const trim = spawnSync(magick.stdout.trim(), [tmpRaw, "-fuzz", "2%", "-trim", "+repage", outPath], {
        stdio: "inherit",
      })
      if (trim.status === 0) return
    }
    copyFileSync(tmpRaw, outPath)
  } finally {
    rmSync(tmpRaw, { force: true })
  }
}

export async function main(argv: string[]): Promise<void> {
  const args = parseArgs(argv)
  if (args.help) {
    console.log(USAGE)
    return
  }

  const prevXdg = process.env.XDG_DATA_HOME
  const tmpDir = mkdtempSync(join(tmpdir(), "opencode-artifacts-shot-"))
  if (!prevXdg) process.env.XDG_DATA_HOME = tmpDir

  try {
    const targets: Array<{
      name: string
      html: string
      outPath: string
      widthPx: number
      heightPx: number
    }> = []

    if (args.view === "viewer" || args.view === "both") {
      targets.push({
        name: "viewer-panel",
        html: await captureViewerHtml(),
        outPath: args.output ?? DEFAULT_VIEWER_OUT,
        widthPx: 1400,
        heightPx: 920,
      })
    }
    if (args.view === "sidebar" || args.view === "both") {
      targets.push({
        name: "artifact-sidebar",
        html: await captureSidebarHtml(),
        outPath: args.output ?? DEFAULT_SIDEBAR_OUT,
        widthPx: 600,
        heightPx: 500,
      })
    }

    if (args.htmlOnly) {
      mkdirSync(args.htmlOnly, { recursive: true })
      for (const target of targets) {
        const htmlPath = join(args.htmlOnly, `${target.name}.html`)
        await Bun.write(htmlPath, target.html)
        console.log(`Wrote ${htmlPath}`)
      }
      return
    }

    const browser = findBrowser(args.browser)
    if (!browser) {
      throw new Error("No Chromium/Chrome binary found. Re-run with --html-only <dir> or --browser <cmd>.")
    }

    for (const target of targets) {
      const htmlPath = join(tmpDir, `${target.name}.html`)
      await Bun.write(htmlPath, target.html)
      renderHtmlToPng(browser, htmlPath, target.outPath, target.widthPx, target.heightPx)
      console.log(`Captured ${target.outPath}`)
    }
  } finally {
    if (!prevXdg) delete process.env.XDG_DATA_HOME
    rmSync(tmpDir, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  await main(process.argv.slice(2))
}
