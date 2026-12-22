export interface LocationRef {
  readonly directory?: string
}

export interface ArtifactTime {
  readonly created: number
  readonly updated: number
}

export interface ArtifactInfo {
  readonly id: string
  readonly provider: string
  readonly sessionID?: string
  readonly title: string
  readonly entry: string
  readonly url: string
  readonly visibility?: "local" | "private" | "public"
  readonly time: ArtifactTime
}

export interface ArtifactContent {
  readonly info: ArtifactInfo
  readonly files: Record<string, string>
  readonly omitted?: Record<string, number>
  readonly source?: "live" | "snapshot"
}

export type SessionScope = "current" | "all"

export type FeedbackMode = "prompt" | "clipboard"

export interface ArtifactsPluginOptions {
  readonly sidebar: boolean
  readonly feedbackMode: FeedbackMode
  readonly plannotator: string | false
  readonly slash: string
}

export type ToastVariant = "info" | "success" | "warning" | "error"

export interface ToastOptions {
  readonly title?: string
  readonly message: string
  readonly variant?: ToastVariant
  readonly duration?: number
  readonly sessionID?: string
}

export type PanelPresentation = "panel" | "fullscreen"

export interface PanelInput {
  readonly name: string
  readonly sessionID: string
  readonly width: number
  readonly presentation: PanelPresentation
  readonly focused: boolean
  readonly focus: () => void
  readonly close: () => void
  readonly toggleFullscreen: () => void
}

export interface KeymapCommand {
  readonly id?: string
  readonly title?: string
  readonly description?: string
  readonly group?: string
  readonly enabled?: boolean | (() => boolean)
  readonly bind?: false | string
  readonly palette?: true
  readonly slash?: {
    readonly name: string
    readonly aliases?: string[]
    readonly arguments?: true
  }
  readonly suggested?: boolean | (() => boolean)
  readonly run: (input?: string, event?: unknown) => void | false | Promise<void>
}

export interface KeymapLayer {
  readonly mode?: string
  readonly enabled?: boolean | (() => boolean)
  readonly priority?: number
  readonly commands?: readonly KeymapCommand[]
  readonly bindings?: readonly string[]
}

export interface PluginTheme {
  readonly text?: {
    readonly base?: unknown
    readonly muted?: unknown
    readonly faint?: unknown
    readonly selection?: unknown
    readonly action?: Record<string, { readonly base?: unknown; readonly focused?: unknown }>
    readonly feedback?: Record<string, { readonly base?: unknown; readonly muted?: unknown }>
  }
  readonly background?: {
    readonly base?: unknown
    readonly selection?: unknown
    readonly raised?: { readonly base?: unknown; readonly high?: unknown; readonly max?: unknown }
    readonly action?: Record<string, { readonly base?: unknown; readonly focused?: unknown }>
  }
  readonly border?: { readonly base?: unknown }
  readonly scrollbar?: { readonly base?: unknown }
  readonly syntax?: Record<string, unknown>
  readonly markdown?: Record<string, unknown>
  readonly hue?: Record<string, Record<number, unknown>>
  readonly categorical?: ReadonlyArray<Record<number, unknown>>
  readonly diff?: {
    readonly text?: Record<string, unknown>
    readonly background?: Record<string, unknown>
  }
}

export interface PluginClient {
  readonly baseUrl?: string
  readonly server?: {
    info?: () => Promise<{ urls?: readonly string[] }>
  }
  readonly experimental: {
    readonly artifacts: {
      list(input?: {
        readonly location?: LocationRef
        readonly sessionID?: string
        readonly provider?: string
      }): Promise<{ readonly data: ArtifactInfo[] }>
      get(input: {
        readonly artifactID: string
        readonly location?: LocationRef
      }): Promise<{ readonly data: ArtifactContent }>
      view(input: {
        readonly artifactID: string
        readonly path: string
        readonly location?: LocationRef
      }): Promise<Uint8Array>
      create?(input: {
        readonly title: string
        readonly files: Readonly<Record<string, string>>
        readonly entry?: string
        readonly provider?: string
        readonly visibility?: "local" | "private" | "public"
        readonly sessionID?: string
        readonly location?: LocationRef
      }): Promise<{ readonly data: ArtifactInfo }>
      update?(input: {
        readonly artifactID: string
        readonly title?: string
        readonly files: Readonly<Record<string, string>>
        readonly entry?: string
        readonly sessionID?: string
        readonly location?: LocationRef
      }): Promise<{ readonly data: ArtifactInfo }>
    }
  }
  readonly session: {
    prompt(input: { readonly sessionID: string; readonly text: string }): Promise<unknown>
  }
}

export type Route =
  | { readonly type: "home" }
  | { readonly type: "session"; readonly sessionID: string }
  | {
      readonly type: "plugin"
      readonly id: string
      readonly name: string
      readonly data?: Record<string, unknown>
    }

export interface PluginContext {
  readonly options: Readonly<Record<string, unknown>>
  readonly location?: LocationRef
  readonly renderer?: {
    readonly nativeScene?: unknown
    readonly suspend?: () => Promise<void>
    readonly resume?: () => Promise<void>
  }
  readonly client: PluginClient
  readonly data: {
    on(type: string, handler: (event: unknown) => void): () => void
    readonly session: {
      root(sessionID: string): string
    }
  }
  readonly theme: PluginTheme
  readonly keymap: {
    layer(factory: () => KeymapLayer): void
    commands?(): readonly KeymapCommand[]
  }
  readonly ui: {
    readonly toast: {
      show(options: ToastOptions): void
    }
    readonly panel: {
      open(name: string, options?: { readonly presentation?: PanelPresentation }): boolean
      close(): void
      current(): { readonly name: string; readonly sessionID: string } | undefined
    }
    readonly dialog?: {
      clear(): void
    }
    readonly router?: {
      current(): Route
    }
    slot(claim: {
      readonly append?: string
      readonly prepend?: string
      readonly before?: string
      readonly after?: string
      readonly replace?: string
      readonly render: (input: any) => unknown
    }): (() => void) | undefined
  }
}
