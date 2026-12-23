// The S’more account in the app: it runs the account machine (`account.js`) and the checkout
// machine (`checkout.js`), carries out their effects, and registers what they show: Settings ›
// S’more account, the Switch workspace dialog, the credits and plans dialog, and the
// out-of-credits notice above the composer. `account_view.js` draws all of it.
//
// What is kept on disk is the plugin's `account` store: the chosen workspace's id and the name
// of the keychain item the model runtime reads. Neither is a secret. The device token stays in
// the keychain (`auth.js`).

const cloud = require("./cloud");
const account = require("./account");
const checkout = require("./checkout");
const gateway = require("./gateway");
const views = require("./account_view");

const DEFAULT_ACCOUNT = { workspaceId: "", shared: "" };

// What the `--openwork-screen` screens show in place of a real account (headless pictures).
const SAMPLE_WORKSPACES = [
    { id: "larkfield", name: "Larkfield", personal: false, admin: true, people: 4 },
    { id: "dana", name: "Dana Kim", personal: true, admin: true, people: 1 },
];
const SAMPLE_MODELS = [
    { id: "grok-4-7", name: "Grok 4.7", creditsIn: 2270, creditsOut: 6800 },
    { id: "deepseek-v4-pro", name: "DeepSeek V4 Pro", creditsIn: 1650, creditsOut: 4950 },
    { id: "kimi-k3", name: "Kimi K3", creditsIn: 3750, creditsOut: 18750 },
];
const SCREENS = {
    "settings-account": "page",
    "settings-account-member": "page",
    "settings-account-out": "page",
    workspaces: "dialog",
    credits: "dialog",
    plans: "dialog",
    "credits-waiting": "dialog",
    "credits-unknown": "dialog",
    "credits-done": "dialog",
    "plan-done": "dialog",
    "credits-ended": "dialog",
    "no-credits": "dock",
    "no-credits-member": "dock",
    "signin-workspace": "auth",
};

function sampleBilling(admin, credits) {
    return {
        available: true,
        admin,
        canBuy: admin,
        manageUrl: "",
        plan: null,
        credits,
        used: admin ? 0 : 20000,
        limit: admin ? null : 20000,
        plans: [
            { id: "pro", name: "Pro", priceCents: 1800, monthlyCredits: 20000, keepMonths: 1 },
            { id: "pro_plus", name: "Pro Plus", priceCents: 6800, monthlyCredits: 75000, keepMonths: 2 },
            { id: "max", name: "Max", priceCents: 20000, monthlyCredits: 225000, keepMonths: 3 },
        ],
        packs: [
            { pack: 0, credits: 10000, amountCents: 1000 },
            { pack: 1, credits: 50000, amountCents: 5000 },
            { pack: 2, credits: 200000, amountCents: 20000 },
        ],
    };
}

function sampleAccount(admin, credits) {
    const workspaces = SAMPLE_WORKSPACES.map((w, i) => (i === 0 ? Object.assign({}, w, { admin }) : w));
    return {
        phase: "ready",
        attempt: 1,
        workspaces,
        workspace: workspaces[0],
        billing: { phase: "ready", data: sampleBilling(admin, credits) },
        models: SAMPLE_MODELS,
        refused: "",
        turns: [],
    };
}

// `deps`: { session, screen, changed, readOnboarding, updateOnboarding, signIn }.
function install(ctx, deps) {
    const Store = ctx.GetService("Store");
    const Dialog = ctx.GetService("Dialog");
    const Layout = ctx.GetService("Layout");
    const System = ctx.GetService("System");
    const Process = ctx.GetService("Process");
    const Models = ctx.GetService("Models");
    const Sessions = ctx.GetService("Sessions");
    const Commands = ctx.GetService("Commands");
    const Toast = ctx.GetService("Toast");
    const I18n = ctx.GetService("I18n");

    const session = deps.session;
    const changed = deps.changed;
    const screen = deps.screen || "";
    const store = Store.Value("account", DEFAULT_ACCOUNT);
    const api = cloud.create(session);
    const env = {
        t: (key, args) => I18n.T(key, args),
        num: (value) => I18n.Number(value),
    };

    let state = account.start();
    let buying = checkout.start();
    // The row picked in Switch workspace, until Switch or Cancel.
    let choice = "";
    let waitHandle = null;
    let disposed = false;

    ctx.Disposing.Connect(() => {
        disposed = true;
        if (waitHandle != null) {
            task.cancel(waitHandle);
            waitHandle = null;
        }
    });

    function kept() {
        return Object.assign({}, DEFAULT_ACCOUNT, store.Get() || {});
    }

    function keep(patch) {
        store.Set(Object.assign(kept(), patch));
    }

    function billingData() {
        return state.phase === "ready" && state.billing.phase === "ready" ? state.billing.data : null;
    }

    function openLink(url) {
        const root = `${session.origin}/app`;
        if (url === `${root}/settings/billing`) return openCloud("billing");
        if (url === `${root}/settings/security`) return openCloud("security");
        if (url === `${root}/settings`) return openCloud("people");
        if (cloud.opens(session.origin, url)) {
            System.OpenExternal(url);
        }
    }

    function openCloud(page) {
        const user = deps.readOnboarding().userId || "";
        const workspace = state.phase === "ready" ? state.workspace.id : "";
        System.OpenExternal(`${session.origin}/app/desktop/openwork#cloud=1&user=${encodeURIComponent(user)}&workspace=${encodeURIComponent(workspace)}&page=${page || "home"}`);
    }

    // ── The account machine ──────────────────────────────────────────────────────────────────

    async function send(event) {
        const [next, effects] = account.step(state, event);
        // An event that changes nothing redraws nothing.
        if (next !== state) {
            if (buying.phase !== "closed" && (next.phase !== "ready" || next.attempt !== state.attempt)) {
                buy({ type: "close" });
            }
            state = next;
            changed.Fire();
        }
        for (const effect of effects) {
            await run(effect);
        }
    }

    async function readBilling(effect) {
        const res = await api.billing(effect.workspaceId);
        if (disposed) return;
        await send(
            res.ok
                ? { type: "billing", attempt: effect.attempt, data: res.billing }
                : { type: "billing_failed", attempt: effect.attempt, reason: res.reason },
        );
        return res.ok && state.phase === "ready" && state.attempt === effect.attempt ? res.billing : null;
    }

    async function readModels(effect) {
        const res = await api.models(effect.workspaceId);
        if (disposed) return;
        await send({ type: "models", attempt: effect.attempt, models: res.ok ? res.models : [], reason: res.reason });
    }

    function publishPrices(models) {
        Models.SetBadges(
            models.map((model) => ({
                providerId: gateway.PROVIDER_ID,
                modelId: model.id,
                label: env.t("picker.price", { in: env.num(model.creditsIn), out: env.num(model.creditsOut) }),
            })),
        );
    }

    // Hands the runtime the S’more provider: the token goes to the keychain item the runtime
    // reads, and the provider entry that names it goes to the runtime's config.
    async function offer(effect) {
        let name = kept().shared;
        if (!name) {
            name = `device-${Date.now().toString(36)}`;
            keep({ shared: name });
        }
        const shared = await session.share(name);
        if (disposed) return;
        if (state.phase !== "ready" || state.attempt !== effect.attempt) return;
        const result = await gateway.offer(Process, session.origin, effect.workspaceId, effect.models, shared ? session.sharedCommand(name) : null);
        if (disposed || state.phase !== "ready" || state.attempt !== effect.attempt) return;
        const offered = shared && result.ok ? effect.models : [];
        if (!offered.length) Toast.Error("S’more models unavailable", result.error || "Check access to saved credentials and refresh models");
        publishPrices(offered);
        await send({ type: "offered", attempt: effect.attempt, models: offered });
    }

    async function withdraw() {
        Models.SetBadges([]);
        const name = kept().shared;
        if (name) {
            keep({ shared: "" });
            await session.unshare(name);
        }
        const result = await gateway.withdraw(Process);
        if (result && !result.ok) Toast.Error("Couldn’t remove the S’more provider", result.error);
    }

    async function run(effect) {
        // A screen picture shows sample values and reaches nothing.
        if (screen || disposed) return;
        if (effect.type === "load") {
            const res = await api.workspaces();
            if (disposed) return;
            await send(
                res.ok
                    ? { type: "loaded", attempt: effect.attempt, workspaces: res.items }
                    : { type: "load_failed", attempt: effect.attempt, reason: res.reason },
            );
        } else if (effect.type === "fetch") {
            task.spawn(() => readBilling(effect));
            task.spawn(() => readModels(effect));
        } else if (effect.type === "billing") {
            await readBilling(effect);
        } else if (effect.type === "remember") {
            keep({ workspaceId: effect.workspaceId });
        } else if (effect.type === "offer") {
            await offer(effect);
        } else if (effect.type === "withdraw") {
            await withdraw();
        } else if (effect.type === "expired") {
            await session.signOut();
            deps.updateOnboarding({ account: "none", email: "", name: "", userId: "" });
        }
    }

    // Someone is signed in on this Mac. A sign-in made just now starts with no workspace
    // chosen and a keychain item of its own; one found at launch goes back to its workspace.
    async function signedIn(fresh, workspaceId) {
        if (fresh) {
            const name = kept().shared;
            if (name) {
                keep({ shared: "" });
                await session.unshare(name);
            }
        }
        await send({ type: "signed_in", saved: fresh ? workspaceId || "" : kept().workspaceId });
    }

    function signedOut() {
        return send({ type: "signed_out" });
    }

    async function signOut() {
        await session.signOut();
        if (disposed) return;
        deps.updateOnboarding({ account: "none", email: "", name: "", userId: "" });
        Toast.Success(env.t("account.signedOut.title"), env.t("account.signedOut.line"));
        await signedOut();
    }

    function pick(workspaceId) {
        return send({ type: "pick", workspaceId });
    }

    // ── The checkout machine ─────────────────────────────────────────────────────────────────

    function buy(event) {
        const [next, effects] = checkout.step(buying, event);
        if (next.phase !== "waiting" && waitHandle != null) {
            task.cancel(waitHandle);
            waitHandle = null;
        }
        buying = next;
        changed.Fire();
        for (const effect of effects) {
            runBuy(effect);
        }
    }

    function runBuy(effect) {
        if (effect.type === "close") {
            if (Dialog.IsOpen("buy")) {
                Dialog.Close();
            }
            return;
        }
        if (screen || disposed || state.phase !== "ready") return;
        const workspaceId = state.workspace.id;
        if (effect.type === "expired") {
            const attempt = state.attempt;
            Toast.Error(env.t("buy.expired.title"), env.t("buy.expired.line"));
            task.spawn(() => send({ type: "billing_failed", attempt, reason: "signed_out" }));
        } else if (effect.type === "create") {
            task.spawn(async () => {
                const res = await api.startCheckout(
                    workspaceId,
                    effect.kind === "plan" ? { plan: effect.choice } : { pack: effect.choice },
                );
                if (disposed) return;
                if (res.ok && cloud.opens(session.origin, res.url)) {
                    buy({ type: "created", attempt: effect.attempt, url: res.url, checkoutId: res.checkoutId });
                } else {
                    buy({
                        type: "refused",
                        attempt: effect.attempt,
                        reason: res.ok ? "unavailable" : res.reason,
                        manageUrl: res.ok ? "" : res.manageUrl,
                    });
                }
            });
        } else if (effect.type === "open") {
            openLink(effect.url);
        } else if (effect.type === "wait") {
            waitHandle = task.delay(effect.seconds, () => {
                waitHandle = null;
                if (!disposed) {
                    buy({ type: "tick", attempt: effect.attempt });
                }
            });
        } else if (effect.type === "poll") {
            task.spawn(async () => {
                const res = await api.checkout(workspaceId, effect.checkoutId);
                if (disposed) return;
                buy(res.ok
                    ? { type: "status", attempt: effect.attempt, status: res.status, credits: res.credits }
                    : { type: "status", attempt: effect.attempt, reason: res.reason });
            });
        } else if (effect.type === "refresh") {
            const attempt = state.attempt;
            task.spawn(async () => {
                const data = await readBilling({ attempt, workspaceId });
                if (!disposed && data) {
                    buy({ type: "balance", attempt: effect.attempt, total: data.credits });
                }
            });
        } else if (effect.type === "manage") {
            const data = billingData();
            openLink(effect.url || (data && data.manageUrl) || `${session.origin}/app/settings/billing`);
        }
    }

    function openBuy(kind) {
        const data = billingData();
        if (!data || !data.available || !data.canBuy) return;
        if (kind === "credits" && data.packs.length === 0) return;
        // `DesktopCredits` opens on the middle pack; the plan list opens on the current plan.
        const first = kind === "plan" ? (data.plan ? data.plan.id : "") : (data.packs[1] || data.packs[0]).pack;
        buy({ type: "open", kind, choice: first });
        Dialog.Open("buy");
    }

    function openWorkspaces() {
        if (state.phase !== "ready" && state.phase !== "choosing") return;
        choice = state.phase === "ready" ? state.workspace.id : "";
        changed.Fire();
        Dialog.Open("workspaces");
    }

    // ── What it registers ────────────────────────────────────────────────────────────────────

    function version() {
        return `${changed.Version()}:${I18n.Locale().id}`;
    }

    ctx.AddSettingsPage({
        id: "account",
        title: env.t("account.page.title"),
        description: env.t("account.page.line"),
        icon: "workspace",
        render(view) {
            const st = deps.readOnboarding();
            const person = st.account === "in" ? { name: st.name || "", email: st.email || "" } : null;
            return view.Memo("smore-account-page", `${version()}:${st.account}:${st.email}:${st.name}`, () =>
                views.accountPage(env, { person, account: state }, {
                    signIn: view.Handler(() => deps.signIn()),
                    signOut: view.Handler(() => task.spawn(signOut)),
                    retry: view.Handler(() => task.spawn(() => send({ type: "retry" }))),
                    refresh: view.Handler(() => task.spawn(() => send({ type: "refresh" }))),
                    switchWorkspace: view.Handler(openWorkspaces),
                    changePlan: view.Handler(() => openBuy("plan")),
                    buyCredits: view.Handler(() => openBuy("credits")),
                    openPeople: view.Handler(() => openLink(`${session.origin}/app/settings`)),
                    openBilling: view.Handler(() => {
                        const data = billingData();
                        openLink((data && data.manageUrl) || `${session.origin}/app/settings/billing`);
                    }),
                    openSecurity: view.Handler(() => openLink(`${session.origin}/app/settings/security`)),
                }),
            );
        },
    });

    ctx.AddDialog({
        id: "workspaces",
        title: env.t("workspaces.title"),
        size: "normal",
        render(view) {
            if (state.phase !== "ready" && state.phase !== "choosing") return null;
            const workspaces = state.workspaces;
            return view.Memo("smore-workspaces-dialog", `${version()}:${choice}`, () =>
                views.workspacesDialog(env, { workspaces, choice }, {
                    select: (id) =>
                        view.Handler(() => {
                            choice = id;
                            changed.Fire();
                        }),
                    cancel: view.Handler(() => Dialog.Close()),
                    confirm: view.Handler(() => {
                        const id = choice;
                        Dialog.Close();
                        if (id) {
                            task.spawn(() => pick(id));
                        }
                    }),
                }),
            );
        },
    });

    ctx.AddDialog({
        id: "buy",
        title: env.t("buy.credits.title"),
        size: "normal",
        onDismiss() {
            buy({ type: "dismissed" });
        },
        render(view) {
            const data = billingData();
            if (buying.phase === "closed" || !data || state.phase !== "ready") return null;
            const workspace = state.workspace.name;
            const email = deps.readOnboarding().email || "";
            return view.Memo("smore-buy-dialog", version(), () =>
                views.buyDialog(env, { state: buying, data, workspace, email }, {
                    select: (id) => view.Handler(() => buy({ type: "select", choice: id })),
                    proceed: view.Handler(() => buy({ type: "continue", current: data.plan ? data.plan.id : "" })),
                    reopen: view.Handler(() => buy({ type: "reopen" })),
                    check: view.Handler(() => buy({ type: "check" })),
                    billing: view.Handler(() => openCloud("billing")),
                    again: view.Handler(() => buy({ type: "again" })),
                    close: view.Handler(() => buy({ type: "close" })),
                }),
            );
        },
    });

    // A model call S’more turned down for credits: 402 (no credits, or the person's limit) or
    // 403 (the model needs a plan), on a session that runs on the S’more provider.
    function refusal(found) {
        if (!found || found.providerId !== gateway.PROVIDER_ID) return 0;
        return found.lastErrorStatus === 402 || found.lastErrorStatus === 403 ? found.lastErrorStatus : 0;
    }

    ctx.AddSlot({
        id: "no-credits",
        at: "composer.before",
        order: 1,
        render(view, props) {
            if (state.phase !== "ready") return null;
            if (SCREENS[screen] !== "dock") {
                const found = props.sessionId ? Sessions.Get(props.sessionId) : null;
                const status = refusal(found);
                if (!status || !account.blocked(state, status)) return null;
            }
            const data = billingData();
            const model = { workspace: state.workspace.name, canBuy: data ? data.canBuy : state.workspace.admin };
            return view.Memo("smore-no-credits-dock", `${version()}:${model.workspace}:${model.canBuy}`, () =>
                views.noCredits(env, model, {
                    otherModel: view.Handler(() => Commands.Run("model")),
                    buyCredits: view.Handler(() => {
                        Layout.OpenSettings("account");
                        task.defer(() => {
                            if (!disposed) {
                                openBuy("credits");
                            }
                        });
                    }),
                }),
            );
        },
    });

    // A session on a S’more model changed. A turn that ended has spent credits, so they are
    // read again; a refusal re-reads them once, so the notice says who can add more.
    function noteSession(found) {
        if (screen || !found || found.providerId !== gateway.PROVIDER_ID || state.phase !== "ready") return;
        // A session changes with every streamed token: only a turn starting or ending, or a
        // refusal, goes to the machine.
        const busy = found.busy === true;
        if (busy === state.turns.includes(found.id) && !refusal(found)) return;
        task.spawn(async () => {
            await send({ type: "turn", sessionId: found.id, busy: found.busy === true });
            if (refusal(found)) {
                await send({ type: "refused", key: `${found.id}:${found.messages || 0}` });
            }
        });
    }
    Sessions.Changed.Connect(noteSession);
    Sessions.RoutedChanged.Connect(noteSession);

    I18n.Changed.Connect(() => {
        if (state.phase === "ready" && state.models) {
            publishPrices(state.models);
        }
    });

    ctx.AddCommand({
        id: "account",
        title: env.t("command.account"),
        section: "general",
        run() {
            Layout.OpenSettings("account");
        },
    });

    ctx.AddCommand({
        id: "sign-out",
        title: env.t("command.signOut"),
        section: "general",
        hidden: () => deps.readOnboarding().account !== "in",
        run() {
            task.spawn(signOut);
        },
    });

    // Sets up a sample account for a `--openwork-screen` picture. Answers what kind of screen
    // it is ("page", "dialog", "dock", "auth"), or "" for a screen that is not the account's.
    function showScreen(name, signedInScreen) {
        const kind = SCREENS[name] || "";
        if (!kind && !signedInScreen) return "";
        const member = name.endsWith("-member");
        if (name === "settings-account-out") {
            state = account.start();
        } else if (name === "signin-workspace") {
            state = { phase: "choosing", attempt: 1, workspaces: SAMPLE_WORKSPACES };
        } else {
            state = sampleAccount(!member, kind === "dock" ? 0 : 2000);
        }
        if (kind === "page") {
            task.defer(() => !disposed && Layout.OpenSettings("account"));
        } else if (name === "workspaces") {
            task.defer(() => !disposed && openWorkspaces());
        } else if (kind === "dialog") {
            const plan = name.startsWith("plan");
            buying = { phase: "pick", attempt: 1, kind: plan ? "plan" : "credits", choice: plan ? "" : 1, error: "" };
            if (name === "credits-waiting" || name === "credits-unknown") {
                buying = { phase: "unknown", attempt: 1, kind: "credits", choice: 1, checkoutId: "sample", url: "" };
                if (name === "credits-waiting") buying = checkout.step(buying, { type: "check" })[0];
            } else if (name === "credits-done") {
                buying = { phase: "done", attempt: 1, kind: "credits", choice: 1, credits: 50000, total: 52000 };
            } else if (name === "plan-done") {
                buying = { phase: "done", attempt: 1, kind: "plan", choice: "pro_plus", credits: 75000, total: 77000 };
            } else if (name === "credits-ended") {
                buying = { phase: "ended", attempt: 1, kind: "credits", choice: 1 };
            }
            task.defer(() => !disposed && Dialog.Open("buy"));
        }
        return kind;
    }

    return {
        state: () => state,
        // The models S’more offers this workspace, for lists that name models.
        models: () => (state.phase === "ready" && state.models ? state.models : []),
        signedIn,
        signedOut,
        signOut,
        pick,
        openCloud,
        showScreen,
        workspacePicker: (view, onPicked) =>
            state.phase === "choosing"
                ? views.workspacePicker(env, state.workspaces, (id) =>
                    view.Handler(async () => {
                        await pick(id);
                        if (state.phase === "ready" && state.workspace.id === id) onPicked();
                    }),
                )
                : null,
        text: env.t,
    };
}

module.exports = { install };
