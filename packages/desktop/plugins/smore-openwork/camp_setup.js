// The camp team in the window: its full-window set-up over the camp scene (`DesktopCampTeam` ..
// `DesktopCampReady`) and its section at the top of the sidebar, above the sessions.
//
// `install(ctx, env)`, `env`: { campScene, readOnboarding, forcedScreen, App, Store, Server, Process,
// Sessions, Tabs, Images, Notifications, Toast }. It returns { open(step) }.

const ui = require("@opencode/ui");
const parts = require("./parts");
const camp = require("./camp_team");
const faces = require("./camp_faces");

const STEP_TITLES = {
    team: ["Set up your camp team", "Pick who joins you, each one does a job without being asked"],
    own: ["Make your own team member", "Say what you want done in your own words"],
    jobs: ["Give them jobs", "Turn on the jobs you want and set when each one runs"],
    tools: ["Choose what they can use", "Each team member works with the MCP servers you turn on"],
    ready: ["Your camp team is ready", "They start on their own, and each one tells you when it has something for you"],
};
const STEP_BADGE = { team: "1 of 3", own: "1 of 3", jobs: "2 of 3", tools: "3 of 3" };

const HEAD_STYLE = { size: 20, weight: "medium", lineHeight: 28, tracking: -0.3, color: "text-strong" };
const SMALL_STYLE = { size: 12, lineHeight: 16, color: "text-weak" };

function install(ctx, env) {
    const { campScene, App, Store, Server, Process, Sessions, Tabs, Images, Notifications, Toast } = env;
    const store = Store.Value("camp", camp.DEFAULT_TEAM);
    const changed = ctx.CreateSignal();
    // Appended after init.js's editors, in this order, so each keeps its text across a hot reload.
    const nameEditor = ctx.CreateEditor("");
    const ownNameEditor = ctx.CreateEditor("");
    const ownDoesEditor = ctx.CreateEditor("");
    const jobEditor = ctx.CreateEditor("");
    const toolEditor = ctx.CreateEditor("");

    const state = {
        open: false,
        step: "team",
        draft: null,
        selected: "",
        ownFace: camp.OWN_FACES[0].face,
        ownSchedule: camp.ANY_SCHEDULE[0],
        jobSchedule: camp.ANY_SCHEDULE[0],
        saving: false,
        error: "",
        tools: null,
        toolBusy: "",
        toolError: "",
        root: "",
        autoOpened: false,
    };
    const faceIds = {};
    // Sessions that were busy the last time they changed, to tell when a team member finishes a job.
    const working = {};
    // Sessions that were waiting on the user the last time they changed.
    const asking = {};
    let disposed = false;
    ctx.Disposing.Connect(() => {
        disposed = true;
    });

    // A member that stopped to ask for a permission or an answer does nothing more until the user looks.
    function waiting(session) {
        return !!session && (session.status === "waiting-permission" || session.status === "waiting-question");
    }

    // The model a member's session runs on: one a new session of the user's own can run on.
    function composerModel() {
        const model = env.usableModel();
        if (!model) return null;
        return model.variant ? { id: model.modelId, providerID: model.providerId, variant: model.variant } : { id: model.modelId, providerID: model.providerId };
    }

    function bump() {
        changed.Fire();
    }

    function readTeam() {
        return camp.normalize(store.Get());
    }

    function faceImage(face) {
        if (faceIds[face] === undefined) faceIds[face] = (faces.SVG[face] && Images.FromSvg(faces.SVG[face])) || null;
        return faceIds[face];
    }

    function face(name, size, radius) {
        const id = faceImage(name);
        return id
            ? ui.image({ key: `face-${name}`, image: id, w: size, h: size, radius, fit: "cover", shrink: false })
            : ui.box({ key: `face-${name}`, w: size, h: size, radius, fill: "surface-3", shrink: false });
    }

    function ownSessions(team) {
        if (!Sessions || typeof Sessions.SetOwner !== "function") return;
        for (const member of team.members) {
            if (member.sessionId) Sessions.SetOwner(member.sessionId, { hideFromList: true, badge: member.role });
        }
    }

    function selectMember(id) {
        state.selected = id;
        const member = state.draft.members.find((m) => m.id === id);
        nameEditor.SetText(member ? member.name : "");
        jobEditor.SetText("");
    }

    function open(step) {
        const saved = readTeam();
        state.draft = camp.clone(saved);
        if (!state.draft.members.length && saved.stage !== "done") {
            state.draft.members = ["scout", "penny"].map((id) => camp.memberFromPreset(camp.presetById(id)));
        }
        state.step = step && STEP_TITLES[step] ? step : "team";
        if (state.step !== "team" && state.step !== "own" && !state.draft.members.length) state.step = "team";
        state.error = "";
        state.saving = false;
        state.tools = null;
        state.toolBusy = "";
        state.toolError = "";
        toolEditor.SetText("");
        state.open = true;
        selectMember(state.draft.members.length ? state.draft.members[0].id : "");
        if (state.step === "tools") loadTools();
        bump();
    }

    function close(stage) {
        if (stage) {
            const saved = readTeam();
            if (saved.stage !== "done") store.Set(Object.assign({}, saved, { stage }));
        }
        state.open = false;
        state.draft = null;
        bump();
    }

    function go(step) {
        state.step = step;
        state.error = "";
        if (step === "tools") loadTools();
        bump();
    }

    // The name field renames the member in view as it is typed in.
    function commitName() {
        const member = state.draft && state.draft.members.find((m) => m.id === state.selected);
        const typed = nameEditor.Text().trim();
        if (member && typed && typed !== member.name) member.name = typed.slice(0, 24);
    }

    async function loadTools() {
        const dir = state.draft && state.draft.members[0] ? state.draft.members[0].dir : "";
        const list = await camp.listToolsAsync(Server, dir);
        if (disposed) return;
        state.tools = list || [];
        if (!state.root) {
            const folders = await camp.foldersAsync(Process, []);
            if (folders.ok) state.root = folders.root;
        }
        bump();
    }

    async function setTool(spec) {
        state.toolBusy = spec.name;
        state.toolError = "";
        bump();
        const saved = await camp.setToolAsync({ Process, Server }, spec);
        if (!saved.ok) state.toolError = saved.error;
        // The server reads the config file again by itself; give it a moment to connect before the list is read.
        await task.wait(saved.ok && (spec.config || spec.on) ? 2.5 : 0.6);
        await loadTools();
        state.toolBusy = "";
        bump();
    }

    async function finish() {
        commitName();
        state.saving = true;
        state.error = "";
        bump();
        const previous = readTeam();
        // The saved team may have a session or a job this draft doesn't know of, made in another window
        // or before a member was taken off and put back. Those are used again, never made twice.
        for (const member of state.draft.members) {
            const saved = previous.members.find((m) => m.id === member.id);
            if (!saved) continue;
            if (!member.sessionId) member.sessionId = saved.sessionId || "";
            if (!member.dir) member.dir = saved.dir || "";
            for (const theJob of member.jobs) {
                const savedJob = saved.jobs.find((j) => j.id === theJob.id);
                if (savedJob && !theJob.automationId) theJob.automationId = savedJob.automationId || "";
            }
        }
        const result = await camp.applyAsync({ Server, Process, previous, model: composerModel(), cannotRun: env.cannotRun }, Object.assign({}, state.draft, { stage: "done" }));
        if (disposed) return;
        state.saving = false;
        if (!result.ok) {
            // The sessions and jobs made before the failure are saved, so they stay on the team and
            // trying again doesn't make them twice.
            store.Set(Object.assign({}, result.team, { stage: previous.stage }));
            ownSessions(result.team);
            state.draft = camp.clone(result.team);
            state.error = result.error;
            bump();
            return;
        }
        result.team.stage = "done";
        store.Set(result.team);
        ownSessions(result.team);
        if (!result.team.members.length) {
            close();
            return;
        }
        state.draft = camp.clone(result.team);
        state.step = "ready";
        bump();
    }

    // --- pieces -----------------------------------------------------------------------------

    function plate(key, children, extra) {
        return ui.frame(Object.assign({
            key,
            w: "full",
            direction: "col",
            radius: 10,
            fill: "surface-2",
            border: "border-base",
            borderWidth: 1,
            clip: true,
        }, extra || {}), children);
    }

    function memberCard(view, preset) {
        const mine = state.draft.members.find((m) => m.id === preset.id);
        const added = !!mine;
        const name = mine ? mine.name : preset.name;
        return plate(`camp-card-${preset.id}`, [
            ui.row({ w: "full", gap: 12, align: "center" }, [
                face(preset.face, 44, 12),
                ui.col({ grow: 1, shrink: true, minW: 0, gap: 2 }, [
                    ui.row({ gap: 8, align: "center" }, [
                        ui.text(name, parts.TITLE_STYLE),
                        ui.badge({ text: preset.role, variant: "subtle" }),
                    ]),
                    ui.text(preset.line, parts.LINE_STYLE),
                ]),
            ]),
            ui.button({
                key: `camp-add-${preset.id}`,
                text: added ? "Added" : "Add",
                icon: added ? "check" : undefined,
                variant: added ? "neutral" : "outline",
                pressed: added,
                w: "full",
                label: added ? `Remove ${name} from your team` : `Add ${name} to your team`,
                onPress: view.Handler(() => {
                    const saved = readTeam().members.find((m) => m.id === preset.id);
                    if (added) state.draft.members = state.draft.members.filter((m) => m.id !== preset.id);
                    else state.draft.members.push(saved ? camp.clone(saved) : camp.memberFromPreset(preset));
                    bump();
                }),
            }),
        ], { pad: 16, gap: 14 });
    }

    function ownCard(view, member) {
        return plate(`camp-card-${member.id}`, [
            ui.row({ w: "full", gap: 12, align: "center" }, [
                face(member.face, 44, 12),
                ui.col({ grow: 1, shrink: true, minW: 0, gap: 2 }, [
                    ui.row({ gap: 8, align: "center" }, [
                        ui.text(member.name, parts.TITLE_STYLE),
                        ui.badge({ text: member.role, variant: "subtle" }),
                    ]),
                    ui.text(member.line, Object.assign({}, parts.LINE_STYLE, { maxLines: 2 })),
                ]),
            ]),
            ui.button({
                key: `camp-add-${member.id}`,
                text: "Added",
                icon: "check",
                variant: "neutral",
                pressed: true,
                w: "full",
                label: `Remove ${member.name} from your team`,
                onPress: view.Handler(() => {
                    state.draft.members = state.draft.members.filter((m) => m.id !== member.id);
                    bump();
                }),
            }),
        ], { pad: 16, gap: 14 });
    }

    function teamStep(view) {
        const owns = state.draft.members.filter((m) => !m.preset);
        const cards = camp.PRESETS.map((p) => memberCard(view, p)).concat(owns.map((m) => ownCard(view, m)));
        cards.push(plate("camp-card-own", [
            ui.row({ w: "full", gap: 12, align: "center" }, [
                ui.frame({ w: 44, h: 44, radius: 12, fill: "surface-3", center: true, shrink: false }, [
                    ui.icon("plus", { size: 18, color: "text-weak" }),
                ]),
                ui.col({ grow: 1, shrink: true, minW: 0, gap: 2 }, [
                    ui.row({ gap: 8, align: "center" }, [
                        ui.text("Make your own", parts.TITLE_STYLE),
                        ui.badge({ text: "Any job", variant: "subtle" }),
                    ]),
                    ui.text("Say what you want done and S’more sets it up", parts.LINE_STYLE),
                ]),
            ]),
            ui.button({
                key: "camp-own-open",
                text: "Describe it",
                variant: "outline",
                w: "full",
                onPress: view.Handler(() => {
                    ownNameEditor.SetText("");
                    ownDoesEditor.SetText("");
                    state.ownFace = camp.OWN_FACES[0].face;
                    state.ownSchedule = camp.ANY_SCHEDULE[0];
                    go("own");
                }),
            }),
        ], { pad: 16, gap: 14 }));
        return ui.box({ key: "camp-team-cards", w: "full", cols: 2, gap: 12 }, cards);
    }

    function fieldRow(label, control) {
        return ui.col({ w: "full", gap: 6 }, [ui.text(label, Object.assign({}, parts.LINE_STYLE, { color: "text-strong" })), control]);
    }

    function ownStep(view) {
        const name = ownNameEditor.Text().trim() || "Juniper";
        const does = ownDoesEditor.Text().trim();
        return ui.col({ key: "camp-own", w: "full", gap: 12 }, [
            plate("camp-own-form", [
                ui.row({ w: "full", gap: 16, align: "end" }, [
                    ui.col({ gap: 6, shrink: false }, [
                        ui.text("Face", Object.assign({}, parts.LINE_STYLE, { color: "text-strong" })),
                        ui.row({ gap: 8 }, camp.OWN_FACES.map((f) => ui.frame({
                            key: `camp-own-face-${f.face}`,
                            pad: 3,
                            radius: 14,
                            border: state.ownFace === f.face ? "text-strong" : "border-base",
                            borderWidth: state.ownFace === f.face ? 2 : 1,
                            role: "button",
                            label: f.label,
                            focusable: true,
                            cursor: "pointer",
                            onPress: view.Handler(() => {
                                state.ownFace = f.face;
                                bump();
                            }),
                        }, [face(f.face, 40, 11)]))),
                    ]),
                    ui.col({ grow: 1, shrink: true, minW: 0 }, [
                        fieldRow("Name", ui.field({ key: "camp-own-name", editor: ownNameEditor, placeholder: "Juniper", w: "full", label: "Name" })),
                    ]),
                ]),
                fieldRow(`What should ${name} do?`, ui.field({
                    key: "camp-own-does",
                    editor: ownDoesEditor,
                    placeholder: "Every Friday, write up what I finished this week from my notes",
                    multiline: true,
                    w: "full",
                    minH: 84,
                    label: `What should ${name} do?`,
                })),
                ui.row({ w: "full", gap: 8, wrap: true }, camp.OWN_EXAMPLES.map((text) => ui.pill({
                    key: `camp-own-eg-${text}`,
                    text,
                    onPress: view.Handler(() => {
                        ownDoesEditor.SetText(text);
                        bump();
                    }),
                }))),
            ], { pad: 16, gap: 14 }),
            plate("camp-own-got", [
                parts.listRow({
                    key: "camp-own-when",
                    title: "When",
                    description: "You can change this later",
                    right: ui.select({
                        key: "camp-own-when-select",
                        label: "When it runs",
                        value: state.ownSchedule,
                        options: camp.ANY_SCHEDULE.map((id) => ({ value: id, label: camp.scheduleLabel(id) })),
                        onChange: view.Handler((ev) => {
                            if (ev && ev.value) {
                                state.ownSchedule = ev.value;
                                bump();
                            }
                        }),
                    }),
                }),
                ui.divider(),
                parts.listRow({
                    key: "camp-own-does-row",
                    title: "Does",
                    description: does || "Nothing yet, say what you want done above",
                }),
            ]),
        ]);
    }

    function jobRow(view, member, theJob) {
        return ui.row({ key: `camp-job-${member.id}-${theJob.id}`, w: "full", minH: 56, px: 16, py: 10, gap: 12, align: "center" }, [
            ui.switch({
                key: `camp-job-on-${member.id}-${theJob.id}`,
                checked: Boolean(theJob.on),
                label: `${theJob.title} for ${member.name}`,
                onChange: view.Handler(() => {
                    theJob.on = !theJob.on;
                    bump();
                }),
            }),
            ui.col({ grow: 1, shrink: true, minW: 120, gap: 2 }, [
                ui.text(theJob.title, parts.TITLE_STYLE),
                ui.text(theJob.line, Object.assign({}, parts.LINE_STYLE, { maxLines: 2 })),
            ]),
            ui.select({
                key: `camp-job-when-${member.id}-${theJob.id}`,
                value: theJob.schedule,
                options: camp.scheduleOptions(theJob),
                disabled: !theJob.on,
                label: `When ${theJob.title} runs`,
                onChange: view.Handler((ev) => {
                    if (ev && ev.value) {
                        theJob.schedule = ev.value;
                        bump();
                    }
                }),
            }),
        ]);
    }

    function jobsStep(view) {
        const members = state.draft.members;
        const member = members.find((m) => m.id === state.selected) || members[0];
        if (!member) return null;
        const rows = [];
        member.jobs.forEach((theJob, index) => {
            if (index) rows.push(ui.divider({ key: `camp-job-div-${theJob.id}` }));
            rows.push(jobRow(view, member, theJob));
        });
        const typed = jobEditor.Text().trim();
        return ui.col({ key: "camp-jobs", w: "full", gap: 12 }, [
            ui.row({ key: "camp-jobs-who", w: "full", gap: 8, wrap: true }, members.map((m) => ui.frame({
                key: `camp-who-${m.id}`,
                direction: "row",
                h: 40,
                pl: 4,
                pr: 12,
                gap: 8,
                align: "center",
                radius: 20,
                fill: m.id === member.id ? "surface-selected" : "surface-2",
                hover: "surface-hover",
                border: "border-base",
                borderWidth: 1,
                role: "button",
                label: `${m.name}’s jobs`,
                focusable: true,
                cursor: "pointer",
                onPress: view.Handler(() => {
                    commitName();
                    selectMember(m.id);
                    bump();
                }),
            }, [
                face(m.face, 32, 16),
                ui.text(m.name, parts.TITLE_STYLE),
                ui.text(`${camp.activeJobs(m).length}`, Object.assign({}, SMALL_STYLE, { tabular: true })),
            ]))),
            plate("camp-jobs-name", [
                parts.listRow({
                    key: "camp-jobs-name-row",
                    leading: face(member.face, 28, 8),
                    title: "Name",
                    description: member.role,
                    right: ui.field({ key: "camp-jobs-name-field", editor: nameEditor, placeholder: member.name, w: 200, label: "Name" }),
                }),
            ]),
            plate("camp-jobs-list", rows),
            plate("camp-jobs-more", [
                ui.text(`Describe another job for ${member.name}`, Object.assign({}, parts.LINE_STYLE, { color: "text-strong" })),
                ui.row({ w: "full", gap: 8, align: "center" }, [
                    ui.field({
                        key: "camp-jobs-more-field",
                        editor: jobEditor,
                        placeholder: "Tell me when my domain is about to expire",
                        grow: 1,
                        label: `Another job for ${member.name}`,
                    }),
                    ui.select({
                        key: "camp-jobs-more-when",
                        value: state.jobSchedule,
                        options: camp.ANY_SCHEDULE.map((id) => ({ value: id, label: camp.scheduleLabel(id) })),
                        label: "When the new job runs",
                        onChange: view.Handler((ev) => {
                            if (ev && ev.value) {
                                state.jobSchedule = ev.value;
                                bump();
                            }
                        }),
                    }),
                    ui.button({
                        key: "camp-jobs-more-add",
                        text: "Add job",
                        variant: "outline",
                        disabled: !typed,
                        onPress: view.Handler(() => {
                            const said = jobEditor.Text().trim();
                            if (!said) return;
                            member.jobs.push(camp.customJob(camp.nextId("job-", member.jobs.map((j) => j.id)), said, state.jobSchedule));
                            jobEditor.SetText("");
                            bump();
                        }),
                    }),
                ]),
            ], { pad: 16, gap: 10 }),
        ]);
    }

    function toolRow(view, row) {
        const busy = state.toolBusy === row.name;
        const note = !row.error
            ? row.line
            : row.entry ? "Couldn’t start, check that Node.js is installed" : "Couldn’t connect";
        return ui.row({ key: `camp-tool-${row.name}`, w: "full", minH: 56, px: 16, py: 10, gap: 12, align: "center" }, [
            ui.frame({ w: 28, h: 28, radius: 6, fill: "surface-3", center: true, shrink: false }, [
                ui.icon(row.remote ? "globe" : "terminal", { size: 14, color: "text-weak" }),
            ]),
            ui.col({ grow: 1, shrink: true, minW: 120, gap: 2 }, [
                ui.row({ gap: 8, align: "center" }, [
                    ui.text(row.title, parts.TITLE_STYLE),
                    row.added ? null : ui.badge({ text: "Open source", variant: "subtle" }),
                ]),
                ui.text(note, Object.assign({}, parts.LINE_STYLE, row.error ? { color: "status-danger" } : {})),
            ]),
            busy ? ui.loader({ size: 16 }) : null,
            ui.switch({
                key: `camp-tool-on-${row.name}`,
                checked: row.on,
                disabled: Boolean(state.toolBusy),
                label: `${row.title} for your camp team`,
                onChange: view.Handler(() => {
                    if (row.on) setTool({ name: row.name, on: false });
                    else if (row.added) setTool({ name: row.name, on: true });
                    else setTool({ name: row.name, on: true, config: camp.catalogConfig(row.entry, state.root) });
                }),
            }),
        ]);
    }

    function toolRows() {
        const known = state.tools || [];
        const rows = known.map((s) => {
            const entry = camp.TOOL_CATALOG.find((e) => e.id === s.name);
            return {
                name: s.name,
                title: entry ? entry.name : s.title || s.name,
                line: s.status === "connected" ? (entry ? entry.line : "Turned on") : s.status === "disabled" ? (entry ? entry.line : "Turned off") : s.status === "needs_auth" ? "Needs sign-in" : "Starting",
                error: s.status === "failed" ? s.error || "failed" : "",
                on: s.status !== "disabled",
                added: true,
                entry,
            };
        });
        for (const entry of camp.TOOL_CATALOG) {
            if (known.some((s) => s.name === entry.id)) continue;
            rows.push({ name: entry.id, title: entry.name, line: entry.line, error: "", on: false, added: false, entry });
        }
        return rows;
    }

    function toolsStep(view) {
        if (state.tools === null) {
            return plate("camp-tools-loading", [ui.row({ w: "full", pad: 24, center: true }, [ui.loader({ size: 18 })])]);
        }
        const typed = toolEditor.Text().trim();
        const pasted = camp.parseToolLink(typed);
        const all = toolRows();
        const needle = pasted ? "" : typed.toLowerCase();
        const shown = needle
            ? all.filter((r) => `${r.title} ${r.name} ${r.line}`.toLowerCase().indexOf(needle) >= 0)
            : all;
        const rows = [];
        shown.forEach((row, index) => {
            if (index) rows.push(ui.divider({ key: `camp-tool-div-${row.name}` }));
            rows.push(toolRow(view, row));
        });
        return ui.col({ key: "camp-tools", w: "full", gap: 12 }, [
            ui.row({ w: "full", gap: 8, align: "center" }, [
                ui.field({
                    key: "camp-tools-find",
                    editor: toolEditor,
                    placeholder: "Search, or paste an MCP server’s address or command",
                    icon: "magnifying-glass",
                    clearable: true,
                    grow: 1,
                    label: "Search MCP servers",
                }),
                pasted
                    ? ui.button({
                        key: "camp-tools-add",
                        text: `Add ${pasted.name}`,
                        variant: "outline",
                        disabled: Boolean(state.toolBusy),
                        onPress: view.Handler(() => {
                            toolEditor.SetText("");
                            setTool({ name: pasted.name, on: true, config: pasted.config });
                        }),
                    })
                    : null,
            ]),
            rows.length
                ? plate("camp-tools-list", rows)
                : plate("camp-tools-none", [ui.text("Nothing matches that search", parts.LINE_STYLE)], { pad: 16 }),
            state.toolError ? ui.text(state.toolError, { size: 12, color: "status-danger", role: "alert" }) : null,
            ui.text("These run on this computer with npx, so they need Node.js", SMALL_STYLE),
        ]);
    }

    function readyStep(view) {
        const now = Date.now();
        const up = camp.firstUp(state.draft, now, 4);
        const rows = [];
        up.forEach((item, index) => {
            if (index) rows.push(ui.divider({ key: `camp-up-div-${index}` }));
            rows.push(parts.listRow({
                key: `camp-up-${item.member.id}-${item.job.id}`,
                leading: face(item.member.face, 28, 8),
                title: `${item.member.name}: ${item.job.title}`,
                description: camp.whenLabel(item.at, now),
                right: ui.button({
                    key: `camp-up-run-${item.member.id}-${item.job.id}`,
                    text: "Run now",
                    variant: "ghost",
                    size: "small",
                    onPress: view.Handler(async () => {
                        const ran = await camp.runJobNowAsync(Server, item.job);
                        if (!ran) {
                            Toast.Error("Couldn’t run that job", "Try again in a moment");
                            return;
                        }
                        close();
                        Tabs.Open({ sessionId: item.member.sessionId });
                    }),
                }),
            }));
        });
        return ui.col({ key: "camp-ready", w: "full", gap: 12 }, [
            rows.length
                ? ui.col({ w: "full", gap: 8 }, [ui.text("First up", parts.SECTION_STYLE), plate("camp-ready-up", rows)])
                : plate("camp-ready-none", [ui.text("No jobs are turned on yet, add some from the camp team in the sidebar", parts.LINE_STYLE)], { pad: 16 }),
            ui.text("Jobs run while S’more Camp is open on this computer", SMALL_STYLE),
        ]);
    }

    function footer(view) {
        const step = state.step;
        const count = state.draft.members.length;
        const left = [];
        const right = [];
        if (step === "own" || step === "jobs" || step === "tools") {
            left.push(ui.button({
                key: "camp-back",
                text: "Back",
                variant: "ghost-muted",
                disabled: state.saving,
                onPress: view.Handler(() => {
                    commitName();
                    go(step === "tools" ? "jobs" : "team");
                }),
            }));
        }
        if (step === "team") {
            left.push(ui.text(count ? `${count} on your team` : "Nobody on your team yet", parts.LINE_STYLE));
            // With nobody left, a team that was saved before can be saved empty, which stops its jobs.
            const emptied = !count && readTeam().members.length > 0;
            right.push(ui.button({
                key: "camp-next",
                text: emptied ? "Save" : "Next",
                variant: "primary",
                loading: emptied && state.saving,
                disabled: emptied ? state.saving : !count,
                onPress: view.Handler(() => {
                    if (emptied) {
                        finish();
                        return;
                    }
                    if (!state.draft.members.some((m) => m.id === state.selected)) selectMember(state.draft.members[0].id);
                    go("jobs");
                }),
            }));
        } else if (step === "own") {
            const name = ownNameEditor.Text().trim() || "Juniper";
            right.push(ui.button({
                key: "camp-own-add",
                text: `Add ${name}`,
                variant: "primary",
                disabled: !ownDoesEditor.Text().trim(),
                onPress: view.Handler(() => {
                    const member = camp.customMember(state.draft, {
                        name: name.slice(0, 24),
                        face: state.ownFace,
                        does: ownDoesEditor.Text(),
                        schedule: state.ownSchedule,
                    });
                    state.draft.members.push(member);
                    go("team");
                }),
            }));
        } else if (step === "jobs") {
            right.push(ui.button({
                key: "camp-next",
                text: "Next",
                variant: "primary",
                onPress: view.Handler(() => {
                    commitName();
                    go("tools");
                }),
            }));
        } else if (step === "tools") {
            right.push(ui.button({
                key: "camp-finish",
                text: "Finish",
                variant: "primary",
                loading: state.saving,
                disabled: state.saving || Boolean(state.toolBusy),
                onPress: view.Handler(() => {
                    finish();
                }),
            }));
        } else {
            right.push(ui.button({
                key: "camp-done",
                text: "Start a session",
                variant: "primary",
                autofocus: true,
                onPress: view.Handler(() => close()),
            }));
        }
        return plate("camp-footer", [
            state.error ? ui.text(state.error, { size: 12, color: "status-danger", role: "alert" }) : null,
            ui.row({ w: "full", gap: 12, align: "center" }, left.concat([ui.spacer({ grow: 1 })], right)),
        ], { px: 16, py: 10, gap: 8, shrink: false });
    }

    // The team at the fire: one face a member, along the bottom of the scene.
    // It keeps to the left of the fire, the log and the bird, which sit in the right half of the art.
    function fireside(width) {
        const members = state.draft.members;
        if (!members.length) return null;
        const preset = state.step === "jobs" ? camp.presetById(state.selected) : null;
        return ui.row({ key: "camp-fireside", pin: { left: 0, right: Math.round((width || 0) * 0.34), bottom: 14 }, justify: "center", align: "end", gap: 18 }, members.map((m) => ui.col({
            key: `camp-seat-${m.id}`,
            align: "center",
            gap: 4,
            layout: true,
            enter: "fade slide-up spring:0.5:0.4",
            exit: "fade",
        }, [
            preset && preset.id === m.id && m.name === preset.name
                ? ui.frame({
                    key: `camp-say-${m.id}`,
                    px: 10,
                    py: 6,
                    radius: 10,
                    maxW: 220,
                    fill: "surface-2",
                    border: "border-base",
                    borderWidth: 1,
                    enter: "fade scale",
                }, [ui.text(preset.says, Object.assign({}, SMALL_STYLE, { color: "text-strong", textAlign: "center" }))])
                : null,
            face(m.face, 48, 14),
            ui.frame({ px: 8, h: 20, radius: 10, fill: "surface-2", border: "border-base", borderWidth: 1, center: true }, [
                ui.text(m.name, { size: 11, weight: "medium", lineHeight: 14, color: "text-strong" }),
            ]),
        ])));
    }

    function body(view) {
        if (state.step === "own") return ownStep(view);
        if (state.step === "jobs") return jobsStep(view);
        if (state.step === "tools") return toolsStep(view);
        if (state.step === "ready") return readyStep(view);
        return teamStep(view);
    }

    // --- the full-window set-up -------------------------------------------------------------

    ctx.AddSlot({
        id: "camp-team-setup",
        at: "window.overlay",
        order: 2,
        render(view, props) {
            changed.Version();
            const boarding = env.readOnboarding();
            if (!state.open && !state.autoOpened && boarding.stage === "done") {
                const forced = env.forcedScreen || "";
                const wanted = forced.startsWith("camp-") ? forced.slice(5) : "";
                // Lands once, the first time the app opens after set-up: a forced demo screen keeps its own route.
                if (wanted || (!forced && readTeam().stage === "new")) {
                    state.autoOpened = true;
                    task.defer(() => {
                        if (!disposed && !state.open) open(wanted || "team");
                    });
                }
            }
            if (!state.open || !state.draft) return null;
            const scene = campScene.state(view);
            const titles = STEP_TITLES[state.step];
            const badge = STEP_BADGE[state.step];
            // Read so typing redraws: buttons and the summary follow the text.
            nameEditor.Version();
            ownNameEditor.Version();
            ownDoesEditor.Version();
            jobEditor.Version();
            toolEditor.Version();
            const short = props && props.height && props.height < 700;
            return ui.box({ key: "camp-team-setup", w: "full", h: "full", fill: "bg-base", clip: true }, [
                scene.id ? campScene(view, { placement: "welcome", key: "camp-team-scene" }) : null,
                short ? null : fireside(props && props.width),
                ui.col({ w: "full", h: "full", align: "center", raise: true }, [
                    ui.row({ w: "full", h: 64, pl: parts.wordmarkInset(App && App.Platform), pr: 24, gap: 12, align: "center", shrink: false }, [
                        parts.flameWordmark(),
                        ui.spacer({ grow: 1 }),
                        badge ? ui.badge({ text: badge, variant: "subtle" }) : null,
                        state.step === "ready"
                            ? null
                            : ui.button({
                                key: "camp-skip",
                                text: readTeam().stage === "done" ? "Close" : "Skip for now",
                                variant: "ghost-muted",
                                disabled: state.saving,
                                onPress: view.Handler(() => close("skipped")),
                            }),
                    ]),
                    ui.col({
                        key: "camp-team-page",
                        w: "full",
                        maxW: 760,
                        grow: 1,
                        shrink: true,
                        minH: 0,
                        px: 24,
                        pb: short ? 16 : 132,
                        gap: 16,
                    }, [
                        ui.col({ gap: 6, shrink: false }, [
                            ui.text(titles[0], HEAD_STYLE),
                            ui.text(titles[1], { size: 13, lineHeight: 20, color: "text-weak" }),
                        ]),
                        ui.col({ key: `camp-step-${state.step}`, w: "full", grow: 1, shrink: true, minH: 0, scrollY: true, enter: "fade" }, [body(view)]),
                        footer(view),
                    ]),
                ]),
            ]);
        },
    });

    // --- the sidebar: camp team above the sessions ------------------------------------------

    ctx.AddSlot({
        id: "camp-team-sidebar",
        at: "sidebar.section",
        order: 1,
        render(view) {
            changed.Version();
            store.Version();
            if (env.readOnboarding().stage !== "done") return null;
            const team = readTeam();
            const routed = Sessions.Routed();
            const rows = team.members.map((m) => {
                const session = m.sessionId ? Sessions.Get(m.sessionId) : null;
                const jobs = camp.activeJobs(m).length;
                return ui.frame({
                    key: `camp-side-${m.id}`,
                    w: "full",
                    direction: "row",
                    h: 32,
                    px: 6,
                    gap: 8,
                    align: "center",
                    radius: 6,
                    fill: routed && routed.id === m.sessionId ? "surface-selected" : undefined,
                    hover: "surface-hover",
                    role: "button",
                    label: `Open ${m.name}, ${m.role}`,
                    focusable: true,
                    cursor: "pointer",
                    onPress: view.Handler(() => {
                        if (m.sessionId) Tabs.Open({ sessionId: m.sessionId });
                    }),
                }, [
                    face(m.face, 20, 6),
                    ui.text(m.name, { size: 13, lineHeight: 20, color: "text-strong", wrap: false, truncate: true }),
                    ui.spacer({ grow: 1 }),
                    waiting(session)
                        ? ui.text("Needs you", Object.assign({}, SMALL_STYLE, { wrap: false, color: "text-strong" }))
                        : session && session.busy
                          ? ui.loader({ size: 12 })
                          : ui.text(jobs === 1 ? "1 job" : `${jobs} jobs`, Object.assign({}, SMALL_STYLE, { wrap: false })),
                ]);
            });
            return ui.col({ key: "camp-side", w: "full", gap: 2 }, [
                ui.row({ w: "full", h: 28, pl: 6, gap: 4, align: "center" }, [
                    ui.text("Camp team", Object.assign({}, SMALL_STYLE, { weight: "medium" })),
                    ui.spacer({ grow: 1 }),
                    ui.iconButton({
                        key: "camp-side-edit",
                        icon: team.members.length ? "settings-gear" : "plus",
                        label: team.members.length ? "Change your camp team" : "Set up your camp team",
                        size: "small",
                        onPress: view.Handler(() => open("team")),
                    }),
                ]),
                rows.length
                    ? ui.col({ w: "full", gap: 2 }, rows)
                    : ui.button({
                        key: "camp-side-start",
                        text: "Set up your camp team",
                        variant: "outline",
                        size: "small",
                        w: "full",
                        onPress: view.Handler(() => open("team")),
                    }),
            ]);
        },
    });

    // A team member that goes from working to idle has something to read.
    if (Sessions && Sessions.Changed) {
        Sessions.Changed.Connect((session) => {
            if (!session) return;
            const member = readTeam().members.find((m) => m.sessionId === session.id);
            if (!member) return;
            const was = working[session.id];
            const asked = asking[session.id];
            working[session.id] = session.busy;
            asking[session.id] = waiting(session);
            if (!asked && waiting(session) && Notifications) {
                Notifications.Notify({
                    id: `camp-team-ask-${session.id}-${session.messagesVersion}`,
                    title: `${member.name} needs your answer`,
                    sessionId: session.id,
                });
            } else if (was && !session.busy && !waiting(session) && Notifications) {
                const failed = session.status === "error";
                Notifications.Notify({
                    id: `camp-team-${session.id}-${session.messagesVersion}`,
                    title: failed ? `${member.name} couldn’t finish a job` : `${member.name} has something for you`,
                    variant: failed ? "error" : "default",
                    sessionId: session.id,
                });
            }
            bump();
        });
    }

    ownSessions(readTeam());
    // A team saved in another window is this window's team too.
    store.Changed.Connect((team) => {
        ownSessions(camp.normalize(team));
        bump();
    });

    ctx.AddCommand({
        id: "camp-team",
        title: "S’more Camp: Set up your camp team",
        section: "general",
        slash: { name: "team", description: "Choose your camp team and their jobs" },
        run() {
            open("team");
        },
    });

    // A member made while the composer sat on a model that needs an account fails every job. Each
    // session on a model known not to run moves to one that does.
    let repairing = false;
    async function repairModels() {
        const model = composerModel();
        if (repairing || !model || env.cannotRun(model.providerID, model.id)) return;
        // One pass at a time, so a session is not switched twice.
        repairing = true;
        try {
            for (const member of readTeam().members) {
                if (disposed) return;
                if (member.sessionId) await camp.repairModelAsync(Server, member.sessionId, model, env.cannotRun);
            }
        } finally {
            repairing = false;
        }
    }

    return { open, repairModels };
}

module.exports = { install };
