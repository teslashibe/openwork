// What the S’more account draws, from stock `ui.*` nodes and the plugin's shared rows
// (`parts.js`): the Settings page (`DesktopAccount`, `DesktopAccountMember`), the workspace lists
// (`DesktopWorkspaces`, `DesktopSignInWorkspace`), the credits and plans dialog (`DesktopCredits`,
// `DesktopPlans`, `DesktopCreditsWaiting`, `DesktopCreditsDone`) and the out-of-credits notice
// above the composer (`DesktopNoCredits`, `DesktopNoCreditsMember`).
//
// Nothing here reads a service or keeps state: each function takes `env` (`t` for the plugin's
// strings in `locales/`, `num` for a number as the app writes it), the values to show and the
// handlers to call.

const ui = require("@opencode/ui");
const parts = require("./parts");

function initials(name, email) {
    const words = String(name || "").trim().split(/\s+/).filter(Boolean);
    if (words.length >= 2) return (words[0][0] + words[words.length - 1][0]).toUpperCase();
    if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
    return String(email || "?").slice(0, 1).toUpperCase();
}

// "$10", or "$4.50" when it is not a whole number of dollars.
function amount(cents) {
    const whole = Math.floor(cents / 100);
    const rest = cents % 100;
    return rest === 0 ? String(whole) : `${whole}.${String(rest).padStart(2, "0")}`;
}

// "Admin, 4 people", "Member, 1 person", "Personal, only you".
function workspaceLine(env, workspace) {
    if (workspace.personal) return env.t("workspace.personal");
    const role = env.t(workspace.admin ? "workspace.role.admin" : "workspace.role.member");
    if (workspace.people <= 0) return role;
    return env.t(workspace.people === 1 ? "workspace.line.one" : "workspace.line.other", {
        role,
        n: env.num(workspace.people),
    });
}

function workspaceTile(workspace) {
    return parts.letterTile(String(workspace.name || "?").slice(0, 1).toUpperCase(), true);
}

function outlineButton(key, text, onPress) {
    return ui.button({ key, text, variant: "outline", onPress });
}

function header(key, title, description) {
    return ui.dialogHeader({ key, title, description, hideClose: false });
}

function body(key, children) {
    return ui.col({ key, w: "full", px: 16, pb: 16, gap: 12 }, children);
}

// ── Settings › S’more account ────────────────────────────────────────────────────────────────

// `model` is { person: { name, email } | null, account, } where `account` is the account
// machine's state. `on` has the handlers.
function accountPage(env, model, on) {
    const t = env.t;
    const account = model.account;
    if (!model.person) {
        return ui.col({ w: "full", gap: 24 }, [
            parts.listCard("smore-account-out", [
                parts.listRow({
                    key: "smore-account-out-row",
                    leading: parts.flameTile(),
                    title: t("account.out.title"),
                    description: t("account.out.line"),
                    right: outlineButton("smore-account-signin", t("account.signIn"), on.signIn),
                }),
            ]),
        ]);
    }

    const sections = [
        parts.section(t("account.signedIn"), [
            parts.listCard("smore-account-person", [
                parts.listRow({
                    key: "smore-account-person-row",
                    leading: parts.letterTile(initials(model.person.name, model.person.email), false),
                    title: model.person.name || model.person.email,
                    description: model.person.name ? model.person.email : "",
                    right: outlineButton("smore-account-signout", t("account.signOut"), on.signOut),
                }),
            ]),
        ]),
    ];

    if (account.phase === "failed") {
        sections.push(
            parts.section(t("account.workspace"), [
                parts.listCard("smore-account-unreachable", [
                    parts.listRow({
                        key: "smore-account-unreachable-row",
                        title: t("account.unreachable"),
                        right: outlineButton("smore-account-retry", t("account.retry"), on.retry),
                    }),
                ]),
            ]),
        );
    } else if (account.phase === "choosing" && account.workspaces.length > 0) {
        sections.push(
            parts.section(t("account.workspace"), [
                parts.listCard("smore-account-choose", [
                    parts.listRow({
                        key: "smore-account-choose-row",
                        title: t("workspaces.title"),
                        description: t("workspaces.line"),
                        right: outlineButton("smore-account-switch", t("account.switch"), on.switchWorkspace),
                    }),
                ]),
            ]),
        );
    } else if (account.phase === "ready") {
        const workspace = account.workspace;
        sections.push(
            parts.section(t("account.workspace"), [
                parts.listCard("smore-account-workspace", [
                    parts.listRow({
                        key: "smore-account-workspace-row",
                        leading: workspaceTile(workspace),
                        title: workspace.name,
                        description: workspaceLine(env, workspace),
                        right:
                            account.workspaces.length > 1
                                ? outlineButton("smore-account-switch", t("account.switch"), on.switchWorkspace)
                                : null,
                    }),
                ]),
            ]),
        );
        const models = modelsSection(env, account, on);
        if (models) sections.push(models);
        sections.push(cloudSection(env, account, on));
    }

    return ui.col({ w: "full", gap: 24 }, sections);
}

function modelsSection(env, account, on) {
    const t = env.t;
    if (account.billing.phase === "failed") {
        return parts.section(t("account.models"), [
            parts.listCard("smore-account-models", [
                parts.listRow({
                    key: "smore-account-models-unreachable",
                    title: t("account.unreachable"),
                    right: outlineButton("smore-account-models-retry", t("account.retry"), on.refresh),
                }),
            ]),
        ]);
    }
    if (account.billing.phase !== "ready" || !account.billing.data.available) {
        return null;
    }
    const data = account.billing.data;
    const planName = data.plan ? data.plan.name : t("plan.none");
    const left = env.num(data.credits);
    const rows = data.admin
        ? [
            parts.listRow({
                key: "smore-account-plan",
                title: t("account.plan"),
                description: planName,
                right: data.canBuy ? outlineButton("smore-account-plan-change", t("account.plan.change"), on.changePlan) : null,
            }),
            parts.listRow({
                key: "smore-account-credits",
                title: t("account.credits"),
                description: t("account.credits.left", { n: left }),
                right: data.canBuy ? outlineButton("smore-account-credits-buy", t("account.credits.buy"), on.buyCredits) : null,
            }),
        ]
        : [
            parts.listRow({ key: "smore-account-plan", title: t("account.plan"), description: planName }),
            parts.listRow({
                key: "smore-account-credits",
                title: t("account.credits"),
                description: t("account.credits.left.member", { n: left }),
            }),
            data.limit != null
                ? parts.listRow({
                    key: "smore-account-limit",
                    title: t("account.limit"),
                    description: t("account.limit.line", { n: env.num(data.limit) }),
                })
                : null,
        ];
    return parts.section(t("account.models"), [parts.listCard("smore-account-models", rows)]);
}

// Cloud settings are changed in the cloud: each row only opens the web app.
function cloudSection(env, account, on) {
    const t = env.t;
    const admin = account.workspace.admin;
    const row = (id, handler) =>
        parts.listRow({
            key: `smore-account-cloud-${id}`,
            title: t(`account.cloud.${id}`),
            description: t(`account.cloud.${id}.line`),
            right: ui.button({
                key: `smore-account-cloud-${id}-open`,
                text: t("account.open"),
                icon: "arrow-up-right",
                variant: "outline",
                onPress: handler,
            }),
        });
    return parts.section(t("account.cloud"), [
        parts.listCard("smore-account-cloud", [
            admin ? row("people", on.openPeople) : null,
            admin ? row("billing", on.openBilling) : null,
            row("security", on.openSecurity),
        ]),
    ]);
}

// ── Workspaces ───────────────────────────────────────────────────────────────────────────────

// "Switch workspace": radio rows, then Cancel and Switch.
function workspacesDialog(env, model, on) {
    const t = env.t;
    return ui.col({ w: "full" }, [
        header("smore-workspaces-header", t("workspaces.title"), t("workspaces.line")),
        body("smore-workspaces-body", [
            parts.listCard(
                "smore-workspaces-list",
                model.workspaces.map((workspace) =>
                    parts.radioRow({
                        key: `smore-workspace-${workspace.id}`,
                        leading: workspaceTile(workspace),
                        title: workspace.name,
                        description: workspaceLine(env, workspace),
                        checked: workspace.id === model.choice,
                        onSelect: on.select(workspace.id),
                    }),
                ),
            ),
        ]),
        parts.dialogFooter(
            [],
            [
                ui.button({ key: "smore-workspaces-cancel", text: t("workspaces.cancel"), variant: "ghost", onPress: on.cancel }),
                ui.button({
                    key: "smore-workspaces-switch",
                    text: t("workspaces.switch"),
                    variant: "primary",
                    disabled: !model.choice,
                    onPress: on.confirm,
                }),
            ],
            false,
        ),
    ]);
}

// "Where to?", the last page of sign-in: one row for each workspace, and a press opens it.
function workspacePicker(env, workspaces, onPick) {
    return parts.listCard(
        "smore-where-to",
        workspaces.map((workspace) =>
            ui.row(
                {
                    key: `smore-where-${workspace.id}`,
                    role: "button",
                    label: workspace.name,
                    w: "full",
                    minH: 56,
                    px: 16,
                    py: 12,
                    gap: 12,
                    align: "center",
                    cursor: "pointer",
                    hover: "surface-hover",
                    onPress: onPick(workspace.id),
                },
                [
                    workspaceTile(workspace),
                    ui.col({ grow: 1, shrink: true, minW: 120, gap: 2 }, [
                        ui.text(workspace.name, parts.TITLE_STYLE),
                        ui.text(workspaceLine(env, workspace), parts.LINE_STYLE),
                    ]),
                    ui.icon("chevron-right", { size: 16, color: "icon-weak" }),
                ],
            ),
        ),
    );
}

// ── Buy credits, choose a plan ───────────────────────────────────────────────────────────────

function planLine(env, plan) {
    const n = env.num(plan.monthlyCredits);
    if (plan.keepMonths > 1) {
        return env.t("plan.credits.kept", { n, months: env.num(plan.keepMonths) });
    }
    return env.t("plan.credits", { n });
}

// What is being bought, for the waiting and done pages: `{ title, price }`.
function bought(env, state, data) {
    if (state.kind === "plan") {
        const plan = data.plans.find((p) => p.id === state.choice);
        return plan
            ? { title: plan.name, name: plan.name, price: env.t("price.month", { amount: amount(plan.priceCents) }) }
            : { title: "", name: "", price: "" };
    }
    const pack = data.packs.find((p) => p.pack === state.choice);
    return pack
        ? { title: env.t("credits.count", { n: env.num(pack.credits) }), name: "", price: env.t("price.once", { amount: amount(pack.amountCents) }) }
        : { title: "", name: "", price: "" };
}

function errorLine(env, reason) {
    const t = env.t;
    if (reason === "admin_required") return t("buy.error.admin");
    if (reason === "offline") return t("account.unreachable");
    return t("buy.error.other");
}

// `model` is { state, data, workspace, email } where `state` is the checkout machine's state
// and `data` the workspace's billing figures.
function buyDialog(env, model, on) {
    const t = env.t;
    const state = model.state;
    const data = model.data;
    const workspace = model.workspace;

    if (state.phase === "waiting" || state.phase === "unknown") {
        const unknown = state.phase === "unknown";
        const item = bought(env, state, data);
        return ui.col({ w: "full" }, [
            header("smore-buy-header", t(unknown ? "buy.unknown.title" : "buy.waiting.title"), t(unknown ? "buy.unknown.line" : "buy.waiting.line")),
            body("smore-buy-waiting", [
                parts.listCard("smore-buy-waiting-card", [
                    parts.listRow({
                        key: "smore-buy-waiting-row",
                        title: item.title,
                        description: t("buy.waiting.row", { price: item.price, workspace }),
                        right: ui.badge({ text: t(unknown ? "buy.unknown.badge" : "buy.waiting.badge") }),
                    }),
                ]),
            ]),
            parts.dialogFooter(
                [ui.button({ key: "smore-buy-cancel", text: t("buy.close"), variant: "ghost", onPress: on.close })],
                unknown
                    ? [
                        outlineButton("smore-buy-billing", t("buy.unknown.billing"), on.billing),
                        ui.button({ key: "smore-buy-check", text: t("buy.unknown.check"), variant: "primary", onPress: on.check }),
                    ]
                    : [outlineButton("smore-buy-reopen", t("buy.reopen"), on.reopen)],
                false,
            ),
        ]);
    }

    if (state.phase === "done") {
        const item = bought(env, state, data);
        const added = env.num(state.credits);
        const total = state.total == null ? "" : env.num(state.total);
        const title =
            state.kind === "plan"
                ? t("buy.done.plan.title", { workspace, plan: item.name })
                : t("buy.done.credits.title", { n: added });
        const line = !total
            ? ""
            : state.kind === "plan"
                ? t("buy.done.plan.line", { n: added, total })
                : t("buy.done.credits.line", { workspace, n: total });
        return ui.col({ w: "full" }, [
            header("smore-buy-header", title, line),
            body("smore-buy-done", [
                parts.listCard("smore-buy-done-card", [
                    parts.listRow({
                        key: "smore-buy-receipt",
                        title: t("buy.done.receipt"),
                        description: t("buy.done.receipt.line"),
                        right: ui.badge({ text: t("buy.done.badge"), variant: "success" }),
                    }),
                ]),
            ]),
            parts.dialogFooter(
                [],
                [ui.button({ key: "smore-buy-done-button", text: t("buy.done.button"), variant: "primary", onPress: on.close })],
                false,
            ),
        ]);
    }

    if (state.phase === "ended") {
        return ui.col({ w: "full" }, [
            header("smore-buy-header", t("buy.ended.title"), t("buy.ended.line")),
            parts.dialogFooter(
                [],
                [
                    ui.button({ key: "smore-buy-cancel", text: t("buy.cancel"), variant: "ghost", onPress: on.close }),
                    ui.button({ key: "smore-buy-again", text: t("buy.again"), variant: "primary", onPress: on.again }),
                ],
                false,
            ),
        ]);
    }

    // The list of packs or plans, while one is picked and while S’more makes the checkout.
    const busy = state.phase === "opening";
    const plans = state.kind === "plan";
    const rows = plans
        ? [
            parts.radioRow({
                key: "smore-buy-plan-none",
                title: t("plan.none"),
                description: t("plan.none.line"),
                meta: t("plan.none.price"),
                checked: state.choice === "",
                onSelect: on.select(""),
            }),
        ].concat(
            data.plans.map((plan) =>
                parts.radioRow({
                    key: `smore-buy-plan-${plan.id}`,
                    title: plan.name,
                    description: planLine(env, plan),
                    meta: t("price.month", { amount: amount(plan.priceCents) }),
                    checked: state.choice === plan.id,
                    onSelect: on.select(plan.id),
                }),
            ),
        )
        : data.packs.map((pack) =>
            parts.radioRow({
                key: `smore-buy-pack-${pack.pack}`,
                title: t("credits.count", { n: env.num(pack.credits) }),
                meta: t("price.once", { amount: amount(pack.amountCents) }),
                checked: state.choice === pack.pack,
                onSelect: on.select(pack.pack),
            }),
        );
    return ui.col({ w: "full" }, [
        header(
            "smore-buy-header",
            t(plans ? "buy.plan.title" : "buy.credits.title"),
            t(plans ? "buy.plan.line" : "buy.credits.line", { workspace }),
        ),
        body("smore-buy-pick", [
            parts.listCard("smore-buy-list", rows),
            state.phase === "pick" && state.error
                ? ui.text(errorLine(env, state.error), { size: 13, lineHeight: 18, color: "status-danger", role: "alert", wrap: true })
                : null,
        ]),
        parts.dialogFooter(
            [ui.text(t("buy.stripe.note"), parts.LINE_STYLE)],
            [
                ui.button({
                    key: "smore-buy-continue",
                    text: t("buy.continue"),
                    variant: "primary",
                    loading: busy,
                    onPress: on.proceed,
                }),
            ],
            false,
        ),
    ]);
}

// ── Out of credits ───────────────────────────────────────────────────────────────────────────

// The notice above the composer of a session S’more stopped for credits. An admin can buy
// more; a member is told who can. `model` is { workspace, canBuy }.
function noCredits(env, model, on) {
    const t = env.t;
    return ui.frame(
        {
            key: "smore-no-credits",
            w: "full",
            direction: "col",
            radius: 10,
            fill: "surface-1",
            border: "border-weak",
            borderWidth: 1,
            role: "group",
            label: t("dock.title"),
        },
        [
            ui.col({ w: "full", px: 16, py: 12, gap: 4 }, [
                ui.row({ gap: 8, align: "center" }, [
                    ui.icon("info", { size: 16, color: "icon-weak" }),
                    ui.text(t("dock.title"), parts.TITLE_STYLE),
                    model.workspace ? ui.badge({ text: model.workspace }) : null,
                ]),
                ui.text(
                    model.canBuy ? t("dock.line.admin", { workspace: model.workspace }) : t("dock.line.member"),
                    parts.LINE_STYLE,
                ),
            ]),
            parts.dialogFooter(
                [ui.button({ key: "smore-no-credits-other", text: t("dock.other"), variant: "ghost", onPress: on.otherModel })],
                model.canBuy
                    ? [ui.button({ key: "smore-no-credits-buy", text: t("dock.buy"), variant: "primary", onPress: on.buyCredits })]
                    : [],
                false,
            ),
        ],
    );
}

module.exports = { accountPage, workspacesDialog, workspacePicker, buyDialog, noCredits };
