// One review at a time. Nothing in this page is stored in onboarding or copied
// by the archive action. The server sees only the text approved at Save.
const ui = require("@opencode/ui");
const parts = require("./parts");
const names = { cc: "Claude Code", cx: "Codex", oc: "OpenCode" };

function create(ctx, changed) {
    const Process = ctx.GetService("Process");
    const Workspace = ctx.GetService("Workspace");
    const Composer = ctx.GetService("Composer");
    const Server = ctx.GetService("Server");
    const editor = ctx.CreateEditor("");
    let state = { phase: "idle" };

    function show(next) {
        state = next;
        changed.Fire();
    }

    function reset() {
        state = { phase: "idle" };
        editor.SetText("");
    }
    ctx.Disposing.Connect(reset);

    function run(request, done) {
        if (state.phase === "busy") return;
        const prior = state;
        const pending = { phase: "busy" };
        show(pending);
        task.spawn(async () => {
            let result;
            try {
                const out = await Process.RunAsync({
                    program: "openwork-memory", args: [], stdin: JSON.stringify(request), timeout: 20,
                });
                if (out && out.ok) result = JSON.parse(out.stdout);
            } catch (_err) {
                // Child process output may include private paths and text.
            }
            if (state !== pending) return;
            if (result && result.ok) return done(result);
            const error = result && result.error || "Couldn’t open Memories. Check Python 3 and file permissions";
            show(prior.phase === "idle" ? { phase: "failed", error } : { ...prior, error });
        });
    }

    function load(sources) {
        run({ action: "list" }, (data) => {
            editor.SetText("");
            const library = { phase: "library", data, page: 0 };
            if (!sources) return show(library);
            state = library;
            browse(library, sources, 0);
        });
    }

    function browse(library, sources, page) {
        run({ action: "browse", sources, page }, (result) => {
            show({ phase: "browse", library, sources, page, items: result.items, more: result.more });
        });
    }

    function edit(back, note, source) {
        editor.SetText(note ? note.text : source ? source.text : "");
        const folder = note ? note.folder : Server.IsLocal() ? Composer.Directory() : "";
        show({
            phase: "edit", back, note, source, folder: folder || "", personal: folder === null,
            enabled: note ? note.enabled : false, share: note ? note.share : false,
        });
    }

    function commit(library, request, message) {
        run({ ...request, version: library.data.version }, (data) => {
            editor.SetText("");
            show({ phase: "library", data, page: 0, message });
        });
    }

    function render(view, setup) {
        const s = state;
        const button = (key, text, fn, variant = "outline", disabled = false) =>
            ui.button({ key: "memory-" + key, text, variant, disabled, onPress: view.Handler(fn) });
        const caption = (text) => ui.text(text, { size: 13, color: "text-weak", wrap: true });
        const row = (children) => ui.row({ w: "full", gap: 10, wrap: true, align: "center" }, children);
        const check = (key, text, checked, fn) => ui.checkbox({
            key: "memory-" + key, text, checked, onChange: view.Handler((ev) => fn(ev.checked === true)),
        });
        const pager = (page, more, go) => page || more ? row([
            button("previous", "Previous", () => go(page - 1), "ghost", !page),
            caption(`Page ${page + 1}`),
            button("next", "Next", () => go(page + 1), "ghost", !more),
        ]) : null;
        const reload = () => {
            reset();
            load(setup);
        };
        const error = s.error ? row([caption(s.error), button("reload", "Reload", reload)]) : null;
        if (s.phase === "idle" || s.phase === "busy") return [caption("Opening memories…")];
        if (s.phase === "failed") return [error];
        if (s.phase === "sources") {
            return [
                parts.section("Choose memory sources", Object.keys(names).map((id) =>
                    check(id, names[id], s.sources.includes(id), (on) => show({ ...s,
                        sources: on ? [...s.sources, id] : s.sources.filter((k) => k !== id),
                    })))),
                error,
                row([
                    button("cancel", "Cancel", () => show(s.library), "ghost"),
                    button("browse", "Review files", () => browse(s.library, s.sources, 0), "primary", !s.sources.length),
                ]),
            ];
        }
        if (s.phase === "browse") {
            return [
                row([button("library", "Saved memories", () => show(s.library)),
                    caption("Open a file to choose the text and where to use it")]),
                error,
                s.items.length ? parts.listCard("memory-files", s.items.map((item, i) => parts.listRow({
                    key: "memory-file-" + i,
                    title: names[item.source],
                    description: item.name,
                    right: button("review-" + i, "Review", () => {
                        run({ action: "preview", sources: s.sources, key: item.key }, (source) => edit(s, null, source));
                    }),
                }))) : caption("No Markdown memories found in these sources"),
                pager(s.page, s.more, (page) => browse(s.library, s.sources, page)),
            ];
        }
        if (s.phase === "forget") {
            return [
                parts.section("Remove this memory?", [caption(s.note.text)]),
                caption("The source file and earlier chats will stay as they are"),
                error,
                row([button("cancel", "Cancel", () => show(s.back), "ghost"),
                    button("confirm", "Remove", () => commit(s.back.back, { action: "forget", id: s.note.id }, "Memory removed"), "danger")]),
            ];
        }
        if (s.phase === "edit") {
            const library = s.source ? s.back.library : s.back;
            const length = editor.Text().trim().length;
            function save() {
                const req = {
                    action: "save", text: editor.Text(), folder: s.personal ? null : s.folder,
                    enabled: s.enabled, share: s.share,
                };
                if (s.note) req.id = s.note.id;
                if (s.source) req.source = { sources: s.back.sources, key: s.source.key, digest: s.source.digest };
                commit(library, req, s.enabled && !library.data.paused
                    ? "Saved for recall. Restart the local server if this is your first memory"
                    : "Saved with recall paused");
            }
            return [
                parts.section(s.source ? names[s.source.source] + " · " + s.source.name : "Memory", [
                    ui.field({ key: "memory-text", editor, label: "Memory text", placeholder: "What should OpenWork remember?",
                        multiline: true, h: 112, w: "full" }),
                    caption(`${length} / 1,200 characters · Keep only the text you need and remove secrets`),
                ]),
                row([
                    check("personal", "Personal · all folders", s.personal, (personal) => show({ ...s, personal, share: false })),
                    !s.personal ? button("folder", s.folder ? "Change folder" : "Choose folder", async () => {
                        const folder = await Workspace.PickDirectoryAsync();
                        if (state === s && folder) show({ ...s, folder, share: false });
                    }) : null,
                ]),
                s.personal ? caption("Available in every project on this computer") : caption(s.folder || "Choose the exact folder for this project"),
                check("enabled", "Use in model requests", s.enabled, (enabled) => show({ ...s, enabled })),
                caption("The local OpenCode server sends enabled text to the chosen model, including for connected clients"),
                check("share", "Also share with connected MCP tools", s.share, (share) => show({ ...s, share })),
                error,
                row([
                    button("cancel", "Cancel", () => { editor.SetText(""); show(s.back); }, "ghost"),
                    s.note ? button("forget", "Remove", () => show({ phase: "forget", note: s.note, back: s })) : null,
                    button("save", s.note ? "Save changes" : "Add memory", save, "primary",
                        !length || length > 1200 || (!s.personal && !s.folder)),
                ]),
            ];
        }
        const data = s.data;
        const notes = data.notes.slice(s.page * 8, s.page * 8 + 8);
        return [
            caption("Memories stay on this computer until you enable recall. OpenWork never saves chats as memories automatically"),
            s.message ? caption(s.message) : null,
            error,
            row([
                button("new", "New memory", () => edit(s, null, null), "primary"),
                button("import", "Import", () => setup ? browse(s, setup, 0) : show({ phase: "sources", sources: [], library: s })),
                button("reload", "Reload", reload, "ghost"),
            ]),
            data.notes.length ? parts.section(data.paused ? "All recall and sharing paused" : "Saved memories", [
                button("pause", data.paused ? "Resume recall" : "Pause all", () => commit(s, { action: "pause" }, "")),
                parts.listCard("memory-notes", notes.map((note, i) => parts.listRow({
                    key: "memory-note-" + i,
                    title: note.folder ? "Project" : "Personal",
                    description: (note.folder ? note.folder + "\n" : "") + note.text.slice(0, 110) +
                        (note.text.length > 110 ? "…" : "") + (note.share ? " · MCP" : ""),
                    right: [
                        button("toggle-" + i, note.enabled ? "Disable" : "Enable", () =>
                            commit(s, { action: "toggle", id: note.id }, "")),
                        button("edit-" + i, "Edit", () => edit(s, note, null)),
                    ],
                }))),
                pager(s.page, data.notes.length > (s.page + 1) * 8, (page) => show({ ...s, page })),
                caption("Recall includes up to 5 personal memories and 8 per project. Pausing leaves earlier messages intact"),
            ]) : caption("No saved memories yet"),
        ];
    }
    return { load, reset, render, version: () => editor.Version(), idle: () => state.phase === "idle" };
}

function install(ctx, changed) {
    const Layout = ctx.GetService("Layout");
    const page = create(ctx, changed);
    ctx.AddSettingsPage({
        id: "memories", title: "Memories", icon: "folder", description: "Review notes and choose what your models can use",
        render(view) {
            if (page.idle()) task.defer(() => { if (page.idle()) page.load(); });
            return view.Memo("settings-memories", `${changed.Version()}:${page.version()}`,
                () => ui.col({ w: "full", gap: 16 }, page.render(view)));
        },
    });
    ctx.AddCommand({
        id: "manage-memories", title: "S’more OpenWork: Manage memories", section: "general",
        slash: { name: "memories", description: "Add, edit or pause project and personal memories" },
        run() { Layout.OpenSettings("memories"); },
    });
}

module.exports = { create, install };
