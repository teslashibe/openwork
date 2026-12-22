const ui = require("@opencode/ui");

function inferLanguage(entryPath) {
    const lower = String(entryPath || "").toLowerCase();
    if (lower.endsWith(".md") || lower.endsWith(".mdx") || lower.endsWith(".markdown")) return "markdown";
    if (lower.endsWith(".html") || lower.endsWith(".htm")) return "html";
    if (lower.endsWith(".ts") || lower.endsWith(".tsx")) return "ts";
    if (lower.endsWith(".js") || lower.endsWith(".jsx") || lower.endsWith(".cjs") || lower.endsWith(".mjs")) return "js";
    if (lower.endsWith(".json") || lower.endsWith(".jsonc")) return "json";
    if (lower.endsWith(".css")) return "css";
    if (lower.endsWith(".py")) return "python";
    if (lower.endsWith(".rs")) return "rust";
    if (lower.endsWith(".go")) return "go";
    if (lower.endsWith(".sh") || lower.endsWith(".bash")) return "bash";
    return "text";
}

function isMarkdown(entryPath) {
    const lower = String(entryPath || "").toLowerCase();
    return lower.endsWith(".md") || lower.endsWith(".mdx") || lower.endsWith(".markdown");
}

function isHtml(entryPath) {
    const lower = String(entryPath || "").toLowerCase();
    return lower.endsWith(".html") || lower.endsWith(".htm") || lower.endsWith(".svg");
}

function renderSidebarSection(view, env, props) {
    const routed = env.Sessions.Routed();
    const sessionId = (routed && routed.id) || "";
    const directory = props.directory || (routed && routed.directory) || "";
    if (!sessionId) return null;

    const res = env.listArtifacts(sessionId, directory);
    const items = res.items;
    if (!items.length) return null;

    const currentPrefs = env.prefs.Get() || { scope: "session", treeOpen: true, sidebarOpen: true };
    const open = currentPrefs.sidebarOpen !== false;
    const scope = currentPrefs.scope || "session";

    return view.Memo(
        "artifact-sidebar-section",
        `${sessionId}:${scope}:${open}:${env.state.selectedId}:${items.length}:${env.changed.Version()}:${env.prefs.Version()}`,
        () => {
            const header = ui.row(
                {
                    key: "art-sb-hdr",
                    w: "full",
                    align: "center",
                    justify: "between",
                    px: 8,
                    py: 4,
                    radius: 4,
                    hover: "surface-hover",
                    role: "button",
                    onPress: () => {
                        env.prefs.Set({ ...currentPrefs, sidebarOpen: !open });
                    },
                },
                [
                    ui.row({ align: "center", gap: 6 }, [
                        ui.icon(open ? "chevron-down" : "chevron-right", { size: 12, color: "icon-weak" }),
                        ui.text(`${env.I18n.T("title")} (${env.I18n.Number(items.length)})`, {
                            size: 12,
                            weight: "semibold",
                            color: "text-muted",
                        }),
                    ]),
                    ui.badge({
                        text: scope === "session" ? env.I18n.T("scope.session") : env.I18n.T("scope.all"),
                        variant: "subtle",
                    }),
                ]
            );

            if (!open) {
                return ui.col({ w: "full", px: 4, py: 2 }, [header]);
            }

            const rows = items.slice(0, 15).map((item) => {
                const selected = env.state.selectedId === item.id;
                return ui.row(
                    {
                        key: `art-sb-row-${item.id}`,
                        w: "full",
                        align: "center",
                        justify: "between",
                        px: 10,
                        py: 4,
                        gap: 6,
                        radius: 4,
                        selected,
                        hover: "surface-hover",
                        role: "button",
                        onPress: () => {
                            env.state.selectedId = item.id;
                            env.state.selectedEntry = item.entry;
                            env.changed.Fire();
                            env.Layout.OpenPanel("main", { sessionId });
                        },
                    },
                    [
                        ui.row({ align: "center", gap: 6, grow: 1, minW: 0 }, [
                            ui.icon("file-document", {
                                size: 13,
                                color: selected ? "icon-strong" : "icon-weak",
                            }),
                            ui.text(item.title, {
                                size: 12,
                                color: selected ? "text-strong" : "text-base",
                                noWrap: true,
                                fadeOut: true,
                                shrink: true,
                                minW: 0,
                            }),
                        ]),
                        ui.badge({
                            text: item.provider === "claude" ? "Claude" : item.provider || "local",
                            variant: item.provider === "claude" ? "accent" : "neutral",
                        }),
                    ]
                );
            });

            return ui.col({ w: "full", px: 4, py: 2, gap: 2 }, [header, ...rows]);
        }
    );
}

function renderPanel(view, env, props) {
    const sessionId = props.sessionId || "";
    const directory = props.directory || "";
    const res = env.listArtifacts(sessionId, directory);
    const items = res.items;
    const currentPrefs = env.prefs.Get() || { scope: "session", treeOpen: true, sidebarOpen: true };
    const scope = currentPrefs.scope || "session";
    const treeOpen = currentPrefs.treeOpen !== false;

    const active = items.find((item) => item.id === env.state.selectedId) || items[0] || null;
    if (active && env.state.selectedId !== active.id) {
        env.state.selectedId = active.id;
        env.state.selectedEntry = active.entry;
    }

    const content = active ? env.readArtifactContent(active.id, directory) : null;
    const files = (content && content.files) || {};
    const fileKeys = Object.keys(files);
    const entryPath =
        env.state.selectedEntry && Object.prototype.hasOwnProperty.call(files, env.state.selectedEntry)
            ? env.state.selectedEntry
            : (active && active.entry) || fileKeys[0] || "index.html";
    const rawText = typeof files[entryPath] === "string" ? files[entryPath] : "";
    const cleanText = isHtml(entryPath) ? env.stripCoworkMeta(rawText) : rawText;

    if (active && content) {
        env.ensureEditorLoaded(active, entryPath, content);
    }

    const activeComments = active ? env.getCommentsFor(active.id) : [];
    const slug = active ? env.slugify(active.title || active.id) : "";
    const versions = (slug && env.state.versionsBySlug.get(slug)) || [];
    const embedId =
        active && env.state.mode === "preview" && isHtml(entryPath) && cleanText
            ? env.ensureHtmlEmbed(active, entryPath, cleanText)
            : "";

    const memoVersion = [
        sessionId,
        directory,
        scope,
        treeOpen,
        env.state.mode,
        env.state.selectedId,
        entryPath,
        env.state.dirtyEdit,
        env.state.selectedQuote,
        env.state.syncing,
        embedId,
        items.length,
        active ? active.time && active.time.updated : 0,
        activeComments.length,
        versions.length,
        env.codeEditor.Version(),
        env.commentEditor.Version(),
        env.changed.Version(),
        env.prefs.Version(),
        env.sessionComments.Version(),
    ].join(":");

    return view.Memo("artifact-main-panel", memoVersion, () => {
        const modeItems = [
            { id: "preview", icon: "eye", label: env.I18n.T("mode.preview") },
            { id: "code", icon: "code", label: env.I18n.T("mode.code") },
            { id: "edit", icon: "edit", label: env.I18n.T("mode.edit") + (env.state.dirtyEdit ? " ●" : "") },
            {
                id: "comments",
                icon: "comment",
                label:
                    env.I18n.T("mode.comments") +
                    (activeComments.length ? ` (${env.I18n.Number(activeComments.length)})` : ""),
            },
            {
                id: "versions",
                icon: "clock",
                label:
                    env.I18n.T("mode.versions") +
                    (versions.length ? ` (${env.I18n.Number(versions.length)})` : ""),
            },
        ];

        const topBar = ui.frame(
            {
                direction: "row",
                w: "full",
                align: "center",
                justify: "between",
                px: 10,
                py: 6,
                gap: 6,
                fill: "surface-1",
                border: "border-weak",
                borderSides: [0, 0, 1, 0],
            },
            [
                ui.row({ align: "center", gap: 6, shrink: true, minW: 0 }, [
                    ui.segmented({
                        key: "art-mode-seg",
                        items: modeItems,
                        value: env.state.mode,
                        showLabels: props.width >= 440,
                        onChange: (ev) => {
                            env.state.mode = ev.value || "preview";
                            env.changed.Fire();
                        },
                    }),
                ]),
                ui.row({ align: "center", gap: 4 }, [
                    ui.button({
                        key: "art-scope-btn",
                        text: scope === "session" ? env.I18n.T("scope.session") : env.I18n.T("scope.all"),
                        size: "small",
                        variant: "ghost-muted",
                        onPress: () => {
                            const next = scope === "session" ? "all" : "session";
                            env.prefs.Set({ ...currentPrefs, scope: next });
                            env.bump();
                        },
                    }),
                    ui.iconButton({
                        key: "art-sync-btn",
                        icon: "refresh",
                        label: env.I18n.T("action.syncClaude"),
                        help: env.I18n.T("action.syncClaude"),
                        onPress: () => env.syncClaudeFolder(),
                    }),
                    ui.iconButton({
                        key: "art-browser-btn",
                        icon: "globe",
                        label: env.I18n.T("action.openBrowser"),
                        help: env.I18n.T("action.openBrowser"),
                        disabled: !active,
                        onPress: () => env.openInSideBrowser(active, entryPath),
                    }),
                    ui.iconButton({
                        key: "art-tree-toggle",
                        icon: "sidebar",
                        label: env.I18n.T("action.tree"),
                        help: env.I18n.T("action.tree"),
                        onPress: () => {
                            env.prefs.Set({ ...currentPrefs, treeOpen: !treeOpen });
                        },
                    }),
                ]),
            ]
        );

        if (!items.length) {
            const emptyTitle = scope === "session" ? env.I18n.T("empty.session") : env.I18n.T("empty.all");
            return ui.col({ w: "full", h: "full", fill: "bg-base" }, [
                topBar,
                ui.col({ w: "full", grow: 1, center: true, pad: 24, gap: 10 }, [
                    ui.icon("code-lines", { size: 28, color: "icon-weaker" }),
                    ui.text(emptyTitle, { size: 14, weight: "semibold", color: "text-base" }),
                    ui.text(env.I18n.T("empty.hint"), { size: 12, color: "text-weak" }),
                    ui.row({ gap: 8, pt: 6 }, [
                        ui.button({
                            key: "art-empty-sync",
                            text: env.I18n.T("action.syncClaude"),
                            size: "small",
                            variant: "primary",
                            onPress: () => env.syncClaudeFolder(),
                        }),
                        scope === "session"
                            ? ui.button({
                                  key: "art-empty-all",
                                  text: "Show All Project Artifacts",
                                  size: "small",
                                  variant: "outline",
                                  onPress: () => {
                                      env.prefs.Set({ ...currentPrefs, scope: "all" });
                                      env.bump();
                                  },
                              })
                            : null,
                    ]),
                ]),
            ]);
        }

        const subHeader = active
            ? ui.frame(
                  {
                      direction: "row",
                      w: "full",
                      align: "center",
                      justify: "between",
                      px: 12,
                      py: 6,
                      fill: "bg-base",
                      border: "border-weak",
                      borderSides: [0, 0, 1, 0],
                  },
                  [
                      ui.row({ align: "center", gap: 6, grow: 1, minW: 0 }, [
                          ui.text(active.title, {
                              size: 13,
                              weight: "semibold",
                              color: "text-strong",
                              noWrap: true,
                              fadeOut: true,
                              shrink: true,
                              minW: 0,
                          }),
                          ui.text(`· ${entryPath}`, {
                              size: 12,
                              color: "text-muted",
                              noWrap: true,
                          }),
                      ]),
                      ui.row({ align: "center", gap: 6 }, [
                          ui.badge({
                              text: active.provider === "claude" ? "Claude Synced" : active.provider || "local",
                              variant: active.provider === "claude" ? "accent" : "subtle",
                          }),
                          env.state.mode === "edit"
                              ? ui.button({
                                    key: "art-save-btn",
                                    text: env.I18n.T("action.save"),
                                    size: "small",
                                    variant: env.state.dirtyEdit ? "primary" : "neutral",
                                    onPress: () => env.saveActiveEdit(),
                                })
                              : null,
                      ]),
                  ]
              )
            : null;

        const mainBody = renderActiveMode(env, active, entryPath, cleanText, embedId, activeComments, versions);

        const treeDrawer = treeOpen ? renderArtifactTree(env, items, active, entryPath, fileKeys) : null;

        return ui.col({ w: "full", h: "full", fill: "bg-base" }, [
            topBar,
            subHeader,
            ui.row({ w: "full", grow: 1, minH: 0 }, [
                ui.col({ grow: 1, h: "full", minW: 0, minH: 0 }, [mainBody]),
                treeDrawer,
            ]),
        ]);
    });
}

function renderActiveMode(env, active, entryPath, cleanText, embedId, activeComments, versions) {
    if (!active) return null;

    if (env.state.mode === "edit") {
        return ui.col({ w: "full", h: "full", pad: 8, gap: 6 }, [
            ui.field({
                key: "art-code-editor",
                editor: env.codeEditor,
                w: "full",
                grow: 1,
                multiline: true,
                mono: true,
                lineNumbers: true,
                keys: ["Mod+S"],
            }),
        ]);
    }

    if (env.state.mode === "code") {
        return ui.col({ w: "full", h: "full", scrollY: true, pad: 10 }, [
            ui.code({
                key: `art-code-view-${active.id}-${entryPath}`,
                w: "full",
                content: cleanText || "",
                language: inferLanguage(entryPath),
                lineNumbers: true,
                wrap: false,
            }),
        ]);
    }

    if (env.state.mode === "comments") {
        return renderCommentsMode(env, active, entryPath, activeComments);
    }

    if (env.state.mode === "versions") {
        return renderVersionsMode(env, active, versions);
    }

    // Default: Preview mode
    if (isMarkdown(entryPath)) {
        return ui.col({ w: "full", h: "full", scrollY: true, pad: 14 }, [
            ui.markdown({
                key: `art-md-${active.id}-${entryPath}`,
                w: "full",
                source: cleanText || "",
                selectable: true,
            }),
        ]);
    }

    if (isHtml(entryPath) && embedId) {
        return ui.col({ w: "full", h: "full" }, [
            ui.embed({
                key: `art-embed-${embedId}`,
                embed: embedId,
                w: "full",
                h: "full",
            }),
        ]);
    }

    return ui.col({ w: "full", h: "full", scrollY: true, pad: 10 }, [
        ui.code({
            key: `art-preview-fallback-${active.id}-${entryPath}`,
            w: "full",
            content: cleanText || "",
            language: inferLanguage(entryPath),
            lineNumbers: true,
            wrap: true,
        }),
    ]);
}

function renderCommentsMode(env, active, entryPath, activeComments) {
    const quoteBanner = env.state.selectedQuote
        ? ui.frame(
              {
                  direction: "row",
                  w: "full",
                  align: "center",
                  justify: "between",
                  px: 10,
                  py: 6,
                  radius: 6,
                  fill: "surface-2",
                  border: "border-weak",
              },
              [
                  ui.text(`Quote: "${env.state.selectedQuote.slice(0, 120)}"`, {
                      size: 12,
                      color: "text-weak",
                      noWrap: true,
                      fadeOut: true,
                      shrink: true,
                      minW: 0,
                  }),
                  ui.iconButton({
                      key: "art-clear-quote",
                      icon: "close-small",
                      label: "Clear quote",
                      onPress: () => {
                          env.state.selectedQuote = "";
                          env.changed.Fire();
                      },
                  }),
              ]
          )
        : null;

    const composerRow = ui.col({ w: "full", gap: 6, pb: 8 }, [
        quoteBanner,
        ui.field({
            key: "art-comment-field",
            editor: env.commentEditor,
            w: "full",
            placeholder: env.I18n.T("comments.placeholder"),
            multiline: true,
        }),
        ui.row({ w: "full", justify: "between", align: "center" }, [
            ui.button({
                key: "art-add-comment-btn",
                text: env.I18n.T("action.addComment"),
                size: "small",
                variant: "neutral",
                onPress: () => env.addCommentFromEditor(),
            }),
            ui.row({ gap: 6 }, [
                activeComments.length > 0
                    ? ui.button({
                          key: "art-clear-comments-btn",
                          text: env.I18n.T("action.clearComments"),
                          size: "small",
                          variant: "ghost-muted",
                          onPress: () => env.clearComments(active.id),
                      })
                    : null,
                ui.button({
                    key: "art-send-comments-btn",
                    text: `${env.I18n.T("action.sendComments")} (${env.I18n.Number(activeComments.length)})`,
                    size: "small",
                    variant: "primary",
                    disabled: activeComments.length === 0,
                    onPress: () => env.sendCommentsToSession(active),
                }),
            ]),
        ]),
    ]);

    const commentCards = activeComments.length
        ? activeComments.map((item) =>
              ui.frame(
                  {
                      key: `art-cmt-${item.id}`,
                      direction: "col",
                      w: "full",
                      pad: 10,
                      gap: 4,
                      radius: 6,
                      fill: "surface-1",
                      border: "border-weak",
                  },
                  [
                      ui.row({ w: "full", align: "center", justify: "between" }, [
                          ui.badge({ text: item.entryPath || entryPath, variant: "subtle", mono: true }),
                          ui.iconButton({
                              key: `art-cmt-del-${item.id}`,
                              icon: "trash",
                              label: "Delete comment",
                              onPress: () => env.removeComment(active.id, item.id),
                          }),
                      ]),
                      item.quote
                          ? ui.text(`> ${item.quote}`, {
                                size: 12,
                                color: "markdown-quote",
                            })
                          : null,
                      ui.text(item.text, { size: 13, color: "text-base" }),
                  ]
              )
          )
        : [
              ui.col({ w: "full", pad: 16, center: true }, [
                  ui.text(env.I18n.T("comments.empty"), { size: 12, color: "text-weak" }),
              ]),
          ];

    return ui.col({ w: "full", h: "full", pad: 12, gap: 8, scrollY: true }, [composerRow, ...commentCards]);
}

function renderVersionsMode(env, active, versions) {
    if (!versions.length) {
        return ui.col({ w: "full", h: "full", center: true, pad: 24, gap: 8 }, [
            ui.icon("clock", { size: 22, color: "icon-weaker" }),
            ui.text(env.I18n.T("versions.empty"), { size: 12, color: "text-weak" }),
        ]);
    }

    const rows = versions.map((stamp, idx) =>
        ui.frame(
            {
                key: `art-ver-${stamp}`,
                direction: "row",
                w: "full",
                align: "center",
                justify: "between",
                px: 12,
                py: 8,
                radius: 6,
                fill: "surface-1",
                border: "border-weak",
            },
            [
                ui.col({ gap: 2 }, [
                    ui.text(`Version #${versions.length - idx}`, {
                        size: 13,
                        weight: "semibold",
                        color: "text-strong",
                    }),
                    ui.text(env.I18n.Date(stamp, "dateTime"), {
                        size: 11,
                        color: "text-muted",
                    }),
                ]),
                ui.button({
                    key: `art-ver-restore-${stamp}`,
                    text: env.I18n.T("action.restore"),
                    size: "small",
                    variant: "outline",
                    onPress: () => env.restoreVersion(active, stamp),
                }),
            ]
        )
    );

    return ui.col({ w: "full", h: "full", pad: 12, gap: 8, scrollY: true }, rows);
}

function renderArtifactTree(env, items, active, activeEntry, fileKeys) {
    const rows = [];
    for (const item of items) {
        const isSelected = Boolean(active && active.id === item.id);
        rows.push(
            ui.row(
                {
                    key: `art-tree-item-${item.id}`,
                    w: "full",
                    align: "center",
                    justify: "between",
                    px: 8,
                    py: 5,
                    gap: 6,
                    radius: 4,
                    selected: isSelected,
                    hover: "surface-hover",
                    role: "button",
                    onPress: () => {
                        env.state.selectedId = item.id;
                        env.state.selectedEntry = item.entry;
                        env.changed.Fire();
                    },
                },
                [
                    ui.text(item.title, {
                        size: 12,
                        weight: isSelected ? "semibold" : "regular",
                        color: isSelected ? "text-strong" : "text-base",
                        noWrap: true,
                        fadeOut: true,
                        shrink: true,
                        minW: 0,
                    }),
                ]
            )
        );

        if (isSelected && fileKeys.length > 1) {
            for (const fPath of fileKeys) {
                const entrySelected = fPath === activeEntry;
                rows.push(
                    ui.row(
                        {
                            key: `art-tree-entry-${item.id}-${fPath}`,
                            w: "full",
                            align: "center",
                            pl: 20,
                            pr: 8,
                            py: 3,
                            radius: 4,
                            hover: "surface-hover",
                            role: "button",
                            onPress: () => {
                                env.state.selectedEntry = fPath;
                                env.changed.Fire();
                            },
                        },
                        [
                            ui.text(fPath, {
                                size: 11,
                                color: entrySelected ? "accent" : "text-muted",
                                noWrap: true,
                                fadeOut: true,
                                shrink: true,
                                minW: 0,
                            }),
                        ]
                    )
                );
            }
        }
    }

    return ui.frame(
        {
            direction: "col",
            w: 176,
            h: "full",
            pad: 6,
            gap: 2,
            fill: "surface-1",
            border: "border-weak",
            borderSides: [0, 0, 0, 1],
            scrollY: true,
        },
        rows
    );
}

module.exports = {
    renderPanel,
    renderSidebarSection,
};
