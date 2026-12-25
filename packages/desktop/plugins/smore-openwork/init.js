// S’more Camp built-in desktop plugin (`packages/desktop/plugins/smore-openwork`):
// 1. S’more Field Guide theme (`ctx.AddTheme`)
// 2. Full-window Welcome screen (`ctx.AddSlot` on `window.overlay`, `Desktop.dc.html`)
// 3. 4-step Set-up modal (`ctx.AddDialog`, `DesktopBring` .. `DesktopFolder`)
// 4. S’more account Sign-in / Sign-up dialog (`DesktopSignUp`, `DesktopSignIn`, `DesktopSignedIn`)
// 5. Title-bar `S’more cloud` / `Sign in` item (`ctx.AddTitlebarItem`)
// 6. Settings › Squad (`ctx.AddSettingsPage`) and timeline `Squad` card (`ctx.AddCodeBlock`)
// 7. The S’more account: workspace, credits and the S’more model provider (`account_ui.js`)
// 8. The camp team: its full-window set-up and its section at the top of the sidebar (`camp_setup.js`)

const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");
const theme = require("./theme");
const { create: createCampScene } = require("./camp_scene");
const parts = require("./parts");
const migration = require("./migration");
const bring = require("./bring");
const squadPanel = require("./squad_panel");
const campSetup = require("./camp_setup");
const memories = require("./memories");
const providers = require("./providers");
const smoreAuth = require("./auth");
const browserAuth = require("./browser_auth");
const squad = require("./squad");
const accountUi = require("./account_ui");

const DEFAULT_ONBOARDING = {
    stage: "welcome",
    account: "none",
    email: "",
    name: "",
    connected: {},
    customProviderName: "",
    workspaceDir: "",
};

const DEFAULT_SQUAD = {
    lead: "",
    count: "4",
    crew: "",
    defaultModel: "",
    effort: "high",
};

function basenameOf(p) {
    const trimmed = String(p || "").replace(/[\\/]+$/, "");
    const idx = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
    return idx >= 0 ? trimmed.slice(idx + 1) : trimmed;
}

function parentHintOf(p) {
    const trimmed = String(p || "").replace(/[\\/]+$/, "");
    const idx = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
    if (idx <= 0) return "On this computer";
    const parent = basenameOf(trimmed.slice(0, idx));
    return parent ? `In ${parent}` : "On this computer";
}

module.exports = plugin.defineWindow((ctx) => {
    const Store = ctx.GetService("Store");
    const Dialog = ctx.GetService("Dialog");
    const Layout = ctx.GetService("Layout");
    const System = ctx.GetService("System");
    const Browser = ctx.GetService("Browser");
    const Workspace = ctx.GetService("Workspace");
    const Process = ctx.GetService("Process");
    const Http = ctx.GetService("Http");
    const Server = ctx.GetService("Server");
    const Secrets = ctx.GetService("Secrets");
    const Models = ctx.GetService("Models");
    const Composer = ctx.GetService("Composer");
    const Sessions = ctx.GetService("Sessions");
    const Tabs = ctx.GetService("Tabs");
    const Toast = ctx.GetService("Toast");
    const App = ctx.GetService("App");
    const fileManager = App.Platform === "windows" ? "File Explorer" : App.Platform === "macos" ? "Finder" : "your file manager";
    // The boards say "this Mac"; the same lines read "this computer" everywhere else.
    const thisComputer = App.Platform === "macos" ? "this Mac" : "this computer";
    const here = (text) => String(text || "").replace("this computer", thisComputer);

    // The moving camp scene (camp_scene.js): `campScene(view, { placement })` is the node, and its status goes in a Memo version.
    const campScene = createCampScene(ctx);
    function getCampImageState(view) {
        return campScene.state(view);
    }

    const onboardingStore = Store.Value("onboarding", DEFAULT_ONBOARDING);
    const squadStore = Store.Value("squad", DEFAULT_SQUAD);
    const changed = ctx.CreateSignal();

    // Host-owned text editors (order kept deterministic across hot reloads).
    const authNameEditor = ctx.CreateEditor("");
    const authEmailEditor = ctx.CreateEditor("");
    const authCodeEditor = ctx.CreateEditor("");
    const veniceKeyEditor = ctx.CreateEditor("");
    const connectKeyEditor = ctx.CreateEditor("");
    const localAddrEditor = ctx.CreateEditor("http://localhost:11434");
    const ownNameEditor = ctx.CreateEditor("");
    const ownUrlEditor = ctx.CreateEditor("");
    const ownKeyEditor = ctx.CreateEditor("");
    const ownModelEditor = ctx.CreateEditor("");
    const repoUrlEditor = ctx.CreateEditor("");
    const authSecondEditor = ctx.CreateEditor("");
    const review = memories.create(ctx, changed);

    // Ephemeral UI state for the Welcome & Set-up wizard.
    const uiState = {
        welcomeAuth: null, // null | "signup" | "signin"
        // The sign-in form: which page shows, and whether a request is out.
        authStep: "email", // "email" | "code" | "second" | "setup" | "workspace"
        authBusy: false,
        authError: "",
        authEmail: "",
        authCool: 0, // seconds until the code can be sent again
        authBackup: false, // the second step takes a backup code
        step: "bring", // "bring" | "memories" | "bringing" | "brought" | "models" | "venice" | "connect" | "work" | "folder"
        prov: "anti",
        moreOpen: false,
        // Step 1: everything found starts ticked. `off` holds the keys of what stays behind and
        // `open` the tools and parts opened to look inside.
        off: {},
        open: {},
        scanned: false,
        tools: [],
        scan: "pending",
        claudeAuth: { found: false, email: "" },
        archive: null,
        // The copy in progress: how many of each kind were picked, and how many have landed.
        bringTotals: { ins: 0, skills: 0, tools: 0, sess: 0 },
        bringAt: { ins: 0, skills: 0, tools: 0, sess: 0 },
        region: "intl",
        localStatus: {
            ollama: { running: false, models: 0, list: [], checked: false },
            lm: { running: false, models: 0, list: [], checked: false },
        },
        oauthUrl: "",
        oauthAttemptId: "",
        oauthServerId: "",
        connectBusy: false,
        connectError: "",
        dirMode: "new", // "new" | "folder" | "clone"
        pickedFolder: "",
        openingApp: false,
        forcedScreenApplied: false,
    };

    let disposed = false;
    let oauthPollHandle = null;
    let oauth = { phase: "idle" };
    let browser = { phase: "idle" };
    let autoDialogScheduled = false;
    let authCoolHandle = null;

    function stopTimers() {
        if (oauthPollHandle != null) {
            task.cancel(oauthPollHandle);
            oauthPollHandle = null;
        }
        const pending = oauth;
        oauth = { phase: "idle" };
        if (pending.phase === "waiting") {
            task.spawn(() => providers.cancelBrowserOAuthAsync(Server, pending.serverId, pending.attempt.attemptID));
        }
        uiState.oauthUrl = "";
        connectKeyEditor.SetText("");
    }

    ctx.Disposing.Connect(() => {
        disposed = true;
        cancelBrowser();
        stopTimers();
        if (authCoolHandle != null) {
            task.cancel(authCoolHandle);
            authCoolHandle = null;
        }
    });

    function readOnboarding() {
        return Object.assign({}, DEFAULT_ONBOARDING, onboardingStore.Get() || {});
    }

    function updateOnboarding(patch) {
        const cur = readOnboarding();
        const next = Object.assign({}, cur, patch);
        if (patch && patch.connected) {
            next.connected = Object.assign({}, cur.connected || {}, patch.connected);
        }
        onboardingStore.Set(next);
        changed.Fire();
        return next;
    }

    function readSquad() {
        return Object.assign({}, DEFAULT_SQUAD, squadStore.Get() || {});
    }

    function updateSquad(patch) {
        const next = Object.assign({}, readSquad(), patch);
        squadStore.Set(next);
        changed.Fire();
        return next;
    }

    function bump() {
        changed.Fire();
    }

    // Scan local Mac tools (`~/.claude`, `~/.codex`, `~/.config/opencode`) and existing server integrations.
    function ensureScanned() {
        if (uiState.scanned) return;
        uiState.scanned = true;
        task.spawn(async () => {
            const scanRes = await migration.scanMacToolsAsync(Process);
            if (disposed) return;
            uiState.tools = scanRes.tools;
            uiState.off = {};
            uiState.open = {};
            uiState.scan = scanRes.error ? "failed" : "done";
            uiState.claudeAuth = scanRes.claudeAuth;
            // Nothing to bring over: set-up leaves out the first step and opens on the models.
            if (nothingFound() && uiState.step === "bring") uiState.step = "models";
            bump();
        });
    }

    // The scan finished and no other tool keeps anything on this computer (`DesktopModelsNoneFound`).
    function nothingFound() {
        return uiState.scan === "done" && uiState.tools.length === 0;
    }

    // A catalog entry alone does not mean its provider has a working connection.
    // Only publish the most recent response when plugins load in quick succession.
    let discovery = null;
    const localModels = {};
    // The integrations the server last reported a working connection for. Null until it answers.
    let linkedIds = null;
    let campTeam = null;
    async function refreshModels() {
        const request = {};
        discovery = request;
        const linked = await providers.readConnectedIntegrationsAsync(Server);
        if (disposed || discovery !== request) return;
        if (linked) linkedIds = linked;
        const catalog = Models.List();
        const connected = {};
        const discovered = {};
        for (const a of providers.ALL_ACCOUNTS) {
            const local = a.key === "lm" || a.key === "ollama";
            const ids = catalog.filter((m) => m.providerId === a.serverId && m.modelId &&
                (!local || (localModels[a.key] || []).includes(m.modelId))).map((m) => m.modelId);
            connected[a.key] = Boolean(ids.length && (local || (linked || []).includes(a.serverId)));
            discovered[a.key] = connected[a.key] ? ids : [];
        }
        const prev = readOnboarding();
        if (JSON.stringify(prev.connected) !== JSON.stringify(connected) || JSON.stringify(prev.discovered) !== JSON.stringify(discovered)) {
            updateOnboarding({ connected, discovered });
        }
        startOnUsableModel();
        if (linked && campTeam) task.spawn(campTeam.repairModels);
        return connected;
    }

    // True only when a model is known not to run: the catalogue lists it, the server has said which
    // integrations are connected, and it is neither free nor from a connected provider.
    function cannotRun(providerId, modelId) {
        if (!linkedIds) return false;
        const entry = Models.List().find((m) => m.providerId === providerId && m.modelId === modelId);
        if (!entry || entry.free || linkedIds.includes(providerId)) return false;
        const connected = readOnboarding().connected || {};
        return !providers.ALL_ACCOUNTS.some((a) => a.serverId === providerId && connected[a.key]);
    }

    // The model a new session can run on: the composer's own, or a free one when that is known not
    // to run.
    function usableModel() {
        const chosen = Composer.Model();
        if (chosen && !cannotRun(chosen.providerId, chosen.modelId)) return chosen;
        const free = Models.List().find((m) => m.free);
        return free ? { providerId: free.providerId, modelId: free.modelId } : chosen;
    }

    // The host starts a new profile on the newest model of any provider the config names, which
    // can be one that needs an account. Once per profile the new-session composer moves to a model
    // that runs. `Composer.SetModel` records the pick, so later sessions start on it until the
    // user picks another.
    let modelCheckQueued = false;
    function startOnUsableModel() {
        if (modelCheckQueued || readOnboarding().modelChecked) return;
        modelCheckQueued = true;
        // The signals that lead here fire part-way through a navigation, and `Composer.SetModel`
        // lands a moment later on whichever composer is open by then. Setting a session's model
        // also resets its agent, so the check waits for the navigation to finish.
        task.spawn(async () => {
            await task.wait(0.5);
            modelCheckQueued = false;
            if (readOnboarding().modelChecked || !linkedIds || !Composer.Active()) return;
            // A session that is still loading is not routed yet, so its tab is checked too.
            if (Sessions.Routed() || Tabs.List().some((t) => t.active && t.kind === "session")) return;
            if (!Composer.Model()) return;
            const usable = usableModel();
            // No free model has loaded yet, so the next refresh tries again.
            if (cannotRun(usable.providerId, usable.modelId)) return;
            Composer.SetModel(usable.providerId, usable.modelId, usable.variant || null);
            updateOnboarding({ modelChecked: true });
        });
    }

    async function refreshLocal() {
        const addresses = readOnboarding().localAddresses || {};
        for (const key of ["ollama", "lm"]) {
            if (!addresses[key]) continue;
            const result = await providers.probeLocalServerAsync(Http, key, addresses[key]);
            if (disposed) return;
            localModels[key] = result.list;
        }
        await refreshModels();
    }

    async function confirmProvider(key) {
        const current = uiState.step;
        const connection = oauth;
        connectKeyEditor.SetText("");
        ownKeyEditor.SetText("");
        veniceKeyEditor.SetText("");
        await refreshModels();
        for (let i = 0; i < 12 && !readOnboarding().connected[key]; i++) {
            if (disposed || uiState.step !== current || connection !== oauth) return;
            await task.wait(0.25);
        }
        if (disposed || uiState.step !== current || connection !== oauth) return;
        if (!readOnboarding().connected[key]) {
            uiState.connectError = "No models available yet. Go back and refresh models, or check your connection";
        } else {
            uiState.connectError = "";
            uiState.step = "models";
        }
        bump();
    }

    // Optional `--openwork-screen=<name>` launch override for headless visual verification (`--snap` / `--tree`).
    const forcedScreen = App && typeof App.Arg === "function" ? App.Arg("openwork-screen") : null;
    if (!forcedScreen) {
        Models.Changed.Connect(refreshModels);
        Server.OnEvent("integration.updated").Connect(refreshModels);
        Sessions.RoutedChanged.Connect(startOnUsableModel);
        changed.Connect(startOnUsableModel);
        task.spawn(refreshLocal);
        task.spawn(async () => {
            const result = await providers.seedOpenWorkDefaultsAsync(Process);
            if (!disposed && !result.ok) Toast.Error("Couldn’t prepare Camp", result.error || "Check your OpenCode settings");
        });
    }

    // The S’more account on this Mac. The session is in the keychain; the store only remembers
    // whose it is, so it is checked against the server at launch.
    const session = smoreAuth.create(
        { Http, Secrets, Process, App },
        App && typeof App.Arg === "function" ? App.Arg("openwork-auth-origin") : "",
    );
    // The account's workspace, credits and models (`account_ui.js`). It registers Settings ›
    // S’more account ahead of Squad, so the account comes first in the list.
    const smoreAccount = accountUi.install(ctx, {
        session,
        screen: forcedScreen,
        changed,
        readOnboarding,
        updateOnboarding,
        signIn() {
            startAuth("signin");
            Dialog.Open("signin");
        },
    });
    if (!forcedScreen) {
        task.spawn(async () => {
            const who = await session.account();
            if (disposed) return;
            const st = readOnboarding();
            // Signed in, or S’more could not be reached and the last launch was signed in: read
            // the workspace. A sign-in that ended while the app was closed is cleared up.
            if (who.ok || (who.reason !== "signed_out" && st.account === "in")) {
                await smoreAccount.signedIn(false);
                if (who.ok && smoreAccount.state().phase === "ready") {
                    updateOnboarding({ account: "in", userId: who.id, email: who.email, name: who.name || "" });
                } else if (smoreAccount.state().phase === "choosing") {
                    uiState.identity = { account: "in", userId: who.id, email: who.email, name: who.name || "" };
                    updateOnboarding({ account: "none", email: "" });
                    uiState.welcomeAuth = "signin";
                    uiState.authStep = smoreAccount.state().workspaces.length ? "workspace" : "retry";
                    if (st.stage !== "welcome") Dialog.Open("signin");
                    bump();
                }
            } else if (who.reason === "signed_out" && st.account === "in") {
                updateOnboarding({ account: "none", email: "", name: "", userId: "" });
                await smoreAccount.signedOut();
            }
        });
    }
    // What kind of account screen `--openwork-screen` asked for, "" for any other screen.
    let accountScreen = "";
    if (forcedScreen && !uiState.forcedScreenApplied) {
        uiState.forcedScreenApplied = true;
        uiState.scanned = true;
        uiState.scan = "done";
        uiState.tools = migration.FALLBACK_TOOLS;
        uiState.claudeAuth = { found: true, email: "dana@larkfield.example" };
        // The account's own screens, and a sample account behind every signed-in screen.
        accountScreen = smoreAccount.showScreen(
            forcedScreen,
            !/^(welcome|signup|signin)/.test(forcedScreen) && !forcedScreen.endsWith("-no-account"),
        );
        if (accountScreen === "page" || accountScreen === "dialog" || accountScreen === "dock") {
            const signedOutScreen = forcedScreen === "settings-account-out";
            updateOnboarding({
                stage: "done",
                account: signedOutScreen ? "none" : "in",
                email: signedOutScreen ? "" : "dana@larkfield.example",
                name: signedOutScreen ? "" : "Dana Kim",
                connected: { venice: true },
            });
            if (accountScreen === "dock") {
                task.defer(() => {
                    if (!disposed) {
                        Layout.NewDraft("/tmp/Camp");
                    }
                });
            }
        } else if (forcedScreen === "welcome") {
            updateOnboarding({ stage: "welcome", account: "none" });
        } else if (forcedScreen.startsWith("signup") || forcedScreen.startsWith("signin")) {
            updateOnboarding({ stage: "welcome", account: "none" });
            uiState.welcomeAuth = forcedScreen.startsWith("signup") ? "signup" : "signin";
            uiState.authEmail = "dana@larkfield.example";
            authEmailEditor.SetText("dana@larkfield.example");
            if (uiState.welcomeAuth === "signup") {
                authNameEditor.SetText("Dana Kim");
            }
            if (forcedScreen.endsWith("-code")) {
                uiState.authStep = "code";
                uiState.authCool = 30;
                authCodeEditor.SetText("482");
            } else if (forcedScreen === "signin-second" || forcedScreen === "signin-wrong") {
                uiState.authStep = "second";
                if (forcedScreen === "signin-wrong") {
                    uiState.authError = smoreAuth.messageFor({ reason: "code_wrong", attemptsLeft: 4 });
                }
            } else if (forcedScreen === "signin-backup") {
                uiState.authStep = "second";
                uiState.authBackup = true;
            } else if (forcedScreen === "signin-setup") {
                uiState.authStep = "setup";
            } else if (forcedScreen === "signin-workspace") {
                uiState.authStep = "workspace";
            }
        } else if (forcedScreen.startsWith("camp-")) {
            // The camp team's set-up at a step (`camp-team`, `camp-own`, `camp-jobs`, `camp-tools`), over the app.
            updateOnboarding({ stage: "done", account: "none", email: "", connected: { venice: true } });
        } else if (forcedScreen === "done" || forcedScreen === "done-no-account") {
            const noAcct = forcedScreen === "done-no-account";
            updateOnboarding({
                stage: "done",
                account: noAcct ? "none" : "in",
                email: noAcct ? "" : "dana@larkfield.example",
                connected: { venice: true },
            });
        } else if (forcedScreen.startsWith("settings-")) {
            const page = forcedScreen.slice(9);
            updateOnboarding({
                stage: "done",
                account: "in",
                email: "dana@larkfield.example",
                connected: { venice: true },
            });
            task.defer(() => {
                if (!disposed) {
                    Layout.OpenSettings(page);
                }
            });
        } else {
            const noAcct = forcedScreen.endsWith("-no-account");
            const clean = noAcct ? forcedScreen.replace(/-no-account$/, "") : forcedScreen;
            const withVenice = ["work", "folder"].includes(clean);
            updateOnboarding({
                stage: "setup",
                account: noAcct ? "none" : "in",
                email: noAcct ? "" : "dana@larkfield.example",
                connected: withVenice ? { venice: true } : {},
            });
            if (clean === "models-more") {
                uiState.step = "models";
                uiState.moreOpen = true;
            } else if (clean === "connect-ollama-up") {
                uiState.step = "connect";
                uiState.prov = "ollama";
                localAddrEditor.SetText("http://localhost:11434");
                uiState.localStatus.ollama = {
                    running: true,
                    models: 3,
                    list: ["qwen3:8b", "llama3.3", "deepseek-r1"],
                    checked: true,
                };
            } else if (clean.startsWith("connect-")) {
                uiState.step = "connect";
                uiState.prov = clean === "connect-claudeweb" ? "claude" : clean.slice(8);
                if (uiState.prov === "lm") {
                    localAddrEditor.SetText("http://localhost:1234");
                } else if (uiState.prov === "ollama") {
                    localAddrEditor.SetText("http://localhost:11434");
                }
            } else {
                uiState.step = clean;
            }
            if (clean === "bring") {
                uiState.open = { cc: true, "cc/sess": true };
            } else if (clean === "bringing") {
                // The board stops the copy part of the way through the past sessions.
                uiState.bringTotals = migration.kindTotals(uiState.tools, {});
                uiState.bringAt = Object.assign({}, uiState.bringTotals, { sess: Math.floor(uiState.bringTotals.sess / 2) });
            } else if (clean === "brought") {
                const kinds = migration.kindTotals(uiState.tools, {});
                const tools = {};
                for (const tool of uiState.tools) tools[tool.id] = migration.toolPick(tool, {}).n;
                uiState.archive = { ok: true, copied: migration.totalPicked(uiState.tools, {}), skipped: 0, failed: 0, dest: "", kinds, tools };
            }
        }
    }

    // First run holds people in set-up: Esc or a press outside is not a way out, only its own
    // buttons are. Set-up opened again later with `/setup` closes like any other window.
    function heldInSetup(st) {
        return st.stage === "setup" && st.firstRun !== false;
    }

    function reopenSetup() {
        task.defer(() => {
            if (!disposed && readOnboarding().stage === "setup" && !Dialog.IsOpen("setup")) {
                Dialog.Open("setup");
            }
        });
    }

    function openSetupAt(stepName) {
        review.reset();
        ensureScanned();
        uiState.off = {};
        uiState.open = {};
        uiState.step = nothingFound() && (stepName || "bring") === "bring" ? "models" : stepName || "bring";
        uiState.connectError = "";
        // A set-up that is already under way keeps what it started as.
        const before = readOnboarding();
        const firstRun = before.stage === "setup" ? before.firstRun !== false : before.stage !== "done";
        updateOnboarding({ stage: "setup", firstRun });
        task.defer(() => {
            if (!disposed && !Dialog.IsOpen("setup")) {
                Dialog.Open("setup");
            }
        });
    }

    // Probe local Ollama (`localhost:11434`) or LM Studio (`localhost:1234`).
    function probeLocal(kind) {
        const addr = localAddrEditor.Text().trim() || (kind === "ollama" ? "http://localhost:11434" : "http://localhost:1234");
        task.spawn(async () => {
            const res = await providers.probeLocalServerAsync(Http, kind, addr);
            if (disposed) return;
            uiState.localStatus[kind] = {
                running: res.running,
                models: res.models,
                list: res.list,
                checked: true,
            };
            bump();
        });
    }

    // Start browser OAuth flow and poll completion in the background.
    function beginBrowserFlow(flowKey) {
        stopTimers();
        const request = { phase: "starting" };
        oauth = request;
        connectKeyEditor.SetText("");
        uiState.step = "connect";
        uiState.prov = flowKey;
        uiState.oauthUrl = "";
        uiState.oauthAttemptId = "";
        uiState.connectError = "";
        bump();

        task.spawn(async () => {
            const started = await providers.startBrowserOAuthAsync({ Server, System }, flowKey);
            if (disposed || oauth !== request || uiState.step !== "connect" || uiState.prov !== flowKey) {
                if (started.ok) await providers.cancelBrowserOAuthAsync(Server, started.serverId, started.attemptId);
                return;
            }
            if (!started.ok) {
                oauth = { phase: "failed" };
                uiState.connectError = started.error;
                bump();
                return;
            }
            const pending = { phase: "waiting", attempt: started.attempt, serverId: started.serverId };
            oauth = pending;
            System.OpenExternal(started.url);
            uiState.oauthUrl = started.url;
            uiState.oauthAttemptId = started.attemptId;
            uiState.oauthServerId = started.serverId;
            bump();

            if (started.attemptId) {
                const pollOnce = () => {
                    oauthPollHandle = task.delay(1.5, () => {
                        task.spawn(async () => {
                            if (disposed || oauth !== pending || uiState.step !== "connect" || uiState.prov !== flowKey) return;
                            const status = await providers.pollBrowserOAuthAsync(Server, started.serverId, started.attemptId);
                            if (disposed || oauth !== pending || uiState.step !== "connect" || uiState.prov !== flowKey) return;
                            if (status.done || Date.now() >= started.attempt.time.expires) {
                                oauth = { phase: status.ok ? "complete" : "failed" };
                                uiState.oauthUrl = "";
                                if (status.ok) {
                                    await confirmProvider(flowKey);
                                } else {
                                    uiState.connectError = "Sign-in did not complete, try opening the browser link again";
                                    bump();
                                }
                            } else {
                                pollOnce();
                            }
                        });
                    });
                };
                pollOnce();
            }
        });
    }

    // The tools whose memory files can be reviewed: any with something still ticked, or with nothing else to bring.
    function memoryTools() {
        return uiState.tools.filter((tool) => tool.memories && (!tool.groups.length || migration.toolPick(tool, uiState.off).n > 0));
    }

    // Snapshot what is ticked before starting the copy, then follow it kind by kind.
    function runBringOver() {
        const total = migration.totalPicked(uiState.tools, uiState.off);
        if (!total || uiState.step !== "bring" || uiState.scan !== "done") return;
        stopTimers();
        uiState.step = "bringing";
        uiState.bringTotals = migration.kindTotals(uiState.tools, uiState.off);
        uiState.bringAt = { ins: 0, skills: 0, tools: 0, sess: 0 };
        bump();

        migration.importMacTools(Process, migration.leftBehind(uiState.tools, uiState.off), (event) => {
            if (disposed || uiState.step !== "bringing") return;
            if (event.phase === "progress") {
                uiState.bringAt = event.at;
                bump();
                return;
            }
            uiState.archive = event.result;
            uiState.step = "brought";
            if (event.result.dest) updateOnboarding({ archive: event.result.dest });
            bump();
        });
    }

    // 1. Register S’more theme (`DesktopTheme.dc.html`).
    ctx.AddTheme(theme.THEME_SPEC);

    // 2. Title-bar `S’more cloud` / `Sign in` link (`DesktopFirst.dc.html` & `DesktopFirstNoAccount.dc.html`).
    function runTitlebarCloudOrSignIn() {
        const st = readOnboarding();
        if (st.account === "in") {
            smoreAccount.openCloud();
        } else {
            startAuth("signin");
            Dialog.Open("signin");
        }
    }

    const titlebarItem = ctx.AddTitlebarItem({
        id: "cloud",
        alwaysInTitlebar: true,
        show() {
            // Rendered visibly with text at `titlebar.end` below so `S’more cloud` / `Sign in`
            // is always readable without hovering an icon pill.
            return null;
        },
        run() {
            runTitlebarCloudOrSignIn();
        },
    });

    ctx.AddSlot({
        id: "cloud-link",
        at: "titlebar.end",
        order: 99,
        render(view) {
            const st = readOnboarding();
            if (st.stage === "welcome") {
                return null;
            }
            const ver = `${onboardingStore.Version()}:${changed.Version()}`;
            return view.Memo("smore-titlebar-link", ver, () =>
                st.account === "in"
                    ? ui.button({
                        key: "smore-titlebar-cloud",
                        text: "S’more cloud",
                        icon: "arrow-up-right",
                        size: "small",
                        variant: "ghost",
                        onPress: view.Handler(() => runTitlebarCloudOrSignIn()),
                    })
                    : ui.button({
                        key: "smore-titlebar-signin",
                        text: "Sign in",
                        size: "small",
                        variant: "ghost",
                        onPress: view.Handler(() => runTitlebarCloudOrSignIn()),
                    }),
            );
        },
    });

    changed.Connect(() => {
        titlebarItem.Refresh();
    });

    // S’more sign-in, in the app (`DesktopSignUp.dc.html`, `DesktopSignIn.dc.html`): the email,
    // the emailed code, then the account's second step when it has one. `auth.js` talks to
    // S’more; this only moves between pages and shows what came back.
    function cancelBrowser() {
        if (browser.stop) browser.stop();
        browser = { phase: "idle" };
    }

    function startAuth(mode, native) {
        cancelBrowser();
        uiState.browserWorkspace = "";
        uiState.welcomeAuth = mode;
        uiState.authStep = native || forcedScreen ? "email" : "browser";
        uiState.authBusy = false;
        uiState.authError = "";
        uiState.authBackup = false;
        authCodeEditor.SetText("");
        authSecondEditor.SetText("");
        session.forgetSignIn();
        bump();
        if (uiState.authStep !== "browser") return;
        const attempt = { phase: "starting" };
        browser = attempt;
        attempt.stop = browserAuth.listen(Process, (event) => {
            if (disposed || browser !== attempt) return;
            attempt.phase = event.phase;
            if (event.phase === "waiting") {
                const { state, challenge, port } = event.result;
                attempt.match = state.slice(0, 8);
                const route = `/app/desktop/openwork?state=${state}&challenge=${challenge}&port=${port}`;
                const path = mode === "signup" ? `/app/sign-up?return_to=${encodeURIComponent(route)}` : route;
                System.OpenExternal(session.origin + path);
            } else if (event.phase === "exchanging") {
                uiState.authBusy = true;
                task.spawn(async () => {
                    const current = () => !disposed && browser === attempt;
                    const answer = await session.exchange(event.result, current);
                    if (!current()) return;
                    if (!answer.ok) {
                        attempt.phase = "failed";
                        uiState.authBusy = false;
                        uiState.authError = "Couldn’t confirm sign-in. Start again or use an email code";
                        bump();
                        return;
                    }
                    uiState.browserWorkspace = answer.workspaceId;
                    await authFinish(() => {
                        if (readOnboarding().stage === "welcome") openSetupAt("bring");
                        else {
                            Dialog.Close();
                            if (readOnboarding().stage === "setup") task.defer(() => Dialog.Open("setup"));
                        }
                    });
                });
            } else {
                uiState.authError = "Browser sign-in ended. Try again or use an email code";
            }
            bump();
        });
    }

    function tickAuthCool() {
        if (authCoolHandle != null) {
            task.cancel(authCoolHandle);
            authCoolHandle = null;
        }
        if (disposed || uiState.authCool <= 0) return;
        authCoolHandle = task.delay(1, () => {
            authCoolHandle = null;
            uiState.authCool = Math.max(0, uiState.authCool - 1);
            bump();
            tickAuthCool();
        });
    }

    function authFailed(result) {
        uiState.authBusy = false;
        uiState.authError = smoreAuth.messageFor(result);
        if (result.reason === "start_again") {
            uiState.authStep = "email";
            uiState.authBackup = false;
        }
        bump();
    }

    function authSendCode(mode) {
        if (uiState.authBusy) return;
        const email = authEmailEditor.Text().trim();
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
            uiState.authError = smoreAuth.messageFor({ reason: "email" });
            bump();
            return;
        }
        uiState.authBusy = true;
        uiState.authError = "";
        bump();
        task.spawn(async () => {
            const result = await session.sendCode(email, mode);
            if (disposed) return;
            if (!result.ok) {
                authFailed(result);
                return;
            }
            uiState.authBusy = false;
            uiState.authEmail = email;
            uiState.authStep = "code";
            uiState.authCool = result.resendAfter;
            authCodeEditor.SetText("");
            bump();
            tickAuthCool();
        });
    }

    // The sign-in is done: the form goes back to its first page and the caller carries on.
    function authDone(onSignedIn) {
        cancelBrowser();
        uiState.welcomeAuth = null;
        uiState.authStep = "email";
        uiState.authBusy = false;
        uiState.authError = "";
        uiState.authCool = 0;
        authCodeEditor.SetText("");
        authSecondEditor.SetText("");
        bump();
        onSignedIn();
    }

    // This Mac has its device token. The person's workspaces are read next: with more than one,
    // the form's last page asks where to (`DesktopSignInWorkspace`); with one, it is used.
    async function authFinish(onSignedIn) {
        const who = await session.account();
        if (disposed) return;
        if (!who.ok) {
            if (who.reason === "signed_out") {
                await smoreAccount.signedOut();
                updateOnboarding({ account: "none", email: "", name: "" });
                startAuth("signin");
            } else {
                uiState.authStep = "retry";
            }
            authFailed(who);
            return;
        }
        uiState.identity = { account: "in", userId: who.id || "", email: who.email, name: who.name || "" };
        await smoreAccount.signedIn(true, uiState.browserWorkspace);
        if (disposed) return;
        const found = smoreAccount.state();
        if (found.phase === "choosing" && found.workspaces.length) {
            uiState.authStep = "workspace";
            uiState.authBusy = false;
            uiState.authError = "";
            bump();
            return;
        }
        if (found.phase !== "ready") {
            uiState.authBusy = false;
            if (found.phase === "out") {
                startAuth("signin");
                uiState.authError = "Your sign-in expired. Sign in again";
            } else {
                uiState.authStep = "retry";
                uiState.authError = found.phase === "choosing"
                    ? "This account has no workspace. Check your invitation or use another account"
                    : "Couldn’t load workspaces. Check your connection and try again";
            }
            bump();
            return;
        }
        updateOnboarding(uiState.identity);
        authDone(onSignedIn);
    }

    function authVerify(mode, onSignedIn) {
        if (uiState.authBusy) return;
        const code = authCodeEditor.Text().replace(/\D/g, "");
        if (code.length !== 6) {
            uiState.authError = "Enter the six-digit code from the email";
            bump();
            return;
        }
        uiState.authBusy = true;
        uiState.authError = "";
        bump();
        task.spawn(async () => {
            const zone = typeof Intl === "object" && Intl.DateTimeFormat ? Intl.DateTimeFormat().resolvedOptions().timeZone : "";
            const result = await session.verifyCode(uiState.authEmail, code, {
                mode,
                name: mode === "signup" ? authNameEditor.Text().trim() : "",
                timeZone: zone || "",
            });
            if (disposed) return;
            authCodeEditor.SetText("");
            if (!result.ok) {
                authFailed(result);
                return;
            }
            if (result.next === "done") {
                await authFinish(onSignedIn);
                return;
            }
            uiState.authBusy = false;
            uiState.authStep = result.next === "two_step" ? "second" : "setup";
            uiState.authBackup = false;
            authSecondEditor.SetText("");
            bump();
        });
    }

    function authSecond(onSignedIn) {
        if (uiState.authBusy) return;
        const typed = authSecondEditor.Text().trim();
        const complete = uiState.authBackup
            ? typed.replace(/[\s-]/g, "").length >= 8
            : typed.replace(/\D/g, "").length === 6;
        if (!complete) {
            uiState.authError = uiState.authBackup
                ? "Enter one of your backup codes"
                : "Enter the six-digit code from your authenticator app";
            bump();
            return;
        }
        uiState.authBusy = true;
        uiState.authError = "";
        bump();
        task.spawn(async () => {
            const result = await session.secondStep(typed, uiState.authBackup);
            if (disposed) return;
            authSecondEditor.SetText("");
            if (!result.ok) {
                authFailed(result);
                return;
            }
            await authFinish(onSignedIn);
        });
    }

    // "Email" and "Step 1 of 3" over one bar per step, the bars filled up to the current step.
    function renderAuthProgress(mode) {
        if (uiState.authStep === "browser" || uiState.authStep === "retry") return null;
        // The workspace page is the last step of a sign-in that has one.
        const names =
            uiState.authStep === "workspace"
                ? ["Email", "Email code", smoreAccount.text("whereTo.step")]
                : mode === "signup"
                    ? ["Email", "Email code"]
                    : ["Email", "Email code", "Second step"];
        const at = uiState.authStep === "email" ? 0 : uiState.authStep === "code" ? 1 : 2;
        return ui.col({ key: "smore-auth-progress", w: "full", gap: 8, role: "group", label: "Sign-in steps" }, [
            ui.row({ w: "full", align: "center" }, [
                ui.text(names[at], { size: 13, weight: "medium", lineHeight: 20, color: "text-strong" }),
                ui.spacer({ grow: 1 }),
                ui.text(`Step ${at + 1} of ${names.length}`, { size: 13, lineHeight: 20, color: "text-weak", tabular: true }),
            ]),
            ui.row(
                { w: "full", h: 24, gap: 8, align: "center" },
                names.map((_name, i) =>
                    ui.box({ key: `smore-auth-bar-${i}`, grow: 1, h: 4, radius: 2, fill: i <= at ? "text-strong" : "border-weak" }),
                ),
            ),
        ]);
    }

    function authField(key, label, editor, hint, extra) {
        return ui.col({ w: "full", gap: 6 }, [
            ui.text(label, { size: 13, weight: "medium", lineHeight: 16, color: "text-strong" }),
            ui.field(Object.assign({ key, editor, size: "large", w: "full", h: 40, label }, extra || {})),
            hint ? ui.text(hint, { size: 12, lineHeight: 16, color: "text-weak", mt: -2 }) : null,
        ]);
    }

    function authLink(key, text, onPress) {
        return ui.button({ key, text, variant: "ghost", size: "small", onPress });
    }

    // One page of the form. `compact` is the dialog: the same fields under a smaller heading.
    function renderAuthForm(view, mode, compact, onSignedIn) {
        const step = uiState.authStep;
        const busy = uiState.authBusy;
        const isSignup = mode === "signup";
        const sendCode = view.Handler(() => authSendCode(mode));
        const verify = view.Handler(() => authVerify(mode, onSignedIn));
        const second = view.Handler(() => authSecond(onSignedIn));
        const heading =
            step === "workspace"
                ? smoreAccount.text("whereTo.title")
                : step === "code"
                ? "Check your email"
                : step === "second"
                    ? "Second step"
                    : step === "setup"
                        ? "Set up two-step sign-in first"
                        : isSignup
                            ? "Get started for free"
                            : "Sign in to S’more";
        const lede =
            step === "workspace"
                ? smoreAccount.text("whereTo.line")
                : step === "code"
                ? `We sent a code to ${uiState.authEmail || "your email"}`
                : step === "second"
                    ? uiState.authBackup
                        ? "Enter one of your backup codes"
                        : "Enter the code from your authenticator app"
                    : step === "setup"
                        ? "Your workspace asks for it, and you set it up in the web app"
                        : "To use S’more Camp on this computer";
        const cool = uiState.authCool;

        let fields = null;
        let action = null;
        let links = null;
        if (step === "browser") {
            fields = ui.text(browser.match ? `Confirm ${browser.match} in your browser to connect this computer` : "Opening your browser…",
                { size: 15, lineHeight: 22, wrap: true, color: "text-strong" });
            action = ui.button({ key: "auth-browser-restart", text: "Start again", variant: "primary", loading: busy,
                onPress: view.Handler(() => startAuth(mode)) });
            links = !busy ? authLink("auth-native", "Use an email code instead", view.Handler(() => startAuth(mode, true))) : null;
        } else if (step === "retry") {
            action = ui.button({ key: "smore-auth-retry", text: "Retry", variant: "primary", loading: busy,
                onPress: view.Handler(async () => {
                    uiState.authBusy = true;
                    bump();
                    await authFinish(onSignedIn);
                }) });
            links = authLink("smore-retry-other", "Use another account", view.Handler(async () => {
                await session.signOut();
                await smoreAccount.signedOut();
                startAuth("signin");
            }));
        } else if (step === "email") {
            fields = ui.col({ w: "full", gap: 20 }, [
                isSignup ? authField("smore-auth-name", "Your name", authNameEditor, "", { placeholder: "Dana Kim" }) : null,
                authField("smore-auth-email", "Work email", authEmailEditor, "We’ll email you a six-digit code", {
                    placeholder: "dana@larkfield.example",
                    disabled: busy,
                    onSubmit: sendCode,
                }),
            ]);
            action = ui.button({ key: "smore-auth-continue", text: "Continue", variant: "primary", size: "large", w: "full", h: 36, loading: busy, onPress: sendCode });
            links = ui.row({ gap: 2, align: "center" }, [
                ui.text(isSignup ? "Have an account?" : "New here?", { size: 13, lineHeight: 20, color: "text-weak" }),
                authLink(
                    "smore-auth-switch",
                    isSignup ? "Sign in" : "Get started for free",
                    view.Handler(() => startAuth(isSignup ? "signin" : "signup")),
                ),
            ]);
        } else if (step === "code") {
            fields = authField("smore-auth-code", "Six-digit code", authCodeEditor, "Enter the code here within 10 minutes", {
                mono: true,
                disabled: busy,
                onSubmit: verify,
            });
            action = ui.button({ key: "smore-auth-verify", text: "Verify", variant: "primary", size: "large", w: "full", h: 36, loading: busy, onPress: verify });
            links = ui.row({ gap: 12, align: "center" }, [
                cool > 0
                    ? ui.text(`Send again in 0:${String(cool).padStart(2, "0")}`, { size: 13, lineHeight: 20, color: "text-weak", tabular: true })
                    : authLink("smore-auth-resend", "Send it again", sendCode),
                authLink(
                    "smore-auth-other-email",
                    "Use a different email",
                    view.Handler(() => startAuth(mode)),
                ),
            ]);
        } else if (step === "workspace") {
            fields = smoreAccount.workspacePicker(view, () => {
                if (smoreAccount.state().phase !== "ready") return;
                updateOnboarding(uiState.identity);
                authDone(onSignedIn);
            });
        } else if (step === "second") {
            fields = authField(
                "smore-auth-second",
                uiState.authBackup ? "Backup code" : "Six-digit code",
                authSecondEditor,
                "",
                { mono: true, disabled: busy, onSubmit: second },
            );
            action = ui.button({ key: "smore-auth-second-verify", text: "Verify", variant: "primary", size: "large", w: "full", h: 36, loading: busy, onPress: second });
            links = ui.row({ gap: 12, align: "center" }, [
                authLink(
                    "smore-auth-backup",
                    uiState.authBackup ? "Use your authenticator app" : "Use a backup code",
                    view.Handler(() => {
                        uiState.authBackup = !uiState.authBackup;
                        uiState.authError = "";
                        authSecondEditor.SetText("");
                        bump();
                    }),
                ),
            ]);
        } else {
            action = ui.button({
                key: "smore-auth-open-web",
                text: "Open S’more in your browser",
                variant: "primary",
                size: "large",
                w: "full",
                onPress: view.Handler(() => System.OpenExternal(`${smoreAuth.PRODUCTION_ORIGIN}/app/sign-in`)),
            });
            links = ui.row({ gap: 12, align: "center" }, [
                authLink("smore-auth-restart", "Start again", view.Handler(() => startAuth(mode))),
            ]);
        }

        return ui.col({ key: `smore-auth-form-${step}`, w: "full", gap: compact ? 16 : 22 }, [
            ui.col({ gap: 4 }, [
                ui.text(heading, {
                    size: compact ? 18 : 30,
                    weight: "medium",
                    lineHeight: compact ? 26 : 36,
                    tracking: compact ? -0.2 : -0.6,
                    color: "text-strong",
                }),
                ui.text(lede, { size: 14, lineHeight: 20, color: "text-weak", wrap: true }),
            ]),
            fields,
            uiState.authError
                ? ui.text(uiState.authError, { size: 13, lineHeight: 18, color: "status-danger", role: "alert", wrap: true })
                : null,
            action,
            links,
        ]);
    }

    // 3. Full-window Welcome overlay (`Desktop.dc.html` on `window.overlay`).
    ctx.AddSlot({
        id: "welcome",
        at: "window.overlay",
        order: 1,
        render(view) {
            const st = readOnboarding();
            if (forcedScreen && !uiState.forcedRouteDispatched) {
                if (forcedScreen === "done" || forcedScreen === "done-no-account") {
                    uiState.forcedRouteDispatched = true;
                    task.defer(() => {
                        if (!disposed) {
                            Layout.NewDraft("/tmp/Camp");
                        }
                    });
                } else if (forcedScreen.startsWith("settings-") && !accountScreen) {
                    const page = forcedScreen.slice(9);
                    uiState.forcedRouteDispatched = true;
                    task.defer(() => {
                        if (!disposed) {
                            Layout.OpenSettings(page);
                        }
                    });
                }
            }
            if (st.stage === "setup" && !autoDialogScheduled && !Dialog.IsOpen("setup")) {
                autoDialogScheduled = true;
                task.defer(() => {
                    autoDialogScheduled = false;
                    if (!disposed && readOnboarding().stage === "setup" && !Dialog.IsOpen("setup")) {
                        ensureScanned();
                        Dialog.Open("setup");
                    }
                });
            }
            if (st.stage !== "welcome") {
                return null;
            }
            const camp = getCampImageState(view);
            const ver = `${onboardingStore.Version()}:${changed.Version()}:${view.dark ? "d" : "l"}:${camp.status}:${authNameEditor.Version()}:${authEmailEditor.Version()}:${authCodeEditor.Version()}:${authSecondEditor.Version()}`;
            return view.Memo("welcome-overlay", ver, () =>
                ui.box(
                    {
                        key: "smore-welcome-splash",
                        w: "full",
                        h: "full",
                        fill: uiState.welcomeAuth && !view.dark ? "#F5F4EE" : "bg-base",
                        clip: true,
                    },
                    [
                        // Winter camp illustration pinned across the bottom of the window (`Desktop.dc.html` `.oc-art` 1440x760).
                        // The sign-in page has no scene (`SignIn.dc.html`: `.si-art` shows on sign-up only).
                        camp.id && uiState.welcomeAuth !== "signin"
                            ? campScene(view, { placement: uiState.welcomeAuth === "signup" ? "signup" : "welcome" })
                            : null,
                        // Top wordmark bar + centered welcome card.
                        ui.col({ w: "full", h: "full", align: "center", raise: true, scrollY: Boolean(uiState.welcomeAuth) }, [
                            ui.row({ w: "full", h: 64, pl: parts.wordmarkInset(App && App.Platform), pr: 24, align: "center", shrink: false }, [
                                parts.flameWordmark(),
                                ui.spacer({ grow: 1 }),
                                uiState.welcomeAuth && uiState.authStep !== "workspace"
                                    ? ui.button({
                                        key: "smore-auth-back",
                                        text: "Back",
                                        variant: "ghost-muted",
                                        onPress: view.Handler(() => {
                                            cancelBrowser();
                                            uiState.welcomeAuth = null;
                                            uiState.authError = "";
                                            session.forgetSignIn();
                                            bump();
                                        }),
                                    })
                                    : null,
                            ]),
                            uiState.welcomeAuth
                                ? ui.col({ key: "smore-auth-page", w: 480, maxW: 480, mt: 40, gap: 24, shrink: false }, [
                                    renderAuthProgress(uiState.welcomeAuth),
                                    ui.frame(
                                        {
                                            key: "smore-auth-plate",
                                            w: "full",
                                            pad: 8,
                                            radius: 12,
                                            direction: "col",
                                            fill: view.dark ? "surface-2" : "#DCE4DA",
                                        },
                                        [
                                            ui.frame(
                                                {
                                                    w: "full",
                                                    pad: 32,
                                                    radius: 6,
                                                    direction: "col",
                                                    border: "border-base",
                                                    borderWidth: 1,
                                                },
                                                [renderAuthForm(view, uiState.welcomeAuth, false, () => openSetupAt("bring"))],
                                            ),
                                        ],
                                    ),
                                ])
                                : ui.frame(
                                {
                                    key: "smore-welcome-card",
                                    w: 440,
                                    maxW: 440,
                                    mt: 64,
                                    pad: 24,
                                    gap: 20,
                                    direction: "col",
                                    radius: 10,
                                    fill: "surface-2",
                                    border: "border-base",
                                    borderWidth: 1,
                                    role: "group",
                                    label: "Welcome to S’more Camp",
                                },
                                [
                                        ui.col({ gap: 6 }, [
                                            ui.text("Welcome to S’more Camp", {
                                                size: 20,
                                                weight: "medium",
                                                lineHeight: 28,
                                                tracking: -0.3,
                                                color: "text-strong",
                                            }),
                                            ui.text("The desktop app is free, no card needed", {
                                                size: 13,
                                                lineHeight: 20,
                                                color: "text-weak",
                                            }),
                                        ]),
                                        ui.col({ w: "full", gap: 8 }, [
                                            // Get started for free starts set-up without a S’more account;
                                            // signing up or in stays one click away.
                                            ui.button({
                                                key: "welcome-start-free",
                                                text: "Get started for free",
                                                variant: "primary",
                                                w: "full",
                                                autofocus: true,
                                                onPress: view.Handler(() => {
                                                    updateOnboarding({ account: "none", email: "" });
                                                    openSetupAt("bring");
                                                }),
                                            }),
                                            ui.button({
                                                key: "welcome-sign-up",
                                                text: "Sign up to S’more",
                                                variant: "outline",
                                                w: "full",
                                                onPress: view.Handler(() => startAuth("signup")),
                                            }),
                                            ui.button({
                                                key: "welcome-sign-in",
                                                text: "Sign in",
                                                variant: "ghost",
                                                w: "full",
                                                onPress: view.Handler(() => startAuth("signin")),
                                            }),
                                        ]),
                                    ],
                            ),
                            uiState.welcomeAuth === "signin" ? ui.spacer({ grow: 1 }) : null,
                            uiState.welcomeAuth === "signin"
                                ? ui.row({ h: 60, gap: 20, align: "center", shrink: false }, [
                                    ui.text("© 2026 Zero Human Robot Corporation", { size: 12, lineHeight: 16, color: "text-weak" }),
                                    ui.button({
                                        text: "Terms",
                                        variant: "ghost-muted",
                                        size: "small",
                                        onPress: view.Handler(() => System.OpenExternal("https://makesmores.com/terms")),
                                    }),
                                    ui.button({
                                        text: "Privacy",
                                        variant: "ghost-muted",
                                        size: "small",
                                        onPress: view.Handler(() => System.OpenExternal("https://makesmores.com/privacy")),
                                    }),
                                ])
                                : null,
                        ]),
                    ],
                ),
            );
        },
    });

    // 4. Standalone Sign-in dialog opened from the title bar or Step 2 (`DesktopSignIn.dc.html`).
    ctx.AddDialog({
        id: "signin",
        title: "Sign in to S’more",
        size: "normal",
        onDismiss() {
            cancelBrowser();
            session.forgetSignIn();
            // Sign-in opened from set-up goes back to set-up.
            reopenSetup();
        },
        render(view) {
            const ver = `${changed.Version()}:${authNameEditor.Version()}:${authEmailEditor.Version()}:${authCodeEditor.Version()}:${authSecondEditor.Version()}`;
            return view.Memo("signin-dialog", ver, () =>
                ui.col({ w: "full", h: "full", scrollY: true, pad: 20, gap: 16 }, [
                    renderAuthProgress(uiState.welcomeAuth || "signin"),
                    renderAuthForm(view, uiState.welcomeAuth || "signin", true, () => {
                        Dialog.Close();
                        Toast.Success("Signed in to S’more", "Workspace selected");
                        if (readOnboarding().stage === "setup") {
                            task.defer(() => Dialog.Open("setup"));
                        }
                    }),
                ]),
            );
        },
    });

    // Helper rendering one Step 2 provider row (`Connect` button or `Connected` badge).
    function renderProviderRow(view, acct, isConnected) {
        return parts.listRow({
            key: `prov-row-${acct.key}`,
            leading: parts.markTile(acct.mark, acct.init),
            title: acct.name,
            description: here(acct.line),
            right: isConnected
                ? ui.badge({ text: "Connected", variant: "success" })
                : ui.button({
                    key: `prov-connect-${acct.key}`,
                    text: "Connect",
                    variant: "outline",
                    onPress: view.Handler(() => {
                        uiState.connectError = "";
                        if (acct.key === "venice") {
                            veniceKeyEditor.SetText("");
                            uiState.step = "venice";
                            bump();
                            return;
                        }
                        if (acct.key === "claude") {
                            uiState.step = "connect";
                            uiState.prov = "claude";
                            bump();
                            return;
                        }
                        const flow = providers.FLOWS[acct.key];
                        if (flow && flow.kind === "browser") {
                            beginBrowserFlow(acct.key);
                            return;
                        }
                        if (flow && flow.kind === "local") {
                            localAddrEditor.SetText(flow.defaultAddr);
                            uiState.step = "connect";
                            uiState.prov = acct.key;
                            bump();
                            probeLocal(acct.key);
                            return;
                        }
                        connectKeyEditor.SetText("");
                        ownNameEditor.SetText("");
                        ownUrlEditor.SetText("");
                        ownKeyEditor.SetText("");
                        ownModelEditor.SetText("");
                        uiState.step = "connect";
                        uiState.prov = acct.key;
                        bump();
                    }),
                }),
        });
    }

    // 5. The 4-step Set-up modal (`DesktopBring` .. `DesktopFolder`).
    ctx.AddDialog({
        id: "setup",
        title: "S’more Camp set-up",
        size: "large",
        radius: 12,
        onDismiss() {
            // On first run the window comes straight back at the same step, with anything typed
            // still there and a copy that is under way left running.
            if (heldInSetup(readOnboarding())) {
                reopenSetup();
                return;
            }
            stopTimers();
            review.reset();
            ownKeyEditor.SetText("");
            veniceKeyEditor.SetText("");
            if (readOnboarding().stage === "setup") {
                updateOnboarding({ stage: "done" });
                task.spawn(async () => {
                    const prep = await migration.prepareWorkspaceFolderAsync(Process, { mode: "new" });
                    if (!disposed && prep && prep.path) {
                        updateOnboarding({ stage: "done", workspaceDir: prep.path });
                        Layout.NewDraft(prep.path);
                    }
                });
            }
        },
        render(view) {
            ensureScanned();
            const st = readOnboarding();
            const sq = readSquad();
            const step = uiState.step;
            const ver = [
                onboardingStore.Version(),
                squadStore.Version(),
                changed.Version(),
                veniceKeyEditor.Version(),
                connectKeyEditor.Version(),
                localAddrEditor.Version(),
                ownNameEditor.Version(),
                ownUrlEditor.Version(),
                ownKeyEditor.Version(),
                ownModelEditor.Version(),
                repoUrlEditor.Version(),
                review.version(),
            ].join(":");

            return view.Memo("setup-dialog", ver, () => {
                const hasSmore = st.account === "in";
                const conn = st.connected || {};
                // S’more's models are there once a workspace is chosen, not at sign-in alone.
                const smoreReady = hasSmore && smoreAccount.models().length > 0;
                const anyModelReady = smoreReady || providers.ALL_ACCOUNTS.some((a) => Boolean(conn[a.key] && (forcedScreen || (st.discovered && st.discovered[a.key] && st.discovered[a.key].length))));
                const totalItems = migration.totalPicked(uiState.tools, uiState.off);
                const noneFound = nothingFound();

                // Compute header (`title`, `description`, `stepNumber`).
                let headerTitle = "Bring your set-up over";
                let headerLine = uiState.scan === "pending" ? `Looking for tools on ${thisComputer}` :
                    uiState.scan === "failed" ? `Couldn’t check ${thisComputer}. Retry or start fresh` : "Open a tool to choose what comes over";
                let stepNum = 1;

                if (step === "memories") {
                    headerTitle = "Review memories";
                    headerLine = "Add one note at a time. Bringing a set-up over never adds memories";
                } else if (step === "bringing") {
                    headerTitle = "Bringing it over";
                    headerLine = "Copies only, your other tools stay as they are";
                    stepNum = 1;
                } else if (step === "brought") {
                    const archive = uiState.archive || {};
                    headerTitle = archive.failed ? "Some items couldn’t be copied" : "Your set-up is here";
                    headerLine = `${migration.plural(archive.copied || 0, "item")} copied, the originals are untouched`;
                    stepNum = 1;
                } else if (step === "models") {
                    headerTitle = "Connect your models";
                    headerLine = hasSmore
                        ? smoreReady ? "S’more models are available" : "Signed in. Waiting for available models"
                        : "Connect an account, or sign in to S’more";
                    stepNum = 2;
                } else if (step === "venice") {
                    headerTitle = "Connect your models";
                    headerLine = "Venice opens beside this window";
                    stepNum = 2;
                } else if (step === "connect") {
                    headerTitle = "Connect your models";
                    const pv = providers.FLOWS[uiState.prov] || providers.FLOWS.anti;
                    if (pv.kind === "local") {
                        const up = Boolean(uiState.localStatus[pv.key] && uiState.localStatus[pv.key].running);
                        headerLine = up ? `${pv.name} is running locally` : `${pv.name}’s server isn’t running`;
                    } else {
                        headerLine = here(pv.line);
                    }
                    stepNum = 2;
                } else if (step === "work") {
                    headerTitle = "Squad";
                    headerLine = "A lead model splits each request across team members";
                    stepNum = 3;
                } else if (step === "folder") {
                    headerTitle = "Choose where to work";
                    headerLine = "S’more works with the files in the folder you pick";
                    stepNum = 4;
                }

                let bodyNodes = [];
                let footerLeft = [];
                let footerRight = [];

                // ── STEP 1A: Bring your set-up over (`DesktopBring.dc.html`) ──────────────
                if (step === "bring") {
                    const rows = bring.found(view, uiState, bump);
                    bodyNodes = [
                        parts.section(`Found on ${thisComputer}`, [
                            rows.length ? parts.listCard("found-tools-list", rows) : null,
                            rows.length ? ui.text(`${migration.plural(totalItems, "item")} picked`, { size: 13, color: "text-weak" }) : null,
                        ]),
                    ];
                    const withMemories = memoryTools();
                    footerLeft = [
                        ui.button({
                            key: "bring-start-fresh",
                            text: "Start fresh",
                            variant: "ghost",
                            onPress: view.Handler(() => {
                                uiState.step = "models";
                                bump();
                            }),
                        }),
                        withMemories.length ? ui.button({
                            key: "bring-memories", text: "Review memories", variant: "outline",
                            onPress: view.Handler(() => {
                                uiState.step = "memories";
                                review.load(withMemories.map((t) => t.id));
                            }),
                        }) : null,
                    ];
                    footerRight = [
                        ui.button({
                            key: "bring-it-over",
                            text: uiState.scan === "failed" ? "Retry" : "Bring it over",
                            disabled: uiState.scan === "pending",
                            variant: "primary",
                            onPress: view.Handler(() => {
                                if (uiState.scan === "failed") {
                                    uiState.scanned = false;
                                    uiState.scan = "pending";
                                    ensureScanned();
                                    bump();
                                    return;
                                }
                                // With nothing ticked there is nothing to copy, so set-up moves on.
                                if (totalItems) return runBringOver();
                                uiState.step = "models";
                                bump();
                            }),
                        }),
                    ];
                }

                else if (step === "memories") {
                    bodyNodes = review.render(view, memoryTools().map((t) => t.id));
                    footerLeft = [ui.button({
                        key: "memory-back", text: "Back to set-up", variant: "ghost",
                        onPress: view.Handler(() => { review.reset(); uiState.step = "bring"; bump(); }),
                    })];
                }
                // ── STEP 1B: Bringing it over (`DesktopBringing.dc.html`) ─────────────────
                else if (step === "bringing") {
                    bodyNodes = bring.copying(uiState.bringTotals, uiState.bringAt);
                    footerRight = [
                        ui.button({
                            key: "bringing-disabled",
                            text: "Bringing it over",
                            variant: "neutral",
                            disabled: true,
                        }),
                    ];
                }

                // ── STEP 1C: Your set-up is here (`DesktopBrought.dc.html`) ───────────────
                else if (step === "brought") {
                    const archive = uiState.archive || {};
                    // The copy is bounded, so it says when something stayed behind or didn't land.
                    const left = [
                        archive.skipped ? `${migration.plural(archive.skipped, "item")} left out` : "",
                        archive.failed ? `${migration.plural(archive.failed, "item")} couldn’t be copied` : "",
                    ].filter(Boolean).join(", ");
                    bodyNodes = bring.copied(view, uiState, archive, [
                        left ? ui.text(`${left}. The copy takes up to 200 transcripts from each tool`, { size: 13, color: "text-weak", wrap: true }) : null,
                        !archive.dest && !forcedScreen
                            ? ui.text("Couldn’t finish the copy. Check your file permissions and available space", { size: 14, wrap: true })
                            : null,
                    ]);
                    footerLeft = [
                        archive.failed || !archive.copied ? ui.button({ text: "Back", variant: "ghost", onPress: view.Handler(() => {
                            uiState.step = "bring";
                            bump();
                        }) }) : null,
                        archive.dest ? ui.button({ key: "brought-reveal", text: `Show in ${fileManager}`, variant: "ghost",
                            onPress: view.Handler(() => System.Reveal(archive.dest)) }) : null,
                    ];
                    footerRight = [
                        ui.button({
                            key: "brought-continue",
                            text: "Continue",
                            variant: "primary",
                            onPress: view.Handler(() => {
                                uiState.step = "models";
                                bump();
                            }),
                        }),
                    ];
                }

                // ── STEP 2A: Connect your models (`DesktopModels.dc.html`) ────────────────
                else if (step === "models") {
                    const smoreLine = hasSmore
                        ? (st.email ? `Signed in as ${st.email}` : "Signed in to your S’more account")
                        : "Sign in to use S’more’s models";
                    const smoreRow = parts.listRow({
                        key: "prov-row-smore",
                        leading: parts.flameTile(),
                        title: "S’more",
                        description: smoreLine,
                        right: hasSmore
                            ? ui.badge({ text: smoreReady ? "Models available" : "Signed in", variant: smoreReady ? "success" : "neutral" })
                            : ui.button({
                                key: "prov-signin-smore",
                                text: "Sign in",
                                variant: "outline",
                                onPress: view.Handler(() => {
                                    startAuth("signin");
                                    Dialog.Open("signin");
                                }),
                            }),
                    });

                    // S’more sits after the sign-ins this computer already has and before the accounts that take a key.
                    const primaryRows = providers.PRIMARY_ACCOUNTS.flatMap((a) => {
                        const row = renderProviderRow(view, a, Boolean(conn[a.key]));
                        return a.key === "venice" ? [smoreRow, row] : [row];
                    });
                    const moreRows = providers.MORE_ACCOUNTS.map((a) =>
                        renderProviderRow(view, a, Boolean(conn[a.key])),
                    );

                    bodyNodes = [
                        parts.listCard("models-primary-list", primaryRows),
                        // `.oc-coll`: a chevron and a label that open the second list.
                        ui.row({ w: "full" }, [
                            ui.button({
                                key: "models-more-ways",
                                text: "More ways to connect",
                                icon: uiState.moreOpen ? "chevron-down" : "chevron-right",
                                variant: "ghost-muted",
                                onPress: view.Handler(() => {
                                    uiState.moreOpen = !uiState.moreOpen;
                                    bump();
                                }),
                            }),
                        ]),
                        uiState.moreOpen ? parts.listCard("models-more-list", moreRows) : null,
                        ui.button({ text: "Refresh models", variant: "ghost", onPress: view.Handler(async () => {
                            await refreshLocal();
                            if (hasSmore && !smoreReady) await smoreAccount.signedIn(false);
                        }) }),
                    ];
                    footerLeft = [
                        noneFound ? null : ui.button({
                            key: "models-back",
                            text: "Back",
                            variant: "ghost-muted",
                            onPress: view.Handler(() => {
                                uiState.step = "bring";
                                bump();
                            }),
                        }),
                        ui.button({ key: "models-later", text: "Set up later", variant: "ghost", onPress: view.Handler(() => {
                            uiState.step = "folder";
                            uiState.connectError = "";
                            bump();
                        }) }),
                    ];
                    footerRight = [
                        ui.button({
                            key: "models-continue",
                            text: "Continue",
                            variant: "primary",
                            disabled: !anyModelReady,
                            onPress: view.Handler(() => {
                                uiState.step = "work";
                                bump();
                            }),
                        }),
                    ];
                }

                // ── STEP 2B: Venice side-by-side browser flow (`DesktopVenice.dc.html`) ───
                else if (step === "venice") {
                    const submitVenice = view.Handler(async () => {
                        const key = veniceKeyEditor.Text().trim();
                        if (!key) {
                            uiState.connectError = "Paste your Venice API key first";
                            bump();
                            return;
                        }
                        uiState.connectBusy = true;
                        uiState.connectError = "";
                        bump();
                        const res = await providers.saveProviderKeyAsync(
                            { Server, Process, Secrets },
                            "venice",
                            key,
                            {
                                id: "venice",
                                name: "Venice",
                                package: "@opencode/ai/providers/openai-compatible",
                                baseURL: "https://api.venice.ai/api/v1",
                                models: [
                                    ["grok-4.7", "Grok 4.7"],
                                    ["deepseek-v4-pro-0813", "DeepSeek V4 Pro 0813"],
                                    ["kimi-k3", "Kimi K3"],
                                ],
                            },
                        );
                        uiState.connectBusy = false;
                        if (res.ok) {
                            await confirmProvider("venice");
                        } else {
                            uiState.connectError = res.error || "Could not connect Venice";
                            bump();
                        }
                    });

                    bodyNodes = [
                        parts.listCard("venice-card", [
                            parts.listRow({
                                key: "venice-open-row",
                                leading: parts.markTile("venice", "V"),
                                title: "Venice",
                                description: "Sign up in the browser pane, then copy your key",
                                right: ui.button({
                                    key: "venice-open-btn",
                                    text: "Open Venice",
                                    variant: "outline",
                                    onPress: view.Handler(async () => {
                                        const url = "https://venice.ai/settings/api";
                                        if (Browser && typeof Browser.Available === "function" && Browser.Available()) {
                                            const tab = await Browser.OpenAsync({ url });
                                            if (tab) return;
                                        }
                                        System.OpenExternal(url);
                                    }),
                                }),
                            }),
                            parts.listRow({
                                key: "venice-key-row",
                                title: "Venice API key",
                                description: "Paste it here to finish",
                                right: ui.field({
                                    key: "venice-key-input",
                                    editor: veniceKeyEditor,
                                    secure: true,
                                    placeholder: "••••••••••••",
                                    w: 330,
                                    onSubmit: submitVenice,
                                }),
                            }),
                        ]),
                        uiState.connectError
                            ? ui.text(uiState.connectError, { size: 12, color: "status-danger", role: "alert" })
                            : null,
                    ];
                    footerLeft = [
                        ui.button({
                            key: "venice-back",
                            text: "Back",
                            variant: "ghost-muted",
                            onPress: view.Handler(() => {
                                uiState.step = "models";
                                uiState.connectError = "";
                                bump();
                            }),
                        }),
                    ];
                    footerRight = [
                        ui.button({
                            key: "venice-connect-btn",
                            text: "Connect Venice",
                            variant: "primary",
                            loading: uiState.connectBusy,
                            onPress: submitVenice,
                        }),
                    ];
                }

                // ── STEP 2C: All 9 provider connect flows (`DesktopConnect*.dc.html`) ─────
                else if (step === "connect") {
                    const pv = providers.FLOWS[uiState.prov] || providers.FLOWS.anti;
                    const loc = pv.kind === "local" ? (uiState.localStatus[pv.key] || { running: false, models: 0 }) : null;
                    const up = Boolean(loc && loc.running);
                    const hostLabel = (localAddrEditor.Text().trim() || pv.defaultAddr || "").replace(/^https?:\/\//, "");

                    let statusText = pv.status || "";
                    let badgeText = "";
                    let badgeVariant = "neutral";
                    if (pv.kind === "browser") {
                        statusText = oauth.phase === "waiting" ? oauth.attempt.instructions || "Finish in your browser" : pv.line;
                        badgeText = oauth.phase === "failed" ? "Try again" : oauth.phase === "complete" ? "Checking models" : "Waiting";
                        badgeVariant = "neutral";
                    } else if (pv.kind === "found") {
                        statusText = uiState.claudeAuth && uiState.claudeAuth.email
                            ? `Signed in as ${uiState.claudeAuth.email}`
                            : "Run claude auth login in Terminal, then check your sign-in here";
                        badgeText = "";
                    } else if (pv.kind === "local") {
                        statusText = up
                            ? `Running at ${hostLabel}, ${loc.models} ${loc.models === 1 ? "model" : "models"} found`
                            : `Nothing answered at ${hostLabel}`;
                        badgeText = up ? "Running" : "Not running";
                        badgeVariant = up ? "success" : "neutral";
                    }

                    const rows = [
                        parts.listRow({
                            key: "connect-top-row",
                            leading: parts.markTile(pv.mark, pv.init),
                            title: pv.name,
                            description: statusText,
                            right: [
                                badgeText ? ui.badge({ text: badgeText, variant: badgeVariant }) : null,
                                pv.site
                                    ? ui.button({
                                        text: pv.site,
                                        variant: "outline",
                                        onPress: view.Handler(() => System.OpenExternal(pv.siteUrl)),
                                    })
                                    : null,
                            ],
                        }),
                    ];

                    if (pv.kind === "browser") {
                        rows.push(
                            parts.listRow({
                                key: "connect-browser-retry",
                                title: "Didn’t open?",
                                description: "Open it again, or copy the link into another browser",
                                right: [
                                    ui.button({
                                        text: "Copy link",
                                        disabled: !uiState.oauthUrl,
                                        variant: "ghost",
                                        onPress: view.Handler(() => {
                                            const link = uiState.oauthUrl;
                                            if (link) {
                                                System.CopyText(link);
                                                Toast.Info("Link copied");
                                            }
                                        }),
                                    }),
                                    ui.button({
                                        text: "Start again",
                                        variant: "outline",
                                        onPress: view.Handler(() => beginBrowserFlow(uiState.prov)),
                                    }),
                                ],
                            }),
                        );
                        if (oauth.phase === "waiting" && (oauth.attempt.mode === "code" || oauth.attempt.paste)) {
                            rows.push(authField("oauth-code", "Code or redirect URL", connectKeyEditor, "", { secure: true }));
                        }
                    }

                    if (pv.region) {
                        rows.push(
                            parts.listRow({
                                key: "connect-region-row",
                                title: "Region",
                                description: "Where your Model Studio account is",
                                right: ui.select({
                                    key: "connect-region-select",
                                    value: uiState.region,
                                    options: providers.REGIONS.map((r) => ({ value: r.value, label: r.label })),
                                    onChange: view.Handler((ev) => {
                                        if (ev && ev.value) {
                                            uiState.region = ev.value;
                                            bump();
                                        }
                                    }),
                                }),
                            }),
                        );
                    }

                    if (pv.kind === "key") {
                        rows.push(
                            parts.listRow({
                                key: "connect-key-row",
                                title: pv.keyLabel || "API key",
                                description: "Paste it here to finish",
                                right: ui.field({
                                    key: "connect-key-input",
                                    editor: connectKeyEditor,
                                    secure: true,
                                    placeholder: "••••••••••••",
                                    w: 330,
                                }),
                            }),
                        );
                    }

                    if (pv.free) {
                        const free = providers.OPENROUTER_FREE_MODELS;
                        rows.push(
                            parts.listRow({
                                key: "connect-free-row",
                                title: "Free models",
                                description: `${free.length - 1} models and a router that picks one for you, all free to run`,
                                right: ui.badge({ text: "Free", variant: "success" }),
                            }),
                            ui.col({ key: "connect-free-grid", w: "full", px: 16, pt: 10, pb: 12, gap: 8, role: "list", label: "OpenRouter’s free models" }, [
                                ...[0, 3, 6, 9, 12].map((from) =>
                                    ui.row(
                                        { key: `free-row-${from}`, w: "full", cols: 3, gap: 16 },
                                        free.slice(from, from + 3).map((m) =>
                                            ui.col({ key: `free-${m[0]}`, gap: 0, role: "listitem" }, [
                                                ui.text(m[1], { size: 13, weight: "medium", lineHeight: 18, color: "text-base", truncate: true }),
                                                ui.text(m[2], { size: 12, lineHeight: 16, color: "text-weak", truncate: true }),
                                            ]),
                                        ),
                                    ),
                                ),
                                ui.text(
                                    "Free models allow 20 requests a minute and 50 a day, or 1,000 a day once your OpenRouter account has bought 10 credits. When a free model is busy, S’more tries another free one, never a paid one.",
                                    { size: 12, lineHeight: 16, color: "text-weak", wrap: true },
                                ),
                            ]),
                        );
                    }

                    if (pv.kind === "local" && !up) {
                        rows.push(
                            parts.listRow({
                                key: "connect-local-start",
                                title: "Start the server",
                                description: pv.how,
                                right: ui.button({
                                    text: "Check again",
                                    variant: "outline",
                                    onPress: view.Handler(() => probeLocal(pv.key)),
                                }),
                            }),
                        );
                    }

                    if (pv.kind === "local") {
                        rows.push(
                            parts.listRow({
                                key: "connect-local-addr",
                                title: "Address",
                                description: `Change it if ${pv.name} runs on another machine`,
                                right: ui.field({
                                    key: "connect-local-addr-input",
                                    editor: localAddrEditor,
                                    w: 330,
                                    onSubmit: view.Handler(() => probeLocal(pv.key)),
                                }),
                            }),
                        );
                    }

                    if (pv.kind === "own") {
                        rows.push(
                            parts.listRow({
                                key: "connect-own-name",
                                title: "Name",
                                description: "Any name you like",
                                right: ui.field({
                                    key: "connect-own-name-input",
                                    editor: ownNameEditor,
                                    placeholder: "My provider",
                                    w: 330,
                                }),
                            }),
                            parts.listRow({
                                key: "connect-own-url",
                                title: "Base URL",
                                description: "Any OpenAI-compatible address",
                                right: ui.field({
                                    key: "connect-own-url-input",
                                    editor: ownUrlEditor,
                                    placeholder: "https://api.example.com/v1",
                                    w: 330,
                                }),
                            }),
                            parts.listRow({
                                key: "connect-own-model",
                                title: "Model ID",
                                description: "Use the exact ID from your provider",
                                right: ui.field({
                                    key: "connect-own-model-input",
                                    editor: ownModelEditor,
                                    placeholder: "Model ID",
                                    w: 330,
                                }),
                            }),
                            parts.listRow({
                                key: "connect-own-key",
                                title: "API key",
                                description: "Kept on this computer",
                                right: ui.field({
                                    key: "connect-own-key-input",
                                    editor: ownKeyEditor,
                                    secure: true,
                                    placeholder: "••••••••••••",
                                    w: 330,
                                }),
                            }),
                        );
                    }

                    bodyNodes = [
                        parts.listCard("connect-flow-card", rows),
                        uiState.connectError
                            ? ui.text(uiState.connectError, { size: 12, color: "status-danger", role: "alert" })
                            : null,
                    ];

                    footerLeft = [
                        ui.button({
                            key: "connect-back",
                            text: "Back",
                            variant: "ghost-muted",
                            onPress: view.Handler(() => {
                                stopTimers();
                                uiState.step = "models";
                                uiState.connectError = "";
                                bump();
                            }),
                        }),
                    ];

                    if (pv.kind === "browser") {
                        const canPaste = oauth.phase === "waiting" && (oauth.attempt.mode === "code" || oauth.attempt.paste);
                        footerRight = [
                            ui.button({
                                text: canPaste ? "Submit code" : oauth.phase === "failed" ? "Retry" : "Waiting for sign-in",
                                variant: "neutral",
                                disabled: !canPaste && oauth.phase !== "failed",
                                onPress: view.Handler(async () => {
                                    if (!canPaste) return beginBrowserFlow(uiState.prov);
                                    const pending = oauth;
                                    const ok = await providers.finishBrowserOAuthAsync(Server, uiState.oauthServerId, uiState.oauthAttemptId, connectKeyEditor.Text().trim());
                                    if (oauth !== pending) return;
                                    connectKeyEditor.SetText("");
                                    uiState.connectError = ok ? "" : "Couldn’t verify that code. Start again";
                                    bump();
                                }),
                            }),
                        ];
                    } else if (pv.kind === "local" && !up) {
                        footerRight = [
                            ui.button({
                                text: pv.cta || `Connect ${pv.name}`,
                                variant: "neutral",
                                disabled: true,
                            }),
                        ];
                    } else {
                        footerRight = [
                            ui.button({
                                key: "connect-finish-btn",
                                text: pv.cta || `Connect ${pv.name}`,
                                variant: "primary",
                                loading: uiState.connectBusy,
                                onPress: view.Handler(async () => {
                                    uiState.connectBusy = true;
                                    uiState.connectError = "";
                                    bump();

                                    let ok = false;
                                    let err = "";
                                    if (pv.kind === "found") {
                                        const r = await providers.connectLocalClaudeAsync({ Server });
                                        ok = r.ok;
                                        err = r.error || "";
                                    } else if (pv.kind === "local") {
                                        const addr = localAddrEditor.Text().trim() || pv.defaultAddr;
                                        const probe = await providers.probeLocalServerAsync(Http, pv.key, addr);
                                        const r = await providers.saveLocalProviderAsync(
                                            { Process, Server },
                                            pv.key,
                                            addr,
                                            probe.list,
                                        );
                                        if (r.ok) {
                                            localModels[pv.key] = probe.list;
                                            updateOnboarding({ localAddresses: Object.assign({}, readOnboarding().localAddresses, { [pv.key]: addr }) });
                                        }
                                        ok = r.ok;
                                        err = r.error || "";
                                    } else if (pv.kind === "key") {
                                        const key = connectKeyEditor.Text().trim();
                                        let extraCfg = null;
                                        if (pv.key === "ali") {
                                            const reg = providers.REGIONS.find((x) => x.value === uiState.region) || providers.REGIONS[0];
                                            extraCfg = {
                                                id: "bailian-token-plan",
                                                name: "Alibaba Cloud Model Studio",
                                                package: "@opencode/ai/providers/anthropic",
                                                baseURL: reg.baseURL,
                                                models: providers.BAILIAN_MODELS,
                                            };
                                        }
                                        const r = await providers.saveProviderKeyAsync(
                                            { Server, Process, Secrets },
                                            pv.serverId,
                                            key,
                                            extraCfg,
                                        );
                                        ok = r.ok;
                                        err = r.error || "";
                                    } else if (pv.kind === "own") {
                                        const customName = ownNameEditor.Text().trim() || "Custom provider";
                                        const baseURL = ownUrlEditor.Text().trim();
                                        const key = ownKeyEditor.Text().trim();
                                        const model = ownModelEditor.Text().trim();
                                        if (!/^(https:\/\/[a-z0-9.-]+|http:\/\/(127\.0\.0\.1|localhost))(:\d+)?(\/[^\s?#]*)?$/i.test(baseURL) || !key || !model) {
                                            ok = false;
                                            err = "Enter an HTTPS or localhost address, a model ID and an API key";
                                        } else {
                                            const r = await providers.saveProviderKeyAsync(
                                                { Server, Process, Secrets },
                                                "custom",
                                                key,
                                                {
                                                    id: "custom",
                                                    name: customName,
                                                    package: "@opencode/ai/providers/openai-compatible",
                                                    baseURL,
                                                    models: [[model, model]],
                                                },
                                            );
                                            ok = r.ok;
                                            err = r.error || "";
                                            if (ok) {
                                                updateOnboarding({ customProviderName: customName });
                                            }
                                        }
                                    }

                                    uiState.connectBusy = false;
                                    if (ok) {
                                        await confirmProvider(pv.key);
                                    } else {
                                        uiState.connectError = err || "Could not connect provider";
                                        bump();
                                    }
                                }),
                            }),
                        ];
                    }
                }

                // ── STEP 3: Squad (`DesktopWork.dc.html`) ─────────────────────────────────
                else if (step === "work") {
                    const modelOptions = squad.buildModelOptions(st, Models, smoreAccount.models(), smoreAccount.text);
                    const resolved = squad.resolveSquadValues(sq, st, modelOptions);
                    bodyNodes = [
                        squad.renderSquadSection({
                            values: resolved,
                            options: modelOptions,
                            customName: st.customProviderName,
                            showPreview: true,
                            onSetLead: view.Handler((ev) => {
                                if (ev && ev.value) updateSquad({ lead: ev.value, defaultModel: ev.value });
                            }),
                            onSetCount: view.Handler((ev) => {
                                if (ev && ev.value) updateSquad({ count: ev.value });
                            }),
                            onSetCrew: view.Handler((ev) => {
                                if (ev && ev.value) updateSquad({ crew: ev.value });
                            }),
                        }),
                    ];
                    footerLeft = [
                        ui.button({
                            key: "work-back",
                            text: "Back",
                            variant: "ghost-muted",
                            onPress: view.Handler(() => {
                                uiState.step = "models";
                                bump();
                            }),
                        }),
                    ];
                    footerRight = [
                        ui.button({
                            key: "work-continue",
                            text: "Continue",
                            disabled: !resolved.lead || !resolved.crew,
                            variant: "primary",
                            onPress: view.Handler(async () => {
                                const saved = await squad.syncSquadToServerAsync(Process, Composer, resolved);
                                if (!saved.ok) return Toast.Error("Couldn’t save Squad", saved.error);
                                updateSquad(resolved);
                                uiState.step = "folder";
                                bump();
                            }),
                        }),
                    ];
                }

                // ── STEP 4: Choose where to work (`DesktopFolder.dc.html`) ────────────────
                else if (step === "folder") {
                    const chooseFolder = view.Handler(async () => {
                        if (Workspace && typeof Workspace.PickDirectoryAsync === "function") {
                            const picked = await Workspace.PickDirectoryAsync();
                            if (picked) {
                                uiState.pickedFolder = picked;
                                bump();
                            }
                        }
                    });

                    const modeCard = parts.listCard("folder-choices-card", [
                        parts.radioRow({
                            key: "dir-radio-new",
                            leading: parts.iconTile("folder-add-left", false),
                            title: "Start with a new folder",
                            description: "Best if you’re new. We make one for you",
                            checked: uiState.dirMode === "new",
                            onSelect: view.Handler(() => {
                                uiState.dirMode = "new";
                                bump();
                            }),
                        }),
                        parts.radioRow({
                            key: "dir-radio-folder",
                            leading: parts.iconTile("folder", false),
                            title: "Use a folder I already have",
                            description: "Documents, notes, a website or any other local project",
                            checked: uiState.dirMode === "folder",
                            onSelect: view.Handler(() => {
                                uiState.dirMode = "folder";
                                bump();
                            }),
                        }),
                        parts.radioRow({
                            key: "dir-radio-clone",
                            leading: parts.iconTile("arrow-down-to-line", false),
                            title: "Copy a project from GitHub",
                            description: "For code someone shared with you",
                            checked: uiState.dirMode === "clone",
                            onSelect: view.Handler(() => {
                                uiState.dirMode = "clone";
                                bump();
                            }),
                        }),
                    ]);

                    let detailCard = null;
                    if (uiState.dirMode === "new") {
                        detailCard = parts.listCard("folder-new-detail", [
                            parts.listRow({
                                key: "folder-new-row",
                                leading: parts.iconTile("folder", true),
                                title: "Camp",
                                description: "A new folder in Documents, made when you start",
                                right: ui.badge({ text: "Ready", variant: "success" }),
                            }),
                        ]);
                    } else if (uiState.dirMode === "folder") {
                        detailCard = parts.listCard("folder-existing-detail", [
                            uiState.pickedFolder
                                ? parts.listRow({
                                    key: "folder-picked-row",
                                    leading: parts.iconTile("folder", true),
                                    title: basenameOf(uiState.pickedFolder),
                                    description: parentHintOf(uiState.pickedFolder),
                                    right: ui.button({
                                        text: "Choose another",
                                        variant: "outline",
                                        onPress: chooseFolder,
                                    }),
                                })
                                : parts.listRow({
                                    key: "folder-unpicked-row",
                                    title: "No folder chosen yet",
                                    description: "Pick one in the window that opens",
                                    right: ui.button({
                                        text: "Choose a folder",
                                        variant: "outline",
                                        onPress: chooseFolder,
                                    }),
                                }),
                        ]);
                    } else {
                        detailCard = parts.listCard("folder-clone-detail", [
                            parts.listRow({
                                key: "folder-clone-row",
                                title: "GitHub link",
                                description: "Copy it from your browser’s address bar",
                                right: ui.field({
                                    key: "folder-clone-input",
                                    editor: repoUrlEditor,
                                    placeholder: "https://github.com/larkfield/booking",
                                    w: 280,
                                }),
                            }),
                        ]);
                    }

                    const canOpen = uiState.dirMode === "new"
                        || (uiState.dirMode === "folder" && Boolean(uiState.pickedFolder))
                        || (uiState.dirMode === "clone" && Boolean(repoUrlEditor.Text().trim()));

                    bodyNodes = [
                        modeCard,
                        detailCard,
                        ui.text("You can open other folders any time from Projects in the top bar", {
                            size: 13,
                            color: "text-weak",
                        }),
                        uiState.connectError
                            ? ui.text(uiState.connectError, { size: 12, color: "status-danger", role: "alert" })
                            : null,
                    ];

                    footerLeft = [
                        ui.button({
                            key: "folder-back",
                            text: "Back",
                            variant: "ghost-muted",
                            onPress: view.Handler(() => {
                                uiState.step = "work";
                                uiState.connectError = "";
                                bump();
                            }),
                        }),
                    ];
                    footerRight = [
                        ui.button({
                            key: "folder-open-app",
                            text: "Open the app",
                            variant: "primary",
                            disabled: !canOpen,
                            loading: uiState.openingApp,
                            onPress: view.Handler(async () => {
                                uiState.openingApp = true;
                                uiState.connectError = "";
                                bump();

                                const prep = await migration.prepareWorkspaceFolderAsync(Process, {
                                    mode: uiState.dirMode,
                                    folder: uiState.pickedFolder,
                                    repo: repoUrlEditor.Text().trim(),
                                });
                                uiState.openingApp = false;
                                if (!prep.ok) {
                                    uiState.connectError = prep.error || "Could not prepare folder";
                                    bump();
                                    return;
                                }

                                const targetPath = prep.path || "";
                                updateOnboarding({ stage: "done", workspaceDir: targetPath });
                                Dialog.Close();
                                if (targetPath) {
                                    Layout.NewDraft(targetPath);
                                }
                            }),
                        }),
                    ];
                }

                return ui.col({ w: "full", h: "full" }, [
                    ui.dialogHeader({
                        key: "setup-header",
                        title: headerTitle,
                        description: headerLine,
                        badge: noneFound ? `${stepNum - 1} of 3` : `${stepNum} of 4`,
                        hideClose: heldInSetup(st),
                    }),
                    ui.col(
                        {
                            key: `setup-body-${step}`,
                            w: "full",
                            grow: 1,
                            shrink: true,
                            minH: 0,
                            scrollY: true,
                            px: 16,
                            pb: 16,
                            gap: 16,
                        },
                        bodyNodes,
                    ),
                    parts.dialogFooter(footerLeft, footerRight, false),
                ]);
            });
        },
    });

    // 6. Settings › Squad (`DesktopSettingsModels.dc.html`: `New sessions` + `Squad`).
    ctx.AddSettingsPage({
        id: "squad",
        title: "Squad",
        description: "What new sessions and squads start on",
        icon: "models",
        render(view) {
            const st = readOnboarding();
            const sq = readSquad();
            const ver = `${onboardingStore.Version()}:${squadStore.Version()}:${changed.Version()}`;
            return view.Memo("settings-squad-page", ver, () => {
                const modelOptions = squad.buildModelOptions(st, Models, smoreAccount.models(), smoreAccount.text);
                const resolved = squad.resolveSquadValues(sq, st, modelOptions);
                const applyPatch = (patch) => {
                    const next = Object.assign({}, resolved, patch);
                    task.spawn(async () => {
                        const saved = await squad.syncSquadToServerAsync(Process, Composer, next);
                        if (saved.ok) updateSquad(next);
                        else Toast.Error("Couldn’t save Squad", saved.error);
                    });
                };

                return ui.col({ w: "full", gap: 24 }, [
                    parts.section("New sessions", [
                        parts.listCard("settings-new-sessions-card", [
                            parts.listRow({
                                key: "smore-default-model",
                                title: "Model",
                                description: "What a new session starts on",
                                right: ui.select({
                                    key: "smore-default-model-select",
                                    value: resolved.defaultModel,
                                    options: modelOptions,
                                    onChange: view.Handler((ev) => {
                                        if (ev && ev.value) applyPatch({ defaultModel: ev.value });
                                    }),
                                }),
                            }),
                            parts.listRow({
                                key: "smore-default-effort",
                                title: "Effort",
                                description: "How long it thinks before it answers",
                                right: ui.select({
                                    key: "smore-default-effort-select",
                                    value: resolved.effort,
                                    options: squad.EFFORT_OPTIONS,
                                    onChange: view.Handler((ev) => {
                                        if (ev && ev.value) applyPatch({ effort: ev.value });
                                    }),
                                }),
                            }),
                        ]),
                    ]),
                    squad.renderSquadSection({
                        sectionTitle: "Squad",
                        values: resolved,
                        options: modelOptions,
                        customName: st.customProviderName,
                        showPreview: true,
                        onSetLead: view.Handler((ev) => {
                            if (ev && ev.value) applyPatch({ lead: ev.value });
                        }),
                        onSetCount: view.Handler((ev) => {
                            if (ev && ev.value) applyPatch({ count: ev.value });
                        }),
                        onSetCrew: view.Handler((ev) => {
                            if (ev && ev.value) applyPatch({ crew: ev.value });
                        }),
                    }),
                ]);
            });
        },
    });

    memories.install(ctx, changed);

    // 7. Timeline `Squad` card (`DesktopSquad.dc.html`).
    ctx.AddCodeBlock({
        id: "squad-card",
        languages: ["squad"],
        render(view, props) {
            return squad.renderSquadCodeBlock(
                view,
                props.code,
                readSquad(),
                readOnboarding(),
                Tabs,
            );
        },
    });

    // The squad's side panel and its header button (`DesktopApp.dc.html`, `squadOpen`).
    squadPanel.install(ctx, { Sessions: ctx.GetService("Sessions"), Layout, Tabs, readSquad, readOnboarding });

    // The camp team. Its editors are made here, after every editor above, so each keeps its place.
    campTeam = campSetup.install(ctx, {
        usableModel,
        cannotRun,
        campScene,
        readOnboarding,
        forcedScreen,
        App,
        Store,
        Server,
        Process,
        Tabs,
        Toast,
        Sessions: ctx.GetService("Sessions"),
        Images: ctx.GetService("Images"),
        Notifications: ctx.GetService("Notifications"),
    });

    // 8. Commands & slash commands (`/setup` and `/squad`).
    ctx.AddCommand({
        id: "show-archive",
        title: `S’more Camp: Show last archive in ${fileManager}`,
        section: "general",
        run() {
            const dest = readOnboarding().archive;
            if (dest) System.Reveal(dest);
            else Toast.Info("No archive yet", "Use /setup to save a local archive");
        },
    });

    ctx.AddCommand({
        id: "run-setup",
        title: "S’more Camp: Run set-up",
        section: "general",
        slash: { name: "setup", description: "Open S’more Camp set-up" },
        run() {
            openSetupAt("bring");
        },
    });

    ctx.AddCommand({
        id: "configure-squad",
        title: "S’more Camp: Configure squad",
        section: "model",
        slash: { name: "squad", description: "Choose lead model and team member count" },
        run() {
            Layout.OpenSettings("squad");
        },
    });
});
