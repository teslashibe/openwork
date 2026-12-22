import {
  MouseButton,
  SyntaxStyle,
  type ColorInput,
  type NativeResourceOwner,
  type StyleDefinitionInput,
} from "@opentui/core"
import type { PluginContext } from "./types.ts"

/** Run handler on left mouse button release and stop event bubbling. */
export function leftClick(handler: () => void) {
  return (event: { button: number; stopPropagation?: () => void }) => {
    if (event.button !== MouseButton.LEFT) return
    event.stopPropagation?.()
    handler()
  }
}

export interface PanelThemeColors {
  readonly textBase: string
  readonly textMuted: string
  readonly textFaint: string
  readonly accent: string
  readonly bgBase: string
  readonly bgRaised: string
  readonly bgSelection: string
  readonly border: string
  readonly warning: string
}

/** Extract neutral Workbench/Primer theme colors with dark-mode fallbacks. */
export function panelThemeColors(context: PluginContext): PanelThemeColors {
  const t = context.theme.text
  const bg = context.theme.background
  return {
    textBase: (t?.base as string) ?? "#e6edf3",
    textMuted: (t?.muted as string) ?? "#8b949e",
    textFaint: (t?.faint as string) ?? "#6e7681",
    accent: (t?.action?.primary?.base as string) ?? "#58a6ff",
    bgBase: (bg?.base as string) ?? "#0d1117",
    bgRaised: (bg?.raised?.base as string) ?? "#161b22",
    bgSelection: (bg?.selection as string) ?? "#1f6feb",
    border: (context.theme.border?.base as string) ?? "#30363d",
    warning: (t?.feedback?.warning?.base as string) ?? "#d29922",
  }
}

function asColor(value: unknown, fallback: ColorInput): ColorInput {
  return (value as ColorInput | undefined) ?? fallback
}

/** Build an OpenTUI SyntaxStyle from the host PluginTheme tokens. */
export function createPluginSyntaxStyle(context: PluginContext, owner: NativeResourceOwner): SyntaxStyle {
  const colors = panelThemeColors(context)
  const syntax = context.theme.syntax ?? {}
  const md = context.theme.markdown ?? {}

  const comment = asColor(syntax.comment, colors.textMuted)
  const str = asColor(syntax.string, "#a5d6ff")
  const num = asColor(syntax.number, "#79c0ff")
  const kw = asColor(syntax.keyword, "#ff7b72")
  const fn = asColor(syntax.function, "#d2a8ff")
  const op = asColor(syntax.operator, "#ff7b72")
  const variable = asColor(syntax.variable, "#ffa657")
  const type = asColor(syntax.type, "#ffa657")
  const punct = asColor(syntax.punctuation, colors.textBase)

  const heading = asColor(md.heading, "#79c0ff")
  const strong = asColor(md.strong, colors.textBase)
  const emphasis = asColor(md.emphasis, colors.textBase)
  const listItem = asColor(md.listItem, "#79c0ff")
  const blockQuote = asColor(md.blockQuote, colors.textMuted)
  const mdCode = asColor(md.code, str)
  const link = asColor(md.link, colors.accent)
  const linkText = asColor(md.linkText, colors.accent)

  const styles: Record<string, StyleDefinitionInput> = {
    default: { fg: colors.textBase },
    comment: { fg: comment, italic: true },
    "comment.documentation": { fg: comment, italic: true },
    string: { fg: str },
    symbol: { fg: str },
    character: { fg: str },
    "character.special": { fg: str },
    number: { fg: num },
    boolean: { fg: num },
    constant: { fg: num },
    float: { fg: num },
    keyword: { fg: kw, italic: true },
    "keyword.return": { fg: kw, italic: true },
    "keyword.conditional": { fg: kw, italic: true },
    "keyword.repeat": { fg: kw, italic: true },
    "keyword.import": { fg: kw },
    "keyword.export": { fg: kw },
    "keyword.type": { fg: type, bold: true, italic: true },
    "keyword.function": { fg: fn },
    "keyword.operator": { fg: op },
    function: { fg: fn },
    "function.method": { fg: fn },
    "function.call": { fg: fn },
    "function.method.call": { fg: fn },
    constructor: { fg: fn },
    operator: { fg: op },
    variable: { fg: variable },
    "variable.parameter": { fg: variable },
    "variable.member": { fg: fn },
    property: { fg: variable },
    parameter: { fg: variable },
    field: { fg: variable },
    type: { fg: type },
    "type.definition": { fg: type, bold: true },
    module: { fg: type },
    class: { fg: type },
    namespace: { fg: type },
    punctuation: { fg: punct },
    "punctuation.bracket": { fg: punct },
    "punctuation.delimiter": { fg: op },
    "punctuation.special": { fg: op },
    tag: { fg: kw },
    "tag.attribute": { fg: kw },
    "tag.delimiter": { fg: op },
    "markup.heading": { fg: heading, bold: true },
    "markup.heading.1": { fg: heading, bold: true, underline: true },
    "markup.heading.2": { fg: heading, bold: true },
    "markup.heading.3": { fg: heading, bold: true },
    "markup.heading.4": { fg: heading, bold: true },
    "markup.heading.5": { fg: heading, bold: true },
    "markup.heading.6": { fg: heading, bold: true },
    "markup.bold": { fg: strong, bold: true },
    "markup.strong": { fg: strong, bold: true },
    "markup.italic": { fg: emphasis, italic: true },
    "markup.list": { fg: listItem },
    "markup.quote": { fg: blockQuote, italic: true },
    "markup.raw": { fg: mdCode },
    "markup.raw.block": { fg: mdCode },
    "markup.raw.inline": { fg: mdCode, bg: colors.bgBase },
    "markup.link": { fg: link, underline: true },
    "markup.link.url": { fg: link, underline: true },
    "markup.link.label": { fg: linkText, underline: true },
  }

  return SyntaxStyle.fromStyles(styles, owner)
}
