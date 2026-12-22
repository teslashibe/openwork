const plugin = require("@opencode/plugin");
const panel = require("./panel.js");

const COWORK_META_ID = "cowork-artifact-meta";
const META_TAG_RE = /<script\b[^>]*\bid=["']cowork-artifact-meta["'][^>]*>([\s\S]*?)<\/script>\s*/gi;
const RESERVED_ROOT_FILES = new Set(["index.html", "comments.json", "thumbnail.png", "debug.jsonl", "versions"]);

function escapeHtml(value) {
    return String(value || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}

function sanitizeRelPath(rawPath) {
    const str = String(rawPath || "");
    if (!str || str.includes("\0")) return null;
    const normalized = str.replace(/\\/g, "/").replace(/^(?:\.\/)+/, "").replace(/^\/+/, "");
    if (!normalized) return null;
    const segments = normalized.split("/");
    if (segments.some((seg) => !seg || seg === "." || seg === ".." || seg.startsWith("."))) {
        return null;
    }
    if (RESERVED_ROOT_FILES.has(segments[0])) {
        return null;
    }
    return segments.join("/");
}

function slugify(text) {
    const cleaned = String(text || "")
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, "-")
        .replace(/-+/g, "-")
        .replace(/^[-_]+|[-_]+$/g, "")
        .slice(0, 64)
        .replace(/[-_]+$/g, "");
    return cleaned || "artifact";
}

function stripCoworkMeta(html) {
    return String(html || "").replace(META_TAG_RE, "");
}

function injectCoworkMeta(html, meta) {
    const stripped = stripCoworkMeta(html);
    const payload = JSON.stringify(
        {
            name: meta.name || "Artifact",
            schemaVersion: 1,
            ...(meta.description ? { description: meta.description } : {}),
        },
        null,
        2
    ).replace(/<\//g, "<\\/");
    const block = `<script type="application/json" id="${COWORK_META_ID}">\n${payload}\n</script>\n`;
    const match = /^\s*<!DOCTYPE[^>]*>\s*/i.exec(stripped);
    if (match) {
        return match[0] + block + stripped.slice(match[0].length);
    }
    return block + stripped;
}

function injectBridgeScript(html, artifactId) {
    const bridge = `<script data-opencode-claude-bridge="1">
(function(){
  var aid = ${JSON.stringify(artifactId)};
  function post(msg) {
    try {
      if (window.opencode && typeof window.opencode.postMessage === "function") {
        window.opencode.postMessage(Object.assign({ source: "opencode-artifact-bridge", artifactId: aid }, msg));
      }
    } catch (_) {}
  }
  window.cowork = window.cowork || {
    askClaude: function(prompt, context) { post({ type: "askClaude", prompt: String(prompt || ""), context: context || null }); return Promise.resolve({ ok: true }); },
    callMcpTool: function(toolName, args) { post({ type: "callMcpTool", toolName: String(toolName || ""), args: args || {} }); return Promise.resolve({ ok: true, content: [] }); },
    runScheduledTask: function(taskId) { post({ type: "runScheduledTask", taskId: String(taskId || "") }); return Promise.resolve({ ok: true }); },
    sendComment: function(text, quote) { post({ type: "sendComment", text: String(text || ""), quote: quote ? String(quote) : undefined }); return Promise.resolve("sent"); }
  };
  document.addEventListener("mouseup", function() {
    try {
      var sel = window.getSelection ? String(window.getSelection()).trim() : "";
      if (sel) post({ type: "selectionChanged", quote: sel.slice(0, 2000) });
    } catch (_) {}
  });
})();
</script>`;
    const clean = stripCoworkMeta(html);
    const lower = clean.toLowerCase();
    const closeIdx = lower.lastIndexOf("</body>");
    if (closeIdx >= 0) {
        return clean.slice(0, closeIdx) + bridge + clean.slice(closeIdx);
    }
    return clean + bridge;
}

module.exports = plugin.defineWindow((ctx) => {
    const I18n = ctx.GetService("I18n");
    const Layout = ctx.GetService("Layout");
    const Server = ctx.GetService("Server");
    const Servers = ctx.GetService("Servers");
    const Sessions = ctx.GetService("Sessions");
    const Workspace = ctx.GetService("Workspace");
    const Composer = ctx.GetService("Composer");
    const Toast = ctx.GetService("Toast");
    const Store = ctx.GetService("Store");
    const System = ctx.GetService("System");
    const Contracts = ctx.GetService("Contracts");
    const Embeds = ctx.GetService("Embeds");

    const changed = ctx.CreateSignal();
    const prefs = Store.Value("preferences", { scope: "session", treeOpen: true, sidebarOpen: true });
    const sessionComments = Store.SessionValue("comments", {});

    const codeEditor = ctx.CreateEditor();
    const commentEditor = ctx.CreateEditor();

    const state = {
        server: "",
        sessionId: "",
        directory: "",
        revision: 0,
        selectedId: "",
        selectedEntry: "",
        mode: "preview",
        dirtyEdit: false,
        loadedEditorKey: "",
        selectedQuote: "",
        embedId: "",
        embedKey: "",
        embedPending: false,
        versionsBySlug: new Map(),
        syncing: false,
    };

    codeEditor.Changed.Connect(() => {
        if (!state.dirtyEdit) {
            state.dirtyEdit = true;
            changed.Fire();
        }
    });

    codeEditor.KeyPressed.Connect((key) => {
        if (key === "Mod+S") {
            saveActiveEdit();
        }
    });

    commentEditor.Submitted.Connect((text) => {
        addCommentFromEditor(text);
    });

    function bump() {
        state.revision += 1;
        Server.Invalidate("/api/experimental/artifacts");
        changed.Fire();
    }

    Server.OnEvent("artifact.").Connect(() => bump());
    Server.OnEvent("session.tool.success").Connect((ev) => {
        const name = ev && ev.data && ev.data.name;
        if (typeof name === "string" && name.includes("artifact")) {
            bump();
        }
    });
    Server.Connected.Connect((up) => {
        if (up) bump();
    });

    if (Embeds && Embeds.Available()) {
        Embeds.Message.Connect((embedId, payload) => {
            if (embedId !== state.embedId || !payload || typeof payload !== "object") return;
            if (payload.type === "selectionChanged" && typeof payload.quote === "string") {
                state.selectedQuote = payload.quote;
                changed.Fire();
                return;
            }
            if (payload.type === "sendComment" && typeof payload.text === "string") {
                addComment(state.selectedId, state.selectedEntry || "index.html", payload.text, payload.quote);
                Toast.Success(I18n.T("title"), "Added comment from artifact preview");
                return;
            }
            if (payload.type === "askClaude" && typeof payload.prompt === "string" && payload.prompt.trim()) {
                sendPromptToSession(payload.prompt.trim());
            }
        });
    }

    function selectContext(sessionId, directory) {
        const srv = Servers.Current() || "local";
        const nextSession = sessionId || "";
        const nextDir = directory || "";
        if (state.server === srv && state.sessionId === nextSession && state.directory === nextDir) {
            return;
        }
        state.server = srv;
        state.sessionId = nextSession;
        if (nextDir) state.directory = nextDir;
    }

    function listArtifacts(sessionId, directory) {
        selectContext(sessionId, directory);
        const currentPrefs = prefs.Get() || { scope: "session", treeOpen: true, sidebarOpen: true };
        const scope = currentPrefs.scope || "session";
        const query = [];
        if (scope === "session" && sessionId) {
            query.push(`sessionID=${Server.EncodeUri(sessionId)}`);
        }
        if (directory) {
            query.push(`location[directory]=${Server.EncodeUri(directory)}`);
        }
        const path = `/api/experimental/artifacts${query.length ? `?${query.join("&")}` : ""}`;
        const res = Server.Resource(path, state.revision);
        const list = res.json && Array.isArray(res.json.data) ? res.json.data : Array.isArray(res.json) ? res.json : [];
        return { status: res.status, items: list };
    }

    function readArtifactContent(artifactId, directory) {
        if (!artifactId) return null;
        const query = directory ? `?location[directory]=${Server.EncodeUri(directory)}` : "";
        const path = `/api/experimental/artifacts/${Server.EncodeUri(artifactId)}${query}`;
        const res = Server.Resource(path, `${state.revision}:${artifactId}`);
        if (!res.json) return null;
        return res.json.data || res.json;
    }

    function ensureEditorLoaded(artifact, entryPath, content) {
        if (!artifact || !entryPath || !content || !content.files) return;
        const key = `${artifact.id}:${entryPath}:${artifact.time ? artifact.time.updated : 0}`;
        if (state.loadedEditorKey === key) return;
        const text = content.files[entryPath];
        if (typeof text === "string") {
            state.loadedEditorKey = key;
            state.dirtyEdit = false;
            codeEditor.SetText(text);
        }
    }

    function ensureHtmlEmbed(artifact, entryPath, htmlContent) {
        if (!Embeds || !Embeds.Available() || !artifact) return "";
        const key = `${artifact.id}:${entryPath}:${artifact.time ? artifact.time.updated : 0}:${ htmlContent.length }`;
        if (state.embedKey === key && state.embedId) {
            return state.embedId;
        }
        if (state.embedPending) return state.embedId;
        state.embedPending = true;
        state.embedKey = key;
        const decorated = injectBridgeScript(htmlContent, artifact.id);
        task.spawn(async () => {
            try {
                if (state.embedId) {
                    Embeds.Close(state.embedId);
                    state.embedId = "";
                }
                const id = await Embeds.CreateAsync({
                    html: decorated,
                    title: artifact.title || entryPath,
                });
                state.embedId = id || "";
            } finally {
                state.embedPending = false;
                changed.Fire();
            }
        });
        return state.embedId;
    }

    async function mirrorToWorkspaceClaudeDir(title, entryPath, files, artifactId) {
        if (!state.directory) return;
        const slug = slugify(title || artifactId);
        const baseDir = `.claude/artifacts/${slug}`;
        const existingIndex = await Workspace.ReadFileAsync(`${baseDir}/index.html`);
        if (existingIndex && existingIndex.text) {
            const stamp = Date.now();
            await Workspace.WriteFileAsync(`${baseDir}/versions/${stamp}.html`, existingIndex.text, { createDirs: true });
            const list = state.versionsBySlug.get(slug) || [];
            if (!list.includes(stamp)) {
                list.push(stamp);
                state.versionsBySlug.set(slug, list);
            }
        }
        const primary = files[entryPath] || files["index.html"] || "";
        const isHtml = entryPath.endsWith(".html") || entryPath.endsWith(".htm");
        const htmlBody = isHtml
            ? primary
            : `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head><body><pre>${escapeHtml(primary)}</pre></body></html>`;
        const wrapped = injectCoworkMeta(htmlBody, { name: title });
        await Workspace.WriteFileAsync(`${baseDir}/index.html`, wrapped, { createDirs: true });
        for (const [rel, text] of Object.entries(files)) {
            const safeRel = sanitizeRelPath(rel);
            if (!safeRel) continue;
            await Workspace.WriteFileAsync(`${baseDir}/${safeRel}`, text, { createDirs: true });
        }
    }

    function saveActiveEdit() {
        const list = listArtifacts(state.sessionId, state.directory).items;
        const active = list.find((item) => item.id === state.selectedId) || list[0];
        if (!active) return;
        const content = readArtifactContent(active.id, state.directory);
        const entryPath = state.selectedEntry || active.entry || "index.html";
        const currentFiles = (content && content.files) || {};
        const updatedText = codeEditor.Text();
        const nextFiles = { ...currentFiles, [entryPath]: updatedText };

        task.spawn(async () => {
            const res = await Server.RequestAsync(
                "PATCH",
                `/api/experimental/artifacts/${Server.EncodeUri(active.id)}`,
                {
                    title: active.title,
                    files: nextFiles,
                    entry: active.entry,
                    ...(state.sessionId ? { sessionID: state.sessionId } : {}),
                },
                state.directory ? { directory: state.directory } : undefined
            );
            if (!res.ok) {
                Toast.Error(I18n.T("title"), res.error || "Failed to save artifact");
                return;
            }
            await mirrorToWorkspaceClaudeDir(active.title, entryPath, nextFiles, active.id);
            state.dirtyEdit = false;
            bump();
            Toast.Success(I18n.T("title"), I18n.T("status.saved"));
        });
    }

    function syncClaudeFolder() {
        if (state.syncing) return;
        state.syncing = true;
        changed.Fire();
        task.spawn(async () => {
            try {
                const entries = await Workspace.ListDirAsync(".claude/artifacts");
                const existing = listArtifacts(state.sessionId, state.directory).items;
                for (const dir of entries || []) {
                    if (!dir.isDir) continue;
                    const slug = dir.name;
                    const indexRes = await Workspace.ReadFileAsync(`.claude/artifacts/${slug}/index.html`);
                    if (!indexRes || !indexRes.text) continue;
                    const clean = stripCoworkMeta(indexRes.text);
                    const match = existing.find((item) => slugify(item.title) === slug);
                    if (!match) {
                        await Server.RequestAsync(
                            "POST",
                            "/api/experimental/artifacts",
                            {
                                title: slug.replace(/[-_]+/g, " "),
                                files: { "index.html": clean },
                                entry: "index.html",
                                ...(state.sessionId ? { sessionID: state.sessionId } : {}),
                            },
                            state.directory ? { directory: state.directory } : undefined
                        );
                    }
                    const verEntries = await Workspace.ListDirAsync(`.claude/artifacts/${slug}/versions`);
                    const stamps = (verEntries || [])
                        .map((v) => Number(String(v.name).replace(/\.html$/, "")))
                        .filter((n) => Number.isFinite(n))
                        .sort((a, b) => b - a);
                    state.versionsBySlug.set(slug, stamps);
                }
                for (const item of existing) {
                    const content = readArtifactContent(item.id, state.directory);
                    if (content && content.files) {
                        await mirrorToWorkspaceClaudeDir(item.title, item.entry, content.files, item.id);
                    }
                }
                bump();
                Toast.Success(I18n.T("title"), I18n.T("status.synced"));
            } finally {
                state.syncing = false;
                changed.Fire();
            }
        });
    }

    function restoreVersion(artifact, stamp) {
        if (!artifact) return;
        const slug = slugify(artifact.title || artifact.id);
        task.spawn(async () => {
            const verFile = await Workspace.ReadFileAsync(`.claude/artifacts/${slug}/versions/${stamp}.html`);
            if (!verFile || !verFile.text) {
                Toast.Error(I18n.T("title"), "Version snapshot not found on disk");
                return;
            }
            const clean = stripCoworkMeta(verFile.text);
            const content = readArtifactContent(artifact.id, state.directory);
            const entryPath = artifact.entry || "index.html";
            const nextFiles = { ...((content && content.files) || {}), [entryPath]: clean };
            const res = await Server.RequestAsync(
                "PATCH",
                `/api/experimental/artifacts/${Server.EncodeUri(artifact.id)}`,
                {
                    title: artifact.title,
                    files: nextFiles,
                    entry: entryPath,
                },
                state.directory ? { directory: state.directory } : undefined
            );
            if (res.ok) {
                await mirrorToWorkspaceClaudeDir(artifact.title, entryPath, nextFiles, artifact.id);
                state.loadedEditorKey = "";
                bump();
                Toast.Success(I18n.T("title"), `Restored version ${stamp}`);
            }
        });
    }

    function getCommentsFor(artifactId) {
        if (!state.sessionId || !artifactId) return [];
        const all = sessionComments.Get(state.sessionId) || {};
        return Array.isArray(all[artifactId]) ? all[artifactId] : [];
    }

    function addComment(artifactId, entryPath, text, quote) {
        const trimmed = String(text || "").trim();
        if (!state.sessionId || !artifactId || !trimmed) return;
        const all = { ...(sessionComments.Get(state.sessionId) || {}) };
        const current = Array.isArray(all[artifactId]) ? [...all[artifactId]] : [];
        current.push({
            id: `c_${Date.now()}_${current.length + 1}`,
            artifactId,
            entryPath: entryPath || "index.html",
            quote: quote ? String(quote).trim() : undefined,
            text: trimmed,
        });
        all[artifactId] = current;
        sessionComments.Set(state.sessionId, all);
        state.selectedQuote = "";
        changed.Fire();
    }

    function addCommentFromEditor(rawText) {
        const list = listArtifacts(state.sessionId, state.directory).items;
        const active = list.find((item) => item.id === state.selectedId) || list[0];
        if (!active) return;
        const text = (typeof rawText === "string" ? rawText : commentEditor.Text()).trim();
        if (!text) return;
        addComment(active.id, state.selectedEntry || active.entry, text, state.selectedQuote);
        commentEditor.SetText("");
    }

    function removeComment(artifactId, commentId) {
        if (!state.sessionId || !artifactId) return;
        const all = { ...(sessionComments.Get(state.sessionId) || {}) };
        const current = Array.isArray(all[artifactId]) ? all[artifactId] : [];
        all[artifactId] = current.filter((c) => c.id !== commentId);
        sessionComments.Set(state.sessionId, all);
        changed.Fire();
    }

    function clearComments(artifactId) {
        if (!state.sessionId || !artifactId) return;
        const all = { ...(sessionComments.Get(state.sessionId) || {}) };
        delete all[artifactId];
        sessionComments.Set(state.sessionId, all);
        changed.Fire();
    }

    function sendPromptToSession(promptText) {
        if (!state.sessionId) return;
        task.spawn(async () => {
            const res = await Server.RequestAsync(
                "POST",
                `/api/session/${Server.EncodeUri(state.sessionId)}/prompt`,
                { text: promptText },
                state.directory ? { directory: state.directory } : undefined
            );
            if (res.ok) {
                Toast.Success(I18n.T("title"), I18n.T("status.sentComments"));
            } else {
                Composer.InsertText(promptText);
                Composer.Focus();
            }
        });
    }

    function sendCommentsToSession(artifact) {
        if (!artifact) return;
        const list = getCommentsFor(artifact.id);
        if (!list.length) return;
        const lines = [
            `Review feedback for artifact "${artifact.title}" (${artifact.id} · ${artifact.entry}):`,
            "",
        ];
        list.forEach((c, idx) => {
            const header = c.quote ? `${idx + 1}. On \`${c.quote.slice(0, 120)}\` (${c.entryPath}):` : `${idx + 1}. (${c.entryPath}):`;
            lines.push(header);
            lines.push(`   ${c.text}`);
        });
        lines.push("", "Please update the artifact in place with artifact_update to address these comments.");
        const formatted = lines.join("\n");
        Composer.AttachNote({
            title: `Artifact Review · ${artifact.title}`,
            text: formatted,
        });
        sendPromptToSession(formatted);
        clearComments(artifact.id);
    }

    function openInSideBrowser(artifact, entryPath) {
        if (!artifact) return;
        const entry = entryPath || artifact.entry || "index.html";
        const artifactUri = `artifact://${artifact.id}/${entry}`;
        const browserLive = Contracts.Use("browser").Get();
        if (browserLive && typeof browserLive.open === "function" && state.sessionId) {
            browserLive.open(state.sessionId, artifactUri);
            return;
        }
        const endpoint = Servers.Endpoint();
        if (endpoint && endpoint.url && artifact.url) {
            const fullUrl = artifact.url.startsWith("http") ? artifact.url : `${endpoint.url.replace(/\/+$/, "")}${artifact.url}`;
            System.OpenExternal(fullUrl);
        }
    }

    const env = {
        I18n,
        Layout,
        Server,
        Sessions,
        Workspace,
        Composer,
        Toast,
        Store,
        System,
        Embeds,
        prefs,
        sessionComments,
        changed,
        state,
        codeEditor,
        commentEditor,
        bump,
        slugify,
        stripCoworkMeta,
        listArtifacts,
        readArtifactContent,
        ensureEditorLoaded,
        ensureHtmlEmbed,
        saveActiveEdit,
        syncClaudeFolder,
        restoreVersion,
        getCommentsFor,
        addCommentFromEditor,
        removeComment,
        clearComments,
        sendCommentsToSession,
        openInSideBrowser,
    };

    ctx.AddPanel({
        id: "main",
        title: I18n.T("title"),
        description: I18n.T("open"),
        icon: "code-lines",
        order: 28,
        width: 520,
        mobile: { title: I18n.T("title"), order: 28, kind: "menu", icon: "code-lines" },
        render: (view, props) => panel.renderPanel(view, env, props),
    });

    ctx.AddSlot({
        id: "sidebar",
        at: "sidebar.section",
        order: 25,
        render: (view, props) => panel.renderSidebarSection(view, env, props),
    });

    ctx.AddComposerPill({
        id: "artifacts",
        order: 25,
        show: (props) => {
            if (!props.sessionId) return null;
            const res = listArtifacts(props.sessionId, props.directory);
            const count = res.items.length;
            if (!count) return null;
            const rows = res.items.slice(0, 12).map((item) => ({
                id: item.id,
                label: item.title,
                icon: item.provider === "claude" ? "sparkles" : "file-document",
                detail: item.entry,
                run: () => {
                    state.selectedId = item.id;
                    state.selectedEntry = item.entry;
                    changed.Fire();
                    Layout.OpenPanel("main", { sessionId: props.sessionId });
                },
            }));
            return {
                label: `${I18n.T("title")} · ${I18n.Number(count)}`,
                icon: "code-lines",
                tone: "accent",
                rows,
            };
        },
        run: (props) => Layout.OpenPanel("main", { sessionId: props.sessionId }),
    });

    ctx.AddCommand({
        id: "open",
        title: I18n.T("open"),
        group: I18n.T("title"),
        section: "session",
        bind: "mod+shift+a",
        slash: { name: "artifact", arguments: true },
        requiresSession: true,
        keywords: "artifacts claude preview canvas sidebar review comments",
        run: (input) => {
            const routed = Sessions.Routed();
            if (!routed) return;
            const query = String(input || "").trim().toLowerCase();
            if (query) {
                const res = listArtifacts(routed.id, routed.directory);
                const match = res.items.find(
                    (a) => a.title.toLowerCase().includes(query) || a.entry.toLowerCase().includes(query)
                );
                if (match) {
                    state.selectedId = match.id;
                    state.selectedEntry = match.entry;
                    changed.Fire();
                    Layout.OpenPanel("main", { sessionId: routed.id });
                    return;
                }
            }
            Layout.TogglePanel("main", { sessionId: routed.id });
        },
    });

    ctx.AddCommand({
        id: "sync",
        title: I18n.T("sync"),
        group: I18n.T("title"),
        section: "session",
        slash: { name: "artifact-sync" },
        requiresSession: true,
        keywords: "claude cowork sync artifacts import export",
        run: () => syncClaudeFolder(),
    });
});
