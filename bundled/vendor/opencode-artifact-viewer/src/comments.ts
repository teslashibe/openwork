import { createSignal } from "solid-js"
import { formatReviewFeedback } from "./reviewers.ts"

export interface ArtifactComment {
  readonly id: string
  readonly artifactId: string
  readonly entryPath: string
  readonly quote?: string
  readonly lineLabel?: string
  readonly text: string
}

export interface AddCommentInput {
  readonly artifactId: string
  readonly entryPath: string
  readonly quote?: string
  readonly rawContent?: string
  readonly lineLabel?: string
  readonly text: string
}

export interface CommentStore {
  list(artifactId: string): readonly ArtifactComment[]
  count(artifactId: string): number
  add(input: AddCommentInput): ArtifactComment | undefined
  remove(artifactId: string, commentId: string): void
  clear(artifactId: string): void
}

function stripInlineMarkdown(line: string): string {
  return line
    .replace(/^\s{0,3}#{1,6}\s+/, "")
    .replace(/^\s*>\s?/, "")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|~~|\*|_)/g, "")
    .replace(/`+/g, "")
    .replace(/\s+/g, " ")
    .trim()
}

function lineNumberAtOffset(text: string, offset: number): number {
  let line = 1
  for (let i = 0; i < offset; i++) {
    if (text.charCodeAt(i) === 10) line++
  }
  return line
}

function formatLineRange(startLine: number, endLine: number): string {
  return endLine > startLine ? `lines ${startLine}–${endLine}` : `line ${startLine}`
}

/**
 * Resolve a 1-based source line label (`line N` or `lines A–B`) for a selected quote.
 * Returns `undefined` when the quote is empty, not found, or matches multiple places.
 */
export function resolveQuoteLineLabel(rawContent: string, quote: string): string | undefined {
  const needle = quote.trim()
  if (!needle || !rawContent) return undefined

  const firstIdx = rawContent.indexOf(needle)
  if (firstIdx >= 0) {
    if (rawContent.indexOf(needle, firstIdx + 1) >= 0) return undefined
    const startLine = lineNumberAtOffset(rawContent, firstIdx)
    const endLine = lineNumberAtOffset(rawContent, firstIdx + needle.length - 1)
    return formatLineRange(startLine, endLine)
  }

  // Fallback for concealed rendered Markdown where syntax markers (`**`, `#`, etc.) were stripped.
  if (needle.includes("\n")) return undefined
  const normalizedNeedle = needle.replace(/\s+/g, " ")
  const lines = rawContent.split(/\r?\n/)
  let matchedLine: number | undefined
  for (let i = 0; i < lines.length; i++) {
    if (stripInlineMarkdown(lines[i]!).includes(normalizedNeedle)) {
      if (matchedLine !== undefined) return undefined
      matchedLine = i + 1
    }
  }
  return matchedLine !== undefined ? `line ${matchedLine}` : undefined
}

/** Collapse whitespace to a single line and truncate with ellipsis when over `max` chars. */
export function truncateInline(text: string, max = 240): string {
  const singleLine = text.replace(/\s+/g, " ").trim()
  return singleLine.length > max ? `${singleLine.slice(0, max - 1)}…` : singleLine
}

function formatBlockquote(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => `> ${line}`)
    .join("\n")
}

/** Format an Artifact's queued inline comments into Plannotator-style Review Feedback Markdown. */
export function formatArtifactComments(
  title: string,
  primaryEntryPath: string,
  comments: readonly ArtifactComment[],
): string {
  const count = comments.length
  const bodyLines: string[] = [
    `I've reviewed this artifact and have ${count} piece${count === 1 ? "" : "s"} of feedback:`,
  ]

  for (let i = 0; i < comments.length; i++) {
    const item = comments[i]!
    const parts: string[] = [`## ${i + 1}.`]
    if (item.entryPath && item.entryPath !== primaryEntryPath) {
      parts.push(`[${item.entryPath}]`)
    }
    if (item.lineLabel) {
      parts.push(`(${item.lineLabel})`)
    }
    if (item.quote) {
      parts.push(`Feedback on: "${truncateInline(item.quote, 240)}"`)
    } else {
      parts.push("General feedback")
    }
    bodyLines.push("", parts.join(" "), formatBlockquote(item.text))
  }

  return formatReviewFeedback(title, primaryEntryPath, bodyLines.join("\n"))
}

/** Reactive per-artifact comment queue shared between Viewer Panel opens. */
export function createCommentStore(): CommentStore {
  const [byArtifact, setByArtifact] = createSignal<Readonly<Record<string, readonly ArtifactComment[]>>>({})
  let nextId = 1

  const list = (artifactId: string): readonly ArtifactComment[] => byArtifact()[artifactId] ?? []

  return {
    list,
    count: (artifactId) => list(artifactId).length,
    add(input) {
      const text = input.text.trim()
      if (!text) return undefined
      const quote = input.quote?.trim() || undefined
      const lineLabel =
        input.lineLabel ?? (quote && input.rawContent ? resolveQuoteLineLabel(input.rawContent, quote) : undefined)
      const created: ArtifactComment = {
        id: `comment_${nextId++}`,
        artifactId: input.artifactId,
        entryPath: input.entryPath,
        quote,
        lineLabel,
        text,
      }
      setByArtifact((prev) => ({
        ...prev,
        [input.artifactId]: [...(prev[input.artifactId] ?? []), created],
      }))
      return created
    },
    remove(artifactId, commentId) {
      setByArtifact((prev) => {
        const current = prev[artifactId]
        if (!current) return prev
        const next = current.filter((item) => item.id !== commentId)
        if (next.length === current.length) return prev
        if (next.length === 0) {
          const rest = { ...prev }
          delete rest[artifactId]
          return rest
        }
        return { ...prev, [artifactId]: next }
      })
    },
    clear(artifactId) {
      setByArtifact((prev) => {
        if (!prev[artifactId]) return prev
        const rest = { ...prev }
        delete rest[artifactId]
        return rest
      })
    },
  }
}
