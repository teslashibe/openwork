import type { ArtifactsPluginOptions, FeedbackMode } from "./types.ts"

const DEFAULT_OPTIONS: ArtifactsPluginOptions = {
  sidebar: true,
  feedbackMode: "prompt",
  plannotator: "plannotator",
  slash: "artifact",
}

function parseFeedbackMode(value: unknown): FeedbackMode {
  return value === "prompt" || value === "clipboard" ? value : DEFAULT_OPTIONS.feedbackMode
}

function parsePlannotator(value: unknown): string | false {
  if (value === false) return false
  if (typeof value === "string") {
    const trimmed = value.trim()
    if (trimmed.length > 0) return trimmed
  }
  return DEFAULT_OPTIONS.plannotator
}

function parseSlash(value: unknown): string {
  if (typeof value === "string") {
    const stripped = value.trim().replace(/^\/+/, "")
    if (stripped.length > 0) return stripped
  }
  return DEFAULT_OPTIONS.slash
}

/** Parse plugin options from `cli.json` with safe defaults for invalid fields. */
export function parseOptions(raw: unknown): ArtifactsPluginOptions {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_OPTIONS }
  const obj = raw as Record<string, unknown>
  return {
    sidebar: typeof obj.sidebar === "boolean" ? obj.sidebar : DEFAULT_OPTIONS.sidebar,
    feedbackMode: parseFeedbackMode(obj.feedbackMode),
    plannotator: parsePlannotator(obj.plannotator),
    slash: parseSlash(obj.slash),
  }
}
